import { recordAuditEvent } from "@ea/audit";
import { type Db, type DbTransaction, getDb } from "@ea/db";
import { type FileStore, getFileStore } from "@ea/files";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { lockCaptureOriginal } from "../capture-lock.ts";
import { guideExtraction } from "../guide-provenance.ts";
import {
  CaptureNotFoundError,
  type CaptureReviewRecord,
  type CaptureStatus,
  getLatestCaptureReview,
} from "../repository.ts";
import {
  capture,
  captureReview,
  extraction,
  fragment,
  privateCourseCard,
  source,
} from "../schema.ts";
import { extractDocument } from "./extractor.ts";
import type { ConnectorExtractionProfile, ExtractionOutput } from "./types.ts";

type Executor = Db | DbTransaction;

export type ExtractionRecord = typeof extraction.$inferSelect;
export type FragmentRecord = typeof fragment.$inferSelect;

export class CaptureNotExtractableError extends Error {
  override name = "CaptureNotExtractableError";
  constructor(status: CaptureStatus, hasFile: boolean) {
    super(
      `capture cannot be extracted (status="${status}", hasFile=${String(hasFile)})`,
    );
  }
}

export type ExtractCaptureInput = {
  captureId: string;
  profile: ConnectorExtractionProfile;
  files?: FileStore;
  reuseSameVersion?: boolean;
};

export type ExtractCaptureResult = {
  extraction: ExtractionRecord;
  fragments: FragmentRecord[];
  review: CaptureReviewRecord | null;
  output: ExtractionOutput;
  reused: boolean;
};

/**
 * Extracts structured fields and PII-free citable fragments from a stored
 * capture, saving immutable rows in `sources.extraction` and `sources.fragment`.
 * When the quality report flags missing or doubtful critical fields, appends an
 * `in_review` row in `sources.capture_review` without mutating `sources.capture`.
 */
export async function extractCapture(
  input: ExtractCaptureInput,
  executor: Executor = getDb(),
): Promise<ExtractCaptureResult> {
  const [cap] = await executor
    .select()
    .from(capture)
    .where(eq(capture.id, input.captureId))
    .limit(1);

  if (!cap) throw new CaptureNotFoundError();
  if (cap.status !== "downloaded" || !cap.fileKey) {
    throw new CaptureNotExtractableError(cap.status, cap.fileKey !== null);
  }

  const files = input.files ?? getFileStore();
  const fileKey = cap.fileKey;
  const bytes = await files.get(fileKey);
  const output = await extractDocument(
    { bytes, contentType: cap.contentType, sourceUrl: cap.sourceUrl },
    input.profile,
  );

  return executor.transaction(async (tx) => {
    // A review can only cover extractions committed before its decision.
    await lockCaptureOriginal(tx, fileKey);
    if (input.reuseSameVersion) {
      const current = await getLatestExtractionForCapture(cap.id, tx);
      if (
        current?.extractorVersion === output.extractorVersion &&
        current.profileId === output.profileId
      ) {
        return {
          extraction: current,
          fragments: await listFragmentsForExtraction(current.id, tx),
          review: await getLatestCaptureReview(cap.id, tx),
          output,
          reused: true,
        };
      }
    }
    const [extractionRow] = await tx
      .insert(extraction)
      .values({
        captureId: cap.id,
        extractorVersion: output.extractorVersion,
        profileId: output.profileId,
        extractedFields: output.fields,
        qualityReport: output.qualityReport,
        piiRemovedCount: output.pii.totalRemoved,
        piiBreakdown: output.pii.breakdown,
        extractedAt: sql`clock_timestamp()`,
      })
      .returning();

    if (!extractionRow) {
      throw new Error("extraction insert returned no row");
    }

    if (output.privateCourseCards?.length) {
      await tx.insert(privateCourseCard).values(
        output.privateCourseCards.map((card) => ({
          ...card,
          extractionId: extractionRow.id,
        })),
      );
    }

    // One PostgreSQL Bind message can carry up to 65,535 parameters.
    // Keep batches in this transaction so all citations commit together.
    const fragmentRows: FragmentRecord[] = [];
    const batchSize = 1_000;
    for (
      let offset = 0;
      offset < output.fragments.length;
      offset += batchSize
    ) {
      const batch = output.fragments.slice(offset, offset + batchSize);
      const inserted = await tx
        .insert(fragment)
        .values(
          batch.map((frag) => ({
            extractionId: extractionRow.id,
            captureId: cap.id,
            field: frag.field,
            orderIndex: frag.orderIndex,
            text: frag.text,
            locator: frag.locator,
          })),
        )
        .returning();
      fragmentRows.push(...inserted);
    }

    let reviewRow: CaptureReviewRecord | null = null;
    const latestReview = output.qualityReport.needsReview
      ? await getLatestCaptureReview(cap.id, tx)
      : null;
    if (
      output.qualityReport.needsReview &&
      (!latestReview || latestReview.decision === "in_review")
    ) {
      const [insertedReview] = await tx
        .insert(captureReview)
        .values({
          captureId: cap.id,
          decision: "in_review",
          decidedBy: null,
          notes: `extraction_quality: ${output.qualityReport.reasons.join(", ")}`,
          decidedAt: sql`clock_timestamp()`,
        })
        .returning();
      reviewRow = insertedReview ?? null;
    }

    await recordAuditEvent(
      {
        actorUserId: null,
        action: "source.capture_extracted",
        subjectType: "capture",
        subjectId: cap.id,
        metadata: {
          sourceId: cap.sourceId,
          extractionId: extractionRow.id,
          profileId: output.profileId,
          fragmentCount: fragmentRows.length,
          piiRemovedCount: output.pii.totalRemoved,
          needsReview: output.qualityReport.needsReview,
        },
      },
      tx,
    );

    return {
      extraction: extractionRow,
      fragments: fragmentRows,
      review: reviewRow,
      output,
      reused: false,
    };
  });
}

