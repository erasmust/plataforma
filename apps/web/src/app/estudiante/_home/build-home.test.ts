import type { AnalysisDetailRecord } from "@ea/engine";
import type { ProposalBlock } from "@ea/mobility";
import { describe, expect, it } from "vitest";
import { verifiedOriginTotal } from "../analisis/_motor/header";
import { alertsView } from "./alerts";
import {
  buildStudentHome,
  type HomeSources,
  madridDate,
  upcomingDeadlines,
} from "./build-home";
import { balanceFor, destinationTabs } from "./destinations";
import { headlineFor, nextStepView } from "./hero";
import { journeyStages } from "./journey";
import { evidenceView, matrixView } from "./matrix";
import { hasMissingGuides, missingGuideTitles } from "./missing-guides";
import { pendingCourses } from "./pending";
import { phasesOf } from "./phases";
import { sinceLastVisit } from "./since";
import { todoItems } from "./todo";

// Synthetic data only (no real students or institutions' records).
const NOW = new Date("2026-12-04T10:00:00Z");
/** The analysis of Bologna proves today's 30 ECTS. */
const PROVEN = new Map([["a-bo", { credits: "30", system: "ECTS" }]]);
const ORIGIN = ["est", "red", "so", "is", "ia"] as const;

const edition = (
  id: string,
  courseId: string,
  code: string,
  credits = "6",
) => ({
  editionId: id,
  courseId,
  code,
  title: `Asignatura ${code}`,
  creditsValue: credits,
  creditsSystem: "ECTS",
  extractionId: `x-${id}`,
});
const originEditions = ORIGIN.map((c, i) => edition(`o-${c}`, c, `1849${i}`));
const destEditions = [
  edition("d-bo1", "c-bo1", "BO-1", "12"),
  edition("d-bo2", "c-bo2", "BO-2"),
  edition("d-bo3", "c-bo3", "BO-3"),
  edition("d-br1", "c-br1", "BR-1", "5"),
];

type Block = AnalysisDetailRecord["blocks"][number];
const block = (
  id: string,
  index: number,
  status: Block["status"],
  origin: string[],
  dest: string[],
  originCredits: string,
  destCredits: string,
  extra: Partial<Block> = {},
): Block => ({
  id,
  analysisId: "",
  blockIndex: index,
  originCourseEditionIds: origin,
  destinationCourseEditionIds: dest,
  status,
  originCreditsTotal: originCredits,
  destinationCreditsTotal: destCredits,
  creditsSystem: "ECTS",
  ruleVerdicts: [],
  claims: [],
  doubts: [],
  ...extra,
});

const analysis = (
  id: string,
  destination: string,
  status: AnalysisDetailRecord["status"],
  blocks: Block[],
  at: string,
  isPartial = false,
): AnalysisDetailRecord => ({
  id,
  userId: "u",
  originInstitutionId: "uam",
  destinationInstitutionId: destination,
  contextId: "ctx",
  inputFingerprint: "f",
  status,
  isPartial,
  similarityModelVersion: "s",
  llmModelVersion: null,
  promptVersion: null,
  ruleVerdicts: [],
  disclaimer: "Esto es una recomendación. Decide tu universidad.",
  createdAt: new Date(at),
  completedAt:
    status === "completed" || status === "needs_review" ? new Date(at) : null,
  blocks: blocks.map((b) => ({ ...b, analysisId: id })),
  doubts: [],
  // Every chosen course had a guide when it ran.
  inputEditionIds: ORIGIN.map((c) => `o-${c}`),
});

const boBlocks = [
  block("bo1", 1, "recomendada", ["o-est", "o-ia"], ["d-bo1"], "12", "12", {
    claims: [
      {
        id: "c1",
        blockId: "bo1",
        fragmentId: "f-origin",
        quotedText: "Inferencia estadística",
        rationale: "r",
      },
      {
        id: "c2",
        blockId: "bo1",
        fragmentId: "f-dest",
        quotedText: "Statistical inference",
        rationale: "r",
      },
    ],
  }),
  block("bo2", 2, "condicional", ["o-red"], ["d-bo2"], "6", "6", {
    doubts: [
      {
        id: "q",
        analysisId: "a-bo",
        blockId: "bo2",
        code: "LAB",
        message: "Sin laboratorio",
        sourceUrl: null,
      },
      {
        id: "q2",
        analysisId: "a-bo",
        blockId: "bo2",
        code: "rule_language_not_verifiable",
        message: "Repite el veredicto de la norma de idioma",
        sourceUrl: null,
      },
    ],
  }),
  block("bo3", 3, "recomendada", ["o-so"], ["d-bo3"], "6", "6"),
];

const proposalBlock = (
  analysisId: string,
  editionIds: string[],
  courseIds: string[],
  status: ProposalBlock["status"] = "recomendada",
  destination = "d-bo2",
): ProposalBlock =>
  ({
    id: `pb-${editionIds.join("-")}`,
    status,
    originItems: editionIds.map((editionId, i) => ({
      editionId,
      courseId: courseIds[i] ?? null,
    })),
    destinationItems: [
      { editionId: destination, courseId: destination.replace("d-", "c-") },
    ],
    analysisId,
    ruleIds: [],
    citations: [],
    notes: null,
  }) as unknown as ProposalBlock;

