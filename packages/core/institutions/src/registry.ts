import { createHash } from "node:crypto";
import { recordAuditEvent } from "@ea/audit";
import { type Db, type DbTransaction, getDb } from "@ea/db";
import {
  and,
  asc,
  eq,
  getTableName,
  inArray,
  notExists,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import {
  type AnyPgColumn,
  alias,
  type PgInsertValue,
  type PgTable,
  type PgUpdateSetSource,
} from "drizzle-orm/pg-core";
import type { z } from "zod";
import {
  centre,
  degree,
  institution,
  planCohort,
  studyPlan,
  vocabularyTerm,
} from "./schema.ts";
import { entryId, entryInput } from "./validation.ts";

export type EntryKind = keyof typeof entryInput;
export type EntryRecord = { id: string } & Record<string, string | null>;
export type SaveResult =
  | { ok: true; id: string }
  | { ok: false; error: "invalid" | "reference" | "conflict" | "missing" };

type SaveEntryOptions = {
  /** Identifier reserved by a form, so that sending it twice adds one record. */
  newId?: string;
  /** `entryRevision` of the values that the editor has read. */
  expectedRevision?: string | undefined;
};

/** Editing a record that keeps no versions requires the marker of what was read. */
type SaveEntryArguments<Kind extends EntryKind, Id extends string | null> = [
  Id,
] extends [null]
  ? [options?: Pick<SaveEntryOptions, "newId">]
  : [Kind] extends ["studyPlan"]
    ? [options?: Pick<SaveEntryOptions, "newId">]
    : [Id] extends [string]
      ? [options: { expectedRevision: string }]
      : [options: SaveEntryOptions & { expectedRevision: string | undefined }];

type TableWithId = PgTable & {
  id: AnyPgColumn<{ data: string; notNull: true }>;
};

function insert<T extends TableWithId>(
  tx: DbTransaction,
  table: T,
  values: PgInsertValue<T>,
  newId?: string,
) {
  return tx
    .insert(table)
    .values(newId === undefined ? values : { ...values, id: newId })
    .returning({ id: table.id });
}

/**
 * Opaque marker of the values an editor has read. The registry tables keep no
 * version or modification time, so the marker is a digest of the whole row.
 */
export function entryRevision(record: EntryRecord): string {
  const values = Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

/** The row changed after the editor read it. Rolls the transaction back. */
class OutdatedEntryError extends Error {
  override name = "OutdatedEntryError";
}

async function update<T extends TableWithId>(
  tx: DbTransaction,
  table: T,
  id: string,
  values: PgUpdateSetSource<T>,
  expectedRevision: string | undefined,
) {
  const [current] = await tx
    .select()
    .from(table as PgTable)
    .where(eq(table.id, id))
    .for("update");
  if (!current) return [];
  if (entryRevision(current as EntryRecord) !== expectedRevision)
    throw new OutdatedEntryError();
  return tx
    .update(table)
    .set(values)
    .where(eq(table.id, id))
    .returning({ id: table.id });
}

function mutable<T extends TableWithId, V extends PgInsertValue<T>>(
  table: T,
  schema: z.ZodType<V>,
  changes: (values: V) => PgUpdateSetSource<T>,
) {
  return registry(table, schema, (tx, id, values, options) =>
    id === null
      ? insert(tx, table, values, options.newId)
      : update(tx, table, id, changes(values), options.expectedRevision),
  );
}

function registry<T extends TableWithId, V>(
  table: T,
  schema: z.ZodType<V>,
  persist: (
    tx: DbTransaction,
    id: string | null,
    values: V,
    options: SaveEntryOptions,
  ) => PromiseLike<{ id: string }[]>,
) {
  return {
    subjectType: getTableName(table),
    parse: (input: unknown) => {
      const result = schema.safeParse(input);
      if (!result.success) return null;
      return (
        tx: DbTransaction,
        id: string | null,
        options: SaveEntryOptions,
      ) => persist(tx, id, result.data, options);
    },
  };
}

function studyPlanVersionLock(id: string | SQLWrapper) {
  return sql`hashtextextended('institutions.study_plan:' || ${id}::uuid::text, 0)`;
}

export type CurrentStudyPlanRecord = {
  id: string;
  institutionId: string;
  institutionWebsite: string;
  institutionCode: string;
  institutionName: string;
  degreeName: string;
  centreId: string | null;
  centreName: string | null;
  degreeId: string;
  code: string;
  previousId: string | null;
  validFrom: string | null;
  validUntil: string | null;
  validAcademicYear: string | null;
  sourceUrl: string;
  sourceQuote: string;
};

/**
 * Acquires shared transactional advisory locks in canonical UUID order for
 * `planIds` and then, in a subsequent query so READ COMMITTED observes any
 * successor committed while waiting, returns the plans that remain current
 * (no successor), including their institution, validity precision, and
 * literal source evidence. Compatible with `ea_app` (no UPDATE privilege on
 * `institutions.study_plan` required). Callers must run inside a READ
 * COMMITTED transaction and keep the transaction open until publication
 * commits.
 */
export async function lockCurrentStudyPlans(
  planIds: readonly string[],
  tx: DbTransaction,
): Promise<CurrentStudyPlanRecord[]> {
  const canonicalIds = [
    ...new Set(
      planIds
        .filter((id) => entryId.safeParse(id).success)
        .map((id) => id.toLowerCase()),
    ),
  ].sort();
  if (canonicalIds.length === 0) return [];

  for (const canonicalId of canonicalIds) {
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(${studyPlanVersionLock(canonicalId)})`,
    );
  }

  // Separate statement after acquiring all shared locks so READ COMMITTED
  // takes a fresh snapshot after any concurrent successor commit.
  const successor = alias(studyPlan, "successor");
  return tx
    .select({
      id: studyPlan.id,
      institutionId: degree.institutionId,
      institutionWebsite: institution.website,
      institutionCode: institution.code,
      institutionName: institution.name,
      degreeName: degree.name,
      centreId: degree.centreId,
      centreName: centre.name,
      degreeId: studyPlan.degreeId,
      code: studyPlan.code,
      previousId: studyPlan.previousId,
      validFrom: studyPlan.validFrom,
      validUntil: studyPlan.validUntil,
      validAcademicYear: studyPlan.validAcademicYear,
      sourceUrl: studyPlan.sourceUrl,
      sourceQuote: studyPlan.sourceQuote,
    })
    .from(studyPlan)
    .innerJoin(degree, eq(studyPlan.degreeId, degree.id))
    .innerJoin(institution, eq(degree.institutionId, institution.id))
    .leftJoin(centre, eq(degree.centreId, centre.id))
    .where(
      and(
        inArray(studyPlan.id, canonicalIds),
        notExists(
          tx
            .select({ id: successor.id })
            .from(successor)
            .where(eq(successor.previousId, studyPlan.id)),
        ),
      ),
    )
    .orderBy(asc(studyPlan.id));
}

/**
 * Single-plan variant of `lockCurrentStudyPlans` for #457 publication checks.
 * Returns `null` when `planId` is invalid, missing, or already superseded.
 */
export async function lockCurrentStudyPlan(
  planId: string,
  tx: DbTransaction,
): Promise<CurrentStudyPlanRecord | null> {
  const [plan] = await lockCurrentStudyPlans([planId], tx);
  return plan ?? null;
}

const entries = {
  institution: mutable(institution, entryInput.institution, (values) => values),
  centre: mutable(
    centre,
    entryInput.centre,
    ({ name, sourceUrl, sourceQuote }) => ({ name, sourceUrl, sourceQuote }),
  ),
  degree: mutable(
    degree,
    entryInput.degree,
    ({ centreId, name, level, sourceUrl, sourceQuote }) => ({
      centreId,
      name,
      level,
      sourceUrl,
      sourceQuote,
    }),
  ),
  studyPlan: registry(
    studyPlan,
    entryInput.studyPlan,
    async (tx, id, values, { newId }) => {
      if (id === null) return insert(tx, studyPlan, values, newId);
      await tx.execute(
        sql`select pg_advisory_xact_lock(${studyPlanVersionLock(id)})`,
      );
      const [existing] = await tx
        .select({ degreeId: studyPlan.degreeId })
        .from(studyPlan)
        .where(eq(studyPlan.id, id));
      if (!existing) return [];
      return insert(tx, studyPlan, {
        ...values,
        degreeId: existing.degreeId,
        previousId: id,
      });
    },
  ),
  planCohort: registry(
    planCohort,
    entryInput.planCohort,
    async (tx, id, values, options) => {
      if (id !== null)
        return update(tx, planCohort, id, values, options.expectedRevision);
      const [plan] = await tx
        .select({ degreeId: studyPlan.degreeId })
        .from(studyPlan)
        .where(eq(studyPlan.id, values.studyPlanId));
      if (!plan) return [];
      return insert(
        tx,
        planCohort,
        { ...values, degreeId: plan.degreeId },
        options.newId,
      );
    },
  ),
  vocabularyTerm: mutable(
    vocabularyTerm,
    entryInput.vocabularyTerm,
    ({ institutionId: _institutionId, ...values }) => values,
  ),
};

const tables = {
  institution,
  centre,
  degree,
  studyPlan,
  planCohort,
  vocabularyTerm,
};

export async function listEntries(kind: EntryKind): Promise<EntryRecord[]> {
  const table = tables[kind];
  return getDb().select().from(table).orderBy(asc(table.id));
}

export type InstitutionSnapshotRecord = typeof institution.$inferSelect;

/**
 * Fetches curated institution records by ID for cross-module snapshots
 * (ADR-014: keeps `institutions.institution` private to this module).
 */
export async function listInstitutionsByIds(
  ids: readonly string[],
  executor: Db | DbTransaction = getDb(),
): Promise<InstitutionSnapshotRecord[]> {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) return [];
  return executor
    .select()
    .from(institution)
    .where(inArray(institution.id, uniqueIds))
    .orderBy(asc(institution.id));
}

export async function listCentresByIds(
  ids: readonly string[],
  executor: Db | DbTransaction = getDb(),
) {
  if (ids.length === 0) return [];
  return executor
    .select({
      id: centre.id,
      institutionId: centre.institutionId,
      name: centre.name,
    })
    .from(centre)
    .where(inArray(centre.id, [...new Set(ids)]));
}

export async function institutionExists(
  id: string,
  tx: DbTransaction,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: institution.id })
    .from(institution)
    .where(eq(institution.id, id));
  return row !== undefined;
}

export async function getStudyPlanInstitutionId(
  planId: string,
  tx: DbTransaction,
): Promise<string | null> {
  const [row] = await tx
    .select({ institutionId: degree.institutionId })
    .from(studyPlan)
    .innerJoin(degree, eq(studyPlan.degreeId, degree.id))
    .where(eq(studyPlan.id, planId));
  return row?.institutionId ?? null;
}

/** Resolves the optional centre associated with an institution's degree. */
export async function getDegreeCentreId(
  institutionId: string,
  degreeId: string,
  executor: Db | DbTransaction = getDb(),
): Promise<string | null> {
  const [row] = await executor
    .select({ centreId: degree.centreId })
    .from(degree)
    .where(
      and(eq(degree.id, degreeId), eq(degree.institutionId, institutionId)),
    );
  return row?.centreId ?? null;
}

export type AcademicSelectionInput = {
  institutionId: string;
  degreeId: string;
  studyPlanId: string | null;
  planCohortId: string | null;
};

export type ResolvedAcademicSelection =
  | {
      valid: true;
      institutionId: string;
      degreeId: string;
      studyPlanId: string | null;
      planCohortId: string | null;
    }
  | { valid: false };

/**
 * Verifies that a student's academic selection (institution -> degree ->
 * optional study plan and/or plan cohort) is relationally coherent in
 * `institutions`, resolving `studyPlanId` from `planCohortId` when omitted.
 */
export async function resolveAcademicSelection(
  input: AcademicSelectionInput,
  executor: Db | DbTransaction = getDb(),
): Promise<ResolvedAcademicSelection> {
  const [deg] = await executor
    .select({ id: degree.id })
    .from(degree)
    .where(
      and(
        eq(degree.id, input.degreeId),
        eq(degree.institutionId, input.institutionId),
      ),
    );
  if (!deg) return { valid: false };

  let studyPlanId = input.studyPlanId;
  const planCohortId = input.planCohortId;

  if (planCohortId !== null) {
    const [cohort] = await executor
      .select({
        studyPlanId: planCohort.studyPlanId,
        degreeId: planCohort.degreeId,
      })
      .from(planCohort)
      .where(
        and(
          eq(planCohort.id, planCohortId),
          eq(planCohort.degreeId, input.degreeId),
        ),
      );
    if (!cohort) return { valid: false };
    if (studyPlanId !== null && studyPlanId !== cohort.studyPlanId) {
      return { valid: false };
    }
    studyPlanId = cohort.studyPlanId;
  } else if (studyPlanId !== null) {
    const [plan] = await executor
      .select({ id: studyPlan.id })
      .from(studyPlan)
      .where(
        and(
          eq(studyPlan.id, studyPlanId),
          eq(studyPlan.degreeId, input.degreeId),
        ),
      );
    if (!plan) return { valid: false };
  }

  return {
    valid: true,
    institutionId: input.institutionId,
    degreeId: input.degreeId,
    studyPlanId,
    planCohortId,
  };
}

/**
 * The caller must authorize the global team action before calling this API.
 *
 * To edit a record, pass the `entryRevision` of the values that were read. An
 * absent or outdated marker returns `conflict` and changes nothing. Study plans
 * do not need it: every edit adds a version and a second successor conflicts.
 * A form that creates a record can reserve its `newId`: repeating the request
 * after losing the answer returns `conflict` instead of adding a copy.
 */
export async function saveEntry<
  Kind extends EntryKind,
  Id extends string | null,
>(
  kind: Kind,
  id: Id,
  input: unknown,
  actorUserId: string,
  ...rest: SaveEntryArguments<Kind, Id>
): Promise<SaveResult> {
  const options: SaveEntryOptions = rest[0] ?? {};
  const entry = entries[kind];
  const persist = entry.parse(input);
  if (
    !persist ||
    [id, options.newId].some(
      (value) => value != null && !entryId.safeParse(value).success,
    )
  ) {
    return { ok: false, error: "invalid" };
  }

  try {
    return await getDb().transaction(async (tx) => {
      const [saved] = await persist(tx, id, options);
      if (!saved)
        return { ok: false, error: id === null ? "reference" : "missing" };
      await recordAuditEvent(
        {
          actorUserId,
          action: id === null ? "institutions.created" : "institutions.updated",
          subjectType: entry.subjectType,
          subjectId: saved.id,
        },
        tx,
      );
      return { ok: true, id: saved.id };
    });
  } catch (error) {
    if (error instanceof OutdatedEntryError)
      return { ok: false, error: "conflict" };
    if (
      error instanceof Error &&
      error.cause &&
      typeof error.cause === "object" &&
      "code" in error.cause
    ) {
      if (error.cause.code === "23503")
        return { ok: false, error: "reference" };
      if (error.cause.code === "23505") return { ok: false, error: "conflict" };
    }
    throw error;
  }
}
