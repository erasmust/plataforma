import { randomUUID } from "node:crypto";
import type { AiPortResult } from "@ea/ai-port";
import { closeDb } from "@ea/db";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
  billableRuns,
  createOperationHarness,
  type LedgerOperationCase,
  type LedgerSnapshot,
  readLedgerSnapshot,
  utcAt,
} from "./ai-ledger-helpers.ts";
import { closeSql, sql } from "./helpers.ts";

type FaultTable = "ai_cache" | "ai_run";

const PG_CHECK_VIOLATION_SQLSTATE = "23514";
const DDL_LOCK_TIMEOUT_MS = 3_000;
const DDL_STATEMENT_TIMEOUT_MS = 5_000;
const PROCESS_FAULT_PREFIX = `ai_ledger_fault_${randomUUID().replaceAll("-", "").slice(0, 8)}_`;
const OWN_CONSTRAINT_NAME_RE =
  /^ai_ledger_fault_[0-9a-f]{8}_ai_(?:cache|run)_[0-9a-f]{12}$/;

const pendingConstraints = new Map<string, FaultTable>();

const CACHE_FAULT_CASES: readonly LedgerOperationCase[] = [
  {
    operation: "structured_generation",
    monthUtc: "2082-05",
    unitCost: 25_000,
    topic: "pruebas de persistencia real en caché",
  },
  {
    operation: "embeddings",
    monthUtc: "2082-06",
    unitCost: 4_000,
    topic: "ingeniería de datos y caché persistente",
  },
];

const RUN_FAULT_CASES: readonly LedgerOperationCase[] = [
  {
    operation: "structured_generation",
    monthUtc: "2082-07",
    unitCost: 30_000,
    topic: "verificación contable de ejecuciones",
  },
  {
    operation: "embeddings",
    monthUtc: "2082-08",
    unitCost: 6_000,
    topic: "redes y protocolos con registro de consumo",
  },
];

function assertOwnConstraintName(name: string): void {
  if (
    !name.startsWith(PROCESS_FAULT_PREFIX) ||
    !OWN_CONSTRAINT_NAME_RE.test(name)
  ) {
    throw new Error(`Refusing to touch non-owned constraint name: ${name}`);
  }
}