function sources(overrides: Partial<HomeSources> = {}): HomeSources {
  return {
    now: NOW,
    query: {},
    context: {
      id: "ctx",
      updatedAt: new Date("2026-11-10T10:00:00Z"),
      academicYear: "2026-27",
      period: "S2",
      languages: ["Inglés B2"],
      originCourseIds: [...ORIGIN],
    },
    originEditions,
    interests: [
      {
        destinationInstitutionId: "bo",
        offerId: null,
        priority: 1,
        createdAt: new Date("2026-11-01"),
      },
      {
        destinationInstitutionId: "br",
        offerId: null,
        priority: 2,
        createdAt: new Date("2026-11-02"),
      },
      {
        destinationInstitutionId: "lo",
        offerId: null,
        priority: null,
        createdAt: new Date("2026-11-03"),
      },
      {
        destinationInstitutionId: "dr",
        offerId: null,
        priority: null,
        createdAt: new Date("2026-11-04"),
      },
    ],
    institutions: [
      { id: "bo", code: "UNIBO", name: "Università di Bologna", country: "IT" },
      { id: "br", code: "VUT", name: "VUT Brno", country: "CZ" },
      { id: "lo", code: "TUL", name: "Politechnika Łódzka", country: "PL" },
      { id: "dr", code: "TUD", name: "TU Dresden", country: "DE" },
    ],
    screening: [
      {
        destinationInstitutionId: "bo",
        coverage: { status: "disponible" },
        offers: [
          {
            offerId: "A",
            callId: "call",
            callTitle: "Convocatoria A",
            applicationOpensAt: null,
            applicationClosesAt: null,
            callSourceUrl: "https://example.test/a",
            callSourceQuote: "Convocatoria A.",
            callDeadlines: [
              {
                key: "la",
                label: "Learning Agreement",
                startsAt: null,
                endsAt: "2026-12-13",
                sourceUrl: "https://example.test/c",
                sourceQuote: "q",
              },
              {
                key: "old",
                label: "Pasado",
                startsAt: null,
                endsAt: "2026-11-01",
                sourceUrl: "https://example.test/c",
                sourceQuote: "q",
              },
              {
                key: "nodate",
                label: "Alojamiento",
                startsAt: null,
                endsAt: null,
                sourceUrl: "https://example.test/c",
                sourceQuote: "q",
              },
            ],
          },
        ],
      },
      {
        destinationInstitutionId: "dr",
        coverage: { status: "parcial" },
        offers: [],
      },
    ],
    analyses: [
      analysis("a-bo", "bo", "completed", boBlocks, "2026-12-02T10:00:00Z"),
      analysis("a-br-old", "br", "completed", [], "2026-11-20T10:00:00Z"),
      analysis(
        "a-br",
        "br",
        "needs_review",
        [block("br1", 1, "condicional", ["o-est"], ["d-br1"], "6", "5")],
        "2026-12-01T10:00:00Z",
      ),
      analysis("a-lo", "lo", "running", [], "2026-12-03T10:00:00Z"),
    ],
    editions: destEditions,
    fragments: [
      {
        id: "f-origin",
        extractionId: "x-o-est",
        sourceUrl: "https://example.test/o",
      },
      {
        id: "f-dest",
        extractionId: "x-d-bo1",
        sourceUrl: "https://example.test/d",
      },
    ],
    drafts: [],
    versions: [],
    ...overrides,
  };
}

describe("student home: only what the analysis really evaluated (M6-19)", () => {
  const bologna = (
    over: Partial<AnalysisDetailRecord> = {},
    extra: Partial<HomeSources> = {},
  ) => {
    const base = sources({
      screening: [],
      provenTotals: new Map([["a-bo", { credits: "30", system: "ECTS" }]]),
      ...extra,
    });
    return buildStudentHome({
      ...base,
      interests: base.interests.slice(0, 1),
      analyses: [
        {
          ...analysis(
            "a-bo",
            "bo",
            "completed",
            boBlocks,
            "2026-12-02T10:00:00Z",
          ),
          ...over,
        },
      ],
    });
  };
  const cellOf = (home: ReturnType<typeof bologna>, courseId: string) =>
    home.matrix.find((r) => r.course.courseId === courseId)?.cells[0];

  it("does not say «sin candidata» of a guide published after the analysis", () => {
    // «is» has a guide today, but the analysis did not read it.
    for (const inputEditionIds of [["o-est", "o-red", "o-so"], undefined]) {
      const home = bologna(
        { inputEditionIds },
        { query: { destinationId: "bo", courseId: "is" } },
      );
      expect(cellOf(home, "is")).toMatchObject({ kind: "sin_leer" });
      expect(home.destinations[0]?.totals?.sinBloque).toBe("0");
      expect(evidenceView(home)).toMatchObject({
        kind: "sin_leer",
        engineHref: "/estudiante/analisis/a-bo",
      });
      expect(home.nextStep.rule).not.toBe("buscar_alternativa");
    }
    const read = bologna();
    expect(cellOf(read, "is")).toMatchObject({ kind: "sin_bloque" });
    expect(read.destinations[0]?.totals?.sinBloque).toBe("6");
  });

  it("does not count as «sin candidata» what ran without the AI", () => {
    const home = bologna({
      isPartial: true,
      blocks: [block("p1", 1, "sin_evaluar", ["o-est"], ["d-bo2"], "6", "6")],
    });
    expect(cellOf(home, "is")).toMatchObject({ kind: "sin_evaluar" });
    // The headline counts only the courses that do have a candidate.
    expect(home.destinations[0]?.totals).toMatchObject({
      sinEvaluar: "6",
      sinBloque: "0",
      sinBloqueSinEvaluar: "24",
    });
    const balance = balanceFor(home);
    if (balance?.kind !== "resultado") throw new Error("unexpected");
    expect(balance.segments.map((s) => [s.kind, s.credits])).toEqual([
      ["sin_evaluar", "30"],
    ]);
    expect(new Set(balance.courses.map((c) => c.kind))).toEqual(
      new Set(["sin_evaluar"]),
    );
  });

  it("never presents a result of another selection as current", () => {
    const context = sources().context;
    if (!context) throw new Error("unexpected");
    const at = new Date("2026-12-02T10:00:00Z");
    const draft = {
      id: "dr1",
      destinationInstitutionId: "bo",
      revision: 1,
      title: "Bolonia",
      blocks: [proposalBlock("a-bo", ["o-so"], ["so"])],
      updatedAt: at,
    };
    for (const over of [
      // Saved later, or at the very same moment: the order is not proven.
      { context: { ...context, updatedAt: NOW } },
      { context: { ...context, updatedAt: at } },
      { context: { ...context, id: "another" } },
    ])
      for (const drafts of [[], [draft]]) {
        const home = bologna(
          {},
          {
            ...over,
            drafts,
            provenTotals: new Map([["a-bo", null]]),
            query: { destinationId: "bo", courseId: "est" },
          },
        );
        expect(home.matrix.map((r) => r.cells[0]?.kind)).toEqual(
          Array(5).fill("anterior"),
        );
        const cells = matrixView(home).rows.map((r) => r.cells[0]);
        expect(cells.map((c) => [c?.status, c?.block])).toEqual(
          Array(5).fill(["sin_analisis", null]),
        );
        // Only «is» had no result then either.
        expect(cells.filter((c) => c?.previous)).toHaveLength(4);
        expect(home.destinations[0]?.totals?.sinBloque).toBe("0");
        // The old block stays one click away, with nothing to add from here.
        expect(evidenceView(home)).toMatchObject({
          kind: "anterior",
          engineHref: "/estudiante/analisis/a-bo?bloque=bo1",
        });
        // Neither a draft of old blocks nor «al día».
        expect(home.nextStep).toEqual({
          rule: "repetir_analisis",
          destinationId: "bo",
          analysisId: "a-bo",
          why: "anterior",
        });
      }
  });
});

