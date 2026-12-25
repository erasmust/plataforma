import type { EntryKind } from "@ea/institutions";
import type { StudyPlanValidityMode } from "../plan-validity";

export const institutionsPath = "/equipo/instituciones";
export const manageInstitutions = "team.institutions.manage" as const;

export const sections = {
  institution: "",
  centre: "centros",
  degree: "titulaciones",
  studyPlan: "planes",
  planCohort: "cohortes",
  vocabularyTerm: "vocabulario",
} satisfies Record<EntryKind, string>;

export const entryKinds = Object.keys(sections) as EntryKind[];

export function sectionPath(kind: EntryKind) {
  return sections[kind]
    ? `${institutionsPath}/${sections[kind]}`
    : institutionsPath;
}

type Field = {
  name: keyof typeof import("../../../../messages/es.json")["InstitutionFields"];
  type?: "url" | "date" | "quote";
  relation?: EntryKind;
  optional?: boolean;
  fixed?: boolean;
};

const institutionField = {
  name: "institutionId",
  relation: "institution",
  fixed: true,
} as const;
const validity = [
  { name: "validFrom", type: "date" },
  { name: "validUntil", type: "date", optional: true },
] as const;

export const studyPlanValidityFields = [
  "validFrom",
  "validUntil",
  "validAcademicYear",
] as const;

export type StudyPlanValidityField = (typeof studyPlanValidityFields)[number];

export const fields: Record<EntryKind, readonly Field[]> = {
  institution: [
    { name: "code" },
    { name: "name" },
    { name: "country" },
    { name: "website", type: "url" },
    { name: "erasmusCode", optional: true },
  ],
  centre: [institutionField, { name: "name" }],
  degree: [
    institutionField,
    { name: "centreId", relation: "centre", optional: true },
    { name: "name" },
    { name: "level" },
  ],
  studyPlan: [
    { name: "degreeId", relation: "degree", fixed: true },
    { name: "code" },
    ...validity,
    { name: "validAcademicYear" },
  ],
  planCohort: [
    { name: "studyPlanId", relation: "studyPlan" },
    { name: "academicYear" },
  ],
  vocabularyTerm: [
    institutionField,
    { name: "key" },
    { name: "label" },
    { name: "scope" },
    ...validity,
  ],
};

export const sourceFields = [
  { name: "sourceUrl", type: "url" },
  { name: "sourceQuote", type: "quote" },
] as const satisfies readonly Field[];

export function formFields(kind: EntryKind): readonly Field[] {
  return [...fields[kind], ...sourceFields];
}

export function visibleFormFields(
  kind: EntryKind,
  validityMode: StudyPlanValidityMode = "dates",
): readonly Field[] {
  const allFields = formFields(kind);
  if (kind !== "studyPlan") return allFields;
  if (validityMode === "academicYear") {
    return allFields.filter(
      ({ name }) => name !== "validFrom" && name !== "validUntil",
    );
  }
  return allFields.filter(({ name }) => name !== "validAcademicYear");
}

export type EntryOption = {
  id: string;
  label: string;
  institutionId?: string | null;
  degreeId?: string | null;
};

export type EntryOptions = Partial<Record<EntryKind, EntryOption[]>>;
