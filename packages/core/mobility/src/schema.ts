import { sql } from "drizzle-orm";
import {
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
import {
  type MobilityPeriod,
  mobilityPeriods,
  type ProposalBlock,
  type ProposalDoubt,
  type ProposalSnapshot,
} from "./proposal-types.ts";

// Private to this module: never export from index.ts.
export const mobility = pgSchema("mobility");

export { type MobilityPeriod, mobilityPeriods };

/**
 * Private academic context selected by a student (I2-08).
 * Stores only selections (institution, degree, study plan/cohort, period,
 * languages and origin course identifiers); never transcripts, grades or files.
 * No cross-schema foreign keys (ADR-014).
 */
export const studentContext = mobility.table(
  "student_context",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id").notNull().unique(),
    institutionId: uuid("institution_id").notNull(),
    degreeId: uuid("degree_id").notNull(),
    studyPlanId: uuid("study_plan_id"),
    planCohortId: uuid("plan_cohort_id"),
    academicYear: text("academic_year"),
    period: text("period", { enum: mobilityPeriods }).notNull(),
    languages: text("languages").array().notNull().default(sql`'{}'::text[]`),
    originCourseIds: uuid("origin_course_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "student_context_period",
      sql`${table.period} IN ('S1', 'S2', 'anual', 'desconocido')`,
    ),
    check(
      "student_context_academic_year",
      sql`${table.academicYear} IS NULL OR (
        CASE
          WHEN ${table.academicYear} ~ '^[1-9][0-9]{3}-[0-9]{2}$'
          THEN (left(${table.academicYear}, 4)::integer + 1) % 100 = right(${table.academicYear}, 2)::integer
          ELSE false
        END
      )`,
    ),
    index("student_context_institution_idx").on(table.institutionId),
  ],
);

/**
 * Private list of destinations a student is considering (I3-03).
 * One entry per student and destination institution — never creates a separate
 * case/dossier per destination (DOMINIO lesson 5).
 * No cross-schema foreign keys (ADR-014).
 */
export const destinationInterest = mobility.table(
  "destination_interest",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id").notNull(),
    originInstitutionId: uuid("origin_institution_id").notNull(),
    destinationInstitutionId: uuid("destination_institution_id").notNull(),
    offerId: uuid("offer_id"),
    priority: integer("priority"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("destination_interest_user_destination_unique").on(
      table.userId,
      table.destinationInstitutionId,
    ),
    check(
      "destination_interest_distinct_institutions",
      sql`${table.originInstitutionId} <> ${table.destinationInstitutionId}`,
    ),
    check(
      "destination_interest_priority_positive",
      sql`${table.priority} IS NULL OR ${table.priority} > 0`,
    ),
    index("destination_interest_user_idx").on(table.userId),
    index("destination_interest_origin_institution_idx").on(
      table.originInstitutionId,
    ),
  ],
);

// M7-07. The original D39 reference survives edits and removal of the offer.
// No foreign keys to mutable catalog records or to other modules (ADR-014).
export const savedOffer = mobility.table(
  "saved_offer",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id").notNull(),
    offerId: uuid("offer_id").notNull(),
    destinationInstitutionId: uuid("destination_institution_id").notNull(),
    siteType: text("site_type", { enum: ["campus", "centre"] }).notNull(),
    siteId: uuid("site_id").notNull(),
    originInstitutionId: uuid("origin_institution_id").notNull(),
    degreeId: uuid("degree_id").notNull(),
    academicYear: text("academic_year").notNull(),
    period: text("period", { enum: ["S1", "S2"] }).notNull(),
    revision: text("revision").notNull(),
    // Both null for historical selections. Partial readers know only the base.
    deadlineBaseRevision: text("deadline_base_revision"),
    deadlineAssignmentsV1: text("deadline_assignments_v1"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    unique("saved_offer_owner_scope_unique").on(
      t.userId,
      t.offerId,
      t.destinationInstitutionId,
      t.siteType,
      t.siteId,
      t.originInstitutionId,
      t.degreeId,
      t.academicYear,
      t.period,
    ),
    check(
      "saved_offer_distinct_institutions",
      sql`${t.originInstitutionId} <> ${t.destinationInstitutionId}`,
    ),
    check("saved_offer_site", sql`${t.siteType} IN ('campus','centre')`),
    check("saved_offer_period", sql`${t.period} IN ('S1','S2')`),
    check("saved_offer_revision", sql`${t.revision} ~ '^[0-9a-f]{64}$'`),
    check(
      "saved_offer_deadline_evidence",
      sql`CASE WHEN ${t.deadlineAssignmentsV1} IS NULL
      THEN ${t.deadlineBaseRevision} IS NULL OR ${t.deadlineBaseRevision} = ${t.revision}
      ELSE ${t.deadlineBaseRevision} IS NOT NULL AND ${t.deadlineBaseRevision} ~ '^[0-9a-f]{64}$'
        AND ${t.deadlineAssignmentsV1} ~ '^[0-9a-f]{64}$' END`,
    ),
    check(
      "saved_offer_year",
      sql`CASE WHEN ${t.academicYear} ~ '^[1-9][0-9]{3}-[0-9]{2}$'
      THEN (left(${t.academicYear},4)::integer + 1) % 100 = right(${t.academicYear},2)::integer
      ELSE false END`,
    ),
  ],
);

/**
 * Private editable proposal draft per student and destination (I2-10).
 * Optimistic concurrency via monotonically increasing `revision >= 1`.
 * No cross-schema foreign keys (ADR-014).
 */
