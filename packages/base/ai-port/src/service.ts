import { randomUUID } from "node:crypto";
import { type Db, getDb } from "@ea/db";
import { and, asc, eq, gte, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { computeWarningThresholdMicroEur, readAiPortEnv } from "./env.ts";
import { computeCanonicalInputHash } from "./hash.ts";
import { assertNoPiiInput } from "./pii-guard.ts";
import { buildSafePromptEnvelope } from "./prompt-framing.ts";
import {
  aiBudgetReconciliation,
  aiBudgetReservation,
  aiBudgetSettlement,
  aiCache,
  aiRun,
} from "./schema.ts";
import type {
  AiBudgetBlockReason,
  AiOperation,
  AiPortConfig,
  AiPortResult,
  AiProviderAdapter,
  AiRunStatus,
  AiUsage,
  EmbedTextsInput,
  GenerateStructuredInput,
} from "./types.ts";

const MAX_PG_INT = 2_147_483_647;
const BUDGET_LOCK_PREFIX = "ea.ai_port.budget:";

const nonBlankString = z.string().trim().min(1);

const aiUsageSchema = z.object({
  inputTokens: z.number().int().min(0).max(MAX_PG_INT),
  outputTokens: z.number().int().min(0).max(MAX_PG_INT),
  costMicroEur: z.number().int().min(0).max(MAX_PG_INT),
});

const embedTextsInputSchema = z.object({
  model: nonBlankString,
  schemaVersion: nonBlankString,
  texts: z.array(nonBlankString).min(1),
});

function embeddingsOutputSchema(expectedCount: number) {
  return z.array(z.array(z.number().finite()).min(1)).length(expectedCount);
}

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

function parseValidMaxCostMicroEur(raw: unknown): number | null {
  if (typeof raw !== "number") return null;
  if (!Number.isSafeInteger(raw) || raw < 0 || raw > MAX_PG_INT) return null;
  return raw;
}

function estimateMaxCostMicroEur(
  estimator: (() => number | null | undefined) | undefined,
): number | null {
  if (typeof estimator !== "function") return null;
  try {
    return parseValidMaxCostMicroEur(estimator());
  } catch {
    return null;
  }
}

export type UtcMonthRange = {
  monthUtc: string;
  start: Date;
  end: Date;
};

/** Computes the half-open UTC calendar month interval `[start, end)`. */
export function getUtcMonthRange(now: Date): UtcMonthRange {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const start = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0));
  const monthUtc = `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}`;
  return { monthUtc, start, end };
}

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

export interface AiPortStore {
  findCache(key: AiCacheLookupKey): Promise<{ responseJson: unknown } | null>;
  saveCache(
    key: AiCacheLookupKey,
    responseJson: unknown,
    createdAt: Date,
  ): Promise<void>;
  insertRun(record: AiRunInsertRecord): Promise<string>;
  getMonthlySpentMicroEur(start: Date, end: Date): Promise<number>;
  prepareOperation?(
    params: AiPrepareOperationParams,
  ): Promise<AiPrepareOperationResult>;
  recordCacheHitOutcome?(params: {
    record: AiRunInsertRecord;
    monthStart: Date;
    monthEnd: Date;
  }): Promise<{ runId: string; spentMicroEur: number }>;
  settleReservation?(
    params: AiSettleReservationParams,
  ): Promise<AiSettleReservationResult>;
  recordPendingReconciliation?(
    reservationId: string,
    outcome: AiReconciliationOutcome,
  ): Promise<void>;
}

