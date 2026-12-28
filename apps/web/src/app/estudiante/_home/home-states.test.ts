import type { AnalysisDetailRecord } from "@ea/engine";
import type { ProposalBlock } from "@ea/mobility";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../messages/es.json";
import { buildStudentHome, type HomeSources } from "./build-home";
import { headlineFor, nextStepView } from "./hero";
import { evidenceView } from "./matrix";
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

/** The button as the student reads it; a missing value fails. */
const stepText = (h: StudentHome) => {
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

const screening = (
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

describe("an analysis without any guide of the destination", () => {
  const unread = (over: Partial<Analysis> = {}) =>
    analysis([], {
      doubts: [
        {
          id: "q",
          analysisId: "a-bo",
          blockId: null,
          code: "missing_destination_guides",
          message: "No hay guías publicadas.",
          sourceUrl: null,
        },
      ],
      ...over,
    });

  for (const isPartial of [false, true])
    it(`cannot be checked, ${isPartial ? "without" : "with"} the AI`, () => {
      const h = home({
        analyses: [unread({ isPartial })],
        screening: screening("sin_guias"),
      });
      expect(headlineFor(h).kind).toBe("sin_guias_destino");
      expect(h.nextStep.rule).toBe("sin_guias_destino");
      expect(stepText(h).title).toBe(
        "Mira otros destinos mientras no haya guías de Bolonia",
      );
      expect(missing(h)).toEqual(["guias_destino", "propuesta"]);
      // Neither «sin candidata» nor said again in the list.
      expect(h.matrix.map((row) => row.cells[0]?.kind)).toEqual([
        "sin_evaluar",
        "sin_evaluar",
        "sin_evaluar",
      ]);
      expect(evidenceView(h)).toMatchObject({
        kind: "sin_evaluar",
        unread: true,
      });
      expect(todoItems(h)).toEqual([]);
    });

  it("is repeated once the guides are published", () => {
    const h = home({
      analyses: [unread()],
      screening: screening("disponible"),
    });
    expect(headlineFor(h).kind).toBe("sin_comparar");
    expect(h.nextStep.rule).toBe("repetir_analisis");
    expect(missing(h)).toEqual(["repetir_analisis", "propuesta"]);
  });

  it("still asks for an alternative when it read them, without a cause", () => {
    const h = home({ analyses: [analysis([])] });
    expect(headlineFor(h).kind).toBe("sin_candidatas");
    expect(h.nextStep.rule).toBe("buscar_alternativa");
    expect(stepText(h).body).toBe(
      "El análisis no propone ninguna asignatura para esta. Puedes consultar sus dudas o buscarla tú.",
    );
  });
});

describe("the date of «Solicitar»", () => {
  const date = (closes: string | null, milestones: string[] = []) => {
    const phase = phasesOf(
      home({ screening: screening("disponible", { closes, milestones }) }),
    )?.[1];
    return phase?.key === "solicitar" ? phase.date : undefined;
  };

  it("does not depend on how many deadlines come before", () => {
    expect(
      date("2026-12-20", ["2026-12-10", "2026-12-11", "2026-12-12"]),
    ).toEqual({ endsAt: "2026-12-20", closed: false });
  });

  it("says it closed instead of leaving it unconfirmed", () => {
    expect(date("2026-12-01")).toEqual({ endsAt: "2026-12-01", closed: true });
    // The last day is still open.
    expect(date("2026-12-04")).toEqual({ endsAt: "2026-12-04", closed: false });
    expect(date(null, ["2026-12-10"])).toBeNull();
  });

  it("prefers an open date of another destination, never its closed one", () => {
    const [bo] = screening("disponible", { closes: null });
    const other = (closes: string) => {
      const [item] = screening("disponible", { closes });
      if (!bo || !item) throw new Error("screening");
      const offers = item.offers.map((o) => ({ ...o, callId: "other" }));
      const interest = (id: string, priority: number) => ({
        destinationInstitutionId: id,
        offerId: null,
        priority,
        createdAt: SAVED_AT,
      });
      return home({
        interests: [interest("bo", 1), interest("br", 2)],
        screening: [bo, { ...item, destinationInstitutionId: "br", offers }],
      }).application;
    };
    expect(other("2026-12-20")).toEqual({
      endsAt: "2026-12-20",
      closed: false,
    });
    expect(other("2026-12-01")).toBeNull();
  });
});

describe("credits in several systems", () => {
  const originEditions = [edition("est"), edition("red"), edition("so", "hp")];
  const provenTotals = new Map([["a-bo", null]]);
  const blocks = each("recomendada", "recomendada");

  it("has no figure, and nothing to repeat, once every guide was read", () => {
    const h = home({
      originEditions,
      provenTotals,
      analyses: [analysis([...blocks, block(2, "recomendada", ["so"])])],
    });
    expect(headlineFor(h).kind).toBe("sistemas_distintos");
    expect(h.nextStep.rule).toBe("crear_borrador");
    expect(missing(h)).toEqual(["propuesta"]);
  });

  it("asks to repeat an analysis that did not read a course", () => {
    const h = home({
      originEditions,
      provenTotals,
      analyses: [analysis(blocks, { inputEditionIds: ["o-est", "o-red"] })],
    });
    expect(h.matrix[2]?.cells[0]?.kind).toBe("sin_leer");
    expect(headlineFor(h).kind).toBe("sin_comparar");
    expect(h.nextStep.rule).toBe("repetir_analisis");
    expect(missing(h)).toEqual(["repetir_analisis", "propuesta"]);
  });
});

describe("an equivalence that joins several courses", () => {
  const pair = block(0, "condicional", ["est", "red"]);

  it("is not a task when it is already the next step", () => {
    const h = home({
      analyses: [analysis([pair, block(1, "recomendada", ["so"])])],
    });
    expect(h.nextStep).toMatchObject({
      rule: "resolver_condicional",
      courseId: "est",
    });
    expect(suggestions(h)).toEqual([]);
  });

  it("is one task when the next step is another", () => {
    const h = home({
      analyses: [
        analysis([
          { ...pair, status: "sin_evaluar" },
          ...[block(1, "condicional", ["so"])],
        ]),
      ],
    });
    expect(h.nextStep).toMatchObject({ courseId: "so" });
    expect(suggestions(h).map((i) => i.key)).toEqual(["sin_evaluar:est"]);
  });
});

describe("an analysis whose guides changed", () => {
  const blocks = each("recomendada", "condicional", "recomendada");
  const changed = { status: "needs_review" } as const;

  for (const [name, over, sourcesOver] of [
    ["without the AI", { isPartial: true }, {}],
    ["that cannot be compared", {}, { provenTotals: new Map() }],
    ["older than the selection", { createdAt: new Date("2026-11-01") }, {}],
  ] as const)
    it(`is reviewed first, ${name}`, () => {
      const h = home({
        analyses: [analysis(blocks, { ...changed, ...over })],
        ...sourcesOver,
      });
      expect(h.nextStep.rule).toBe("revisar_guia_cambiada");
      expect(missing(h)).toEqual(["revisar_analisis", "propuesta"]);
      expect(todoItems(h)).toEqual([]);
    });
});

describe("a draft emptied after saving it", () => {
  it("has to be prepared again, not saved", () => {
    const h = home({
      analyses: [analysis(each("recomendada", "recomendada", "recomendada"))],
      drafts: draft([]),
      versions: version("2026-12-02T12:00:00Z"),
    });
    expect(h.nextStep).toMatchObject({ rule: "crear_borrador", draftId: "dr" });
    expect(missing(h)).toEqual(["propuesta"]);
    expect(suggestions(h)).toEqual([]);
  });
});
