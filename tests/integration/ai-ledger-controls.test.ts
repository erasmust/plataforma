import { closeDb } from "@ea/db";
import { afterAll, describe, expect, it } from "vitest";
import {
  billableRuns,
  createOperationHarness,
  type LedgerOperationCase,
  readLedgerSnapshot,
  utcAt,
} from "./ai-ledger-helpers.ts";
import { closeSql } from "./helpers.ts";

const LEGITIMATE_HIT_CASES: readonly LedgerOperationCase[] = [
  {
    operation: "structured_generation",
    monthUtc: "2082-01",
    unitCost: 25_000,
    topic: "diseño modular y pruebas de integración",
  },
  {
    operation: "embeddings",
    monthUtc: "2082-02",
    unitCost: 4_000,
    topic: "sistemas distribuidos y tolerancia a fallos",
  },
];

const PROVIDER_RETRY_CASES: readonly LedgerOperationCase[] = [
  {
    operation: "structured_generation",
    monthUtc: "2082-03",
    unitCost: 20_000,
    topic: "arquitectura de computadores y concurrencia",
  },
  {
    operation: "embeddings",
    monthUtc: "2082-04",
    unitCost: 5_000,
    topic: "verificación formal y contratos de interfaz",
  },
];

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("@ea/ai-port ledger and cache persistence controls (2082)", () => {
  it.each(LEGITIMATE_HIT_CASES)(
    "records one billable run and a zero-cost legitimate cache hit for $operation ($monthUtc)",
    async (spec) => {
      const harness = createOperationHarness({ ...spec, prefix: "ctrl-hit" });
      const firstAt = utcAt(spec.monthUtc, 0);
      const secondAt = utcAt(spec.monthUtc, 10);

      const first = await harness.invoke(firstAt);
      const afterMiss = await readLedgerSnapshot({
        provider: harness.provider,
        now: firstAt,
        adapterCalls: harness.adapterCalls(),
      });

      const second = await harness.invoke(secondAt);
      const afterHit = await readLedgerSnapshot({
        provider: harness.provider,
        now: secondAt,
        adapterCalls: harness.adapterCalls(),
      });

      expect(first.ok).toBe(true);
      expect(second.ok).toBe(true);
      if (!first.ok || !second.ok) {
        throw new Error("expected both calls to succeed");
      }

      expect(second.data).toEqual(first.data);
      expect({
        afterMiss: {
          cacheHit: first.cacheHit,
          costMicroEur: first.usage.costMicroEur,
          adapterCalls: afterMiss.adapterCalls,
          cacheRows: afterMiss.cacheRowsCount,
          spentMicroEur: afterMiss.summary.spentMicroEur,
          dbCostMicroEur: afterMiss.dbTotalCostMicroEur,
          runs: afterMiss.runHistory.length,
          billable: billableRuns(afterMiss, spec.unitCost).length,
          cacheHits: afterMiss.summary.cacheHitsCount,
          cacheHitRate: afterMiss.summary.cacheHitRate,
        },
        afterHit: {
          cacheHit: second.cacheHit,
          costMicroEur: second.usage.costMicroEur,
          adapterCalls: afterHit.adapterCalls,
          cacheRows: afterHit.cacheRowsCount,
          spentMicroEur: afterHit.summary.spentMicroEur,
          dbCostMicroEur: afterHit.dbTotalCostMicroEur,
          runs: afterHit.runHistory.length,
          billable: billableRuns(afterHit, spec.unitCost).length,
          cacheHits: afterHit.summary.cacheHitsCount,
          cacheHitRate: afterHit.summary.cacheHitRate,
          statuses: afterHit.runHistory.map((r) => [
            r.operation,
            r.cacheHit,
            r.status,
            r.costMicroEur,
          ]),
        },
      }).toEqual({
        afterMiss: {
          cacheHit: false,
          costMicroEur: spec.unitCost,
          adapterCalls: 1,
          cacheRows: 1,
          spentMicroEur: spec.unitCost,
          dbCostMicroEur: spec.unitCost,
          runs: 1,
          billable: 1,
          cacheHits: 0,
          cacheHitRate: 0,
        },
        afterHit: {
          cacheHit: true,
          costMicroEur: 0,
          adapterCalls: 1,
          cacheRows: 1,
          spentMicroEur: spec.unitCost,
          dbCostMicroEur: spec.unitCost,
          runs: 2,
          billable: 1,
          cacheHits: 1,
          cacheHitRate: 0.5,
          statuses: [
            [spec.operation, false, "succeeded", spec.unitCost],
            [spec.operation, true, "succeeded", 0],
          ],
        },
      });
    },
  );

  it.each(PROVIDER_RETRY_CASES)(
    "recovers cleanly on retry after provider_error for $operation ($monthUtc)",
    async (spec) => {
      const harness = createOperationHarness({
        ...spec,
        prefix: "ctrl-retry",
        failFirstProviderCall: true,
      });
      const firstAt = utcAt(spec.monthUtc, 0);
      const retryAt = utcAt(spec.monthUtc, 10);
      const followUpAt = utcAt(spec.monthUtc, 20);

      const first = await harness.invoke(firstAt);
      const beforeRetry = await readLedgerSnapshot({
        provider: harness.provider,
        now: firstAt,
        adapterCalls: harness.adapterCalls(),
      });

      const retry = await harness.invoke(retryAt);
      const afterRetry = await readLedgerSnapshot({
        provider: harness.provider,
        now: retryAt,
        adapterCalls: harness.adapterCalls(),
      });

      const followUp = await harness.invoke(followUpAt);
      const afterFollowUp = await readLedgerSnapshot({
        provider: harness.provider,
        now: followUpAt,
        adapterCalls: harness.adapterCalls(),
      });

      expect(first).toMatchObject({ ok: false, reason: "provider_error" });
      expect(retry.ok && followUp.ok).toBe(true);
      if (!retry.ok || !followUp.ok) {
        throw new Error("expected retry and follow-up to succeed");
      }

      expect(followUp.data).toEqual(retry.data);
      expect({
        beforeRetry: {
          adapterCalls: beforeRetry.adapterCalls,
          cacheRows: beforeRetry.cacheRowsCount,
          spentMicroEur: beforeRetry.summary.spentMicroEur,
          failedRuns: beforeRetry.summary.failedRunsCount,
          cacheHits: beforeRetry.summary.cacheHitsCount,
        },
        afterRetry: {
          cacheHit: retry.cacheHit,
          adapterCalls: afterRetry.adapterCalls,
          cacheRows: afterRetry.cacheRowsCount,
          spentMicroEur: afterRetry.summary.spentMicroEur,
          dbCostMicroEur: afterRetry.dbTotalCostMicroEur,
          runs: afterRetry.runHistory.length,
          billable: billableRuns(afterRetry, spec.unitCost).length,
          cacheHits: afterRetry.summary.cacheHitsCount,
        },
        afterFollowUp: {
          cacheHit: followUp.cacheHit,
          costMicroEur: followUp.usage.costMicroEur,
          adapterCalls: afterFollowUp.adapterCalls,
          spentMicroEur: afterFollowUp.summary.spentMicroEur,
          runs: afterFollowUp.runHistory.length,
          cacheHits: afterFollowUp.summary.cacheHitsCount,
        },
      }).toEqual({
        beforeRetry: {
          adapterCalls: 1,
          cacheRows: 0,
          spentMicroEur: 0,
          failedRuns: 1,
          cacheHits: 0,
        },
        afterRetry: {
          cacheHit: false,
          adapterCalls: 2,
          cacheRows: 1,
          spentMicroEur: spec.unitCost,
          dbCostMicroEur: spec.unitCost,
          runs: 2,
          billable: 1,
          cacheHits: 0,
        },
        afterFollowUp: {
          cacheHit: true,
          costMicroEur: 0,
          adapterCalls: 2,
          spentMicroEur: spec.unitCost,
          runs: 3,
          cacheHits: 1,
        },
      });
    },
  );
});
