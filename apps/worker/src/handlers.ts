import {
  AnalysisCapacityExceededError,
  AnalysisContextMissingError,
  engineAnalyzeDestinationJob,
  engineIndexEditionEmbeddingJob,
  type IndexEditionEmbeddingOptions,
  indexEditionEmbedding,
  type RunAnalysisOptions,
  type RunAnalysisResult,
  runDestinationAnalysis,
} from "@ea/engine";
import { getFileStore } from "@ea/files";
import { pruneExpiredIdentityData } from "@ea/identity";
import {
  enqueue,
  handleJob,
  identityPruneExpired,
  type JobHandler,
  systemFilesCheck,
  systemPing,
} from "@ea/jobs";
import {
  generateValueIndicatorsReport,
  mobilityValueIndicatorsReportJob,
  type ValueIndicatorsReport,
} from "@ea/mobility";
import {
  type ConnectorFetchOptions,
  type ExtractCaptureWithConnectorOptions,
  type ExtractCaptureWithConnectorResult,
  extractCaptureWithConnector,
  fetchRegisteredSourceWithConnector,
  purgeOriginals,
  sourceExtractJob,
  sourceFetchJob,
  sourcePurgeOriginalsJob,
} from "@ea/sources";
import { log } from "./log.ts";
import { recoverOriginGuide } from "./origin-guide-recovery.ts";

export class FilesCheckError extends Error {
  override name = "FilesCheckError";
}

export type WorkerHandlerOptions = {
  /** Overrides for deterministic local-server tests; production uses strict defaults. */
  sourceFetch?: ConnectorFetchOptions;
  sourceExtract?: ExtractCaptureWithConnectorOptions;
  /** Keep captures from a scoped drain and their extractions in the same lane. */
  sourceExtractPriority?: number;
  /** Internal observer for synthetic checks. Never log or export live group data (D40). */
  onValueIndicatorsReport?: (report: ValueIndicatorsReport) => void;
  /** Optional overrides for deterministic destination analysis tests (I2-06a). */
  engineAnalysis?: RunAnalysisOptions;
  /** Optional overrides for deterministic edition embedding indexing tests (I2-05a). */
  editionEmbedding?: IndexEditionEmbeddingOptions;
};

