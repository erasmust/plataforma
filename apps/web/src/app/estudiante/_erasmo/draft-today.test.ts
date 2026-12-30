import { describe, expect, it } from "vitest";
import { planView } from "../plan/_plan/plan";
import { draftChecks } from "../propuestas/_frame/checks";
import { coveredToday } from "./draft-today";

/**
 * Erasmo counts the proposal as the two screens that show it. If one of them
 * changes its rule, this fails.
 */
const course = (id: string) => ({
  courseId: id,
  editionId: `e-${id}`,
  title: `Curso ${id}`,
  credits: "6",
  system: "ECTS",
});
const block = (id: string, editionId: string) => ({
  id: `b-${id}`,
  status: "no_evaluada" as const,
  originItems: [
    {
      editionId,
      courseId: id,
      code: id,
      title: `Curso ${id}`,
      creditsValue: "6",
      creditsSystem: "ECTS",
      period: "S1",
      academicYear: null,
      sourceUrl: null,
      sourceDate: null,
      extractionId: null,
    },
  ],
  destinationItems: [],
  analysisId: null,
  ruleIds: [],
  citations: [],
  notes: null,
});
const courses = [course("a"), course("b"), course("c")];

describe("what the proposal covers today", () => {
  it.each([
    ["the guide in use", [block("a", "e-a")], ["a"]],
    [
      "one with an earlier guide",
      [block("a", "e-a"), block("b", "old-b")],
      ["a"],
    ],
    [
      "all of them, one with an earlier guide",
      [block("a", "e-a"), block("b", "e-b"), block("c", "old-c")],
      ["a", "b"],
    ],
    ["an empty draft", [], []],
  ])("is the same everywhere: %s", (_, blocks, covered) => {
    expect(coveredToday(courses, blocks)).toEqual(covered);

    const plan = planView({
      courses: courses.map((c) => ({ ...c, noGuide: null })),
      blocks: blocks as unknown as Parameters<typeof planView>[0]["blocks"],
      analysis: null,
      analyses: [],
      selection: {
        id: "ctx",
        updatedAt: new Date("2026-12-01T00:00:00Z"),
        originCourseIds: courses.map((c) => c.courseId),
      } as unknown as Parameters<typeof planView>[0]["selection"],
      inUse: new Set(courses.map((c) => c.editionId)),
      editions: [],
      selected: null,
      hrefOf: (key) => key,
    });
    expect(
      plan.origins.filter((o) => o.covered).map((o) => o.courseId),
    ).toEqual(covered);

    const [selection] = draftChecks({
      blocks: blocks as unknown as Parameters<typeof draftChecks>[0]["blocks"],
      doubts: [],
      period: "S1",
      rules: [],
      scope: { institutionId: "o" },
      asOf: "2026-12-09",
      declaredLanguages: [],
      editionLanguages: new Map(),
      selection: courses,
    });
    expect(selection).toMatchObject({
      kind: "seleccion",
      missing: courses
        .filter((c) => !covered.includes(c.courseId))
        .map((c) => c.title),
    });
  });
});