export interface TransactionalAiPortStore extends AiPortStore {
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

function isTransactionalAiPortStore(
  store: AiPortStore,
): store is TransactionalAiPortStore {
  return (
    typeof store.prepareOperation === "function" &&
    typeof store.recordCacheHitOutcome === "function" &&
    typeof store.settleReservation === "function" &&
    typeof store.recordPendingReconciliation === "function"
  );
}

const adaptedLegacyStores = new WeakMap<
  AiPortStore,
  TransactionalAiPortStore
>();

function adaptAiPortStore(store: AiPortStore): TransactionalAiPortStore {
  if (isTransactionalAiPortStore(store)) {
    return store;
  }
  const existing = adaptedLegacyStores.get(store);
  if (existing) {
    return existing;
  }

  const reservations = new Map<string, AiBudgetReservationRecord>();
  const reconciliations = new Map<string, AiReconciliationOutcome>();
  const settledIds = new Set<string>();

  const getPendingReservedMicroEur = (monthUtc: string): number => {
    let total = 0;
    for (const reservation of reservations.values()) {
      if (
        reservation.monthUtc === monthUtc &&
        !settledIds.has(reservation.id)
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

  const reconcilePending = async (): Promise<void> => {
    for (const reservation of reservations.values()) {
      if (settledIds.has(reservation.id)) continue;
      const pending = reconciliations.get(reservation.id);
      if (!pending) continue;
      await store.insertRun({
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
      settledIds.add(reservation.id);
    }
  };

  const adapted: TransactionalAiPortStore = {
    findCache: (key) => store.findCache(key),
    saveCache: (key, responseJson, createdAt) =>
      store.saveCache(key, responseJson, createdAt),
    insertRun: (record) => store.insertRun(record),
    getMonthlySpentMicroEur: (start, end) =>
      store.getMonthlySpentMicroEur(start, end),

    async prepareOperation(params) {
      await reconcilePending();

      const cached = await store.findCache(params.cacheKey);
      if (cached !== null) {
        const spentMicroEur = await store.getMonthlySpentMicroEur(
          params.monthStart,
          params.monthEnd,
        );
        return {
          kind: "cache_hit",
          responseJson: cached.responseJson,
          spentMicroEur,
        };
      }

      const actualSpentMicroEur = await store.getMonthlySpentMicroEur(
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
        const runId = await store.insertRun({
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
      reservations.set(reservation.id, reservation);
      return { kind: "reserved", reservation };
    },

    async recordCacheHitOutcome({ record, monthStart, monthEnd }) {
      const runId = await store.insertRun(record);
      const spentMicroEur = await store.getMonthlySpentMicroEur(
        monthStart,
        monthEnd,
      );
      return { runId, spentMicroEur };
    },

    async settleReservation(params) {
      const runId = await store.insertRun({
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
      settledIds.add(params.reservation.id);
      if (params.cacheWrite) {
        try {
          await store.saveCache(
            params.cacheWrite.key,
            params.cacheWrite.responseJson,
            params.settledAt,
          );
        } catch {
          // Keep the already-recorded run and settlement if optional cache fails.
        }
      }
      const spentMicroEur = await store.getMonthlySpentMicroEur(
        params.monthStart,
        params.monthEnd,
      );
      return { runId, spentMicroEur };
    },

    async recordPendingReconciliation(reservationId, outcome) {
      if (!reconciliations.has(reservationId)) {
        reconciliations.set(reservationId, { ...outcome });
      }
    },
  };

  adaptedLegacyStores.set(store, adapted);
  return adapted;
}

type DrizzleTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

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

function evaluateBudgetAdmission(params: {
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

/** Default PostgreSQL-backed store using the least-privilege runtime DB client. */
export function createDrizzleAiPortStore(db: Db): TransactionalAiPortStore {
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
    async findCache(key) {
      const [row] = await db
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
    },

    async saveCache(key, responseJson, createdAt) {
      await db
        .insert(aiCache)
        .values({
          operation: key.operation,
          provider: key.provider,
          model: key.model,
          schemaVersion: key.schemaVersion,
          inputHash: key.inputHash,
          responseJson,
          createdAt,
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
    },

    async getMonthlySpentMicroEur(start, end) {
      const [row] = await db
        .select({
          spent: sql<string>`COALESCE(SUM(${aiRun.costMicroEur}), 0)::bigint::text`,
        })
        .from(aiRun)
        .where(and(gte(aiRun.createdAt, start), lt(aiRun.createdAt, end)));
      return parseSafeNonNegativeInt(row?.spent, "monthly spend");
    },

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

/** Pure in-memory store for fast deterministic unit tests (not exported publicly). */
export function createInMemoryAiPortStore(): TransactionalAiPortStore & {
  readonly runs: (AiRunInsertRecord & { id: string })[];
  readonly cache: Map<string, unknown>;
  readonly reservations: AiBudgetReservationRecord[];
  readonly settlements: Map<string, InMemoryAiBudgetSettlementRecord>;
  readonly reconciliations: Map<string, AiReconciliationOutcome>;
  getPendingReservedMicroEur(monthUtc: string): number;
} {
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

  const getMonthlySpentSync = (start: Date, end: Date): number => {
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

  const reconcileAllPending = (settledAt: Date): void => {
    for (const reservation of reservations) {
      if (settlements.has(reservation.id)) continue;
      const pending = reconciliations.get(reservation.id);
      if (!pending) continue;
      const runId = randomUUID();
      runs.push({
        id: runId,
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

    async findCache(key) {
      const serialized = cacheKeyOf(key);
      if (!cache.has(serialized)) return null;
      return { responseJson: structuredClone(cache.get(serialized)) };
    },

    async saveCache(key, responseJson) {
      const serialized = cacheKeyOf(key);
      if (!cache.has(serialized)) {
        cache.set(serialized, structuredClone(responseJson));
      }
    },

    async getMonthlySpentMicroEur(start, end) {
      return getMonthlySpentSync(start, end);
    },

    async insertRun(record) {
      const id = randomUUID();
      runs.push({ ...record, id });
      return id;
    },

    async prepareOperation(params) {
      reconcileAllPending(params.createdAt);

      const serialized = cacheKeyOf(params.cacheKey);
      if (cache.has(serialized)) {
        return {
          kind: "cache_hit",
          responseJson: structuredClone(cache.get(serialized)),
          spentMicroEur: getMonthlySpentSync(
            params.monthStart,
            params.monthEnd,
          ),
        };
      }

      const actualSpentMicroEur = getMonthlySpentSync(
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
        const runId = randomUUID();
        runs.push({
          id: runId,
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
      const runId = randomUUID();
      runs.push({ ...record, id: runId });
      return {
        runId,
        spentMicroEur: getMonthlySpentSync(monthStart, monthEnd),
      };
    },

    async settleReservation(params) {
      if (settlements.has(params.reservation.id)) {
        throw new Error(
          `ai-port: reservation ${params.reservation.id} already settled`,
        );
      }
      const runId = randomUUID();
      runs.push({
        id: runId,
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
        if (!cache.has(serialized)) {
          cache.set(
            serialized,
            structuredClone(params.cacheWrite.responseJson),
          );
        }
      }
      return {
        runId,
        spentMicroEur: getMonthlySpentSync(params.monthStart, params.monthEnd),
      };
    },

    async recordPendingReconciliation(reservationId, outcome) {
      if (!reconciliations.has(reservationId)) {
        reconciliations.set(reservationId, { ...outcome });
      }
    },
  };
}

export type CreateAiPortOptions = {
  adapter: AiProviderAdapter;
  config?: AiPortConfig;
  getConfig?: () => AiPortConfig;
  db?: Db;
  now?: () => Date;
  /** Internal testing seam; defaults to PostgreSQL via Drizzle. */
  store?: AiPortStore;
};

export type AiPort = {
  readonly provider: string;
  /** Current server switch, including the config supplied to this port. */
  readonly aiEnabled: boolean;
  generateStructured<TSchema extends z.ZodType>(
    input: GenerateStructuredInput<TSchema>,
  ): Promise<AiPortResult<z.infer<TSchema>>>;
  embedTexts(input: EmbedTextsInput): Promise<AiPortResult<number[][]>>;
};

function elapsedMs(startedAt: number): number {
  const diff = Math.max(0, Math.round(performance.now() - startedAt));
  return Math.min(diff, MAX_PG_INT);
}

function sanitizeProviderError(error: unknown): string {
  if (error instanceof Error && error.name) {
    return `Provider invocation failed (${error.name})`;
  }
  return "Provider invocation failed";
}

function zeroUsage(): AiUsage {
  return { inputTokens: 0, outputTokens: 0, costMicroEur: 0 };
}

type OperationExecutionSpec<
  TOutput,
  TRawResponse extends { usage: AiUsage },
> = {
  operation: AiOperation;
  provider: string;
  model: string;
  schemaVersion: string;
  inputHash: string;
  startedAt: number;
  config: AiPortConfig;
  store: TransactionalAiPortStore;
  timestamp: Date;
  estimateMaxCost: () => number | null;
  validateCachedOutput: (
    raw: unknown,
  ) => { success: true; data: TOutput } | { success: false };
  cachedInvalidMessage: string;
  invokeAdapter: () => Promise<TRawResponse>;
  validateAdapterOutput: (
    raw: TRawResponse,
  ) => { success: true; data: TOutput } | { success: false };
  outputInvalidMessage: string;
};

async function executePortOperation<
  TOutput,
  TRawResponse extends { usage: AiUsage },
>(
  spec: OperationExecutionSpec<TOutput, TRawResponse>,
): Promise<AiPortResult<TOutput>> {
  const {
    operation,
    provider,
    model,
    schemaVersion,
    inputHash,
    startedAt,
    config,
    store,
    timestamp,
  } = spec;
  const {
    monthUtc,
    start: monthStart,
    end: monthEnd,
  } = getUtcMonthRange(timestamp);

  if (!config.aiEnabled) {
    const runId = await store.insertRun({
      operation,
      provider,
      model,
      inputHash,
      cacheHit: false,
      status: "disabled",
      inputTokens: 0,
      outputTokens: 0,
      costMicroEur: 0,
      durationMs: 0,
      createdAt: timestamp,
    });
    return {
      ok: false,
      reason: "ai_disabled",
      runId,
      provider,
      model,
      inputHash,
    };
  }

  const cacheKey: AiCacheLookupKey = {
    operation,
    provider,
    model,
    schemaVersion,
    inputHash,
  };
  const warningThreshold = computeWarningThresholdMicroEur(
    config.monthlyBudgetMicroEur,
    config.budgetWarningRatio,
  );
  const maxCostMicroEur = spec.estimateMaxCost();

  const prepared = await store.prepareOperation({
    cacheKey,
    monthUtc,
    monthStart,
    monthEnd,
    maxCostMicroEur,
    monthlyBudgetMicroEur: config.monthlyBudgetMicroEur,
    createdAt: timestamp,
    durationMs: elapsedMs(startedAt),
  });

  if (prepared.kind === "cache_hit") {
    const validated = spec.validateCachedOutput(prepared.responseJson);
    const durationMs = elapsedMs(startedAt);
    if (!validated.success) {
      const { runId } = await store.recordCacheHitOutcome({
        record: {
          operation,
          provider,
          model,
          inputHash,
          cacheHit: true,
          status: "failed",
          inputTokens: 0,
          outputTokens: 0,
          costMicroEur: 0,
          durationMs,
          createdAt: timestamp,
        },
        monthStart,
        monthEnd,
      });
      return {
        ok: false,
        reason: "invalid_output",
        runId,
        provider,
        model,
        inputHash,
        errorMessage: spec.cachedInvalidMessage,
        durationMs,
      };
    }

    const { runId, spentMicroEur } = await store.recordCacheHitOutcome({
      record: {
        operation,
        provider,
        model,
        inputHash,
        cacheHit: true,
        status: "succeeded",
        inputTokens: 0,
        outputTokens: 0,
        costMicroEur: 0,
        durationMs,
        createdAt: timestamp,
      },
      monthStart,
      monthEnd,
    });
    return {
      ok: true,
      data: validated.data,
      runId,
      provider,
      model,
      inputHash,
      cacheHit: true,
      usage: zeroUsage(),
      durationMs,
      budgetWarning:
        config.monthlyBudgetMicroEur > 0 && spentMicroEur >= warningThreshold,
      spentMicroEur,
      budgetMicroEur: config.monthlyBudgetMicroEur,
    };
  }

  if (prepared.kind === "blocked") {
    return {
      ok: false,
      reason: "budget_exceeded",
      runId: prepared.runId,
      provider,
      model,
      inputHash,
      spentMicroEur: prepared.spentMicroEur,
      budgetMicroEur: config.monthlyBudgetMicroEur,
      budgetBlockReason: prepared.budgetBlockReason,
    };
  }

  const { reservation } = prepared;
  const settleWithReconciliation = async (
    settleParams: Omit<
      AiSettleReservationParams,
      "reservation" | "monthStart" | "monthEnd" | "settledAt"
    >,
  ): Promise<AiSettleReservationResult> => {
    try {
      return await store.settleReservation({
        ...settleParams,
        reservation,
        monthStart,
        monthEnd,
        settledAt: timestamp,
      });
    } catch (settleError) {
      try {
        await store.recordPendingReconciliation(reservation.id, {
          status: settleParams.status,
          inputTokens: settleParams.inputTokens,
          outputTokens: settleParams.outputTokens,
          costMicroEur: settleParams.costMicroEur,
          durationMs: settleParams.durationMs,
          recordedAt: timestamp,
        });
      } catch {
        // Leave the unsettled reservation holding its upper bound in PostgreSQL
        // and rethrow the original settlement write error.
      }
      throw settleError;
    }
  };

  let rawResponse: TRawResponse;
  try {
    rawResponse = await spec.invokeAdapter();
  } catch (error) {
    const durationMs = elapsedMs(startedAt);
    const { runId } = await settleWithReconciliation({
      status: "failed",
      inputTokens: 0,
      outputTokens: 0,
      costMicroEur: 0,
      durationMs,
    });
    return {
      ok: false,
      reason: "provider_error",
      runId,
      provider,
      model,
      inputHash,
      errorMessage: sanitizeProviderError(error),
      durationMs,
    };
  }

  const durationMs = elapsedMs(startedAt);
  const parsedUsage = aiUsageSchema.safeParse(rawResponse?.usage);
  if (!parsedUsage.success) {
    // Fail closed on billing: charge the reserved upper bound if the provider
    // completed a call but returned non-integer or negative usage metrics.
    const { runId } = await settleWithReconciliation({
      status: "failed",
      inputTokens: 0,
      outputTokens: 0,
      costMicroEur: reservation.reservedMicroEur,
      durationMs,
    });
    return {
      ok: false,
      reason: "invalid_output",
      runId,
      provider,
      model,
      inputHash,
      errorMessage: "Provider returned non-integer or negative usage metrics",
      durationMs,
    };
  }

  const usage = parsedUsage.data;
  const parsedOutput = spec.validateAdapterOutput(rawResponse);
  if (!parsedOutput.success) {
    const { runId } = await settleWithReconciliation({
      status: "failed",
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      costMicroEur: usage.costMicroEur,
      durationMs,
    });
    return {
      ok: false,
      reason: "invalid_output",
      runId,
      provider,
      model,
      inputHash,
      errorMessage: spec.outputInvalidMessage,
      durationMs,
    };
  }

  const { runId, spentMicroEur } = await settleWithReconciliation({
    status: "succeeded",
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    costMicroEur: usage.costMicroEur,
    durationMs,
    cacheWrite: {
      key: cacheKey,
      responseJson: parsedOutput.data,
    },
  });

  return {
    ok: true,
    data: parsedOutput.data,
    runId,
    provider,
    model,
    inputHash,
    cacheHit: false,
    usage,
    durationMs,
    budgetWarning:
      config.monthlyBudgetMicroEur > 0 && spentMicroEur >= warningThreshold,
    spentMicroEur,
    budgetMicroEur: config.monthlyBudgetMicroEur,
  };
}

/**
 * Creates the provider-agnostic AI port with:
 * - strict PII input guard (fail-closed before any call),
 * - anti prompt-injection framing for guides and rules,
 * - kill-switch (`AI_ENABLED=false` returns cleanly without throwing),
 * - SHA-256 response cache (`ai_port.ai_cache`),
 * - pre-call operation registration and max-cost budget reservation in exact
 *   integer micro-euros under short per-month UTC transactions (AR-18),
 * - write-fault reconciliation without losing spend, double charging or caching
 *   unbilled responses,
 * - Zod validation of structured outputs (fail-closed),
 * - append-only execution ledger (`ai_port.ai_run`).
 */
export function createAiPort(options: CreateAiPortOptions): AiPort {
  const provider = nonBlankString.parse(options.adapter.provider);
  const nowFn = options.now ?? (() => new Date());
  const resolveConfig = (): AiPortConfig =>
    options.config ??
    (options.getConfig ? options.getConfig() : readAiPortEnv());
  const resolveStore = (): TransactionalAiPortStore =>
    options.store
      ? adaptAiPortStore(options.store)
      : createDrizzleAiPortStore(options.db ?? getDb());

  return {
    provider,
    get aiEnabled() {
      return resolveConfig().aiEnabled;
    },

    async generateStructured<TSchema extends z.ZodType>(
      input: GenerateStructuredInput<TSchema>,
    ): Promise<AiPortResult<z.infer<TSchema>>> {
      const startedAt = performance.now();
      const model = nonBlankString.parse(input.model);
      const schemaVersion = nonBlankString.parse(input.schemaVersion);

      // Strict PII guard runs first, before framing, caching or calling any adapter.
      assertNoPiiInput(
        {
          model,
          schemaVersion,
          systemInstruction: input.systemInstruction,
          taskInstruction: input.taskInstruction,
          documents: input.documents,
          outputSchemaDescription: input.outputSchemaDescription,
          metadata: input.metadata,
        },
        "structured_generation",
      );

      const prompt = buildSafePromptEnvelope({
        systemInstruction: input.systemInstruction,
        taskInstruction: input.taskInstruction,
        documents: input.documents,
        outputSchemaDescription: input.outputSchemaDescription,
      });

      const inputHash = computeCanonicalInputHash({
        operation: "structured_generation",
        schemaVersion,
        model,
        prompt,
        outputSchemaDescription: input.outputSchemaDescription,
        metadata: input.metadata,
      });

      const adapterRequest = {
        model,
        schemaVersion,
        prompt,
        outputSchemaDescription: input.outputSchemaDescription,
      };

      return executePortOperation({
        operation: "structured_generation",
        provider,
        model,
        schemaVersion,
        inputHash,
        startedAt,
        config: resolveConfig(),
        store: resolveStore(),
        timestamp: nowFn(),
        estimateMaxCost: () =>
          estimateMaxCostMicroEur(
            options.adapter.estimateStructuredMaxCostMicroEur
              ? () =>
                  options.adapter.estimateStructuredMaxCostMicroEur?.(
                    adapterRequest,
                  )
              : undefined,
          ),
        validateCachedOutput: (raw) => input.outputSchema.safeParse(raw),
        cachedInvalidMessage: "Cached response failed caller schema validation",
        invokeAdapter: () => options.adapter.generateStructured(adapterRequest),
        validateAdapterOutput: (raw) =>
          input.outputSchema.safeParse(raw.rawOutput),
        outputInvalidMessage:
          "Provider output failed caller Zod schema validation",
      });
    },

    async embedTexts(
      input: EmbedTextsInput,
    ): Promise<AiPortResult<number[][]>> {
      const startedAt = performance.now();
      const parsedInput = embedTextsInputSchema.parse(input);
      const { model, schemaVersion, texts } = parsedInput;

      assertNoPiiInput({ model, schemaVersion, texts }, "embeddings");

      const inputHash = computeCanonicalInputHash({
        operation: "embeddings",
        schemaVersion,
        model,
        texts,
      });

      const vectorsSchema = embeddingsOutputSchema(texts.length);
      const adapterRequest = {
        model,
        schemaVersion,
        texts,
      };

      return executePortOperation({
        operation: "embeddings",
        provider,
        model,
        schemaVersion,
        inputHash,
        startedAt,
        config: resolveConfig(),
        store: resolveStore(),
        timestamp: nowFn(),
        estimateMaxCost: () =>
          estimateMaxCostMicroEur(
            options.adapter.estimateEmbedMaxCostMicroEur
              ? () =>
                  options.adapter.estimateEmbedMaxCostMicroEur?.(adapterRequest)
              : undefined,
          ),
        validateCachedOutput: (raw) => vectorsSchema.safeParse(raw),
        cachedInvalidMessage: "Cached embeddings failed schema validation",
        invokeAdapter: () => options.adapter.embedTexts(adapterRequest),
        validateAdapterOutput: (raw) => vectorsSchema.safeParse(raw.vectors),
        outputInvalidMessage: "Provider returned invalid embedding vectors",
      });
    },
  };
}
