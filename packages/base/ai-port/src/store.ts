import { randomUUID } from "node:crypto";
import type { Db } from "@ea/db";
import { and, asc, eq, gte, lt, ne, sql } from "drizzle-orm";
import {
  aiBudgetReconciliation,
  aiBudgetReservation,
  aiBudgetSettlement,
  aiCache,
  aiRun,
} from "./schema.ts";
import type { AiBudgetBlockReason, AiOperation, AiRunStatus } from "./types.ts";

const BUDGET_LOCK_PREFIX = "ea.ai_port.budget:";

export type AiCacheLookupKey = {
  operation: AiOperation;
  provider: string;
  model: string;
  schemaVersion: string;
  inputHash: string;
};

export type AiRunInsertRecord = {
  operation: AiOperation;
  provider: string;
  model: string;
  inputHash: string;
  cacheHit: boolean;
  status: AiRunStatus;
  inputTokens: number;
  outputTokens: number;
  costMicroEur: number;
  durationMs: number;
  createdAt: Date;
};

export type AiBudgetReservationRecord = {
  id: string;
  monthUtc: string;
  operation: AiOperation;
  provider: string;
  model: string;
  inputHash: string;
  reservedMicroEur: number;
  createdAt: Date;
};

export type AiReconciliationOutcome = {
  status: "succeeded" | "failed";
  inputTokens: number;
  outputTokens: number;
  costMicroEur: number;
  durationMs: number;
  recordedAt: Date;
};

export type AiPrepareOperationParams = {
  cacheKey: AiCacheLookupKey;
  monthUtc: string;
  monthStart: Date;
  monthEnd: Date;
  maxCostMicroEur: number | null;
  monthlyBudgetMicroEur: number;
  createdAt: Date;
  durationMs: number;
};

export type AiPrepareOperationResult =
  | {
      kind: "cache_hit";
      responseJson: unknown;
      spentMicroEur: number;
    }
  | {
      kind: "blocked";
      runId: string;
      spentMicroEur: number;
      budgetBlockReason: AiBudgetBlockReason;
    }
  | {
      kind: "reserved";
      reservation: AiBudgetReservationRecord;
    };

export type AiSettleReservationParams = {
  reservation: AiBudgetReservationRecord;
  monthStart: Date;
  monthEnd: Date;
  status: "succeeded" | "failed";
  inputTokens: number;
  outputTokens: number;
  costMicroEur: number;
  durationMs: number;
  settledAt: Date;
  cacheWrite?: {
    key: AiCacheLookupKey;
    responseJson: unknown;
  };
};

export type AiSettleReservationResult = {
  runId: string;
  spentMicroEur: number;
};

/**
 * Transactional storage contract for `@ea/ai-port` (AR-18).
 * Every store implementation must enforce pre-call operation registration,
 * max-cost reservation against the shared UTC monthly balance, atomic
 * settlement, and pending-reconciliation recovery.
 */
export interface AiPortStore {
  insertRun(record: AiRunInsertRecord): Promise<string>;
  prepareOperation(
    params: AiPrepareOperationParams,
  ): Promise<AiPrepareOperationResult>;
  recordCacheHitOutcome(params: {
    record: AiRunInsertRecord;
    monthStart: Date;
    monthEnd: Date;
  }): Promise<{ runId: string; spentMicroEur: number }>;
  settleReservation(
    params: AiSettleReservationParams,
  ): Promise<AiSettleReservationResult>;
  recordPendingReconciliation(
    reservationId: string,
    outcome: AiReconciliationOutcome,
  ): Promise<void>;
}

type DrizzleTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

function parseSafeNonNegativeInt(
  raw: string | number | null | undefined,
  label: string,
): number {
  const value = Number(raw ?? 0);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`ai-port: ${label} exceeds safe integer range`);
  }
  return value;
}

