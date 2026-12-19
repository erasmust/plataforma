import type { DestinationScreeningItem } from "@ea/engine";
import { describe, expect, it } from "vitest";
import {
  buildStudentHome,
  type HomeSources,
  upcomingDeadlines,
} from "./_home/build-home";
import {
  explorerView,
  parseExplorerQuery,
} from "./comparar/_explorer/explorer";
import { callSteps, type OfferCall, offerDeadlines } from "./offer-deadlines";
import { type AgendaDestination, buildAgenda } from "./plazos/agenda";

type Offer = AgendaDestination["offers"][number];

const CALL_URL = "https://example.test/convocatoria";
const CALL_QUOTE =
  "Convocatoria oficial: solicitud del 1 al 20 de diciembre de 2026.";

function makeOffer(over: Partial<Offer> = {}): Offer {
  return {
    offerId: "of-1",
    callId: "call-1",
    callTitle: "Convocatoria Erasmus+ 2026/27",
    academicYear: "2026-27",
    programmeName: "Erasmus+ Estudios",
    agreementCode: null,
    destinationCentreName: null,
    sourceUrl: "https://example.test/oferta",
    sourceQuote: "Oferta ficticia de prueba.",
    applicationOpensAt: "2026-12-01",
    applicationClosesAt: "2026-12-20",
    callSourceUrl: CALL_URL,
    callSourceQuote: CALL_QUOTE,
    callDeadlines: [],
    ...over,
  };
}

function makeScreeningItem(offer: Offer): DestinationScreeningItem {
  return {
    destinationInstitutionId: "dest-1",
    destinationInstitutionCode: "DEST",
    destinationInstitutionName: "Universidad Ficticia",
    destinationInstitutionCountry: "DE",
    screeningStatus: "disponible",
    notice: "",
    coverage: {
      status: "disponible",
      totalCurrentEditions: 2,
      editionsWithContents: 2,
      editionsWithLearningOutcomes: 2,
      editionsWithAcademicDetails: 2,
    },
    period: { status: "compatible", citations: [] },
    language: { status: "compatible", citations: [] },
    candidateCount: 2,
    confirmedCandidateCount: 2,
    unconfirmedCount: 0,
    excludedByRuleCount: 0,
    totalPlaces: 2,
    offers: [
      {
        ...offer,
        places: 2,
        months: "5",
        languages: ["Inglés"],
        languageRequirement: "B2",
      } as DestinationScreeningItem["offers"][number],
    ],
    courses: [],
  } as DestinationScreeningItem;
}

