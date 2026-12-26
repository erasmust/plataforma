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
import { Figure } from "./explorer-parts";
import { ExplorerViewSection } from "./explorer-view";
import type { CourseFit } from "./fit";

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
    ...over
  }: Partial<ExplorerInput> & {
    unread?: { offer?: boolean; own?: boolean };
    outdated?: Record<string, string>;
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
    byDestination: new Map(),
    outdated: new Map(Object.entries(outdated)),
  };
  const stream = await renderToReadableStream(
    createElement(ExplorerViewSection as never, {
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
        withoutCredits: 0,
      },
      unread: { offer: false, own: false, ...unread },
    }),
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