describe("student home: a course added after asking for the analysis (M6-19)", () => {
  it("is neither being analysed nor failed", () => {
    const base = sources({ screening: [], query: { destinationId: "lo" } });
    if (!base.context) throw new Error("unexpected");
    // Asked with the other four; «is» was added afterwards.
    const context = {
      ...base.context,
      updatedAt: new Date("2026-12-03T11:00:00Z"),
    };
    for (const [status, attempt, step] of [
      ["queued", "analizando", { rule: "esperar_analisis", outdated: true }],
      ["running", "analizando", { rule: "esperar_analisis", outdated: true }],
      ["failed", "fallido", { rule: "reintentar_analisis" }],
    ] as const) {
      const home = buildStudentHome({
        ...base,
        context,
        query: { destinationId: "lo", courseId: "is" },
        interests: base.interests.filter(
          (i) => i.destinationInstitutionId === "lo",
        ),
        analyses: [analysis("a-lo", "lo", status, [], "2026-12-03T10:00:00Z")],
      });
      expect(
        matrixView(home).rows.map((r) => [
          r.cells[0]?.status,
          r.cells[0]?.previous,
        ]),
      ).toEqual(Array(5).fill(["sin_analisis", false]));
      expect(evidenceView(home)).toMatchObject({ kind: "anterior", attempt });
      expect(home.nextStep).toMatchObject(step);
    }
  });
});

