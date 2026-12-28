import { type Db, type DbTransaction, getDb } from "@ea/db";
import { FileNotFoundError, type FileStore, getFileStore } from "@ea/files";
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { lockCaptureOriginal } from "./capture-lock.ts";
import {
  getLatestExtractionForCapture,
  listFragmentsForExtraction,
} from "./extraction/service.ts";
import {
  getCapturePurge,
  latestCaptureReviewQuery,
  listCaptureReviews,
} from "./repository.ts";
import {
  capture,
  extraction,
  fetchAttempt,
  privateCourseCard,
  source,
} from "./schema.ts";

export function listSourceSummaries(
  urls?: readonly string[],
  db: Db | DbTransaction = getDb(),
) {
  const totals = db
    .select({ sourceId: capture.sourceId, total: count().as("total") })
    .from(capture)
    .where(eq(capture.sourceId, source.id))
    .groupBy(capture.sourceId)
    .as("totals");
  const latest = db
    .select({
      attemptedAt: fetchAttempt.attemptedAt,
      outcome: fetchAttempt.outcome,
    })
    .from(fetchAttempt)
    .where(eq(fetchAttempt.sourceId, source.id))
    .orderBy(desc(fetchAttempt.attemptedAt), desc(fetchAttempt.id))
    .limit(1)
    .as("latest_attempt");

  return db
    .select({
      source,
      lastAttempt: { attemptedAt: latest.attemptedAt, outcome: latest.outcome },
      captureCount: sql<number>`coalesce(${totals.total}, 0)`.mapWith(Number),
    })
    .from(source)
    .leftJoinLateral(totals, sql`true`)
    .leftJoinLateral(latest, sql`true`)
    .where(urls ? inArray(source.url, urls) : undefined)
    .orderBy(asc(source.url), asc(source.id));
}

function latestExtractedFields(db: Db | DbTransaction = getDb()) {
  return db
    .select({ id: extraction.id, fields: extraction.extractedFields })
    .from(extraction)
    .where(eq(extraction.captureId, capture.id))
    .orderBy(desc(extraction.extractedAt), desc(extraction.id))
    .limit(1)
    .as("latest_extraction");
}

export function listReviewQueue(
  db: Db | DbTransaction = getDb(),
  captureIds?: readonly string[],
  sourceUrls?: readonly string[],
) {
  const review = latestCaptureReviewQuery(db);
  const latest = latestExtractedFields(db);
  return db
    .select({
      id: capture.id,
      institutionId: source.institutionId,
      url: capture.sourceUrl,
      capturedAt: capture.capturedAt,
      decision: review.decision,
      title: sql<string | null>`${latest.fields}->>'title'`,
    })
    .from(capture)
    .innerJoin(source, eq(source.id, capture.sourceId))
    .leftJoinLateral(review, sql`true`)
    .leftJoinLateral(latest, sql`true`)
    .where(
      and(
        eq(capture.status, "downloaded"),
        sourceUrls ? inArray(source.url, sourceUrls) : undefined,
        or(isNull(review.decision), eq(review.decision, "in_review")),
        captureIds ? inArray(capture.id, captureIds) : undefined,
      ),
    )
    .orderBy(asc(capture.capturedAt), asc(capture.id));
}

/** Closed captures stay out of the action queue. Their private cards remain
 * discoverable, including after a later extraction of an already reviewed PDF. */
export function listClosedPrivateCatalogues() {
  const db = getDb();
  const latest = latestExtractedFields();
  const review = latestCaptureReviewQuery(db);
  return db
    .select({
      id: capture.id,
      url: capture.sourceUrl,
      capturedAt: capture.capturedAt,
    })
    .from(capture)
    .innerJoinLateral(latest, sql`true`)
    .innerJoinLateral(review, sql`true`)
    .where(
      and(
        or(eq(review.decision, "published"), eq(review.decision, "rejected")),
        sql`exists (select 1 from ${privateCourseCard} where ${privateCourseCard.extractionId} = ${latest.id})`,
      ),
    )
    .orderBy(desc(capture.capturedAt), asc(capture.id));
}

