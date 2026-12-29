import { isDeepStrictEqual } from "node:util";
import { recordAuditEvent } from "@ea/audit";
import { type Db, type DbTransaction, getDb } from "@ea/db";
import {
  type ExtractedFields,
  getExtractionOrigin,
  listFragmentsForExtraction,
  listGuideEditionEvidence,
  requiresOriginPlan,
} from "@ea/sources";
import { and, asc, eq, inArray, type SQLWrapper, sql } from "drizzle-orm";
import { z } from "zod";
import { sameGuidePage, sameGuideProvenance } from "./guide-provenance.ts";
import { validatePublicationPlans } from "./publication-plans.ts";
import { currentEdition, type EditionRecord } from "./queries.ts";
import {
  associateReviewedEdition,
  type CourseRecord,
  loadCourse,
} from "./registry.ts";
import { courseEdition } from "./schema.ts";
import {
  academicYear,
  CatalogError,
  canonicalCredit,
  creditValue,
  fragmentRefs,
  id,
  nonBlank,
  period,
} from "./validation.ts";

const draftInput = z.object({
  courseId: id,
  academicYear,
  extractionId: id,
  fieldFragmentRefs: fragmentRefs,
  periodNormalized: period.default("desconocido"),
});
export type CreateCourseDraftInput = z.input<typeof draftInput>;

async function validatedOrigin(
  input: z.output<typeof draftInput>,
  identity: CourseRecord,
  tx: DbTransaction,
  checkReview = false,
) {
  const origin = await getExtractionOrigin(input.extractionId, tx, {
    checkReview,
  });
  if (!origin || origin.institutionId !== identity.institutionId) {
    throw new CatalogError("extraction_invalid");
  }
  if (checkReview && !origin.reviewed)
    throw new CatalogError("extraction_unreviewed");

  const fields = origin.extraction.extractedFields;
  if (
    fields.code !== identity.code ||
    !fields.title?.trim() ||
    !fields.credits
  ) {
    throw new CatalogError("extraction_invalid");
  }
  const fragments = new Map(
    (await listFragmentsForExtraction(input.extractionId, tx))
      .filter((record) => record.captureId === origin.captureId)
      .map((record) => [record.id, record.field]),
  );
  const refs = input.fieldFragmentRefs;
  for (const [field, ids] of Object.entries(refs)) {
    if (ids.some((fragmentId) => fragments.get(fragmentId) !== field)) {
      throw new CatalogError("fragment_invalid");
    }
  }
  for (const field of Object.keys(fields) as (keyof ExtractedFields)[]) {
    const value = fields[field];
    if (
      (Array.isArray(value) ? value.length > 0 : Boolean(value)) &&
      !refs[field]
    ) {
      throw new CatalogError("fragment_invalid");
    }
  }
  if (!fields.period && input.periodNormalized !== "desconocido") {
    throw new CatalogError("fragment_invalid");
  }
  return {
    origin,
    editionFields: {
      creditsValue: creditValue.parse(fields.credits.value),
      creditsSystem: nonBlank.parse(fields.credits.system),
      periodRaw: fields.period,
      periodNormalized: input.periodNormalized,
      languages: fields.languages,
      contents: fields.contents,
      learningOutcomes: fields.learningOutcomes,
    },
  };
}

type ValidatedOrigin = Awaited<ReturnType<typeof validatedOrigin>>;

async function insertDraft(
  values: z.output<typeof draftInput>,
  editionFields: ValidatedOrigin["editionFields"],
  actorUserId: string | null,
  tx: DbTransaction,
) {
  const [draft] = await tx
    .insert(courseEdition)
    .values({ ...values, ...editionFields })
    .returning();
  if (!draft) throw new Error("Course edition insert returned no row");
  await recordAuditEvent(
    {
      actorUserId,
      action: "catalog.edition_drafted",
      subjectType: "course_edition",
      subjectId: draft.id,
      metadata: {
        courseId: draft.courseId,
        extractionId: draft.extractionId,
      },
    },
    tx,
  );
  return draft;
}

export async function createCourseDraft(
  input: CreateCourseDraftInput,
  actorUserId: string | null,
  executor: Db | DbTransaction = getDb(),
): Promise<EditionRecord> {
  const values = draftInput.parse(input);
  return executor.transaction(async (tx) => {
    const identity = await loadCourse(values.courseId, tx);
    const { editionFields } = await validatedOrigin(values, identity, tx);
    return insertDraft(values, editionFields, actorUserId, tx);
  });
}

