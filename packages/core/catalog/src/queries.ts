import { type Db, type DbTransaction, getDb } from "@ea/db";
import { allowsUnlinkedEdition, listPublicGuideOrigins } from "@ea/sources";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { type AnyPgColumn, alias } from "drizzle-orm/pg-core";
import {
  course,
  courseEdition,
  planCourse,
  planCourseEdition,
} from "./schema.ts";
import type { Period } from "./validation.ts";

export type EditionRecord = typeof courseEdition.$inferSelect;
export type ScreeningCourseEdition = {
  editionId: string;
  courseId: string;
  institutionId: string;
  code: string;
  title: string;
  academicYear: string;
  creditsValue: string;
  creditsSystem: string;
  periodRaw: string | null;
  periodNormalized: Period;
  languages: string[];
  hasContents: boolean;
  hasLearningOutcomes: boolean;
};
export type EditionFilter = (
  | { courseId: string }
  | { institutionId: string }
  | { studyPlanId: string }
) & { academicYear?: string };

export function isCurrentEdition(db: Db | DbTransaction) {
  const successor = alias(courseEdition, "successor");
  return and(
    eq(courseEdition.status, "published"),
    notExists(
      db
        .select({ id: successor.id })
        .from(successor)
        .where(eq(successor.supersedesEditionId, courseEdition.id)),
    ),
  );
}

/**
 * Join a membership to the edition it actually covers. Reuse can be backed
 * by a different extraction, so match the effective edition, not its capture.
 */
export function planEditionJoin(db: Db | DbTransaction) {
  return and(
    eq(planCourse.courseId, courseEdition.courseId),
    or(
      exists(
        db
          .select({ id: planCourseEdition.editionId })
          .from(planCourseEdition)
          .where(
            and(
              eq(planCourseEdition.studyPlanId, planCourse.studyPlanId),
              eq(planCourseEdition.courseId, courseEdition.courseId),
              eq(planCourseEdition.academicYear, courseEdition.academicYear),
              eq(planCourseEdition.editionId, courseEdition.id),
            ),
          ),
      ),
      allowsUnlinkedEdition(courseEdition.extractionId),
    ),
  );
}

function editionForPlans(
  db: Db | DbTransaction,
  studyPlanIds: readonly string[],
) {
  return exists(
    db
      .select({ id: planCourse.id })
      .from(planCourse)
      .where(
        and(
          inArray(planCourse.studyPlanId, [...new Set(studyPlanIds)]),
          planEditionJoin(db),
        ),
      ),
  );
}

function editionConditions(
  db: Db | DbTransaction,
  filter: EditionFilter,
  current: boolean,
) {
  // A caller can supply multiple scopes together. None may mask a plan.
  const scope = and(
    "courseId" in filter
      ? eq(courseEdition.courseId, filter.courseId)
      : undefined,
    "institutionId" in filter
      ? eq(course.institutionId, filter.institutionId)
      : undefined,
    "studyPlanId" in filter
      ? editionForPlans(db, [filter.studyPlanId])
      : undefined,
  );
  return and(
    scope ?? sql`false`,
    current ? isCurrentEdition(db) : eq(courseEdition.status, "published"),
    filter.academicYear
      ? eq(courseEdition.academicYear, filter.academicYear)
      : undefined,
  );
}

function selectEditions(
  filter: EditionFilter,
  current: boolean,
  db: Db | DbTransaction = getDb(),
) {
  return db
    .select({ edition: courseEdition })
    .from(courseEdition)
    .innerJoin(course, eq(courseEdition.courseId, course.id))
    .where(editionConditions(db, filter, current));
}

