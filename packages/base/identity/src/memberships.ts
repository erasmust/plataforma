import { recordAuditEvent } from "@ea/audit";
import { type Db, type DbTransaction, getDb } from "@ea/db";
import { and, eq, gt, isNull, lte, or } from "drizzle-orm";
import type { ActiveMembership } from "./authorization.ts";
import { membership, user } from "./schema.ts";

type Executor = Db | DbTransaction;

export type GrantMembershipInput = {
  userId: string;
  role: "student" | "team";
  scopeType: "global" | "institution";
  scopeId?: string | null;
  validUntil?: Date | null;
  grantedBy?: string | null;
};

type InsertMembershipInput = GrantMembershipInput & {
  repaired?: boolean;
};

async function insertMembershipWithAudit(
  tx: DbTransaction,
  input: InsertMembershipInput,
): Promise<string> {
  const [row] = await tx
    .insert(membership)
    .values({
      userId: input.userId,
      role: input.role,
      scopeType: input.scopeType,
      scopeId: input.scopeId ?? null,
      // App clock, the same one authorize and the queries use: the database
      // clock may differ by milliseconds and would make a new grant invisible.
      validFrom: new Date(),
      validUntil: input.validUntil ?? null,
      grantedBy: input.grantedBy ?? null,
    })
    .returning({ id: membership.id });
  if (!row) throw new Error("membership insert returned no row");
  await recordAuditEvent(
    {
      actorUserId: input.grantedBy ?? null,
      action: "membership.granted",
      subjectType: "membership",
      subjectId: row.id,
      metadata: {
        userId: input.userId,
        role: input.role,
        scopeType: input.scopeType,
        scopeId: input.scopeId ?? null,
        validUntil: input.validUntil?.toISOString() ?? null,
        ...(input.repaired ? { repaired: true } : {}),
      },
    },
    tx,
  );
  return row.id;
}

/** Inserts a membership and its audit event in the same transaction. */
export async function grantMembership(
  input: GrantMembershipInput,
  executor: Executor = getDb(),
): Promise<string> {
  return executor.transaction((tx) => insertMembershipWithAudit(tx, input));
}

/** Whether the user is or was in the team: what they did there is kept. */
export async function hasBeenInTeam(userId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: membership.id })
    .from(membership)
    .where(and(eq(membership.userId, userId), eq(membership.role, "team")))
    .limit(1);
  return row !== undefined;
}

/**
 * Grants the initial global student membership only if the user has zero rows
 * in identity.membership (neither active, expired, future nor revoked).
 * Serializes concurrent calls per user with FOR UPDATE on identity.user (S-08).
 * Returns the new membership id, or null if no membership was created.
 */
export async function ensureInitialStudentMembership(
  userId: string,
  options: { repaired?: boolean } = {},
  executor: Executor = getDb(),
): Promise<string | null> {
  return executor.transaction(async (tx) => {
    // Fast path for normal logins: memberships are append-only history, so if
    // any row already exists we avoid taking a row lock on identity.user.
    const [existing] = await tx
      .select({ id: membership.id })
      .from(membership)
      .where(eq(membership.userId, userId))
      .limit(1);
    if (existing) return null;

    // Serialize concurrent sign-ins or repair runs for this user.
    const [lockedUser] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, userId))
      .for("update");
    if (!lockedUser) return null;

    // Re-check under the lock: any row (including revoked/expired) means this
    // user already received an initial membership and must never be resurrected.
    const [existingAfterLock] = await tx
      .select({ id: membership.id })
      .from(membership)
      .where(eq(membership.userId, userId))
      .limit(1);
    if (existingAfterLock) return null;

    return insertMembershipWithAudit(tx, {
      userId,
      role: "student",
      scopeType: "global",
      repaired: options.repaired ?? false,
    });
  });
}

/**
 * Memberships of a user that are valid at `now`. `authorize` evaluates
 * validity again: this filter only keeps the result small.
 */
export async function loadActiveMemberships(
  userId: string,
  now: Date = new Date(),
): Promise<ActiveMembership[]> {
  return getDb()
    .select({
      role: membership.role,
      scopeType: membership.scopeType,
      scopeId: membership.scopeId,
      validFrom: membership.validFrom,
      validUntil: membership.validUntil,
      revokedAt: membership.revokedAt,
    })
    .from(membership)
    .where(
      and(
        eq(membership.userId, userId),
        isNull(membership.revokedAt),
        lte(membership.validFrom, now),
        or(isNull(membership.validUntil), gt(membership.validUntil, now)),
      ),
    );
}
