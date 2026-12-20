import { type Db, getDb } from "@ea/db";
import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { computeWarningThresholdMicroEur, readAiPortEnv } from "./env.ts";
import {
  aiBudgetReconciliation,
  aiBudgetReservation,
  aiBudgetSettlement,
  aiRun,
} from "./schema.ts";
import { getUtcMonthRange } from "./service.ts";
import type {
  AiCostBreakdownRow,
  AiCostSummary,
  AiPortConfig,
  AiRunSummary,
} from "./types.ts";

export type GetAiCostSummaryOptions = {
  db?: Db;
  config?: AiPortConfig;
  now?: Date;
  recentLimit?: number;
};

function parseSafeInt(raw: string | number | null | undefined): number {
  const value = Number(raw ?? 0);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(
      "ai-port: aggregate counter exceeds safe integer range",
    );
  }
  return value;
}

/**
 * Returns the current UTC month AI cost summary, breakdown by operation and
 * model, cache hit rate, and recent runs (strictly metadata, no texts or PII).
 */
export async function getAiCostSummary(
  options: GetAiCostSummaryOptions = {},
): Promise<AiCostSummary> {
  const db = options.db ?? getDb();
  const config = options.config ?? readAiPortEnv();
  const now = options.now ?? new Date();
  const recentLimit = Math.min(
    100,
    Math.max(1, Math.trunc(options.recentLimit ?? 25)),
  );
  const { monthUtc, start, end } = getUtcMonthRange(now);
  const monthFilter = and(
    gte(aiRun.createdAt, start),
    lt(aiRun.createdAt, end),
  );

  const [totalsRows, reservationRows, breakdownRows, recentRows] =
    await Promise.all([
      db
        .select({
          runsCount: sql<string>`COUNT(*)::text`,
          succeededRunsCount: sql<string>`COUNT(*) FILTER (WHERE ${aiRun.status} = 'succeeded')::text`,
          failedRunsCount: sql<string>`COUNT(*) FILTER (WHERE ${aiRun.status} = 'failed')::text`,
          disabledRunsCount: sql<string>`COUNT(*) FILTER (WHERE ${aiRun.status} = 'disabled')::text`,
          budgetExceededRunsCount: sql<string>`COUNT(*) FILTER (WHERE ${aiRun.status} = 'budget_exceeded')::text`,
          cacheHitsCount: sql<string>`COUNT(*) FILTER (WHERE ${aiRun.cacheHit} = true AND ${aiRun.status} = 'succeeded')::text`,
          spentMicroEur: sql<string>`COALESCE(SUM(${aiRun.costMicroEur}), 0)::bigint::text`,
        })
        .from(aiRun)
        .where(monthFilter),

      db
        .select({
          pendingReservationsCount: sql<string>`COUNT(*)::text`,
          reservedMicroEur: sql<string>`COALESCE(SUM(GREATEST(${aiBudgetReservation.reservedMicroEur}, COALESCE(${aiBudgetReconciliation.costMicroEur}, 0))), 0)::bigint::text`,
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
        ),

      db
        .select({
          operation: aiRun.operation,
          provider: aiRun.provider,
          model: aiRun.model,
          runsCount: sql<string>`COUNT(*)::text`,
          cacheHitsCount: sql<string>`COUNT(*) FILTER (WHERE ${aiRun.cacheHit} = true AND ${aiRun.status} = 'succeeded')::text`,
          inputTokens: sql<string>`COALESCE(SUM(${aiRun.inputTokens}), 0)::text`,
          outputTokens: sql<string>`COALESCE(SUM(${aiRun.outputTokens}), 0)::text`,
          costMicroEur: sql<string>`COALESCE(SUM(${aiRun.costMicroEur}), 0)::text`,
        })
        .from(aiRun)
        .where(monthFilter)
        .groupBy(aiRun.operation, aiRun.provider, aiRun.model)
        .orderBy(
          desc(sql`COALESCE(SUM(${aiRun.costMicroEur}), 0)`),
          desc(sql`COUNT(*)`),
          aiRun.operation,
          aiRun.provider,
          aiRun.model,
        ),

      db
        .select({
          id: aiRun.id,
          operation: aiRun.operation,
          provider: aiRun.provider,
          model: aiRun.model,
          inputHash: aiRun.inputHash,
          cacheHit: aiRun.cacheHit,
          status: aiRun.status,
          inputTokens: aiRun.inputTokens,
          outputTokens: aiRun.outputTokens,
          costMicroEur: aiRun.costMicroEur,
          durationMs: aiRun.durationMs,
          createdAt: aiRun.createdAt,
        })
        .from(aiRun)
        .where(monthFilter)
        .orderBy(desc(aiRun.createdAt), desc(aiRun.id))
        .limit(recentLimit),
    ]);

  const totals = totalsRows[0];
  const reservations = reservationRows[0];
  const runsCount = parseSafeInt(totals?.runsCount);
  const succeededRunsCount = parseSafeInt(totals?.succeededRunsCount);
  const failedRunsCount = parseSafeInt(totals?.failedRunsCount);
  const disabledRunsCount = parseSafeInt(totals?.disabledRunsCount);
  const budgetExceededRunsCount = parseSafeInt(totals?.budgetExceededRunsCount);
  const cacheHitsCount = parseSafeInt(totals?.cacheHitsCount);
  const spentMicroEur = parseSafeInt(totals?.spentMicroEur);
  const reservedMicroEur = parseSafeInt(reservations?.reservedMicroEur);
  const pendingReservationsCount = parseSafeInt(
    reservations?.pendingReservationsCount,
  );

  const warningThresholdMicroEur = computeWarningThresholdMicroEur(
    config.monthlyBudgetMicroEur,
    config.budgetWarningRatio,
  );
  const warningReached =
    config.monthlyBudgetMicroEur > 0 &&
    spentMicroEur >= warningThresholdMicroEur;
  const budgetExceeded =
    config.monthlyBudgetMicroEur > 0
      ? spentMicroEur >= config.monthlyBudgetMicroEur
      : spentMicroEur > 0;
  const cacheHitRate =
    succeededRunsCount > 0 ? cacheHitsCount / succeededRunsCount : null;

  const byModelAndOperation: AiCostBreakdownRow[] = breakdownRows.map(
    (row) => ({
      operation: row.operation,
      provider: row.provider,
      model: row.model,
      runsCount: parseSafeInt(row.runsCount),
      cacheHitsCount: parseSafeInt(row.cacheHitsCount),
      inputTokens: parseSafeInt(row.inputTokens),
      outputTokens: parseSafeInt(row.outputTokens),
      costMicroEur: parseSafeInt(row.costMicroEur),
    }),
  );

  const recentRuns: AiRunSummary[] = recentRows.map((row) => ({
    id: row.id,
    operation: row.operation,
    provider: row.provider,
    model: row.model,
    inputHash: row.inputHash,
    cacheHit: row.cacheHit,
    status: row.status,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    costMicroEur: row.costMicroEur,
    durationMs: row.durationMs,
    createdAt: row.createdAt,
  }));

  return {
    monthUtc,
    aiEnabled: config.aiEnabled,
    spentMicroEur,
    reservedMicroEur,
    pendingReservationsCount,
    budgetMicroEur: config.monthlyBudgetMicroEur,
    warningRatio: config.budgetWarningRatio,
    warningThresholdMicroEur,
    warningReached,
    budgetExceeded,
    runsCount,
    succeededRunsCount,
    failedRunsCount,
    disabledRunsCount,
    budgetExceededRunsCount,
    cacheHitsCount,
    cacheHitRate,
    byModelAndOperation,
    recentRuns,
  };
}
