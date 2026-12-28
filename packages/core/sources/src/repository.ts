import { recordAuditEvent } from "@ea/audit";
import { type Db, type DbTransaction, getDb } from "@ea/db";
import { and, desc, eq, sql } from "drizzle-orm";
import { lockCaptureOriginal } from "./capture-lock.ts";
import {
  capture,
  capturePurge,
  captureReview,
  extraction,
  fetchAttempt,
  source,
} from "./schema.ts";
import { assertHttpUrl, type UrlSafetyOptions } from "./url-safety.ts";

type Executor = Db | DbTransaction;

export type SourceKind = "html" | "pdf" | "index" | "sitemap";
export type SourceStatus = "active" | "paused" | "blocked" | "retired";
export type RobotsStatus =
  "allowed" | "disallowed" | "missing" | "error" | "unknown";
export type TdmReservation = "none" | "reserved" | "unknown";
export type CaptureStatus =
  "discovered" | "downloaded" | "unavailable" | "reserved";
export type CaptureReviewDecision = "in_review" | "published" | "rejected";
export type FetchOutcome =
  | "downloaded"
  | "not_modified"
  | "unchanged"
  | "reserved"
  | "robots_disallowed"
  | "unavailable"
  | "retryable_error"
  | "failed";

export type SourceRecord = typeof source.$inferSelect;
export type CaptureRecord = typeof capture.$inferSelect;
export type CaptureReviewRecord = typeof captureReview.$inferSelect;
export type FetchAttemptRecord = typeof fetchAttempt.$inferSelect;

export class SourceNotFoundError extends Error {
  override name = "SourceNotFoundError";
  constructor() {
    super("source not found");
  }
}

export class CaptureNotFoundError extends Error {
  override name = "CaptureNotFoundError";
  constructor() {
    super("capture not found");
  }
}

export class CaptureNotReviewableError extends Error {
  override name = "CaptureNotReviewableError";
  constructor(status: CaptureStatus) {
    super(`capture with status "${status}" cannot be reviewed`);
  }
}

export class CaptureReviewConflictError extends Error {
  override name = "CaptureReviewConflictError";
}

export function latestCaptureReviewQuery(executor: Executor) {
  return executor
    .select({
      decision: captureReview.decision,
      decidedAt: captureReview.decidedAt,
    })
    .from(captureReview)
    .where(eq(captureReview.captureId, capture.id))
    .orderBy(desc(captureReview.decidedAt), desc(captureReview.id))
    .limit(1)
    .as("latest_review");
}

export type RegisterSourceInput = {
  institutionId: string;
  url: string;
  kind: SourceKind;
  connector: string;
  status?: SourceStatus;
  minIntervalSeconds?: number;
  legalNoticeUrl?: string | null;
  legalNoticeSummary?: string | null;
  tdmReservation?: TdmReservation;
} & UrlSafetyOptions;

/** Registers a new source in `sources.source`. */
export async function registerSource(
  input: RegisterSourceInput,
  executor: Executor = getDb(),
): Promise<SourceRecord> {
  const urlOptions: UrlSafetyOptions = {
    allowPrivateAddresses: input.allowPrivateAddresses,
  };
  assertHttpUrl(input.url, urlOptions);
  if (input.legalNoticeUrl) assertHttpUrl(input.legalNoticeUrl, urlOptions);
  const [row] = await executor
    .insert(source)
    .values({
      institutionId: input.institutionId,
      url: input.url,
      kind: input.kind,
      connector: input.connector,
      status: input.status ?? "active",
      minIntervalSeconds: input.minIntervalSeconds ?? 5,
      legalNoticeUrl: input.legalNoticeUrl ?? null,
      legalNoticeSummary: input.legalNoticeSummary ?? null,
      tdmReservation: input.tdmReservation ?? "unknown",
    })
    .returning();
  if (!row) throw new Error("source insert returned no row");
  return row;
}

export async function updateSourceStatus(
  sourceId: string,
  status: SourceStatus,
  executor: Executor = getDb(),
): Promise<SourceRecord> {
  const [row] = await executor
    .update(source)
    .set({ status })
    .where(eq(source.id, sourceId))
    .returning();
  if (!row) throw new SourceNotFoundError();
  return row;
}

export async function getSourceById(
  sourceId: string,
  executor: Executor = getDb(),
): Promise<SourceRecord | null> {
  const [row] = await executor
    .select()
    .from(source)
    .where(eq(source.id, sourceId))
    .limit(1);
  return row ?? null;
}

/** Latest capture with downloaded content (for ETag, Last-Modified and text-hash comparison). */
export async function getLatestContentCapture(
  sourceId: string,
  sourceUrl: string,
  executor: Executor = getDb(),
): Promise<CaptureRecord | null> {
  const [row] = await executor
    .select()
    .from(capture)
    .where(
      and(
        eq(capture.sourceId, sourceId),
        eq(capture.sourceUrl, sourceUrl),
        eq(capture.status, "downloaded"),
      ),
    )
    .orderBy(desc(capture.capturedAt), desc(capture.createdAt))
    .limit(1);
  return row ?? null;
}

