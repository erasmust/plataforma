import { recordAuditEvent } from "@ea/audit";
import { listCourseSummariesByIds } from "@ea/catalog";
import { type DbTransaction, getDb } from "@ea/db";
import { type Actor, authorize, lockAccountForWrite } from "@ea/identity";
import { getPublicDegree } from "@ea/institutions";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { knownIsoDate } from "./iso-date.ts";
import {
  canManageOwnEmptyProposals,
  type ProposalAuthError,
  pgErrorCode,
  resourceFromProposalRow,
} from "./proposal-auth.ts";
import type { ProposalAttribution } from "./proposal-drafts.ts";
import {
  catalogBlockItems,
  normalizeUuid,
  type ResolvedProposalReferences,
  resolveAndValidateProposalReferences,
} from "./proposal-evidence.ts";
import { fitsInPdf } from "./proposal-pdf-readable.ts";
import {
  PROPOSAL_RECOMMENDATION_NOTICE,
  PROPOSAL_UNOFFICIAL_MARK,
  type ProposalBlock,
  type ProposalSnapshot,
  type ProposalSnapshotAnalysisRef,
  type ProposalSnapshotContext,
  type ProposalSnapshotEdition,
  type ProposalSnapshotFragment,
  type ProposalSnapshotInstitution,
  type ProposalSnapshotRule,
} from "./proposal-types.ts";
import { proposalDraft, proposalVersion, studentContext } from "./schema.ts";
import {
  containsForbiddenAcademicStatusTerm,
  draftIdSchema,
  forbiddenAcademicStatusWords,
  ownerUserIdSchema,
  proposalVersionSaveInput,
  versionIdSchema,
} from "./validation.ts";

export type ProposalVersionRecord = typeof proposalVersion.$inferSelect;

export type ListProposalVersionsTarget = {
  ownerUserId?: string;
  destinationInstitutionId?: string;
};

export type ListProposalVersionsResult =
  | { ok: true; versions: ProposalVersionRecord[] }
  | { ok: false; error: ProposalAuthError | "invalid" };

export type GetProposalVersionResult =
  | { ok: true; version: ProposalVersionRecord }
  | { ok: false; error: ProposalAuthError | "invalid" };

export type SaveProposalVersionResult =
  | { ok: true; version: ProposalVersionRecord; created: boolean }
  | {
      ok: false;
      error:
        | ProposalAuthError
        | "invalid"
        | "reference"
        | "conflict"
        | "forbidden_wording"
        | "too_large";
      /** Only when the draft is not at the revision the student has seen. */
      currentRevision?: number;
      /** Only with `forbidden_wording`: what the student wrote. */
      words?: string[];
      /** There are more than those. */
      moreWords?: boolean;
    };

function toSnapshotInstitution(row: {
  id: string;
  code: string;
  name: string;
  country: string;
  website: string;
  erasmusCode: string | null;
  sourceUrl: string;
  sourceQuote: string;
}): ProposalSnapshotInstitution {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    country: row.country,
    website: row.website,
    erasmusCode: row.erasmusCode,
    sourceUrl: row.sourceUrl,
    sourceQuote: row.sourceQuote,
  };
}

function matchesDraftId(
  versionDraftId: string | null,
  canonicalDraftId: string,
): boolean {
  return (
    versionDraftId !== null &&
    normalizeUuid(versionDraftId) === canonicalDraftId
  );
}

/**
 * The degree and the chosen courses that the version leaves out, read from the
 * profile of its owner in the transaction that saves it. Nothing comes from
 * the request, and only this is kept of the profile.
 */
