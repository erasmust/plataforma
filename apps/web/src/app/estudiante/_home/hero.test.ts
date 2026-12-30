import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import es from "../../../../messages/es.json";
import { balanceFor, destinationTabs } from "./destinations";
import {
  formatAcademicYear,
  formatCredits,
  headlineFor,
  nextStepView,
  resultDetails,
} from "./hero";
import type {
  HomeDestination,
  MatrixCell,
  OriginCourse,
  StudentHome,
} from "./types";

const course = (id: string, title: string): OriginCourse => ({
  courseId: id,
  editionId: `e-${id}`,
  code: id,
  title,
  credits: "6",
  creditsSystem: "ECTS",
});

const destination = (
  id: string,
  name: string,
  analysis: HomeDestination["analysis"],
  totals: HomeDestination["totals"] = null,
): HomeDestination => ({
  institutionId: id,
  code: id.toUpperCase(),
  name,
  country: "IT",
  coverage: "disponible",
  analysis,
  totals,
});

const completed = (id: string, isPartial = false) => ({
  id,
  status: "completed" as const,
  isPartial,
  completedAt: "2026-12-01T10:00:00.000Z",
  reviewMarkedAt: null,
});

const totals = (over: Partial<NonNullable<HomeDestination["totals"]>>) => ({
  recomendada: "18",
  condicional: "6",
  sinEvaluar: "0",
  sinBloque: "6",
  sinBloqueSinEvaluar: "0",
  destino: "24",
  system: "ECTS",
  comparable: true,
  ...over,
});

function home(over: Partial<StudentHome> = {}): StudentHome {
  const courses = [
    course("est", "Estadística II"),
    course("is", "Ingeniería del Software"),
  ];
  const cells: MatrixCell[][] = [
    [
      {
        kind: "bloque",
        destinationId: "bo",
        analysisId: "a-bo",
        blockId: "b1",
        blockIndex: 1,
        status: "recomendada",
        isPartial: false,
        needsReview: false,
        destinationCourses: [],
        siblingCourseIds: [],
        doubtCount: 0,
        inProposal: false,
      },
    ],
    [{ kind: "sin_bloque", destinationId: "bo", analysisId: "a-bo" }],
  ];
  return {
    asOf: "2026-12-06",
    state: "en_marcha",
    context: {
      institutionName: null,
      degreeName: null,
      academicYear: "2026-27",
      period: "S2",
      languages: ["Inglés"],
    },
    origin: { courses, creditsTotal: "30", creditsSystem: "ECTS" },
    nextStep: { rule: "crear_borrador", destinationId: "bo", draftId: null },
    alerts: [],
    destinations: [
      destination("bo", "Università di Bologna", completed("a-bo"), totals({})),
    ],
    focus: { destinationId: "bo", courseId: "est" },
    matrix: courses.map((c, i) => ({ course: c, cells: cells[i] ?? [] })),
    evidence: null,
    proposal: null,
    deadlines: [],
    lastVisitSince: null,
    ...over,
  };
}

describe("formatting", () => {
  it("formats academic years and exact credits in Spanish", () => {
    expect(formatAcademicYear("2026-27")).toBe("2026/27");
    expect(formatAcademicYear("2026")).toBe("2026");
    expect(formatCredits("18")).toBe("18");
    expect(formatCredits("6.50")).toBe("6,5");
    expect(formatCredits("12.0")).toBe("12");
  });
});

