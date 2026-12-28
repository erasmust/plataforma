import { describe, expect, it } from "vitest";
import { buildStudentHome, type HomeSources } from "../_home/build-home";
import { guideFor, guideOfStep } from "./guides";
import { homeSuggestions, screenSuggestions } from "./suggestions";
import { GUIDES } from "./types";

// What Erasmo offers before there is an analysis: nothing whose answer would
// only be «no data». The full journey is in tests/integration/erasmo.test.ts.

const SAVED_AT = new Date("2026-11-10T10:00:00Z");
const context = (originCourseIds: string[]): HomeSources["context"] => ({
  id: "ctx",
  updatedAt: SAVED_AT,
  academicYear: "2026-27",
  period: "S2",
  languages: [],
  originCourseIds,
});
const home = (over: Partial<HomeSources>) =>
  buildStudentHome({
    now: new Date("2026-12-04T10:00:00Z"),
    query: {},
    context: null,
    originEditions: [],
    interests: [],
    institutions: [],
    screening: [],
    analyses: [],
    editions: [],
    fragments: [],
    drafts: [],
    versions: [],
    provenTotals: new Map(),
    ...over,
  });
const red = {
  editionId: "o-red",
  courseId: "red",
  code: "red",
  title: "Redes",
  creditsValue: "6",
  creditsSystem: "ECTS",
  extractionId: "x-red",
};

const nothing = home({});
const noCourses = home({ context: context([]) });
const noDestinations = home({
  context: context(["red"]),
  originEditions: [red],
});
const intents = (list: { ask: { intent: string } }[]) =>
  list.map((s) => s.ask.intent);

describe("what is offered in each state", () => {
  it("only offers what has an answer", () => {
    expect(intents(homeSuggestions(nothing))).toEqual(["next", "abilities"]);
    expect(intents(homeSuggestions(noCourses))).toEqual(["next", "abilities"]);
    for (const h of [nothing, noCourses, noDestinations])
      for (const path of ["/estudiante/comparar", "/estudiante/plan"])
        for (const intent of intents(screenSuggestions(h, path)))
          expect(["compare", "why", "fit", "deadlines"]).not.toContain(intent);
  });

  it("ticks only what the state proves", () => {
    const done = (h: typeof nothing) =>
      guideFor("courses", h).steps.map((s) => s.done);
    expect(done(nothing)).toEqual(done(nothing).map(() => false));
    expect(done(noDestinations)).toEqual(done(noDestinations).map(() => true));
  });

  it("has a page, a target and its words in every step", () => {
    for (const h of [nothing, noCourses, noDestinations]) {
      for (const key of GUIDES)
        for (const step of guideFor(key, h).steps) {
          expect(step.href).toMatch(/^\/estudiante/);
          expect(step.target).not.toBe("");
          for (const text of [step.label, step.tip])
            expect(text).not.toMatch(/ErasmoAnswers|[{}]/);
        }
      expect([null, ...GUIDES]).toContain(guideOfStep(h));
    }
  });
});