/** Public edition fields only. An edition needs a valid original link to appear. */
export async function listPublicEditions(filter: EditionFilter) {
  const db = getDb();
  const rows = await db
    .select({
      code: course.code,
      academicYear: courseEdition.academicYear,
      creditsValue: courseEdition.creditsValue,
      creditsSystem: courseEdition.creditsSystem,
      periodRaw: courseEdition.periodRaw,
      periodNormalized: courseEdition.periodNormalized,
      languages: courseEdition.languages,
      extractionId: courseEdition.extractionId,
    })
    .from(courseEdition)
    .innerJoin(course, eq(courseEdition.courseId, course.id))
    .where(editionConditions(db, filter, true))
    .orderBy(
      asc(course.code),
      asc(course.id),
      desc(courseEdition.academicYear),
    );

  const origins = await listPublicGuideOrigins([
    ...new Set(rows.map(({ extractionId }) => extractionId)),
  ]);
  return rows.flatMap(({ extractionId, ...edition }) => {
    const origin = origins.get(extractionId);
    return origin ? [{ ...edition, ...origin }] : [];
  });
}

/**
 * What publishing a reviewed extraction did, read from the stored records.
 * The caller must know that the extraction was published from its review.
 */
export async function getPublicationOutcome(
  extractionId: string,
): Promise<"published" | "unlisted" | "unchanged"> {
  const db = getDb();
  const [edition] = await db
    .select({ id: courseEdition.id })
    .from(courseEdition)
    .where(
      and(
        eq(courseEdition.extractionId, extractionId),
        eq(courseEdition.status, "published"),
      ),
    )
    .limit(1);
  // The review confirmed an edition that came from another extraction.
  if (!edition) return "unchanged";
  const [link] = await db
    .select({ studyPlanId: planCourseEdition.studyPlanId })
    .from(planCourseEdition)
    .where(
      and(
        eq(planCourseEdition.editionId, edition.id),
        eq(planCourseEdition.extractionId, extractionId),
      ),
    )
    .limit(1);
  return link ? "published" : "unlisted";
}

export async function currentEdition(
  courseId: string,
  academicYear: string,
  tx: DbTransaction,
) {
  const [row] = await selectEditions({ courseId, academicYear }, true, tx);
  return row?.edition ?? null;
}

export async function listCurrentEditions(
  filter: EditionFilter,
): Promise<EditionRecord[]> {
  const rows = await selectEditions(filter, true).orderBy(
    asc(course.code),
    asc(course.id),
    desc(courseEdition.academicYear),
  );
  return rows.map(({ edition }) => edition);
}

export async function listEditionHistory(
  filter: EditionFilter,
): Promise<EditionRecord[]> {
  const rows = await selectEditions(filter, false).orderBy(
    desc(courseEdition.publishedAt),
    desc(courseEdition.id),
  );
  return rows.map(({ edition }) => edition);
}

export async function listPlanCourses(
  studyPlanId: string,
  db: Db | DbTransaction = getDb(),
) {
  return db
    .select({ association: planCourse, course })
    .from(planCourse)
    .innerJoin(course, eq(planCourse.courseId, course.id))
    .where(eq(planCourse.studyPlanId, studyPlanId))
    .orderBy(asc(planCourse.yearOfStudy), asc(course.code));
}

/**
 * Verifies that every unique course ID in `courseIds` exists in `catalog.course`
 * and belongs to `institutionId`. Returns true immediately for an empty list.
 */
export async function verifyCoursesBelongToInstitution(
  institutionId: string,
  courseIds: readonly string[],
  executor: Db | DbTransaction = getDb(),
): Promise<boolean> {
  const uniqueIds = [...new Set(courseIds)];
  if (uniqueIds.length === 0) return true;
  const rows = await executor
    .select({ id: course.id })
    .from(course)
    .where(
      and(
        eq(course.institutionId, institutionId),
        inArray(course.id, uniqueIds),
      ),
    );
  return rows.length === uniqueIds.length;
}