describe("offer-deadlines (#362, M6-14)", () => {
  it.each(["solicitud", "application"] as const)(
    "keeps call, matching and conflicting %s citations in Plazos and Explorer while keeping Home free of disputed closures",
    (key) => {
      const matching = {
        key,
        label: "Solicitud",
        startsAt: "2026-12-01",
        endsAt: "2026-12-20",
        sourceUrl: "https://example.test/portal-solicitud",
        sourceQuote:
          "Portal de movilidad: solicitud del 1 al 20 de diciembre de 2026.",
      };
      const conflicting = {
        key,
        label: "Solicitud",
        startsAt: null,
        endsAt: "2026-12-22",
        sourceUrl: "https://example.test/aviso-ampliacion",
        sourceQuote:
          "Aviso de ampliación: cierre de solicitud el 22 de diciembre de 2026.",
      };
      const correction = {
        key: "subsanacion",
        label: "Subsanación",
        startsAt: "2026-12-01",
        endsAt: "2026-12-20",
        sourceUrl: "https://example.test/subsanacion",
        sourceQuote: "Subsanación del 1 al 20 de diciembre de 2026.",
      };
      const offer = makeOffer({
        callDeadlines: [matching, matching, conflicting, correction],
      });

      // Plazos: disputed application stays pending with all 3 distinct evidences;
      // unrelated subsanación stays upcoming without being merged or tainted.
      const agenda = buildAgenda(
        [
          {
            id: "dest-1",
            name: "Destino",
            savedId: offer.offerId,
            offers: [offer],
          },
        ],
        "2026-12-10",
      );
      expect(agenda.pending).toMatchObject([
        {
          conflict: true,
          application: true,
          date: null,
          start: null,
          end: null,
        },
      ]);
      expect(
        agenda.pending[0]?.evidence.map((e) => [
          e.sourceUrl,
          e.sourceQuote,
          e.startsAt,
          e.endsAt,
        ]),
      ).toEqual([
        [CALL_URL, CALL_QUOTE, "2026-12-01", "2026-12-20"],
        [matching.sourceUrl, matching.sourceQuote, "2026-12-01", "2026-12-20"],
        [conflicting.sourceUrl, conflicting.sourceQuote, null, "2026-12-22"],
      ]);
      expect(agenda.upcoming).toMatchObject([
        {
          conflict: false,
          label: "Subsanación",
          start: "2026-12-01",
          end: "2026-12-20",
          date: "2026-12-20",
        },
      ]);

      // Explorer: surfaces all 3 conflicting application evidences plus subsanación, with unique keys.
      const explorer = explorerView({
        screening: [makeScreeningItem(offer)],
        interests: [
          {
            id: "int-1",
            destinationInstitutionId: "dest-1",
            offerId: offer.offerId,
            priority: 1,
            notes: null,
          },
        ],
        extraInstitutions: [],
        analyses: [],
        totals: new Map(),
        query: parseExplorerQuery({ destino: "dest-1" }),
        path: "/estudiante/comparar",
      });
      const explorerDeadlines = explorer.detail?.deadlines ?? [];
      expect(new Set(explorerDeadlines.map((d) => d.key)).size).toBe(
        explorerDeadlines.length,
      );
      expect(
        explorerDeadlines.map((d) => ({
          sourceUrl: d.sourceUrl,
          sourceQuote: d.sourceQuote,
          conflict: d.conflict,
          endsAt: d.endsAt,
        })),
      ).toEqual([
        {
          sourceUrl: CALL_URL,
          sourceQuote: CALL_QUOTE,
          conflict: true,
          endsAt: "2026-12-20",
        },
        {
          sourceUrl: matching.sourceUrl,
          sourceQuote: matching.sourceQuote,
          conflict: true,
          endsAt: "2026-12-20",
        },
        {
          sourceUrl: conflicting.sourceUrl,
          sourceQuote: conflicting.sourceQuote,
          conflict: true,
          endsAt: "2026-12-22",
        },
        {
          sourceUrl: correction.sourceUrl,
          sourceQuote: correction.sourceQuote,
          conflict: false,
          endsAt: "2026-12-20",
        },
      ]);

      // Home: never turns the disputed application into a deadline or alert,
      // while still reporting the non-disputed subsanación.
      const homeSources: HomeSources = {
        now: new Date("2026-12-10T10:00:00Z"),
        query: {},
        context: {
          academicYear: "2026-27",
          period: "S1",
          languages: ["Inglés B2"],
          originCourseIds: ["c-1"],
        },
        originEditions: [
          {
            editionId: "ed-1",
            courseId: "c-1",
            code: "101",
            title: "Algoritmos",
            creditsValue: "6",
            creditsSystem: "ECTS",
            extractionId: "ex-1",
          },
        ],
        interests: [
          {
            destinationInstitutionId: "dest-1",
            offerId: offer.offerId,
            priority: 1,
            createdAt: new Date("2026-11-01T10:00:00Z"),
          },
        ],
        institutions: [
          {
            id: "dest-1",
            code: "DEST",
            name: "Universidad Ficticia",
            country: "DE",
          },
        ],
        screening: [
          {
            destinationInstitutionId: "dest-1",
            coverage: { status: "disponible" },
            offers: [offer],
          },
        ],
        analyses: [],
        editions: [],
        fragments: [],
        drafts: [],
        versions: [],
      };
      const home = buildStudentHome(homeSources);
      expect(home.deadlines.map((d) => d.label)).toEqual(["Subsanación"]);
      expect(home.alerts).toMatchObject([
        { kind: "plazo", deadline: { label: "Subsanación", daysLeft: 10 } },
      ]);
      expect(home.nextStep).toMatchObject({
        rule: "plazo_cercano",
        deadline: { label: "Subsanación" },
      });
    },
  );

  it.each(["solicitud", "application"] as const)(
    "keeps both corroborating %s citations in Plazos while preferring the explicit milestone in Explorer without duplicating the window",
    (key) => {
      const explicit = {
        key,
        label: "Solicitud",
        startsAt: "2026-12-01",
        endsAt: "2026-12-20",
        sourceUrl: "https://example.test/portal-solicitud",
        sourceQuote:
          "Portal de movilidad: solicitud del 1 al 20 de diciembre de 2026.",
      };
      const offer = makeOffer({ callDeadlines: [explicit] });

      const agenda = buildAgenda(
        [
          {
            id: "dest-1",
            name: "Destino",
            savedId: offer.offerId,
            offers: [offer],
          },
        ],
        "2026-12-10",
      );
      expect(agenda.pending).toEqual([]);
      expect(agenda.upcoming).toHaveLength(1);
      expect(agenda.upcoming[0]?.evidence.map((e) => e.sourceUrl)).toEqual([
        CALL_URL,
        explicit.sourceUrl,
      ]);

      expect(
        offerDeadlines([offer], "evidence").map((d) => d.sourceUrl),
      ).toEqual([explicit.sourceUrl]);
      expect(
        offerDeadlines([offer], "summary").map((d) => d.sourceUrl),
      ).toEqual([explicit.sourceUrl]);
    },
  );

  it("deduplicates only identical entries across step, URL, quote, start and end", () => {
    const base = {
      key: "solicitud",
      label: "Solicitud",
      startsAt: "2026-12-01",
      endsAt: "2026-12-20",
      sourceUrl: CALL_URL,
      sourceQuote: CALL_QUOTE,
    };
    const offer: OfferCall = makeOffer({
      callDeadlines: [
        // Exact duplicate of the call window (same step, URL, quote, start, end)
        base,
        // Exact duplicate via alias key "application"
        { ...base, key: "application" },
        // Distinct URL only
        { ...base, sourceUrl: "https://example.test/otra-url" },
        // Distinct quote only
        { ...base, sourceQuote: "Otra cita literal con la misma fecha." },
        // Same URL, quote and dates, but different step (subsanación)
        { ...base, key: "subsanacion", label: "Subsanación" },
      ],
    });

    const steps = callSteps(offer);
    expect(steps.map((s) => s.step)).toEqual(["application", "subsanacion"]);
    expect(steps[0]?.conflict).toBe(false);
    expect(
      steps[0]?.evidence.map((e) => [
        e.sourceUrl,
        e.sourceQuote,
        e.startsAt,
        e.endsAt,
      ]),
    ).toEqual([
      [CALL_URL, CALL_QUOTE, "2026-12-01", "2026-12-20"],
      ["https://example.test/otra-url", CALL_QUOTE, "2026-12-01", "2026-12-20"],
      [
        CALL_URL,
        "Otra cita literal con la misma fecha.",
        "2026-12-01",
        "2026-12-20",
      ],
    ]);
    expect(steps[1]?.evidence).toHaveLength(1);
    expect(steps[1]?.conflict).toBe(false);
  });

  it("flags a conflict when only startsAt differs and keeps Home capped at three deadlines", () => {
    const offer = makeOffer({
      callDeadlines: [
        {
          key: "solicitud",
          label: "Solicitud",
          startsAt: "2026-12-03",
          endsAt: "2026-12-20",
          sourceUrl: "https://example.test/inicio-distinto",
          sourceQuote: "Apertura el 3 de diciembre y cierre el 20.",
        },
        ...(["m1", "m2", "m3", "m4"] as const).map((key, index) => ({
          key,
          label: `Hito ${index + 1}`,
          startsAt: null,
          endsAt: `2026-12-${String(12 + index).padStart(2, "0")}`,
          sourceUrl: `https://example.test/${key}`,
          sourceQuote: `Cierre del hito ${index + 1}.`,
        })),
      ],
    });

    const steps = callSteps(offer);
    expect(steps[0]).toMatchObject({ step: "application", conflict: true });
    expect(steps[0]?.evidence).toHaveLength(2);

    const homeDeadlines = upcomingDeadlines(
      [
        {
          destinationInstitutionId: "dest-1",
          coverage: { status: "disponible" },
          offers: [offer],
        },
      ],
      [
        {
          destinationInstitutionId: "dest-1",
          offerId: offer.offerId,
          priority: 1,
          createdAt: new Date("2026-11-01T10:00:00Z"),
        },
      ],
      "2026-12-10",
    );
    expect(homeDeadlines.map((d) => [d.label, d.endsAt])).toEqual([
      ["Hito 1", "2026-12-12"],
      ["Hito 2", "2026-12-13"],
      ["Hito 3", "2026-12-14"],
    ]);
  });
});
