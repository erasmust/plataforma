import type { AnalysisEditionInput, AnalysisFragmentInput } from "@ea/engine";
import type { SemesterInput } from "./semester";
import { rankSemesters, type SemesterAssessment } from "./semester-ranking";

const placement = {
  offerId: "offer",
  campusId: "north",
  destinationInstitutionId: "away",
  academicYear: "2026-27",
};
const scope = {
  institutionId: "home",
  centreId: null,
  degreeId: "degree",
  studyPlanId: null,
};

export function edition(n: number): AnalysisEditionInput {
  return {
    editionId: `10000000-0000-4000-8000-00000000000${n}`,
    code: `DB${n}`,
    courseId: `course-${n}`,
    institutionId: n === 1 ? "home" : "away",
    academicYear: placement.academicYear,
    title: "SQL",
    contents: "Relational calculus and SQL joins.",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodNormalized: "S1",
    periodRaw: "S1",
    languages: ["en"],
    learningOutcomes: null,
    extractionId: `20000000-0000-4000-8000-00000000000${n}`,
    fieldFragmentRefs: {
      contents: [`30000000-0000-4000-8000-00000000000${n}`],
    },
    sourceUrl: `https://example.org/guide/${n}`,
  };
}

export const common = {
  ...scope,
  previousId: null,
  status: "published" as const,
  validFrom: "2026-01-01",
  validUntil: null,
  sourceUrl: "https://example.org/rules",
};
const origin = edition(1);
const destinations = [edition(2), edition(3)];
export const input: SemesterInput = {
  placement,
  scope,
  selectedOriginCourseIds: [origin.courseId],
  originEditions: [origin],
  destinationEditions: destinations,
  mobilityPeriod: "S1",
  studentLanguages: ["en"],
  asOf: "2026-09-10",
  links: destinations.map(({ editionId }) => ({
    ...placement,
    editionId,
    period: "S1",
    sourceQuote: "SQL at North in S1.",
    sourceUrl: "https://example.org/offer",
  })),
  rules: [
    {
      ...common,
      id: "language",
      type: "language",
      params: { evidence: "declared_or_accredited", match: "any" },
      sourceQuote: "Teaching language must be declared.",
    },
    {
      ...common,
      id: "period",
      type: "period",
      params: { compatible: { S1: ["S1"] } },
      sourceQuote: "Only S1 for S1.",
    },
    {
      ...common,
      id: "credits",
      type: "block_credits",
      params: { system: "ECTS", tolerance: "0" },
      sourceQuote: "Equal ECTS.",
    },
  ],
};

export function simulate(selection: SemesterInput = input) {
  const editions = [
    ...selection.originEditions,
    ...selection.destinationEditions,
  ];
  const fragments: AnalysisFragmentInput[] = editions.map((e) => ({
    id: e.fieldFragmentRefs.contents?.[0] ?? "",
    field: "contents",
    extractionId: e.extractionId,
    text: e.contents ?? "",
    sourceUrl: e.sourceUrl,
  }));
  const assessments: SemesterAssessment[] = rankSemesters(
    selection,
    fragments,
    [],
  ).outside.map(({ key, combination }) => ({
    key,
    blocks: combination.blocks.map(
      ({ originCourseEditionIds, destinationCourseEditionIds }) => ({
        originCourseEditionIds,
        destinationCourseEditionIds,
        proposedStatus: "recomendada",
        claims: [...originCourseEditionIds, ...destinationCourseEditionIds].map(
          (id) => ({
            fragmentId:
              editions.find((e) => e.editionId === id)?.fieldFragmentRefs
                .contents?.[0] ?? "",
            quotedText: "SQL joins",
            rationale: "Ambos temarios incluyen consultas SQL.",
          }),
        ),
      }),
    ),
  }));
  return { fragments, assessments };
}
