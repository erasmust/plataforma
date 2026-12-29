import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../messages/es.json";
import { alertsView } from "./alerts";
import type { HomeSources } from "./build-home";
import { destinationCards, keptWork, unsavedWork } from "./destinations";
import { doneFacts, factMessage } from "./facts";
import { headlineFor } from "./hero";
import {
  type Analysis,
  analysis,
  COURSES,
  draft,
  each,
  edition,
  home,
  joined,
  SAVED_AFTER,
  SAVED_AT,
  screening,
  stepText,
  version,
} from "./home-fixture";
import { phasesOf } from "./phases";
import { sinceLastVisit } from "./since";
import { todoItems } from "./todo";
import type { StudentHome } from "./types";

/**
 * Every state of the home and what it says in each one, row by row: the codes
 * (A1, B2…) are the rows of the table the change was designed with.
 */

const throwing = (error: Error) => {
  throw error;
};
const tFacts = createTranslator({
  locale: "es",
  messages,
  namespace: "StudentHomeFacts",
  onError: throwing,
});
const facts = (h: StudentHome) =>
  doneFacts(h).map((fact) => {
    const { key, values } = factMessage(fact);
    return tFacts(key, values as never);
  });

const BO = "bo";
const BR = "br";
const LO = "lo";
const INSTITUTIONS: HomeSources["institutions"] = [
  { id: BO, code: "BO", name: "Bolonia", country: "IT" },
  { id: BR, code: "BR", name: "Brno", country: "CZ" },
  { id: LO, code: "LO", name: "Łódź", country: "PL" },
  { id: "origin", code: "OR", name: "Origen", country: "ES" },
];

const saved = (...ids: string[]): HomeSources["interests"] =>
  ids.map((id, i) => ({
    destinationInstitutionId: id,
    offerId: null,
    priority: i + 1,
    createdAt: SAVED_AT,
  }));

const FULL = each("recomendada", "recomendada", "recomendada");
const of = (id: string, over: Partial<Analysis> = {}, blocks = FULL) =>
  analysis(blocks, { id: `a-${id}`, destinationInstitutionId: id, ...over });
const at = (day: string) => {
  const date = new Date(`${day}T10:00:00Z`);
  return { createdAt: date, completedAt: date };
};
const proposalOf = (id: string, courses: string[] = [...COURSES]) =>
  draft(courses.length > 0 ? [joined(courses, `a-${id}`)] : []).map((d) => ({
    ...d,
    id: id === BO ? "dr" : `dr-${id}`,
    destinationInstitutionId: id,
  }));

const PROVEN = new Map(
  [BO, BR, LO].map((id) => [`a-${id}`, { credits: "18", system: "ECTS" }]),
);

/** As the page asks for it: with what is not saved. */
const page = (over: Partial<HomeSources> = {}) =>
  home({
    institutions: INSTITUTIONS,
    provenTotals: PROVEN,
    ...over,
    query: { unsaved: true, ...over.query },
  });
const focusOf = (h: StudentHome) => ({
  focus: h.focus.destinationId,
  reason: h.focusReason ?? null,
  others: (h.otherWork ?? []).map((w) => w.destinationId),
});
const saves = (h: StudentHome) =>
  h.destinations.filter((d) => !d.notSaved).map((d) => d.institutionId);