export type EditionSnapshotRecord = {
  editionId: string;
  courseId: string;
  institutionId: string;
  code: string;
  title: string;
  academicYear: string;
  creditsValue: string;
  creditsSystem: string;
  periodRaw: string | null;
  periodNormalized: EditionRecord["periodNormalized"];
  languages: string[];
  extractionId: string;
  status: EditionRecord["status"];
  publishedAt: Date | null;
  sourceUrl: string | null;
  capturedAt: Date | null;
  fieldFragmentRefs: EditionRecord["fieldFragmentRefs"];
};

/**
 * Fetches exact course editions by ID with their course identity and public
 * guide provenance (URL and capture timestamp) for immutable proposal
 * snapshots (I2-10).
 */
export async function listEditionSnapshotsByIds(
  editionIds: readonly string[],
  executor: Db | DbTransaction = getDb(),
): Promise<EditionSnapshotRecord[]> {
  const uniqueIds = [...new Set(editionIds)];
  if (uniqueIds.length === 0) return [];
  const rows = await executor
    .select({
      edition: courseEdition,
      courseId: course.id,
      institutionId: course.institutionId,
      code: course.code,
      courseTitle: course.title,
    })
    .from(courseEdition)
    .innerJoin(course, eq(courseEdition.courseId, course.id))
    .where(inArray(courseEdition.id, uniqueIds))
    .orderBy(asc(courseEdition.id));

  const origins = await listPublicGuideOrigins(
    [...new Set(rows.map((r) => r.edition.extractionId))],
    executor,
  );

  return rows.map((row) => {
    const origin = origins.get(row.edition.extractionId);
    return {
      editionId: row.edition.id,
      courseId: row.courseId,
      institutionId: row.institutionId,
      code: row.code,
      title: origin?.title ?? row.courseTitle,
      academicYear: row.edition.academicYear,
      creditsValue: row.edition.creditsValue,
      creditsSystem: row.edition.creditsSystem,
      periodRaw: row.edition.periodRaw,
      periodNormalized: row.edition.periodNormalized,
      languages: row.edition.languages,
      extractionId: row.edition.extractionId,
      status: row.edition.status,
      publishedAt: row.edition.publishedAt,
      sourceUrl: origin?.sourceUrl ?? null,
      capturedAt: origin?.capturedAt ?? null,
      fieldFragmentRefs: row.edition.fieldFragmentRefs,
    };
  });
}

/**
 * Whether a text says anything but spaces: `btrim(column) <> ''`, which would
 * read every guide whole, with two answers that come first and cost little.
 *
 * - PostgreSQL knows the size of a text, and what it takes once stored,
 *   without opening it. It moves a long one out of its row only after trying
 *   to compress it, and spaces alone shrink to less than a twentieth.
 * - Otherwise, the start of the text is usually enough.
 */
const hasText = (column: AnyPgColumn) => sql<boolean>`case
  when octet_length(${column}) > 500
    and pg_column_size(${column}) between octet_length(${column}) / 20 and octet_length(${column})
    then true
  when btrim(left(${column}, 64)) <> '' then true
  else btrim(coalesce(${column}, '')) <> '' end`;

/**
 * Batch-reads current published editions (I1-08 definition: published without
 * successor) for a list of institutions using a lightweight screening
 * projection without returning full guide texts.
 */
export async function listCurrentEditionsForInstitutions(
  institutionIds: readonly string[],
  options: { academicYear?: string } = {},
  executor: Db | DbTransaction = getDb(),
): Promise<ScreeningCourseEdition[]> {
  const uniqueIds = [...new Set(institutionIds)];
  if (uniqueIds.length === 0) return [];

  return executor
    .select({
      editionId: courseEdition.id,
      courseId: course.id,
      institutionId: course.institutionId,
      code: course.code,
      title: course.title,
      academicYear: courseEdition.academicYear,
      creditsValue: courseEdition.creditsValue,
      creditsSystem: courseEdition.creditsSystem,
      periodRaw: courseEdition.periodRaw,
      periodNormalized: courseEdition.periodNormalized,
      languages: courseEdition.languages,
      hasContents: hasText(courseEdition.contents),
      hasLearningOutcomes: hasText(courseEdition.learningOutcomes),
    })
    .from(courseEdition)
    .innerJoin(course, eq(courseEdition.courseId, course.id))
    .where(
      and(
        inArray(course.institutionId, uniqueIds),
        isCurrentEdition(executor),
        options.academicYear
          ? eq(courseEdition.academicYear, options.academicYear)
          : undefined,
      ),
    )
    .orderBy(
      asc(course.institutionId),
      asc(course.code),
      asc(course.id),
      desc(courseEdition.academicYear),
      desc(courseEdition.id),
    );
}

