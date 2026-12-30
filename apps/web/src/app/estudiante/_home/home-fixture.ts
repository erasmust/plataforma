import type { AnalysisDetailRecord } from "@ea/engine";
import type { ProposalBlock } from "@ea/mobility";
import { createTranslator } from "next-intl";
import messages from "../../../../messages/es.json";
import { buildStudentHome, type HomeSources } from "./build-home";
import { nextStepView } from "./hero";
import type { StudentHome } from "./types";

/** Synthetic data of the tests of the states of the home: one destination,
 * «Bolonia», and three chosen courses of 6 ECTS. */

export type Analysis = AnalysisDetailRecord;
export type Block = Analysis["blocks"][number];
export type Status = Block["status"];

export const COURSES = ["est", "red", "so"] as const;
export const SAVED_AT = new Date("2026-11-10T10:00:00Z");
export const ANALYSED_AT = new Date("2026-12-02T10:00:00Z");
export const DRAFTED_AT = new Date("2026-12-03T10:00:00Z");

export const edition = (courseId: string, creditsSystem = "ECTS") => ({
  editionId: `o-${courseId}`,
  courseId,
  code: courseId,
  title: `Asignatura ${courseId}`,
  creditsValue: "6",
  creditsSystem,
  extractionId: `x-${courseId}`,
});

export const block = (
  index: number,
  status: Status,
  courses: string[],
): Block => ({
  id: `b${index}`,
  analysisId: "a-bo",
  blockIndex: index,
  originCourseEditionIds: courses.map((c) => `o-${c}`),
  destinationCourseEditionIds: [`d-${index}`],
  status,
  originCreditsTotal: String(6 * courses.length),
  destinationCreditsTotal: String(6 * courses.length),
  creditsSystem: "ECTS",
  ruleVerdicts: [],
  claims: [],
  doubts: [],
});

export const each = (...statuses: Status[]) =>
  statuses.map((status, i) => block(i, status, [COURSES[i] as string]));

export const analysis = (
  blocks: Block[],
  over: Partial<Analysis> = {},
): Analysis => ({
  id: "a-bo",
  userId: "u",
  originInstitutionId: "origin",
  destinationInstitutionId: "bo",
  contextId: "ctx",
  inputFingerprint: "f",
  status: "completed",
  isPartial: false,
  similarityModelVersion: "s",
  llmModelVersion: null,
  promptVersion: null,
  ruleVerdicts: [],
  disclaimer: "Esto es una recomendación. Decide tu universidad.",
  createdAt: ANALYSED_AT,
  completedAt: ANALYSED_AT,
  blocks,
  doubts: [],
  inputEditionIds: COURSES.map((c) => `o-${c}`),
  ...over,
});

/** A draft block; without an analysis, it was joined by hand. */
export const joined = (
  courses: string[],
  analysisId: string | null = null,
): ProposalBlock =>
  ({
    id: `pb-${courses.join("-")}`,
    status: analysisId ? "recomendada" : "sin_evaluar",
    originItems: courses.map((c) => ({ editionId: `o-${c}`, courseId: c })),
    destinationItems: [{ editionId: "d-0", courseId: "c-0" }],
    analysisId,
    ruleIds: [],
    citations: [],
    notes: null,
  }) as unknown as ProposalBlock;

export const draft = (blocks: ProposalBlock[]): HomeSources["drafts"] =>
  [
    {
      id: "dr",
      destinationInstitutionId: "bo",
      revision: 1,
      title: "Propuesta",
      blocks,
      updatedAt: DRAFTED_AT,
    },
  ] as HomeSources["drafts"];

export const version = (createdAt: string): HomeSources["versions"] => [
  { id: "v1", draftId: "dr", versionNumber: 1, createdAt: new Date(createdAt) },
];
export const SAVED_AFTER = version("2026-12-03T11:00:00Z");

export const home = (over: Partial<HomeSources> = {}): StudentHome =>
  buildStudentHome({
    now: new Date("2026-12-04T10:00:00Z"),
    query: {},
    context: {
      id: "ctx",
      updatedAt: SAVED_AT,
      academicYear: "2026-27",
      period: "S2",
      languages: [],
      originCourseIds: [...COURSES],
    },
    originEditions: COURSES.map((c) => edition(c)),
    interests: [
      {
        destinationInstitutionId: "bo",
        offerId: null,
        priority: 1,
        createdAt: SAVED_AT,
      },
    ],
    institutions: [{ id: "bo", code: "BO", name: "Bolonia", country: "IT" }],
    screening: [],
    analyses: [],
    editions: [],
    fragments: [],
    drafts: [],
    versions: [],
    provenTotals: new Map([["a-bo", { credits: "18", system: "ECTS" }]]),
    ...over,
  });

/** The button as the student reads it; a missing value fails. */
export const stepText = (h: StudentHome) => {
  const view = nextStepView(h);
  const t = createTranslator({
    locale: "es",
    messages,
    namespace: "StudentHomeNextStep",
    onError: (error) => {
      throw error;
    },
  });
  const say = (part: "Title" | "Body") =>
    t(`${view.rule}${part}`, view.values as never);
  return {
    href: view.href,
    title: say("Title"),
    body: say("Body"),
    cta: t(`${view.primaryLabel}Cta`),
  };
};

export const screening = (
  status: "disponible" | "parcial" | "sin_guias",
  offer?: { closes: string | null; milestones?: string[] },
): HomeSources["screening"] => [
  {
    destinationInstitutionId: "bo",
    coverage: { status },
    offers: offer
      ? [
          {
            offerId: "A",
            callId: "call",
            callTitle: "Convocatoria A",
            applicationOpensAt: null,
            applicationClosesAt: offer.closes,
            callSourceUrl: "https://example.test/a",
            callSourceQuote: "Convocatoria A.",
            callDeadlines: (offer.milestones ?? []).map((endsAt, i) => ({
              key: `hito-${i}`,
              label: `Hito ${i}`,
              startsAt: null,
              endsAt,
              sourceUrl: "https://example.test/c",
              sourceQuote: "Hito.",
            })),
          },
        ]
      : [],
  },
];