describe("A. which destination", () => {
  it("A1 · nothing saved, one with a version", () => {
    const h = page({
      interests: [],
      analyses: [of(BO)],
      drafts: proposalOf(BO),
      versions: SAVED_AFTER,
    });
    expect(h.state).toBe("en_marcha");
    expect(focusOf(h)).toEqual({ focus: BO, reason: null, others: [] });
    expect(h.destinations[0]?.notSaved).toBe(true);
    expect(facts(h)).toEqual([
      "Analizado el 2 dic 2026",
      "3 de 3 asignaturas unidas",
      "v1 guardada el 3 dic 2026",
    ]);
    // It is never shown among the saved ones.
    expect(destinationCards(h)).toEqual([]);
  });

  it("A2 · a saved one with nothing done, an unsaved one with a version", () => {
    const h = page({
      interests: saved(BR),
      analyses: [of(BO)],
      drafts: proposalOf(BO),
      versions: SAVED_AFTER,
    });
    expect(focusOf(h)).toEqual({ focus: BO, reason: "avance", others: [] });
    expect(saves(h)).toEqual([BR]);
    expect(destinationCards(h).map((c) => c.id)).toEqual([BR]);
  });

  it("A3 · the version weighs more than a later analysis", () => {
    const h = page({
      interests: saved(BR, BO),
      analyses: [of(BO), of(BR, at("2026-12-04"))],
      drafts: proposalOf(BO),
      versions: SAVED_AFTER,
    });
    expect(focusOf(h)).toEqual({ focus: BO, reason: "avance", others: [] });
  });

  it("A4 · with the same done, the latest", () => {
    const h = page({
      interests: saved(BO, BR),
      analyses: [of(BO), of(BR, at("2026-12-03"))],
    });
    expect(focusOf(h)).toEqual({ focus: BR, reason: "avance", others: [] });
  });

  it("A5 · the one opened last goes first", () => {
    const over = {
      interests: saved(BO, BR),
      analyses: [of(BO)],
      drafts: proposalOf(BO),
      versions: SAVED_AFTER,
    };
    for (const query of [{ remembered: BR }, { destinationId: BR }])
      expect(focusOf(page({ ...over, query }))).toEqual({
        focus: BR,
        reason: "abierto",
        others: [],
      });
  });

  const SETTLED = {
    interests: saved(BR),
    analyses: [of(BR), of(BO)],
    drafts: proposalOf(BO),
    versions: SAVED_AFTER,
  };
  it("A6 · an unsaved one with a version waits beside a saved result", () => {
    const h = page(SETTLED);
    expect(focusOf(h)).toMatchObject({ focus: BR, others: [BO] });
    expect(unsavedWork(h)).toEqual([
      {
        id: BO,
        name: "Bolonia",
        state: "version",
        version: 1,
        href: "/estudiante?destino=bo",
      },
    ]);
    // Its own link opens it.
    const opened = page({ ...SETTLED, query: { destinationId: BO } });
    expect(focusOf(opened)).toEqual({
      focus: BO,
      reason: "abierto",
      others: [],
    });
  });

  it("A7 · an old link does not bring back one with only an analysis", () => {
    const h = page({
      interests: saved(BR),
      analyses: [of(BR), of(BO)],
      query: { destinationId: BO, remembered: BO },
    });
    expect(focusOf(h)).toMatchObject({ focus: BR, others: [BO] });
    expect(alertsView(h)).toEqual([]);
    expect(unsavedWork(h)).toMatchObject([
      { state: "analizado", href: "/estudiante/analisis/a-bo" },
    ]);
  });

  it("A8 · two unsaved ones", () => {
    const h = page({
      interests: [],
      analyses: [of(BR, at("2026-12-04")), of(BO)],
      drafts: proposalOf(BO),
    });
    expect(focusOf(h)).toEqual({ focus: BO, reason: "avance", others: [BR] });
  });

  it("A9 · nothing done in any", () => {
    const h = page({ interests: saved(BO, BR) });
    expect(focusOf(h)).toEqual({ focus: BO, reason: null, others: [] });
    expect(facts(h)).toEqual([]);
  });

  it("A10 · work at the home university is not a destination", () => {
    const base = home().context;
    const h = page({
      interests: [],
      context: base && {
        ...base,
        id: "ctx",
        updatedAt: SAVED_AT,
        institutionId: "origin",
        originCourseIds: [...COURSES],
      },
      analyses: [of("origin")],
    });
    expect(h.state).toBe("sin_destinos");
    expect(h.otherWork).toBeUndefined();
  });

  it("without asking for it, the unsaved work does not count", () => {
    const h = home({
      institutions: INSTITUTIONS,
      interests: [],
      analyses: [of(BO)],
      drafts: proposalOf(BO),
      versions: SAVED_AFTER,
    });
    expect(h.state).toBe("sin_destinos");
    expect(h.destinations).toEqual([]);
  });
});