export const proposalDraft = mobility.table(
  "proposal_draft",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id").notNull(),
    originInstitutionId: uuid("origin_institution_id").notNull(),
    destinationInstitutionId: uuid("destination_institution_id").notNull(),
    academicYear: text("academic_year"),
    period: text("period", { enum: mobilityPeriods }).notNull(),
    title: text("title").notNull(),
    revision: integer("revision").notNull().default(1),
    blocks: jsonb("blocks")
      .$type<ProposalBlock[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    doubts: jsonb("doubts")
      .$type<ProposalDoubt[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("proposal_draft_user_destination_unique").on(
      table.userId,
      table.destinationInstitutionId,
    ),
    check(
      "proposal_draft_distinct_institutions",
      sql`${table.originInstitutionId} <> ${table.destinationInstitutionId}`,
    ),
    check(
      "proposal_draft_period",
      sql`${table.period} IN ('S1', 'S2', 'anual', 'desconocido')`,
    ),
    check(
      "proposal_draft_academic_year",
      sql`${table.academicYear} IS NULL OR (
        CASE
          WHEN ${table.academicYear} ~ '^[1-9][0-9]{3}-[0-9]{2}$'
          THEN (left(${table.academicYear}, 4)::integer + 1) % 100 = right(${table.academicYear}, 2)::integer
          ELSE false
        END
      )`,
    ),
    check(
      "proposal_draft_title_nonempty",
      sql`${table.title} ~ '[^[:space:]]' AND char_length(${table.title}) <= 200`,
    ),
    check("proposal_draft_revision_positive", sql`${table.revision} >= 1`),
    check(
      "proposal_draft_blocks_array",
      sql`jsonb_typeof(${table.blocks}) = 'array'`,
    ),
    check(
      "proposal_draft_doubts_array",
      sql`jsonb_typeof(${table.doubts}) = 'array'`,
    ),
    index("proposal_draft_user_idx").on(table.userId),
    index("proposal_draft_origin_institution_idx").on(
      table.originInstitutionId,
    ),
  ],
);

/**
 * Immutable saved proposal version (I2-10).
 * Protected against UPDATE, DELETE and TRUNCATE by the PostgreSQL trigger
 * `proposal_version_immutable`. `draft_id` intentionally has no FK so deleting
 * a draft never mutates an immutable saved version.
 * No cross-schema foreign keys (ADR-014).
 */
export const proposalVersion = mobility.table(
  "proposal_version",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    draftId: uuid("draft_id"),
    userId: text("user_id").notNull(),
    originInstitutionId: uuid("origin_institution_id").notNull(),
    destinationInstitutionId: uuid("destination_institution_id").notNull(),
    versionNumber: integer("version_number").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    snapshot: jsonb("snapshot").$type<ProposalSnapshot>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("proposal_version_user_idempotency_unique").on(
      table.userId,
      table.idempotencyKey,
    ),
    unique("proposal_version_user_destination_number_unique").on(
      table.userId,
      table.destinationInstitutionId,
      table.versionNumber,
    ),
    check(
      "proposal_version_distinct_institutions",
      sql`${table.originInstitutionId} <> ${table.destinationInstitutionId}`,
    ),
    check("proposal_version_number_positive", sql`${table.versionNumber} >= 1`),
    check(
      "proposal_version_idempotency_nonempty",
      sql`${table.idempotencyKey} ~ '[^[:space:]]' AND char_length(${table.idempotencyKey}) <= 200`,
    ),
    check(
      "proposal_version_snapshot_object",
      sql`jsonb_typeof(${table.snapshot}) = 'object'`,
    ),
    index("proposal_version_user_idx").on(table.userId),
    index("proposal_version_user_destination_idx").on(
      table.userId,
      table.destinationInstitutionId,
    ),
  ],
);

/**
 * Immutable record of a generated proposal export stored in `@ea/files` under
 * the `exports/` space (ADR-013, D18, D19).
 */
export const proposalExport = mobility.table(
  "proposal_export",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => proposalVersion.id, { onDelete: "restrict" }),
    userId: text("user_id").notNull(),
    originInstitutionId: uuid("origin_institution_id").notNull(),
    format: text("format", { enum: ["pdf"] })
      .notNull()
      .default("pdf"),
    fileKey: text("file_key").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("proposal_export_version_format_unique").on(
      table.versionId,
      table.format,
    ),
    check("proposal_export_format", sql`${table.format} = 'pdf'`),
    check(
      "proposal_export_file_key",
      sql`${table.fileKey} ~ '^exports/[0-9a-f]{64}$'`,
    ),
    check("proposal_export_size_positive", sql`${table.sizeBytes} > 0`),
    index("proposal_export_user_idx").on(table.userId),
  ],
);

/**
 * When the student last looked at their home (M6-08, «Desde tu última
 * visita»). One row per student and two instants, never a history of visits:
 * `last_seen_at` is the latest view of the home and `since_at` is when the
 * previous visit ended, which is what «new since your last visit» compares
 * against. Overwritten on every visit and deleted with the account (S-07).
 * No cross-schema foreign keys (ADR-014).
 */
export const homeVisit = mobility.table(
  "home_visit",
  {
    userId: text("user_id").primaryKey(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
    sinceAt: timestamp("since_at", { withTimezone: true }),
  },
  (table) => [
    check(
      "home_visit_since_before_last_seen",
      sql`${table.sinceAt} IS NULL OR ${table.sinceAt} <= ${table.lastSeenAt}`,
    ),
  ],
);
