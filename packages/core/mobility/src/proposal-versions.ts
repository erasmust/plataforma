import { recordAuditEvent } from "@ea/audit";
import { listEditionSnapshotsByIds } from "@ea/catalog";
import { getDb } from "@ea/db";
import { type Actor, authorize } from "@ea/identity";
import { listInstitutionsByIds, listRulesByIds } from "@ea/institutions";
import { listFragmentsByIds } from "@ea/sources";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  canManageOwnEmptyProposals,
  type ProposalAuthError,
  pgErrorCode,
  resourceFromProposalRow,
} from "./proposal-auth.ts";
import {
  PROPOSAL_RECOMMENDATION_NOTICE,
  PROPOSAL_UNOFFICIAL_MARK,
  type ProposalBlock,
  type ProposalBlockItem,
  type ProposalSnapshot,
  type ProposalSnapshotAnalysisRef,
  type ProposalSnapshotEdition,
  type ProposalSnapshotFragment,
  type ProposalSnapshotInstitution,
  type ProposalSnapshotRule,
} from "./proposal-types.ts";
import { proposalDraft, proposalVersion, studentContext } from "./schema.ts";
import {
  draftIdSchema,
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
      error: ProposalAuthError | "invalid" | "reference" | "conflict";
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
  if (
    target.destinationInstitutionId !== undefined &&
    !versionIdSchema.safeParse(target.destinationInstitutionId).success
  ) {
    return { ok: false, error: "invalid" };
  }

  const db = getDb();
  const ownerLookup = target.ownerUserId ?? actor.userId;
  const whereClause = target.destinationInstitutionId
    ? and(
        eq(proposalVersion.userId, ownerLookup),
        eq(
          proposalVersion.destinationInstitutionId,
          target.destinationInstitutionId,
        ),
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
  if (!versionIdSchema.safeParse(versionId).success) {
    return { ok: false, error: "invalid" };
  }

  const [row] = await getDb()
    .select()
    .from(proposalVersion)
    .where(eq(proposalVersion.id, versionId));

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
 */
export async function saveProposalVersion(
  actor: Actor,
  draftId: string,
  input: unknown,
  now: Date = new Date(),
): Promise<SaveProposalVersionResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  if (!draftIdSchema.safeParse(draftId).success) {
    return { ok: false, error: "invalid" };
  }

  try {
    return await getDb().transaction(async (tx) => {
      const [draft] = await tx
        .select()
        .from(proposalDraft)
        .where(eq(proposalDraft.id, draftId));

      if (draft) {
        const decision = authorize(
          actor,
          "student.proposals.manage",
          resourceFromProposalRow(draft),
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
        return { ok: false, error: draft ? "invalid" : "forbidden" };
      }
      const { idempotencyKey } = parsed.data;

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
        if (existingByKey.draftId === draftId) {
          return { ok: true, version: existingByKey, created: false };
        }
        return { ok: false, error: "conflict" };
      }

      if (!draft) {
        // Unknown draft id (and no replay of an own version): same answer as
        // another user's draft id, never a distinguishable "not found".
        return { ok: false, error: "forbidden" };
      }

      // Serialize version numbering and idempotency per (user, destination).
      const lockKey = `ea.proposal_version:${actor.userId}:${draft.destinationInstitutionId}`;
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
        if (lockedExisting.draftId === draftId) {
          return { ok: true, version: lockedExisting, created: false };
        }
        return { ok: false, error: "conflict" };
      }

      // 1. Freeze institution metadata from @ea/institutions.
      const institutions = await listInstitutionsByIds(
        [draft.originInstitutionId, draft.destinationInstitutionId],
        tx,
      );
      const instById = new Map(institutions.map((i) => [i.id, i]));
      const originInst = instById.get(draft.originInstitutionId);
      const destinationInst = instById.get(draft.destinationInstitutionId);
      if (!originInst || !destinationInst) {
        return { ok: false, error: "reference" };
      }

      // 2. Collect all cross-module references from draft blocks.
      const originEditionIds = new Set<string>();
      const destinationEditionIds = new Set<string>();
      const ruleIds = new Set<string>();
      const fragmentIds = new Set<string>();
      const analysisBlocks = new Map<string, string[]>();

      for (const block of draft.blocks) {
        for (const item of block.originItems) {
          if (item.editionId) originEditionIds.add(item.editionId);
        }
        for (const item of block.destinationItems) {
          if (item.editionId) destinationEditionIds.add(item.editionId);
        }
        for (const ruleId of block.ruleIds) {
          ruleIds.add(ruleId);
        }
        for (const citation of block.citations) {
          if (citation.fragmentId) fragmentIds.add(citation.fragmentId);
        }
        if (block.analysisId) {
          const list = analysisBlocks.get(block.analysisId) ?? [];
          list.push(block.id);
          analysisBlocks.set(block.analysisId, list);
        }
      }

      // 3. Freeze exact course editions from @ea/catalog.
      const allEditionIds = [
        ...new Set([...originEditionIds, ...destinationEditionIds]),
      ];
      const rawEditions = await listEditionSnapshotsByIds(allEditionIds, tx);
      const editionById = new Map(rawEditions.map((ed) => [ed.editionId, ed]));
      for (const id of originEditionIds) {
        const ed = editionById.get(id);
        if (!ed || ed.institutionId !== draft.originInstitutionId) {
          return { ok: false, error: "reference" };
        }
      }
      for (const id of destinationEditionIds) {
        const ed = editionById.get(id);
        if (!ed || ed.institutionId !== draft.destinationInstitutionId) {
          return { ok: false, error: "reference" };
        }
      }

      // 4. Freeze exact rule versions from @ea/institutions.
      const rawRules = await listRulesByIds([...ruleIds], tx);
      if (rawRules.length !== ruleIds.size) {
        return { ok: false, error: "reference" };
      }

      // 5. Freeze exact clean fragments from @ea/sources.
      const rawFragments = await listFragmentsByIds([...fragmentIds], tx);
      if (rawFragments.length !== fragmentIds.size) {
        return { ok: false, error: "reference" };
      }
      const fragmentById = new Map(rawFragments.map((f) => [f.id, f]));

      const enrichItem = (item: ProposalBlockItem): ProposalBlockItem => {
        if (!item.editionId) return { ...item };
        const ed = editionById.get(item.editionId);
        if (!ed) return { ...item };
        return {
          editionId: ed.editionId,
          courseId: ed.courseId,
          code: ed.code,
          title: ed.title,
          creditsValue: ed.creditsValue,
          creditsSystem: ed.creditsSystem,
          period: ed.periodNormalized,
          academicYear: ed.academicYear,
          sourceUrl: ed.sourceUrl ?? item.sourceUrl,
          sourceDate: ed.capturedAt
            ? ed.capturedAt.toISOString()
            : item.sourceDate,
          extractionId: ed.extractionId,
        };
      };

      const frozenBlocks: ProposalBlock[] = draft.blocks.map((block) => ({
        id: block.id,
        status: block.status,
        originItems: block.originItems.map(enrichItem),
        destinationItems: block.destinationItems.map(enrichItem),
        analysisId: block.analysisId,
        ruleIds: [...block.ruleIds],
        citations: block.citations.map((citation) => {
          const frag = citation.fragmentId
            ? fragmentById.get(citation.fragmentId)
            : undefined;
          return {
            fragmentId: citation.fragmentId,
            quote: citation.quote,
            sourceUrl: frag?.sourceUrl ?? citation.sourceUrl,
            capturedAt: frag
              ? frag.capturedAt.toISOString()
              : citation.capturedAt,
            locator: citation.locator,
            textFingerprint: frag?.textFingerprint ?? citation.textFingerprint,
          };
        }),
        notes: block.notes,
      }));

      const snapshotEditions: ProposalSnapshotEdition[] = rawEditions.map(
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

      const snapshotRules: ProposalSnapshotRule[] = rawRules.map((r) => ({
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

      const snapshotFragments: ProposalSnapshotFragment[] = rawFragments.map(
        (f) => ({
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
        }),
      );

      const snapshotAnalyses: ProposalSnapshotAnalysisRef[] = [
        ...analysisBlocks.entries(),
      ]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([analysisId, blockIds]) => ({ analysisId, blockIds }));

      const snapshot: ProposalSnapshot = {
        schemaVersion: 2,
        unofficialMark: PROPOSAL_UNOFFICIAL_MARK,
        notice: PROPOSAL_RECOMMENDATION_NOTICE,
        savedAt: now.toISOString(),
        originInstitution: toSnapshotInstitution(originInst),
        destinationInstitution: toSnapshotInstitution(destinationInst),
        academicYear: draft.academicYear,
        period: draft.period,
        title: draft.title,
        blocks: frozenBlocks,
        editions: snapshotEditions,
        rules: snapshotRules,
        analyses: snapshotAnalyses,
        fragments: snapshotFragments,
        doubts: draft.doubts.map((d) => ({ ...d })),
      };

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
          if (existing.draftId === draftId) {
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
