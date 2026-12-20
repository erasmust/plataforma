import { randomUUID } from "node:crypto";
import {
  type AiPortConfig,
  type AiPortResult,
  type AiPortSuccess,
  createAiPort,
  FakeAiAdapter,
  getAiCostSummary,
} from "@ea/ai-port";
import { closeDb } from "@ea/db";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { closeSql, sql } from "./helpers.ts";

const legacySchema = z.object({
  status: z.enum(["recomendada", "condicional", "sin_evaluar"]),
  evidenceQuote: z.string().min(1),
});
const strictSchema = legacySchema
  .extend({ confidenceBand: z.enum(["alta", "media", "baja"]) })
  .strict();

const QUOTE = "arquitectura modular y pruebas automatizadas";
const GUIDE = `Contenidos: ${QUOTE}.`;
const LEGACY_DATA = { status: "recomendada", evidenceQuote: QUOTE } as const;
const STRICT_DATA = { ...LEGACY_DATA, confidenceBand: "alta" } as const;
const EMBEDDING_TEXTS = [
  "Temario sintético de sistemas distribuidos.",
  "Resultados sintéticos en redes de computadores.",
];
const ZERO_USAGE = { inputTokens: 0, outputTokens: 0, costMicroEur: 0 };
const BASE_REQ = {
  model: "fake-llm-v1",
  systemInstruction: "Compara dos guías docentes citando literalmente.",
  taskInstruction: "Devuelve el estado y la cita literal.",
  documents: [{ kind: "guide" as const, label: "Guía origen", content: GUIDE }],
  outputSchemaDescription: "JSON de recomendación académica con cita.",
  metadata: { scenario: "cache-compat-structured" },
};

function makeClock(startIso: string) {
  let ms = Date.parse(startIso) - 300_000;
  return {
    step: () => {
      ms += 300_000;
      return new Date(ms);
    },
    now: () => new Date(ms),
  };
}

function mustOk<T>(res: AiPortResult<T>): AiPortSuccess<T> {
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(`expected ok, got ${res.reason}`);
  return res;
}

function expectRejected<T>(
  res: AiPortResult<T>,
  inputHash: string,
  forbidden: readonly string[] = [],
): string {
  expect(res).toMatchObject({ ok: false, reason: "invalid_output", inputHash });
  if (res.ok || res.reason !== "invalid_output") {
    throw new Error("expected invalid_output");
  }
  expect(res.errorMessage.trim()).toBeTruthy();
  for (const s of forbidden) expect(res.errorMessage).not.toContain(s);
  return res.runId;
}

