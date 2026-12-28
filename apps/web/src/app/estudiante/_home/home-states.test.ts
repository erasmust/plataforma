import type { AnalysisDetailRecord } from "@ea/engine";
import type { ProposalBlock } from "@ea/mobility";
import { describe, expect, it } from "vitest";
import { buildStudentHome, type HomeSources } from "./build-home";
import { phasesOf } from "./phases";
import { todoItems } from "./todo";
import type { StudentHome } from "./types";

/**
 * The next step, the phases and «Te toca» describe the same state (M6-29).
 * Synthetic data: one destination and three chosen courses of 6 ECTS.
 */

type Analysis = AnalysisDetailRecord;
type Block = Analysis["blocks"][number];
type Status = Block["status"];

const COURSES = ["est", "red", "so"] as const;
const SAVED_AT = new Date("2026-11-10T10:00:00Z");
const ANALYSED_AT = new Date("2026-12-02T10:00:00Z");
const DRAFTED_AT = new Date("2026-12-03T10:00:00Z");

const edition = (courseId: string, creditsSystem = "ECTS") => ({
  editionId: `o-${courseId}`,
  courseId,
  code: courseId,
  title: `Asignatura ${courseId}`,
  creditsValue: "6",
  creditsSystem,
  extractionId: `x-${courseId}`,
});

const block = (index: number, status: Status, courses: string[]): Block => ({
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

const each = (...statuses: Status[]) =>
  statuses.map((status, i) => block(i, status, [COURSES[i] as string]));

const analysis = (blocks: Block[], over: Partial<Analysis> = {}): Analysis => ({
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
const joined = (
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

const draft = (blocks: ProposalBlock[]): HomeSources["drafts"] =>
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

const version = (createdAt: string): HomeSources["versions"] => [
  { id: "v1", draftId: "dr", versionNumber: 1, createdAt: new Date(createdAt) },
];
const SAVED_AFTER = version("2026-12-03T11:00:00Z");

const home = (over: Partial<HomeSources> = {}): StudentHome =>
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

const missing = (h: StudentHome) => {
  const phase = phasesOf(h)?.[0];
  return phase?.key === "elegir" ? phase.missing : null;
};
const suggestions = (h: StudentHome) =>
  todoItems(h).filter((i) => i.kind !== "aviso");

describe("a course joined by hand in the draft", () => {
  for (const [name, status] of [
    ["without a candidate", null],
    ["with a candidate that was not evaluated", "sin_evaluar"],
    ["with a conditional equivalence", "condicional"],
  ] as const) {
    const blocks = each("recomendada", "recomendada");
    if (status) blocks.push(block(2, status, ["so"]));
    const analyses = [analysis(blocks)];
    const others = joined(["est", "red"], "a-bo");

    it(`is settled ${name}`, () => {
      const open = home({ analyses, drafts: draft([others]) });
      expect(open.nextStep).toMatchObject({ courseId: "so" });
      expect(missing(open)).toEqual([
        "asignaturas_pendientes",
        "guardar_propuesta",
      ]);

      const drafts = draft([others, joined(["so"])]);
      const unsaved = home({ analyses, drafts });
      expect(unsaved.nextStep.rule).toBe("guardar_version");
      expect(missing(unsaved)).toEqual(["guardar_propuesta"]);
      expect(suggestions(unsaved)).toEqual([]);

      const saved = home({ analyses, drafts, versions: SAVED_AFTER });
      expect(saved.nextStep.rule).toBe("propuesta_al_dia");
      expect(missing(saved)).toEqual([]);
      expect(suggestions(saved)).toEqual([]);
    });
  }

  it("keeps the phase open while a saved version leaves a course out", () => {
    const h = home({
      analyses: [analysis(each("recomendada", "recomendada"))],
      drafts: draft([joined(["est", "red"], "a-bo")]),
      versions: SAVED_AFTER,
    });
    expect(h.nextStep.rule).toBe("buscar_alternativa");
    expect(missing(h)).toEqual(["asignaturas_pendientes"]);
  });
});
