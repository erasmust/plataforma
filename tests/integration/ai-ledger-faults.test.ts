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
  try {
    await addOwnFaultConstraint(table, name, provider);
  } catch (addError) {
    try {
      await dropOwnFaultConstraint(table, name);
    } catch {
      // Keep tracked for teardown retry; do not mask the add error.
    }
    throw addError;
  }

  let result: T | undefined;
  let bodyError: unknown;
  let bodyFailed = false;
  try {
    result = await fn(name);
  } catch (error) {
    bodyError = error;
    bodyFailed = true;
  }

  let cleanupError: unknown;
  let cleanupFailed = false;
  try {
    await dropOwnFaultConstraint(table, name);
  } catch (error) {
    cleanupError = error;
    cleanupFailed = true;
  }

  if (bodyFailed) {
    if (cleanupFailed) {
      throw new AggregateError(
        [bodyError, cleanupError],
        `Transient constraint ${name} cleanup failed after an earlier error`,
      );
    }
    throw bodyError;
  }
  if (cleanupFailed) {
    throw cleanupError;
  }
  return result as T;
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

function allCacheHitsZeroCost(snap: LedgerSnapshot): boolean {
  return snap.runHistory
    .filter((row) => row.cacheHit)
    .every((row) => row.costMicroEur === 0);
}

function zeroCostFailedRunsCount(snap: LedgerSnapshot): number {
  return snap.runHistory.filter(
    (row) => row.status === "failed" && row.costMicroEur === 0,
  ).length;
}

function isValidOperationData(
  spec: LedgerOperationCase,
  data: unknown,
): boolean {
  if (spec.operation === "structured_generation") {
    return (
      typeof data === "object" &&
      data !== null &&
      "status" in data &&
      data.status === "recomendada" &&
      "evidenceQuote" in data &&
      data.evidenceQuote === spec.topic
    );
  }
  return (
    Array.isArray(data) &&
    data.length === 1 &&
    Array.isArray(data[0]) &&
    data[0].length > 0 &&
    data[0].every(
      (value) => typeof value === "number" && Number.isFinite(value),
    )
  );
}

function assertRecoveredAfterRetry(params: {
  spec: LedgerOperationCase;
  beforeRetry: LedgerSnapshot;
  retry: AiPortResult<unknown>;
  afterRetry: LedgerSnapshot;
  diag: string;
}): void {
  const { spec, beforeRetry, retry, afterRetry, diag } = params;
  const retryCalledAdapter =
    afterRetry.adapterCalls === beforeRetry.adapterCalls + 1;
  const retryReusedWithoutCallingAdapter =
    beforeRetry.adapterCalls >= 1 &&
    afterRetry.adapterCalls === beforeRetry.adapterCalls;
  const retryHit = retry.ok && retry.cacheHit;
  const expectedCostAfterRetry = afterRetry.adapterCalls * spec.unitCost;

  // Each completed adapter call must be accounted for exactly once (no lost or
  // duplicated spend), whether recovery calls the adapter again or reuses a
  // previously completed response without faking a provider error.
  expect
    .soft(
      {
        retryOk: retry.ok,
        validData: retry.ok ? isValidOperationData(spec, retry.data) : false,
        validAdapterCalls:
          afterRetry.adapterCalls >= 1 &&
          (retryCalledAdapter || retryReusedWithoutCallingAdapter),
        cacheRows: afterRetry.cacheRowsCount,
        spentMicroEur: afterRetry.summary.spentMicroEur,
        dbCostMicroEur: afterRetry.dbTotalCostMicroEur,
        billableRuns: billableRuns(afterRetry, spec.unitCost).length,
        cacheHitsZeroCost: allCacheHitsZeroCost(afterRetry),
        cacheHits: afterRetry.summary.cacheHitsCount,
        zeroCostFailedRuns: zeroCostFailedRunsCount(afterRetry),
        retryCacheHitConsistent: retryCalledAdapter ? !retryHit : true,
        retryUsageCostConsistent: retry.ok
          ? retryCalledAdapter
            ? retry.usage.costMicroEur === spec.unitCost
            : retryHit
              ? retry.usage.costMicroEur === 0
              : retry.usage.costMicroEur === 0 ||
                retry.usage.costMicroEur === spec.unitCost
          : false,
      },
      diag,
    )
    .toEqual({
      retryOk: true,
      validData: true,
      validAdapterCalls: true,
      cacheRows: 1,
      spentMicroEur: expectedCostAfterRetry,
      dbCostMicroEur: expectedCostAfterRetry,
      billableRuns: afterRetry.adapterCalls,
      cacheHitsZeroCost: true,
      cacheHits: beforeRetry.summary.cacheHitsCount + (retryHit ? 1 : 0),
      zeroCostFailedRuns: 0,
      retryCacheHitConsistent: true,
      retryUsageCostConsistent: true,
    });
}