type Row = {
  code: string;
  what: string;
  over: Partial<HomeSources>;
  headline: ReturnType<typeof headlineFor>["kind"];
  facts: string[];
  step: string;
  href: string;
  body?: RegExp;
};

const OLDER = { createdAt: new Date("2026-11-09T10:00:00Z") };
const RUNNING = { status: "running", completedAt: null } as const;
const NO_GUIDES: Partial<Analysis> = {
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
};
const PARTIAL = { isPartial: true };
const V1 = "v1 guardada el 3 dic 2026";
const BEFORE = version("2026-11-20T10:00:00Z");
const DONE = "Analizado el 2 dic 2026";
const whole = proposalOf(BO);
const PLAN = "/estudiante/plan?destino=bo";
const ANALYSIS = "/estudiante/analisis/a-bo";
const evaluated = (...last: Parameters<typeof each>) => [
  of(BO, {}, each("recomendada", "recomendada", ...last)),
];
const RED = "/estudiante?destino=bo&asignatura=so#evidencia";

const ROWS: Row[] = [
  {
    code: "B4",
    what: "without an analysis",
    over: {},
    headline: "sin_analisis",
    facts: [],
    step: "Analiza Bolonia",
    href: "/estudiante/analisis",
  },
  {
    code: "B5",
    what: "without an analysis, joined by hand and saved",
    over: { drafts: proposalOf(BO, ["est", "red"]), versions: SAVED_AFTER },
    headline: "sin_analisis",
    facts: ["2 de 3 asignaturas unidas", V1],
    step: "Analiza Bolonia",
    href: "/estudiante/analisis",
    body: /Ya has unido asignaturas por tu cuenta/,
  },
  {
    code: "B6",
    what: "in progress",
    over: { analyses: [of(BO, RUNNING)] },
    headline: "analizando",
    facts: ["Análisis en curso"],
    step: "Espera al análisis de Bolonia",
    href: ANALYSIS,
  },
  {
    code: "B7",
    what: "in progress, with a version from before",
    over: {
      analyses: [of(BO, RUNNING)],
      drafts: whole,
      versions: SAVED_AFTER,
    },
    headline: "analizando",
    facts: ["Análisis en curso", "3 de 3 asignaturas unidas", V1],
    step: "Espera al análisis de Bolonia",
    href: ANALYSIS,
  },
  {
    code: "B8",
    what: "in progress, asked for before the last change",
    over: { analyses: [of(BO, { ...RUNNING, ...OLDER })] },
    headline: "analizando",
    facts: ["Análisis en curso"],
    step: "Espera al análisis de Bolonia",
    href: ANALYSIS,
    body: /Cuando termine, repítelo/,
  },
  {
    code: "B9",
    what: "failed",
    over: { analyses: [of(BO, { status: "failed" })] },
    headline: "fallido",
    facts: ["El último análisis no se completó"],
    step: "Vuelve a analizar Bolonia",
    href: "/estudiante/analisis",
  },
  {
    code: "B10",
    what: "a conditional course",
    over: { analyses: evaluated("condicional") },
    headline: "resultado",
    facts: [DONE],
    step: "Resuelve Asignatura so en Bolonia",
    href: RED,
  },
  {
    code: "B11",
    what: "a course without a candidate",
    over: { analyses: evaluated() },
    headline: "resultado",
    facts: [DONE],
    step: "Busca alternativa para Asignatura so en Bolonia",
    href: RED,
  },
  {
    code: "B12",
    what: "a course not evaluated",
    over: { analyses: evaluated("sin_evaluar") },
    headline: "resultado",
    facts: [DONE],
    step: "Mira por qué Asignatura so sigue sin evaluar en Bolonia",
    href: RED,
  },
  {
    code: "B13",
    what: "all recommended, without a draft",
    over: { analyses: [of(BO)] },
    headline: "resultado",
    facts: [DONE],
    step: "Prepara tu propuesta para Bolonia",
    href: "/estudiante/propuestas?analysisId=a-bo",
  },
  {
    code: "B14",
    what: "without an automatic reading, without a draft",
    over: { analyses: [of(BO, PARTIAL)] },
    headline: "parcial",
    facts: ["Analizado el 2 dic 2026, sin lectura automática"],
    step: "Prepara tu propuesta para Bolonia",
    href: PLAN,
    body: /no recomienda nada/,
  },
  {
    code: "B15",
    what: "without an automatic reading, one joined and saved",
    over: {
      analyses: [of(BO, PARTIAL)],
      drafts: proposalOf(BO, ["est"]),
      versions: SAVED_AFTER,
    },
    headline: "parcial",
    facts: [
      "Analizado el 2 dic 2026, sin lectura automática",
      "1 de 3 asignaturas unidas",
      V1,
    ],
    step: "Te faltan 2 asignaturas por unir en Bolonia",
    href: PLAN,
  },
  {
    code: "B16",
    what: "older than the selection",
    over: { analyses: [of(BO, OLDER)] },
    headline: "sin_comparar",
    facts: ["Análisis del 2 dic 2026, anterior a tus últimos cambios"],
    step: "Vuelve a analizar Bolonia",
    href: ANALYSIS,
    body: /Has cambiado tu perfil o tus asignaturas/,
  },
  {
    code: "B17",
    what: "older than the selection, with a version",
    over: {
      analyses: [of(BO, OLDER)],
      drafts: whole,
      versions: SAVED_AFTER,
    },
    headline: "sin_comparar",
    facts: [
      "Análisis del 2 dic 2026, anterior a tus últimos cambios",
      "3 de 3 asignaturas unidas",
      V1,
    ],
    step: "Vuelve a analizar Bolonia",
    href: ANALYSIS,
  },
  {
    code: "B18",
    what: "guides published since",
    over: {
      analyses: [
        of(BO, { inputEditionIds: ["o-est", "o-red"] }, [
          ...each("recomendada", "recomendada"),
        ]),
      ],
      provenTotals: new Map(),
    },
    headline: "sin_comparar",
    facts: [DONE],
    step: "Vuelve a analizar Bolonia",
    href: ANALYSIS,
    body: /guías publicadas que el último análisis no leyó/,
  },
  {
    code: "B19",
    what: "a changed guide, with a version",
    over: {
      analyses: [of(BO, { status: "needs_review" })],
      drafts: whole,
      versions: SAVED_AFTER,
    },
    headline: "resultado",
    facts: [
      "Análisis del 2 dic 2026, por revisar",
      "3 de 3 asignaturas unidas",
      V1,
    ],
    step: "Revisa el análisis de Bolonia",
    href: ANALYSIS,
  },
  {
    code: "B20",
    what: "an empty draft",
    over: { analyses: [of(BO)], drafts: proposalOf(BO, []) },
    headline: "resultado",
    facts: [DONE],
    step: "Prepara tu propuesta para Bolonia",
    href: "/estudiante/propuestas/dr",
  },
  {
    code: "B21",
    what: "joined and never saved",
    over: { analyses: [of(BO)], drafts: whole },
    headline: "resultado",
    facts: [DONE, "3 de 3 asignaturas unidas", "Sin versión guardada"],
    step: "Guarda una versión de tu propuesta",
    href: "/estudiante/propuestas/dr",
  },
  {
    code: "B22",
    what: "changed after the version",
    over: {
      analyses: [of(BO)],
      drafts: whole,
      versions: version("2026-12-02T12:00:00Z"),
    },
    headline: "resultado",
    facts: [
      DONE,
      "3 de 3 asignaturas unidas",
      "v1 guardada el 2 dic 2026, con cambios después",
    ],
    step: "Guarda una versión de tu propuesta",
    href: "/estudiante/propuestas/dr",
  },
  {
    code: "B23",
    what: "saved with one of three joined",
    over: {
      analyses: [of(BO)],
      drafts: proposalOf(BO, ["est"]),
      versions: SAVED_AFTER,
    },
    headline: "resultado",
    facts: [DONE, "1 de 3 asignaturas unidas", V1],
    step: "Te faltan 2 asignaturas por unir en Bolonia",
    href: PLAN,
    body: /La v1 de tu propuesta no las incluye/,
  },
  {
    code: "B24",
    what: "saved and whole",
    over: { analyses: [of(BO)], drafts: whole, versions: SAVED_AFTER },
    headline: "resultado",
    facts: [DONE, "3 de 3 asignaturas unidas", V1],
    step: "Tu propuesta para Bolonia está al día",
    href: "/estudiante/propuestas/dr",
  },
  {
    code: "B25",
    what: "saved before the last analysis",
    over: {
      analyses: [of(BO)],
      drafts: whole.map((d) => ({
        ...d,
        updatedAt: new Date("2026-11-20T09:00:00Z"),
      })),
      versions: BEFORE,
    },
    headline: "resultado",
    facts: [DONE, "3 de 3 asignaturas unidas", "v1 guardada el 20 nov 2026"],
    step: "Comprueba tu propuesta para Bolonia",
    href: "/estudiante/propuestas/dr",
    body: /antes del último análisis/,
  },
  {
    code: "B27",
    what: "no guides of the destination",
    over: {
      analyses: [of(BO, NO_GUIDES, [])],
      screening: screening("sin_guias"),
    },
    headline: "sin_guias_destino",
    facts: [DONE],
    step: "Mira otros destinos mientras no haya guías de Bolonia",
    href: "/estudiante/comparar",
  },
  {
    code: "B28",
    what: "a course outside the known plan",
    over: {
      analyses: [of(BO)],
      originEditions: [edition("est"), edition("red")],
      courseTitles: new Map([["so", "Sistemas Operativos"]]),
      outsidePlan: new Set(["so"]),
      planKnown: true,
    },
    headline: "fuera_plan",
    facts: [DONE],
    step: "Revisa tus asignaturas",
    href: "/estudiante/asignaturas",
  },
  {
    code: "B29",
    what: "an unknown study plan",
    over: {
      analyses: [of(BO)],
      originEditions: [edition("est"), edition("red")],
      courseTitles: new Map([["so", "Sistemas Operativos"]]),
      planKnown: false,
    },
    headline: "plan_desconocido",
    facts: [DONE],
    step: "Comprueba tu titulación",
    href: "/estudiante/contexto",
  },
];