export async function listCapturesForSource(
  sourceId: string,
  executor: Executor = getDb(),
  limit?: number,
): Promise<CaptureRecord[]> {
  const query = executor
    .select()
    .from(capture)
    .where(eq(capture.sourceId, sourceId))
    .orderBy(desc(capture.capturedAt), desc(capture.createdAt));
  return limit === undefined ? query : query.limit(limit);
}

export async function getCapturePurge(
  captureId: string,
  executor: Executor = getDb(),
): Promise<typeof capturePurge.$inferSelect | null> {
  const [row] = await executor
    .select()
    .from(capturePurge)
    .where(eq(capturePurge.captureId, captureId));
  return row ?? null;
}

export async function listCaptureReviews(
  captureId: string,
  executor: Executor = getDb(),
): Promise<CaptureReviewRecord[]> {
  return executor
    .select()
    .from(captureReview)
    .where(eq(captureReview.captureId, captureId))
    .orderBy(desc(captureReview.decidedAt), desc(captureReview.id));
}

export async function getLatestCaptureReview(
  captureId: string,
  executor: Executor = getDb(),
): Promise<CaptureReviewRecord | null> {
  const [row] = await executor
    .select()
    .from(captureReview)
    .where(eq(captureReview.captureId, captureId))
    .orderBy(desc(captureReview.decidedAt), desc(captureReview.id))
    .limit(1);
  return row ?? null;
}

/** Compare the exact pair in PostgreSQL so sub-millisecond differences survive. */
export async function captureReviewCoversExtraction(
  reviewId: string,
  extractionId: string,
  executor: Executor = getDb(),
): Promise<boolean> {
  const [row] = await executor
    .select({
      covered: sql<boolean>`${captureReview.decision} in ('published', 'rejected')
        and ${captureReview.decidedAt} >= ${extraction.extractedAt}`,
    })
    .from(captureReview)
    .innerJoin(extraction, eq(extraction.captureId, captureReview.captureId))
    .where(
      and(eq(captureReview.id, reviewId), eq(extraction.id, extractionId)),
    );
  return row?.covered ?? false;
}

export async function listFetchAttemptsForSource(
  sourceId: string,
  executor: Executor = getDb(),
  limit?: number,
): Promise<FetchAttemptRecord[]> {
  const query = executor
    .select()
    .from(fetchAttempt)
    .where(eq(fetchAttempt.sourceId, sourceId))
    .orderBy(desc(fetchAttempt.attemptedAt), desc(fetchAttempt.id));
  return limit === undefined ? query : query.limit(limit);
}

/**
 * Records an append-only review decision on a downloaded capture.
 * `sources.capture` is never mutated (ARQUITECTURA §12.4/§13); publication and
 * rejection state are derived from the latest row in `sources.capture_review`.
 */
export async function recordCaptureReview(
  input: {
    captureId: string;
    decision: CaptureReviewDecision;
    decidedBy?: string | null;
    notes?: string | null;
    /** Interactive review only: reject terminal decisions and stale extraction views. */
    expectedExtractionId?: string | null;
    /** Reserved by a form, so that sending it twice adds one review. */
    newId?: string;
  },
  executor: Executor = getDb(),
): Promise<CaptureReviewRecord> {
  return executor.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: capture.id,
        sourceId: capture.sourceId,
        status: capture.status,
        fileKey: capture.fileKey,
      })
      .from(capture)
      .where(eq(capture.id, input.captureId))
      .limit(1);
    if (!existing) throw new CaptureNotFoundError();
    if (existing.status !== "downloaded") {
      throw new CaptureNotReviewableError(existing.status);
    }
    if (existing.fileKey) await lockCaptureOriginal(tx, existing.fileKey);
    if (
      input.expectedExtractionId !== undefined ||
      input.decision === "published"
    ) {
      const [current] = await tx
        .select({ id: extraction.id, quality: extraction.qualityReport })
        .from(extraction)
        .where(eq(extraction.captureId, input.captureId))
        .orderBy(desc(extraction.extractedAt), desc(extraction.id))
        .limit(1);
      if (
        current?.quality.privateCourseCatalogue &&
        input.decision === "published"
      ) {
        throw new CaptureReviewConflictError();
      }
      if (
        input.expectedExtractionId !== undefined &&
        (current?.id ?? null) !== input.expectedExtractionId
      ) {
        throw new CaptureReviewConflictError();
      }
    }
    if (input.expectedExtractionId !== undefined) {
      const latest = await getLatestCaptureReview(input.captureId, tx);
      if (latest && latest.decision !== "in_review") {
        throw new CaptureReviewConflictError();
      }
    }

    const [review] = await tx
      .insert(captureReview)
      .values({
        ...(input.newId !== undefined && { id: input.newId }),
        captureId: input.captureId,
        decision: input.decision,
        decidedBy: input.decidedBy ?? null,
        notes: input.notes ?? null,
        decidedAt: sql`clock_timestamp()`,
      })
      .onConflictDoNothing({ target: captureReview.id })
      .returning();
    // Generated identifiers never repeat: this request was already recorded.
    if (!review) throw new CaptureReviewConflictError();

    await recordAuditEvent(
      {
        actorUserId: input.decidedBy ?? null,
        action: "source.capture_reviewed",
        subjectType: "capture",
        subjectId: input.captureId,
        metadata: {
          sourceId: existing.sourceId,
          decision: input.decision,
        },
      },
      tx,
    );

    return review;
  });
}
