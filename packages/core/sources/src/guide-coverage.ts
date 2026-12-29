import type { DbTransaction } from "@ea/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { latestCaptureReviewQuery } from "./repository.ts";
import { capture, extraction, fetchAttempt, source } from "./schema.ts";

const code = sql<string | null>`${extraction.extractedFields}->>'code'`;
const hashes = {
  fileHash: capture.fileSha256,
  textHash: capture.normalizedTextSha256,
  normalizer: capture.normalizerVersion,
};

function guideEvidenceSelectors(db: DbTransaction, exactDestination: boolean) {
  const review = latestCaptureReviewQuery(db);
  const latestExtraction = db
    .select({
      id: extraction.id,
      code: code.as("code"),
      extractedAt: extraction.extractedAt,
      qualityReport: extraction.qualityReport,
    })
    .from(extraction)
    .where(eq(extraction.captureId, capture.id))
    .orderBy(desc(extraction.extractedAt), desc(extraction.id))
    .limit(1)
    .as("latest_guide_extraction");
  const latestCapture = db
    .select({ id: capture.id })
    .from(capture)
    .where(
      and(
        eq(capture.sourceId, source.id),
        exactDestination
          ? and(
              eq(capture.sourceUrl, source.url),
              inArray(source.kind, ["html", "pdf"]),
            )
          : undefined,
      ),
    )
    .orderBy(
      desc(sql`${capture.status} = 'downloaded'`),
      desc(capture.capturedAt),
      ...(exactDestination ? [desc(capture.createdAt)] : []),
      desc(capture.id),
    )
    .limit(1)
    .as("guide_capture");
  const lastAttempt = db
    .select({ outcome: fetchAttempt.outcome })
    .from(fetchAttempt)
    .where(
      and(
        eq(fetchAttempt.sourceId, source.id),
        exactDestination ? eq(fetchAttempt.targetUrl, source.url) : undefined,
      ),
    )
    .orderBy(desc(fetchAttempt.attemptedAt), desc(fetchAttempt.id))
    .limit(1)
    .as("last_guide_attempt");

  return { latestCapture, latestExtraction, lastAttempt, review };
}

const sourceFields = {
  url: source.url,
  sourceId: source.id,
  institutionId: source.institutionId,
  connector: source.connector,
  sourceStatus: source.status,
};

/** Projects the persisted lifecycle of the requested URLs without reading original files. */
export function listGuideCaptureEvidence(
  urls: readonly string[],
  db: DbTransaction,
) {
  const { latestCapture, latestExtraction, lastAttempt, review } =
    guideEvidenceSelectors(db, false);
  return db
    .select({
      ...sourceFields,
      lastAttempt: lastAttempt.outcome,
      capture: {
        captureId: capture.id,
        captureStatus: capture.status,
        ...hashes,
        extractionId: latestExtraction.id,
        extractedCode: latestExtraction.code,
        reviewDecision: review.decision,
      },
    })
    .from(source)
    .leftJoinLateral(latestCapture, sql`true`)
    .leftJoin(capture, eq(capture.id, latestCapture.id))
    .leftJoinLateral(latestExtraction, sql`true`)
    .leftJoinLateral(review, sql`true`)
    .leftJoinLateral(lastAttempt, sql`true`)
    .where(inArray(source.url, urls));
}

/** Projects the latest persisted evidence for each exact destination guide URL. */
export async function listDestinationGuideEvidence(
  urls: readonly string[],
  db: DbTransaction,
) {
  if (urls.length === 0) return [];
  const { latestCapture, latestExtraction, lastAttempt, review } =
    guideEvidenceSelectors(db, true);
  const rows = await db
    .select({
      ...sourceFields,
      sourceKind: source.kind,
      lastAttempt: lastAttempt.outcome,
      captureId: capture.id,
      captureStatus: capture.status,
      extractionId: latestExtraction.id,
      extractedCode: latestExtraction.code,
      reviewDecision: review.decision,
      reviewCurrent: sql<boolean>`coalesce(${review.decision} in ('published', 'rejected') and ${review.decidedAt} >= ${latestExtraction.extractedAt}, false)`,
      privateCatalogue: sql<boolean>`coalesce((${latestExtraction.qualityReport}->>'privateCourseCatalogue')::boolean, false)`,
    })
    .from(source)
    .leftJoinLateral(latestCapture, sql`true`)
    .leftJoin(capture, eq(capture.id, latestCapture.id))
    .leftJoinLateral(latestExtraction, sql`true`)
    .leftJoinLateral(review, sql`true`)
    .leftJoinLateral(lastAttempt, sql`true`)
    .where(inArray(source.url, urls));
  return rows.map(
    ({
      captureId,
      captureStatus,
      extractionId,
      extractedCode,
      reviewDecision,
      reviewCurrent,
      privateCatalogue,
      ...guide
    }) => ({
      ...guide,
      capture:
        captureId && captureStatus
          ? {
              captureId,
              captureStatus,
              extractionId,
              extractedCode,
              reviewDecision,
              reviewCurrent,
              privateCatalogue,
            }
          : null,
    }),
  );
}

/** Evidence for the exact extraction behind each published catalogue edition. */
export function listGuideEditionEvidence(
  ids: readonly string[],
  db: DbTransaction,
) {
  const review = latestCaptureReviewQuery(db);
  return db
    .select({
      extractionId: extraction.id,
      captureId: capture.id,
      sourceId: source.id,
      institutionId: source.institutionId,
      connector: source.connector,
      code,
      ...hashes,
      reviewed: sql<boolean>`coalesce(${review.decision} = 'published' and ${review.decidedAt} >= ${extraction.extractedAt}, false)`,
    })
    .from(extraction)
    .innerJoin(capture, eq(capture.id, extraction.captureId))
    .innerJoin(source, eq(source.id, capture.sourceId))
    .leftJoinLateral(review, sql`true`)
    .where(and(inArray(extraction.id, ids), eq(capture.status, "downloaded")));
}