describe("B. what it says of it and the one next step", () => {
  const context = (over: object) =>
    ({ ...home().context, updatedAt: SAVED_AT, ...over }) as never;

  it("B1 · without a profile", () => {
    expect(page({ context: null }).state).toBe("sin_contexto");
  });

  it("B2 · without courses, with something done before", () => {
    const h = page({
      context: context({ id: "ctx", originCourseIds: [] }),
      interests: [],
      analyses: [of(BO)],
      drafts: whole,
      versions: SAVED_AFTER,
    });
    expect(h.state).toBe("sin_asignaturas");
    expect(stepText(h).href).toBe("/estudiante/asignaturas");
    expect(keptWork(h)).toMatchObject([
      { state: "version", version: 1, href: "/estudiante/propuestas/dr" },
    ]);
  });

  it("B3 · with courses and nothing else: it promises no destination", () => {
    const h = page({ interests: [] });
    expect(h.state).toBe("sin_destinos");
    expect(stepText(h).href).toBe("/estudiante/comparar");
    expect(messages.StudentHomeOnboarding.destinationsBodyCountOnly).toMatch(
      /Mira qué destinos hay/,
    );
  });

  it.each(ROWS)("$code · $what", (row) => {
    // The same, whether the destination is saved or not.
    for (const interests of [saved(BO), []]) {
      const h = page({ ...row.over, interests });
      // With nothing done, an unsaved one is not there to speak of.
      if (interests.length === 0 && !row.over.analyses && !row.over.drafts) {
        expect(h.state).toBe("sin_destinos");
        continue;
      }
      expect(h.state).toBe("en_marcha");
      expect(headlineFor(h).kind).toBe(row.headline);
      expect(facts(h)).toEqual(row.facts);
      const step = stepText(h);
      expect([step.title, step.href]).toEqual([row.step, row.href]);
      if (row.body) expect(step.body).toMatch(row.body);
      expect(`${step.title} ${step.body}`).not.toMatch(
        /aprobad|reconocid|convalidad|casi lista/i,
      );
      // Only a whole proposal closes the phase.
      const phase = phasesOf(h)?.[0];
      if (phase?.key === "elegir" && phase.done === phase.steps)
        expect(["B24", "B25"]).toContain(row.code);
    }
  });

  it("B26 · saved, and a course whose guide is not published", () => {
    const h = page({
      analyses: [
        of(BO, { inputEditionIds: ["o-est", "o-red"] }, [
          ...each("recomendada", "recomendada"),
        ]),
      ],
      originEditions: [edition("est"), edition("red")],
      courseTitles: new Map([["so", "Sistemas Operativos"]]),
      planKnown: true,
      drafts: proposalOf(BO, ["est", "red"]),
      versions: SAVED_AFTER,
    });
    expect(headlineFor(h).kind).toBe("sin_guias");
    expect(facts(h)).toEqual([DONE, "2 de 3 asignaturas unidas", V1]);
    expect(stepText(h).title).not.toMatch(/al día/);
  });
});