function academicContent(
  edition: Pick<
    EditionRecord,
    | "creditsValue"
    | "creditsSystem"
    | "periodRaw"
    | "periodNormalized"
    | "languages"
    | "contents"
    | "learningOutcomes"
  >,
) {
  return [
    canonicalCredit(edition.creditsValue),
    edition.creditsSystem,
    edition.periodRaw,
    edition.periodNormalized,
    edition.languages,
    edition.contents,
    edition.learningOutcomes,
  ];
}

export type PublishCourseEditionResult = {
  edition: EditionRecord;
  changed: boolean;
};

export type PublishCourseEditionHooks = {
  onEditionSuperseded?: (
    event: {
      previousEditionId: string;
      newEditionId: string;
      actorUserId: string;
    },
    tx: DbTransaction,
  ) => Promise<void>;
  onEditionPublished?: (
    event: {
      editionId: string;
      courseId: string;
      actorUserId: string;
    },
    tx: DbTransaction,
  ) => Promise<void>;
};

function editionLockHash(
  courseId: string | SQLWrapper,
  year: string | SQLWrapper,
) {
  return sql`hashtextextended('catalog.course_edition:' || ${courseId}::text || ':' || ${year}::text, 0)`;
}

/**
 * Fence the final analysis write against publication, never the computation.
 * The shared locks use the same keys as publishCourseEdition. Read successors
 * in a separate statement so READ COMMITTED sees a publisher we waited for.
 * Every replaced dependency identifies a block that may need review.
 */
export async function lockAndFindEditionReplacements(
  editionIds: readonly string[],
  tx: DbTransaction,
) {
  if (!editionIds.length) return [];
  const ids = [...new Set(editionIds)];
  await tx
    .select({
      lock: sql`pg_advisory_xact_lock_shared(${editionLockHash(courseEdition.courseId, courseEdition.academicYear)})`,
    })
    .from(courseEdition)
    .where(
      and(
        inArray(courseEdition.id, ids),
        eq(courseEdition.status, "published"),
      ),
    )
    .orderBy(asc(courseEdition.courseId), asc(courseEdition.academicYear));

  const replacements = await tx
    .select({
      previousEditionId: courseEdition.supersedesEditionId,
      newEditionId: courseEdition.id,
    })
    .from(courseEdition)
    .where(
      and(
        inArray(courseEdition.supersedesEditionId, ids),
        eq(courseEdition.status, "published"),
      ),
    )
    .orderBy(asc(courseEdition.supersedesEditionId));
  return replacements.flatMap(({ previousEditionId, newEditionId }) =>
    previousEditionId ? [{ previousEditionId, newEditionId }] : [],
  );
}

/** Callers authorize publication at their entry point and supply the audit actor. */
export async function publishCourseEdition(
  draftId: string,
  actorUserId: string,
  executor: Db | DbTransaction = getDb(),
  hooks?: PublishCourseEditionHooks,
): Promise<PublishCourseEditionResult> {
  return executor.transaction(async (tx) => {
    const [draft] = await tx
      .select()
      .from(courseEdition)
      .where(eq(courseEdition.id, id.parse(draftId)))
      .for("update");
    if (!draft) throw new CatalogError("edition_missing");
    if (draft.status === "published")
      throw new CatalogError("edition_published");

    const identity = await loadCourse(draft.courseId, tx);
    const validated = await validatedOrigin(
      draftInput.parse(draft),
      identity,
      tx,
      true,
    );
    if (
      !isDeepStrictEqual(
        academicContent(draft),
        academicContent(validated.editionFields),
      )
    ) {
      throw new CatalogError("extraction_invalid");
    }

    // A standalone draft has no explicit plan selection. Neither a source
    // decision nor an old membership authorizes an origin publication.
    await validatePublicationPlans(
      validated.origin,
      draft.academicYear,
      [],
      tx,
    );
    const { current, reuse } = await resolvePublication(draft, validated, tx);
    if (reuse) return { edition: reuse, changed: false };
    return publishDraft(draft.id, current?.id ?? null, actorUserId, tx, hooks);
  });
}

