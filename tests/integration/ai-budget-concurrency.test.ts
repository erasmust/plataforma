import { randomUUID } from "node:crypto";
import {
  type AiOperation,
  type AiPortResult,
  createAiPort,
  FakeAiAdapter,
  getAiCostSummary,
  getUtcMonthRange,
} from "@ea/ai-port";
import { closeDb, type Db } from "@ea/db";
import { afterAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { closeSql, sql } from "./helpers.ts";

const CAP = 1_000_000;
const WARNING_THRESHOLD = 800_000;
const BARRIER_MAX_WAIT_MS = 1_000;

const verdictSchema = z.object({
  status: z.enum(["recomendada", "condicional", "sin_evaluar"]),
  evidenceQuote: z.string().min(1),
});

type AutocommitSession = {
  db: Db;
  close: () => Promise<void>;
  pid: number;
};

function createLaunchGate(total: number) {
  let ready = 0;
  const gate = Promise.withResolvers<void>();
  return async () => {
    ready += 1;
    if (ready >= total) {
      gate.resolve();
      return;
    }
    await gate.promise;
  };
}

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

async function assertIdleAppSessions(pids: readonly number[]) {
  expect(new Set(pids).size).toBe(pids.length);
  const { rows } = await sql().query<{
    pid: number;
    usename: string;
    datname: string;
    state: string;
  }>(
    `SELECT pid, usename, datname, state
     FROM pg_stat_activity
     WHERE pid = ANY($1::int[])`,
    [pids],
  );
  expect(rows).toHaveLength(pids.length);
  for (const row of rows) {
    expect(row.usename).toBe("ea_app");
    expect(row.datname).toBe("ea_test");
    expect(row.state).toBe("idle");
  }
}

async function openAutocommitSessions(
  count: number,
): Promise<AutocommitSession[]> {
  const sessions: AutocommitSession[] = [];
  try {
    for (let i = 0; i < count; i += 1) {
      vi.resetModules();
      const dbModule = await import("@ea/db");
      const db = dbModule.getDb();
      const session: AutocommitSession = {
        db,
        close: () => dbModule.closeDb(),
        pid: -1,
      };
      sessions.push(session);
      const probe = await db.execute(
        "SELECT pg_backend_pid() AS pid, current_user AS role_name, current_database() AS db_name",
      );
      const info = probe.rows[0];
      expect(String(info?.role_name)).toBe("ea_app");
      expect(String(info?.db_name)).toBe("ea_test");
      session.pid = Number(info?.pid);
      expect(Number.isInteger(session.pid) && session.pid > 0).toBe(true);
    }
    await assertIdleAppSessions(sessions.map((s) => s.pid));
    return sessions;
  } catch (error) {
    await Promise.allSettled(sessions.map((s) => s.close()));
    throw error;
  }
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

async function runBatch(
  mode: "serial" | "concurrent",
  monthUtc: string,
  operations: readonly AiOperation[],
  costMicroEur: number,
) {
  const tag = randomUUID();
  const fixedNow = new Date(`${monthUtc}-15T10:00:00.000Z`);
  const provider = `budget-${mode}-${tag}`;
  const config = {
    aiEnabled: true,
    monthlyBudgetMicroEur: CAP,
    budgetWarningRatio: 0.8,
  };
  const sessions = await openAutocommitSessions(operations.length);
  const barrier =
    mode === "concurrent"
      ? createBoundedBarrier(operations.length, BARRIER_MAX_WAIT_MS)
      : undefined;
  const waitToLaunch =
    mode === "concurrent" ? createLaunchGate(operations.length) : undefined;

  const slots = operations.map((operation, index) => {
    const session = sessions[index];
    if (!session) throw new Error(`Missing session for slot ${index}`);
    const slot = `slot-${index}`;
    const adapter = new FakeAiAdapter({
      provider,
      structuredCostMicroEur: costMicroEur,
      embeddingsCostMicroEur: costMicroEur,
      onGenerateStructured: async () => {
        if (barrier) await barrier.wait(index);
        return { status: "recomendada", evidenceQuote: slot };
      },
      onEmbedTexts: async (request) => {
        if (barrier) await barrier.wait(index);
        return request.texts.map(() => [0.6, 0.8, 0, 0, 0, 0, 0, 0]);
      },
    });
    const port = createAiPort({
      adapter,
      db: session.db,
      now: () => fixedNow,
      config,
    });
    const run = async (): Promise<AiPortResult<unknown>> =>
      operation === "structured_generation"
        ? port.generateStructured({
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
        : port.embedTexts({
            model: "fake-embed-v1",
            schemaVersion: `concurrent-emb (${tag}) ${slot}`,
            texts: [`Temario vectorial (${tag}) ${slot}.`],
          });
    return { index, session, adapter, run };
  });

  let inFlight: Promise<AiPortResult<unknown>>[] = [];
  try {
    let results: AiPortResult<unknown>[];
    if (mode === "serial") {
      results = [];
      for (const slot of slots) {
        results.push(await slot.run());
      }
    } else {
      inFlight = slots.map((slot) =>
        (async () => {
          await waitToLaunch?.();
          return slot.run();
        })().finally(() => barrier?.markSettled(slot.index)),
      );
      results = await Promise.all(inFlight);
    }

    const postPids = await Promise.all(
      sessions.map(async (session) => {
        const probe = await session.db.execute(
          "SELECT pg_backend_pid() AS pid",
        );
        return Number(probe.rows[0]?.pid);
      }),
    );
    await assertIdleAppSessions(postPids);

    return {
      succeeded: results.filter((r) => r.ok),
      budgetExceeded: results.filter(
        (r) => !r.ok && r.reason === "budget_exceeded",
      ),
      totalAdapterCalls: slots.reduce((sum, s) => sum + s.adapter.callCount, 0),
      aggregate: await queryMonthRuns(fixedNow),
      summary: await getAiCostSummary({ now: fixedNow, config }),
    };
  } finally {
    barrier?.release();
    await Promise.allSettled(inFlight);
    await Promise.allSettled(sessions.map((s) => s.close()));
  }
}

type BatchOutcome = Awaited<ReturnType<typeof runBatch>>;

function expectBatchAccounting(
  outcome: BatchOutcome,
  monthUtc: string,
  operationCount: number,
  costMicroEur: number,
) {
  const { succeeded, budgetExceeded, totalAdapterCalls, aggregate, summary } =
    outcome;
  expect(succeeded.length + budgetExceeded.length).toBe(operationCount);
  expect(succeeded.every((r) => !r.cacheHit)).toBe(true);
  expect(totalAdapterCalls).toBe(succeeded.length);
  expect(aggregate).toEqual({
    totalRuns: operationCount,
    succeededRuns: succeeded.length,
    budgetExceededRuns: budgetExceeded.length,
    cacheHits: 0,
    distinctInputHashes: operationCount,
    spentMicroEur: succeeded.length * costMicroEur,
  });
  expect(summary).toMatchObject({
    monthUtc,
    spentMicroEur: aggregate.spentMicroEur,
    runsCount: operationCount,
    succeededRunsCount: succeeded.length,
    budgetExceededRunsCount: budgetExceeded.length,
    warningReached: aggregate.spentMicroEur >= WARNING_THRESHOLD,
    budgetExceeded: aggregate.spentMicroEur >= CAP,
  });
  expect(
    summary.byModelAndOperation.reduce((s, r) => s + r.costMicroEur, 0),
  ).toBe(aggregate.spentMicroEur);
}

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("@ea/ai-port shared monthly budget under concurrent autocommit PostgreSQL sessions (I2-02a, #26)", () => {
  it("matches serial 3 x 500,000 admission (2 admitted, 1 blocked, exact 1,000,000 cap) under concurrent sessions (2081-09 vs 2081-10)", async () => {
    const operations = [
      "structured_generation",
      "embeddings",
      "structured_generation",
    ] as const;

    const serial = await runBatch("serial", "2081-09", operations, 500_000);
    expectBatchAccounting(serial, "2081-09", operations.length, 500_000);
    expect(serial.succeeded).toHaveLength(2);
    expect(serial.budgetExceeded).toHaveLength(1);
    expect(serial.totalAdapterCalls).toBe(2);
    expect(serial.aggregate.spentMicroEur).toBe(CAP);
    expect(serial.summary.spentMicroEur).toBe(CAP);
    expect(serial.succeeded.some((r) => r.budgetWarning)).toBe(true);
    expect(Math.max(...serial.succeeded.map((r) => r.spentMicroEur))).toBe(CAP);
    expect(serial.budgetExceeded[0]?.spentMicroEur).toBe(CAP);

    const concurrent = await runBatch(
      "concurrent",
      "2081-10",
      operations,
      500_000,
    );
    expectBatchAccounting(concurrent, "2081-10", operations.length, 500_000);
    expect(concurrent.aggregate.spentMicroEur).toBe(
      serial.aggregate.spentMicroEur,
    );
    expect(concurrent.summary.spentMicroEur).toBe(CAP);
    expect(concurrent.succeeded).toHaveLength(serial.succeeded.length);
    expect(concurrent.budgetExceeded).toHaveLength(
      serial.budgetExceeded.length,
    );
    expect(concurrent.totalAdapterCalls).toBe(serial.totalAdapterCalls);
    expect(concurrent.succeeded.some((r) => r.budgetWarning)).toBe(true);
    expect(Math.max(...concurrent.succeeded.map((r) => r.spentMicroEur))).toBe(
      CAP,
    );
    expect(concurrent.budgetExceeded[0]?.spentMicroEur).toBe(CAP);
  });

  // Strict-cap target pending pricing/reservation decision: under post-call
  // accounting, 3 x 600,000 also crosses 1,000,000 serially (1,200,000) because
  // final cost is unknown until the adapter returns; concurrently all 3 enter
  // today (1,800,000).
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
    "strict-cap target (pending decision): enforces <= 1,000,000 across 3 concurrent 600,000 calls (%s, %s)",
    async (_label, monthUtc, operations) => {
      const outcome = await runBatch(
        "concurrent",
        monthUtc,
        operations,
        600_000,
      );
      expectBatchAccounting(outcome, monthUtc, operations.length, 600_000);

      expect(outcome.aggregate.spentMicroEur).toBeLessThanOrEqual(CAP);
      expect(outcome.summary.spentMicroEur).toBeLessThanOrEqual(CAP);
      expect(outcome.succeeded.length).toBeGreaterThanOrEqual(1);
      expect(outcome.budgetExceeded.length).toBeGreaterThanOrEqual(1);
      expect(outcome.succeeded.some((r) => r.budgetWarning)).toBe(
        outcome.aggregate.spentMicroEur >= WARNING_THRESHOLD,
      );
      expect(Math.max(...outcome.succeeded.map((r) => r.spentMicroEur))).toBe(
        outcome.aggregate.spentMicroEur,
      );
    },
  );

  it("allows both 450,000 calls within the cap and reports the 80% warning at 900,000 in serial and concurrent runs (2081-11 vs 2081-08)", async () => {
    const operations = ["structured_generation", "embeddings"] as const;
    const assertWarningRun = (outcome: BatchOutcome, monthUtc: string) => {
      expectBatchAccounting(outcome, monthUtc, operations.length, 450_000);
      expect(outcome.succeeded).toHaveLength(2);
      expect(outcome.budgetExceeded).toHaveLength(0);
      expect(outcome.totalAdapterCalls).toBe(2);
      expect(outcome.summary).toMatchObject({
        monthUtc,
        spentMicroEur: 900_000,
        warningReached: true,
        budgetExceeded: false,
      });
      expect(outcome.succeeded.some((r) => r.budgetWarning)).toBe(true);
      expect(Math.max(...outcome.succeeded.map((r) => r.spentMicroEur))).toBe(
        900_000,
      );
    };

    assertWarningRun(
      await runBatch("serial", "2081-11", operations, 450_000),
      "2081-11",
    );
    assertWarningRun(
      await runBatch("concurrent", "2081-08", operations, 450_000),
      "2081-08",
    );
  });
});
