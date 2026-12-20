/**
 * Provider-agnostic AI port (ADR-006, I2-02a).
 * Records runs and exact integer micro-euro cost without personal data.
 * Concrete provider adapters arrive in I2-02b after Q-03 is decided.
 */
export const moduleInfo = { name: "ai-port", layer: "base" } as const;

export {
  computeWarningThresholdMicroEur,
  formatMicroEurToEur,
  readAiPortEnv,
} from "./env.ts";
export { FakeAiAdapter, type FakeAiAdapterOptions } from "./fake-adapter.ts";
export { computeCanonicalInputHash } from "./hash.ts";
export {
  AiPiiInputError,
  type AiPiiViolation,
  type AiPiiViolationKind,
  assertNoPiiInput,
  scanForPii,
} from "./pii-guard.ts";
export {
  type BuildSafePromptEnvelopeInput,
  buildSafePromptEnvelope,
} from "./prompt-framing.ts";
export {
  type GetAiCostSummaryOptions,
  getAiCostSummary,
} from "./queries.ts";
export {
  type AiCacheLookupKey,
  type AiPort,
  type AiPortStore,
  type CreateAiPortOptions,
  createAiPort,
  createInMemoryAiPortStore,
  getUtcMonthRange,
  type InMemoryAiPortStore,
  type InMemoryAiPortStoreOptions,
  type UtcMonthRange,
} from "./service.ts";
export {
  type AiBudgetBlockReason,
  type AiCostBreakdownRow,
  type AiCostSummary,
  type AiOperation,
  type AiPortConfig,
  type AiPortFailure,
  type AiPortResult,
  type AiPortSuccess,
  type AiProviderAdapter,
  type AiRunStatus,
  type AiRunSummary,
  type AiUsage,
  aiBudgetBlockReasons,
  aiOperations,
  aiRunStatuses,
  type EmbedTextsAdapterRequest,
  type EmbedTextsAdapterResponse,
  type EmbedTextsInput,
  type GenerateStructuredInput,
  type PromptDocument,
  type PromptDocumentKind,
  type SafePromptEnvelope,
  type StructuredGenerationAdapterRequest,
  type StructuredGenerationAdapterResponse,
} from "./types.ts";
