import { type Db, getDb } from "@ea/db";
import { z } from "zod";
import { computeWarningThresholdMicroEur, readAiPortEnv } from "./env.ts";
import { computeCanonicalInputHash } from "./hash.ts";
import { assertNoPiiInput } from "./pii-guard.ts";
import { buildSafePromptEnvelope } from "./prompt-framing.ts";
import {
  type AiCacheLookupKey,
  type AiPortStore,
  type AiSettleReservationParams,
  type AiSettleReservationResult,
  createDrizzleAiPortStore,
} from "./store.ts";
import type {
  AiOperation,
  AiPortConfig,
  AiPortResult,
  AiProviderAdapter,
  AiUsage,
  EmbedTextsInput,
  GenerateStructuredInput,
} from "./types.ts";

export {
  type AiBudgetReservationRecord,
  type AiCacheLookupKey,
  type AiPortStore,
  type AiPrepareOperationParams,
  type AiPrepareOperationResult,
  type AiReconciliationOutcome,
  type AiRunInsertRecord,
  type AiSettleReservationParams,
  type AiSettleReservationResult,
  createDrizzleAiPortStore,
  createInMemoryAiPortStore,
  type InMemoryAiBudgetSettlementRecord,
  type InMemoryAiPortStore,
  type InMemoryAiPortStoreOptions,
} from "./store.ts";

const MAX_PG_INT = 2_147_483_647;

const nonBlankString = z.string().trim().min(1);

const aiUsageSchema = z.object({
  inputTokens: z.number().int().min(0).max(MAX_PG_INT),
  outputTokens: z.number().int().min(0).max(MAX_PG_INT),
  costMicroEur: z.number().int().min(0).max(MAX_PG_INT),
});

const embedTextsInputSchema = z.object({
  model: nonBlankString,
  schemaVersion: nonBlankString,
  texts: z.array(nonBlankString).min(1),
});

function embeddingsOutputSchema(expectedCount: number) {
  return z.array(z.array(z.number().finite()).min(1)).length(expectedCount);
}

function parseValidMaxCostMicroEur(raw: unknown): number | null {
  if (typeof raw !== "number") return null;
  if (!Number.isSafeInteger(raw) || raw < 0 || raw > MAX_PG_INT) return null;
  return raw;
}

function estimateMaxCostMicroEur(
  estimator: (() => number | null | undefined) | undefined,
): number | null {
  if (typeof estimator !== "function") return null;
  try {
    return parseValidMaxCostMicroEur(estimator());
  } catch {
    return null;
  }
}

export type UtcMonthRange = {
  monthUtc: string;
  start: Date;
  end: Date;
};

/** Computes the half-open UTC calendar month interval `[start, end)`. */
export function getUtcMonthRange(now: Date): UtcMonthRange {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const start = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0));
  const monthUtc = `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}`;
  return { monthUtc, start, end };
}

export type CreateAiPortOptions = {
  adapter: AiProviderAdapter;
  config?: AiPortConfig;
  getConfig?: () => AiPortConfig;
  db?: Db;
  now?: () => Date;
  /** Internal testing seam; defaults to PostgreSQL via Drizzle. */
  store?: AiPortStore;
};

export type AiPort = {
  readonly provider: string;
  /** Current server switch, including the config supplied to this port. */
  readonly aiEnabled: boolean;
  generateStructured<TSchema extends z.ZodType>(
    input: GenerateStructuredInput<TSchema>,
  ): Promise<AiPortResult<z.infer<TSchema>>>;
  embedTexts(input: EmbedTextsInput): Promise<AiPortResult<number[][]>>;
};

// Zod refinements and transforms supplied by the caller can throw even in
// safeParse. Reject them like any invalid output so a paid call is settled.
function parseOutput<T>(validate: () => T): T | { success: false } {
  try {
    return validate();
  } catch {
    return { success: false };
  }
}

function elapsedMs(startedAt: number): number {
  const diff = Math.max(0, Math.round(performance.now() - startedAt));
  return Math.min(diff, MAX_PG_INT);
}

function sanitizeProviderError(error: unknown): string {
  if (error instanceof Error && error.name) {
    return `Provider invocation failed (${error.name})`;
  }
  return "Provider invocation failed";
}