describe("student home: state and next step", () => {
  it("asks for the context, then the courses, then destinations", () => {
    expect(buildStudentHome(sources({ context: null })).nextStep).toEqual({
      rule: "completar_contexto",
    });
    const noCourses = buildStudentHome(
      sources({
        context: {
          id: "ctx",
          updatedAt: NOW,
          academicYear: null,
          period: "S1",
          languages: [],
          originCourseIds: [],
        },
        originCatalogAvailable: false,
      }),
    );
    expect(noCourses.state).toBe("sin_asignaturas");
    expect(noCourses.originCatalogAvailable).toBe(false);
    expect(noCourses.nextStep).toEqual({ rule: "elegir_asignaturas" });
    const noDestinations = buildStudentHome(sources({ interests: [] }));
    expect(noDestinations.state).toBe("sin_destinos");
    expect(noDestinations.nextStep).toEqual({ rule: "anadir_destinos" });
  });

  it("keeps a deadline within 14 days as a dated alert, never as the next step", () => {
    const home = buildStudentHome(sources());
    expect(home.alerts[0]).toMatchObject({
      kind: "plazo",
      deadline: { label: "Learning Agreement", daysLeft: 9 },
    });
    expect(home.nextStep).toEqual(
      buildStudentHome(sources({ screening: [] })).nextStep,
    );
    // The date is still in «Te toca», with the step above it.
    expect(todoItems(home)[0]).toMatchObject({
      kind: "aviso",
      alert: { kind: "plazo", date: "2026-12-13", days: 9 },
    });
  });

  it("puts the destination in focus first: changed guide, no analysis, failed one", () => {
    const step = (destinationId: string) =>
      buildStudentHome(sources({ query: { destinationId } })).nextStep;
    expect(step("br")).toEqual({
      rule: "revisar_guia_cambiada",
      destinationId: "br",
      analysisId: "a-br",
    });
    expect(step("dr")).toEqual({
      rule: "analizar_destino",
      destinationId: "dr",
    });
    // Bologna has its own work: the changed guide of Brno is an alert.
    const bologna = buildStudentHome(sources({ provenTotals: PROVEN }));
    expect(bologna.focus.destinationId).toBe("bo");
    expect(bologna.nextStep).toMatchObject({
      rule: "resolver_condicional",
      destinationId: "bo",
    });
    expect(alertsView(bologna)).toContainEqual(
      expect.objectContaining({ kind: "guia_cambiada", key: "guia:a-br" }),
    );
  });

  it("goes to the other destinations while the one in focus is running", () => {
    // Łódź is being analysed: nothing to do on it but wait.
    // The one opened last, unless the address or the saved ones say otherwise.
    const focus = (query: HomeSources["query"]) =>
      buildStudentHome(sources({ query })).focus.destinationId;
    expect(focus({ remembered: "lo" })).toBe("lo");
    expect(focus({ destinationId: "br", remembered: "lo" })).toBe("br");
    expect(focus({ remembered: "not-saved" })).toBe("bo");

    const waiting = sources({ query: { destinationId: "lo" } });
    expect(buildStudentHome(waiting).nextStep).toEqual({
      rule: "revisar_guia_cambiada",
      destinationId: "br",
      analysisId: "a-br",
    });
    waiting.analyses = waiting.analyses.filter((a) => a.id !== "a-br");
    expect(buildStudentHome(waiting).nextStep).toMatchObject({
      rule: "analizar_destino",
      destinationId: "dr",
    });
  });

  it("says that the plan cannot be checked, never that a course is outside it", () => {
    const { context } = sources();
    if (!context) throw new Error("context");
    const unknown = buildStudentHome(
      sources({
        context: { ...context, updatedAt: new Date("2026-12-03T10:00:00Z") },
        originEditions: [],
        planKnown: false,
      }),
    );
    expect(headlineFor(unknown).kind).toBe("plan_desconocido");
    expect(balanceFor(unknown)?.kind).toBe("plan_desconocido");
    expect(
      new Set(destinationTabs(unknown).map((tab) => tab.metric.kind)),
    ).toEqual(new Set(["plan_desconocido"]));
    // Nor that its guide is missing: nobody could look for it.
    expect(hasMissingGuides(unknown)).toBe(false);
    expect(missingGuideTitles(unknown)).toEqual([]);
    expect(unknown.nextStep).toEqual({ rule: "revisar_plan" });
    expect(nextStepView(unknown).href).toBe("/estudiante/contexto");
    expect(pendingCourses(unknown)).toEqual([]);
    expect(
      journeyStages(unknown)?.find((s) => s.status === "actual"),
    ).toMatchObject({ key: "asignaturas", href: "/estudiante/contexto" });
  });

  it("asks to review the courses before anything about a destination", () => {
    const outside = buildStudentHome(sources({ outsidePlan: new Set(["so"]) }));
    expect(outside.nextStep).toEqual({ rule: "revisar_asignaturas" });
    expect(headlineFor(outside).kind).toBe("fuera_plan");
    expect(
      journeyStages(outside)?.find((s) => s.status === "actual")?.key,
    ).toBe("asignaturas");
  });

  it("repeats an analysis that cannot be compared, as the headline says", () => {
    const old = buildStudentHome(
      sources({ provenTotals: new Map([["a-bo", null]]) }),
    );
    expect(headlineFor(old).kind).toBe("sin_comparar");
    expect(old.nextStep).toEqual({
      rule: "repetir_analisis",
      destinationId: "bo",
      analysisId: "a-bo",
    });
  });

  it("does not repeat an up-to-date analysis that found nothing", () => {
    const empty = (over: Partial<HomeSources> = {}, partial = false) => {
      const a = analysis(
        "a-bo",
        "bo",
        "completed",
        [],
        "2026-12-02T10:00:00Z",
        partial,
      );
      const { context } = { ...sources(), ...over };
      if (!context) throw new Error("context");
      // The same rule as the page: the total comes from the guides it read.
      const proven = verifiedOriginTotal({
        analysis: a,
        editions: originEditions.map((e) => ({
          ...e,
          institutionId: "uam",
          academicYear: "2026-27",
          status: "published" as const,
          publishedAt: new Date("2026-10-01T10:00:00Z"),
        })),
        originContext: {
          id: context.id,
          institutionId: "uam",
          originCourseIds: [...context.originCourseIds],
          updatedAt: context.updatedAt,
        },
      });
      return buildStudentHome(
        sources({
          interests: sources().interests.slice(0, 1),
          provenTotals: new Map([["a-bo", proven]]),
          analyses: [a],
          ...over,
        }),
      );
    };
    const home = empty();
    expect(headlineFor(home)).toEqual({
      kind: "sin_candidatas",
      destination: "Università di Bologna",
      total: "30",
      needsReview: false,
    });
    expect(destinationTabs(home)[0]?.metric).toEqual({
      kind: "sin_candidatas",
      review: false,
    });
    expect(home.nextStep.rule).toBe("buscar_alternativa");
    expect(balanceFor(home)).toMatchObject({
      kind: "resultado",
      segments: [{ kind: "sin_cubrir", credits: "30" }],
    });
    expect(
      journeyStages(home)?.find((s) => s.key === "analisis"),
    ).toMatchObject({ status: "hecho", state: "analizado" });
    // The other courses without a candidate are listed too.
    expect(
      todoItems(home).filter((i) => i.kind === "sin_cubrir").length,
    ).toBeGreaterThan(0);
    // Without the AI nothing was evaluated: there is nothing to replace.
    const partial = empty({}, true);
    expect(partial.nextStep.rule).toBe("crear_borrador");
    expect(headlineFor(partial)).toMatchObject({
      kind: "parcial",
      notEvaluated: "0",
    });
    // After a change in the selection it does have to be repeated.
    const { context } = sources();
    if (!context) throw new Error("context");
    const changed = empty({
      context: { ...context, updatedAt: new Date("2026-12-03T10:00:00Z") },
    });
    expect(changed.nextStep.rule).toBe("repetir_analisis");
    expect(headlineFor(changed).kind).toBe("sin_comparar");
  });

  it("names the missing guide before asking to repeat an older analysis", () => {
    const { context } = sources();
    if (!context) throw new Error("context");
    const changed = {
      context: { ...context, updatedAt: new Date("2026-12-03T10:00:00Z") },
      provenTotals: new Map([["a-bo", null]]),
    };
    const missing = {
      originEditions: originEditions.filter((e) => e.courseId !== "is"),
      courseTitles: new Map([["is", "Ingeniería del Software"]]),
    };
    const home = buildStudentHome(sources({ ...changed, ...missing }));
    expect(headlineFor(home).kind).toBe("sin_guias");
    expect(home.nextStep).toEqual({ rule: "falta_guia", destinationId: "bo" });
    expect(nextStepView(home)).toMatchObject({
      values: { courses: "Ingeniería del Software", count: 1 },
      href: "/estudiante/asignaturas",
    });
    // Courses outside the plan are a different problem, and come first.
    expect(
      buildStudentHome(
        sources({ ...changed, ...missing, outsidePlan: new Set(["is"]) }),
      ).nextStep.rule,
    ).toBe("revisar_asignaturas");
    // With every guide there, repeating it is what helps.
    expect(buildStudentHome(sources(changed)).nextStep.rule).toBe(
      "repetir_analisis",
    );
  });

  it("does not repeat an analysis because credits cannot be added up", () => {
    const mixed = buildStudentHome(
      sources({
        provenTotals: new Map([["a-bo", null]]),
        originEditions: originEditions.map((e) =>
          e.courseId === "so" ? { ...e, creditsSystem: "hp" } : e,
        ),
      }),
    );
    expect(headlineFor(mixed).kind).toBe("sistemas_distintos");
    expect(mixed.nextStep.rule).toBe("resolver_condicional");
  });

  it("offers a failed analysis again, on the focus or once there is nothing else", () => {
    const failed = sources({
      screening: [],
      interests: [
        {
          destinationInstitutionId: "bo",
          offerId: null,
          priority: 1,
          createdAt: new Date("2026-11-01"),
        },
        {
          destinationInstitutionId: "lo",
          offerId: null,
          priority: 2,
          createdAt: new Date("2026-11-02"),
        },
      ],
      analyses: [
        analysis("a-bo", "bo", "completed", boBlocks, "2026-12-02T10:00:00Z"),
        analysis("a-lo", "lo", "failed", [], "2026-12-03T10:00:00Z"),
      ],
      query: { destinationId: "lo" },
    });
    const retry = {
      rule: "reintentar_analisis",
      destinationId: "lo",
      analysisId: "a-lo",
    };
    expect(buildStudentHome(failed).nextStep).toEqual(retry);
    // Bologna is still running and Łódź can be tried again meanwhile.
    failed.query = { destinationId: "bo" };
    failed.analyses = [
      analysis("a-bo", "bo", "running", [], "2026-12-02T10:00:00Z"),
      ...failed.analyses.filter((a) => a.id === "a-lo"),
    ];
    expect(buildStudentHome(failed).nextStep).toEqual(retry);
  });

  it("then works on the focus destination: conditional, uncovered, draft, version", () => {
    const only = (extra: Partial<HomeSources> = {}) =>
      sources({
        provenTotals: PROVEN,
        screening: [],
        interests: [
          {
            destinationInstitutionId: "bo",
            offerId: null,
            priority: 1,
            createdAt: new Date("2026-11-01"),
          },
        ],
        analyses: [
          analysis("a-bo", "bo", "completed", boBlocks, "2026-12-02T10:00:00Z"),
        ],
        ...extra,
      });
    expect(buildStudentHome(only()).nextStep).toEqual({
      rule: "resolver_condicional",
      destinationId: "bo",
      courseId: "red",
    });

    // Already in the proposal: it is no longer what comes next.
    const included = only({
      drafts: [
        {
          id: "dr0",
          destinationInstitutionId: "bo",
          revision: 1,
          title: "Bolonia",
          blocks: [proposalBlock("a-bo", ["o-red"], ["red"], "condicional")],
          updatedAt: new Date("2026-12-03T10:00:00Z"),
        },
      ],
    });
    const decided = buildStudentHome(included);
    expect(decided.nextStep).toMatchObject({
      rule: "buscar_alternativa",
      destinationId: "bo",
    });
    // «Te toca» does not bring it back: only the draft is left to save.
    expect(todoItems(decided).map((i) => i.kind)).toEqual(["propuesta"]);

    const noConditional = only({
      analyses: [
        analysis(
          "a-bo",
          "bo",
          "completed",
          boBlocks.filter((b) => b.id !== "bo2"),
          "2026-12-02T10:00:00Z",
        ),
      ],
    });
    expect(buildStudentHome(noConditional).nextStep).toMatchObject({
      rule: "buscar_alternativa",
      destinationId: "bo",
    });

    // A candidate the analysis could not evaluate is not a missing one.
    const notEvaluated = only({
      analyses: [
        analysis(
          "a-bo",
          "bo",
          "completed",
          boBlocks.map((b) =>
            b.id === "bo2" ? { ...b, status: "sin_evaluar" as const } : b,
          ),
          "2026-12-02T10:00:00Z",
        ),
      ],
    });
    expect(
      buildStudentHome({
        ...notEvaluated,
        // «is», which has no candidate at all, would come first by code.
        originEditions: originEditions.map((e) =>
          e.courseId === "red" ? { ...e, code: "00000" } : e,
        ),
      }).nextStep,
    ).toEqual({
      rule: "comprobar_equivalencia",
      destinationId: "bo",
      courseId: "red",
    });

    const allCovered = [
      ...boBlocks.filter((b) => b.id !== "bo2"),
      block("bo4", 4, "recomendada", ["o-red", "o-is"], ["d-bo2"], "12", "12"),
    ];
    const covered = only({
      analyses: [
        analysis("a-bo", "bo", "completed", allCovered, "2026-12-02T10:00:00Z"),
      ],
    });
    expect(buildStudentHome(covered).nextStep).toEqual({
      rule: "crear_borrador",
      destinationId: "bo",
      draftId: null,
    });

    const draft = {
      id: "dr1",
      destinationInstitutionId: "bo",
      revision: 2,
      title: "Bolonia",
      blocks: [proposalBlock("a-bo", ["o-so"], ["so"])],
      updatedAt: new Date("2026-12-03T10:00:00Z"),
    };
    const emptyDraft = only({
      analyses: covered.analyses,
      drafts: [{ ...draft, blocks: [] }],
    });
    expect(buildStudentHome(emptyDraft).nextStep).toEqual({
      rule: "crear_borrador",
      destinationId: "bo",
      draftId: "dr1",
    });

    const withDraft = only({ analyses: covered.analyses, drafts: [draft] });
    expect(buildStudentHome(withDraft).nextStep).toEqual({
      rule: "guardar_version",
      destinationId: "bo",
      draftId: "dr1",
    });

    const versioned = only({
      analyses: covered.analyses,
      drafts: [draft],
      versions: [
        {
          id: "v1",
          draftId: "dr1",
          versionNumber: 1,
          createdAt: new Date("2026-12-03T11:00:00Z"),
        },
      ],
    });
    expect(buildStudentHome(versioned).savedVersions).toEqual([
      {
        id: "v1",
        draftId: "dr1",
        destinationId: "bo",
        versionNumber: 1,
        createdAt: "2026-12-03T11:00:00.000Z",
      },
    ]);
    expect(buildStudentHome(versioned)).toMatchObject({
      proposals: [
        {
          destinationId: "bo",
          draftId: "dr1",
          version: 1,
          hasUnversionedChanges: false,
        },
      ],
      otherProposals: 0,
    });
    // Its destination was taken out: the menu has none, the home counts it.
    const removed = {
      ...versioned,
      interests: sources().interests.filter(
        (i) => i.destinationInstitutionId === "dr",
      ),
    };
    expect(buildStudentHome(removed)).toMatchObject({
      proposal: null,
      proposals: [],
      otherProposals: 1,
    });
    // One course of five is not a proposal «al día»: the rest can be joined.
    expect(buildStudentHome(versioned).nextStep).toEqual({
      rule: "unir_asignaturas",
      destinationId: "bo",
      count: 4,
    });
    const chosen = versioned.context?.originCourseIds ?? [];
    versioned.drafts = [
      {
        ...draft,
        blocks: [
          proposalBlock(
            "a-bo",
            chosen.map((id) => `o-${id}`),
            [...chosen],
          ),
        ],
      },
    ];
    expect(buildStudentHome(versioned).nextStep).toEqual({
      rule: "propuesta_al_dia",
      destinationId: "bo",
      draftId: "dr1",
    });
    // Nothing left on Bologna: the next one in the list gives the step.
    versioned.interests = sources().interests.filter((i) =>
      ["bo", "dr"].includes(i.destinationInstitutionId),
    );
    expect(buildStudentHome(versioned).nextStep).toEqual({
      rule: "analizar_destino",
      destinationId: "dr",
    });
  });

  it("with AI off, does not ask to resolve or replace blocks that are only 'sin evaluar'", () => {
    const partialBlocks = boBlocks.map((b) => ({
      ...b,
      status: "sin_evaluar" as const,
    }));
    const home = buildStudentHome(
      sources({
        provenTotals: PROVEN,
        screening: [],
        interests: [
          {
            destinationInstitutionId: "bo",
            offerId: null,
            priority: 1,
            createdAt: new Date("2026-11-01"),
          },
        ],
        analyses: [
          analysis(
            "a-bo",
            "bo",
            "completed",
            partialBlocks,
            "2026-12-02T10:00:00Z",
            true,
          ),
        ],
      }),
    );
    expect(home.nextStep).toEqual({
      rule: "crear_borrador",
      destinationId: "bo",
      draftId: null,
    });
    expect(home.destinations[0]?.totals).toMatchObject({
      recomendada: "0",
      sinEvaluar: "24",
    });
  });

  it("waits while the focus analysis is running", () => {
    const home = buildStudentHome(
      sources({
        screening: [],
        query: { destinationId: "lo" },
        interests: [
          {
            destinationInstitutionId: "lo",
            offerId: null,
            priority: 1,
            createdAt: new Date("2026-11-01"),
          },
        ],
        analyses: [
          analysis("a-lo", "lo", "running", [], "2026-12-03T10:00:00Z"),
        ],
      }),
    );
    expect(home.nextStep).toEqual({
      rule: "esperar_analisis",
      destinationId: "lo",
    });
  });
});

