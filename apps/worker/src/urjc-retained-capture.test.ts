import * as jobs from "@ea/jobs";
import * as sources from "@ea/sources";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EXPECTED_URJC_EXTRACTOR_VERSION,
  URJC_BATCH_SPEC,
} from "./origin-guide-specs.ts";
import {
  enqueueBatchGuides,
  inspectBatchGuides,
  type ManifestGuideRef,
} from "./pilot-batch-core.ts";
import { runBatchDrainWithRecovery } from "./pilot-batch-drain.ts";

vi.mock(import("@ea/jobs"), { spy: true });
vi.mock(import("@ea/sources"), { spy: true });

const institutionId = "11111111-1111-4111-8111-111111111111";
const sourceId = "22222222-2222-4222-8222-222222222222";
const captureId = "33333333-3333-4333-8333-333333333333";
const jobId = "44444444-4444-4444-8444-444444444444";
const extractionId = "55555555-5555-4555-8555-555555555555";
const capturedAt = new Date("2026-12-10T10:00:00.000Z");
const guide: ManifestGuideRef = {
  code: "9999999",
  title: "Asignatura ficticia",
  courseYear: null,
  credits: null,
  period: null,
  language: null,
  guideUrl: sources.buildUrjcGuideUrl({
    academicYear: "2026-27",
    planCode: "9999",
    subjectCode: "9999999",
  }),
};
const batch = {
  spec: URJC_BATCH_SPEC,
  institutionId,
  guides: [guide],
  options: {
    retryFailed: true,
    retryUnavailable: false,
    refresh: false,
    allowPrivateAddresses: false,
  },
};

function mockOriginal(normalizerVersion: string | null) {
  const fileSha256 = "a".repeat(64);
  const capture: sources.CaptureRecord = {
    id: captureId,
    sourceId,
    sourceUrl: guide.guideUrl,
    status: "downloaded",
    capturedAt,
    httpStatus: 200,
    contentType: "application/pdf",
    fileSha256,
    fileSizeBytes: 1200,
    fileKey: `captures/${fileSha256}`,
    normalizedTextSha256: "b".repeat(64),
    normalizerVersion,
    etag: null,
    lastModified: null,
    createdAt: capturedAt,
  };
  vi.mocked(sources.getLatestContentCapture).mockResolvedValue(capture);
  vi.mocked(sources.listCapturesForSource).mockResolvedValue([capture]);
}

function mockExtraction(extractorVersion: string) {
  vi.mocked(sources.getLatestExtractionForCapture).mockResolvedValue({
    id: extractionId,
    captureId,
    extractorVersion,
    profileId: sources.URJC_CONNECTOR_ID,
    extractedFields: {
      code: guide.code,
      title: guide.title,
      credits: null,
      period: null,
      languages: [],
      contents: null,
      learningOutcomes: null,
    },
    qualityReport: {
      missingFields: [],
      doubtfulFields: [],
      needsReview: false,
      reasons: [],
    },
    piiRemovedCount: 0,
    piiBreakdown: {
      metadata: 0,
      sections: 0,
      tableColumns: 0,
      inlineZones: 0,
      emails: 0,
      phones: 0,
      personalUrls: 0,
    },
    extractedAt: capturedAt,
  });
}

const previousExtractorVersion = `${sources.EXTRACTOR_ENGINE_VERSION}+urjc-guias-pdf@1.8.0`;