function zeroUsage(): AiUsage {
  return { inputTokens: 0, outputTokens: 0, costMicroEur: 0 };
}

type OperationExecutionSpec<
  TOutput,
  TRawResponse extends { usage: AiUsage },
> = {
  operation: AiOperation;
  provider: string;
  model: string;
  schemaVersion: string;
  inputHash: string;
  startedAt: number;
  config: AiPortConfig;
  store: AiPortStore;
  timestamp: Date;
  estimateMaxCost: () => number | null;
  validateCachedOutput: (
    raw: unknown,
  ) => { success: true; data: TOutput } | { success: false };
  cachedInvalidMessage: string;
  invokeAdapter: () => Promise<TRawResponse>;
  validateAdapterOutput: (
    raw: TRawResponse,
  ) => { success: true; data: TOutput } | { success: false };
  outputInvalidMessage: string;
};

async function executePortOperation<
  TOutput,
  TRawResponse extends { usage: AiUsage },
>(
  spec: OperationExecutionSpec<TOutput, TRawResponse>,
): Promise<AiPortResult<TOutput>> {
  const {
    operation,
    provider,
    model,
    schemaVersion,
    inputHash,
    startedAt,
    config,
    store,
    timestamp,
  } = spec;
  const {
    monthUtc,
    start: monthStart,
    end: monthEnd,
  } = getUtcMonthRange(timestamp);

  if (!config.aiEnabled) {
    const runId = await store.insertRun({
      operation,
      provider,
      model,
      inputHash,
      cacheHit: false,
      status: "disabled",
      inputTokens: 0,
      outputTokens: 0,
      costMicroEur: 0,
      durationMs: 0,
      createdAt: timestamp,
    });
    return {
      ok: false,
      reason: "ai_disabled",
      runId,
      provider,
      model,
      inputHash,
    };
  }

  const cacheKey: AiCacheLookupKey = {
    operation,
    provider,
    model,
    schemaVersion,
    inputHash,
  };
  const warningThreshold = computeWarningThresholdMicroEur(
    config.monthlyBudgetMicroEur,
    config.budgetWarningRatio,
  );
  const maxCostMicroEur = spec.estimateMaxCost();

  const prepared = await store.prepareOperation({
    cacheKey,
    monthUtc,
    monthStart,
    monthEnd,
    maxCostMicroEur,
    monthlyBudgetMicroEur: config.monthlyBudgetMicroEur,
    createdAt: timestamp,
    durationMs: elapsedMs(startedAt),
  });

  if (prepared.kind === "cache_hit") {
    const validated = parseOutput(() =>
      spec.validateCachedOutput(prepared.responseJson),
    );
    const durationMs = elapsedMs(startedAt);
    if (!validated.success) {
      const { runId } = await store.recordCacheHitOutcome({
        record: {
          operation,
          provider,
          model,
          inputHash,
          cacheHit: true,
          status: "failed",
          inputTokens: 0,
          outputTokens: 0,
          costMicroEur: 0,
          durationMs,
          createdAt: timestamp,
        },
        monthStart,
        monthEnd,
      });
      return {
        ok: false,
        reason: "invalid_output",
        runId,
        provider,
        model,
        inputHash,
        errorMessage: spec.cachedInvalidMessage,
        durationMs,
      };
    }

    const { runId, spentMicroEur } = await store.recordCacheHitOutcome({
      record: {
        operation,
        provider,
        model,
        inputHash,
        cacheHit: true,
        status: "succeeded",
        inputTokens: 0,
        outputTokens: 0,
        costMicroEur: 0,
        durationMs,
        createdAt: timestamp,
      },
      monthStart,
      monthEnd,
    });
    return {
      ok: true,
      data: validated.data,
      runId,
      provider,
      model,
      inputHash,
      cacheHit: true,
      usage: zeroUsage(),
      durationMs,
      budgetWarning:
        config.monthlyBudgetMicroEur > 0 && spentMicroEur >= warningThreshold,
      spentMicroEur,
      budgetMicroEur: config.monthlyBudgetMicroEur,
    };
  }

  if (prepared.kind === "blocked") {
    return {
      ok: false,
      reason: "budget_exceeded",
      runId: prepared.runId,
      provider,
      model,
      inputHash,
      spentMicroEur: prepared.spentMicroEur,
      budgetMicroEur: config.monthlyBudgetMicroEur,
      budgetBlockReason: prepared.budgetBlockReason,
    };
  }

  const { reservation } = prepared;
  const settleWithReconciliation = async (
    settleParams: Omit<
      AiSettleReservationParams,
      "reservation" | "monthStart" | "monthEnd" | "settledAt"
    >,
  ): Promise<AiSettleReservationResult> => {
    try {
      return await store.settleReservation({
        ...settleParams,
        reservation,
        monthStart,
        monthEnd,
        settledAt: timestamp,
      });
    } catch (settleError) {
      try {
        await store.recordPendingReconciliation(reservation.id, {
          status: settleParams.status,
          inputTokens: settleParams.inputTokens,
          outputTokens: settleParams.outputTokens,
          costMicroEur: settleParams.costMicroEur,
          durationMs: settleParams.durationMs,
          recordedAt: timestamp,
        });
      } catch {
        // Leave the unsettled reservation holding its upper bound in PostgreSQL
        // and rethrow the original settlement write error.
      }
      throw settleError;
    }
  };

  let rawResponse: TRawResponse;
  try {
    rawResponse = await spec.invokeAdapter();
  } catch (error) {
    const durationMs = elapsedMs(startedAt);
    const { runId } = await settleWithReconciliation({
      status: "failed",
      inputTokens: 0,
      outputTokens: 0,
      costMicroEur: 0,
      durationMs,
    });
    return {
      ok: false,
      reason: "provider_error",
      runId,
      provider,
      model,
      inputHash,
      errorMessage: sanitizeProviderError(error),
      durationMs,
    };
  }

  const durationMs = elapsedMs(startedAt);
  const parsedUsage = aiUsageSchema.safeParse(rawResponse?.usage);
  if (!parsedUsage.success) {
    // Fail closed on billing: charge the reserved upper bound if the provider
    // completed a call but returned non-integer or negative usage metrics.
    const { runId } = await settleWithReconciliation({
      status: "failed",
      inputTokens: 0,
      outputTokens: 0,
      costMicroEur: reservation.reservedMicroEur,
      durationMs,
    });
    return {
      ok: false,
      reason: "invalid_output",
      runId,
      provider,
      model,
      inputHash,
      errorMessage: "Provider returned non-integer or negative usage metrics",
      durationMs,
    };
  }

  const usage = parsedUsage.data;
  const parsedOutput = parseOutput(() =>
    spec.validateAdapterOutput(rawResponse),
  );
  if (!parsedOutput.success) {
    const { runId } = await settleWithReconciliation({
      status: "failed",
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      costMicroEur: usage.costMicroEur,
      durationMs,
    });
    return {
      ok: false,
      reason: "invalid_output",
      runId,
      provider,
      model,
      inputHash,
      errorMessage: spec.outputInvalidMessage,
      durationMs,
    };
  }

  const { runId, spentMicroEur } = await settleWithReconciliation({
    status: "succeeded",
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    costMicroEur: usage.costMicroEur,
    durationMs,
    cacheWrite: {
      key: cacheKey,
      responseJson: parsedOutput.data,
    },
  });

  return {
    ok: true,
    data: parsedOutput.data,
    runId,
    provider,
    model,
    inputHash,
    cacheHit: false,
    usage,
    durationMs,
    budgetWarning:
      config.monthlyBudgetMicroEur > 0 && spentMicroEur >= warningThreshold,
    spentMicroEur,
    budgetMicroEur: config.monthlyBudgetMicroEur,
  };
}