async function readSnapshotContext(
  tx: DbTransaction,
  profile: typeof studentContext.$inferSelect | undefined,
  draft: typeof proposalDraft.$inferSelect,
  resolved: ResolvedProposalReferences,
): Promise<ProposalSnapshotContext> {
  // The profile may be of another university since the draft was made.
  if (profile?.institutionId !== draft.originInstitutionId)
    return { degree: null, outside: null };
  const degree = await getPublicDegree(
    profile.institutionId,
    profile.degreeId,
    tx,
  );
  const chosen = await listCourseSummariesByIds(
    profile.institutionId,
    profile.originCourseIds,
    profile.academicYear,
    tx,
  );
  const joined = draft.blocks.flatMap(
    (block) => catalogBlockItems(block, resolved, "version").originItems,
  );
  const known =
    chosen.length > 0 &&
    chosen.length === new Set(profile.originCourseIds).size;
  return {
    degree: degree?.name ?? null,
    // Without the whole selection nobody can say what is left out of it.
    outside: known
      ? chosen
          .filter(
            (course) =>
              !joined.some((item) =>
                // One joined by hand only has the code that was written.
                item.courseId
                  ? item.courseId === course.courseId
                  : item.code === course.code,
              ),
          )
          .map(({ code, title, creditsValue, creditsSystem }) => ({
            code,
            title,
            creditsValue,
            creditsSystem,
          }))
      : null,
  };
}

function buildProposalSnapshot(
  draft: typeof proposalDraft.$inferSelect,
  resolved: ResolvedProposalReferences,
  context: ProposalSnapshotContext,
  now: Date,
): ProposalSnapshot {
  const analysisBlocks = new Map<string, string[]>();
  for (const block of draft.blocks) {
    if (block.analysisId) {
      const normAnalysisId = normalizeUuid(block.analysisId);
      const list = analysisBlocks.get(normAnalysisId) ?? [];
      list.push(block.id);
      analysisBlocks.set(normAnalysisId, list);
    }
  }

  const frozenBlocks: ProposalBlock[] = draft.blocks.map((block) => ({
    id: block.id,
    status: block.status,
    ...catalogBlockItems(block, resolved, "version"),
    analysisId: block.analysisId ? normalizeUuid(block.analysisId) : null,
    ruleIds: [...new Set(block.ruleIds.map(normalizeUuid))],
    citations: block.citations.map((citation) => {
      const frag = citation.fragmentId
        ? resolved.fragmentById.get(normalizeUuid(citation.fragmentId))
        : undefined;
      return {
        fragmentId: frag ? frag.id : citation.fragmentId,
        quote: citation.quote,
        sourceUrl: frag?.sourceUrl ?? citation.sourceUrl,
        capturedAt: frag
          ? frag.capturedAt.toISOString()
          : knownIsoDate(citation.capturedAt),
        locator: citation.locator,
        textFingerprint: frag?.textFingerprint ?? citation.textFingerprint,
      };
    }),
    notes: block.notes,
  }));

  const snapshotEditions: ProposalSnapshotEdition[] = resolved.rawEditions.map(
    (ed) => ({
      editionId: ed.editionId,
      courseId: ed.courseId,
      institutionId: ed.institutionId,
      code: ed.code,
      title: ed.title,
      academicYear: ed.academicYear,
      creditsValue: ed.creditsValue,
      creditsSystem: ed.creditsSystem,
      periodRaw: ed.periodRaw,
      periodNormalized: ed.periodNormalized,
      languages: [...ed.languages],
      extractionId: ed.extractionId,
      status: ed.status,
      publishedAt: ed.publishedAt ? ed.publishedAt.toISOString() : null,
      sourceUrl: ed.sourceUrl,
      capturedAt: ed.capturedAt ? ed.capturedAt.toISOString() : null,
    }),
  );

  const snapshotRules: ProposalSnapshotRule[] = resolved.rawRules.map((r) => ({
    id: r.id,
    institutionId: r.institutionId,
    centreId: r.centreId,
    degreeId: r.degreeId,
    studyPlanId: r.studyPlanId,
    previousId: r.previousId,
    type: r.type,
    status: r.status,
    validFrom: r.validFrom,
    validUntil: r.validUntil,
    params: { ...r.params },
    sourceUrl: r.sourceUrl,
    sourceQuote: r.sourceQuote,
  }));

  const snapshotFragments: ProposalSnapshotFragment[] =
    resolved.rawFragments.map((f) => ({
      fragmentId: f.id,
      extractionId: f.extractionId,
      captureId: f.captureId,
      field: f.field,
      orderIndex: f.orderIndex,
      text: f.text,
      locator: { ...(f.locator as Record<string, unknown>) },
      sourceUrl: f.sourceUrl,
      capturedAt: f.capturedAt.toISOString(),
      textFingerprint: f.textFingerprint,
    }));

  const snapshotAnalyses: ProposalSnapshotAnalysisRef[] = [
    ...analysisBlocks.entries(),
  ]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([analysisId, blockIds]) => ({ analysisId, blockIds }));

  return {
    schemaVersion: 4,
    unofficialMark: PROPOSAL_UNOFFICIAL_MARK,
    notice: PROPOSAL_RECOMMENDATION_NOTICE,
    savedAt: now.toISOString(),
    originInstitution: toSnapshotInstitution(resolved.originInstitution),
    destinationInstitution: toSnapshotInstitution(
      resolved.destinationInstitution,
    ),
    academicYear: draft.academicYear,
    period: draft.period,
    title: draft.title,
    blocks: frozenBlocks,
    editions: snapshotEditions,
    rules: snapshotRules,
    analyses: snapshotAnalyses,
    fragments: snapshotFragments,
    doubts: draft.doubts.map((d) => ({ ...d })),
    context,
  };
}

