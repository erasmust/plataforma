import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { aiOperations, aiRunStatuses } from "./types.ts";

// Private to this module: never export from index.ts.
export const aiPort = pgSchema("ai_port");

/**
 * Append-only execution and cost log for AI port invocations (I2-02a).
 * Protected against UPDATE, DELETE and TRUNCATE by the `ai_run_append_only`
 * PostgreSQL trigger. Never stores user texts, emails or full prompts.
 */
export const aiRun = aiPort.table(
  "ai_run",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    operation: text("operation", { enum: aiOperations }).notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputHash: text("input_hash").notNull(),
    cacheHit: boolean("cache_hit").notNull(),
    status: text("status", { enum: aiRunStatuses }).notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    costMicroEur: integer("cost_micro_eur").notNull(),
    durationMs: integer("duration_ms").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "ai_run_operation_valid",
      sql`${table.operation} IN ('structured_generation', 'embeddings')`,
    ),
    check("ai_run_provider_non_blank", sql`btrim(${table.provider}) <> ''`),
    check("ai_run_model_non_blank", sql`btrim(${table.model}) <> ''`),
    check(
      "ai_run_input_hash_format",
      sql`${table.inputHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "ai_run_status_valid",
      sql`${table.status} IN ('succeeded', 'failed', 'disabled', 'budget_exceeded')`,
    ),
    check("ai_run_input_tokens_non_negative", sql`${table.inputTokens} >= 0`),
    check("ai_run_output_tokens_non_negative", sql`${table.outputTokens} >= 0`),
    check(
      "ai_run_cost_micro_eur_non_negative",
      sql`${table.costMicroEur} >= 0`,
    ),
    check("ai_run_duration_ms_non_negative", sql`${table.durationMs} >= 0`),
    index("ai_run_created_at_idx").on(table.createdAt),
    index("ai_run_status_created_at_idx").on(table.status, table.createdAt),
    index("ai_run_operation_model_idx").on(
      table.operation,
      table.provider,
      table.model,
    ),
  ],
);

/**
 * Append-only response cache keyed by canonical SHA-256 input hash,
 * provider, model, operation and caller schema version (I2-02a).
 */
export const aiCache = aiPort.table(
  "ai_cache",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    operation: text("operation", { enum: aiOperations }).notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    schemaVersion: text("schema_version").notNull(),
    inputHash: text("input_hash").notNull(),
    responseJson: jsonb("response_json").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("ai_cache_key_unique").on(
      table.operation,
      table.provider,
      table.model,
      table.schemaVersion,
      table.inputHash,
    ),
    check(
      "ai_cache_operation_valid",
      sql`${table.operation} IN ('structured_generation', 'embeddings')`,
    ),
    check("ai_cache_provider_non_blank", sql`btrim(${table.provider}) <> ''`),
    check("ai_cache_model_non_blank", sql`btrim(${table.model}) <> ''`),
    check(
      "ai_cache_schema_version_non_blank",
      sql`btrim(${table.schemaVersion}) <> ''`,
    ),
    check(
      "ai_cache_input_hash_format",
      sql`${table.inputHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export const aiReconciliationStatuses = ["succeeded", "failed"] as const;

/**
 * Append-only pre-call operation registration and max-cost budget reservation
 * (AR-18, I2-02a). Protected against UPDATE, DELETE and TRUNCATE by the
 * `ai_budget_reservation_append_only` PostgreSQL trigger. Never stores prompts,
 * user identifiers or personal data.
 */
export const aiBudgetReservation = aiPort.table(
  "ai_budget_reservation",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    monthUtc: text("month_utc").notNull(),
    operation: text("operation", { enum: aiOperations }).notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputHash: text("input_hash").notNull(),
    reservedMicroEur: integer("reserved_micro_eur").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "ai_budget_reservation_month_utc_format",
      sql`${table.monthUtc} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
    ),
    check(
      "ai_budget_reservation_operation_valid",
      sql`${table.operation} IN ('structured_generation', 'embeddings')`,
    ),
    check(
      "ai_budget_reservation_provider_non_blank",
      sql`btrim(${table.provider}) <> ''`,
    ),
    check(
      "ai_budget_reservation_model_non_blank",
      sql`btrim(${table.model}) <> ''`,
    ),
    check(
      "ai_budget_reservation_input_hash_format",
      sql`${table.inputHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "ai_budget_reservation_reserved_micro_eur_non_negative",
      sql`${table.reservedMicroEur} >= 0`,
    ),
    index("ai_budget_reservation_month_utc_idx").on(
      table.monthUtc,
      table.createdAt,
    ),
    index("ai_budget_reservation_created_at_idx").on(table.createdAt),
  ],
);

/**
 * Append-only settlement linking a pre-call budget reservation to its committed
 * `ai_run` ledger row (AR-18, I2-02a). Uniqueness on both `reservation_id` and
 * `run_id` prevents double settlement and double charging.
 */
export const aiBudgetSettlement = aiPort.table(
  "ai_budget_settlement",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    reservationId: uuid("reservation_id")
      .notNull()
      .references(() => aiBudgetReservation.id, { onDelete: "restrict" }),
    runId: uuid("run_id")
      .notNull()
      .references(() => aiRun.id, { onDelete: "restrict" }),
    settledCostMicroEur: integer("settled_cost_micro_eur").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("ai_budget_settlement_reservation_unique").on(table.reservationId),
    unique("ai_budget_settlement_run_unique").on(table.runId),
    check(
      "ai_budget_settlement_cost_non_negative",
      sql`${table.settledCostMicroEur} >= 0`,
    ),
  ],
);

/**
 * Append-only pending reconciliation metadata recorded when an adapter call
 * completed but the primary `ai_run` write failed (AR-18, I2-02a). Contains
 * strictly integer usage counters and terminal status, never prompts or outputs.
 */
export const aiBudgetReconciliation = aiPort.table(
  "ai_budget_reconciliation",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    reservationId: uuid("reservation_id")
      .notNull()
      .references(() => aiBudgetReservation.id, { onDelete: "restrict" }),
    status: text("status", { enum: aiReconciliationStatuses }).notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    costMicroEur: integer("cost_micro_eur").notNull(),
    durationMs: integer("duration_ms").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("ai_budget_reconciliation_reservation_unique").on(
      table.reservationId,
    ),
    check(
      "ai_budget_reconciliation_status_valid",
      sql`${table.status} IN ('succeeded', 'failed')`,
    ),
    check(
      "ai_budget_reconciliation_input_tokens_non_negative",
      sql`${table.inputTokens} >= 0`,
    ),
    check(
      "ai_budget_reconciliation_output_tokens_non_negative",
      sql`${table.outputTokens} >= 0`,
    ),
    check(
      "ai_budget_reconciliation_cost_non_negative",
      sql`${table.costMicroEur} >= 0`,
    ),
    check(
      "ai_budget_reconciliation_duration_ms_non_negative",
      sql`${table.durationMs} >= 0`,
    ),
    index("ai_budget_reconciliation_recorded_at_idx").on(table.recordedAt),
  ],
);