describe("student home: destinations, totals and matrix", () => {
  const home = buildStudentHome(sources());

  it("orders destinations by priority and uses the latest analysis of each", () => {
    expect(home.destinations.map((d) => d.institutionId)).toEqual([
      "bo",
      "br",
      "lo",
      "dr",
    ]);
    expect(home.destinations.map((d) => d.analysis?.status ?? null)).toEqual([
      "completed",
      "needs_review",
      "running",
      null,
    ]);
  });

  it("counts only recommended credits as recommended; conditional and uncovered apart", () => {
    expect(home.origin?.creditsTotal).toBe("30");
    expect(home.destinations[0]?.totals).toEqual({
      recomendada: "18",
      condicional: "6",
      sinEvaluar: "0",
      sinBloque: "6",
      sinBloqueSinEvaluar: "0",
      destino: "24",
      system: "ECTS",
      // Without a proven total the figures are not compared with today's.
      comparable: false,
    });
    expect(home.destinations[2]?.totals).toBeNull();
  });

  it("compares an analysis with today's credits only when its total is proven and equal", () => {
    const comparable = (proven: { credits: string; system: string } | null) =>
      buildStudentHome(sources({ provenTotals: new Map([["a-bo", proven]]) }))
        .destinations[0]?.totals?.comparable;
    expect(comparable({ credits: "30", system: "ECTS" })).toBe(true);
    // Same figure written differently is still the same total.
    expect(comparable({ credits: "30.00", system: "ECTS" })).toBe(true);
    // The selection changed (or a guide did) since the analysis.
    expect(comparable({ credits: "24", system: "ECTS" })).toBe(false);
    expect(comparable({ credits: "30", system: "CFU" })).toBe(false);
    expect(comparable(null)).toBe(false);
  });

  it("titles a chosen course without edition from the public catalogue", () => {
    const home = buildStudentHome(
      sources({
        originEditions: originEditions.filter((e) => e.courseId !== "is"),
        courseTitles: new Map([["is", "Ingeniería del Software"]]),
      }),
    );
    expect(home.origin?.courses.find((c) => c.courseId === "is")).toMatchObject(
      { editionId: null, title: "Ingeniería del Software" },
    );
  });

  it("builds N:M cells with their sibling courses and the special states", () => {
    const row = (courseId: string) =>
      home.matrix.find((r) => r.course.courseId === courseId);
    expect(row("est")?.cells[0]).toMatchObject({
      kind: "bloque",
      blockIndex: 1,
      siblingCourseIds: ["ia"],
      status: "recomendada",
    });
    expect(row("ia")?.cells[0]).toMatchObject({
      kind: "bloque",
      blockIndex: 1,
      siblingCourseIds: ["est"],
    });
    expect(row("is")?.cells[0]).toMatchObject({ kind: "sin_bloque" });
    expect(row("est")?.cells[1]).toMatchObject({
      kind: "bloque",
      needsReview: true,
    });
    expect(row("est")?.cells[2]).toMatchObject({ kind: "analizando" });
    expect(row("est")?.cells[3]).toMatchObject({ kind: "sin_analisis" });
  });

  it("focuses the most recently completed destination and its conditional course", () => {
    expect(home.focus).toEqual({ destinationId: "bo", courseId: "red" });
    const chosen = buildStudentHome(
      sources({ query: { destinationId: "br", courseId: "est" } }),
    );
    expect(chosen.focus).toEqual({ destinationId: "br", courseId: "est" });
    const foreign = buildStudentHome(
      sources({ query: { destinationId: "not-mine", courseId: "not-mine" } }),
    );
    expect(foreign.focus).toEqual({ destinationId: "bo", courseId: "red" });
  });
});

