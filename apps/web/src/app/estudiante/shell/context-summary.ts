import type { MobilityPeriod } from "@ea/mobility";
import { formatAcademicYear } from "../_home/hero";

/** What the sidebar shows about the student's academic context. */
export type StudentContextSummary = {
  institution: string;
  degree: string | null;
  degreePath: string | null;
  academicYear: string | null;
  period: MobilityPeriod;
  languages: string[];
};

type ContextInput = {
  institutionId: string;
  degreeId: string;
  academicYear: string | null;
  period: MobilityPeriod;
  languages: readonly string[];
};

type InstitutionInput = { id: string; code: string; name: string };
type DegreeInput = { id: string; name: string; institution: { id: string } };

/**
 * Builds the summary from records already authorised and read by the caller.
 * Uses the institution code (short) when there is one; never invents names.
 */
export function summarizeStudentContext(
  context: ContextInput,
  institution: InstitutionInput | undefined,
  degree: DegreeInput | null,
): StudentContextSummary | null {
  if (institution?.id !== context.institutionId) return null;
  const matches =
    degree?.id === context.degreeId &&
    degree.institution.id === institution.id &&
    degree.name.trim().length > 0;
  return {
    institution: institution.code || institution.name,
    degree: matches ? degree.name : null,
    degreePath: matches ? `/catalogo/${institution.id}/${degree.id}` : null,
    academicYear: context.academicYear
      ? formatAcademicYear(context.academicYear)
      : null,
    period: context.period,
    languages: [...context.languages],
  };
}