function assertLegitimateFollowUp(params: {
  retry: AiPortResult<unknown>;
  followUp: AiPortResult<unknown>;
  afterRetry: LedgerSnapshot;
  afterFollowUp: LedgerSnapshot;
  diag: string;
}): void {
  const { retry, followUp, afterRetry, afterFollowUp, diag } = params;
  expect
    .soft(
      {
        legitimateHit:
          followUp.ok && followUp.cacheHit && followUp.usage.costMicroEur === 0,
        adapterCalls: afterFollowUp.adapterCalls,
        spentMicroEur: afterFollowUp.summary.spentMicroEur,
        dbCostMicroEur: afterFollowUp.dbTotalCostMicroEur,
        cacheHits: afterFollowUp.summary.cacheHitsCount,
      },
      diag,
    )
    .toEqual({
      legitimateHit: true,
      adapterCalls: afterRetry.adapterCalls,
      spentMicroEur: afterRetry.summary.spentMicroEur,
      dbCostMicroEur: afterRetry.summary.spentMicroEur,
      cacheHits: afterRetry.summary.cacheHitsCount + 1,
    });

  if (retry.ok && followUp.ok) {
    expect.soft(followUp.data, diag).toEqual(retry.data);
  }
}

afterEach(async () => {
  await retryPendingConstraintCleanup();
  expect(await listOwnTransientConstraints()).toEqual([]);
});

afterAll(async () => {
  let cleanupError: unknown;
  let hasCleanupError = false;
  try {
    await retryPendingConstraintCleanup();
    const leftovers = await listOwnTransientConstraints();
    if (leftovers.length > 0) {
      throw new Error(
        `Transient fault constraints left behind in ea_test: ${leftovers.join(", ")}`,
      );
    }
  } catch (error) {
    cleanupError = error;
    hasCleanupError = true;
  }

  const closeErrors: unknown[] = [];
  for (const close of [closeDb, closeSql]) {
    try {
      await close();
    } catch (error) {
      closeErrors.push(error);
    }
  }

  if (hasCleanupError) {
    if (closeErrors.length > 0) {
      throw new AggregateError(
        [cleanupError, ...closeErrors],
        "Transient constraint teardown and database connection cleanup failed",
      );
    }
    throw cleanupError;
  }
  if (closeErrors.length === 1) {
    throw closeErrors[0];
  }
  if (closeErrors.length > 1) {
    throw new AggregateError(
      closeErrors,
      "Failed to close test database connections",
    );
  }
});