describe("student home: evidence and proposal", () => {
  it("tells which side each citation comes from", () => {
    const home = buildStudentHome(
      sources({ query: { destinationId: "bo", courseId: "est" } }),
    );
    expect(
      home.evidence?.citations.map((c) => [c.n, c.side, c.sourceUrl]),
    ).toEqual([
      [1, "origen", "https://example.test/o"],
      [2, "destino", "https://example.test/d"],
    ]);
    expect(home.evidence?.origin.map((c) => c.editionId)).toEqual([
      "o-est",
      "o-ia",
    ]);
  });

  it("marks blocks already in the draft and detects a course used by another block", () => {
    const draft = {
      id: "dr1",
      destinationInstitutionId: "bo",
      revision: 4,
      title: "Bolonia",
      blocks: [
        proposalBlock("a-bo", ["o-est", "o-ia"], ["est", "ia"]),
        proposalBlock("a-old", ["o-red"], ["red"]),
      ],
      updatedAt: new Date("2026-12-03T10:00:00Z"),
    };
    const home = buildStudentHome(
      sources({
        drafts: [draft],
        query: { destinationId: "bo", courseId: "red" },
      }),
    );
    expect(
      home.matrix.find((r) => r.course.courseId === "est")?.cells[0],
    ).toMatchObject({ inProposal: true });
    // Doubts derived from a rule verdict repeat the rules list.
    expect(home.evidence?.doubts.map((d) => d.code)).toEqual(["LAB"]);
    expect(
      home.matrix.find((r) => r.course.courseId === "red")?.cells[0],
    ).toMatchObject({ doubtCount: 1 });
    expect(home.evidence).toMatchObject({
      blockId: "bo2",
      inProposal: false,
      proposalConflict: { blockIndex: 2 },
      hasDraft: true,
    });
    expect(home.proposal).toMatchObject({
      draftId: "dr1",
      revision: 4,
      blockCount: 2,
      hasUnversionedChanges: true,
      versions: [],
    });
  });
});

