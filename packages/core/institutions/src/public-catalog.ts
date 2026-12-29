import { type Db, type DbTransaction, getDb } from "@ea/db";
import { and, asc, count, eq, notExists } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { degree, institution, studyPlan } from "./schema.ts";
import { entryId } from "./validation.ts";

const institutionFields = { id: institution.id, name: institution.name };
const degreeFields = { id: degree.id, name: degree.name };

export type StudyPlanLabelRecord = {
  id: string;
  code: string;
  validFrom: string | null;
  validUntil: string | null;
  validAcademicYear: string | null;
  degreeName: string;
  institutionId: string;
};

/** Includes every version since plan-course membership is version-specific. */
export function listStudyPlanLabels(
  institutionId?: string,
  db: Db | DbTransaction = getDb(),
) {
  return db
    .select({
      id: studyPlan.id,
      code: studyPlan.code,
      validFrom: studyPlan.validFrom,
      validUntil: studyPlan.validUntil,
      validAcademicYear: studyPlan.validAcademicYear,
      degreeName: degree.name,
      institutionId: degree.institutionId,
    })
    .from(studyPlan)
    .innerJoin(degree, eq(studyPlan.degreeId, degree.id))
    .where(institutionId ? eq(degree.institutionId, institutionId) : undefined)
    .orderBy(
      asc(degree.name),
      asc(studyPlan.code),
      asc(studyPlan.validFrom),
      asc(studyPlan.validAcademicYear),
      asc(studyPlan.id),
    );
}

export async function listPublicInstitutions() {
  return getDb()
    .select({ ...institutionFields, country: institution.country })
    .from(institution)
    .orderBy(asc(institution.name), asc(institution.id));
}

export async function listPublicInstitutionsWithDegreeCount() {
  return getDb()
    .select({ ...institutionFields, degreeCount: count(degree.id) })
    .from(institution)
    .leftJoin(degree, eq(degree.institutionId, institution.id))
    .groupBy(institution.id, institution.name)
    .orderBy(asc(institution.name), asc(institution.id));
}

export async function getPublicInstitution(institutionId: string) {
  if (!entryId.safeParse(institutionId).success) return null;
  const db = getDb();
  const [record] = await db
    .select(institutionFields)
    .from(institution)
    .where(eq(institution.id, institutionId));
  if (!record) return null;

  const degrees = await db
    .select(degreeFields)
    .from(degree)
    .where(eq(degree.institutionId, record.id))
    .orderBy(asc(degree.name), asc(degree.id));
  return { ...record, degrees };
}

export async function getPublicDegree(institutionId: string, degreeId: string) {
  if (![institutionId, degreeId].every((id) => entryId.safeParse(id).success)) {
    return null;
  }
  const db = getDb();
  const [record] = await db
    .select({ ...degreeFields, institution: institutionFields })
    .from(degree)
    .innerJoin(institution, eq(degree.institutionId, institution.id))
    .where(
      and(eq(degree.id, degreeId), eq(degree.institutionId, institutionId)),
    );
  if (!record) return null;

  const successor = alias(studyPlan, "successor");
  const plans = await db
    .select({ id: studyPlan.id, code: studyPlan.code })
    .from(studyPlan)
    .where(
      and(
        eq(studyPlan.degreeId, record.id),
        notExists(
          db
            .select({ id: successor.id })
            .from(successor)
            .where(eq(successor.previousId, studyPlan.id)),
        ),
      ),
    )
    .orderBy(asc(studyPlan.code), asc(studyPlan.id));
  return { ...record, plans };
}

/**
 * Returns the IDs of current (non-superseded) study plans belonging to
 * `(institutionId, degreeId)`. Returns `[]` if the degree does not exist
 * under that institution or has no curated study plans yet.
 */
export async function listCurrentStudyPlanIdsForDegree(
  institutionId: string,
  degreeId: string,
  executor: Db | DbTransaction = getDb(),
): Promise<string[]> {
  if (![institutionId, degreeId].every((id) => entryId.safeParse(id).success)) {
    return [];
  }
  const successor = alias(studyPlan, "successor");
  const rows = await executor
    .select({ id: studyPlan.id })
    .from(studyPlan)
    .innerJoin(degree, eq(studyPlan.degreeId, degree.id))
    .where(
      and(
        eq(degree.id, degreeId),
        eq(degree.institutionId, institutionId),
        notExists(
          executor
            .select({ id: successor.id })
            .from(successor)
            .where(eq(successor.previousId, studyPlan.id)),
        ),
      ),
    )
    .orderBy(asc(studyPlan.code), asc(studyPlan.id));
  return rows.map((row) => row.id);
}
