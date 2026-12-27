import { describe, expect, it } from "vitest";
import {
  balanceFor,
  compareLink,
  destinationCards,
  destinationTabs,
  exactDifference,
  formatBalanceCredits,
  shownCards,
} from "./destinations";
import { headlineFor } from "./hero";
import type { HomeDestination, MatrixCell, StudentHome } from "./types";

const completed = (
  over: Partial<NonNullable<HomeDestination["analysis"]>>,
) => ({
  id: "a",
  status: "completed" as const,
  isPartial: false,
  completedAt: "2026-12-01T10:00:00.000Z",
  reviewMarkedAt: null,
  ...over,
});

const totals = {
  recomendada: "18",
  condicional: "6",
  sinEvaluar: "0",
  sinBloque: "6",
  sinBloqueSinEvaluar: "0",
  destino: "27",
  system: "ECTS",
  comparable: true,
};

const destination = (
  id: string,
  analysis: HomeDestination["analysis"],
  withTotals = true,
): HomeDestination => ({
  institutionId: id,
  code: id.toUpperCase(),
  name: `Destino ${id}`,
  country: "IT",
  coverage: "parcial",
  analysis,
  totals: withTotals ? totals : null,
});

function home(destinations: HomeDestination[], focus = "bo"): StudentHome {
  return {
    asOf: "2026-12-06",
    state: "en_marcha",
    context: null,
    origin: { courses: [], creditsTotal: "30", creditsSystem: "ECTS" },
    nextStep: { rule: "anadir_destinos" },
    alerts: [],
    destinations,
    focus: { destinationId: focus, courseId: null },
    matrix: [],
    evidence: null,
    proposal: null,
    deadlines: [],
    lastVisitSince: null,
  };
}

