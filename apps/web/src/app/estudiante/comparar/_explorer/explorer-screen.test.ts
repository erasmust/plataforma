import type { DestinationScreeningItem } from "@ea/engine";
import { createTranslator } from "next-intl";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server.edge";
import { describe, expect, it, vi } from "vitest";
import es from "../../../../../messages/es.json";
import {
  type ExplorerInput,
  explorerView,
  parseExplorerQuery,
} from "./explorer";
import { ExplorerComparison } from "./explorer-comparison";
import { Figure } from "./explorer-parts";
import { ExplorerViewSection } from "./explorer-view";
import { type CourseFit, type FitCell, unknownCell } from "./fit";

vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: keyof typeof es) =>
    createTranslator({ locale: "es", messages: es, namespace }),
}));
vi.mock("next-intl", async (original) => {
  const actual = await original<typeof import("next-intl")>();
  return {
    ...actual,
    useTranslations: (namespace: keyof typeof es) =>
      actual.createTranslator({ locale: "es", messages: es, namespace }),
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  usePathname: () => "/estudiante/comparar",
  useSearchParams: () => new URLSearchParams(),
}));

const deadline = (over: object = {}) => ({
  key: "k",
  label: "Aceptación",
  startsAt: null,
  endsAt: "2026-12-20",
  sourceUrl: "https://convocatoria.example/plazos",
  sourceQuote: "Hasta el 20 de diciembre.",
  ...over,
});

const item = (id: string, name: string, callDeadlines = [deadline()]) =>
  ({
    destinationInstitutionId: id,
    destinationInstitutionCode: id,
    destinationInstitutionName: name,
    destinationInstitutionCountry: "Italia",
    screeningStatus: "disponible",
    notice: "",
    coverage: {
      status: "disponible",
      totalCurrentEditions: 1,
      editionsWithContents: 1,
    },
    period: { status: "compatible", citations: [] },
    language: { status: "compatible", citations: [] },
    candidateCount: 1,
    confirmedCandidateCount: 1,
    unconfirmedCount: 0,
    excludedByRuleCount: 0,
    totalPlaces: 2,
    offers: [
      {
        offerId: `of-${id}`,
        programmeName: "Erasmus+",
        callId: "call",
        callTitle: "Convocatoria",
        academicYear: "2026-27",
        places: 2,
        months: "5",
        languages: ["Inglés"],
        languageRequirement: null,
        applicationOpensAt: null,
        applicationClosesAt: null,
        callDeadlines,
      },
    ],
    courses: [],
  }) as unknown as DestinationScreeningItem;

async function render(
  params: Parameters<typeof parseExplorerQuery>[0],
  {
    unread = {},
    outdated = {},
    cells = {},
    ...over
  }: Partial<ExplorerInput> & {
    unread?: { offer?: boolean; own?: boolean };
    outdated?: Record<string, string>;
    cells?: Record<string, FitCell>;
  } = {},
) {
  const path = "/estudiante/comparar";
  const view = explorerView({
    screening: [item("bo", "Bolonia"), item("br", "Brno")],
    interests: [],
    extraInstitutions: [],
    analyses: [],
    totals: new Map(),
    query: parseExplorerQuery(params),
    path,
    ...over,
  });
  const fit: CourseFit = {
    courses: [{ courseId: "net", title: "Redes I", code: "N1", credits: "6" }],
    byDestination: new Map(
      Object.entries(cells).map(([id, cell]) => [id, [cell]]),
    ),
    outdated: new Map(Object.entries(outdated)),
  };
  const stream = await renderToReadableStream(
    createElement(
      (view.query.faceToFace
        ? ExplorerComparison
        : ExplorerViewSection) as never,
      {
        view,
        path,
        fit,
        summary: {
          degree: "Informática",
          period: "S2",
          languages: [],
          courseCount: 1,
          credits: null,
          system: null,
          withoutGuide: 0,
          outsidePlan: 0,
          planUnknown: 0,
          withoutCredits: 0,
        },
        unread: { offer: false, own: false, ...unread },
      },
    ),
  );
  await stream.allReady;
  return new Response(stream).text();
}

const OFFER = es.StudentExplorer.unreadOffer;
const OWN = es.StudentExplorer.unreadOwn;
const both = { elegidos: "bo,br", vista: "comparar" };

describe("what could not be read (M6-20)", () => {
  it("is said face to face, where a course would just look unanalysed", async () => {
    const html = await render(both, { unread: { own: true, offer: true } });
    expect(html).toContain("Frente a frente");
    expect(html).toContain("Sin analizar");
    expect(html).toContain(OWN);
    expect(html).toContain(OFFER);
    const fine = await render(both);
    expect(fine).not.toContain(OWN);
    expect(fine).not.toContain(OFFER);
  });

  it("is said above the saved destinations when the offer fails", async () => {
    const saved = {
      screening: [],
      interests: [
        {
          id: "i",
          destinationInstitutionId: "bo",
          offerId: null,
          priority: null,
          notes: null,
        },
      ],
      extraInstitutions: [
        { id: "bo", code: "BO", name: "Bolonia", country: "Italia" },
      ],
    };
    const html = await render({}, { ...saved, unread: { offer: true } });
    expect(html).toContain("Bolonia");
    expect(html).toContain(OFFER);
    // With nothing to show, the empty state says it once.
    const empty = await render({}, { screening: [], unread: { offer: true } });
    expect(empty).toContain(es.StudentExplorer.unreadOfferTitle);
    expect(empty).not.toContain(OFFER);
  });
});

