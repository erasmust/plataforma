import { recordAuditEvent } from "@ea/audit";
import { type DbTransaction, getDb } from "@ea/db";
import { type Actor, authorize, lockAccountForWrite } from "@ea/identity";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  canManageOwnEmptyProposals,
  type ProposalAuthError,
  pgErrorCode,
  resourceFromProposalRow,
} from "./proposal-auth.ts";
import {
  catalogBlockItems,
  normalizeUuid,
  resolveAndValidateProposalReferences,
} from "./proposal-evidence.ts";
import type { ProposalBlock } from "./proposal-types.ts";
import { proposalDraft, studentContext } from "./schema.ts";
import {
  draftIdSchema,
  MAX_PROPOSAL_DRAFT_BYTES,
  ownerUserIdSchema,
  type ParsedProposalDraftUpdateInput,
  proposalBlockInput,
  proposalDraftDeleteInput,
  proposalDraftSaveInput,
  proposalDraftUpdateInput,
} from "./validation.ts";

export type ProposalDraftRecord = typeof proposalDraft.$inferSelect;

type ProposalScope = Pick<
  ProposalDraftRecord,
  "userId" | "originInstitutionId" | "destinationInstitutionId"
>;

// The web layer supplies the engine reader. Mobility cannot import the engine,
// which itself depends on mobility. Run it on the authorized, validated draft
// in this transaction, never on a request's claimed identity or institution.
// `stored` is what the draft held before, the only proof of an older origin.
export type ProposalAttribution = (
  tx: DbTransaction,
  actor: Actor,
  scope: ProposalScope,
  blocks: readonly ProposalBlock[],
  now: Date,
  stored: readonly ProposalBlock[],
) => Promise<ProposalBlock[]>;

export type ProposalTarget = {
  ownerUserId?: string;
};

export type ListProposalDraftsResult =
  | { ok: true; drafts: ProposalDraftRecord[] }
  | { ok: false; error: ProposalAuthError | "invalid" };

export type GetProposalDraftResult =
  | { ok: true; draft: ProposalDraftRecord }
  | { ok: false; error: ProposalAuthError | "invalid" };

export type SaveProposalDraftResult =
  | { ok: true; draft: ProposalDraftRecord; created: boolean }
  | { ok: false; error: "conflict"; currentRevision: number }
  | {
      ok: false;
      error:
        | ProposalAuthError
        | "invalid"
        | "context_required"
        | "reference"
        | "too_large";
    };

export type DeleteProposalDraftResult =
  | { ok: true; deleted: true; id: string }
  | { ok: false; error: "conflict"; currentRevision: number }
  | { ok: false; error: ProposalAuthError | "invalid" };

function draftBytes(
  data: Pick<
    ProposalDraftRecord,
    "title" | "academicYear" | "period" | "doubts"
  >,
  blocks: ProposalBlock[],
): number {
  const { title, academicYear, period, doubts } = data;
  const draft = { title, academicYear, period, blocks, doubts };
  return Buffer.byteLength(JSON.stringify(draft));
}

/**
 * Measures what is stored, not what arrived: the catalog completes blocks. A
 * draft from before the limit can still be saved if it gets smaller.
 */
function fitsInOneDraft(
  data: ParsedProposalDraftUpdateInput,
  blocks: ProposalBlock[],
  stored?: ProposalDraftRecord,
): boolean {
  const bytes = draftBytes(data, blocks);
  return (
    bytes <= MAX_PROPOSAL_DRAFT_BYTES ||
    (stored !== undefined && bytes < draftBytes(stored, stored.blocks))
  );
}

