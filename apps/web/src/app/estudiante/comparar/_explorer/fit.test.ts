import { describe, expect, it } from "vitest";
import { type CourseFitInput, courseFit } from "./fit";

const doubt = (code: string) =>
  ({
    code,
    message: "¿Hay prácticas?",
  }) as CourseFitInput["analyses"][number]["blocks"][number]["doubts"][number];

const block = (
  over: Partial<CourseFitInput["analyses"][number]["blocks"][number]> = {},
): CourseFitInput["analyses"][number]["blocks"][number] => ({
  id: "b1",
  status: "recomendada",
  originCourseEditionIds: ["o-net"],
  destinationCourseEditionIds: ["d-reti", "d-lab"],
  doubts: [],
  ...over,
});

const analysis = (
  over: Partial<CourseFitInput["analyses"][number]> = {},
): CourseFitInput["analyses"][number] => ({
  id: "a1",
  destinationInstitutionId: "bo",
  contextId: "ctx",
  status: "completed",
  isPartial: false,
  createdAt: new Date("2026-12-08T10:00:00Z"),
  blocks: [block()],
  ...over,
});

const run = (over: Partial<CourseFitInput> = {}) =>
  courseFit({
    context: {
      id: "ctx",
      originCourseIds: ["net", "os", "old"],
      updatedAt: new Date("2026-12-01T10:00:00Z"),
    },
    originEditions: [
      { courseId: "net", code: "N1", title: "Redes I" },
      { courseId: "os", code: "O1", title: "Sistemas Operativos" },
    ],
    titles: new Map([["old", "Sin guía"]]),
    analyses: [analysis()],
    editions: [
      { editionId: "o-net", courseId: "net", code: "N1", title: "Redes I" },
      { editionId: "d-reti", courseId: "x", code: "R", title: "Reti" },
      { editionId: "d-lab", courseId: "y", code: "L", title: "Laboratorio" },
    ],
    ...over,
  });
const statuses = (over: Partial<CourseFitInput> = {}) =>
  run(over)
    .byDestination.get("bo")
    ?.map((cell) => cell.status);

describe("courseFit (M6-20)", () => {
  it("keeps the student's order and points every result to its evidence", () => {
    const fit = run();
    expect(fit.courses.map((c) => c.title)).toEqual([
      "Redes I",
      "Sistemas Operativos",
      "Sin guía",
    ]);
    expect(fit.byDestination.get("bo")).toMatchObject([
      {
        status: "recomendada",
        titles: ["Reti", "Laboratorio"],
        href: "/estudiante/analisis/a1?bloque=b1",
      },
      {
        status: "sin_cubrir",
        href: "/estudiante/analisis/a1?bloque=curso-os",
      },
      // No guide to compare: unknown, never «sin candidata».
      { status: "sin_analisis", href: null },
    ]);
  });

  it("does not say «sin candidata» when the selection changed afterwards", () => {
    const unknown = ["recomendada", "sin_analisis", "sin_analisis"];
    expect(
      statuses({
        context: {
          id: "ctx",
          originCourseIds: ["net", "os", "old"],
          updatedAt: new Date("2026-12-09T10:00:00Z"),
        },
      }),
    ).toEqual(unknown);
    expect(
      statuses({ analyses: [analysis({ contextId: "another" })] }),
    ).toEqual(unknown);
  });

  it("shows no result while an analysis runs, fails or has no evaluation", () => {
    for (const status of ["queued", "running"] as const)
      expect(statuses({ analyses: [analysis({ status })] })).toEqual(
        Array(3).fill("analizando"),
      );
    expect(statuses({ analyses: [analysis({ status: "failed" })] })).toEqual(
      Array(3).fill("fallido"),
    );
    const partial = run({
      analyses: [
        analysis({
          isPartial: true,
          blocks: [block({ doubts: [doubt("demo")] })],
        }),
      ],
    }).byDestination.get("bo")?.[0];
    expect(partial).toMatchObject({ status: "sin_evaluar", doubts: 0 });
  });

  it("marks a result to review and counts only open questions", () => {
    const cell = run({
      analyses: [
        analysis({
          status: "needs_review",
          blocks: [
            block({ doubts: [doubt("lab"), doubt("rule_period_not_met")] }),
          ],
        }),
      ],
    }).byDestination.get("bo")?.[0];
    expect(cell).toMatchObject({ needsReview: true, doubts: 1 });
  });

  it("has no cells for a destination without an analysis", () => {
    expect(run({ analyses: [] }).byDestination.size).toBe(0);
  });
});
