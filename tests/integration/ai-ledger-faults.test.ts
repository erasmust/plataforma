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

const FAULT_PREFIX = "ai_ledger_fault_";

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

async function assertDisposableTestDatabase(): Promise<void> {
  const { rows } = await sql().query<{ db: string }>(
    "SELECT current_database() AS db",
  );
  if (rows[0]?.db !== "ea_test") {
    throw new Error(
      `Refusing to install transient constraint outside ea_test (got ${rows[0]?.db ?? "unknown"})`,
    );
  }
}

async function listTransientConstraints(): Promise<string[]> {
  const { rows } = await sql().query<{ conname: string }>(
    `SELECT c.conname
     FROM pg_constraint c
     JOIN pg_class t ON t.oid = c.conrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'ai_port' AND t.relname IN ('ai_cache', 'ai_run') AND c.conname LIKE $1
     ORDER BY c.conname`,
    [`${FAULT_PREFIX}%`],
  );
  return rows.map((row) => row.conname);
}

async function applyFaultConstraint(
  table: "ai_cache" | "ai_run",
  mode: "add" | "drop",
  name: string,
  provider?: string,
): Promise<void> {
  const addSql =
    table === "ai_cache"
      ? `ALTER TABLE ai_port.ai_cache ADD CONSTRAINT "${name}" CHECK (provider <> '${provider}') NOT VALID`
      : `ALTER TABLE ai_port.ai_run ADD CONSTRAINT "${name}" CHECK (provider <> '${provider}') NOT VALID`;
  const dropSql =
    table === "ai_cache"
      ? `ALTER TABLE ai_port.ai_cache DROP CONSTRAINT IF EXISTS "${name}"`
      : `ALTER TABLE ai_port.ai_run DROP CONSTRAINT IF EXISTS "${name}"`;
  await sql().query(mode === "add" ? addSql : dropSql);
}