/** Builds every job handler the worker knows how to run. */
export function createHandlers(
  options: WorkerHandlerOptions = {},
): readonly JobHandler[] {
  return [
    // Idempotent: it only writes a log line.
    handleJob(systemPing, async (payload, context) => {
      log("info", "system.ping done", {
        jobId: context.jobId,
        attempt: context.attempt,
        token: payload.token,
      });
    }),
    // Idempotent: storage is content-addressed, so a rerun stores nothing new.
    handleJob(systemFilesCheck, async (payload, context) => {
      const files = getFileStore();
      const marker = new TextEncoder().encode(
        `ea-files-check ${payload.token}\n`,
      );
      const key = await files.put(marker);
      const back = await files.get(key);
      if (!(await files.exists(key)) || back.byteLength !== marker.byteLength) {
        throw new FilesCheckError("stored file could not be read back");
      }
      log("info", "system.files_check done", {
        jobId: context.jobId,
        attempt: context.attempt,
        fileKey: key,
      });
    }),
    // Idempotent retention cleanup of expired auth/rate-limit rows (S-07).
    handleJob(identityPruneExpired, async (_payload, context) => {
      const result = await pruneExpiredIdentityData();
      log("info", "identity.prune_expired done", {
        jobId: context.jobId,
        attempt: context.attempt,
        ...result,
      });
    }),
    // Respectful source capture using the source's registered connector (I1-09).
    // Chains `sources.extract` with identifier-only payload when a new capture is stored.
    handleJob(sourceFetchJob, async (payload, context) => {
      const result = payload.recoverAttemptId
        ? await recoverOriginGuide(payload.sourceId, {
            kind: "fetch",
            attemptId: payload.recoverAttemptId,
            jobId: context.jobId,
            options: options.sourceFetch,
          })
        : await fetchRegisteredSourceWithConnector(
            payload.sourceId,
            options.sourceFetch,
          );
      if (!result) {
        log("info", "sources.fetch stale recovery skipped", {
          jobId: context.jobId,
          sourceId: payload.sourceId,
        });
        return;
      }
      let extractJobId: string | null = null;
      if (
        ((result.outcome === "downloaded" && result.storedNewCapture) ||
          result.outcome === "resume_extraction") &&
        result.captureId
      ) {
        const queued = await enqueue(
          sourceExtractJob,
          {
            captureId: result.captureId,
            ...(payload.recoverAttemptId
              ? {
                  recoverySourceId: payload.sourceId,
                  recoveryAttemptId: context.jobId,
                }
              : {}),
          },
          { priority: options.sourceExtractPriority },
        );
        extractJobId = queued.enqueued ? queued.jobId : null;
      }
      log("info", "sources.fetch done", {
        jobId: context.jobId,
        attempt: context.attempt,
        sourceId: payload.sourceId,
        outcome: result.outcome,
        captureId: result.captureId,
        storedNewCapture: result.storedNewCapture,
        extractJobId,
      });
    }),
    // Deterministic, idempotent extraction and PII removal for one capture (I1-06 / I1-09).
    handleJob(sourceExtractJob, async (payload, context) => {
      const { captureId, recoverySourceId, recoveryAttemptId } = payload;
      let result: ExtractCaptureWithConnectorResult | null;
      if (recoverySourceId && recoveryAttemptId) {
        // The committed download is the only attempt this job can resume.
        const recovery = await recoverOriginGuide(recoverySourceId, {
          kind: "extract",
          attemptId: recoveryAttemptId,
          captureId,
          options: options.sourceExtract,
        });
        result = recovery?.outcome === "extracted" ? recovery.result : null;
      } else {
        result = await extractCaptureWithConnector(
          captureId,
          options.sourceExtract,
        );
      }
      if (!result) {
        log("info", "sources.extract stale recovery skipped", {
          jobId: context.jobId,
          captureId,
        });
        return;
      }
      log("info", "sources.extract done", {
        jobId: context.jobId,
        attempt: context.attempt,
        captureId,
        extractionId: result.extraction.id,
        connectorId: result.connectorId,
        fragmentCount: result.fragments.length,
        piiRemovedCount: result.extraction.piiRemovedCount,
        needsReview: result.extraction.qualityReport.needsReview,
        reused: result.reused,
      });
    }),
    handleJob(sourcePurgeOriginalsJob, async (_payload, context) => {
      const result = await purgeOriginals();
      log("info", "sources.purge_originals done", {
        jobId: context.jobId,
        attempt: context.attempt,
        ...result,
      });
    }),
    // Read-only, idempotent university value indicators report (I2-13, D17).
    // Computes k-anonymous aggregates from existing mobility tables with zero audit events.
    handleJob(mobilityValueIndicatorsReportJob, async (payload, context) => {
      const report = await generateValueIndicatorsReport({
        academicYear: payload.academicYear,
        minGroupSize: payload.minGroupSize,
      });
      options.onValueIndicatorsReport?.(report);
      log("info", "mobility.value_indicators_report done", {
        jobId: context.jobId,
        attempt: context.attempt,
      });
    }),
    // Idempotent destination analysis execution with literal citation verification,
    // memory reuse and partial-mode degradation when AI is off (I2-06a).
    handleJob(engineAnalyzeDestinationJob, async (payload, context) => {
      let result: RunAnalysisResult;
      try {
        result = await runDestinationAnalysis(payload.analysisId, {
          ...options.engineAnalysis,
          finalAttempt:
            context.attempt >= engineAnalyzeDestinationJob.retry.retryLimit,
        });
      } catch (error) {
        // The engine has recorded a terminal failure. Acknowledge this delivery
        // so pg-boss does not retry an input that cannot be analysed: too many
        // editions, or a context that is gone or has no courses left.
        const oversized = error instanceof AnalysisCapacityExceededError;
        if (!oversized && !(error instanceof AnalysisContextMissingError))
          throw error;
        log(
          oversized ? "error" : "info",
          oversized
            ? "engine.analyze_destination capacity exceeded"
            : "engine.analyze_destination context no longer valid",
          {
            jobId: context.jobId,
            attempt: context.attempt,
            analysisId: payload.analysisId,
            reason: error.name,
          },
        );
        return;
      }
      log("info", "engine.analyze_destination done", {
        jobId: context.jobId,
        attempt: context.attempt,
        analysisId: payload.analysisId,
        status: result.analysis.status,
        isPartial: result.analysis.isPartial,
        reused: result.reused,
        alreadyCompleted: result.alreadyCompleted,
        blocksCount: result.analysis.blocks.length,
        doubtsCount: result.analysis.doubts.length,
      });
    }),
    // Idempotent publication-time syllabus embedding indexing (I2-05a).
    handleJob(engineIndexEditionEmbeddingJob, async (payload, context) => {
      const result = await indexEditionEmbedding(payload.editionId, {
        ...options.editionEmbedding,
        ...(payload.modelVersion ? { modelVersion: payload.modelVersion } : {}),
      });
      log("info", "engine.index_edition_embedding done", {
        jobId: context.jobId,
        attempt: context.attempt,
        editionId: payload.editionId,
        modelVersion: result.modelVersion,
        status: result.status,
        ...(result.status === "skipped"
          ? { reason: result.reason }
          : {
              dimensions: result.record.dimensions,
              cacheHit: result.cacheHit,
            }),
      });
    }),
  ];
}

/** Default production job handlers with strict SSRF and rate-limit defaults. */
export const handlers: readonly JobHandler[] = createHandlers();
