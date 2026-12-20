CREATE TABLE "ai_port"."ai_budget_reconciliation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" uuid NOT NULL,
	"status" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cost_micro_eur" integer NOT NULL,
	"duration_ms" integer NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_budget_reconciliation_reservation_unique" UNIQUE("reservation_id"),
	CONSTRAINT "ai_budget_reconciliation_status_valid" CHECK ("ai_port"."ai_budget_reconciliation"."status" IN ('succeeded', 'failed')),
	CONSTRAINT "ai_budget_reconciliation_input_tokens_non_negative" CHECK ("ai_port"."ai_budget_reconciliation"."input_tokens" >= 0),
	CONSTRAINT "ai_budget_reconciliation_output_tokens_non_negative" CHECK ("ai_port"."ai_budget_reconciliation"."output_tokens" >= 0),
	CONSTRAINT "ai_budget_reconciliation_cost_non_negative" CHECK ("ai_port"."ai_budget_reconciliation"."cost_micro_eur" >= 0),
	CONSTRAINT "ai_budget_reconciliation_duration_ms_non_negative" CHECK ("ai_port"."ai_budget_reconciliation"."duration_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ai_port"."ai_budget_reservation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"month_utc" text NOT NULL,
	"operation" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_hash" text NOT NULL,
	"reserved_micro_eur" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_budget_reservation_month_utc_format" CHECK ("ai_port"."ai_budget_reservation"."month_utc" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "ai_budget_reservation_operation_valid" CHECK ("ai_port"."ai_budget_reservation"."operation" IN ('structured_generation', 'embeddings')),
	CONSTRAINT "ai_budget_reservation_provider_non_blank" CHECK (btrim("ai_port"."ai_budget_reservation"."provider") <> ''),
	CONSTRAINT "ai_budget_reservation_model_non_blank" CHECK (btrim("ai_port"."ai_budget_reservation"."model") <> ''),
	CONSTRAINT "ai_budget_reservation_input_hash_format" CHECK ("ai_port"."ai_budget_reservation"."input_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "ai_budget_reservation_reserved_micro_eur_non_negative" CHECK ("ai_port"."ai_budget_reservation"."reserved_micro_eur" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ai_port"."ai_budget_settlement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"settled_cost_micro_eur" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_budget_settlement_reservation_unique" UNIQUE("reservation_id"),
	CONSTRAINT "ai_budget_settlement_run_unique" UNIQUE("run_id"),
	CONSTRAINT "ai_budget_settlement_cost_non_negative" CHECK ("ai_port"."ai_budget_settlement"."settled_cost_micro_eur" >= 0)
);
--> statement-breakpoint
ALTER TABLE "ai_port"."ai_budget_reconciliation" ADD CONSTRAINT "ai_budget_reconciliation_reservation_id_ai_budget_reservation_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "ai_port"."ai_budget_reservation"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_port"."ai_budget_settlement" ADD CONSTRAINT "ai_budget_settlement_reservation_id_ai_budget_reservation_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "ai_port"."ai_budget_reservation"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_port"."ai_budget_settlement" ADD CONSTRAINT "ai_budget_settlement_run_id_ai_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "ai_port"."ai_run"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_budget_reconciliation_recorded_at_idx" ON "ai_port"."ai_budget_reconciliation" USING btree ("recorded_at");--> statement-breakpoint
CREATE INDEX "ai_budget_reservation_month_utc_idx" ON "ai_port"."ai_budget_reservation" USING btree ("month_utc","created_at");--> statement-breakpoint
CREATE INDEX "ai_budget_reservation_created_at_idx" ON "ai_port"."ai_budget_reservation" USING btree ("created_at");
--> statement-breakpoint
-- Protect ai_port budget reservation, settlement, and reconciliation tables
-- against updates, deletes and truncates, even for the schema owner (AR-18).
CREATE FUNCTION "ai_port"."prevent_ai_budget_ledger_mutation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
	RAISE EXCEPTION '%.% is append-only (% is not allowed)', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
		USING ERRCODE = '42501';
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "ai_port"."prevent_ai_budget_ledger_mutation"() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "ai_budget_reservation_append_only"
BEFORE UPDATE OR DELETE OR TRUNCATE ON "ai_port"."ai_budget_reservation"
FOR EACH STATEMENT
EXECUTE FUNCTION "ai_port"."prevent_ai_budget_ledger_mutation"();
--> statement-breakpoint
CREATE TRIGGER "ai_budget_settlement_append_only"
BEFORE UPDATE OR DELETE OR TRUNCATE ON "ai_port"."ai_budget_settlement"
FOR EACH STATEMENT
EXECUTE FUNCTION "ai_port"."prevent_ai_budget_ledger_mutation"();
--> statement-breakpoint
CREATE TRIGGER "ai_budget_reconciliation_append_only"
BEFORE UPDATE OR DELETE OR TRUNCATE ON "ai_port"."ai_budget_reconciliation"
FOR EACH STATEMENT
EXECUTE FUNCTION "ai_port"."prevent_ai_budget_ledger_mutation"();