/** Publishes a reviewed extraction in the caller's transaction. */
export async function publishEditionFromReview(
  input: Omit<CreateCourseDraftInput, "courseId"> & {
    review: {
      captureId: string;
      connector: string;
      sourceUrl: string;
      studyPlanIds: readonly string[];
    };
  },
  identity: CourseRecord,
  actorUserId: string,
  tx: DbTransaction,
  hooks?: PublishCourseEditionHooks,
): Promise<PublishCourseEditionResult> {
  const values = draftInput.parse({ ...input, courseId: identity.id });
  const validated = await validatedOrigin(values, identity, tx, true);
  // The source read under review must still match the server evidence
  // used to validate the plans before recording the terminal decision.
  if (
    input.review.captureId !== validated.origin.captureId ||
    input.review.connector !== validated.origin.connector ||
    input.review.sourceUrl !== validated.origin.sourceUrl
  )
    throw new CatalogError("extraction_invalid");
  const review = {
    captureId: validated.origin.captureId,
    extractionId: values.extractionId,
    studyPlanIds: input.review.studyPlanIds,
  };
  const { current, reuse } = await resolvePublication(values, validated, tx);
  if (reuse) {
    // The capture becomes terminal even if all links already exist or no plan
    // was selected. Its evidence must still match the edition it confirms: the
    // same document, or a later reading of the same page whose academic
    // content has not changed.
    const evidence = await listGuideEditionEvidence(
      [reuse.extractionId, values.extractionId],
      tx,
    );
    const previous = evidence.find(
      (row) => row.extractionId === reuse.extractionId,
    );
    const candidate = evidence.find(
      (row) => row.extractionId === values.extractionId,
    );
    if (
      !previous?.reviewed ||
      !candidate?.reviewed ||
      !(
        sameGuideProvenance(previous, candidate) ||
        sameGuidePage(previous, candidate)
      )
    ) {
      throw new CatalogError("edition_provenance_conflict");
    }
    await associateReviewedEdition(reuse, review, actorUserId, tx);
    return { edition: reuse, changed: false };
  }
  const draft = await insertDraft(
    values,
    validated.editionFields,
    actorUserId,
    tx,
  );
  return publishDraft(
    draft.id,
    current?.id ?? null,
    actorUserId,
    tx,
    hooks,
    review,
  );
}

async function resolvePublication(
  { courseId, academicYear }: Pick<EditionRecord, "courseId" | "academicYear">,
  { origin, editionFields }: ValidatedOrigin,
  tx: DbTransaction,
) {
  // Lock the source first, then take the exclusive side of the analysis fence.
  await tx.execute(
    sql`select pg_advisory_xact_lock(${editionLockHash(courseId, academicYear)})`,
  );
  const current = await currentEdition(courseId, academicYear, tx);
  if (!current) return { current, reuse: null };
  const previous = await getExtractionOrigin(current.extractionId, tx);
  if (!previous) throw new CatalogError("extraction_invalid");
  if (
    isDeepStrictEqual(
      academicContent(current),
      academicContent(editionFields),
    ) &&
    previous.extraction.extractedFields.title ===
      origin.extraction.extractedFields.title
  ) {
    if (
      requiresOriginPlan(previous.connector) !==
      requiresOriginPlan(origin.connector)
    ) {
      throw new CatalogError("edition_provenance_conflict");
    }
    return { current, reuse: current };
  }
  if (origin.capturedAt <= previous.capturedAt) {
    throw new CatalogError("capture_not_newer");
  }
  return { current, reuse: null };
}

async function publishDraft(
  draftId: string,
  previousEditionId: string | null,
  actorUserId: string,
  tx: DbTransaction,
  hooks?: PublishCourseEditionHooks,
  review?: Parameters<typeof associateReviewedEdition>[1],
): Promise<PublishCourseEditionResult> {
  const [edition] = await tx
    .update(courseEdition)
    .set({
      status: "published",
      supersedesEditionId: previousEditionId,
      publishedAt: sql`clock_timestamp()`,
      publishedBy: actorUserId,
    })
    .where(eq(courseEdition.id, draftId))
    .returning();
  if (!edition) throw new Error("Course edition update returned no row");
  await recordAuditEvent(
    {
      actorUserId,
      action: "catalog.edition_published",
      subjectType: "course_edition",
      subjectId: edition.id,
      metadata: {
        courseId: edition.courseId,
        extractionId: edition.extractionId,
        supersedesEditionId: edition.supersedesEditionId,
      },
    },
    tx,
  );
  if (review) await associateReviewedEdition(edition, review, actorUserId, tx);
  if (edition.supersedesEditionId && hooks?.onEditionSuperseded) {
    await hooks.onEditionSuperseded(
      {
        previousEditionId: edition.supersedesEditionId,
        newEditionId: edition.id,
        actorUserId,
      },
      tx,
    );
  }
  if (hooks?.onEditionPublished) {
    await hooks.onEditionPublished(
      { editionId: edition.id, courseId: edition.courseId, actorUserId },
      tx,
    );
  }
  return { edition, changed: true };
}
