import { recordAuditEvent } from "@ea/audit";
import { type Db, type DbTransaction, getDb } from "@ea/db";
import { type CaptureFileStore, getCaptureFileStore } from "@ea/files";
import { and, desc, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { lockCaptureOriginal } from "./capture-lock.ts";
import { capture, capturePurge, captureReview } from "./schema.ts";

const REASON = "retention_expired";
const UNREVIEWED_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

function originalRetentionDeadline(db: Db | DbTransaction) {
  const latestReview = db
    .select({
      decision: captureReview.decision,
      decidedAt: captureReview.decidedAt,
    })
    .from(captureReview)
    .where(eq(captureReview.captureId, capture.id))
    .orderBy(desc(captureReview.decidedAt), desc(captureReview.id))
    .limit(1)
    .as("latest_review");

  // Use fixed 24-hour days even if the database session's time zone uses DST.
  const deadline = sql`least(
    ${capture.capturedAt} + interval '2160 hours',
    case when ${latestReview.decision} in ('published', 'rejected')
      then ${latestReview.decidedAt} + interval '720 hours'
    end
  )`;
  return { latestReview, deadline };
}

/** Call while holding the original lock. A shared file can outlive a capture. */
export async function mayRecheckOriginal(
  tx: DbTransaction,
  captureId: string,
): Promise<boolean> {
  const { latestReview, deadline } = originalRetentionDeadline(tx);
  const [eligible] = await tx
    .select({ id: capture.id })
    .from(capture)
    .leftJoin(capturePurge, eq(capturePurge.captureId, capture.id))
    .leftJoinLateral(latestReview, sql`true`)
    .where(
      and(
        eq(capture.id, captureId),
        isNull(capturePurge.captureId),
        sql`${deadline} > clock_timestamp()`,
      ),
    );
  return eligible !== undefined;
}

export async function purgeOriginals({
  db = getDb(),
  files = getCaptureFileStore(),
  now = new Date(),
}: {
  db?: Db;
  files?: Pick<CaptureFileStore, "delete" | "pruneInterruptedWrites">;
  now?: Date;
} = {}): Promise<{ purgedCaptures: number }> {
  const cutoff = now.toISOString();
  const { latestReview, deadline } = originalRetentionDeadline(db);
  const candidates = await db
    .selectDistinct({ key: capture.fileKey })
    .from(capture)
    .leftJoin(capturePurge, eq(capturePurge.captureId, capture.id))
    .leftJoinLateral(latestReview, sql`true`)
    .where(
      and(
        isNotNull(capture.fileKey),
        isNull(capturePurge.captureId),
        lte(deadline, cutoff),
      ),
    );

  let purgedCaptures = 0;
  const failures: unknown[] = [];
  for (const { key } of candidates) {
    if (key === null) continue;
    try {
      purgedCaptures += await db.transaction(
        async (tx) => {
          await lockCaptureOriginal(tx, key);
          // READ COMMITTED gives this statement a fresh snapshot after the wait.
          const refs = await tx
            .select({
              id: capture.id,
              expired: sql<boolean>`${deadline} <= ${cutoff}`,
            })
            .from(capture)
            .leftJoin(capturePurge, eq(capturePurge.captureId, capture.id))
            .leftJoinLateral(latestReview, sql`true`)
            .where(
              and(eq(capture.fileKey, key), isNull(capturePurge.captureId)),
            );
          if (refs.length === 0 || refs.some((ref) => !ref.expired)) return 0;

          // Absence also completes a purge interrupted after storage deletion.
          await files.delete(key);
          await tx
            .insert(capturePurge)
            .values(refs.map(({ id }) => ({ captureId: id, reason: REASON })));
          for (const { id } of refs) {
            await recordAuditEvent(
              {
                action: "source.capture_original_purged",
                subjectType: "capture",
                subjectId: id,
                metadata: { reason: REASON },
              },
              tx,
            );
          }
          return refs.length;
        },
        { isolationLevel: "read committed" },
      );
    } catch (error) {
      failures.push(error);
    }
  }
  // The local store has no lifecycle policy. Reconcile files left behind
  // by a crash before rename or before the capture transaction committed.
  await files.pruneInterruptedWrites?.(
    new Date(now.getTime() - UNREVIEWED_RETENTION_MS),
    async (key, temporary, removeIfStillExpired) => {
      try {
        await db.transaction(
          async (tx) => {
            await lockCaptureOriginal(tx, key);
            if (!temporary) {
              const [ref] = await tx
                .select({ id: capture.id })
                .from(capture)
                .leftJoin(capturePurge, eq(capturePurge.captureId, capture.id))
                .where(
                  and(eq(capture.fileKey, key), isNull(capturePurge.captureId)),
                )
                .limit(1);
              if (ref) return;
            }
            await removeIfStillExpired();
          },
          { isolationLevel: "read committed" },
        );
      } catch (error) {
        failures.push(error);
      }
    },
  );
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1)
    throw new AggregateError(failures, "original purges failed");
  return { purgedCaptures };
}
