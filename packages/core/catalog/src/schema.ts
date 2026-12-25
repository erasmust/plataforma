import { sql } from "drizzle-orm";
import {
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { FieldFragmentRefs, Period } from "./validation.ts";

export const catalog = pgSchema("catalog");

export const course = catalog.table(
  "course",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    institutionId: uuid("institution_id").notNull(),
    code: text("code").notNull(),
    title: text("title").notNull(),
  },
  (table) => [unique().on(table.institutionId, table.code)],
);

export const courseEdition = catalog.table(
  "course_edition",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => course.id, { onDelete: "restrict" }),
    academicYear: text("academic_year").notNull(),
    creditsValue: numeric("credits_value").notNull(),
    creditsSystem: text("credits_system").notNull(),
    periodRaw: text("period_raw"),
    periodNormalized: text("period_normalized").$type<Period>().notNull(),
    languages: text("languages").array().notNull(),
    contents: text("contents"),
    learningOutcomes: text("learning_outcomes"),
    extractionId: uuid("extraction_id").notNull(),
    fieldFragmentRefs: jsonb("field_fragment_refs")
      .$type<FieldFragmentRefs>()
      .notNull(),
    status: text("status", { enum: ["draft", "published"] })
      .default("draft")
      .notNull(),
    supersedesEditionId: uuid("supersedes_edition_id").unique(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    publishedBy: text("published_by"),
  },
  (table) => [
    unique("course_edition_lineage_key").on(
      table.courseId,
      table.academicYear,
      table.id,
    ),
    foreignKey({
      name: "course_edition_predecessor_fk",
      columns: [table.courseId, table.academicYear, table.supersedesEditionId],
      foreignColumns: [table.courseId, table.academicYear, table.id],
    }).onDelete("restrict"),
    uniqueIndex("course_edition_published_root")
      .on(table.courseId, table.academicYear)
      .where(
        sql`${table.status} = 'published' AND ${table.supersedesEditionId} IS NULL`,
      ),
    check(
      "course_edition_academic_year",
      sql`CASE
        WHEN ${table.academicYear} ~ '^[1-9][0-9]{3}-[0-9]{2}$'
        THEN (left(${table.academicYear}, 4)::integer + 1) % 100 = right(${table.academicYear}, 2)::integer
        ELSE false END`,
    ),
    check(
      "course_edition_credits_positive",
      sql`${table.creditsValue} > 0 AND ${table.creditsValue} < 'Infinity'::numeric`,
    ),
    check(
      "course_edition_period",
      sql`${table.periodNormalized} IN ('S1', 'S2', 'anual', 'desconocido')`,
    ),
    check(
      "course_edition_refs_object",
      sql`jsonb_typeof(${table.fieldFragmentRefs}) = 'object'`,
    ),
    check(
      "course_edition_publication",
      sql`(${table.status} = 'draft' AND ${table.publishedAt} IS NULL
          AND ${table.publishedBy} IS NULL AND ${table.supersedesEditionId} IS NULL)
        OR (${table.status} = 'published' AND ${table.publishedAt} IS NOT NULL AND ${table.publishedBy} IS NOT NULL)`,
    ),
  ],
);

export const planCourse = catalog.table(
  "plan_course",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    studyPlanId: uuid("study_plan_id").notNull(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => course.id, { onDelete: "restrict" }),
    yearOfStudy: integer("year_of_study"),
    character: text("character"),
    creditsValue: numeric("credits_value"),
    creditsSystem: text("credits_system"),
  },
  (table) => [
    unique().on(table.studyPlanId, table.courseId),
    index("plan_course_course_idx").on(table.courseId),
    check("plan_course_year_positive", sql`${table.yearOfStudy} > 0`),
    check(
      "plan_course_credits",
      sql`(${table.creditsValue} IS NULL AND ${table.creditsSystem} IS NULL)
        OR (${table.creditsValue} IS NOT NULL AND ${table.creditsSystem} IS NOT NULL
          AND ${table.creditsValue} > 0 AND ${table.creditsValue} < 'Infinity'::numeric)`,
    ),
  ],
);

export const planCourseEdition = catalog.table(
  "plan_course_edition",
  {
    studyPlanId: uuid("study_plan_id").notNull(),
    courseId: uuid("course_id").notNull(),
    academicYear: text("academic_year").notNull(),
    editionId: uuid("edition_id").notNull(),
    // The review may reuse an edition published from a different extraction.
    extractionId: uuid("extraction_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.studyPlanId, table.editionId] }),
    foreignKey({
      name: "plan_course_edition_membership_fk",
      columns: [table.studyPlanId, table.courseId],
      foreignColumns: [planCourse.studyPlanId, planCourse.courseId],
    }).onDelete("restrict"),
    foreignKey({
      name: "plan_course_edition_edition_fk",
      columns: [table.courseId, table.academicYear, table.editionId],
      foreignColumns: [
        courseEdition.courseId,
        courseEdition.academicYear,
        courseEdition.id,
      ],
    }).onDelete("restrict"),
    index("plan_course_edition_edition_idx").on(table.editionId),
  ],
);

/**
 * Versioned, immutable syllabus embedding vectors stored per published course
 * edition and model version (I2-05a, ADR-020). Uses standard `double precision[]`
 * so retrieval works offline and deploys cleanly before Q-03 picks final
 * embedding dimensions / pgvector index configuration in I2-05b.
 */
export const courseEditionEmbedding = catalog.table(
  "course_edition_embedding",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    courseEditionId: uuid("course_edition_id")
      .notNull()
      .references(() => courseEdition.id, { onDelete: "restrict" }),
    modelVersion: text("model_version").notNull(),
    contentHash: text("content_hash").notNull(),
    dimensions: integer("dimensions").notNull(),
    embedding: doublePrecision("embedding").array().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("course_edition_embedding_edition_model_unique").on(
      table.courseEditionId,
      table.modelVersion,
    ),
    index("course_edition_embedding_model_idx").on(
      table.modelVersion,
      table.courseEditionId,
    ),
    check(
      "course_edition_embedding_model_non_blank",
      sql`btrim(${table.modelVersion}) <> ''`,
    ),
    check(
      "course_edition_embedding_hash_format",
      sql`${table.contentHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "course_edition_embedding_dimensions_positive",
      sql`${table.dimensions} > 0`,
    ),
    check(
      "course_edition_embedding_length_matches",
      sql`array_length(${table.embedding}, 1) = ${table.dimensions}`,
    ),
  ],
);
