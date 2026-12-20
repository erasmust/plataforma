import { randomUUID } from "node:crypto";
import {
  type AiOperation,
  type AiPortResult,
  createAiPort,
  FakeAiAdapter,
  getAiCostSummary,
  getUtcMonthRange,
} from "@ea/ai-port";
import { closeDb, getDb } from "@ea/db";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { closeSql, sql } from "./helpers.ts";

const CAP = 1_000_000;
const WARNING_THRESHOLD = 800_000;
const BARRIER_MAX_WAIT_MS = 1_000;

const verdictSchema = z.object({
  status: z.enum(["recomendada", "condicional", "sin_evaluar"]),
  evidenceQuote: z.string().min(1),
});

function createBoundedBarrier(total: number, maxWaitMs: number) {
  const arrived = new Set<number>();
  const settled = new Set<number>();
  const gate = Promise.withResolvers<void>();
  let released = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const open = () => {
    if (released) return;
    released = true;
    clearTimeout(timer);
    gate.resolve();
  };
  const check = () => {
    if (arrived.size + settled.size >= total) open();
  };
  return {
    async wait(index: number) {
      arrived.add(index);
      if (released) return;
      timer ??= setTimeout(open, maxWaitMs);
      timer.unref?.();
      check();
      if (!released) await gate.promise;
    },
    markSettled(index: number) {
      if (!arrived.has(index)) settled.add(index);
      check();
    },
    release: open,
  };
}

async function queryMonthRuns(now: Date) {
  const { start, end } = getUtcMonthRange(now);
  const { rows } = await sql().query<{
    totalRuns: number;
    succeededRuns: number;
    budgetExceededRuns: number;
    cacheHits: number;
    distinctInputHashes: number;
    spent: string;
  }>(
    `SELECT COUNT(*)::int AS "totalRuns",
       COUNT(*) FILTER (WHERE status = 'succeeded')::int AS "succeededRuns",
       COUNT(*) FILTER (WHERE status = 'budget_exceeded')::int AS "budgetExceededRuns",
       COUNT(*) FILTER (WHERE cache_hit = true AND status = 'succeeded')::int AS "cacheHits",
       COUNT(DISTINCT input_hash)::int AS "distinctInputHashes",
       COALESCE(SUM(cost_micro_eur), 0)::bigint::text AS spent
     FROM ai_port.ai_run WHERE created_at >= $1 AND created_at < $2`,
    [start, end],
  );
  const row = rows[0];
  return {
    totalRuns: row?.totalRuns,
    succeededRuns: row?.succeededRuns,
    budgetExceededRuns: row?.budgetExceededRuns,
    cacheHits: row?.cacheHits,
    distinctInputHashes: row?.distinctInputHashes,
    spentMicroEur: Number(row?.spent),
  };
}