describe("headlineFor", () => {
  it("never counts conditional credits as recommended", () => {
    const headline = headlineFor(home());
    expect(headline).toEqual({
      kind: "resultado",
      system: "ECTS",
      destination: "Università di Bologna",
      recommended: "18",
      conditional: "6",
      notEvaluated: "0",
      uncovered: "6",
      uncoveredTitles: ["Ingeniería del Software"],
      total: "30",
      needsReview: false,
    });
    if (headline.kind !== "resultado") throw new Error("unexpected");
    expect(resultDetails(headline)).toEqual({
      conditional: true,
      uncovered: true,
      notEvaluated: false,
      noneRecommended: false,
    });
  });

  it("follows the analysis of the destination in focus", () => {
    const focusOn = (analysis: HomeDestination["analysis"]) =>
      headlineFor(
        home({
          destinations: [destination("bo", "Bolonia", analysis)],
        }),
      ).kind;
    expect(focusOn(null)).toBe("sin_analisis");
    expect(focusOn({ ...completed("a"), status: "queued" })).toBe("analizando");
    expect(focusOn({ ...completed("a"), status: "running" })).toBe(
      "analizando",
    );
    expect(focusOn({ ...completed("a"), status: "failed" })).toBe("fallido");
  });

  it("does not compare an analysis with today's credits it cannot prove", () => {
    expect(
      headlineFor(
        home({
          destinations: [
            destination(
              "bo",
              "Bolonia",
              completed("a"),
              totals({ comparable: false }),
            ),
          ],
        }),
      ),
    ).toEqual({
      kind: "sin_comparar",
      destination: "Bolonia",
      outdated: false,
    });
  });

  it("points back to the selection when a choice is outside the plan", () => {
    const model = home();
    if (!model.origin?.courses[0]) throw new Error("Missing course");
    model.origin.courses[0] = {
      ...model.origin.courses[0],
      outsidePlan: true,
      editionId: null,
      credits: null,
    };
    expect(headlineFor(model).kind).toBe("fuera_plan");
    expect(balanceFor(model)).toMatchObject({ kind: "fuera_plan" });
    expect(destinationTabs(model)[0]?.metric).toEqual({ kind: "fuera_plan" });
  });

  it("names the missing guide instead of asking for an analysis that would not help", () => {
    const base = home({
      destinations: [
        destination(
          "bo",
          "Bolonia",
          completed("a"),
          totals({ comparable: false }),
        ),
      ],
    });
    const origin = base.origin;
    if (!origin) throw new Error("expected an origin");
    const withoutGuide = {
      ...base,
      origin: {
        ...origin,
        courses: origin.courses.map((c, i) =>
          i === 0 ? { ...c, editionId: null, credits: null } : c,
        ),
      },
    };
    expect(headlineFor(withoutGuide)).toEqual({
      kind: "sin_guias",
      destination: "Bolonia",
      courses: [origin.courses[0]?.title],
    });
  });

  it("with AI off shows candidates without evaluating them", () => {
    expect(
      headlineFor(
        home({
          destinations: [
            destination(
              "bo",
              "Bolonia",
              completed("a", true),
              totals({ recomendada: "0", condicional: "0", sinEvaluar: "24" }),
            ),
          ],
        }),
      ),
    ).toEqual({
      kind: "parcial",
      destination: "Bolonia",
      notEvaluated: "24",
      total: "30",
    });
  });

  it("marks a changed guide and the first-visit states", () => {
    const review = headlineFor(
      home({
        destinations: [
          destination(
            "bo",
            "Bolonia",
            { ...completed("a"), status: "needs_review" },
            totals({}),
          ),
        ],
      }),
    );
    expect(review).toMatchObject({ kind: "resultado", needsReview: true });
    expect(headlineFor(home({ state: "sin_contexto" })).kind).toBe(
      "sin_contexto",
    );
    expect(headlineFor(home({ state: "sin_asignaturas" })).kind).toBe(
      "sin_asignaturas",
    );
    expect(
      headlineFor(home({ state: "sin_destinos", destinations: [] })).kind,
    ).toBe("sin_destinos");
  });
});

describe("nextStepView", () => {
  it("links onboarding steps to the profile and the courses fragment", () => {
    expect(
      nextStepView(home({ nextStep: { rule: "completar_contexto" } })).href,
    ).toBe("/estudiante/contexto");
    expect(
      nextStepView(home({ nextStep: { rule: "elegir_asignaturas" } })).href,
    ).toBe("/estudiante/asignaturas");
  });

  it("links each rule to the place where it is solved", () => {
    expect(nextStepView(home()).href).toBe(
      "/estudiante/propuestas?analysisId=a-bo",
    );
    const withDraft = nextStepView(
      home({
        nextStep: {
          rule: "crear_borrador",
          destinationId: "bo",
          draftId: "d1",
        },
      }),
    );
    expect(withDraft).toMatchObject({
      primaryLabel: "abrir_borrador",
      href: "/estudiante/propuestas/d1",
    });
    expect(
      nextStepView(
        home({
          nextStep: {
            rule: "resolver_condicional",
            destinationId: "bo",
            courseId: "est",
          },
        }),
      ),
    ).toMatchObject({
      values: {
        destination: "Università di Bologna",
        course: "Estadística II",
      },
      href: "/estudiante?destino=bo&asignatura=est#evidencia",
    });
  });

  it("names another destination only when the step is not about the one in focus", () => {
    const review = (destinationId: string) =>
      nextStepView(
        home({
          destinations: [
            ...home().destinations,
            destination("lo", "Politechnika Łódzka", completed("a-lo")),
          ],
          nextStep: {
            rule: "revisar_guia_cambiada",
            destinationId,
            analysisId: "a-x",
          },
        }),
      );
    expect(review("bo")).toMatchObject({
      elsewhere: false,
      href: "/estudiante/analisis/a-x",
    });
    expect(review("lo")).toMatchObject({
      elsewhere: true,
      values: { destination: "Politechnika Łódzka" },
    });
    const t = createTranslator({
      locale: "es",
      messages: es,
      namespace: "StudentHomeNextStep",
    });
    const view = review("lo");
    expect(
      t("ctaElsewhere", {
        action: t(`${view.primaryLabel}Cta`),
        destination: String(view.values.destination),
      }),
    ).toBe("Revisar el análisis de Politechnika Łódzka");
    // One button while it runs: the analysis itself.
    expect(
      nextStepView(
        home({ nextStep: { rule: "esperar_analisis", destinationId: "bo" } }),
      ).href,
    ).toBe("/estudiante/analisis/a-bo");
    expect(
      nextStepView(home({ nextStep: { rule: "revisar_asignaturas" } })),
    ).toMatchObject({ elsewhere: false, href: "/estudiante/asignaturas" });
  });
});
