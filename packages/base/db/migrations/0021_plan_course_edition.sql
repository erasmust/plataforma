CREATE TABLE "catalog"."plan_course_edition" (
	"study_plan_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"academic_year" text NOT NULL,
	"edition_id" uuid NOT NULL,
	"extraction_id" uuid NOT NULL,
	CONSTRAINT "plan_course_edition_study_plan_id_edition_id_pk" PRIMARY KEY("study_plan_id","edition_id")
);
--> statement-breakpoint
ALTER TABLE "catalog"."plan_course_edition" ADD CONSTRAINT "plan_course_edition_membership_fk" FOREIGN KEY ("study_plan_id","course_id") REFERENCES "catalog"."plan_course"("study_plan_id","course_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."plan_course_edition" ADD CONSTRAINT "plan_course_edition_edition_fk" FOREIGN KEY ("course_id","academic_year","edition_id") REFERENCES "catalog"."course_edition"("course_id","academic_year","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_course_edition_edition_idx" ON "catalog"."plan_course_edition" USING btree ("edition_id");