async function readState(
  provider: string,
  now: Date,
  config: AiPortConfig,
  since?: Date,
) {
  const [{ rows: cache }, { rows: runs }, summary] = await Promise.all([
    sql().query(
      "SELECT id, operation, schema_version, input_hash, response_json, created_at FROM ai_port.ai_cache WHERE provider = $1 ORDER BY created_at ASC, id ASC",
      [provider],
    ),
    sql().query(
      "SELECT id, cache_hit, status, input_tokens, output_tokens, cost_micro_eur, duration_ms FROM ai_port.ai_run WHERE provider = $1 AND ($2::timestamptz IS NULL OR created_at >= $2) ORDER BY created_at ASC, id ASC",
      [provider, since ?? null],
    ),
    getAiCostSummary({ now, config }),
  ]);
  // Match the summary to every seeded run before checking its text exposure.
  expect(summary.recentRuns.map((run) => run.id)).toEqual(
    runs.map((run) => run.id).reverse(),
  );
  for (const r of runs) {
    for (const n of [
      r.input_tokens,
      r.output_tokens,
      r.cost_micro_eur,
      r.duration_ms,
    ]) {
      expect(Number.isSafeInteger(n) && n >= 0).toBe(true);
    }
  }
  return {
    cache,
    runs,
    ledger: runs.map((r) => [r.id, r.cache_hit, r.status, r.cost_micro_eur]),
    summary,
  };
}

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("@ea/ai-port cache incompatibility and version recovery (I2-02a)", () => {
  it("rejects incompatible cached structured output, recovers on a new schemaVersion, and enforces immutability and budget cap", async () => {
    const id = randomUUID();
    const provider = `fake-compat-${id}`;
    const [v1, v2, v3] = [`v1-${id}`, `v2-${id}`, `v3-${id}`];
    const config = {
      aiEnabled: true,
      monthlyBudgetMicroEur: 60_500,
      budgetWarningRatio: 0.8,
    };
    const clock = makeClock("2083-01-10T10:00:00.000Z");

    const legacyAdapter = new FakeAiAdapter({
      provider,
      structuredCostMicroEur: 27_500,
      onGenerateStructured: () => LEGACY_DATA,
    });
    const currentAdapter = new FakeAiAdapter({
      provider,
      structuredCostMicroEur: 33_000,
      onGenerateStructured: () => STRICT_DATA,
    });
    const legacyPort = createAiPort({
      adapter: legacyAdapter,
      now: clock.step,
      config,
    });
    const currentPort = createAiPort({
      adapter: currentAdapter,
      now: clock.step,
      config,
    });
    const callLegacy = (schemaVersion: string) =>
      legacyPort.generateStructured({
        ...BASE_REQ,
        schemaVersion,
        outputSchema: legacySchema,
      });
    const callCurrent = (schemaVersion: string) =>
      currentPort.generateStructured({
        ...BASE_REQ,
        schemaVersion,
        outputSchema: strictSchema,
      });

    const seeded = mustOk(await callLegacy(v1));
    expect(seeded.budgetWarning).toBe(false);
    const afterSeed = await readState(provider, clock.now(), config);
    const [v1Cache] = afterSeed.cache;

    const rejectId = expectRejected(await callCurrent(v1), seeded.inputHash, [
      QUOTE,
      GUIDE,
    ]);
    expect([legacyAdapter.callCount, currentAdapter.callCount]).toEqual([1, 0]);
    const afterReject = await readState(provider, clock.now(), config);
    expect(afterReject.cache).toEqual([v1Cache]);
    expect(afterReject.runs[0]).toEqual(afterSeed.runs[0]);
    expect(afterReject.summary).toMatchObject({
      monthUtc: "2083-01",
      spentMicroEur: 27_500,
      runsCount: 2,
      succeededRunsCount: 1,
      failedRunsCount: 1,
      cacheHitsCount: 0,
      cacheHitRate: 0,
    });

    // Recovery on v2 fits within remaining budget and reaches the exact cap.
    const recovered = mustOk(await callCurrent(v2));
    expect(recovered.inputHash).not.toBe(seeded.inputHash);
    expect(recovered.budgetWarning).toBe(true);
    expect(currentAdapter.structuredCalls.map((c) => c.schemaVersion)).toEqual([
      v2,
    ]);

    // At the cap: v2 hits cache for free, v1 stays fail-closed for strictSchema and readable for legacySchema, uncached v3 is blocked.
    const v2Hit = mustOk(await callCurrent(v2));
    expect([v2Hit.data, v2Hit.usage, v2Hit.budgetWarning]).toEqual([
      STRICT_DATA,
      ZERO_USAGE,
      true,
    ]);
    const stillRejectedId = expectRejected(
      await callCurrent(v1),
      seeded.inputHash,
      [QUOTE, GUIDE],
    );
    const legacyHit = mustOk(await callLegacy(v1));
    expect(legacyHit.data).toEqual(LEGACY_DATA);
    const blockedV3 = await callCurrent(v3);
    expect(blockedV3).toMatchObject({
      ok: false,
      reason: "budget_exceeded",
      spentMicroEur: 60_500,
      budgetMicroEur: 60_500,
    });
    expect([legacyAdapter.callCount, currentAdapter.callCount]).toEqual([1, 1]);

    const final = await readState(provider, clock.now(), config);
    expect(final.cache).toEqual([
      v1Cache,
      expect.objectContaining({
        operation: "structured_generation",
        schema_version: v2,
        input_hash: recovered.inputHash,
        response_json: STRICT_DATA,
      }),
    ]);
    expect(final.ledger).toEqual([
      [seeded.runId, false, "succeeded", 27_500],
      [rejectId, true, "failed", 0],
      [recovered.runId, false, "succeeded", 33_000],
      [v2Hit.runId, true, "succeeded", 0],
      [stillRejectedId, true, "failed", 0],
      [legacyHit.runId, true, "succeeded", 0],
      [blockedV3.runId, false, "budget_exceeded", 0],
    ]);
    expect(final.summary).toMatchObject({
      monthUtc: "2083-01",
      spentMicroEur: 60_500,
      warningReached: true,
      budgetExceeded: true,
      runsCount: 7,
      succeededRunsCount: 4,
      failedRunsCount: 2,
      budgetExceededRunsCount: 1,
      cacheHitsCount: 2,
      cacheHitRate: 0.5,
      byModelAndOperation: [
        {
          operation: "structured_generation",
          provider,
          model: "fake-llm-v1",
          runsCount: 7,
          cacheHitsCount: 2,
          inputTokens: seeded.usage.inputTokens + recovered.usage.inputTokens,
          outputTokens:
            seeded.usage.outputTokens + recovered.usage.outputTokens,
          costMicroEur: 60_500,
        },
      ],
    });
    expect(JSON.stringify(final.summary.recentRuns)).not.toContain(QUOTE);
  });

  it("rejects an incompatible cached embeddings batch without calling the adapter and recovers on a new schemaVersion", async () => {
    const id = randomUUID();
    const provider = `fake-emb-compat-${id}`;
    const model = "fake-embed-v1";
    const [v1, v2] = [`emb-v1-${id}`, `emb-v2-${id}`];
    const adapter = new FakeAiAdapter({
      provider,
      embeddingsCostMicroEur: 7_500,
      embeddingDimensions: 8,
    });

    // Resolve canonical inputHash via the public port contract in isolated 2083-03.
    const probe = await createAiPort({
      adapter,
      now: () => new Date("2083-03-01T00:00:00.000Z"),
      config: {
        aiEnabled: false,
        monthlyBudgetMicroEur: 0,
        budgetWarningRatio: 0.8,
      },
    }).embedTexts({ model, schemaVersion: v1, texts: EMBEDDING_TEXTS });
    expect(probe).toMatchObject({ ok: false, reason: "ai_disabled" });
    expect(adapter.callCount).toBe(0);

    // Insert a fresh pre-existing ai_cache row with 1 vector for a 2-text batch.
    const {
      rows: [v1Cache],
    } = await sql().query(
      "INSERT INTO ai_port.ai_cache (operation, provider, model, schema_version, input_hash, response_json, created_at) VALUES ('embeddings', $1, $2, $3, $4, $5::jsonb, $6) RETURNING id, operation, schema_version, input_hash, response_json, created_at",
      [
        provider,
        model,
        v1,
        probe.inputHash,
        JSON.stringify([[0.25, 0.75]]),
        new Date("2083-04-08T08:00:00.000Z"),
      ],
    );

    const config = {
      aiEnabled: true,
      monthlyBudgetMicroEur: 200_000,
      budgetWarningRatio: 0.8,
    };
    const aprilStart = new Date("2083-04-01T00:00:00.000Z");
    const clock = makeClock("2083-04-08T09:00:00.000Z");
    const port = createAiPort({ adapter, now: clock.step, config });
    const call = (schemaVersion: string) =>
      port.embedTexts({ model, schemaVersion, texts: EMBEDDING_TEXTS });

    const rejectId = expectRejected(
      await call(v1),
      probe.inputHash,
      EMBEDDING_TEXTS,
    );
    expect(adapter.embedCalls).toHaveLength(0);

    const recovered = mustOk(await call(v2));
    expect(recovered.inputHash).not.toBe(probe.inputHash);
    expect(recovered.data).toHaveLength(EMBEDDING_TEXTS.length);
    expect(
      recovered.data.every(
        (vec) => vec.length > 0 && vec.every(Number.isFinite),
      ),
    ).toBe(true);
    expect(adapter.embedCalls.map((c) => c.schemaVersion)).toEqual([v2]);

    const v2Hit = mustOk(await call(v2));
    expect([v2Hit.data, v2Hit.usage]).toEqual([recovered.data, ZERO_USAGE]);
    const stillRejectedId = expectRejected(
      await call(v1),
      probe.inputHash,
      EMBEDDING_TEXTS,
    );
    expect(adapter.embedCalls).toHaveLength(1);

    const final = await readState(provider, clock.now(), config, aprilStart);
    const recentRuns = JSON.stringify(final.summary.recentRuns);
    for (const text of EMBEDDING_TEXTS) {
      expect(recentRuns).not.toContain(text);
    }
    expect(final.cache).toEqual([
      v1Cache,
      expect.objectContaining({
        operation: "embeddings",
        schema_version: v2,
        input_hash: recovered.inputHash,
        response_json: recovered.data,
      }),
    ]);
    expect(final.ledger).toEqual([
      [rejectId, true, "failed", 0],
      [recovered.runId, false, "succeeded", 7_500],
      [v2Hit.runId, true, "succeeded", 0],
      [stillRejectedId, true, "failed", 0],
    ]);
    expect(final.summary).toMatchObject({
      monthUtc: "2083-04",
      spentMicroEur: 7_500,
      runsCount: 4,
      succeededRunsCount: 2,
      failedRunsCount: 2,
      cacheHitsCount: 1,
      cacheHitRate: 0.5,
      byModelAndOperation: [
        {
          operation: "embeddings",
          provider,
          model,
          runsCount: 4,
          cacheHitsCount: 1,
          inputTokens: recovered.usage.inputTokens,
          outputTokens: 0,
          costMicroEur: 7_500,
        },
      ],
    });
  });
});
