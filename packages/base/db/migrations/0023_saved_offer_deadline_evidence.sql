ALTER TABLE "mobility"."saved_offer" ADD COLUMN "deadline_base_revision" text;--> statement-breakpoint
ALTER TABLE "mobility"."saved_offer" ADD COLUMN "deadline_assignments_v1" text;--> statement-breakpoint
ALTER TABLE "mobility"."saved_offer" ADD CONSTRAINT "saved_offer_deadline_evidence" CHECK (CASE WHEN "mobility"."saved_offer"."deadline_assignments_v1" IS NULL
      THEN "mobility"."saved_offer"."deadline_base_revision" IS NULL OR "mobility"."saved_offer"."deadline_base_revision" = "mobility"."saved_offer"."revision"
      ELSE "mobility"."saved_offer"."deadline_base_revision" IS NOT NULL AND "mobility"."saved_offer"."deadline_base_revision" ~ '^[0-9a-f]{64}$'
        AND "mobility"."saved_offer"."deadline_assignments_v1" ~ '^[0-9a-f]{64}$' END);