export async function getReviewDetail(captureId: string, cardCode?: string) {
  return getDb().transaction(
    async (tx) => {
      const [record] = await tx
        .select({
          institutionId: source.institutionId,
          connector: source.connector,
          url: capture.sourceUrl,
          capturedAt: capture.capturedAt,
        })
        .from(capture)
        .innerJoin(source, eq(source.id, capture.sourceId))
        .where(
          and(eq(capture.id, captureId), eq(capture.status, "downloaded")),
        );
      if (!record) return null;
      const latest = await getLatestExtractionForCapture(captureId, tx);
      const cards = latest?.qualityReport.privateCourseCatalogue
        ? await tx
            .select({
              code: privateCourseCard.code,
              title: privateCourseCard.title,
            })
            .from(privateCourseCard)
            .where(eq(privateCourseCard.extractionId, latest.id))
            .orderBy(asc(privateCourseCard.code))
        : [];
      const [card] =
        cardCode && latest?.qualityReport.privateCourseCatalogue
          ? await tx
              .select()
              .from(privateCourseCard)
              .where(
                and(
                  eq(privateCourseCard.extractionId, latest.id),
                  eq(privateCourseCard.code, cardCode),
                ),
              )
          : [];
      if (cardCode !== undefined && !card) return null;
      const fragments = latest
        ? await listFragmentsForExtraction(latest.id, tx)
        : [];
      return {
        ...record,
        extraction: latest,
        cards,
        card: card ?? null,
        fragments: fragments.map(({ locator, ...fragment }) => ({
          ...fragment,
          // Source HTML IDs can contain personal identifiers. Keep the clean
          // section, page and offsets for fragments with these selectors.
          locator: locator.selector?.includes("#")
            ? { ...locator, selector: null }
            : locator,
        })),
        reviews: await listCaptureReviews(captureId, tx),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

type OriginalUnavailable = "purged" | "unavailable" | "missing";

/** The key comes from the capture, never from a caller. The retention mark
 * takes precedence even if bytes are restored in storage. */
async function withReviewOriginal<T>(
  captureId: string,
  read: (key: string) => Promise<T>,
): Promise<T | OriginalUnavailable> {
  return getDb().transaction(async (tx) => {
    const [record] = await tx
      .select({ key: capture.fileKey })
      .from(capture)
      .where(and(eq(capture.id, captureId), eq(capture.status, "downloaded")));
    if (!record) return "missing";
    const key = record.key;
    if (!key || !/^captures\/[0-9a-f]{64}$/.test(key)) return "unavailable";
    await lockCaptureOriginal(tx, key);
    if (await getCapturePurge(captureId, tx)) return "purged";

    try {
      return await read(key);
    } catch (error) {
      if (error instanceof FileNotFoundError) return "unavailable";
      throw error;
    }
  });
}

export function getReviewOriginalStatus(
  captureId: string,
  files?: Pick<FileStore, "exists">,
) {
  return withReviewOriginal(captureId, async (key) => {
    const store = files ?? reviewFileStore();
    return (await store?.exists(key))
      ? ("available" as const)
      : ("unavailable" as const);
  });
}

function reviewFileStore() {
  // Some web environments have only the public guide link configured.
  return process.env.FILES_DRIVER ? getFileStore() : null;
}

export function readReviewOriginal(
  captureId: string,
  files?: Pick<FileStore, "get">,
) {
  return withReviewOriginal(captureId, async (key) => {
    const store = files ?? reviewFileStore();
    return store ? await store.get(key) : ("unavailable" as const);
  });
}

/** Aggregate by the issuer and exact extracted code. Without an extracted
 * code a capture contributes only to its institution's totals. */
export async function listCaptureCoverage() {
  const db = getDb();
  const review = latestCaptureReviewQuery(db);
  const latest = latestExtractedFields();
  const code = sql<string | null>`${latest.fields}->>'code'`;
  return db
    .select({
      institutionId: source.institutionId,
      code,
      downloaded: count(),
      inReview:
        sql<number>`count(*) filter (where ${review.decision} = 'in_review')`.mapWith(
          Number,
        ),
      rejected:
        sql<number>`count(*) filter (where ${review.decision} = 'rejected')`.mapWith(
          Number,
        ),
    })
    .from(capture)
    .innerJoin(source, eq(source.id, capture.sourceId))
    .leftJoinLateral(review, sql`true`)
    .leftJoinLateral(latest, sql`true`)
    .where(eq(capture.status, "downloaded"))
    .groupBy(source.institutionId, code);
}

export function listActiveSourceCounts() {
  return getDb()
    .select({ institutionId: source.institutionId, total: count() })
    .from(source)
    .where(eq(source.status, "active"))
    .groupBy(source.institutionId);
}