export function evaluateBudgetAdmission(params: {
  maxCostMicroEur: number | null;
  monthlyBudgetMicroEur: number;
  actualSpentMicroEur: number;
  pendingReservedMicroEur: number;
}): {
  admitted: boolean;
  encumberedMicroEur: number;
  blockReason?: AiBudgetBlockReason;
} {
  const encumberedBigInt =
    BigInt(params.actualSpentMicroEur) + BigInt(params.pendingReservedMicroEur);
  const encumberedMicroEur = Number(encumberedBigInt);
  if (!Number.isSafeInteger(encumberedMicroEur) || encumberedMicroEur < 0) {
    throw new RangeError(
      "ai-port: encumbered monthly budget exceeds safe integer range",
    );
  }

  if (params.maxCostMicroEur === null) {
    return {
      admitted: false,
      encumberedMicroEur,
      blockReason: "unknown_max_cost",
    };
  }
  if (params.monthlyBudgetMicroEur === 0) {
    return {
      admitted: false,
      encumberedMicroEur,
      blockReason: "budget_disabled",
    };
  }
  const budgetBigInt = BigInt(params.monthlyBudgetMicroEur);
  if (
    encumberedBigInt >= budgetBigInt ||
    encumberedBigInt + BigInt(params.maxCostMicroEur) > budgetBigInt
  ) {
    return {
      admitted: false,
      encumberedMicroEur,
      blockReason: "insufficient_budget",
    };
  }
  return { admitted: true, encumberedMicroEur };
}

async function lockMonthBudgetInTx(
  tx: DrizzleTx,
  monthUtc: string,
): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${BUDGET_LOCK_PREFIX}${monthUtc}`}, 0))`,
  );
}

async function queryMonthlySpentInTx(
  tx: DrizzleTx,
  monthStart: Date,
  monthEnd: Date,
): Promise<number> {
  const [row] = await tx
    .select({
      spent: sql<string>`COALESCE(SUM(${aiRun.costMicroEur}), 0)::bigint::text`,
    })
    .from(aiRun)
    .where(
      and(gte(aiRun.createdAt, monthStart), lt(aiRun.createdAt, monthEnd)),
    );
  return parseSafeNonNegativeInt(row?.spent, "monthly spend");
}

async function queryPendingReservedInTx(
  tx: DrizzleTx,
  monthUtc: string,
): Promise<number> {
  const [row] = await tx
    .select({
      reserved: sql<string>`COALESCE(SUM(GREATEST(${aiBudgetReservation.reservedMicroEur}, COALESCE(${aiBudgetReconciliation.costMicroEur}, 0))), 0)::bigint::text`,
    })
    .from(aiBudgetReservation)
    .leftJoin(
      aiBudgetReconciliation,
      eq(aiBudgetReconciliation.reservationId, aiBudgetReservation.id),
    )
    .where(
      and(
        eq(aiBudgetReservation.monthUtc, monthUtc),
        sql`NOT EXISTS (
          SELECT 1
          FROM ${aiBudgetSettlement}
          WHERE ${aiBudgetSettlement.reservationId} = ${aiBudgetReservation.id}
        )`,
      ),
    );
  return parseSafeNonNegativeInt(row?.reserved, "pending budget reservations");
}