/**
 * Lists immutable saved proposal versions for the authenticated student,
 * ordered by version number descending. Authorizes `student.proposals.manage`
 * against every row read from PostgreSQL.
 */
export async function listProposalVersions(
  actor: Actor,
  target: ListProposalVersionsTarget = {},
  now: Date = new Date(),
): Promise<ListProposalVersionsResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  if (!ownerUserIdSchema.safeParse(target.ownerUserId).success) {
    return { ok: false, error: "invalid" };
  }
  let destinationInstitutionId: string | undefined;
  if (target.destinationInstitutionId !== undefined) {
    const parsedDest = versionIdSchema.safeParse(
      target.destinationInstitutionId,
    );
    if (!parsedDest.success) {
      return { ok: false, error: "invalid" };
    }
    destinationInstitutionId = parsedDest.data;
  }

  const db = getDb();
  const ownerLookup = target.ownerUserId ?? actor.userId;
  const whereClause = destinationInstitutionId
    ? and(
        eq(proposalVersion.userId, ownerLookup),
        eq(proposalVersion.destinationInstitutionId, destinationInstitutionId),
      )
    : eq(proposalVersion.userId, ownerLookup);

  const rows = await db
    .select()
    .from(proposalVersion)
    .where(whereClause)
    .orderBy(
      desc(proposalVersion.versionNumber),
      desc(proposalVersion.createdAt),
      asc(proposalVersion.id),
    );

  if (rows.length > 0) {
    for (const row of rows) {
      const decision = authorize(
        actor,
        "student.proposals.manage",
        resourceFromProposalRow(row),
        now,
      );
      if (!decision.allowed) {
        return { ok: false, error: decision.reason };
      }
    }
    return { ok: true, versions: rows };
  }

  if (target.ownerUserId && target.ownerUserId !== actor.userId) {
    const decision = authorize(
      actor,
      "student.proposals.manage",
      { kind: "user", ownerUserId: target.ownerUserId, institutionId: null },
      now,
    );
    return {
      ok: false,
      error: decision.allowed ? "forbidden" : decision.reason,
    };
  }

  const [ctx] = await db
    .select({
      userId: studentContext.userId,
      institutionId: studentContext.institutionId,
    })
    .from(studentContext)
    .where(eq(studentContext.userId, actor.userId));

  if (ctx) {
    const decision = authorize(
      actor,
      "student.proposals.manage",
      {
        kind: "user",
        ownerUserId: ctx.userId,
        institutionId: ctx.institutionId,
      },
      now,
    );
    if (!decision.allowed) {
      return { ok: false, error: decision.reason };
    }
    return { ok: true, versions: [] };
  }

  if (!canManageOwnEmptyProposals(actor, now)) {
    return { ok: false, error: "forbidden" };
  }

  return { ok: true, versions: [] };
}

/**
 * Reads a single immutable saved proposal version directly from its stored
 * snapshot without recalculating anything. Authorizes `student.proposals.manage`
 * against the PostgreSQL row. An unknown id is `forbidden`, exactly like another
 * user's id, so a UUID cannot be probed.
 */
