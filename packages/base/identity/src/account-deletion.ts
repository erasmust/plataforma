import type { DbTransaction } from "@ea/db";
import { eq } from "drizzle-orm";
import { user } from "./schema.ts";

/**
 * Cleanup callback that a higher layer registers so account deletion (S-07)
 * can also remove the data it keeps for a user. `@ea/identity` is a base
 * package and must not import core modules (ADR-014): core modules store a
 * plain `user_id` without a cross-schema foreign key, so they plug in here.
 *
 * Contract for implementations:
 * - delete by the opaque `userId` only (never by email or other personal data);
 * - be atomic (one transaction) and idempotent: running it for a user without
 *   data, or twice, must succeed and change nothing;
 * - throw on failure. Account deletion is aborted and can be retried, so no
 *   data is ever left orphaned behind a deleted account.
 */
export type AccountDeletionCleanup = (userId: string) => Promise<void>;

type CleanupRegistration = {
  cleanup: AccountDeletionCleanup;
  finalize?: (userId: string, tx: DbTransaction) => Promise<void>;
};

// A single registry per process, even if the bundler instantiates this module
// more than once (for example one copy per Next.js route bundle).
const REGISTRY_KEY = Symbol.for("ea.identity.accountDeletionCleanups");

type GlobalWithRegistry = typeof globalThis & {
  [REGISTRY_KEY]?: Map<string, CleanupRegistration>;
};

function registry(): Map<string, CleanupRegistration> {
  const holder = globalThis as GlobalWithRegistry;
  holder[REGISTRY_KEY] ??= new Map();
  return holder[REGISTRY_KEY];
}

/**
 * Registers a cleanup that runs when an account is deleted. Registering the
 * same `name` again replaces the previous callback (safe across hot reloads).
 * The optional finalizer removes writes made after cleanup. It runs after
 * the account DELETE and must use its transaction so both roll back together.
 * Returns a function that removes the registration.
 */
export function registerAccountDeletionCleanup(
  name: string,
  cleanup: AccountDeletionCleanup,
  finalize?: CleanupRegistration["finalize"],
): () => void {
  if (name.trim().length === 0) {
    throw new Error("account deletion cleanup needs a non-empty name");
  }
  const cleanups = registry();
  const registration = { cleanup, finalize };
  cleanups.set(name, registration);
  return () => {
    if (cleanups.get(name) === registration) cleanups.delete(name);
  };
}

/**
 * Runs every registered cleanup for the user, in registration order. The first
 * failure stops the run and propagates, so the caller aborts the deletion.
 */
export async function runAccountDeletionCleanups(
  userId: string,
): Promise<void> {
  for (const { cleanup } of [...registry().values()]) {
    await cleanup(userId);
  }
}

/** Hold the account through a dependent write, even for an already resolved actor. */
export async function lockAccountForWrite(
  tx: DbTransaction,
  userId: string,
): Promise<boolean> {
  const [account] = await tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.id, userId))
    .for("key share");
  return account !== undefined;
}

export async function finalizeAccountDeletion(
  userId: string,
  tx: DbTransaction,
): Promise<void> {
  for (const { finalize } of [...registry().values()]) {
    await finalize?.(userId, tx);
  }
}