async function reconcileMonthInTx(
  tx: DrizzleTx,
  monthUtc: string,
  settledAt: Date,
): Promise<void> {
  const pending = await tx
    .select({
      reservationId: aiBudgetReservation.id,
      operation: aiBudgetReservation.operation,
      provider: aiBudgetReservation.provider,
      model: aiBudgetReservation.model,
      inputHash: aiBudgetReservation.inputHash,
      reservationCreatedAt: aiBudgetReservation.createdAt,
      status: aiBudgetReconciliation.status,
      inputTokens: aiBudgetReconciliation.inputTokens,
      outputTokens: aiBudgetReconciliation.outputTokens,
      costMicroEur: aiBudgetReconciliation.costMicroEur,
      durationMs: aiBudgetReconciliation.durationMs,
    })
    .from(aiBudgetReconciliation)
    .innerJoin(
      aiBudgetReservation,
      eq(aiBudgetReservation.id, aiBudgetReconciliation.reservationId),
    )
    .where(
      and(
        eq(aiBudgetReservation.monthUtc, monthUtc),
        sql`NOT EXISTS (
          SELECT 1
          FROM ${aiBudgetSettlement}
          WHERE ${aiBudgetSettlement.reservationId} = ${aiBudgetReservation.id}
        )`,
      ),
    )
    .orderBy(asc(aiBudgetReservation.createdAt), asc(aiBudgetReservation.id));

  for (const row of pending) {
    await tx.execute(sql`SAVEPOINT ai_port_reconcile_row`);
    try {
      const [insertedRun] = await tx
        .insert(aiRun)
        .values({
          operation: row.operation,
          provider: row.provider,
          model: row.model,
          inputHash: row.inputHash,
          cacheHit: false,
          status: row.status,
          inputTokens: row.inputTokens,
          outputTokens: row.outputTokens,
          costMicroEur: row.costMicroEur,
          durationMs: row.durationMs,
          createdAt: row.reservationCreatedAt,
        })
        .returning({ id: aiRun.id });
      if (!insertedRun) {
        throw new Error("ai-port: failed to reconcile pending ai_run record");
      }
      await tx.insert(aiBudgetSettlement).values({
        reservationId: row.reservationId,
        runId: insertedRun.id,
        settledCostMicroEur: row.costMicroEur,
        createdAt: settledAt,
      });
      await tx.execute(sql`RELEASE SAVEPOINT ai_port_reconcile_row`);
    } catch {
      // Leave this reservation unsettled (still encumbering monthly budget)
      // if its ledger row cannot be written yet; connection drops still abort.
      await tx.execute(sql`ROLLBACK TO SAVEPOINT ai_port_reconcile_row`);
      await tx.execute(sql`RELEASE SAVEPOINT ai_port_reconcile_row`);
    }
  }
}