describe("@ea/ai-port PostgreSQL cache and ledger write faults (2082)", () => {
  it.each(CACHE_FAULT_CASES)(
    "accounts for $operation spend when ai_port.ai_cache write fails transiently ($monthUtc)",
    async (spec) => {
      const {
        constraintName,
        attempt1,
        beforeRetry,
        retry,
        afterRetry,
        followUp,
        afterFollowUp,
        diag,
      } = await runFaultScenario("ai_cache", spec);

      if (attempt1.outcome === "rejected") {
        expect.soft(attempt1, diag).toEqual({
          outcome: "rejected",
          code: PG_CHECK_VIOLATION_SQLSTATE,
          constraint: constraintName,
        });
        expect
          .soft(
            beforeRetry.adapterCalls === 0 || beforeRetry.adapterCalls === 1,
            diag,
          )
          .toBe(true);
      } else {
        expect
          .soft(
            {
              ok: attempt1.result.ok,
              cacheHit: attempt1.result.ok ? attempt1.result.cacheHit : null,
              costMicroEur: attempt1.result.ok
                ? attempt1.result.usage.costMicroEur
                : null,
              validData: attempt1.result.ok
                ? isValidOperationData(spec, attempt1.result.data)
                : false,
              adapterCalls: beforeRetry.adapterCalls,
              failedRuns: beforeRetry.summary.failedRunsCount,
            },
            diag,
          )
          .toEqual({
            ok: true,
            cacheHit: false,
            costMicroEur: spec.unitCost,
            validData: true,
            adapterCalls: 1,
            failedRuns: 0,
          });
      }

      const expectedCostBeforeRetry = beforeRetry.adapterCalls * spec.unitCost;
      expect
        .soft(
          {
            cacheRows: beforeRetry.cacheRowsCount,
            spentMicroEur: beforeRetry.summary.spentMicroEur,
            dbCostMicroEur: beforeRetry.dbTotalCostMicroEur,
            billableRuns: billableRuns(beforeRetry, spec.unitCost).length,
            cacheHits: beforeRetry.summary.cacheHitsCount,
            zeroCostFailedRuns: zeroCostFailedRunsCount(beforeRetry),
          },
          diag,
        )
        .toEqual({
          cacheRows: 0,
          spentMicroEur: expectedCostBeforeRetry,
          dbCostMicroEur: expectedCostBeforeRetry,
          billableRuns: beforeRetry.adapterCalls,
          cacheHits: 0,
          zeroCostFailedRuns: 0,
        });

      assertRecoveredAfterRetry({ spec, beforeRetry, retry, afterRetry, diag });
      if (attempt1.outcome === "resolved" && attempt1.result.ok && retry.ok) {
        expect.soft(retry.data, diag).toEqual(attempt1.result.data);
      }

      assertLegitimateFollowUp({
        retry,
        followUp,
        afterRetry,
        afterFollowUp,
        diag,
      });
    },
  );

  it.each(RUN_FAULT_CASES)(
    "prevents unbilled cache reuse and accounts for $operation spend when ai_port.ai_run write fails transiently ($monthUtc)",
    async (spec) => {
      const {
        constraintName,
        attempt1,
        beforeRetry,
        retry,
        afterRetry,
        followUp,
        afterFollowUp,
        diag,
      } = await runFaultScenario("ai_run", spec);

      expect.soft(attempt1, diag).toEqual({
        outcome: "rejected",
        code: PG_CHECK_VIOLATION_SQLSTATE,
        constraint: constraintName,
      });

      expect
        .soft(
          {
            validInitialAdapterCalls:
              beforeRetry.adapterCalls === 0 || beforeRetry.adapterCalls === 1,
            orphanCacheRows: beforeRetry.cacheRowsCount,
            runs: beforeRetry.runHistory.length,
            spentMicroEur: beforeRetry.summary.spentMicroEur,
            dbCostMicroEur: beforeRetry.dbTotalCostMicroEur,
            cacheHits: beforeRetry.summary.cacheHitsCount,
          },
          diag,
        )
        .toEqual({
          validInitialAdapterCalls: true,
          orphanCacheRows: 0,
          runs: 0,
          spentMicroEur: 0,
          dbCostMicroEur: 0,
          cacheHits: 0,
        });

      assertRecoveredAfterRetry({ spec, beforeRetry, retry, afterRetry, diag });
      assertLegitimateFollowUp({
        retry,
        followUp,
        afterRetry,
        afterFollowUp,
        diag,
      });
    },
  );
});