describe("retained URJC captures", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(sources.listSourceSummaries).mockResolvedValue([
      {
        source: {
          id: sourceId,
          institutionId,
          url: guide.guideUrl,
          kind: "pdf",
          connector: sources.URJC_CONNECTOR_ID,
          status: "active",
          minIntervalSeconds: sources.URJC_MIN_INTERVAL_SECONDS,
          robotsStatus: "missing",
          robotsCheckedAt: null,
          robotsRules: null,
          legalNoticeUrl: sources.URJC_LEGAL_NOTICE_URL,
          legalNoticeSummary: null,
          tdmReservation: "none",
          createdAt: capturedAt,
          updatedAt: capturedAt,
        },
        lastAttempt: null,
        captureCount: 1,
      },
    ]);
    vi.mocked(sources.listFetchAttemptsForSource).mockResolvedValue([]);
    vi.mocked(sources.listFragmentsForExtraction).mockResolvedValue([]);
    vi.mocked(sources.listReviewQueue).mockResolvedValue([]);
    vi.mocked(sources.getLatestCaptureReview).mockResolvedValue(null);
    vi.mocked(sources.getCapturePurge).mockResolvedValue(null);
    vi.mocked(jobs.enqueue).mockResolvedValue({ enqueued: true, jobId });
    mockExtraction(previousExtractorVersion);
  });

  it.each([
    "urjc-guias-pdf-norm@1.4.0",
    "urjc-guias-pdf-norm@1.5.0",
    "urjc-guias-pdf-norm@1.5.0+partial",
    "urjc-guias-pdf-norm@1.6.0",
    "urjc-guias-pdf-norm@1.6.0+partial",
    "urjc-guias-pdf-norm@1.7.0",
    "urjc-guias-pdf-norm@1.7.0+partial",
    "urjc-guias-pdf-norm@1.8.0",
    "urjc-guias-pdf-norm@1.9.0",
    "urjc-guias-pdf-norm@1.8.0+partial",
    "urjc-guias-pdf-norm@1.9.0+partial",
    "urjc-guias-pdf-norm@1.10.0",
    "urjc-guias-pdf-norm@1.10.0+partial",
    "urjc-guias-pdf-norm@1.11.0",
    "urjc-guias-pdf-norm@1.11.0+partial",
  ])(
    "enqueues only extraction for %s until the current version exists",
    async (version) => {
      mockOriginal(version);

      await expect(enqueueBatchGuides(batch)).resolves.toMatchObject([
        { outcome: "extract_enqueued", fetchJobId: null, captureId },
      ]);
      expect(jobs.enqueue).toHaveBeenCalledExactlyOnceWith(
        sources.sourceExtractJob,
        { captureId },
        { priority: undefined },
      );

      mockExtraction(EXPECTED_URJC_EXTRACTOR_VERSION);
      vi.mocked(jobs.enqueue).mockClear();
      await expect(enqueueBatchGuides(batch)).resolves.toMatchObject([
        { outcome: "already_captured_and_extracted", fetchJobId: null },
      ]);
      expect(jobs.enqueue).not.toHaveBeenCalled();
    },
  );

  it.each([
    null,
    sources.RAW_BYTES_NORMALIZER_VERSION,
    "urjc-guias-pdf-norm@1.4.0+partial",
    "urjc-guias-pdf-norm@1.5.0+partial.1",
    "urjc-guias-pdf-norm@1.5.1",
    "urjc-guias-pdf-norm@1.6.0+partial.1",
    "urjc-guias-pdf-norm@1.7.0+partial.1",
    "urjc-guias-pdf-norm@1.7.1",
    "urjc-guias-pdf-norm@1.8.0+partial.1",
    "urjc-guias-pdf-norm@1.9.0+partial.1",
    "urjc-guias-pdf-norm@1.8.1",
    "urjc-guias-pdf-norm@1.9.1",
    "urjc-guias-pdf-norm@1.10.0+partial.1",
    "urjc-guias-pdf-norm@1.10.1",
    "urjc-guias-pdf-norm@1.11.0+partial.1",
    "urjc-guias-pdf-norm@1.11.1",
  ])(
    "skips an unrecognized normalizer %s without downloading again",
    async (version) => {
      mockOriginal(version);

      await expect(enqueueBatchGuides(batch)).resolves.toMatchObject([
        { outcome: "already_attempted", fetchJobId: null, extractJobId: null },
      ]);
      expect(jobs.enqueue).not.toHaveBeenCalled();
    },
  );

  it.each(["published", "rejected"] as const)(
    "leaves a %s capture alone even if the extraction is old",
    async (decision) => {
      mockOriginal("urjc-guias-pdf-norm@1.5.0+partial");
      vi.mocked(sources.captureReviewCoversExtraction).mockResolvedValue(true);
      vi.mocked(sources.getLatestCaptureReview).mockResolvedValue({
        id: "66666666-6666-4666-8666-666666666666",
        captureId,
        decision,
        decidedAt: capturedAt,
        decidedBy: "synthetic-reviewer",
        notes: null,
      });

      await expect(enqueueBatchGuides(batch)).resolves.toMatchObject([
        { outcome: "already_reviewed", fetchJobId: null, extractJobId: null },
      ]);
      expect(jobs.enqueue).not.toHaveBeenCalled();
    },
  );

  it.each(["published", "rejected"] as const)(
    "keeps the %s capture closed without counting a later extraction as reviewed",
    async (decision) => {
      mockOriginal("urjc-guias-pdf-norm@1.5.0+partial");
      const reviewId = "66666666-6666-4666-8666-666666666666";
      vi.mocked(sources.getLatestCaptureReview).mockResolvedValue({
        id: reviewId,
        captureId,
        decision,
        decidedAt: capturedAt,
        decidedBy: "synthetic-reviewer",
        notes: null,
      });
      vi.mocked(sources.captureReviewCoversExtraction).mockResolvedValue(false);
      const report = await inspectBatchGuides({
        ...batch,
        listingUrl: guide.guideUrl,
        includeJobInfo: false,
      });
      expect(report.counts).toMatchObject({
        reviewed: 0,
        extractionInvalid: 1,
        inReviewQueue: 0,
      });
      expect(report.guides[0]).toMatchObject({
        review: { latestDecision: decision },
        batchStatus: "extraction_invalid",
        blockingReasons: expect.arrayContaining(["review_before_extraction"]),
      });
      expect(sources.captureReviewCoversExtraction).toHaveBeenCalledWith(
        reviewId,
        extractionId,
        undefined,
      );
      await expect(enqueueBatchGuides(batch)).resolves.toMatchObject([
        { outcome: "already_reviewed", fetchJobId: null, extractJobId: null },
      ]);
      expect(jobs.enqueue).not.toHaveBeenCalled();
    },
  );

  it("leaves a purged original out of extraction even with an accepted normalizer", async () => {
    mockOriginal("urjc-guias-pdf-norm@1.4.0");
    vi.mocked(sources.getCapturePurge).mockResolvedValue({
      captureId,
      purgedAt: capturedAt,
      reason: "retention_expired",
    });

    await expect(enqueueBatchGuides(batch)).resolves.toMatchObject([
      { outcome: "already_attempted", fetchJobId: null, extractJobId: null },
    ]);
    expect(jobs.enqueue).not.toHaveBeenCalled();
  });

  it.each(["1.5.0", "1.6.0", "1.7.0", "1.8.0", "1.9.0", "1.10.0", "1.11.0"])(
    "retries extraction without fetching a retained %s partial capture",
    async (version) => {
      mockOriginal(`urjc-guias-pdf-norm@${version}+partial`);
      vi.mocked(jobs.drain)
        .mockResolvedValueOnce({ completed: 0, failed: 1 })
        .mockImplementationOnce(async () => {
          mockExtraction(EXPECTED_URJC_EXTRACTOR_VERSION);
          return { completed: 1, failed: 0 };
        });

      const result = await runBatchDrainWithRecovery({
        spec: batch.spec,
        institutionId,
        discoveredGuides: [guide],
        initialRefs: [guide],
        listingUrl: guide.guideUrl,
        recoveryPasses: 2,
        allowPrivateAddresses: false,
        now: () => capturedAt.getTime(),
        sleep: vi.fn(),
        deps: {},
      });

      expect(result.drainPasses).toMatchObject([
        { reason: "initial", completed: 0, failed: 1 },
        {
          reason: "transient_recovery",
          retriedCodes: [guide.code],
          completed: 1,
        },
      ]);
      expect(jobs.enqueue).toHaveBeenCalledExactlyOnceWith(
        sources.sourceExtractJob,
        { captureId },
        { priority: undefined },
      );
    },
  );
});