async function findCacheInTx(
  tx: DrizzleTx,
  key: AiCacheLookupKey,
): Promise<{ responseJson: unknown } | null> {
  const [row] = await tx
    .select({ responseJson: aiCache.responseJson })
    .from(aiCache)
    .where(
      and(
        eq(aiCache.operation, key.operation),
        eq(aiCache.provider, key.provider),
        eq(aiCache.model, key.model),
        eq(aiCache.schemaVersion, key.schemaVersion),
        eq(aiCache.inputHash, key.inputHash),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function insertRunInTx(
  tx: DrizzleTx,
  record: AiRunInsertRecord,
): Promise<string> {
  const [inserted] = await tx
    .insert(aiRun)
    .values({
      operation: record.operation,
      provider: record.provider,
      model: record.model,
      inputHash: record.inputHash,
      cacheHit: record.cacheHit,
      status: record.status,
      inputTokens: record.inputTokens,
      outputTokens: record.outputTokens,
      costMicroEur: record.costMicroEur,
      durationMs: record.durationMs,
      createdAt: record.createdAt,
    })
    .returning({ id: aiRun.id });
  if (!inserted) {
    throw new Error("ai-port: failed to persist ai_run record");
  }
  return inserted.id;
}

/** Default PostgreSQL-backed store using the least-privilege runtime DB client. */
export function createDrizzleAiPortStore(db: Db): AiPortStore {
  async function reconcileOtherMonths(
    currentMonthUtc: string,
    settledAt: Date,
  ): Promise<void> {
    const otherMonths = await db
      .selectDistinct({ monthUtc: aiBudgetReservation.monthUtc })
      .from(aiBudgetReconciliation)
      .innerJoin(
        aiBudgetReservation,
        eq(aiBudgetReservation.id, aiBudgetReconciliation.reservationId),
      )
      .where(
        and(
          ne(aiBudgetReservation.monthUtc, currentMonthUtc),
          sql`NOT EXISTS (
            SELECT 1
            FROM ${aiBudgetSettlement}
            WHERE ${aiBudgetSettlement.reservationId} = ${aiBudgetReservation.id}
          )`,
        ),
      )
      .orderBy(asc(aiBudgetReservation.monthUtc));

    for (const { monthUtc } of otherMonths) {
      try {
        await db.transaction(async (tx) => {
          await lockMonthBudgetInTx(tx, monthUtc);
          await reconcileMonthInTx(tx, monthUtc, settledAt);
        });
      } catch {
        // Leave unrelated month reconciliations pending for a later retry.
      }
    }
  }

  return {
    async insertRun(record) {
      const [inserted] = await db
        .insert(aiRun)
        .values({
          operation: record.operation,
          provider: record.provider,
          model: record.model,
          inputHash: record.inputHash,
          cacheHit: record.cacheHit,
          status: record.status,
          inputTokens: record.inputTokens,
          outputTokens: record.outputTokens,
          costMicroEur: record.costMicroEur,
          durationMs: record.durationMs,
          createdAt: record.createdAt,
        })
        .returning({ id: aiRun.id });
      if (!inserted) {
        throw new Error("ai-port: failed to persist ai_run record");
      }
      return inserted.id;
    },

    async prepareOperation(params) {
      await reconcileOtherMonths(params.monthUtc, params.createdAt);

      return db.transaction(async (tx) => {
        await lockMonthBudgetInTx(tx, params.monthUtc);
        await reconcileMonthInTx(tx, params.monthUtc, params.createdAt);

        const cached = await findCacheInTx(tx, params.cacheKey);
        if (cached !== null) {
          const spentMicroEur = await queryMonthlySpentInTx(
            tx,
            params.monthStart,
            params.monthEnd,
          );
          return {
            kind: "cache_hit",
            responseJson: cached.responseJson,
            spentMicroEur,
          };
        }

        const [actualSpentMicroEur, pendingReservedMicroEur] =
          await Promise.all([
            queryMonthlySpentInTx(tx, params.monthStart, params.monthEnd),
            queryPendingReservedInTx(tx, params.monthUtc),
          ]);

        const admission = evaluateBudgetAdmission({
          maxCostMicroEur: params.maxCostMicroEur,
          monthlyBudgetMicroEur: params.monthlyBudgetMicroEur,
          actualSpentMicroEur,
          pendingReservedMicroEur,
        });

        if (!admission.admitted || params.maxCostMicroEur === null) {
          const runId = await insertRunInTx(tx, {
            operation: params.cacheKey.operation,
            provider: params.cacheKey.provider,
            model: params.cacheKey.model,
            inputHash: params.cacheKey.inputHash,
            cacheHit: false,
            status: "budget_exceeded",
            inputTokens: 0,
            outputTokens: 0,
            costMicroEur: 0,
            durationMs: params.durationMs,
            createdAt: params.createdAt,
          });
          return {
            kind: "blocked",
            runId,
            spentMicroEur: admission.encumberedMicroEur,
            budgetBlockReason: admission.blockReason ?? "insufficient_budget",
          };
        }

        const [insertedReservation] = await tx
          .insert(aiBudgetReservation)
          .values({
            monthUtc: params.monthUtc,
            operation: params.cacheKey.operation,
            provider: params.cacheKey.provider,
            model: params.cacheKey.model,
            inputHash: params.cacheKey.inputHash,
            reservedMicroEur: params.maxCostMicroEur,
            createdAt: params.createdAt,
          })
          .returning({
            id: aiBudgetReservation.id,
            monthUtc: aiBudgetReservation.monthUtc,
            operation: aiBudgetReservation.operation,
            provider: aiBudgetReservation.provider,
            model: aiBudgetReservation.model,
            inputHash: aiBudgetReservation.inputHash,
            reservedMicroEur: aiBudgetReservation.reservedMicroEur,
            createdAt: aiBudgetReservation.createdAt,
          });
        if (!insertedReservation) {
          throw new Error(
            "ai-port: failed to persist ai_budget_reservation record",
          );
        }

        return {
          kind: "reserved",
          reservation: insertedReservation,
        };
      });
    },

    async recordCacheHitOutcome({ record, monthStart, monthEnd }) {
      return db.transaction(async (tx) => {
        const runId = await insertRunInTx(tx, record);
        const spentMicroEur = await queryMonthlySpentInTx(
          tx,
          monthStart,
          monthEnd,
        );
        return { runId, spentMicroEur };
      });
    },

    async settleReservation(params) {
      return db.transaction(async (tx) => {
        await lockMonthBudgetInTx(tx, params.reservation.monthUtc);

        const runId = await insertRunInTx(tx, {
          operation: params.reservation.operation,
          provider: params.reservation.provider,
          model: params.reservation.model,
          inputHash: params.reservation.inputHash,
          cacheHit: false,
          status: params.status,
          inputTokens: params.inputTokens,
          outputTokens: params.outputTokens,
          costMicroEur: params.costMicroEur,
          durationMs: params.durationMs,
          createdAt: params.reservation.createdAt,
        });

        await tx.insert(aiBudgetSettlement).values({
          reservationId: params.reservation.id,
          runId,
          settledCostMicroEur: params.costMicroEur,
          createdAt: params.settledAt,
        });

        if (params.cacheWrite) {
          await tx.execute(sql`SAVEPOINT ai_port_cache_write`);
          try {
            await tx
              .insert(aiCache)
              .values({
                operation: params.cacheWrite.key.operation,
                provider: params.cacheWrite.key.provider,
                model: params.cacheWrite.key.model,
                schemaVersion: params.cacheWrite.key.schemaVersion,
                inputHash: params.cacheWrite.key.inputHash,
                responseJson: params.cacheWrite.responseJson,
                createdAt: params.settledAt,
              })
              .onConflictDoNothing({
                target: [
                  aiCache.operation,
                  aiCache.provider,
                  aiCache.model,
                  aiCache.schemaVersion,
                  aiCache.inputHash,
                ],
              });
            await tx.execute(sql`RELEASE SAVEPOINT ai_port_cache_write`);
          } catch {
            // Keep the committed spend ledger and settlement even if optional
            // cache persistence rejects the write; connection drops still abort.
            await tx.execute(sql`ROLLBACK TO SAVEPOINT ai_port_cache_write`);
            await tx.execute(sql`RELEASE SAVEPOINT ai_port_cache_write`);
          }
        }

        const spentMicroEur = await queryMonthlySpentInTx(
          tx,
          params.monthStart,
          params.monthEnd,
        );
        return { runId, spentMicroEur };
      });
    },

    async recordPendingReconciliation(reservationId, outcome) {
      await db
        .insert(aiBudgetReconciliation)
        .values({
          reservationId,
          status: outcome.status,
          inputTokens: outcome.inputTokens,
          outputTokens: outcome.outputTokens,
          costMicroEur: outcome.costMicroEur,
          durationMs: outcome.durationMs,
          recordedAt: outcome.recordedAt,
        })
        .onConflictDoNothing({
          target: [aiBudgetReconciliation.reservationId],
        });
    },
  };
}

export type InMemoryAiBudgetSettlementRecord = {
  reservationId: string;
  runId: string;
  settledCostMicroEur: number;
  createdAt: Date;
};

export type InMemoryAiPortStoreOptions = {
  /** Optional hook to supply or observe cache lookups in deterministic unit tests. */
  onFindCache?: (
    key: AiCacheLookupKey,
  ) => { responseJson: unknown } | null | undefined;
  /** Optional observer invoked whenever a validated response is stored in cache. */
  onSaveCache?: (
    key: AiCacheLookupKey,
    responseJson: unknown,
    createdAt: Date,
  ) => void;
  /** Optional observer invoked whenever an execution run is appended. */
  onInsertRun?: (record: AiRunInsertRecord) => void;
};

export type InMemoryAiPortStore = AiPortStore & {
  readonly runs: (AiRunInsertRecord & { id: string })[];
  readonly cache: Map<string, unknown>;
  readonly reservations: AiBudgetReservationRecord[];
  readonly settlements: Map<string, InMemoryAiBudgetSettlementRecord>;
  readonly reconciliations: Map<string, AiReconciliationOutcome>;
  getPendingReservedMicroEur(monthUtc: string): number;
  getMonthlySpentMicroEur(start: Date, end: Date): number;
};

/**
 * Shared in-memory store for deterministic unit tests across workspace packages.
 * Enforces the same pre-call reservation, settlement, and reconciliation
 * guarantees as the PostgreSQL store.
 */
export function createInMemoryAiPortStore(
  options: InMemoryAiPortStoreOptions = {},
): InMemoryAiPortStore {
  const runs: (AiRunInsertRecord & { id: string })[] = [];
  const cache = new Map<string, unknown>();
  const reservations: AiBudgetReservationRecord[] = [];
  const settlements = new Map<string, InMemoryAiBudgetSettlementRecord>();
  const reconciliations = new Map<string, AiReconciliationOutcome>();

  const cacheKeyOf = (key: AiCacheLookupKey) =>
    [
      key.operation,
      key.provider,
      key.model,
      key.schemaVersion,
      key.inputHash,
    ].join("|");

  const getMonthlySpentMicroEur = (start: Date, end: Date): number => {
    let total = 0;
    for (const run of runs) {
      if (run.createdAt >= start && run.createdAt < end) {
        total += run.costMicroEur;
      }
    }
    return total;
  };

  const getPendingReservedMicroEur = (monthUtc: string): number => {
    let total = 0;
    for (const reservation of reservations) {
      if (
        reservation.monthUtc === monthUtc &&
        !settlements.has(reservation.id)
      ) {
        const pendingRec = reconciliations.get(reservation.id);
        total += Math.max(
          reservation.reservedMicroEur,
          pendingRec?.costMicroEur ?? 0,
        );
      }
    }
    return total;
  };

  const appendRun = (record: AiRunInsertRecord): string => {
    const id = randomUUID();
    runs.push({ ...record, id });
    options.onInsertRun?.(record);
    return id;
  };

  const reconcileAllPending = (settledAt: Date): void => {
    for (const reservation of reservations) {
      if (settlements.has(reservation.id)) continue;
      const pending = reconciliations.get(reservation.id);
      if (!pending) continue;
      const runId = appendRun({
        operation: reservation.operation,
        provider: reservation.provider,
        model: reservation.model,
        inputHash: reservation.inputHash,
        cacheHit: false,
        status: pending.status,
        inputTokens: pending.inputTokens,
        outputTokens: pending.outputTokens,
        costMicroEur: pending.costMicroEur,
        durationMs: pending.durationMs,
        createdAt: reservation.createdAt,
      });
      settlements.set(reservation.id, {
        reservationId: reservation.id,
        runId,
        settledCostMicroEur: pending.costMicroEur,
        createdAt: settledAt,
      });
    }
  };

  return {
    runs,
    cache,
    reservations,
    settlements,
    reconciliations,
    getPendingReservedMicroEur,
    getMonthlySpentMicroEur,

    async insertRun(record) {
      return appendRun(record);
    },

    async prepareOperation(params) {
      reconcileAllPending(params.createdAt);

      const hookHit = options.onFindCache?.(params.cacheKey);
      if (hookHit !== undefined && hookHit !== null) {
        return {
          kind: "cache_hit",
          responseJson: structuredClone(hookHit.responseJson),
          spentMicroEur: getMonthlySpentMicroEur(
            params.monthStart,
            params.monthEnd,
          ),
        };
      }

      const serialized = cacheKeyOf(params.cacheKey);
      if (hookHit === undefined && cache.has(serialized)) {
        return {
          kind: "cache_hit",
          responseJson: structuredClone(cache.get(serialized)),
          spentMicroEur: getMonthlySpentMicroEur(
            params.monthStart,
            params.monthEnd,
          ),
        };
      }

      const actualSpentMicroEur = getMonthlySpentMicroEur(
        params.monthStart,
        params.monthEnd,
      );
      const pendingReservedMicroEur = getPendingReservedMicroEur(
        params.monthUtc,
      );

      const admission = evaluateBudgetAdmission({
        maxCostMicroEur: params.maxCostMicroEur,
        monthlyBudgetMicroEur: params.monthlyBudgetMicroEur,
        actualSpentMicroEur,
        pendingReservedMicroEur,
      });

      if (!admission.admitted || params.maxCostMicroEur === null) {
        const runId = appendRun({
          operation: params.cacheKey.operation,
          provider: params.cacheKey.provider,
          model: params.cacheKey.model,
          inputHash: params.cacheKey.inputHash,
          cacheHit: false,
          status: "budget_exceeded",
          inputTokens: 0,
          outputTokens: 0,
          costMicroEur: 0,
          durationMs: params.durationMs,
          createdAt: params.createdAt,
        });
        return {
          kind: "blocked",
          runId,
          spentMicroEur: admission.encumberedMicroEur,
          budgetBlockReason: admission.blockReason ?? "insufficient_budget",
        };
      }

      const reservation: AiBudgetReservationRecord = {
        id: randomUUID(),
        monthUtc: params.monthUtc,
        operation: params.cacheKey.operation,
        provider: params.cacheKey.provider,
        model: params.cacheKey.model,
        inputHash: params.cacheKey.inputHash,
        reservedMicroEur: params.maxCostMicroEur,
        createdAt: params.createdAt,
      };
      reservations.push(reservation);
      return { kind: "reserved", reservation };
    },

    async recordCacheHitOutcome({ record, monthStart, monthEnd }) {
      const runId = appendRun(record);
      return {
        runId,
        spentMicroEur: getMonthlySpentMicroEur(monthStart, monthEnd),
      };
    },

    async settleReservation(params) {
      if (settlements.has(params.reservation.id)) {
        throw new Error(
          `ai-port: reservation ${params.reservation.id} already settled`,
        );
      }
      const runId = appendRun({
        operation: params.reservation.operation,
        provider: params.reservation.provider,
        model: params.reservation.model,
        inputHash: params.reservation.inputHash,
        cacheHit: false,
        status: params.status,
        inputTokens: params.inputTokens,
        outputTokens: params.outputTokens,
        costMicroEur: params.costMicroEur,
        durationMs: params.durationMs,
        createdAt: params.reservation.createdAt,
      });
      settlements.set(params.reservation.id, {
        reservationId: params.reservation.id,
        runId,
        settledCostMicroEur: params.costMicroEur,
        createdAt: params.settledAt,
      });
      if (params.cacheWrite) {
        const serialized = cacheKeyOf(params.cacheWrite.key);
        const cloned = structuredClone(params.cacheWrite.responseJson);
        if (!cache.has(serialized)) {
          cache.set(serialized, cloned);
        }
        options.onSaveCache?.(params.cacheWrite.key, cloned, params.settledAt);
      }
      return {
        runId,
        spentMicroEur: getMonthlySpentMicroEur(
          params.monthStart,
          params.monthEnd,
        ),
      };
    },

    async recordPendingReconciliation(reservationId, outcome) {
      if (!reconciliations.has(reservationId)) {
        reconciliations.set(reservationId, { ...outcome });
      }
    },
  };
}
