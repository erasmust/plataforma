import { recordAuditEvent } from "@ea/audit";
import { type Db, type DbTransaction, getDb } from "@ea/db";
import { and, asc, eq, getTableName, inArray } from "drizzle-orm";
import type {
  AnyPgColumn,
  PgInsertValue,
  PgTable,
  PgUpdateSetSource,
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

type TableWithId = PgTable & {
  id: AnyPgColumn<{ data: string; notNull: true }>;
};

function insert<T extends TableWithId>(
  tx: DbTransaction,
  table: T,
  values: PgInsertValue<T>,
) {
  return tx.insert(table).values(values).returning({ id: table.id });
}

function update<T extends TableWithId>(
  tx: DbTransaction,
  table: T,
  id: string,
  values: PgUpdateSetSource<T>,
) {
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
  return registry(table, schema, (tx, id, values) =>
    id === null
      ? insert(tx, table, values)
      : update(tx, table, id, changes(values)),
  );
}

function registry<T extends TableWithId, V>(
  table: T,
  schema: z.ZodType<V>,
  persist: (
    tx: DbTransaction,
    id: string | null,
    values: V,
  ) => PromiseLike<{ id: string }[]>,
) {
  return {
    subjectType: getTableName(table),
    parse: (input: unknown) => {
      const result = schema.safeParse(input);
      if (!result.success) return null;
      return (tx: DbTransaction, id: string | null) =>
        persist(tx, id, result.data);
    },
  };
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
    async (tx, id, values) => {
      if (id === null) return insert(tx, studyPlan, values);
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
    async (tx, id, values) => {
      if (id !== null) return update(tx, planCohort, id, values);
      const [plan] = await tx
        .select({ degreeId: studyPlan.degreeId })
        .from(studyPlan)
        .where(eq(studyPlan.id, values.studyPlanId));
      if (!plan) return [];
      return insert(tx, planCohort, { ...values, degreeId: plan.degreeId });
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
    .select({ id: centre.id, institutionId: centre.institutionId })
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

/** The caller must authorize the global team action before calling this API. */
export async function saveEntry(
  kind: EntryKind,
  id: string | null,
  input: unknown,
  actorUserId: string,
): Promise<SaveResult> {
  const entry = entries[kind];
  const persist = entry.parse(input);
  if (!persist || (id !== null && !entryId.safeParse(id).success)) {
    return { ok: false, error: "invalid" };
  }

  try {
    return await getDb().transaction(async (tx) => {
      const [saved] = await persist(tx, id);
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