describe("destinations chosen to compare (M6-20)", () => {
  it("can still be compared or cleared when the search finds nothing", async () => {
    const html = await render({ q: "zzz", elegidos: "bo,br" });
    expect(html).toContain("Ningún destino cumple todos los filtros.");
    expect(html).toContain("Comparar Bolonia y Brno");
    expect(html).toContain("Quitar selección");
    expect(await render({ q: "zzz" })).not.toContain("Marca dos o tres");
  });

  it("keeps all three destinations in the scrollable comparison", async () => {
    const html = await render(
      { ...both, elegidos: "bo,br,dr" },
      {
        screening: [
          item("bo", "Bolonia"),
          item("br", "Brno"),
          item("dr", "Dresde"),
        ],
      },
    );
    expect(html).toContain(es.StudentExplorer.swipe);
    expect(html).toContain(
      "relative min-w-0 snap-x snap-proximity scroll-px-1 overflow-x-auto",
    );
    expect(html.match(/scope="col"/g)).toHaveLength(3);
    expect(html.match(/Hasta el 20 de diciembre/g)).toHaveLength(1);
    expect(await render(both)).not.toContain(es.StudentExplorer.swipe);
  });

  it("shares only fully matching sourced dates from the same call", async () => {
    const shared = await render(both);
    expect(shared).toContain("Plazos comunes a los 2 destinos");
    expect(shared.match(/Hasta el 20 de diciembre/g)).toHaveLength(1);
    for (const override of [
      { callId: "different" },
      { callTitle: "Otra" },
      ...[
        { endsAt: "2026-12-21" },
        { sourceQuote: "Otra cita" },
        { sourceUrl: "https://other.example" },
      ].map((change) => ({ callDeadlines: [deadline(change)] })),
    ]) {
      const other = item("br", "Brno");
      const html = await render(both, {
        screening: [
          item("bo", "Bolonia"),
          {
            ...other,
            offers: other.offers.map((o) => ({ ...o, ...override })),
          },
        ],
      });
      expect(html).not.toContain("Plazos comunes");
      expect(html.match(/<q /g)).toHaveLength(2);
    }
  });

  it("compares the reasons for missing analyses in «Solo lo que cambia»", async () => {
    const changes = (reason: "sin_guias" | "sin_candidatas_por_norma") =>
      render(
        { ...both, cambios: "1" },
        {
          screening: [
            { ...item("bo", "Bolonia"), screeningStatus: "sin_guias" },
            { ...item("br", "Brno"), screeningStatus: reason },
          ],
        },
      );
    const different = await changes("sin_candidatas_por_norma");
    expect(different).toContain("Faltan sus guías docentes.");
    expect(different).toContain(
      "Una primera comprobación con las normas citadas no deja ninguna asignatura candidata.",
    );
    expect(await changes("sin_guias")).not.toContain(
      "Faltan sus guías docentes.",
    );
  });

  it("hides equal deadlines in «Solo lo que cambia», whatever their key", async () => {
    const changes = (over: object) =>
      render(
        { ...both, cambios: "1" },
        {
          screening: [
            item("bo", "Bolonia"),
            item("br", "Brno", [deadline(over)]),
          ],
        },
      );
    expect(await changes({ key: "other" })).not.toContain("Plazos con fuente");
    for (const over of [
      { endsAt: "2026-12-21" },
      { sourceQuote: "Otra cita." },
      { label: "Renuncia" },
    ])
      expect(await changes(over)).toContain("Plazos con fuente");
  });
});

