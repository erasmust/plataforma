import { type Db, type DbTransaction, getDb } from "@ea/db";
import { type Actor, authorize, lockAccountForWrite } from "@ea/identity";
import { eq, sql } from "drizzle-orm";
import { homeVisit } from "./schema.ts";

/**
 * «Desde tu última visita» (M6-08): when the student last looked at their
 * home. One row per student, keyed by the signed-in actor's own id (nothing
 * in the request chooses whose row it is), with two instants and no history.
 *
 * A visit is a run of views of the home less than `HOME_VISIT_GAP_MS` apart.
 * While a visit lasts, «since» stays the end of the previous visit, so the
 * line does not disappear on the second click; a view after a longer pause
 * starts a new visit and the previous one becomes the reference.
 */

type Executor = Db | DbTransaction;

export const HOME_VISIT_GAP_MS = 30 * 60_000;

export type HomeVisitError = "unauthenticated" | "forbidden" | "mfa_required";

export type HomeVisitSinceResult =
  { ok: true; since: Date | null } | { ok: false; error: HomeVisitError };

export type RecordHomeVisitResult =
  | { ok: true; lastSeenAt: Date; since: Date | null }
  | { ok: false; error: HomeVisitError };

type Stored = { lastSeenAt: Date; sinceAt: Date | null } | null;

/**
 * What a view of the home at `now` compares against, and what it leaves
 * stored. Pure; the database applies the same rule atomically.
 */
export function nextHomeVisit(
  stored: Stored,
  now: Date,
): { since: Date | null; lastSeenAt: Date; sinceAt: Date | null } {
  if (!stored) return { since: null, lastSeenAt: now, sinceAt: null };
  const newVisit =
    now.getTime() - stored.lastSeenAt.getTime() > HOME_VISIT_GAP_MS;
  const sinceAt = newVisit ? stored.lastSeenAt : stored.sinceAt;
  const lastSeenAt =
    now.getTime() > stored.lastSeenAt.getTime() ? now : stored.lastSeenAt;
  return { since: sinceAt, lastSeenAt, sinceAt };
}

function check(actor: Actor, now: Date): HomeVisitError | null {
  if (actor.kind !== "user") return "unauthenticated";
  const decision = authorize(
    actor,
    "student.area.enter",
    { kind: "global" },
    now,
  );
  return decision.allowed ? null : decision.reason;
}

/**
 * Reads, without writing, what the home shown at `now` compares against:
 * null on the first visit ever.
 */
export async function getHomeVisitSince(
  actor: Actor,
  now: Date = new Date(),
  executor: Executor = getDb(),
): Promise<HomeVisitSinceResult> {
  const error = check(actor, now);
  if (error || actor.kind !== "user")
    return { ok: false, error: error ?? "unauthenticated" };
  const [row] = await executor
    .select({ lastSeenAt: homeVisit.lastSeenAt, sinceAt: homeVisit.sinceAt })
    .from(homeVisit)
    .where(eq(homeVisit.userId, actor.userId));
  return { ok: true, since: nextHomeVisit(row ?? null, now).since };
}

/**
 * Records a view of the home at `now`. Atomic: concurrent views of the same
 * student converge on the same row (one upsert, the rule in SQL).
 */
export async function recordHomeVisit(
  actor: Actor,
  now: Date = new Date(),
  executor: Executor = getDb(),
): Promise<RecordHomeVisitResult> {
  const error = check(actor, now);
  if (error || actor.kind !== "user")
    return { ok: false, error: error ?? "unauthenticated" };
  const gapSeconds = HOME_VISIT_GAP_MS / 1000;
  return executor.transaction(async (tx) => {
    // The session may have been read before its account was deleted.
    if (!(await lockAccountForWrite(tx, actor.userId)))
      return { ok: false, error: "unauthenticated" };
    const [row] = await tx
      .insert(homeVisit)
      .values({ userId: actor.userId, lastSeenAt: now, sinceAt: null })
      .onConflictDoUpdate({
        target: homeVisit.userId,
        set: {
          // Both expressions read the stored row as it was before this update.
          sinceAt: sql`CASE
          WHEN ${now.toISOString()}::timestamptz - ${homeVisit.lastSeenAt}
               > make_interval(secs => ${gapSeconds})
          THEN ${homeVisit.lastSeenAt}
          ELSE ${homeVisit.sinceAt} END`,
          lastSeenAt: sql`GREATEST(${homeVisit.lastSeenAt}, ${now.toISOString()}::timestamptz)`,
        },
      })
      .returning({
        lastSeenAt: homeVisit.lastSeenAt,
        sinceAt: homeVisit.sinceAt,
      });
    if (!row) throw new Error("home_visit upsert returned no row");
    return { ok: true, lastSeenAt: row.lastSeenAt, since: row.sinceAt };
  });
}