/**
 * Creates the provider-agnostic AI port with:
 * - strict PII input guard (fail-closed before any call),
 * - anti prompt-injection framing for guides and rules,
 * - kill-switch (`AI_ENABLED=false` returns cleanly without throwing),
 * - SHA-256 response cache (`ai_port.ai_cache`),
 * - pre-call operation registration and max-cost budget reservation in exact
 *   integer micro-euros under short per-month UTC transactions (AR-18),
 * - write-fault reconciliation without losing spend, double charging or caching
 *   unbilled responses,
 * - Zod validation of structured outputs (fail-closed),
 * - append-only execution ledger (`ai_port.ai_run`).
 */
export function createAiPort(options: CreateAiPortOptions): AiPort {
  const provider = nonBlankString.parse(options.adapter.provider);
  const nowFn = options.now ?? (() => new Date());
  const resolveConfig = (): AiPortConfig =>
    options.config ??
    (options.getConfig ? options.getConfig() : readAiPortEnv());
  const resolveStore = (): AiPortStore =>
    options.store ?? createDrizzleAiPortStore(options.db ?? getDb());

  return {
    provider,
    get aiEnabled() {
      return resolveConfig().aiEnabled;
    },

    async generateStructured<TSchema extends z.ZodType>(
      input: GenerateStructuredInput<TSchema>,
    ): Promise<AiPortResult<z.infer<TSchema>>> {
      const startedAt = performance.now();
      const model = nonBlankString.parse(input.model);
      const schemaVersion = nonBlankString.parse(input.schemaVersion);

      // Strict PII guard runs first, before framing, caching or calling any adapter.
      assertNoPiiInput(
        {
          model,
          schemaVersion,
          systemInstruction: input.systemInstruction,
          taskInstruction: input.taskInstruction,
          documents: input.documents,
          outputSchemaDescription: input.outputSchemaDescription,
          metadata: input.metadata,
        },
        "structured_generation",
      );

      const prompt = buildSafePromptEnvelope({
        systemInstruction: input.systemInstruction,
        taskInstruction: input.taskInstruction,
        documents: input.documents,
        outputSchemaDescription: input.outputSchemaDescription,
      });

      const inputHash = computeCanonicalInputHash({
        operation: "structured_generation",
        schemaVersion,
        model,
        prompt,
        outputSchemaDescription: input.outputSchemaDescription,
        metadata: input.metadata,
      });

      const adapterRequest = {
        model,
        schemaVersion,
        prompt,
        outputSchemaDescription: input.outputSchemaDescription,
      };

      return executePortOperation({
        operation: "structured_generation",
        provider,
        model,
        schemaVersion,
        inputHash,
        startedAt,
        config: resolveConfig(),
        store: resolveStore(),
        timestamp: nowFn(),
        estimateMaxCost: () =>
          estimateMaxCostMicroEur(
            options.adapter.estimateStructuredMaxCostMicroEur
              ? () =>
                  options.adapter.estimateStructuredMaxCostMicroEur?.(
                    adapterRequest,
                  )
              : undefined,
          ),
        validateCachedOutput: (raw) => input.outputSchema.safeParse(raw),
        cachedInvalidMessage: "Cached response failed caller schema validation",
        invokeAdapter: () => options.adapter.generateStructured(adapterRequest),
        validateAdapterOutput: (raw) =>
          input.outputSchema.safeParse(raw.rawOutput),
        outputInvalidMessage:
          "Provider output failed caller Zod schema validation",
      });
    },

    async embedTexts(
      input: EmbedTextsInput,
    ): Promise<AiPortResult<number[][]>> {
      const startedAt = performance.now();
      const parsedInput = embedTextsInputSchema.parse(input);
      const { model, schemaVersion, texts } = parsedInput;

      assertNoPiiInput({ model, schemaVersion, texts }, "embeddings");

      const inputHash = computeCanonicalInputHash({
        operation: "embeddings",
        schemaVersion,
        model,
        texts,
      });

      const vectorsSchema = embeddingsOutputSchema(texts.length);
      const adapterRequest = {
        model,
        schemaVersion,
        texts,
      };

      return executePortOperation({
        operation: "embeddings",
        provider,
        model,
        schemaVersion,
        inputHash,
        startedAt,
        config: resolveConfig(),
        store: resolveStore(),
        timestamp: nowFn(),
        estimateMaxCost: () =>
          estimateMaxCostMicroEur(
            options.adapter.estimateEmbedMaxCostMicroEur
              ? () =>
                  options.adapter.estimateEmbedMaxCostMicroEur?.(adapterRequest)
              : undefined,
          ),
        validateCachedOutput: (raw) => vectorsSchema.safeParse(raw),
        cachedInvalidMessage: "Cached embeddings failed schema validation",
        invokeAdapter: () => options.adapter.embedTexts(adapterRequest),
        validateAdapterOutput: (raw) => vectorsSchema.safeParse(raw.vectors),
        outputInvalidMessage: "Provider returned invalid embedding vectors",
      });
    },
  };
}
