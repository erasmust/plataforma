import { type Db, type DbTransaction, getDb } from "@ea/db";
import { eq, inArray, lt, or, sql } from "drizzle-orm";
import * as schema from "./schema.ts";

type Executor = Db | DbTransaction;

/**
 * Retention window for stale rate-limit buckets (24 h). Better Auth's rate
 * limit windows are on the order of seconds to minutes, so 24 h never disturbs
 * an active bucket while ensuring client IP keys are purged promptly (S-07).
 */
export const DEFAULT_RATE_LIMIT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type PruneIdentityOptions = {
  now?: Date;
  rateLimitMaxAgeMs?: number;
};

export type PruneIdentityResult = {
  deletedSessions: number;
  deletedVerifications: number;
  deletedRateLimits: number;
};

/**
 * Deletes expired sessions, expired verification tokens and stale rate-limit
 * buckets (S-07). Idempotent; never touches `audit.event` or unexpired rows.
 */
export async function pruneExpiredIdentityData(
  options: PruneIdentityOptions = {},
  executor: Executor = getDb(),
): Promise<PruneIdentityResult> {
  const now = options.now ?? new Date();
  const rateLimitMaxAgeMs = Math.max(
    0,
    options.rateLimitMaxAgeMs ?? DEFAULT_RATE_LIMIT_MAX_AGE_MS,
  );
  const rateLimitCutoffMs = now.getTime() - rateLimitMaxAgeMs;

  return executor.transaction(async (tx) => {
    const deletedSessions = await tx
      .delete(schema.session)
      .where(lt(schema.session.expiresAt, now))
      .returning({ id: schema.session.id });

    const deletedVerifications = await tx
      .delete(schema.verification)
      .where(lt(schema.verification.expiresAt, now))
      .returning({ id: schema.verification.id });

    const deletedRateLimits = await tx
      .delete(schema.rateLimit)
      .where(lt(schema.rateLimit.lastRequest, rateLimitCutoffMs))
      .returning({ id: schema.rateLimit.id });

    return {
      deletedSessions: deletedSessions.length,
      deletedVerifications: deletedVerifications.length,
      deletedRateLimits: deletedRateLimits.length,
    };
  });
}

/** Better Auth counts the attempts of a challenge under its identifier. */
const ATTEMPTS_PREFIX = "2fa-attempts-";

/**
 * The user a verification belongs to. All the ones we use store the user id,
 * except the attempts of a second factor challenge, which depend on it.
 */
export async function verificationOwner(
  verification: { identifier: string; value: string },
  tx: DbTransaction,
): Promise<string | undefined> {
  if (!verification.identifier.startsWith(ATTEMPTS_PREFIX))
    return verification.value;
  const [challenge] = await tx
    .select({ userId: schema.verification.value })
    .from(schema.verification)
    .where(
      eq(
        schema.verification.identifier,
        verification.identifier.slice(ATTEMPTS_PREFIX.length),
      ),
    );
  return challenge?.userId;
}

/**
 * Removes any pending verification rows tied to a user being deleted so no
 * reset/verification tokens outlive the account (S-07).
 */
export async function deletePendingVerificationsForUser(
  userId: string,
  email: string,
  executor: Executor = getDb(),
): Promise<number> {
  const normalizedEmail = email.toLowerCase();
  const attempts = executor
    .select({
      identifier: sql<string>`${ATTEMPTS_PREFIX} || ${schema.verification.identifier}`,
    })
    .from(schema.verification)
    .where(eq(schema.verification.value, userId));
  const deleted = await executor
    .delete(schema.verification)
    .where(
      or(
        eq(schema.verification.value, userId),
        inArray(schema.verification.identifier, attempts),
        eq(schema.verification.identifier, email),
        eq(schema.verification.identifier, normalizedEmail),
      ),
    )
    .returning({ id: schema.verification.id });
  return deleted.length;
}