export type AnalysisCourseEdition = {
  editionId: string;
  courseId: string;
  institutionId: string;
  code: string;
  title: string;
  academicYear: string;
  creditsValue: string;
  creditsSystem: string;
  periodRaw: string | null;
  periodNormalized: Period;
  languages: string[];
  contents: string | null;
  learningOutcomes: string | null;
  extractionId: string;
  fieldFragmentRefs: EditionRecord["fieldFragmentRefs"];
  sourceUrl: string | null;
};

/**
 * Batch-reads current published editions (I1-08 definition: published without
 * successor) for one institution with academic contents, learning outcomes,
 * and batched public origin metadata for `@ea/engine` analysis (I2-06a).
 */
export async function listCurrentAnalysisEditions(
  filter: {
    institutionId: string;
    academicYear?: string;
    courseIds?: readonly string[];
    studyPlanIds?: readonly string[];
  },
  executor: Db | DbTransaction = getDb(),
): Promise<AnalysisCourseEdition[]> {
  const uniqueCourseIds =
    filter.courseIds !== undefined ? [...new Set(filter.courseIds)] : undefined;
  if (uniqueCourseIds?.length === 0 || filter.studyPlanIds?.length === 0) {
    return [];
  }

  const rows = await executor
    .select({
      edition: courseEdition,
      courseId: course.id,
      institutionId: course.institutionId,
      code: course.code,
      courseTitle: course.title,
    })
    .from(courseEdition)
    .innerJoin(course, eq(courseEdition.courseId, course.id))
    .where(
      and(
        eq(course.institutionId, filter.institutionId),
        isCurrentEdition(executor),
        filter.academicYear
          ? eq(courseEdition.academicYear, filter.academicYear)
          : undefined,
        uniqueCourseIds
          ? inArray(courseEdition.courseId, uniqueCourseIds)
          : undefined,
        filter.studyPlanIds
          ? editionForPlans(executor, filter.studyPlanIds)
          : undefined,
      ),
    )
    .orderBy(
      asc(course.code),
      asc(course.id),
      desc(courseEdition.academicYear),
      desc(courseEdition.id),
    );

  const origins = await listPublicGuideOrigins(
    [...new Set(rows.map((row) => row.edition.extractionId))],
    executor,
  );

  return rows.map((row) => {
    const origin = origins.get(row.edition.extractionId);
    return {
      editionId: row.edition.id,
      courseId: row.courseId,
      institutionId: row.institutionId,
      code: row.code,
      title: origin?.title ?? row.courseTitle,
      academicYear: row.edition.academicYear,
      creditsValue: row.edition.creditsValue,
      creditsSystem: row.edition.creditsSystem,
      periodRaw: row.edition.periodRaw,
      periodNormalized: row.edition.periodNormalized,
      languages: [...row.edition.languages],
      contents: row.edition.contents,
      learningOutcomes: row.edition.learningOutcomes,
      extractionId: row.edition.extractionId,
      fieldFragmentRefs: row.edition.fieldFragmentRefs,
      sourceUrl: origin?.sourceUrl ?? null,
    };
  });
}