/** Source-owned provenance. When required, checks the review under the same
 * transaction lock as capture review writers. */
export async function getExtractionOrigin(
  extractionId: string,
  tx: DbTransaction,
  { checkReview = false } = {},
) {
  const [row] = await tx
    .select({
      extraction,
      captureId: capture.id,
      // Keep microseconds for ordering captures without relying on DateStyle.
      capturedAt: sql<string>`to_char(${capture.capturedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US')`,
      captureStatus: capture.status,
      fileKey: capture.fileKey,
      institutionId: source.institutionId,
      connector: source.connector,
      sourceUrl: capture.sourceUrl,
    })
    .from(extraction)
    .innerJoin(capture, eq(extraction.captureId, capture.id))
    .innerJoin(source, eq(capture.sourceId, source.id))
    .where(and(eq(extraction.id, extractionId), guideExtraction()));
  if (
    row?.captureStatus !== "downloaded" ||
    !row.fileKey ||
    row.extraction.qualityReport.privateCourseCatalogue
  )
    return null;

  if (checkReview) await lockCaptureOriginal(tx, row.fileKey);
  const [review] = checkReview
    ? await tx
        .select({
          valid: sql<boolean>`${captureReview.decision} = 'published'
          AND ${captureReview.decidedAt} >= ${extraction.extractedAt}`,
        })
        .from(captureReview)
        .innerJoin(
          extraction,
          eq(extraction.captureId, captureReview.captureId),
        )
        .where(eq(extraction.id, extractionId))
        .orderBy(desc(captureReview.decidedAt), desc(captureReview.id))
        .limit(1)
    : [];
  return {
    extraction: row.extraction,
    captureId: row.captureId,
    capturedAt: row.capturedAt,
    institutionId: row.institutionId,
    connector: row.connector,
    sourceUrl: row.sourceUrl,
    reviewed: review?.valid ?? false,
  };
}

export async function getLatestExtractionForCapture(
  captureId: string,
  executor: Executor = getDb(),
): Promise<ExtractionRecord | null> {
  const [row] = await executor
    .select()
    .from(extraction)
    .where(eq(extraction.captureId, captureId))
    .orderBy(desc(extraction.extractedAt), desc(extraction.id))
    .limit(1);
  return row ?? null;
}

export async function listExtractionsForCapture(
  captureId: string,
  executor: Executor = getDb(),
): Promise<ExtractionRecord[]> {
  return executor
    .select()
    .from(extraction)
    .where(eq(extraction.captureId, captureId))
    .orderBy(desc(extraction.extractedAt), desc(extraction.id));
}

