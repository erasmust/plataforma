import { defineJob } from "@ea/jobs";
import { z } from "zod";
import { analysisIdSchema } from "./analysis-validation.ts";

/**
 * Strict, identifier-only payload for `engine.analyze_destination` (I2-06a).
 * Contains only `analysisId` (UUID); never free text, guide contents or PII.
 */
export const analyzeDestinationJobPayloadSchema = z
  .object({
    analysisId: analysisIdSchema,
  })
  .strict();

export type AnalyzeDestinationJobPayload = z.output<
  typeof analyzeDestinationJobPayloadSchema
>;

/**
 * Idempotent background job that executes one queued destination analysis
 * (`engine.analysis`), integrates with `@ea/memory` and `@ea/ai-port`, and
 * persists verified blocks, citations and doubts (I2-06a).
 */
export const engineAnalyzeDestinationJob = defineJob(
  "engine.analyze_destination",
  analyzeDestinationJobPayloadSchema,
  {
    retryLimit: 2,
    retryDelaySeconds: 10,
    retryDelayMaxSeconds: 120,
    // Longer than a whole worker run (30 minutes, infra/worker.bicep): an
    // attempt still alive never shows as failed and then as completed.
    attemptLimitSeconds: 35 * 60,
  },
);

/**
 * Strict, identifier-only payload for `engine.index_edition_embedding` (I2-05a).
 * Contains only `editionId` (UUID) and optional `modelVersion`; never free text
 * or PII.
 */
export const indexEditionEmbeddingJobPayloadSchema = z
  .object({
    editionId: analysisIdSchema,
    modelVersion: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export type IndexEditionEmbeddingJobPayload = z.output<
  typeof indexEditionEmbeddingJobPayloadSchema
>;

/**
 * Idempotent background job that computes and stores a versioned syllabus
 * embedding for a published course edition via `@ea/ai-port` (I2-05a).
 */
export const engineIndexEditionEmbeddingJob = defineJob(
  "engine.index_edition_embedding",
  indexEditionEmbeddingJobPayloadSchema,
  { retryLimit: 2, retryDelaySeconds: 10, retryDelayMaxSeconds: 120 },
);
