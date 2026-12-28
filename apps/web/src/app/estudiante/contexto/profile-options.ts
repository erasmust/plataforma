import { listEntries } from "@ea/institutions";
import type {
  ContextDegreeOption,
  ContextInstitutionOption,
  ContextPlanCohortOption,
  ContextStudyPlanOption,
} from "./profile-model";

export type ProfileOptions = {
  institutions: ContextInstitutionOption[];
  degrees: ContextDegreeOption[];
  studyPlans: ContextStudyPlanOption[];
  planCohorts: ContextPlanCohortOption[];
};

/** Everything the catalogue offers to describe a student's studies. */
export async function loadProfileOptions(): Promise<ProfileOptions> {
  const [institutionRows, degreeRows, studyPlanRows, planCohortRows] =
    await Promise.all([
      listEntries("institution"),
      listEntries("degree"),
      listEntries("studyPlan"),
      listEntries("planCohort"),
    ]);

  const institutions = institutionRows
    .map((row) => ({
      id: row.id,
      code: String(row.code ?? ""),
      name: String(row.name ?? ""),
    }))
    .filter((row) => row.name.length > 0)
    .sort((left, right) => left.name.localeCompare(right.name, "es"));

  const degrees = degreeRows
    .map((row) => ({
      id: row.id,
      institutionId: String(row.institutionId ?? ""),
      name: String(row.name ?? ""),
    }))
    .filter((row) => row.institutionId.length > 0 && row.name.length > 0)
    .sort((left, right) => left.name.localeCompare(right.name, "es"));

  const studyPlans = studyPlanRows
    .map((row) => ({
      id: row.id,
      degreeId: String(row.degreeId ?? ""),
      code: String(row.code ?? ""),
    }))
    .filter((row) => row.degreeId.length > 0 && row.code.length > 0)
    .sort((left, right) => left.code.localeCompare(right.code, "es"));

  const planCohorts = planCohortRows
    .map((row) => ({
      id: row.id,
      degreeId: String(row.degreeId ?? ""),
      studyPlanId: String(row.studyPlanId ?? ""),
      academicYear: String(row.academicYear ?? ""),
    }))
    .filter(
      (row) =>
        row.degreeId.length > 0 &&
        row.studyPlanId.length > 0 &&
        row.academicYear.length > 0,
    )
    .sort((left, right) =>
      right.academicYear.localeCompare(left.academicYear, "es"),
    );

  return { institutions, degrees, studyPlans, planCohorts };
}

export function currentMadridYear(now: Date): number {
  const formatted = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
  }).format(now);
  const parsed = Number(formatted);
  return Number.isFinite(parsed) && parsed >= 2000
    ? parsed
    : now.getUTCFullYear();
}
