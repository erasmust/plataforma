import { randomUUID } from "node:crypto";
import {
  type AiOperation,
  type AiPortConfig,
  type AiPortResult,
  createAiPort,
  FakeAiAdapter,
  getAiCostSummary,
  getUtcMonthRange,
} from "@ea/ai-port";
import { z } from "zod";
import { sql } from "./helpers.ts";

export const LEDGER_TEST_CONFIG: AiPortConfig = {
  aiEnabled: true,
  monthlyBudgetMicroEur: 500_000,
  budgetWarningRatio: 0.8,
};

export const recommendationSchema = z.object({
  status: z.enum(["recomendada", "condicional", "sin_evaluar"]),
  evidenceQuote: z.string().min(1),
});

export type PersistedRunRow = {
  id: string;
  operation: AiOperation;
  provider: string;
  model: string;
  inputHash: string;
  cacheHit: boolean;
  status: string;
  inputTokens: number;
  outputTokens: number;
  costMicroEur: number;
};

export type LedgerOperationCase = {
  operation: AiOperation;
  monthUtc: string;
  unitCost: number;
  topic: string;
};

export function utcAt(monthUtc: string, offsetSeconds = 0): Date {
  const base = new Date(`${monthUtc}-15T12:00:00Z`);
  return new Date(base.getTime() + offsetSeconds * 1_000);
}

export function createOperationHarness(
  spec: LedgerOperationCase & {
    prefix: string;
    failFirstProviderCall?: boolean;
  },
) {
  // Full canonical UUID surrounded by non-hex delimiters avoids #365 PII false positives.
  const runId = randomUUID();
  const provider = `${spec.prefix}_${runId}`;
  const expectedStructured = {
    status: "recomendada" as const,
    evidenceQuote: spec.topic,
  };
  let shouldFail = spec.failFirstProviderCall ?? false;

  const adapter = new FakeAiAdapter({
    provider,
    structuredCostMicroEur: spec.unitCost,
    embeddingsCostMicroEur: spec.unitCost,
    onGenerateStructured: () => {
      if (shouldFail) {
        shouldFail = false;
        throw new Error("simulated transient upstream failure");
      }
      return expectedStructured;
    },
    onEmbedTexts: (request) => {
      if (shouldFail) {
        shouldFail = false;
        throw new Error("simulated transient upstream failure");
      }
      return request.texts.map((_, index) => [0.6, 0.8, (index + 1) * 0.1]);
    },
  });

  const structuredInput = {
    model: "fake-llm-v1",
    schemaVersion: `${spec.prefix}-struct-v1:${runId}`,
    systemInstruction: "Compara dos guías docentes citando literalmente.",
    taskInstruction: "Devuelve el estado y la cita literal.",
    documents: [
      {
        kind: "guide" as const,
        label: `Guia:${runId}`,
        content: `Contenidos verificables (${runId}): ${spec.topic}.`,
      },
    ],
    outputSchema: recommendationSchema,
  };

  const embeddingsInput = {
    model: "fake-embed-v1",
    schemaVersion: `${spec.prefix}-embed-v1:${runId}`,
    texts: [`Temario verificable (${runId}): ${spec.topic}`],
  };

  const invoke = (at: Date): Promise<AiPortResult<unknown>> => {
    const port = createAiPort({
      adapter,
      now: () => at,
      config: LEDGER_TEST_CONFIG,
    });
    return spec.operation === "structured_generation"
      ? port.generateStructured(structuredInput)
      : port.embedTexts(embeddingsInput);
  };

  const adapterCalls = () =>
    spec.operation === "structured_generation"
      ? adapter.structuredCalls.length
      : adapter.embedCalls.length;

  return { provider, adapter, invoke, adapterCalls };
}

export async function readLedgerSnapshot(params: {
  provider: string;
  now: Date;
  adapterCalls: number;
  config?: AiPortConfig;
}) {
  const config = params.config ?? LEDGER_TEST_CONFIG;
  const { start, end } = getUtcMonthRange(params.now);
  const [summary, runRowsResult, cacheCountResult] = await Promise.all([
    getAiCostSummary({ now: params.now, config }),
    sql().query<PersistedRunRow>(
      `
        SELECT
          id,
          operation,
          provider,
          model,
          input_hash AS "inputHash",
          cache_hit AS "cacheHit",
          status,
          input_tokens AS "inputTokens",
          output_tokens AS "outputTokens",
          cost_micro_eur AS "costMicroEur"
        FROM ai_port.ai_run
        WHERE provider = $1
          AND created_at >= $2
          AND created_at < $3
        ORDER BY created_at ASC, id ASC
      `,
      [params.provider, start, end],
    ),
    sql().query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM ai_port.ai_cache WHERE provider = $1",
      [params.provider],
    ),
  ]);

  const runHistory = runRowsResult.rows;
  return {
    adapterCalls: params.adapterCalls,
    summary,
    runHistory,
    dbTotalCostMicroEur: runHistory.reduce((acc, r) => acc + r.costMicroEur, 0),
    cacheRowsCount: Number(cacheCountResult.rows[0]?.count ?? "0"),
  };
}

export type LedgerSnapshot = Awaited<ReturnType<typeof readLedgerSnapshot>>;

export function billableRuns(
  snap: LedgerSnapshot,
  unitCost: number,
): PersistedRunRow[] {
  return snap.runHistory.filter(
    (row) => !row.cacheHit && row.costMicroEur === unitCost,
  );
}