async function prepareDraftBlocks(
  tx: DbTransaction,
  actor: Actor,
  scope: ProposalScope,
  blocks: ProposalBlock[],
  now: Date,
  attribute: ProposalAttribution | undefined,
  stored: readonly ProposalBlock[],
): Promise<ProposalBlock[] | null> {
  const resolved = await resolveAndValidateProposalReferences(
    tx,
    scope.originInstitutionId,
    scope.destinationInstitutionId,
    blocks,
  );
  if (!resolved.ok) return null;
  if (!attribute) return blocks;

  const attributed = await attribute(tx, actor, scope, blocks, now, stored);
  const prepared: ProposalBlock[] = [];
  for (const block of attributed) {
    if (!block.analysisId) {
      prepared.push(block);
      continue;
    }
    // A verdict must describe the catalog editions, including the fields
    // displayed in the draft. Keep the saved draft valid for subsequent edits.
    const canonical = proposalBlockInput.safeParse({
      ...block,
      ...catalogBlockItems(block, resolved, "draft"),
    });
    if (!canonical.success) return null;
    prepared.push(canonical.data);
  }
  return prepared;
}

/**
 * Lists a student's private proposal drafts ordered by most recently updated.
 * Authorizes `student.proposals.manage` against every row read from PostgreSQL.
 */
export async function listProposalDrafts(
  actor: Actor,
  target: ProposalTarget = {},
  now: Date = new Date(),
): Promise<ListProposalDraftsResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  if (!ownerUserIdSchema.safeParse(target.ownerUserId).success) {
    return { ok: false, error: "invalid" };
  }

  const db = getDb();
  const ownerLookup = target.ownerUserId ?? actor.userId;
  const rows = await db
    .select()
    .from(proposalDraft)
    .where(eq(proposalDraft.userId, ownerLookup))
    .orderBy(desc(proposalDraft.updatedAt), asc(proposalDraft.id));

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
    return { ok: true, drafts: rows };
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
    return { ok: true, drafts: [] };
  }

  if (!canManageOwnEmptyProposals(actor, now)) {
    return { ok: false, error: "forbidden" };
  }

  return { ok: true, drafts: [] };
}

/**
 * Reads a single proposal draft after authorizing `student.proposals.manage`
 * against the `UserResource` built strictly from PostgreSQL. An unknown id is
 * `forbidden`, exactly like another user's id, so a UUID cannot be probed.
 */
export async function getProposalDraft(
  actor: Actor,
  draftId: string,
  now: Date = new Date(),
): Promise<GetProposalDraftResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  const parsedDraftId = draftIdSchema.safeParse(draftId);
  if (!parsedDraftId.success) {
    return { ok: false, error: "invalid" };
  }

  const [row] = await getDb()
    .select()
    .from(proposalDraft)
    .where(eq(proposalDraft.id, parsedDraftId.data));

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
    return { ok: true, draft: row };
  }

  return { ok: false, error: "forbidden" };
}

/**
 * Creates a proposal draft, or updates the one of `draftId` with optimistic
 * concurrency control (`expectedRevision`). Without `draftId`, a destination
 * that already has a draft is always a conflict. When `expectedRevision` does
 * not match the stored `revision`, returns
 * `{ ok: false, error: "conflict", currentRevision }` without overwriting it.
 */