describe("the title of the comparison (M6-25)", () => {
  const analysed = (id: string, credits: [string, string][]) => ({
    id: `a-${id}`,
    destinationInstitutionId: id,
    status: "completed" as const,
    isPartial: false,
    createdAt: new Date("2026-12-01T10:00:00Z"),
    blocks: credits.map(([status, originCreditsTotal]) => ({
      status,
      originCreditsTotal,
    })),
  });
  const results = {
    analyses: [
      analysed("bo", [
        ["recomendada", "12"],
        ["condicional", "6"],
      ]),
      analysed("br", [["recomendada", "6"]]),
    ],
    totals: new Map(
      ["a-bo", "a-br"].map((id) => [id, { credits: "30", system: "ECTS" }]),
    ),
  };

  it("counts estimated credits and never calls a destination better", async () => {
    const html = await render(both, results);
    expect(html).toContain(
      "Con lo analizado, Bolonia suma 6 ECTS más con recomendación estimada que Brno.",
    );
    expect(html).toContain("de 30 ECTS, y 6 más con algo por aclarar");
    expect(html).not.toMatch(/mejor|gana|aprobad|reconocid/i);
  });

  it("does not subtract a result asked for another selection", async () => {
    const html = await render(both, {
      ...results,
      outdated: { br: "/estudiante/analisis/a-br" },
    });
    expect(html).toContain("Falta un análisis completo y al día de Brno.");
    expect(html).toContain("Es anterior a tu selección actual");
    expect(html).not.toContain("El encaje aparecerá aquí");
  });

  it("says what is left to check, and that it does not know without a result", async () => {
    const html = await render(both, {
      cells: {
        bo: {
          ...unknownCell("net"),
          status: "condicional",
          href: "/estudiante/analisis/a?bloque=b",
          titles: ["Reti"],
          doubts: 1,
          questions: ["¿Hay prácticas?"],
        },
      },
    });
    expect(html).toContain("¿Hay prácticas?");
    expect(html).toContain("Hace falta un análisis completo para saberlo.");
    expect(html).toContain("/estudiante/analisis/a?bloque=b");
  });

  it("says that two courses share one equivalence", async () => {
    const html = await render(both, {
      cells: {
        bo: {
          ...unknownCell("net"),
          status: "recomendada",
          href: "/estudiante/analisis/a?bloque=b",
          titles: ["Statistical Learning"],
          sharedWith: ["Inteligencia Artificial"],
        },
      },
    });
    expect(html).toContain("Una sola equivalencia con Inteligencia Artificial");
  });

  it("asks for the other destination instead of an empty table", async () => {
    const view = explorerView({
      screening: [item("bo", "Bolonia"), item("br", "Brno")],
      interests: [],
      extraInstitutions: [],
      analyses: [],
      totals: new Map(),
      query: parseExplorerQuery({ elegidos: "bo" }),
      path: "/estudiante/comparar",
    });
    const stream = await renderToReadableStream(
      createElement(ExplorerComparison as never, {
        view,
        path: "/estudiante/comparar",
        fit: { courses: [], byDestination: new Map(), outdated: new Map() },
        unread: { offer: false, own: false },
        candidates: view.rows.filter((r) => r.id !== "bo"),
      }),
    );
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain("Falta otro destino frente a Bolonia");
    expect(html).toContain(
      "/estudiante/comparar/frente-a-frente?elegidos=bo%2Cbr",
    );
    expect(html).not.toContain("<table");
  });
});

describe("the visible answer and the history of offered destinations (M7-01)", () => {
  const analysis = {
    id: "a-bo",
    destinationInstitutionId: "bo",
    status: "completed" as const,
    isPartial: false,
    createdAt: new Date("2026-12-01T10:00:00Z"),
    blocks: [{ status: "recomendada", originCreditsTotal: "6" }],
  };

  it.each([true, false])(
    "keeps a completed analysis without a proven total in history (previous selection: %s)",
    async (previous) => {
      const html = await render(
        {},
        {
          analyses: [analysis],
          outdated: previous ? { bo: "/estudiante/analisis/a-bo" } : {},
        },
      );
      expect(html).toContain("2 destinos ofertados · 1 con análisis completo");
      if (previous) expect(html).toContain("anterior a tu selección actual");
      const header = html.match(/<header\b[^>]*>(.*?)<\/header>/s)?.[1];
      expect(header).toContain(
        "Con los créditos que constan no se puede dar una cifra.",
      );
      expect(header).not.toContain(es.StudentExplorer.answerNoneHere);
      expect(header).not.toContain(es.StudentExplorer.answerNone);
    },
  );

  it("still distinguishes a completed analysis hidden by the search", async () => {
    const html = await render(
      { q: "Brno" },
      {
        analyses: [analysis],
        totals: new Map([["a-bo", { credits: "6", system: "ECTS" }]]),
      },
    );
    expect(html).toContain(es.StudentExplorer.answerNoneHere);
    expect(html).toContain("2 destinos ofertados · 1 con análisis completo");
  });
});

describe("an attempt older than the selection (M6-20)", () => {
  it("does not promise the fit when it ends, nor offers it as today's", async () => {
    const attempt = (status: "running" | "failed") => ({
      analyses: [
        {
          id: "a1",
          destinationInstitutionId: "bo",
          status,
          isPartial: false,
          createdAt: new Date("2026-12-01T10:00:00Z"),
          blocks: [],
        },
      ],
    });
    const outdated = { bo: "/estudiante/analisis/a1" };
    const promise = "El encaje aparecerá aquí al terminar";
    expect(await render({}, attempt("running"))).toContain(promise);
    const running = await render({}, { ...attempt("running"), outdated });
    expect(running).not.toContain(promise);
    expect(running).toContain("se pidió antes de tu selección actual");
    expect(await render({}, { ...attempt("failed"), outdated })).toContain(
      "no se pudo completar y es anterior a tu selección actual",
    );
  });
});

it("keeps fractional proportions in the credit bar even below one credit", async () => {
  const figure = await Figure({
    row: {
      analysis: {
        kind: "resultado",
        recommended: "0.125",
        open: "0",
        total: "0.8",
        system: "ECTS",
        href: "/",
      },
    },
    size: "large",
  });
  const html = await new Response(await renderToReadableStream(figure)).text();
  expect(html).toContain("width:15.625%");
});
