import {
  getDegreeCentreId,
  listCentresByIds,
  listInstitutionsByIds,
  listPublishedRulesForInstitution,
} from "@ea/institutions";
import type { MobilityPeriod, StudentContextRecord } from "@ea/mobility";
import {
  balanceNote,
  type ChangeStudent,
} from "../imprevistos/_fallback/change-notes";
import { BALANCE_NOTES } from "../imprevistos/_fallback/change-notes.data";

/** What is asked of the agreement of one student, by scope and with a source. */
export async function agreementRules(
  context: StudentContextRecord,
  draft: { period: MobilityPeriod; academicYear: string | null } | null,
) {
  const [rules, centreId, institutions] = await Promise.all([
    listPublishedRulesForInstitution(context.institutionId),
    getDegreeCentreId(context.institutionId, context.degreeId),
    listInstitutionsByIds([context.institutionId]),
  ]);
  const centres = centreId ? await listCentresByIds([centreId]) : [];
  const student: ChangeStudent = {
    erasmusCode: institutions[0]?.erasmusCode ?? null,
    centre: centres[0]?.name ?? null,
    academicYear: draft?.academicYear ?? context.academicYear,
    period: draft?.period ?? context.period,
  };
  return {
    rules,
    centreId,
    student,
    balance: balanceNote(BALANCE_NOTES, student),
  };
}
