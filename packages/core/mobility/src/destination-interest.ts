import { recordAuditEvent } from "@ea/audit";
import { type DbTransaction, getDb } from "@ea/db";
import {
  type Actor,
  authorize,
  lockAccountForWrite,
  type UserResource,
} from "@ea/identity";
import { resolveDestinationReference } from "@ea/institutions";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { destinationInterest, studentContext } from "./schema.ts";
import {
  destinationInterestAddInput,
  destinationInterestUpdateInput,
  interestIdSchema,
  MAX_FINALISTS,
  ownerUserIdSchema,
} from "./validation.ts";

export type DestinationInterestRecord = typeof destinationInterest.$inferSelect;

export type DestinationInterestTarget = {
  ownerUserId?: string;
};

export type DestinationInterestAuthError =
  "unauthenticated" | "forbidden" | "mfa_required";

export type ListDestinationInterestsResult =
  | { ok: true; interests: DestinationInterestRecord[] }
  | { ok: false; error: DestinationInterestAuthError | "invalid" };

export type GetDestinationInterestResult =
  | { ok: true; interest: DestinationInterestRecord }
  | { ok: false; error: DestinationInterestAuthError | "invalid" };

export type AddDestinationInterestResult =
  | { ok: true; interest: DestinationInterestRecord }
  | {
      ok: false;
      error:
        | DestinationInterestAuthError
        | "invalid"
        | "context_required"
        | "reference"
        | "conflict"
        | "limit";
    };

export type UpdateDestinationInterestResult =
  | { ok: true; interest: DestinationInterestRecord }
  | {
      ok: false;
      error: DestinationInterestAuthError | "invalid" | "reference" | "limit";
    };

export type RemoveDestinationInterestResult =
  | {
      ok: true;
      deleted: true;
      id: string;
      /** The row as it was when it was deleted, to bring it back as it was. */
      interest: DestinationInterestRecord;
    }
  | { ok: false; error: DestinationInterestAuthError | "invalid" };

export type ClearDestinationInterestsResult =
  | { ok: true; deletedCount: number; ids: string[] }
  | { ok: false; error: DestinationInterestAuthError | "invalid" };

function resourceFromRow(row: {
  userId: string;
  originInstitutionId: string;
}): UserResource {
  return {
    kind: "user",
    ownerUserId: row.userId,
    institutionId: row.originInstitutionId,
  };
}

/**
 * Checks whether an authenticated actor has an active student membership
 * covering their own shortlist when no destination rows exist yet.
 */
function canManageOwnEmptyDestinations(
  actor: Extract<Actor, { kind: "user" }>,
  now: Date,
): boolean {
  const globalDecision = authorize(
    actor,
    "student.destinations.manage",
    { kind: "user", ownerUserId: actor.userId, institutionId: null },
    now,
  );
  if (globalDecision.allowed) return true;

  return actor.memberships.some((m) => {
    if (m.role !== "student" || m.scopeType !== "institution" || !m.scopeId) {
      return false;
    }
    return authorize(
      actor,
      "student.destinations.manage",
      { kind: "user", ownerUserId: actor.userId, institutionId: m.scopeId },
      now,
    ).allowed;
  });
}

function mapPgError(
  error: unknown,
): { ok: false; error: "conflict" | "invalid" } | null {
  if (
    error instanceof Error &&
    error.cause &&
    typeof error.cause === "object" &&
    "code" in error.cause
  ) {
    if (error.cause.code === "23505") return { ok: false, error: "conflict" };
    if (error.cause.code === "23514") return { ok: false, error: "invalid" };
  }
  return null;
}

/** Whether a saved destination is one of the finalists. */
export function isFinalist(interest: { priority: number | null }): boolean {
  return interest.priority !== null && interest.priority <= MAX_FINALISTS;
}

/**
 * Priority of a destination that joins the finalists, or null when they are
 * already three. Requests of the same student wait for each other, so two at
 * once never leave four.
 */