async function runBoundedDdl(statement: string): Promise<void> {
  const client = await sql().connect();
  let inTx = false;
  let discardClient = false;
  try {
    await client.query("BEGIN");
    inTx = true;
    const { rows } = await client.query<{ db: string }>(
      "SELECT current_database() AS db",
    );
    if (rows[0]?.db !== "ea_test") {
      throw new Error(
        `Refusing to run transient fault DDL outside ea_test (got ${rows[0]?.db ?? "unknown"})`,
      );
    }
    await client.query(`SET LOCAL lock_timeout = '${DDL_LOCK_TIMEOUT_MS}ms'`);
    await client.query(
      `SET LOCAL statement_timeout = '${DDL_STATEMENT_TIMEOUT_MS}ms'`,
    );
    await client.query(statement);
    await client.query("COMMIT");
    inTx = false;
  } catch (error) {
    if (inTx) {
      try {
        await client.query("ROLLBACK");
      } catch {
        discardClient = true;
      }
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}

async function listOwnTransientConstraints(): Promise<string[]> {
  const { rows } = await sql().query<{ conname: string }>(
    `SELECT c.conname
     FROM pg_constraint c
     JOIN pg_class t ON t.oid = c.conrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'ai_port'
       AND t.relname IN ('ai_cache', 'ai_run')
       AND starts_with(c.conname::text, $1)
     ORDER BY c.conname`,
    [PROCESS_FAULT_PREFIX],
  );
  return rows.map((row) => row.conname);
}

async function addOwnFaultConstraint(
  table: FaultTable,
  name: string,
  provider: string,
): Promise<void> {
  assertOwnConstraintName(name);
  const statement =
    table === "ai_cache"
      ? `ALTER TABLE ai_port.ai_cache ADD CONSTRAINT "${name}" CHECK (provider <> '${provider}') NOT VALID`
      : `ALTER TABLE ai_port.ai_run ADD CONSTRAINT "${name}" CHECK (provider <> '${provider}') NOT VALID`;
  await runBoundedDdl(statement);
}

async function dropOwnFaultConstraint(
  table: FaultTable,
  name: string,
): Promise<void> {
  assertOwnConstraintName(name);
  const statement =
    table === "ai_cache"
      ? `ALTER TABLE ai_port.ai_cache DROP CONSTRAINT IF EXISTS "${name}"`
      : `ALTER TABLE ai_port.ai_run DROP CONSTRAINT IF EXISTS "${name}"`;
  await runBoundedDdl(statement);
  pendingConstraints.delete(name);
}

async function retryPendingConstraintCleanup(): Promise<void> {
  const errors: unknown[] = [];
  for (const [name, table] of [...pendingConstraints.entries()]) {
    try {
      await dropOwnFaultConstraint(table, name);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 1) {
    throw errors[0];
  }
  if (errors.length > 1) {
    throw new AggregateError(
      errors,
      "Failed to drop one or more transient fault constraints",
    );
  }
}

async function withTransientWriteFault<T>(
  table: FaultTable,
  provider: string,
  fn: (constraintName: string) => Promise<T>,
): Promise<T> {
  if (!/^[a-z0-9_-]+$/i.test(provider)) {
    throw new Error(`Invalid test provider identifier: ${provider}`);
  }
  const name = `${PROCESS_FAULT_PREFIX}${table}_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  assertOwnConstraintName(name);
  pendingConstraints.set(name, table);
  let result: { ok: true; value: T } | { ok: false; error: unknown };
  try {
    await addOwnFaultConstraint(table, name, provider);
    result = { ok: true, value: await fn(name) };
  } catch (error) {
    result = { ok: false, error };
  }

  // Keep the exact name tracked for teardown without hiding the original error.
  try {
    await dropOwnFaultConstraint(table, name);
  } catch (cleanupError) {
    if (!result.ok) {
      throw new AggregateError(
        [result.error, cleanupError],
        "Write fault and cleanup failed",
      );
    }
    throw cleanupError;
  }
  if (!result.ok) throw result.error;
  return result.value;
}

function findPgConstraintError(
  error: unknown,
): { code: string; constraint: string } | null {
  const seen = new Set<unknown>();
  let cur: unknown = error;
  for (
    let i = 0;
    i < 8 && cur && typeof cur === "object" && !seen.has(cur);
    i += 1
  ) {
    seen.add(cur);
    const rec = cur as {
      code?: unknown;
      constraint?: unknown;
      cause?: unknown;
    };
    if (typeof rec.code === "string" && typeof rec.constraint === "string") {
      return { code: rec.code, constraint: rec.constraint };
    }
    cur = rec.cause;
  }
  return null;
}

async function captureExpectedConstraintAttempt(
  constraintName: string,
  run: () => Promise<AiPortResult<unknown>>,
) {
  try {
    return { outcome: "resolved" as const, result: await run() };
  } catch (error) {
    const pgError = findPgConstraintError(error);
    if (
      pgError?.code === PG_CHECK_VIOLATION_SQLSTATE &&
      pgError.constraint === constraintName
    ) {
      return { outcome: "rejected" as const, ...pgError };
    }
    throw error;
  }
}

async function runFaultScenario(table: FaultTable, spec: LedgerOperationCase) {
  const harness = createOperationHarness({
    ...spec,
    prefix: table === "ai_cache" ? "fault-cache" : "fault-run",
  });
  const t1 = utcAt(spec.monthUtc, 0);
  const t2 = utcAt(spec.monthUtc, 10);
  const t3 = utcAt(spec.monthUtc, 20);

  const { constraintName, attempt1 } = await withTransientWriteFault(
    table,
    harness.provider,
    async (name) => ({
      constraintName: name,
      attempt1: await captureExpectedConstraintAttempt(name, () =>
        harness.invoke(t1),
      ),
    }),
  );
  expect(await listOwnTransientConstraints()).toEqual([]);

  const snap = (now: Date) =>
    readLedgerSnapshot({
      provider: harness.provider,
      now,
      adapterCalls: harness.adapterCalls(),
    });
  const beforeRetry = await snap(t1);
  const retry = await harness.invoke(t2);
  const afterRetry = await snap(t2);
  const followUp = await harness.invoke(t3);
  const afterFollowUp = await snap(t3);
  const attemptDiag =
    attempt1.outcome === "rejected"
      ? `rejected(${attempt1.code}:${attempt1.constraint})`
      : attempt1.result.ok
        ? `ok(hit=${attempt1.result.cacheHit},cost=${attempt1.result.usage.costMicroEur})`
        : `err(${attempt1.result.reason})`;
  const fmt = (tag: string, s: LedgerSnapshot) =>
    `${tag}[calls=${s.adapterCalls},spent=${s.summary.spentMicroEur},runs=${s.runHistory.length},hits=${s.summary.cacheHitsCount},cache=${s.cacheRowsCount}]`;
  const diag = `attempt1[${attemptDiag}] | ${fmt("before", beforeRetry)} | ${fmt("retry", afterRetry)} | ${fmt("followUp", afterFollowUp)}`;

  return {
    constraintName,
    attempt1,
    beforeRetry,
    retry,
    afterRetry,
    followUp,
    afterFollowUp,
    diag,
  };
}

function expectResponse(
  spec: LedgerOperationCase,
  data: unknown,
  diag: string,
) {
  const expected =
    spec.operation === "structured_generation"
      ? { status: "recomendada", evidenceQuote: spec.topic }
      : [[0.6, 0.8, 0.1]];
  expect.soft(data, diag).toEqual(expected);
}

function expectAccounted(
  snap: LedgerSnapshot,
  unitCost: number,
  cacheHits: number,
  diag: string,
) {
  const spent = snap.adapterCalls * unitCost;
  expect.soft(snap, diag).toMatchObject({
    dbTotalCostMicroEur: spent,
    summary: { spentMicroEur: spent, cacheHitsCount: cacheHits },
  });
  expect
    .soft(billableRuns(snap, unitCost), diag)
    .toHaveLength(snap.adapterCalls);
  const hits = snap.runHistory.filter((r) => r.cacheHit);
  expect.soft(hits, diag).toHaveLength(cacheHits);
  for (const hit of hits) {
    expect
      .soft(hit, diag)
      .toMatchObject({ status: "succeeded", costMicroEur: 0 });
  }
  expect
    .soft(snap.runHistory, diag)
    .not.toContainEqual(
      expect.objectContaining({ status: "failed", costMicroEur: 0 }),
    );
}

type Scenario = Awaited<ReturnType<typeof runFaultScenario>>;

function expectRecovery(spec: LedgerOperationCase, scenario: Scenario) {
  const { beforeRetry, retry, afterRetry, followUp, afterFollowUp, diag } =
    scenario;
  const { unitCost } = spec;
  expect.soft(retry.ok, diag).toBe(true);
  const hits = retry.ok && retry.cacheHit ? 1 : 0;
  const extraCalls = afterRetry.adapterCalls - beforeRetry.adapterCalls;
  expect.soft([0, 1], diag).toContain(extraCalls);
  expect.soft(afterRetry.adapterCalls, diag).toBeGreaterThanOrEqual(1);
  expect.soft(afterRetry.cacheRowsCount, diag).toBe(1);
  expectAccounted(afterRetry, unitCost, hits, diag);

  // The retry may recover an existing response or make a fresh billable call.
  if (retry.ok) {
    expectResponse(spec, retry.data, diag);
    if (extraCalls === 1) {
      expect.soft(retry, diag).toMatchObject({
        cacheHit: false,
        usage: { costMicroEur: unitCost },
      });
    } else if (retry.cacheHit) {
      expect.soft(retry.usage.costMicroEur, diag).toBe(0);
    } else {
      expect.soft([0, unitCost], diag).toContain(retry.usage.costMicroEur);
    }
  }

  expect.soft(followUp, diag).toMatchObject({
    ok: true,
    cacheHit: true,
    usage: { costMicroEur: 0 },
  });
  expect.soft(afterFollowUp, diag).toMatchObject({
    adapterCalls: afterRetry.adapterCalls,
    cacheRowsCount: 1,
    summary: {
      spentMicroEur: afterRetry.summary.spentMicroEur,
      cacheHitsCount: afterRetry.summary.cacheHitsCount + 1,
    },
  });
  expectAccounted(afterFollowUp, unitCost, hits + 1, diag);
  if (retry.ok && followUp.ok) {
    expect.soft(followUp.data, diag).toEqual(retry.data);
  }
}

async function verifyCleanup() {
  await retryPendingConstraintCleanup();
  expect(await listOwnTransientConstraints()).toEqual([]);
}

afterEach(verifyCleanup);
afterAll(async () => {
  const errors: unknown[] = [];
  for (const finish of [verifyCleanup, closeDb, closeSql]) {
    try {
      await finish();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length)
    throw new AggregateError(errors, "Write fault teardown failed");
});

describe("@ea/ai-port PostgreSQL cache and ledger write faults (2082)", () => {
  it.each(CACHE_FAULT_CASES)(
    "accounts for $operation spend when ai_cache rejects a write ($monthUtc)",
    async (spec) => {
      const scenario = await runFaultScenario("ai_cache", spec);
      const { attempt1, beforeRetry, constraintName, diag } = scenario;
      expect.soft(attempt1.outcome, diag).toBe("resolved");
      expect.soft([0, 1], diag).toContain(beforeRetry.adapterCalls);
      if (attempt1.outcome === "rejected") {
        expect.soft(attempt1, diag).toEqual({
          outcome: "rejected",
          code: PG_CHECK_VIOLATION_SQLSTATE,
          constraint: constraintName,
        });
      } else {
        expect.soft(attempt1.result, diag).toMatchObject({
          ok: true,
          cacheHit: false,
          usage: { costMicroEur: spec.unitCost },
        });
        expect.soft(beforeRetry, diag).toMatchObject({
          adapterCalls: 1,
          runHistory: [
            {
              operation: spec.operation,
              status: "succeeded",
              cacheHit: false,
              costMicroEur: spec.unitCost,
            },
          ],
          summary: { failedRunsCount: 0 },
        });
        if (attempt1.result.ok)
          expectResponse(spec, attempt1.result.data, diag);
      }
      expect.soft(beforeRetry.cacheRowsCount, diag).toBe(0);
      expectAccounted(beforeRetry, spec.unitCost, 0, diag);
      expectRecovery(spec, scenario);
    },
  );

  it.each(RUN_FAULT_CASES)(
    "prevents an unbilled $operation cache hit when ai_run rejects a write ($monthUtc)",
    async (spec) => {
      const scenario = await runFaultScenario("ai_run", spec);
      const { attempt1, beforeRetry, constraintName, diag } = scenario;
      expect.soft(attempt1, diag).toEqual({
        outcome: "rejected",
        code: PG_CHECK_VIOLATION_SQLSTATE,
        constraint: constraintName,
      });
      // A failed reservation could prevent the first call altogether. In either
      // case there must be no reusable response without a matching charge.
      expect.soft([0, 1], diag).toContain(beforeRetry.adapterCalls);
      expect.soft(beforeRetry, diag).toMatchObject({
        adapterCalls: 1,
        cacheRowsCount: 0,
        runHistory: [],
        dbTotalCostMicroEur: 0,
        summary: { spentMicroEur: 0, cacheHitsCount: 0 },
      });
      expectRecovery(spec, scenario);
    },
  );
});