it("B27 · without guides of the destination, what is saved is not whole", () => {
  const h = page({
    analyses: [of(BO, NO_GUIDES, [])],
    screening: screening("sin_guias"),
    drafts: proposalOf(BO, ["est"]),
    versions: SAVED_AFTER,
  });
  const { title, body } = stepText(h);
  expect(title).toBe("Tu propuesta para Bolonia está guardada");
  expect(body).toMatch(/Quedan fuera 2 asignaturas: faltan guías/);
});

describe("C. around it", () => {
  const visited = (since: string | null, over: Partial<HomeSources>) =>
    page({ ...over, lastVisitSince: since ? new Date(since) : null });
  const kinds = (h: StudentHome) =>
    sinceLastVisit(h)?.items.map((i) => i.kind) ?? null;

  it("C1 · nothing new", () => {
    expect(kinds(visited(null, { analyses: [of(BO)] }))).toBeNull();
    expect(
      kinds(visited("2026-12-03T10:00:00Z", { analyses: [of(BO)] })),
    ).toBeNull();
  });

  it("C2 · an analysis that ended since", () => {
    expect(
      kinds(visited("2026-12-01T10:00:00Z", { analyses: [of(BO)] })),
    ).toEqual(["analizado"]);
  });

  it("C3 · also of a destination neither saved nor in focus", () => {
    const h = visited("2026-12-02T12:00:00Z", {
      interests: saved(BO),
      analyses: [of(BO), of(BR, at("2026-12-03"))],
    });
    expect(h.focus.destinationId).toBe(BO);
    expect(sinceLastVisit(h)?.items).toEqual([
      {
        kind: "analizado",
        destinationId: BR,
        destination: "Brno",
        analysisId: "a-br",
      },
    ]);
  });

  it("C4 · the next step is not among what else is waiting", () => {
    const h = page({ analyses: evaluated("condicional") });
    expect(stepText(h).title).toBe("Resuelve Asignatura so en Bolonia");
    expect(todoItems(h)).toEqual([]);
  });

  it("C6 · no deadline is said to be there without a source", () => {
    expect(page({ analyses: [of(BO)] }).deadlines).toEqual([]);
    expect(messages.StudentHomeDeadlines.empty).toMatch(/No tenemos/);
  });
});