async function finalistPlace(
  tx: DbTransaction,
  userId: string,
  { interestId, asked }: { interestId?: string; asked?: number },
): Promise<number | null> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`ea.mobility.finalists:${userId}`}, 0))`,
  );
  const rows = await tx
    .select({
      id: destinationInterest.id,
      priority: destinationInterest.priority,
    })
    .from(destinationInterest)
    .where(eq(destinationInterest.userId, userId));
  const own = rows.find((row) => row.id === interestId);
  const others = rows.filter((row) => row.id !== interestId && isFinalist(row));
  if (others.length >= MAX_FINALISTS && !(own && isFinalist(own))) return null;
  // The place asked for may be somebody else's: then it keeps its own or, if
  // it has none, takes the first free one.
  const taken = new Set(others.map((row) => row.priority));
  const places = Array.from({ length: MAX_FINALISTS }, (_, i) => i + 1);
  const free = [asked, own?.priority, ...places].find(
    (place) =>
      place != null && isFinalist({ priority: place }) && !taken.has(place),
  );
  return free ?? own?.priority ?? null;
}

/**
 * Lists a student's shortlisted destinations ordered by priority (ascending,
 * unprioritized last), creation timestamp and id.
 * Authorizes `student.destinations.manage` against every row read from
 * PostgreSQL (never trusting request-provided ownership or institution).
 */
export async function listDestinationInterests(
  actor: Actor,
  target: DestinationInterestTarget = {},
  now: Date = new Date(),
): Promise<ListDestinationInterestsResult> {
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
    .from(destinationInterest)
    .where(eq(destinationInterest.userId, ownerLookup))
    .orderBy(
      asc(destinationInterest.priority),
      asc(destinationInterest.createdAt),
      asc(destinationInterest.id),
    );

  if (rows.length > 0) {
    for (const row of rows) {
      const decision = authorize(
        actor,
        "student.destinations.manage",
        resourceFromRow(row),
        now,
      );
      if (!decision.allowed) {
        return { ok: false, error: decision.reason };
      }
    }
    return { ok: true, interests: rows };
  }

  if (target.ownerUserId && target.ownerUserId !== actor.userId) {
    const decision = authorize(
      actor,
      "student.destinations.manage",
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
    const ctxDecision = authorize(
      actor,
      "student.destinations.manage",
      {
        kind: "user",
        ownerUserId: ctx.userId,
        institutionId: ctx.institutionId,
      },
      now,
    );
    if (!ctxDecision.allowed) {
      return { ok: false, error: ctxDecision.reason };
    }
    return { ok: true, interests: [] };
  }

  if (!canManageOwnEmptyDestinations(actor, now)) {
    return { ok: false, error: "forbidden" };
  }

  return { ok: true, interests: [] };
}

/**
 * Reads a single destination interest entry after authorizing
 * `student.destinations.manage` against a `UserResource` built strictly from
 * the PostgreSQL row. An unknown id is `forbidden`, exactly like the id of
 * another user's entry, so the answer never reveals whether a UUID exists.
 */
export async function getDestinationInterest(
  actor: Actor,
  interestId: string,
  now: Date = new Date(),
): Promise<GetDestinationInterestResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  if (!interestIdSchema.safeParse(interestId).success) {
    return { ok: false, error: "invalid" };
  }

  const [row] = await getDb()
    .select()
    .from(destinationInterest)
    .where(eq(destinationInterest.id, interestId));

  if (row) {
    const decision = authorize(
      actor,
      "student.destinations.manage",
      resourceFromRow(row),
      now,
    );
    if (!decision.allowed) {
      return { ok: false, error: decision.reason };
    }
    return { ok: true, interest: row };
  }

  return { ok: false, error: "forbidden" };
}

/**
 * Adds a destination institution to the authenticated student's private
 * shortlist (one entry per destination, without creating a separate dossier).
 *
 * `originInstitutionId` is always read from the student's stored
 * `student_context` in PostgreSQL (never accepted from the request body).
 */
export async function addDestinationInterest(
  actor: Actor,
  input: unknown,
  now: Date = new Date(),
): Promise<AddDestinationInterestResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  if (!canManageOwnEmptyDestinations(actor, now)) {
    return { ok: false, error: "forbidden" };
  }

  const parsed = destinationInterestAddInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "invalid" };
  }

  try {
    return await getDb().transaction(async (tx) => {
      if (!(await lockAccountForWrite(tx, actor.userId)))
        return { ok: false, error: "unauthenticated" };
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
        "student.destinations.manage",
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

      const ref = await resolveDestinationReference(
        {
          originInstitutionId: ctx.institutionId,
          destinationInstitutionId: parsed.data.destinationInstitutionId,
          offerId: parsed.data.offerId,
        },
        tx,
      );
      if (!ref.valid) {
        return { ok: false, error: "reference" };
      }

      let { priority } = parsed.data;
      if (parsed.data.finalist || isFinalist({ priority })) {
        priority = await finalistPlace(tx, actor.userId, {
          asked: priority ?? undefined,
        });
        if (priority === null) return { ok: false, error: "limit" };
      }

      const [created] = await tx
        .insert(destinationInterest)
        .values({
          userId: actor.userId,
          originInstitutionId: ctx.institutionId,
          destinationInstitutionId: ref.destinationInstitutionId,
          offerId: ref.offerId,
          priority,
          notes: parsed.data.notes,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!created) {
        throw new Error("destination_interest insert returned no row");
      }

      await recordAuditEvent(
        {
          actorUserId: actor.userId,
          action: "mobility.destination_added",
          subjectType: "destination_interest",
          subjectId: created.id,
        },
        tx,
      );

      return { ok: true, interest: created };
    });
  } catch (error) {
    const mapped = mapPgError(error);
    if (mapped) return mapped;
    throw error;
  }
}

/**
 * Updates mutable fields (`offerId`, `priority`, `notes`) of a shortlisted
 * destination. Always authorizes against the PostgreSQL row before validating
 * the payload so tampered IDs return `forbidden` without leaking existence.
 */
export async function updateDestinationInterest(
  actor: Actor,
  interestId: string,
  input: unknown,
  now: Date = new Date(),
): Promise<UpdateDestinationInterestResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  if (!interestIdSchema.safeParse(interestId).success) {
    return { ok: false, error: "invalid" };
  }

  try {
    return await getDb().transaction(async (tx) => {
      if (!(await lockAccountForWrite(tx, actor.userId)))
        return { ok: false, error: "unauthenticated" };
      const [row] = await tx
        .select()
        .from(destinationInterest)
        .where(eq(destinationInterest.id, interestId));

      if (!row) {
        // Unknown id: same answer as another user's id (no existence leak).
        return { ok: false, error: "forbidden" };
      }

      const decision = authorize(
        actor,
        "student.destinations.manage",
        resourceFromRow(row),
        now,
      );
      if (!decision.allowed) {
        return { ok: false, error: decision.reason };
      }

      const parsed = destinationInterestUpdateInput.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: "invalid" };
      }

      if (parsed.data.offerId !== undefined && parsed.data.offerId !== null) {
        const ref = await resolveDestinationReference(
          {
            originInstitutionId: row.originInstitutionId,
            destinationInstitutionId: row.destinationInstitutionId,
            offerId: parsed.data.offerId,
          },
          tx,
        );
        if (!ref.valid) {
          return { ok: false, error: "reference" };
        }
      }

      const patch: Partial<
        Pick<
          DestinationInterestRecord,
          "offerId" | "priority" | "notes" | "updatedAt"
        >
      > = {
        updatedAt: now,
      };
      if (parsed.data.offerId !== undefined) {
        patch.offerId = parsed.data.offerId;
      }
      const { finalist, priority } = parsed.data;
      if (finalist || (priority !== undefined && isFinalist({ priority }))) {
        const place = await finalistPlace(tx, row.userId, {
          interestId: row.id,
          asked: priority ?? undefined,
        });
        if (place === null) return { ok: false, error: "limit" };
        patch.priority = place;
      } else if (priority !== undefined) {
        patch.priority = priority;
      } else if (finalist === false && isFinalist(row)) {
        // An order given outside the finalists is not touched.
        patch.priority = null;
      }
      if (parsed.data.notes !== undefined) {
        patch.notes = parsed.data.notes;
      }

      const [updated] = await tx
        .update(destinationInterest)
        .set(patch)
        .where(eq(destinationInterest.id, row.id))
        .returning();
      // Another request deleted it first: like any id that does not exist.
      if (!updated) return { ok: false, error: "forbidden" };

      await recordAuditEvent(
        {
          actorUserId: actor.userId,
          action: "mobility.destination_updated",
          subjectType: "destination_interest",
          subjectId: updated.id,
        },
        tx,
      );

      return { ok: true, interest: updated };
    });
  } catch (error) {
    const mapped = mapPgError(error);
    if (mapped?.error === "invalid") {
      return { ok: false, error: "invalid" };
    }
    throw error;
  }
}

/**
 * Removes a single destination from the student's private shortlist after
 * authorizing `student.destinations.manage` against the PostgreSQL row.
 */
export async function removeDestinationInterest(
  actor: Actor,
  interestId: string,
  now: Date = new Date(),
): Promise<RemoveDestinationInterestResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  if (!interestIdSchema.safeParse(interestId).success) {
    return { ok: false, error: "invalid" };
  }

  return getDb().transaction(async (tx) => {
    if (!(await lockAccountForWrite(tx, actor.userId)))
      return { ok: false, error: "unauthenticated" };
    const [row] = await tx
      .select()
      .from(destinationInterest)
      .where(eq(destinationInterest.id, interestId));

    if (row) {
      const decision = authorize(
        actor,
        "student.destinations.manage",
        resourceFromRow(row),
        now,
      );
      if (!decision.allowed) {
        return { ok: false, error: decision.reason };
      }

      // Another tab may have changed it since the read: this is what is lost.
      const [removed] = await tx
        .delete(destinationInterest)
        .where(eq(destinationInterest.id, row.id))
        .returning();
      // Another request deleted it first: like any id that does not exist.
      if (!removed) return { ok: false, error: "forbidden" };
      await recordAuditEvent(
        {
          actorUserId: actor.userId,
          action: "mobility.destination_removed",
          subjectType: "destination_interest",
          subjectId: row.id,
        },
        tx,
      );
      return { ok: true, deleted: true, id: row.id, interest: removed };
    }

    // Unknown id: same answer as another user's id (no existence leak).
    return { ok: false, error: "forbidden" };
  });
}

/**
 * Clears all destination interests belonging to the authenticated student
 * (self-deletion, I3-03). Every stored row is authorized before any deletion.
 */
export async function clearDestinationInterests(
  actor: Actor,
  target: DestinationInterestTarget = {},
  now: Date = new Date(),
): Promise<ClearDestinationInterestsResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  if (!ownerUserIdSchema.safeParse(target.ownerUserId).success) {
    return { ok: false, error: "invalid" };
  }

  return getDb().transaction(async (tx) => {
    if (!(await lockAccountForWrite(tx, actor.userId)))
      return { ok: false, error: "unauthenticated" };
    const ownerLookup = target.ownerUserId ?? actor.userId;
    const rows = await tx
      .select()
      .from(destinationInterest)
      .where(eq(destinationInterest.userId, ownerLookup))
      .orderBy(asc(destinationInterest.id));

    if (rows.length > 0) {
      for (const row of rows) {
        const decision = authorize(
          actor,
          "student.destinations.manage",
          resourceFromRow(row),
          now,
        );
        if (!decision.allowed) {
          return { ok: false, error: decision.reason };
        }
      }

      const ids = rows.map((row) => row.id);
      await tx
        .delete(destinationInterest)
        .where(inArray(destinationInterest.id, ids));

      for (const id of ids) {
        await recordAuditEvent(
          {
            actorUserId: actor.userId,
            action: "mobility.destination_removed",
            subjectType: "destination_interest",
            subjectId: id,
          },
          tx,
        );
      }

      return { ok: true, deletedCount: ids.length, ids };
    }

    if (target.ownerUserId && target.ownerUserId !== actor.userId) {
      const decision = authorize(
        actor,
        "student.destinations.manage",
        { kind: "user", ownerUserId: target.ownerUserId, institutionId: null },
        now,
      );
      return {
        ok: false,
        error: decision.allowed ? "forbidden" : decision.reason,
      };
    }

    const [ctx] = await tx
      .select({
        userId: studentContext.userId,
        institutionId: studentContext.institutionId,
      })
      .from(studentContext)
      .where(eq(studentContext.userId, actor.userId));

    if (ctx) {
      const ctxDecision = authorize(
        actor,
        "student.destinations.manage",
        {
          kind: "user",
          ownerUserId: ctx.userId,
          institutionId: ctx.institutionId,
        },
        now,
      );
      if (!ctxDecision.allowed) {
        return { ok: false, error: ctxDecision.reason };
      }
      return { ok: true, deletedCount: 0, ids: [] };
    }

    if (!canManageOwnEmptyDestinations(actor, now)) {
      return { ok: false, error: "forbidden" };
    }

    return { ok: true, deletedCount: 0, ids: [] };
  });
}
