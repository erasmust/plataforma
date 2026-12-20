import type { z } from "zod";

export const aiOperations = ["structured_generation", "embeddings"] as const;
export type AiOperation = (typeof aiOperations)[number];

export const aiRunStatuses = [
  "succeeded",
  "failed",
  "disabled",
  "budget_exceeded",
] as const;
export type AiRunStatus = (typeof aiRunStatuses)[number];

/** Exact non-negative integer usage metrics; cost is always in micro-euros. */
export type AiUsage = {
  inputTokens: number;
  outputTokens: number;
  costMicroEur: number;
};

export type PromptDocumentKind = "guide" | "rule" | "metadata";

/** Untrusted academic source text passed to the model strictly as inert data. */
export type PromptDocument = {
  label: string;
  kind: PromptDocumentKind;
  sourceId?: string;
  content: string;
};

/** Anti prompt-injection envelope separating instructions from untrusted data. */
export type SafePromptEnvelope = {
  systemInstruction: string;
  userPayload: string;
  documentCount: number;
};

export type StructuredGenerationAdapterRequest = {
  model: string;
  schemaVersion: string;
  prompt: SafePromptEnvelope;
  outputSchemaDescription?: string;
};

export type StructuredGenerationAdapterResponse = {
  rawOutput: unknown;
  usage: AiUsage;
};

export type EmbedTextsAdapterRequest = {
  model: string;
  schemaVersion: string;
  texts: readonly string[];
};

export type EmbedTextsAdapterResponse = {
  vectors: readonly (readonly number[])[];
  usage: AiUsage;
};

export const aiBudgetBlockReasons = [
  "budget_disabled",
  "unknown_max_cost",
  "insufficient_budget",
] as const;
export type AiBudgetBlockReason = (typeof aiBudgetBlockReasons)[number];

/**
 * Provider-agnostic adapter contract (ADR-006, I2-02a).
 * Concrete provider implementations arrive in I2-02b after Q-03 is decided.
 */
export interface AiProviderAdapter {
  readonly provider: string;
  /**
   * Returns a conservative upper-bound cost in exact non-negative integer
   * micro-euros before invoking the provider (AR-18). Missing, null/undefined,
   * negative, non-integer or throwing estimators fail closed and block the call.
   */
  estimateStructuredMaxCostMicroEur?(
    request: StructuredGenerationAdapterRequest,
  ): number | null | undefined;
  /**
   * Returns a conservative upper-bound cost in exact non-negative integer
   * micro-euros before invoking the provider (AR-18). Missing, null/undefined,
   * negative, non-integer or throwing estimators fail closed and block the call.
   */
  estimateEmbedMaxCostMicroEur?(
    request: EmbedTextsAdapterRequest,
  ): number | null | undefined;
  generateStructured(
    request: StructuredGenerationAdapterRequest,
  ): Promise<StructuredGenerationAdapterResponse>;
  embedTexts(
    request: EmbedTextsAdapterRequest,
  ): Promise<EmbedTextsAdapterResponse>;
}

export type AiPortConfig = {
  aiEnabled: boolean;
  monthlyBudgetMicroEur: number;
  budgetWarningRatio: number;
};

export type GenerateStructuredInput<TSchema extends z.ZodType> = {
  model: string;
  schemaVersion: string;
  systemInstruction: string;
  taskInstruction: string;
  documents: readonly PromptDocument[];
  outputSchema: TSchema;
  outputSchemaDescription?: string;
  metadata?: Record<string, string | number | boolean>;
};

export type EmbedTextsInput = {
  model: string;
  schemaVersion: string;
  texts: readonly string[];
};

export type AiPortSuccess<T> = {
  ok: true;
  data: T;
  runId: string;
  provider: string;
  model: string;
  inputHash: string;
  cacheHit: boolean;
  usage: AiUsage;
  durationMs: number;
  budgetWarning: boolean;
  spentMicroEur: number;
  budgetMicroEur: number;
};

export type AiPortFailure =
  | {
      ok: false;
      reason: "ai_disabled";
      runId: string;
      provider: string;
      model: string;
      inputHash: string;
    }
  | {
      ok: false;
      reason: "budget_exceeded";
      runId: string;
      provider: string;
      model: string;
      inputHash: string;
      spentMicroEur: number;
      budgetMicroEur: number;
      budgetBlockReason?: AiBudgetBlockReason;
    }
  | {
      ok: false;
      reason: "invalid_output" | "provider_error";
      runId: string;
      provider: string;
      model: string;
      inputHash: string;
      errorMessage: string;
      durationMs: number;
    };

export type AiPortResult<T> = AiPortSuccess<T> | AiPortFailure;

export type AiRunSummary = {
  id: string;
  operation: AiOperation;
  provider: string;
  model: string;
  inputHash: string;
  cacheHit: boolean;
  status: AiRunStatus;
  inputTokens: number;
  outputTokens: number;
  costMicroEur: number;
  durationMs: number;
  createdAt: Date;
};

export type AiCostBreakdownRow = {
  operation: AiOperation;
  provider: string;
  model: string;
  runsCount: number;
  cacheHitsCount: number;
  inputTokens: number;
  outputTokens: number;
  costMicroEur: number;
};

export type AiCostSummary = {
  monthUtc: string;
  aiEnabled: boolean;
  spentMicroEur: number;
  reservedMicroEur: number;
  pendingReservationsCount: number;
  budgetMicroEur: number;
  warningRatio: number;
  warningThresholdMicroEur: number;
  warningReached: boolean;
  budgetExceeded: boolean;
  runsCount: number;
  succeededRunsCount: number;
  failedRunsCount: number;
  disabledRunsCount: number;
  budgetExceededRunsCount: number;
  cacheHitsCount: number;
  cacheHitRate: number | null;
  byModelAndOperation: AiCostBreakdownRow[];
  recentRuns: AiRunSummary[];
};