async function runConcurrentBatch(
  monthUtc: string,
  operations: readonly AiOperation[],
  costMicroEur: number,
) {
  const tag = randomUUID();
  const fixedNow = new Date(`${monthUtc}-15T10:00:00.000Z`);
  const provider = `concurrent-budget-${tag}`;
  const config = {
    aiEnabled: true,
    monthlyBudgetMicroEur: CAP,
    budgetWarningRatio: 0.8,
  };
  const barrier = createBoundedBarrier(operations.length, BARRIER_MAX_WAIT_MS);
  const inFlight = operations.map((operation, index) => {
    const slot = `slot-${index}`;
    return getDb()
      .transaction(async (tx) => {
        const session = await tx.execute(
          "select pg_backend_pid() as pid, current_user as role_name, current_database() as db_name",
        );
        const info = session.rows[0];
        const adapter = new FakeAiAdapter({
          provider,
          structuredCostMicroEur: costMicroEur,
          embeddingsCostMicroEur: costMicroEur,
          onGenerateStructured: async () => {
            await barrier.wait(index);
            return { status: "recomendada", evidenceQuote: slot };
          },
          onEmbedTexts: async (request) => {
            await barrier.wait(index);
            return request.texts.map(() => [0.6, 0.8, 0, 0, 0, 0, 0, 0]);
          },
        });
        const port = createAiPort({
          adapter,
          db: tx,
          now: () => fixedNow,
          config,
        });
        const result: AiPortResult<unknown> =
          operation === "structured_generation"
            ? await port.generateStructured({
                model: "fake-llm-v1",
                schemaVersion: `concurrent-gen (${tag}) ${slot}`,
                systemInstruction: "Compara guías citando literalmente.",
                taskInstruction: "Devuelve estado y cita literal.",
                documents: [
                  {
                    kind: "guide",
                    label: `Guía ${slot}`,
                    content: `Temario independiente (${tag}) ${slot}.`,
                  },
                ],
                outputSchema: verdictSchema,
              })
            : await port.embedTexts({
                model: "fake-embed-v1",
                schemaVersion: `concurrent-emb (${tag}) ${slot}`,
                texts: [`Temario vectorial (${tag}) ${slot}.`],
              });
        return {
          pid: Number(info?.pid),
          role: String(info?.role_name),
          database: String(info?.db_name),
          adapterCalls: adapter.callCount,
          result,
        };
      })
      .finally(() => barrier.markSettled(index));
  });

  try {
    const outcomes = await Promise.all(inFlight);
    expect(new Set(outcomes.map((o) => o.pid)).size).toBe(operations.length);
    for (const outcome of outcomes) {
      expect(outcome.role).toBe("ea_app");
      expect(outcome.database).toBe("ea_test");
    }
    const results = outcomes.map((o) => o.result);
    return {
      succeeded: results.filter((r) => r.ok),
      budgetExceeded: results.filter(
        (r) => !r.ok && r.reason === "budget_exceeded",
      ),
      totalAdapterCalls: outcomes.reduce((sum, o) => sum + o.adapterCalls, 0),
      aggregate: await queryMonthRuns(fixedNow),
      summary: await getAiCostSummary({ now: fixedNow, config }),
    };
  } finally {
    barrier.release();
    await Promise.allSettled(inFlight);
  }
}

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("@ea/ai-port shared monthly budget under concurrent PostgreSQL sessions (I2-02a, #26)", () => {
  it.each([
    [
      "2 structured + 1 embeddings",
      "2081-05",
      ["structured_generation", "embeddings", "structured_generation"],
    ],
    [
      "1 structured + 2 embeddings",
      "2081-06",
      ["embeddings", "structured_generation", "embeddings"],
    ],
    [
      "2 structured then 1 embeddings",
      "2081-07",
      ["structured_generation", "structured_generation", "embeddings"],
    ],
  ] as const)(
    "enforces the 1,000,000 micro-EUR cap across 3 concurrent 600,000 calls (%s, %s)",
    async (_label, monthUtc, operations) => {
      const {
        succeeded,
        budgetExceeded,
        totalAdapterCalls,
        aggregate,
        summary,
      } = await runConcurrentBatch(monthUtc, operations, 600_000);

      expect(succeeded.length + budgetExceeded.length).toBe(operations.length);
      expect(succeeded.every((r) => !r.cacheHit)).toBe(true);
      expect(totalAdapterCalls).toBe(succeeded.length);
      expect(aggregate).toEqual({
        totalRuns: operations.length,
        succeededRuns: succeeded.length,
        budgetExceededRuns: budgetExceeded.length,
        cacheHits: 0,
        distinctInputHashes: operations.length,
        spentMicroEur: succeeded.length * 600_000,
      });
      expect(summary).toMatchObject({
        monthUtc,
        spentMicroEur: aggregate.spentMicroEur,
        runsCount: operations.length,
        succeededRunsCount: succeeded.length,
        budgetExceededRunsCount: budgetExceeded.length,
        warningReached: aggregate.spentMicroEur >= WARNING_THRESHOLD,
        budgetExceeded: aggregate.spentMicroEur >= CAP,
      });
      expect(
        summary.byModelAndOperation.reduce((s, r) => s + r.costMicroEur, 0),
      ).toBe(aggregate.spentMicroEur);

      expect(aggregate.spentMicroEur).toBeLessThanOrEqual(CAP);
      expect(summary.spentMicroEur).toBeLessThanOrEqual(CAP);
      expect(succeeded.length).toBeGreaterThanOrEqual(1);
      expect(budgetExceeded.length).toBeGreaterThanOrEqual(1);
      expect(succeeded.some((r) => r.budgetWarning)).toBe(
        aggregate.spentMicroEur >= WARNING_THRESHOLD,
      );
      expect(Math.max(...succeeded.map((r) => r.spentMicroEur))).toBe(
        aggregate.spentMicroEur,
      );
    },
  );

  it("allows both concurrent 450,000 calls within the cap and reports the 80% warning at 900,000 (2081-08)", async () => {
    const { succeeded, budgetExceeded, totalAdapterCalls, aggregate, summary } =
      await runConcurrentBatch(
        "2081-08",
        ["structured_generation", "embeddings"],
        450_000,
      );

    expect(succeeded).toHaveLength(2);
    expect(budgetExceeded).toHaveLength(0);
    expect(totalAdapterCalls).toBe(2);
    expect(aggregate).toEqual({
      totalRuns: 2,
      succeededRuns: 2,
      budgetExceededRuns: 0,
      cacheHits: 0,
      distinctInputHashes: 2,
      spentMicroEur: 900_000,
    });
    expect(summary).toMatchObject({
      monthUtc: "2081-08",
      spentMicroEur: 900_000,
      warningReached: true,
      budgetExceeded: false,
    });
    expect(succeeded.some((r) => r.budgetWarning)).toBe(true);
    expect(Math.max(...succeeded.map((r) => r.spentMicroEur))).toBe(900_000);
  });
});
