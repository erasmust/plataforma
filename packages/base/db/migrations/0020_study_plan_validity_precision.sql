ALTER TABLE "institutions"."study_plan" ALTER COLUMN "valid_from" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "institutions"."study_plan" ADD COLUMN "valid_academic_year" text;--> statement-breakpoint
ALTER TABLE "institutions"."study_plan" ADD CONSTRAINT "study_plan_validity_precision" CHECK ((
        "institutions"."study_plan"."valid_from" IS NOT NULL
        AND "institutions"."study_plan"."valid_academic_year" IS NULL
        AND ("institutions"."study_plan"."valid_until" IS NULL OR "institutions"."study_plan"."valid_until" >= "institutions"."study_plan"."valid_from")
      ) OR (
        "institutions"."study_plan"."valid_from" IS NULL
        AND "institutions"."study_plan"."valid_until" IS NULL
        AND "institutions"."study_plan"."valid_academic_year" IS NOT NULL
        AND CASE
          WHEN "institutions"."study_plan"."valid_academic_year" ~ '^[1-9][0-9]{3}-[0-9]{2}$'
          THEN (left("institutions"."study_plan"."valid_academic_year", 4)::integer + 1) % 100 = right("institutions"."study_plan"."valid_academic_year", 2)::integer
          ELSE false
        END
      ));--> statement-breakpoint
-- Preserve pre-0020 historical rows (e.g. localhost or internationalized URLs
-- accepted by migration 0004) without rewriting them; NOT VALID enforces these
-- three evidence checks on every new INSERT and UPDATE going forward.
ALTER TABLE "institutions"."study_plan" ADD CONSTRAINT "study_plan_code_visible" CHECK ("institutions"."study_plan"."code" ~ '[^[:space:]\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\uFEFF]'
        AND "institutions"."study_plan"."code" !~ '[\u0001-\u001F\u007F-\u009F\u00A0\u00AD\u034F\u061C\u115F\u1160\u1680\u17B4\u17B5\u180E\u2000-\u200F\u2028-\u202F\u205F-\u206F\u2800\u3000\u3164\uFEFF\uFFA0]'
        AND char_length("institutions"."study_plan"."code") <= 80) NOT VALID;--> statement-breakpoint
ALTER TABLE "institutions"."study_plan" ADD CONSTRAINT "study_plan_source_url" CHECK ("institutions"."study_plan"."source_url" ~ '^[Hh][Tt][Tt][Pp][Ss]?://(([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?|((0|[1-9][0-9]?|1[0-9]{2}|2[0-4][0-9]|25[0-5])\.){3}(0|[1-9][0-9]?|1[0-9]{2}|2[0-4][0-9]|25[0-5]))(:([0-9]{1,4}|[0-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?([/?#][^\s\\]*)?$'
        AND "institutions"."study_plan"."source_url" !~ '[\u0001-\u001F\u007F-\u009F\u00A0\u00AD\u034F\u061C\u115F\u1160\u1680\u17B4\u17B5\u180E\u2000-\u200F\u2028-\u202F\u205F-\u206F\u2800\u3000\u3164\uFEFF\uFFA0]'
        AND char_length("institutions"."study_plan"."source_url") <= 2048) NOT VALID;--> statement-breakpoint
ALTER TABLE "institutions"."study_plan" ADD CONSTRAINT "study_plan_source_quote" CHECK ("institutions"."study_plan"."source_quote" ~ '[^[:space:]\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\uFEFF]'
        AND "institutions"."study_plan"."source_quote" !~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFEFF\uFFA0]'
        AND char_length("institutions"."study_plan"."source_quote") <= 4000) NOT VALID;