export type OriginCatalogCourse = {
  courseId: string;
  editionId: string;
  code: string;
  title: string;
  yearOfStudy: number | null;
  character: string | null;
  academicYear: string;
  creditsValue: string;
  creditsSystem: string;
  periodRaw: string | null;
  periodNormalized: Period;
  languages: string[];
  sourceUrl: string | null;
  capturedAt: Date | null;
};

export type CourseSummaryRecord = {
  courseId: string;
  code: string;
  title: string;
  creditsValue: string | null;
  creditsSystem: string | null;
};

function pickOneCurrentEditionByCourse<
  T extends { courseId: string; academicYear: string },
>(rows: readonly T[], preferredAcademicYear?: string | null): Map<string, T> {
  const chosen = new Map<string, T>();
  for (const row of rows) {
    const current = chosen.get(row.courseId);
    if (!current) {
      chosen.set(row.courseId, row);
      continue;
    }
    if (
      preferredAcademicYear &&
      row.academicYear === preferredAcademicYear &&
      current.academicYear !== preferredAcademicYear
    ) {
      chosen.set(row.courseId, row);
    }
  }
  return chosen;
}

/**
 * Prefer the requested year among eligible editions only. Multiple plans
 * can contribute metadata only if they cover the same selected edition.
 */
export async function listOriginCatalogCoursesForStudyPlans(
  filter: {
    institutionId: string;
    studyPlanIds: readonly string[];
    academicYear?: string | null;
  },
  executor: Db | DbTransaction = getDb(),
): Promise<OriginCatalogCourse[]> {
  const uniquePlanIds = [...new Set(filter.studyPlanIds)];
  if (uniquePlanIds.length === 0) return [];

  const editionRows = await executor
    .select({
      code: course.code,
      title: course.title,
      yearOfStudy: planCourse.yearOfStudy,
      character: planCourse.character,
      editionId: courseEdition.id,
      courseId: courseEdition.courseId,
      academicYear: courseEdition.academicYear,
      creditsValue: courseEdition.creditsValue,
      creditsSystem: courseEdition.creditsSystem,
      periodRaw: courseEdition.periodRaw,
      periodNormalized: courseEdition.periodNormalized,
      languages: courseEdition.languages,
      extractionId: courseEdition.extractionId,
    })
    .from(planCourse)
    .innerJoin(course, eq(planCourse.courseId, course.id))
    .innerJoin(courseEdition, planEditionJoin(executor))
    .where(
      and(
        eq(course.institutionId, filter.institutionId),
        inArray(planCourse.studyPlanId, uniquePlanIds),
        isCurrentEdition(executor),
      ),
    )
    .orderBy(
      asc(courseEdition.courseId),
      desc(courseEdition.academicYear),
      desc(courseEdition.id),
    );
  if (editionRows.length === 0) return [];

  const selectedByCourse = pickOneCurrentEditionByCourse(
    editionRows,
    filter.academicYear,
  );
  const planMeta = new Map<
    string,
    { years: Set<number>; characters: Set<string> }
  >();
  for (const row of editionRows) {
    if (selectedByCourse.get(row.courseId)?.editionId !== row.editionId)
      continue;
    let entry = planMeta.get(row.editionId);
    if (!entry) {
      entry = { years: new Set(), characters: new Set() };
      planMeta.set(row.editionId, entry);
    }
    if (row.yearOfStudy !== null) entry.years.add(row.yearOfStudy);
    const character = row.character?.trim();
    if (character) entry.characters.add(character);
  }
  const origins = await listPublicGuideOrigins(
    [...new Set([...selectedByCourse.values()].map((e) => e.extractionId))],
    executor,
  );

  const items: OriginCatalogCourse[] = [];
  for (const [courseId, edition] of selectedByCourse) {
    const meta = planMeta.get(edition.editionId);
    if (!meta) continue;
    const origin = origins.get(edition.extractionId);
    const yearOfStudy =
      meta.years.size === 1 ? ([...meta.years][0] ?? null) : null;
    const character =
      meta.characters.size === 1 ? ([...meta.characters][0] ?? null) : null;
    items.push({
      courseId,
      editionId: edition.editionId,
      code: edition.code,
      title: origin?.title ?? edition.title,
      yearOfStudy,
      character,
      academicYear: edition.academicYear,
      creditsValue: edition.creditsValue,
      creditsSystem: edition.creditsSystem,
      periodRaw: edition.periodRaw,
      periodNormalized: edition.periodNormalized,
      languages: [...edition.languages],
      sourceUrl: origin?.sourceUrl ?? null,
      capturedAt: origin?.capturedAt ?? null,
    });
  }

  items.sort((left, right) => {
    const leftYear = left.yearOfStudy ?? Number.MAX_SAFE_INTEGER;
    const rightYear = right.yearOfStudy ?? Number.MAX_SAFE_INTEGER;
    return (
      leftYear - rightYear ||
      left.code.localeCompare(right.code, "es") ||
      left.courseId.localeCompare(right.courseId)
    );
  });

  return items;
}

