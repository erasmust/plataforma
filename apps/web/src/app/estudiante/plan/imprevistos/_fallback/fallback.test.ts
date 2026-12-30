import type { AnalysisCourseEdition } from "@ea/catalog";
import type { AnalysisDetailRecord } from "@ea/engine";
import type {
  ProposalBlock,
  ProposalBlockItem,
  StudentContextRecord,
} from "@ea/mobility";
import { describe, expect, it } from "vitest";
import { fallbackInput, fallbackView, sharedWith } from "./fallback";
import { fallbackHref } from "./href";

/** Fictional courses of two fictional universities. */
const WORDS = "Shortest path, spanning trees, combinatorics, graph theory.";
const guide = (
  courseId: string,
  contents: string | null = WORDS,
): AnalysisCourseEdition =>
  ({
    editionId: `edition-${courseId}`,
    courseId,
    institutionId: courseId.startsWith("o") ? "home" : "away",
    code: courseId.toUpperCase(),
    title: `Unidad ${courseId}`,
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: null,
    periodNormalized: "S1",
    languages: ["English"],
    contents,
    learningOutcomes: null,
    extractionId: `extraction-${courseId}`,
    fieldFragmentRefs: {},
    sourceUrl: "https://example.test/guide",
  }) as unknown as AnalysisCourseEdition;

const item = (courseId: string): ProposalBlockItem => ({
  editionId: `edition-${courseId}`,
  courseId,
  code: courseId.toUpperCase(),
  title: `Unidad ${courseId}`,
  creditsValue: "6",
  creditsSystem: "ECTS",
  period: "S1",
  academicYear: "2026-27",
  sourceUrl: null,
  sourceDate: null,
  extractionId: null,
});
const block = (id: string, from: string[], to: string[]): ProposalBlock => ({
  id,
  status: "sin_evaluar",
  originItems: from.map(item),
  destinationItems: to.map(item),
  analysisId: null,
  ruleIds: [],
  citations: [],
  notes: null,
});

const context = {
  id: "context",
  updatedAt: new Date("2026-12-01T00:00:00Z"),
  institutionId: "home",
  degreeId: "degree",
  studyPlanId: null,
  academicYear: "2026-27",
  period: "S1",
  languages: ["Inglés B2"],
  originCourseIds: ["o1", "o2"],
} as unknown as StudentContextRecord;

const analysis = (over: object = {}) =>
  ({
    contextId: "context",
    createdAt: new Date("2026-12-02T00:00:00Z"),
    status: "completed",
    blocks: [
      {
        id: "offered",
        status: "condicional",
        originCourseEditionIds: ["edition-o1"],
        destinationCourseEditionIds: ["edition-x"],
        doubts: [{ message: "Falta una guía.", sourceUrl: null, code: "x" }],
      },
    ],
    ...over,
  }) as unknown as AnalysisDetailRecord;

const input = (over: Partial<Parameters<typeof fallbackInput>[0]> = {}) =>
  fallbackInput({
    draft: {
      blocks: [block("b1", ["o1"], ["d1"]), block("b2", ["o2"], ["d2"])],
      period: "S1",
      academicYear: null,
    },
    context,
    analysis: null,
    originEditions: [guide("o1"), guide("o2")],
    destinationEditions: ["d1", "d2", "x"].map((k) => guide(k)),
    rules: [],
    centreId: null,
    asOf: "2026-12-29",
    ...over,
  });

describe("what the page asks the engine", () => {
  it("reads the languages of the profile however they are written", () => {
    const { speaks } = input();
    expect(speaks(["English"])).toBe(true);
    expect(speaks(["Norwegian"])).toBe(false);
    expect(speaks([])).toBeNull();
  });

  it("takes the year of the context when the draft has none", () => {
    expect(input().academicYear).toBe("2026-27");
  });

  it("leaves out a block with nothing at the destination", () => {
    const draft = {
      blocks: [block("b1", ["o1"], ["d1"]), block("b2", ["o2"], [])],
      period: "S1" as const,
      academicYear: null,
    };
    expect(input({ draft }).blocks.map((b) => b.id)).toEqual(["b1"]);
  });

  it("only uses an evaluation that still holds today", () => {
    expect(input({ analysis: analysis() }).evaluated).toEqual([
      {
        id: "offered",
        status: "condicional",
        originKeys: ["o1"],
        destinationKeys: ["x"],
        doubts: [{ message: "Falta una guía.", sourceUrl: null }],
      },
    ]);
    const [offered] = analysis().blocks;
    for (const over of [
      { status: "needs_review" },
      { status: "failed" },
      // The selection was saved after it, or is another one.
      { createdAt: new Date("2026-11-30T00:00:00Z") },
      { contextId: "other" },
      { blocks: [{ ...offered, status: "sin_evaluar" }] },
      // A guide that is no longer the one in use.
      {
        blocks: [{ ...offered, destinationCourseEditionIds: ["edition-old"] }],
      },
    ])
      expect(input({ analysis: analysis(over) }).evaluated).toEqual([]);
  });
});

describe("what the page shows", () => {
  const nothing = { course: null, alternative: null };

  it("opens the course asked for, or else one without its own replacement", () => {
    expect(
      fallbackView(input(), { ...nothing, course: "d1" }).selected?.course.key,
    ).toBe("d1");
    // Both could use «x», which is kept for the first.
    const open = fallbackView(input(), nothing);
    expect(open.selected?.course.key).toBe("d2");
    expect(open.selected && sharedWith(open, open.selected)).toEqual([
      "Unidad d1",
    ]);
    expect(
      fallbackView(input(), { course: "nope", alternative: "nope" }).selected
        ?.course.key,
    ).toBe("d2");
  });

  it("uses the alternative asked for only if it is one of its own", () => {
    const view = (alternative: string | null) =>
      fallbackView(input(), { course: "d1", alternative }).chosen?.id;
    expect(view("edition-x")).toBe("edition-x");
    expect(view("edition-d2")).toBe("edition-x");
    expect(view(null)).toBe("edition-x");
  });

  it("without guides of the destination there is nothing to choose", () => {
    const view = fallbackView(input({ destinationEditions: [] }), nothing);
    expect(view.selected?.level).toBe("no_se_puede_comprobar");
    expect(view.chosen).toBeNull();
  });
});

it("the address keeps the course and jumps to what changed", () => {
  expect(fallbackHref("uni")).toBe("/estudiante/plan/imprevistos?destino=uni");
  expect(fallbackHref("uni", "d1")).toBe(
    "/estudiante/plan/imprevistos?destino=uni&cae=d1#si-cae",
  );
  expect(fallbackHref("uni", "d1", "a+b")).toBe(
    "/estudiante/plan/imprevistos?destino=uni&cae=d1&con=a%2Bb#rehacer",
  );
});
