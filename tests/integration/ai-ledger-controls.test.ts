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

const operations: readonly LedgerOperationCase[] = [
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

const retries: readonly LedgerOperationCase[] = [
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

function ledgerScenario(
  spec: LedgerOperationCase,
  failFirstProviderCall = false,
) {
  const harness = createOperationHarness({
    ...spec,
    prefix: "ctrl",
    failFirstProviderCall,
  });
  return async (second: number) => {
    const now = utcAt(spec.monthUtc, second);
    const result = await harness.invoke(now);
    const snapshot = await readLedgerSnapshot({
      provider: harness.provider,
      now,
      adapterCalls: harness.adapterCalls(),
    });
    return { result, snapshot };
  };
}

describe("@ea/ai-port cache hits and provider retries (I2-02a)", () => {
  it.each(operations)(
    "bills only the initial $operation and preserves the answer on a cache hit",
    async (spec) => {
      const run = ledgerScenario(spec);
      const { unitCost, operation } = spec;
      const { result: first, snapshot: miss } = await run(0);
      if (!first.ok) throw new Error(first.reason);
      expect(first).toMatchObject({
        cacheHit: false,
        usage: { costMicroEur: unitCost },
      });
      const paid = {
        operation,
        status: "succeeded",
        cacheHit: false,
        costMicroEur: unitCost,
      };
      const stored = {
        adapterCalls: 1,
        cacheRowsCount: 1,
        dbTotalCostMicroEur: unitCost,
      };
      expect(miss).toMatchObject({
        ...stored,
        runHistory: [paid],
        summary: {
          spentMicroEur: unitCost,
          cacheHitsCount: 0,
          cacheHitRate: 0,
        },
      });

      const { result: second, snapshot: hit } = await run(10);
      expect(second).toMatchObject({
        ok: true,
        cacheHit: true,
        usage: { costMicroEur: 0 },
        data: first.data,
      });
      expect(hit).toMatchObject({
        ...stored,
        runHistory: [paid, { ...paid, cacheHit: true, costMicroEur: 0 }],
        summary: {
          spentMicroEur: unitCost,
          cacheHitsCount: 1,
          cacheHitRate: 0.5,
        },
      });
      expect(hit.runHistory[0]).toEqual(miss.runHistory[0]);
    },
  );

  it.each(retries)(
    "caches only the successful $operation after a provider error",
    async (spec) => {
      const run = ledgerScenario(spec, true);
      const { unitCost, operation } = spec;
      const { result: first, snapshot: failed } = await run(0);
      expect(first).toMatchObject({ ok: false, reason: "provider_error" });
      expect(failed).toMatchObject({
        adapterCalls: 1,
        cacheRowsCount: 0,
        dbTotalCostMicroEur: 0,
        runHistory: [
          { operation, status: "failed", costMicroEur: 0, cacheHit: false },
        ],
        summary: { spentMicroEur: 0, failedRunsCount: 1, cacheHitsCount: 0 },
      });

      const { result: retry, snapshot: recovered } = await run(10);
      if (!retry.ok) throw new Error(retry.reason);
      expect(retry).toMatchObject({
        cacheHit: false,
        usage: { costMicroEur: unitCost },
      });
      const stored = {
        adapterCalls: 2,
        cacheRowsCount: 1,
        dbTotalCostMicroEur: unitCost,
      };
      expect(recovered).toMatchObject({
        ...stored,
        runHistory: [
          ...failed.runHistory,
          {
            operation,
            status: "succeeded",
            cacheHit: false,
            costMicroEur: unitCost,
          },
        ],
        summary: {
          spentMicroEur: unitCost,
          failedRunsCount: 1,
          cacheHitsCount: 0,
        },
      });

      const { result: followUp, snapshot: hit } = await run(20);
      expect(followUp).toMatchObject({
        ok: true,
        cacheHit: true,
        data: retry.data,
        usage: { costMicroEur: 0 },
      });
      expect(hit).toMatchObject({
        ...stored,
        runHistory: [
          ...recovered.runHistory,
          { operation, status: "succeeded", cacheHit: true, costMicroEur: 0 },
        ],
        summary: {
          spentMicroEur: unitCost,
          failedRunsCount: 1,
          cacheHitsCount: 1,
        },
      });
      expect(billableRuns(hit, unitCost)).toHaveLength(1);
    },
  );
});