/**
 * Verifies that every unique course ID in `courseIds` belongs to `institutionId`,
 * and has a current edition covered by at least one of the selected plans.
 */
export async function verifyCoursesAccreditedForStudyPlans(
  institutionId: string,
  studyPlanIds: readonly string[],
  courseIds: readonly string[],
  executor: Db | DbTransaction = getDb(),
): Promise<boolean> {
  const uniqueCourseIds = [...new Set(courseIds)];
  if (uniqueCourseIds.length === 0) return true;
  if (studyPlanIds.length === 0) return false;

  const rows = await executor
    .selectDistinct({ courseId: course.id })
    .from(course)
    .innerJoin(courseEdition, eq(courseEdition.courseId, course.id))
    .where(
      and(
        eq(course.institutionId, institutionId),
        editionForPlans(executor, studyPlanIds),
        inArray(course.id, uniqueCourseIds),
        isCurrentEdition(executor),
      ),
    );
  return rows.length === uniqueCourseIds.length;
}

/**
 * Returns real identity (code, title) and optional current published credits
 * for specific course IDs of an institution. Used to preserve and display
 * previously selected courses that are no longer in the degree/plan's current
 * published catalog without inventing missing fields.
 */
export async function listCourseSummariesByIds(
  institutionId: string,
  courseIds: readonly string[],
  academicYear?: string | null,
  executor: Db | DbTransaction = getDb(),
): Promise<CourseSummaryRecord[]> {
  const uniqueIds = [...new Set(courseIds)];
  if (uniqueIds.length === 0) return [];

  const courseRows = await executor
    .select({
      courseId: course.id,
      code: course.code,
      title: course.title,
    })
    .from(course)
    .where(
      and(
        eq(course.institutionId, institutionId),
        inArray(course.id, uniqueIds),
      ),
    )
    .orderBy(asc(course.code), asc(course.id));
  if (courseRows.length === 0) return [];

  const editionRows = await executor
    .select({
      courseId: courseEdition.courseId,
      academicYear: courseEdition.academicYear,
      creditsValue: courseEdition.creditsValue,
      creditsSystem: courseEdition.creditsSystem,
    })
    .from(courseEdition)
    .where(
      and(
        inArray(
          courseEdition.courseId,
          courseRows.map((row) => row.courseId),
        ),
        isCurrentEdition(executor),
      ),
    )
    .orderBy(
      asc(courseEdition.courseId),
      desc(courseEdition.academicYear),
      desc(courseEdition.id),
    );
  const editions = pickOneCurrentEditionByCourse(editionRows, academicYear);

  return courseRows.map((row) => {
    const edition = editions.get(row.courseId);
    return {
      courseId: row.courseId,
      code: row.code,
      title: row.title,
      creditsValue: edition?.creditsValue ?? null,
      creditsSystem: edition?.creditsSystem ?? null,
    };
  });
}