async function withTransientWriteFault<T>(
  table: "ai_cache" | "ai_run",
  provider: string,
  fn: (constraintName: string) => Promise<T>,
): Promise<T> {
  await assertDisposableTestDatabase();
  if (!/^[a-z0-9_-]+$/i.test(provider)) {
    throw new Error(`Invalid test provider identifier: ${provider}`);
  }
  const name = `${FAULT_PREFIX}${table}_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  await applyFaultConstraint(table, "add", name, provider);
  try {
    return await fn(name);
  } finally {
    await applyFaultConstraint(table, "drop", name);
  }
}

function findPgError(error: unknown): { code?: string; constraint?: string } {
  let cur: unknown = error;
  for (let i = 0; i < 5 && cur && typeof cur === "object"; i += 1) {
    const rec = cur as {
      code?: unknown;
      constraint?: unknown;
      cause?: unknown;
    };
    if (typeof rec.code === "string") {
      return {
        code: rec.code,
        constraint:
          typeof rec.constraint === "string" ? rec.constraint : undefined,
      };
    }
    cur = rec.cause;
  }
  return {};
}

async function captureExpectedConstraintAttempt(
  constraintName: string,
  run: () => Promise<AiPortResult<unknown>>,
) {
  try {
    return { outcome: "resolved" as const, result: await run() };
  } catch (error) {
    const pgError = findPgError(error);
    if (pgError.code === "23514" && pgError.constraint === constraintName) {
      return { outcome: "rejected" as const, ...pgError };
    }
    throw error;
  }
}

async function runFaultScenario(
  table: "ai_cache" | "ai_run",
  spec: LedgerOperationCase,
) {
  const harness = createOperationHarness({
    ...spec,
    prefix: table === "ai_cache" ? "fault-cache" : "fault-run",
  });
  const t1 = utcAt(spec.monthUtc, 0);
  const t2 = utcAt(spec.monthUtc, 10);
  const t3 = utcAt(spec.monthUtc, 20);

  const attempt1 = await withTransientWriteFault(
    table,
    harness.provider,
    (name) => captureExpectedConstraintAttempt(name, () => harness.invoke(t1)),
  );
  expect(await listTransientConstraints()).toEqual([]);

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
  const fmt = (tag: string, s: LedgerSnapshot) =>
    `${tag}[calls=${s.adapterCalls},spent=${s.summary.spentMicroEur},runs=${s.runHistory.length},hits=${s.summary.cacheHitsCount},cache=${s.cacheRowsCount}]`;
  const diag = `${fmt("before", beforeRetry)} | ${fmt("retry", afterRetry)} | ${fmt("followUp", afterFollowUp)}`;

  return {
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

function assertLegitimateFollowUp(
  followUp: AiPortResult<unknown>,
  afterRetry: LedgerSnapshot,
  afterFollowUp: LedgerSnapshot,
  diag: string,
): void {
  expect
    .soft(
      {
        legitimateHit:
          followUp.ok && followUp.cacheHit && followUp.usage.costMicroEur === 0,
        adapterCalls: afterFollowUp.adapterCalls,
        spentMicroEur: afterFollowUp.summary.spentMicroEur,
        cacheHits: afterFollowUp.summary.cacheHitsCount,
      },
      diag,
    )
    .toEqual({
      legitimateHit: true,
      adapterCalls: afterRetry.adapterCalls,
      spentMicroEur: afterRetry.summary.spentMicroEur,
      cacheHits: afterRetry.summary.cacheHitsCount + 1,
    });
}

afterEach(async () => {
  expect(await listTransientConstraints()).toEqual([]);
});

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("@ea/ai-port PostgreSQL cache and ledger write faults (2082)", () => {
  it.each(CACHE_FAULT_CASES)(
    "accounts for $operation spend when ai_port.ai_cache write fails transiently ($monthUtc)",
    async (spec) => {
      const { beforeRetry, retry, afterRetry, followUp, afterFollowUp, diag } =
        await runFaultScenario("ai_cache", spec);

      expect
        .soft(
          {
            adapterCalls: beforeRetry.adapterCalls,
            cacheRows: beforeRetry.cacheRowsCount,
            spentMicroEur: beforeRetry.summary.spentMicroEur,
            dbCostMicroEur: beforeRetry.dbTotalCostMicroEur,
            billableRuns: billableRuns(beforeRetry, spec.unitCost).length,
            cacheHits: beforeRetry.summary.cacheHitsCount,
          },
          diag,
        )
        .toEqual({
          adapterCalls: 1,
          cacheRows: 0,
          spentMicroEur: spec.unitCost,
          dbCostMicroEur: spec.unitCost,
          billableRuns: 1,
          cacheHits: 0,
        });

      expect
        .soft(
          {
            retryOk: retry.ok,
            cacheRows: afterRetry.cacheRowsCount,
            spentMicroEur: afterRetry.summary.spentMicroEur,
            dbCostMicroEur: afterRetry.dbTotalCostMicroEur,
            billableRuns: billableRuns(afterRetry, spec.unitCost).length,
            cacheHitsZeroCost: allCacheHitsZeroCost(afterRetry),
          },
          diag,
        )
        .toEqual({
          retryOk: true,
          cacheRows: 1,
          spentMicroEur: afterRetry.adapterCalls * spec.unitCost,
          dbCostMicroEur: afterRetry.adapterCalls * spec.unitCost,
          billableRuns: afterRetry.adapterCalls,
          cacheHitsZeroCost: true,
        });

      assertLegitimateFollowUp(followUp, afterRetry, afterFollowUp, diag);
    },
  );

  it.each(RUN_FAULT_CASES)(
    "prevents unbilled cache reuse and accounts for $operation spend when ai_port.ai_run write fails transiently ($monthUtc)",
    async (spec) => {
      const {
        attempt1,
        beforeRetry,
        retry,
        afterRetry,
        followUp,
        afterFollowUp,
        diag,
      } = await runFaultScenario("ai_run", spec);

      expect
        .soft(
          {
            attempt1Failed:
              attempt1.outcome === "rejected" || !attempt1.result.ok,
            adapterCalls: beforeRetry.adapterCalls,
            runs: beforeRetry.runHistory.length,
            spentMicroEur: beforeRetry.summary.spentMicroEur,
          },
          diag,
        )
        .toEqual({
          attempt1Failed: true,
          adapterCalls: 1,
          runs: 0,
          spentMicroEur: 0,
        });

      const billableAfterRetry = billableRuns(afterRetry, spec.unitCost).length;
      const retryHit = retry.ok && retry.cacheHit;
      expect
        .soft(afterRetry.summary.spentMicroEur, diag)
        .toBeGreaterThanOrEqual(spec.unitCost);
      expect
        .soft(afterRetry.summary.spentMicroEur, diag)
        .toBeLessThanOrEqual(afterRetry.adapterCalls * spec.unitCost);
      expect.soft(billableAfterRetry, diag).toBeGreaterThanOrEqual(1);
      expect
        .soft(billableAfterRetry, diag)
        .toBeLessThanOrEqual(afterRetry.adapterCalls);

      expect
        .soft(
          {
            retryOk: retry.ok,
            cacheRows: afterRetry.cacheRowsCount,
            dbCostMatchesSummary:
              afterRetry.dbTotalCostMicroEur ===
              afterRetry.summary.spentMicroEur,
            cacheHitsZeroCost: allCacheHitsZeroCost(afterRetry),
            cacheHitsCount: afterRetry.summary.cacheHitsCount,
            adapterCalls: afterRetry.adapterCalls,
            retryUsageCost: retry.ok ? retry.usage.costMicroEur : -1,
          },
          diag,
        )
        .toEqual({
          retryOk: true,
          cacheRows: 1,
          dbCostMatchesSummary: true,
          cacheHitsZeroCost: true,
          cacheHitsCount: retryHit ? 1 : 0,
          adapterCalls: retryHit ? 1 : 2,
          retryUsageCost: retryHit ? 0 : spec.unitCost,
        });

      assertLegitimateFollowUp(followUp, afterRetry, afterFollowUp, diag);
    },
  );
});