describe("student home: deadlines and alerts", () => {
  it("skips past deadlines, sorts by date and leaves undated ones last", () => {
    const items = upcomingDeadlines(
      sources().screening,
      sources().interests,
      "2026-12-04",
    );
    expect(items.map((d) => [d.label, d.daysLeft])).toEqual([
      ["Learning Agreement", 9],
      ["Alojamiento", null],
    ]);
  });

  it("uses only the saved call, including its application window, in home and visit alerts", () => {
    const { screening, interests } = sources();
    const first = screening[0];
    const a = first?.offers[0];
    const interest = interests[0];
    if (!first || !a || !interest) throw new Error("Missing home fixture");
    const b = {
      ...a,
      offerId: "B",
      callId: "CB",
      callTitle: "Convocatoria B",
      applicationClosesAt: "2026-12-12",
      callSourceQuote: "Solicitudes hasta el 12 de diciembre.",
      callDeadlines: [
        {
          key: "correction",
          label: "Subsanación",
          startsAt: null,
          endsAt: "2026-12-14",
          sourceQuote: "Subsanación hasta el 14 de diciembre.",
          sourceUrl: "https://example.test/sub",
        },
      ],
    };
    const home = buildStudentHome(
      sources({
        interests: [{ ...interest, offerId: "B" }],
        lastVisitSince: new Date("2026-11-24T10:00:00Z"),
        screening: [{ ...first, offers: [a, b] }],
      }),
    );
    expect(home.deadlines).toMatchObject([
      { endsAt: "2026-12-12", daysLeft: 8, sourceQuote: b.callSourceQuote },
      { endsAt: "2026-12-14", daysLeft: 10, label: "Subsanación" },
    ]);
    expect(
      sinceLastVisit(home)
        ?.items.filter((i) => i.kind === "plazo")
        .map((i) => i.daysLeft),
    ).toEqual([8, 10]);
  });

  it("skips missing or ambiguous calls but keeps a shared window once, even without other events", () => {
    const { screening, interests } = sources();
    const dest = screening[0];
    const offer = dest?.offers[0];
    const interest = interests[0];
    if (!dest || !offer || !interest) throw new Error("Missing home fixture");
    const a = {
      ...offer,
      applicationClosesAt: "2026-12-04",
      callDeadlines: [],
    };
    const b = { ...a, offerId: "B" };
    const read = (offers: typeof dest.offers, offerId: string | null = null) =>
      upcomingDeadlines(
        [{ ...dest, offers }],
        [{ ...interest, offerId }],
        "2026-12-04",
      );
    expect(read([a], "old")).toEqual([]);
    expect(read([a, { ...b, callId: "CB" }])).toEqual([]);
    expect(read([a, b])).toMatchObject([
      { daysLeft: 0, sourceQuote: a.callSourceQuote },
    ]);
    expect(read([a])).toEqual(read([b, a]));
    expect(read([{ ...a, applicationClosesAt: "2026-12-03" }])).toEqual([]);
    expect(read([{ ...a, callSourceQuote: "  " }])).toEqual([]);
  });

  it("does not turn competing dates into alerts, while keeping unrelated events", () => {
    const { screening, interests } = sources();
    const dest = screening[0];
    const a = dest?.offers[0];
    const milestone = a?.callDeadlines[0];
    if (!dest || !a || !milestone) throw new Error("Missing home fixture");
    const offer = {
      ...a,
      applicationClosesAt: "2026-12-06",
      callDeadlines: [
        { ...milestone, key: "solicitud", endsAt: "2026-12-07" },
        { ...milestone, key: "correction", endsAt: "2026-12-06" },
      ],
    };
    expect(
      upcomingDeadlines(
        [{ ...dest, offers: [offer] }],
        interests,
        "2026-12-04",
      ),
    ).toMatchObject([
      { endsAt: "2026-12-06", daysLeft: 2, sourceQuote: milestone.sourceQuote },
    ]);
  });

  it("omits disputed application dates even with a matching milestone, counts identical ones once and caps at three (#362)", () => {
    const { screening, interests } = sources();
    const dest = screening[0];
    const a = dest?.offers[0];
    const milestone = a?.callDeadlines[0];
    if (!dest || !a || !milestone) throw new Error("Missing home fixture");
    const disputed = {
      ...a,
      applicationOpensAt: "2026-12-01",
      applicationClosesAt: "2026-12-06",
      callDeadlines: [
        {
          ...milestone,
          key: "solicitud",
          label: "Solicitud",
          startsAt: "2026-12-01",
          endsAt: "2026-12-06",
          sourceUrl: "https://example.test/portal-solicitud",
          sourceQuote: "Portal: 1 al 6 de diciembre.",
        },
        {
          ...milestone,
          key: "application",
          label: "Solicitud",
          startsAt: null,
          endsAt: "2026-12-08",
          sourceUrl: "https://example.test/aviso-ampliacion",
          sourceQuote: "Aviso: cierre el 8 de diciembre.",
        },
        ...[9, 10, 11, 12].map((day, index) => ({
          ...milestone,
          key: index === 0 ? "subsanacion" : `hito-${index}`,
          label: index === 0 ? "Subsanación" : `Hito ${index}`,
          startsAt: null,
          endsAt: `2026-12-${String(day).padStart(2, "0")}`,
        })),
      ],
    };
    const home = buildStudentHome(
      sources({ screening: [{ ...dest, offers: [disputed] }] }),
    );
    expect(home.deadlines.map((d) => [d.label, d.endsAt])).toEqual([
      ["Subsanación", "2026-12-09"],
      ["Hito 1", "2026-12-10"],
      ["Hito 2", "2026-12-11"],
    ]);
    expect(home.alerts[0]).toMatchObject({
      kind: "plazo",
      deadline: { label: "Subsanación", daysLeft: 5 },
    });

    const startConflict = {
      ...a,
      applicationOpensAt: "2026-12-01",
      applicationClosesAt: "2026-12-06",
      callDeadlines: [
        {
          ...milestone,
          key: "solicitud",
          startsAt: "2026-12-03",
          endsAt: "2026-12-06",
        },
      ],
    };
    expect(
      upcomingDeadlines(
        [{ ...dest, offers: [startConflict] }],
        interests,
        "2026-12-04",
      ),
    ).toEqual([]);
    expect(
      buildStudentHome(
        sources({ screening: [{ ...dest, offers: [startConflict] }] }),
      ).alerts.some((alert) => alert.kind === "plazo"),
    ).toBe(false);

    const sameAsCall = {
      key: "solicitud",
      label: "Solicitud",
      startsAt: "2026-12-01",
      endsAt: "2026-12-06",
      sourceUrl: a.callSourceUrl,
      sourceQuote: a.callSourceQuote,
    };
    const otherExplicit = {
      ...sameAsCall,
      sourceUrl: "https://example.test/portal-b",
      sourceQuote: "Portal B: solicitudes del 1 al 6 de diciembre.",
    };
    const identical = {
      ...a,
      applicationOpensAt: "2026-12-01",
      applicationClosesAt: "2026-12-06",
      callDeadlines: [sameAsCall],
    };
    expect(
      upcomingDeadlines(
        [{ ...dest, offers: [identical] }],
        interests,
        "2026-12-04",
      ),
    ).toHaveLength(1);
    for (const [ordered, expected] of [
      [[sameAsCall, otherExplicit], sameAsCall],
      [[otherExplicit, sameAsCall], otherExplicit],
    ] as const) {
      expect(
        upcomingDeadlines(
          [
            {
              ...dest,
              offers: [{ ...identical, callDeadlines: [...ordered] }],
            },
          ],
          interests,
          "2026-12-04",
        ).map((d) => [d.sourceUrl, d.sourceQuote]),
      ).toEqual([[expected.sourceUrl, expected.sourceQuote]]);
    }
  });

  it("dates «Solicitar» when a milestone repeats the application window", () => {
    const { screening } = sources();
    const dest = screening[0];
    const a = dest?.offers[0];
    if (!dest || !a) throw new Error("Missing home fixture");
    const until = (milestoneEnd: string) => {
      const home = buildStudentHome(
        sources({
          screening: [
            {
              ...dest,
              offers: [
                {
                  ...a,
                  applicationClosesAt: "2026-12-12",
                  callDeadlines: [
                    {
                      key: "solicitud",
                      label: "Solicitud",
                      startsAt: null,
                      endsAt: milestoneEnd,
                      sourceUrl: "https://example.test/portal",
                      sourceQuote: "Solicitudes en el portal.",
                    },
                  ],
                },
              ],
            },
          ],
        }),
      );
      return phasesOf(home)?.find((p) => p.key === "solicitar");
    };
    expect(until("2026-12-12")).toMatchObject({
      date: { endsAt: "2026-12-12", closed: false },
    });
    // Sources that disagree do not date it.
    expect(until("2026-12-14")).toMatchObject({ date: null });
  });

  it("limits the summary after merging, excluding past dates and sorting", () => {
    const { screening, interests } = sources();
    const dest = screening[0];
    const a = dest?.offers[0];
    const milestone = a?.callDeadlines[0];
    if (!dest || !a || !milestone) throw new Error("Missing home fixture");
    const offer = {
      ...a,
      applicationClosesAt: "2026-12-06",
      callDeadlines: [15, 8, 3, 5].map((day) => ({
        ...milestone,
        key: String(day),
        endsAt: `2026-12-${String(day).padStart(2, "0")}`,
      })),
    };
    const items = upcomingDeadlines(
      [
        { ...dest, offers: [offer] },
        {
          ...dest,
          destinationInstitutionId: "br",
          offers: [{ ...offer, offerId: "B" }],
        },
      ],
      interests,
      "2026-12-04",
    );
    expect(items.map((d) => d.daysLeft)).toEqual([1, 2, 4]);
  });

  it("orders alerts: deadline, changed guide, incomplete guides; at most three", () => {
    const home = buildStudentHome(sources());
    expect(home.alerts.map((a) => a.kind)).toEqual([
      "plazo",
      "guia_cambiada",
      "guias_incompletas",
    ]);
    expect(home.alerts[2]).toEqual({
      kind: "guias_incompletas",
      destinationId: "dr",
      coverage: "parcial",
    });
  });

  it("uses the calendar date in Madrid", () => {
    expect(madridDate(new Date("2026-12-04T23:30:00Z"))).toBe("2026-12-05");
    expect(madridDate(new Date("2026-07-01T21:59:00Z"))).toBe("2026-07-01");
  });
});
