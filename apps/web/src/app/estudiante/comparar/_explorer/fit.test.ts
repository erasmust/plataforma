import { describe, expect, it } from "vitest";
import {
  type CourseFitInput,
  courseFit,
  currentStatus,
  pendingOf,
} from "./fit";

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
  inputEditionIds: ["o-net", "o-os", "d-reti"],
  doubts: [],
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
      { editionId: "o-os", courseId: "os", code: "O1", title: "Sistemas" },
      { editionId: "d-reti", courseId: "x", code: "R", title: "Reti" },
      { editionId: "d-lab", courseId: "y", code: "L", title: "Laboratorio" },
    ],
    evidence: new Map([["a1", new Set(["os"])]]),
    ...over,
  });
const statuses = (over: Partial<CourseFitInput> = {}) =>
  run(over)
    .byDestination.get("bo")
    ?.map((cell) => cell.status);

describe("courseFit (M6-20)", () => {
  it("never says «sin candidata» of a destination without guides", () => {
    const without = analysis({
      blocks: [],
      doubts: [
        {
          id: "q",
          analysisId: "a1",
          blockId: null,
          code: "missing_destination_guides",
          message: "No hay guías publicadas.",
          sourceUrl: null,
        },
      ],
    });
    expect(statuses({ analyses: [without] })?.slice(0, 2)).toEqual([
      "sin_evaluar",
      "sin_evaluar",
    ]);
    expect(
      statuses({ analyses: [{ ...without, doubts: [] }] })?.slice(0, 2),
    ).toEqual(["sin_cubrir", "sin_cubrir"]);
  });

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

  it("names the other courses of an equivalence shared by several", () => {
    const shared = analysis({
      blocks: [block({ originCourseEditionIds: ["o-net", "o-os"] })],
    });
    expect(
      run({ analyses: [shared] })
        .byDestination.get("bo")
        ?.map((cell) => cell.sharedWith),
    ).toEqual([["Sistemas"], ["Redes I"], []]);
  });

  it("says no shared equivalence of what was not evaluated, nor an empty name", () => {
    const blocks = [block({ originCourseEditionIds: ["o-net", "o-os"] })];
    const sharedWith = (
      over: Partial<CourseFitInput["analyses"][number]>,
      title = "Sistemas",
      code = "O1",
    ) =>
      run({
        analyses: [analysis({ blocks, ...over })],
        editions: [
          { editionId: "o-net", courseId: "net", code: "N1", title: "Redes I" },
          { editionId: "o-os", courseId: "os", code, title },
        ],
      }).byDestination.get("bo")?.[0]?.sharedWith;
    expect(sharedWith({ isPartial: true })).toEqual([]);
    expect(
      sharedWith({
        blocks: blocks.map((b) => ({ ...b, status: "sin_evaluar" })),
      }),
    ).toEqual([]);
    expect(sharedWith({}, " ")).toEqual(["O1"]);
    expect(sharedWith({}, "", "")).toEqual([]);
  });

  it("never presents a result of another selection as the current fit", () => {
    const saved = {
      id: "ctx",
      originCourseIds: ["net", "os", "old"],
      updatedAt: new Date("2026-12-09T10:00:00Z"),
    };
    for (const over of [
      { context: saved },
      // Saved at the very same moment: the order cannot be proven.
      { context: { ...saved, updatedAt: analysis().createdAt } },
      { analyses: [analysis({ contextId: "another" })] },
      {
        analyses: [analysis({ contextId: "another", status: "needs_review" })],
      },
    ] satisfies Partial<CourseFitInput>[]) {
      const fit = run(over);
      expect(fit.byDestination.get("bo")).toMatchObject([
        {
          status: "sin_analisis",
          previous: true,
          titles: [],
          doubts: 0,
          href: "/estudiante/analisis/a1?bloque=b1",
        },
        { status: "sin_analisis", previous: false, href: null },
        { status: "sin_analisis", previous: false, href: null },
      ]);
      expect(fit.outdated.get("bo")).toBe("/estudiante/analisis/a1");
    }
    expect(run().outdated.size).toBe(0);
  });

  it("does not say «sin candidata» for a guide published after the analysis", () => {
    // «os» has a guide today, but the analysis did not read it.
    for (const inputEditionIds of [["o-net", "d-reti"], undefined])
      expect(
        run({ analyses: [analysis({ inputEditionIds })] }).byDestination.get(
          "bo",
        )?.[1],
      ).toMatchObject({ status: "sin_analisis", href: null });
  });

  it("does not say «sin candidata» when the AI evaluated nothing", () => {
    expect(
      statuses({ analyses: [analysis({ isPartial: true, blocks: [] })] }),
    ).toEqual(["sin_evaluar", "sin_evaluar", "sin_analisis"]);
  });

  it("links a course without candidate only to its own row in the Motor", () => {
    expect(
      run({ evidence: new Map() }).byDestination.get("bo")?.[1],
    ).toMatchObject({ status: "sin_cubrir", href: null });
  });

  it("does not say a course added later is being analysed or failed", () => {
    // Only «net» was chosen when the analysis was asked; then «os» came in.
    const context = {
      id: "ctx",
      originCourseIds: ["net", "os"],
      updatedAt: new Date("2026-12-09T10:00:00Z"),
    };
    for (const status of ["queued", "running", "failed"] as const) {
      const fit = run({
        context,
        analyses: [analysis({ status, blocks: [] })],
      });
      expect(fit.byDestination.get("bo")).toMatchObject(
        Array(2).fill({ status: "sin_analisis", previous: false, href: null }),
      );
      expect(fit.outdated.get("bo")).toBe("/estudiante/analisis/a1");
    }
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

  it("treats what waits for a review as unknown when filtering and ordering", () => {
    const status = (over: Partial<CourseFitInput>) =>
      run(over).byDestination.get("bo")?.map(currentStatus);
    expect(status({})).toEqual(["recomendada", "sin_cubrir", "sin_analisis"]);
    const review = { analyses: [analysis({ status: "needs_review" })] };
    expect(status(review)).toEqual(Array(3).fill("sin_analisis"));
    // The table still shows the old result, with its notice.
    expect(run(review).byDestination.get("bo")?.[1]).toMatchObject({
      status: "sin_cubrir",
      needsReview: true,
    });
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

describe("pendingOf (M6-25)", () => {
  const two = (over: Partial<CourseFitInput> = {}) =>
    run({
      context: {
        id: "ctx",
        originCourseIds: ["net", "os"],
        updatedAt: new Date("2026-12-01T10:00:00Z"),
      },
      ...over,
    });

  it("counts a repeated question once, with every course that raises it", () => {
    const ask = { ...doubt("practicas"), message: "¿Hay prácticas?" };
    const fit = two({
      analyses: [
        analysis({
          blocks: [
            block({ status: "condicional", doubts: [ask] }),
            block({
              id: "b2",
              status: "condicional",
              originCourseEditionIds: ["o-os"],
              doubts: [ask],
            }),
          ],
        }),
      ],
    });
    expect(pendingOf(fit, "bo")).toMatchObject({
      questions: [
        {
          message: "¿Hay prácticas?",
          courses: ["Redes I", "Sistemas Operativos"],
        },
      ],
      total: 1,
    });
  });

  it("keeps a condition without a question and a course without candidate", () => {
    expect(
      pendingOf(
        two({
          analyses: [analysis({ blocks: [block({ status: "condicional" })] })],
        }),
        "bo",
      ),
    ).toMatchObject({
      questions: [],
      conditional: ["Redes I"],
      uncovered: ["Sistemas Operativos"],
      total: 2,
    });
  });

  it("gives no number without a complete, current and valid analysis", () => {
    // «old» has no guide, so nobody has looked at it.
    expect(pendingOf(run(), "bo")).toBeNull();
    expect(pendingOf(two(), "nowhere")).toBeNull();
    for (const over of [
      { contextId: "another" },
      { status: "needs_review" as const },
      { status: "running" as const, blocks: [] },
      { status: "failed" as const, blocks: [] },
    ])
      expect(pendingOf(two({ analyses: [analysis(over)] }), "bo")).toBeNull();
  });
});
