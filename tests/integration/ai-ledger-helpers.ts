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

const LEDGER_TEST_CONFIG: AiPortConfig = {
  aiEnabled: true,
  monthlyBudgetMicroEur: 500_000,
  budgetWarningRatio: 0.8,
};

const recommendationSchema = z.object({
  status: z.enum(["recomendada", "condicional", "sin_evaluar"]),
  evidenceQuote: z.string().min(1),
});

type PersistedRunRow = {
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
  // Keep the entire UUID delimited so the input guard can distinguish it from a phone number.
  const runId = randomUUID();
  const provider = `${spec.prefix}_${runId}`;
  const expectedStructured = {
    status: "recomendada" as const,
    evidenceQuote: spec.topic,
  };
  let shouldFail = spec.failFirstProviderCall ?? false;

  function simulateFirstFailure() {
    if (!shouldFail) return;
    shouldFail = false;
    throw new Error("simulated transient upstream failure");
  }
  const adapter = new FakeAiAdapter({
    provider,
    structuredCostMicroEur: spec.unitCost,
    embeddingsCostMicroEur: spec.unitCost,
    onGenerateStructured: () => {
      simulateFirstFailure();
      return expectedStructured;
    },
    onEmbedTexts: (request) => {
      simulateFirstFailure();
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
        label: `Guía: ${runId}`,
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

  return { provider, invoke, adapterCalls: () => adapter.callCount };
}

export async function readLedgerSnapshot(params: {
  provider: string;
  now: Date;
  adapterCalls: number;
}) {
  const { start, end } = getUtcMonthRange(params.now);
  const [summary, runRowsResult, cacheCountResult] = await Promise.all([
    getAiCostSummary({ now: params.now, config: LEDGER_TEST_CONFIG }),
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
