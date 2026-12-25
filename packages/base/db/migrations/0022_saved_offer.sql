CREATE TABLE "mobility"."saved_offer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"offer_id" uuid NOT NULL,
	"destination_institution_id" uuid NOT NULL,
	"site_type" text NOT NULL,
	"site_id" uuid NOT NULL,
	"origin_institution_id" uuid NOT NULL,
	"degree_id" uuid NOT NULL,
	"academic_year" text NOT NULL,
	"period" text NOT NULL,
	"revision" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saved_offer_owner_scope_unique" UNIQUE("user_id","offer_id","destination_institution_id","site_type","site_id","origin_institution_id","degree_id","academic_year","period"),
	CONSTRAINT "saved_offer_distinct_institutions" CHECK ("mobility"."saved_offer"."origin_institution_id" <> "mobility"."saved_offer"."destination_institution_id"),
	CONSTRAINT "saved_offer_site" CHECK ("mobility"."saved_offer"."site_type" IN ('campus','centre')),
	CONSTRAINT "saved_offer_period" CHECK ("mobility"."saved_offer"."period" IN ('S1','S2')),
	CONSTRAINT "saved_offer_revision" CHECK ("mobility"."saved_offer"."revision" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "saved_offer_year" CHECK (CASE WHEN "mobility"."saved_offer"."academic_year" ~ '^[1-9][0-9]{3}-[0-9]{2}$'
      THEN (left("mobility"."saved_offer"."academic_year",4)::integer + 1) % 100 = right("mobility"."saved_offer"."academic_year",2)::integer
      ELSE false END)
);