export async function listFragmentsForExtraction(
  extractionId: string,
  executor: Executor = getDb(),
): Promise<FragmentRecord[]> {
  return executor
    .select()
    .from(fragment)
    .where(eq(fragment.extractionId, extractionId))
    .orderBy(asc(fragment.orderIndex));
}

export type FragmentSnapshotRecord = {
  id: string;
  extractionId: string;
  captureId: string;
  field: FragmentRecord["field"];
  orderIndex: number;
  text: string;
  locator: FragmentRecord["locator"];
  sourceUrl: string;
  capturedAt: Date;
  textFingerprint: string | null;
};

/**
 * Resolves PII-free citable fragments and their capture provenance (D18: clean
 * fragment + capture text fingerprint) for immutable proposal snapshots.
 */
export async function listFragmentsByIds(
  fragmentIds: readonly string[],
  executor: Executor = getDb(),
): Promise<FragmentSnapshotRecord[]> {
  const uniqueIds = [...new Set(fragmentIds)];
  if (uniqueIds.length === 0) return [];
  return executor
    .select({
      id: fragment.id,
      extractionId: fragment.extractionId,
      captureId: fragment.captureId,
      field: fragment.field,
      orderIndex: fragment.orderIndex,
      text: fragment.text,
      locator: fragment.locator,
      sourceUrl: capture.sourceUrl,
      capturedAt: capture.capturedAt,
      textFingerprint: capture.normalizedTextSha256,
    })
    .from(fragment)
    .innerJoin(capture, eq(fragment.captureId, capture.id))
    .where(inArray(fragment.id, uniqueIds))
    .orderBy(asc(fragment.id));
}

/**
 * Batch-reads PII-free citable fragments and capture provenance for a set of
 * extractions, ordered deterministically by extraction, orderIndex and id
 * (I2-06a).
 */
export async function listFragmentsForExtractions(
  extractionIds: readonly string[],
  executor: Executor = getDb(),
): Promise<FragmentSnapshotRecord[]> {
  const uniqueIds = [...new Set(extractionIds)];
  if (uniqueIds.length === 0) return [];
  return executor
    .select({
      id: fragment.id,
      extractionId: fragment.extractionId,
      captureId: fragment.captureId,
      field: fragment.field,
      orderIndex: fragment.orderIndex,
      text: fragment.text,
      locator: fragment.locator,
      sourceUrl: capture.sourceUrl,
      capturedAt: capture.capturedAt,
      textFingerprint: capture.normalizedTextSha256,
    })
    .from(fragment)
    .innerJoin(capture, eq(fragment.captureId, capture.id))
    .where(inArray(fragment.extractionId, uniqueIds))
    .orderBy(
      asc(fragment.extractionId),
      asc(fragment.orderIndex),
      asc(fragment.id),
    );
}

export type GuideFactFragment = Pick<
  FragmentSnapshotRecord,
  "id" | "extractionId" | "text"
> & {
  field: "period" | "languages" | "section";
  /** Heading the text was read under. */
  section: string | null;
};

/**
 * Citable fragments of a set of readings about when a course is taught, in
 * which language and under a heading of previous knowledge (M6-38). It leaves
 * out the syllabus, which is most of the text, so a whole catalogue can be
 * read at once. Whoever uses a section decides if its heading is clear enough.
 */
export async function listGuideFactFragments(
  extractionIds: readonly string[],
  executor: Executor = getDb(),
): Promise<GuideFactFragment[]> {
  const uniqueIds = [...new Set(extractionIds)];
  if (uniqueIds.length === 0) return [];
  const heading = sql<string | null>`${fragment.locator}->>'section'`;
  const rows = await executor
    .select({
      id: fragment.id,
      extractionId: fragment.extractionId,
      field: fragment.field,
      section: heading,
      text: fragment.text,
    })
    .from(fragment)
    .where(
      and(
        inArray(fragment.extractionId, uniqueIds),
        or(
          inArray(fragment.field, ["period", "languages"]),
          and(
            eq(fragment.field, "section"),
            sql`${heading} ~* '(prerequisites|previous\\s+knowledge|requisitos\\s+previos)'`,
          ),
        ),
      ),
    )
    .orderBy(
      asc(fragment.extractionId),
      asc(fragment.orderIndex),
      asc(fragment.id),
    );
  return rows as GuideFactFragment[];
}