describe("destinationCards", () => {
  it("keeps conditional credits out of the recommended part", () => {
    const [card] = destinationCards(home([destination("bo", completed({}))]));
    expect(card?.fit).toEqual({
      recommended: "18",
      open: "6",
      uncovered: "6",
      total: "30",
      recommendedShare: 0.6,
      openShare: 0.2,
    });
  });

  it("has no bar without a result comparable with today's credits", () => {
    const old = destination("bo", completed({}));
    const cards = destinationCards(
      home([
        { ...old, totals: { ...totals, comparable: false } },
        destination("br", completed({ status: "failed" }), false),
        destination("lo", null, false),
      ]),
    );
    expect(cards.map((c) => c.fit)).toEqual([null, null, null]);
  });

  it("compares the finalists, and only once there are two (M6-29, D46)", () => {
    const saved = (finalists: number) =>
      home(
        ["a", "b", "c", "d"].map((id, index) => ({
          ...destination(id, null),
          finalist: index < finalists,
        })),
        "a",
      );
    for (const count of [2, 3])
      expect(compareLink(saved(count))).toEqual({
        key: "compare",
        href: "/estudiante/comparar/frente-a-frente",
      });
    for (const count of [0, 1])
      expect(compareLink(saved(count))).toEqual({
        key: "seeSaved",
        href: "/estudiante/comparar/guardados",
      });
    expect(destinationCards(saved(2)).map((c) => c.finalist)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it("always shows the destination in focus", () => {
    const ids = ["a", "b", "c", "d"];
    const shown = (focus: string) =>
      shownCards(
        destinationCards(
          home(
            ids.map((id) => destination(id, null)),
            focus,
          ),
        ),
        3,
      ).map((c) => c.id);
    expect(shown("a")).toEqual(["a", "b", "c"]);
    expect(shown("d")).toEqual(["a", "b", "d"]);
  });
});

describe("destinationTabs", () => {
  it("shows one metric per analysis state and marks the focus", () => {
    const tabs = destinationTabs(
      home([
        destination("bo", completed({})),
        destination("br", completed({ status: "needs_review" })),
        destination("lo", completed({ status: "running" }), false),
        destination("dr", null, false),
        destination("pa", completed({ isPartial: true })),
        destination("fa", completed({ status: "failed" }), false),
      ]),
    );
    expect(tabs.map((t) => [t.id, t.current, t.metric])).toEqual([
      [
        "bo",
        true,
        { kind: "resultado", recommended: "18", total: "30", review: false },
      ],
      [
        "br",
        false,
        { kind: "resultado", recommended: "18", total: "30", review: true },
      ],
      ["lo", false, { kind: "analizando" }],
      ["dr", false, { kind: "sin_analisis" }],
      ["pa", false, { kind: "parcial" }],
      ["fa", false, { kind: "fallido" }],
    ]);
    expect(tabs[1]?.href).toBe("/estudiante?destino=br");
  });

  it("asks to analyse again an old analysis without the AI, as its headline does", () => {
    const old = destination("pa", completed({ isPartial: true }));
    old.totals = { ...totals, comparable: false };
    const h = home([old], "pa");
    expect(destinationTabs(h)[0]?.metric).toEqual({ kind: "sin_comparar" });
    expect(headlineFor(h).kind).toBe("sin_comparar");
  });
});

describe("balanceFor", () => {
  it("keeps conditional, not evaluated and uncovered credits apart", () => {
    const balance = balanceFor(
      home(
        [
          destination("bo", completed({})),
          {
            ...destination("x", completed({})),
            institutionId: "x",
            totals: { ...totals, sinEvaluar: "0.5" },
          },
        ],
        "x",
      ),
    );
    expect(balance).toMatchObject({
      kind: "resultado",
      origin: "30",
      destinationCredits: "27",
      difference: { sign: "negative", value: "3" },
      partial: false,
    });
    if (balance?.kind !== "resultado") throw new Error("unexpected");
    expect(balance.segments.map((s) => [s.kind, s.credits])).toEqual([
      ["recomendada", "18"],
      ["condicional", "6"],
      ["sin_evaluar", "0.5"],
      ["sin_cubrir", "6"],
    ]);
  });

  it("drops empty segments and reports the states without a result", () => {
    const zero = balanceFor(
      home([
        {
          ...destination("bo", completed({})),
          totals: { ...totals, condicional: "0", sinBloque: "0.00" },
        },
      ]),
    );
    if (zero?.kind !== "resultado") throw new Error("unexpected");
    expect(zero.segments.map((s) => s.kind)).toEqual(["recomendada"]);

    expect(
      balanceFor(home([destination("bo", completed({ status: "queued" }))]))
        ?.kind,
    ).toBe("analizando");
    expect(
      balanceFor(home([destination("bo", completed({ status: "failed" }))]))
        ?.kind,
    ).toBe("fallido");
    expect(balanceFor(home([destination("bo", null, false)]))).toEqual({
      kind: "sin_analisis",
      destination: "Destino bo",
      coverage: "parcial",
    });
    expect(balanceFor(home([], "bo"))).toBeNull();
  });
});

describe("analyses that cannot be compared with today's credits", () => {
  it("give no figure in the tab and no balance, only the way to the Motor", () => {
    const stale = {
      ...destination("bo", completed({ id: "a-bo" })),
      totals: { ...totals, comparable: false },
    };
    const h = home([stale]);
    expect(destinationTabs(h)[0]?.metric).toEqual({ kind: "sin_comparar" });
    expect(balanceFor(h)).toEqual({
      kind: "sin_comparar",
      destination: "Destino bo",
      engineHref: "/estudiante/analisis/a-bo",
    });
  });

  it("say which guide is missing when analysing again would not help", () => {
    const stale = {
      ...destination("bo", completed({ id: "a-bo" })),
      totals: { ...totals, comparable: false },
    };
    const h = {
      ...home([stale]),
      origin: {
        courses: [
          {
            courseId: "ia",
            editionId: null,
            code: "IA",
            title: "Inteligencia Artificial",
            credits: null,
            creditsSystem: null,
          },
        ],
        creditsTotal: "0",
        creditsSystem: null,
      },
    };
    expect(destinationTabs(h)[0]?.metric).toEqual({ kind: "sin_guias" });
    expect(balanceFor(h)).toEqual({
      kind: "sin_guias",
      destination: "Destino bo",
      courses: ["Inteligencia Artificial"],
      engineHref: "/estudiante/analisis/a-bo",
    });
  });
});

describe("course segments of the balance (canvas Main)", () => {
  const course = (id: string, credits: string | null) => ({
    courseId: id,
    editionId: null,
    code: id,
    title: `Asignatura ${id}`,
    credits,
    creditsSystem: "ECTS",
  });
  const destCourse = (credits: string) => ({
    editionId: `e${credits}`,
    code: "D",
    title: "Destino",
    credits,
    creditsSystem: "ECTS",
  });
  const block = (
    over: Partial<Extract<MatrixCell, { kind: "bloque" }>>,
  ): MatrixCell => ({
    kind: "bloque",
    destinationId: "bo",
    analysisId: "a",
    blockId: "b",
    blockIndex: 0,
    status: "recomendada",
    isPartial: false,
    needsReview: false,
    destinationCourses: [destCourse("6")],
    siblingCourseIds: [],
    doubtCount: 0,
    inProposal: false,
    ...over,
  });

  it("follows the matrix order with each course status and credits", () => {
    const h = home([destination("bo", completed({}))]);
    h.matrix = [
      { course: course("red", "6"), cells: [block({ status: "condicional" })] },
      {
        course: course("ia", "6"),
        cells: [
          block({
            blockIndex: 1,
            destinationCourses: [destCourse("12")],
            siblingCourseIds: ["est"],
          }),
        ],
      },
      {
        course: course("is", "6"),
        cells: [{ kind: "sin_bloque", destinationId: "bo", analysisId: "a" }],
      },
      { course: course("par", "4.5"), cells: [block({ isPartial: true })] },
      // Without origin credits a course has no width in the bar.
      { course: course("nul", null), cells: [block({})] },
    ];
    const balance = balanceFor(h);
    if (balance?.kind !== "resultado") throw new Error("unexpected");
    expect(
      balance.courses.map((c) => [
        c.courseId,
        c.kind,
        c.origin,
        c.destination,
        c.sharedBlock,
        c.weight,
      ]),
    ).toEqual([
      ["red", "condicional", "6", "6", null, 6],
      ["ia", "recomendada", "6", "12", 2, 6],
      ["is", "sin_cubrir", "6", null, null, 6],
      ["par", "sin_evaluar", "4.5", "6", null, 4.5],
    ]);
  });
});

describe("exact credit figures", () => {
  it("subtracts without floats and keeps one decimal on screen", () => {
    expect(exactDifference("27", "30")).toEqual({
      sign: "negative",
      value: "3",
    });
    expect(exactDifference("30.1", "30")).toEqual({
      sign: "positive",
      value: "0.1",
    });
    expect(exactDifference("30.0", "30")).toEqual({ sign: "zero", value: "0" });
    expect(formatBalanceCredits("30")).toBe("30,0");
    expect(formatBalanceCredits("6.50")).toBe("6,5");
  });
});