export async function getProposalVersion(
  actor: Actor,
  versionId: string,
  now: Date = new Date(),
): Promise<GetProposalVersionResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  const parsedVersionId = versionIdSchema.safeParse(versionId);
  if (!parsedVersionId.success) {
    return { ok: false, error: "invalid" };
  }

  const [row] = await getDb()
    .select()
    .from(proposalVersion)
    .where(eq(proposalVersion.id, parsedVersionId.data));

  if (row) {
    const decision = authorize(
      actor,
      "student.proposals.manage",
      resourceFromProposalRow(row),
      now,
    );
    if (!decision.allowed) {
      return { ok: false, error: decision.reason };
    }
    return { ok: true, version: row };
  }

  return { ok: false, error: "forbidden" };
}

/**
 * Saves an immutable, self-contained proposal version from an existing draft
 * with idempotency by `(userId, idempotencyKey)`.
 *
 * Resolves live institution metadata, catalog course editions, rule versions
 * and cited fragments at save time so later source updates never alter the
 * saved version.
 *
 * A new version only freezes the revision the student has seen
 * (`expectedRevision`): another one, or none, is a `conflict` with the
 * `currentRevision`. A retry of a version already saved replays it first.
 */
export async function saveProposalVersion(
  actor: Actor,
  draftId: string,
  input: unknown,
  now: Date = new Date(),
  attribute?: ProposalAttribution,
): Promise<SaveProposalVersionResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  const parsedDraftId = draftIdSchema.safeParse(draftId);
  if (!parsedDraftId.success) {
    return { ok: false, error: "invalid" };
  }
  const canonicalDraftId = parsedDraftId.data;

  try {
    return await getDb().transaction(async (tx) => {
      if (!(await lockAccountForWrite(tx, actor.userId)))
        return { ok: false, error: "unauthenticated" };
      const [found] = await tx
        .select()
        .from(proposalDraft)
        .where(eq(proposalDraft.id, canonicalDraftId));

      if (found) {
        const decision = authorize(
          actor,
          "student.proposals.manage",
          resourceFromProposalRow(found),
          now,
        );
        if (!decision.allowed) {
          return { ok: false, error: decision.reason };
        }
      } else if (!canManageOwnEmptyProposals(actor, now)) {
        return { ok: false, error: "forbidden" };
      }

      const parsed = proposalVersionSaveInput.safeParse(input);
      if (!parsed.success) {
        // An unknown draft id must look like another user's id, so the body is
        // not even reported as invalid until the draft is known to be the actor's.
        return { ok: false, error: found ? "invalid" : "forbidden" };
      }
      const { idempotencyKey, expectedRevision } = parsed.data;

      // Check idempotency before requiring the draft to still exist: if the
      // student already created this version and later deleted the draft, a
      // retry with the same `(draftId, idempotencyKey)` still replays cleanly.
      const [existingByKey] = await tx
        .select()
        .from(proposalVersion)
        .where(
          and(
            eq(proposalVersion.userId, actor.userId),
            eq(proposalVersion.idempotencyKey, idempotencyKey),
          ),
        );

      if (existingByKey) {
        const existingDecision = authorize(
          actor,
          "student.proposals.manage",
          resourceFromProposalRow(existingByKey),
          now,
        );
        if (!existingDecision.allowed) {
          return { ok: false, error: existingDecision.reason };
        }
        if (matchesDraftId(existingByKey.draftId, canonicalDraftId)) {
          return { ok: true, version: existingByKey, created: false };
        }
        return { ok: false, error: "conflict" };
      }

      if (!found) {
        // Unknown draft id (and no replay of an own version): same answer as
        // another user's draft id, never a distinguishable "not found".
        return { ok: false, error: "forbidden" };
      }

      // Serialize version numbering and idempotency per (user, destination).
      const lockKey = `ea.proposal_version:${actor.userId}:${found.destinationInstitutionId}`;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

      // Re-check idempotency after acquiring the lock.
      const [lockedExisting] = await tx
        .select()
        .from(proposalVersion)
        .where(
          and(
            eq(proposalVersion.userId, actor.userId),
            eq(proposalVersion.idempotencyKey, idempotencyKey),
          ),
        );
      if (lockedExisting) {
        if (matchesDraftId(lockedExisting.draftId, canonicalDraftId)) {
          return { ok: true, version: lockedExisting, created: false };
        }
        return { ok: false, error: "conflict" };
      }

      // The draft may have been saved or deleted while this waited: freeze only
      // the row locked here. Like every other write, take the account first,
      // then the context, which the attribution reads, and the draft last.
      const [profile] = await tx
        .select()
        .from(studentContext)
        .where(eq(studentContext.userId, actor.userId))
        .for("share");
      const [draft] = await tx
        .select()
        .from(proposalDraft)
        .where(eq(proposalDraft.id, canonicalDraftId))
        .for("share");
      if (!draft) return { ok: false, error: "forbidden" };

      if (expectedRevision !== draft.revision) {
        return {
          ok: false,
          error: "conflict",
          currentRevision: draft.revision,
        };
      }

      // Old drafts can predate validation. Recheck new snapshots only, after
      // both idempotency checks, without rewriting the draft or saved versions.
      const blocks = attribute
        ? await attribute(tx, actor, draft, draft.blocks, now, draft.blocks)
        : draft.blocks;
      // After the attribution, which decides what an evaluated block cites.
      const resolved = await resolveAndValidateProposalReferences(
        tx,
        draft.originInstitutionId,
        draft.destinationInstitutionId,
        blocks,
      );
      if (!resolved.ok) {
        return resolved;
      }

      const frozen = { ...draft, blocks };
      const snapshot = buildProposalSnapshot(
        frozen,
        resolved,
        await readSnapshotContext(tx, profile, frozen, resolved),
        now,
      );

      const written = [
        draft.title,
        ...draft.blocks.map((block) => block.notes ?? ""),
        ...draft.doubts.map((doubt) => doubt.text),
      ];
      if (written.some(containsForbiddenAcademicStatusTerm)) {
        return {
          ok: false,
          error: "forbidden_wording",
          ...forbiddenAcademicStatusWords(written),
        };
      }

      const [latestVersion] = await tx
        .select({
          maxVersion: sql<number>`COALESCE(MAX(${proposalVersion.versionNumber}), 0)::integer`,
        })
        .from(proposalVersion)
        .where(
          and(
            eq(proposalVersion.userId, actor.userId),
            eq(
              proposalVersion.destinationInstitutionId,
              draft.destinationInstitutionId,
            ),
          ),
        );

      const nextVersionNumber = (latestVersion?.maxVersion ?? 0) + 1;

      // A saved version cannot change, so it must be possible to export it.
      if (!(await fitsInPdf(snapshot, nextVersionNumber))) {
        return { ok: false, error: "too_large" };
      }

      const [created] = await tx
        .insert(proposalVersion)
        .values({
          draftId: draft.id,
          userId: actor.userId,
          originInstitutionId: draft.originInstitutionId,
          destinationInstitutionId: draft.destinationInstitutionId,
          versionNumber: nextVersionNumber,
          idempotencyKey,
          snapshot,
          createdAt: now,
        })
        .returning();

      if (!created) {
        throw new Error("proposal_version insert returned no row");
      }

      await recordAuditEvent(
        {
          actorUserId: actor.userId,
          action: "mobility.proposal_version_created",
          subjectType: "proposal_version",
          subjectId: created.id,
          metadata: {
            draftId: draft.id,
            versionNumber: created.versionNumber,
          },
        },
        tx,
      );

      return { ok: true, version: created, created: true };
    });
  } catch (error) {
    const code = pgErrorCode(error);
    if (code === "23505") {
      const parsed = proposalVersionSaveInput.safeParse(input);
      if (parsed.success) {
        const [existing] = await getDb()
          .select()
          .from(proposalVersion)
          .where(
            and(
              eq(proposalVersion.userId, actor.userId),
              eq(proposalVersion.idempotencyKey, parsed.data.idempotencyKey),
            ),
          );
        if (existing) {
          const decision = authorize(
            actor,
            "student.proposals.manage",
            resourceFromProposalRow(existing),
            now,
          );
          if (!decision.allowed) {
            return { ok: false, error: decision.reason };
          }
          if (matchesDraftId(existing.draftId, canonicalDraftId)) {
            return { ok: true, version: existing, created: false };
          }
        }
      }
      return { ok: false, error: "conflict" };
    }
    if (code === "23514") {
      return { ok: false, error: "invalid" };
    }
    throw error;
  }
}