export async function saveProposalDraft(
  actor: Actor,
  input: unknown,
  options: {
    draftId?: string;
    now?: Date;
    attribute?: ProposalAttribution;
  } = {},
): Promise<SaveProposalDraftResult> {
  const now = options.now ?? new Date();
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }

  if (options.draftId !== undefined) {
    const parsedDraftId = draftIdSchema.safeParse(options.draftId);
    if (!parsedDraftId.success) {
      return { ok: false, error: "invalid" };
    }
    const targetDraftId = parsedDraftId.data;

    return getDb().transaction(async (tx) => {
      if (!(await lockAccountForWrite(tx, actor.userId)))
        return { ok: false, error: "unauthenticated" };
      const [row] = await tx
        .select()
        .from(proposalDraft)
        .where(eq(proposalDraft.id, targetDraftId));

      if (!row) {
        // Unknown id: same answer as another user's id (no existence leak).
        return { ok: false, error: "forbidden" };
      }

      const decision = authorize(
        actor,
        "student.proposals.manage",
        resourceFromProposalRow(row),
        now,
      );
      if (!decision.allowed) {
        return { ok: false, error: decision.reason };
      }

      const parsed = proposalDraftUpdateInput.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: "invalid" };
      }
      if (
        parsed.data.destinationInstitutionId !== undefined &&
        parsed.data.destinationInstitutionId !==
          normalizeUuid(row.destinationInstitutionId)
      ) {
        return { ok: false, error: "invalid" };
      }

      if (
        parsed.data.expectedRevision === undefined ||
        parsed.data.expectedRevision !== row.revision
      ) {
        return {
          ok: false,
          error: "conflict",
          currentRevision: row.revision,
        };
      }

      const blocks = await prepareDraftBlocks(
        tx,
        actor,
        row,
        parsed.data.blocks,
        now,
        options.attribute,
        row.blocks,
      );
      if (!blocks) {
        return { ok: false, error: "reference" };
      }
      if (!fitsInOneDraft(parsed.data, blocks, row)) {
        return { ok: false, error: "too_large" };
      }
      // The context, which the attribution locks, goes before the draft. A
      // version may freeze the draft while this waits for it, so the change is
      // dated once the row is held: always later than a version without it.
      const [locked] = await tx
        .select({ revision: proposalDraft.revision })
        .from(proposalDraft)
        .where(eq(proposalDraft.id, row.id))
        .for("update");
      // Deleted meanwhile: the same answer as an unknown id.
      if (!locked) return { ok: false, error: "forbidden" };
      if (locked.revision !== parsed.data.expectedRevision) {
        return {
          ok: false,
          error: "conflict",
          currentRevision: locked.revision,
        };
      }
      const [updated] = await tx
        .update(proposalDraft)
        .set({
          academicYear: parsed.data.academicYear,
          period: parsed.data.period,
          title: parsed.data.title,
          revision: sql`${proposalDraft.revision} + 1`,
          blocks,
          doubts: parsed.data.doubts,
          updatedAt: options.now ?? new Date(),
        })
        .where(eq(proposalDraft.id, row.id))
        .returning();

      if (!updated) {
        throw new Error("proposal_draft update returned no row");
      }

      await recordAuditEvent(
        {
          actorUserId: actor.userId,
          action: "mobility.proposal_draft_updated",
          subjectType: "proposal_draft",
          subjectId: updated.id,
          metadata: { revision: updated.revision },
        },
        tx,
      );

      return { ok: true, draft: updated, created: false };
    });
  }

  if (!canManageOwnEmptyProposals(actor, now)) {
    return { ok: false, error: "forbidden" };
  }

  const parsed = proposalDraftSaveInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "invalid" };
  }

  try {
    return await getDb().transaction(async (tx) => {
      if (!(await lockAccountForWrite(tx, actor.userId)))
        return { ok: false, error: "unauthenticated" };
      const [existing] = await tx
        .select()
        .from(proposalDraft)
        .where(
          and(
            eq(proposalDraft.userId, actor.userId),
            eq(
              proposalDraft.destinationInstitutionId,
              parsed.data.destinationInstitutionId,
            ),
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

        // Its revision does not identify it: another draft of this
        // destination, deleted since, may have had the same one.
        return {
          ok: false,
          error: "conflict",
          currentRevision: existing.revision,
        };
      }

      const [ctx] = await tx
        .select({
          userId: studentContext.userId,
          institutionId: studentContext.institutionId,
        })
        .from(studentContext)
        .where(eq(studentContext.userId, actor.userId));

      if (!ctx) {
        return { ok: false, error: "context_required" };
      }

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

      if (parsed.data.expectedRevision !== undefined) {
        return { ok: false, error: "conflict", currentRevision: 0 };
      }

      const scope = {
        userId: actor.userId,
        originInstitutionId: ctx.institutionId,
        destinationInstitutionId: parsed.data.destinationInstitutionId,
      };
      const blocks = await prepareDraftBlocks(
        tx,
        actor,
        scope,
        parsed.data.blocks,
        now,
        options.attribute,
        [],
      );
      if (!blocks) {
        return { ok: false, error: "reference" };
      }
      if (!fitsInOneDraft(parsed.data, blocks)) {
        return { ok: false, error: "too_large" };
      }
      const [created] = await tx
        .insert(proposalDraft)
        .values({
          ...scope,
          academicYear: parsed.data.academicYear,
          period: parsed.data.period,
          title: parsed.data.title,
          revision: 1,
          blocks,
          doubts: parsed.data.doubts,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      if (!created) {
        throw new Error("proposal_draft insert returned no row");
      }

      await recordAuditEvent(
        {
          actorUserId: actor.userId,
          action: "mobility.proposal_draft_created",
          subjectType: "proposal_draft",
          subjectId: created.id,
          metadata: { revision: created.revision },
        },
        tx,
      );

      return { ok: true, draft: created, created: true };
    });
  } catch (error) {
    const code = pgErrorCode(error);
    if (code === "23505") {
      const [current] = await getDb()
        .select({ revision: proposalDraft.revision })
        .from(proposalDraft)
        .where(
          and(
            eq(proposalDraft.userId, actor.userId),
            eq(
              proposalDraft.destinationInstitutionId,
              parsed.data.destinationInstitutionId,
            ),
          ),
        );
      return {
        ok: false,
        error: "conflict",
        currentRevision: current?.revision ?? 1,
      };
    }
    if (code === "23514") {
      return { ok: false, error: "invalid" };
    }
    throw error;
  }
}

/**
 * Deletes a proposal draft belonging to the authenticated student without
 * touching any immutable saved versions. Like saving, it only acts on the
 * revision the student has seen (`expectedRevision`): another one, or none, is
 * a `conflict` with the `currentRevision`.
 */
export async function deleteProposalDraft(
  actor: Actor,
  draftId: string,
  input: unknown,
  now: Date = new Date(),
): Promise<DeleteProposalDraftResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  const parsedDraftId = draftIdSchema.safeParse(draftId);
  if (!parsedDraftId.success) {
    return { ok: false, error: "invalid" };
  }

  return getDb().transaction(async (tx) => {
    if (!(await lockAccountForWrite(tx, actor.userId)))
      return { ok: false, error: "unauthenticated" };
    const [row] = await tx
      .select()
      .from(proposalDraft)
      .where(eq(proposalDraft.id, parsedDraftId.data));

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

      const parsed = proposalDraftDeleteInput.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: "invalid" };
      }
      const { expectedRevision } = parsed.data;
      if (expectedRevision !== row.revision) {
        return {
          ok: false,
          error: "conflict",
          currentRevision: row.revision,
        };
      }

      const [deleted] = await tx
        .delete(proposalDraft)
        .where(
          and(
            eq(proposalDraft.id, row.id),
            eq(proposalDraft.revision, expectedRevision),
          ),
        )
        .returning({ id: proposalDraft.id });
      if (!deleted) {
        const [latest] = await tx
          .select({ revision: proposalDraft.revision })
          .from(proposalDraft)
          .where(eq(proposalDraft.id, row.id));
        // Deleted meanwhile: the same answer as an unknown id.
        return latest
          ? {
              ok: false,
              error: "conflict",
              currentRevision: latest.revision,
            }
          : { ok: false, error: "forbidden" };
      }
      await recordAuditEvent(
        {
          actorUserId: actor.userId,
          action: "mobility.proposal_draft_deleted",
          subjectType: "proposal_draft",
          subjectId: row.id,
        },
        tx,
      );

      return { ok: true, deleted: true, id: row.id };
    }

    // Unknown id: same answer as another user's id (no existence leak).
    return { ok: false, error: "forbidden" };
  });
}
