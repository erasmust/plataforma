import {
  containsForbiddenAcademicTerm,
  type DestinationScreeningItem,
} from "@ea/engine";
import { createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import es from "../../../../../messages/es.json";
import {
  type ExplorerOffer,
  explorerView,
  parseExplorerQuery,
} from "./explorer";
import { DetailScopeNotes, OffersSection } from "./explorer-view";

vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: keyof typeof es) =>
    createTranslator({ locale: "es", messages: es, namespace }),
}));

const MISSING_CENTRE_TEXT =
  "No consta el centro de destino en los datos disponibles.";

type RawOffer = DestinationScreeningItem["offers"][number];

function rawOffer(tag: string, over: Partial<RawOffer> = {}): RawOffer {
  return {
    offerId: `offer-internal-${tag}`,
    callId: `call-internal-${tag}`,
    callTitle: `Convocatoria ${tag} 2026/27`,
    academicYear: "2026-27",
    programmeId: `prog-internal-${tag}`,
    programmeCode: "ERASMUS",
    programmeName: "Erasmus+ Estudios",
    agreementId: `agr-internal-${tag}`,
    agreementCode: null,
    agreementValidFrom: "2026-09-01",
    agreementValidUntil: null,
    iscedCode: null,
    destinationCentreId: `centre-internal-${tag}`,
    destinationCentreName: `Centro ${tag}`,
    places: 2,
    months: "5",
    level: "Grado",
    languages: ["Inglés"],
    languageRequirement: "B2",
    notes: null,
    applicationOpensAt: null,
    applicationClosesAt: null,
    callDeadlines: [],
    sourceUrl: `https://origen.example.test/ofertas/${tag}`,
    sourceQuote: `Oferta ${tag}: plazas publicadas.`,
    callSourceUrl: `https://origen.example.test/convocatorias/${tag}`,
    callSourceQuote: `Convocatoria ${tag} abierta para 2026/27.`,
    agreementSourceUrl: `https://origen.example.test/convenios/${tag}`,
    agreementSourceQuote: `Convenio ${tag} con Centro ${tag}.`,
    ...over,
  };
}

function explorerOffersFrom(
  offers: RawOffer[],
  savedOfferId: string | null = null,
) {
  const detail = explorerView({
    screening: [
      {
        destinationInstitutionId: "dest-internal-uni",
        destinationInstitutionCode: "UNIFIC",
        destinationInstitutionName: "Universidad Ficticia Dual",
        destinationInstitutionCountry: "DE",
        screeningStatus: "disponible",
        notice: "",
        coverage: {
          status: "disponible",
          totalCurrentEditions: 4,
          editionsWithContents: 4,
          editionsWithLearningOutcomes: 4,
          editionsWithAcademicDetails: 4,
        },
        period: { status: "compatible", citations: [] },
        language: { status: "compatible", citations: [] },
        candidateCount: 2,
        confirmedCandidateCount: 2,
        unconfirmedCount: 0,
        excludedByRuleCount: 0,
        totalPlaces: offers.reduce((acc, o) => acc + o.places, 0),
        offers,
        courses: [],
      },
    ],
    interests:
      savedOfferId !== null
        ? [
            {
              id: "interest-internal-1",
              destinationInstitutionId: "dest-internal-uni",
              offerId: savedOfferId,
              priority: 1,
              notes: null,
            },
          ]
        : [],
    extraInstitutions: [],
    analyses: [],
    totals: new Map(),
    query: parseExplorerQuery({ destino: "dest-internal-uni" }),
    path: "/estudiante/comparar",
  }).detail;
  if (!detail) throw new Error("Expected destination detail");
  return detail;
}

async function renderOffers(
  offers: ExplorerOffer[],
  showOfferConditions = true,
) {
  return renderToStaticMarkup(
    await OffersSection({ offers, showOfferConditions }),
  );
}

describe("Explorer offers presentation (M7-01, #415)", () => {
  const offerA = rawOffer("ciencias", {
    destinationCentreName: "Facultad de Ciencias Ficticia",
    agreementSourceQuote:
      "Convenio A describe la Facultad de Ciencias Ficticia.",
    sourceQuote: "Plaza de Ciencias: 2 plazas de 5 meses.",
  });
  const offerB = rawOffer("ingenieria", {
    destinationCentreName: "Escuela de Ingeniería Ficticia",
    places: 3,
    months: "10",
    languages: ["Alemán"],
    languageRequirement: "B1",
    agreementSourceQuote:
      "Convenio B describe la Escuela de Ingeniería Ficticia.",
    sourceQuote: "Plaza de Ingeniería: 3 plazas de 10 meses.",
  });

  it("renders two offers of the same university with distinct centres and strictly isolated offer, agreement, and call sources", async () => {
    const detail = explorerOffersFrom([offerA, offerB]);
    const html = await renderOffers(detail.offers, !detail.offerId);
    const items = html.split("</li>").slice(0, -1);
    expect(items).toHaveLength(2);

    const pairs = [
      {
        fragment: items[0] ?? "",
        own: offerA,
        other: offerB,
        conditions: "5 meses · Inglés · B2",
      },
      {
        fragment: items[1] ?? "",
        own: offerB,
        other: offerA,
        conditions: "10 meses · Alemán · B1",
      },
    ];

    for (const { fragment, own, other, conditions } of pairs) {
      expect(fragment).toContain(
        `Centro de destino según el convenio: ${own.destinationCentreName}`,
      );
      expect(fragment).toContain("Fuente de la oferta");
      expect(fragment).toContain("Fuente del convenio");
      expect(fragment).toContain("Fuente de la convocatoria");
      expect(fragment).toContain(`>${own.sourceQuote}</q>`);
      expect(fragment).toContain(`>${own.agreementSourceQuote}</q>`);
      expect(fragment).toContain(`>${own.callSourceQuote}</q>`);
      expect(fragment).toContain(`href="${own.sourceUrl}"`);
      expect(fragment).toContain(`href="${own.agreementSourceUrl}"`);
      expect(fragment).toContain(`href="${own.callSourceUrl}"`);
      expect(fragment).toContain("Ver fuente de la oferta");
      expect(fragment).toContain("Ver fuente del convenio");
      expect(fragment).toContain("Ver fuente de la convocatoria");
      expect(fragment).toContain(conditions);

      expect(fragment).not.toContain(other.destinationCentreName ?? "");
      expect(fragment).not.toContain(other.sourceQuote);
      expect(fragment).not.toContain(other.agreementSourceQuote);
      expect(fragment).not.toContain(other.callSourceQuote);
      expect(fragment).not.toContain(other.sourceUrl);
      expect(fragment).not.toContain(other.agreementSourceUrl);
      expect(fragment).not.toContain(other.callSourceUrl);
    }

    // Safe link attributes and screen-reader context distinguish both offers.
    const links = Array.from(html.matchAll(/<a [^>]+>.*?<\/a>/g), (m) => m[0]);
    expect(links).toHaveLength(6);
    for (const tag of links) {
      expect(tag).toContain('target="_blank"');
      expect(tag).toContain('rel="noopener noreferrer"');
    }
    for (const tag of links.slice(0, 3)) {
      expect(tag).toContain(offerA.destinationCentreName ?? "");
      expect(tag).not.toContain(offerB.destinationCentreName ?? "");
    }
    for (const tag of links.slice(3, 6)) {
      expect(tag).toContain(offerB.destinationCentreName ?? "");
      expect(tag).not.toContain(offerA.destinationCentreName ?? "");
    }

    // Internal identifiers never leak to the student UI.
    for (const raw of [offerA, offerB]) {
      for (const internalId of [
        raw.offerId,
        raw.callId,
        raw.agreementId,
        raw.programmeId,
        raw.destinationCentreId ?? "",
      ]) {
        expect(html).not.toContain(internalId);
      }
    }

    expect(html.toLowerCase()).not.toContain("campus");
    expect(html.toLowerCase()).not.toContain("recomendada");
    expect(html.toLowerCase()).not.toContain("acredit");
    expect(containsForbiddenAcademicTerm(html)).toBe(false);
  });

  it("identifies the university scope even with a single named centre", async () => {
    const row = explorerOffersFrom([offerA]);
    const html = renderToStaticMarkup(await DetailScopeNotes({ row }));
    expect(html).toContain("universidad de destino");
    expect(html).not.toContain("Cada oferta");
  });

  it("distinguishes source links even for offers with identical display labels", async () => {
    const row = explorerOffersFrom([
      offerA,
      { ...offerA, offerId: "another-offer" },
    ]);
    const html = await renderOffers(row.offers);
    const links = Array.from(
      html.matchAll(/<a [^>]+>(.*?)<\/a>/g),
      (match) => match[1],
    );
    expect(links).toHaveLength(6);
    expect(new Set(links).size).toBe(6);
  });

  it("scopes the rendered offers strictly to the saved offer without leaking the sibling offer", async () => {
    const detail = explorerOffersFrom([offerA, offerB], offerB.offerId);
    const html = await renderOffers(detail.offers, !detail.offerId);
    expect(html.split("</li>").slice(0, -1)).toHaveLength(1);
    expect(html).toContain(
      `Centro de destino según el convenio: ${offerB.destinationCentreName}`,
    );
    expect(html).toContain(`>${offerB.sourceQuote}</q>`);
    expect(html).toContain(`>${offerB.agreementSourceQuote}</q>`);
    expect(html).toContain(`>${offerB.callSourceQuote}</q>`);
    // Saved-offer conditions are already in the detail dl, not duplicated in the offer item.
    expect(html).not.toContain("10 meses · Alemán · B1");
    expect(html).not.toContain(offerA.destinationCentreName ?? "");
    expect(html).not.toContain(offerA.sourceQuote);
    expect(html).not.toContain(offerA.agreementSourceQuote);
    expect(html).not.toContain(offerA.callSourceQuote);
  });

  it.each(["", "   "])(
    "omits a present destination centre everywhere (including screen-reader link text) when the agreement quote is empty or blank (%j)",
    async (agreementSourceQuote) => {
      const hiddenCentre = "Facultad Sin Evidencia";
      // End-to-end through explorerView -> OffersSection.
      const fromModel = explorerOffersFrom([
        rawOffer("sin-cita", {
          destinationCentreName: hiddenCentre,
          agreementSourceQuote,
        }),
      ]);
      // Direct OffersSection call verifying the view guard independently of explorerView.
      const [firstOffer] = fromModel.offers;
      if (!firstOffer) throw new Error("Expected mapped offer");
      const directOffer: ExplorerOffer = {
        ...firstOffer,
        destinationCentreName: hiddenCentre,
        agreementSourceQuote,
      };

      for (const offers of [fromModel.offers, [directOffer]]) {
        const html = await renderOffers(offers);
        expect(html).toContain(MISSING_CENTRE_TEXT);
        expect(html).not.toContain(hiddenCentre);
        expect(html).toContain("Sin cita literal registrada.");
        // Public links remain rendered with sr-only context, still free of the unsourced centre name.
        const links = Array.from(
          html.matchAll(/<a [^>]+>.*?<\/a>/g),
          (m) => m[0],
        );
        expect(links).toHaveLength(3);
        for (const link of links) {
          expect(link).not.toContain(hiddenCentre);
        }
      }
    },
  );

  it("states when the destination centre or source evidence is missing without inferring campus or empty quotes", async () => {
    const withAgreement = explorerOffersFrom([
      rawOffer("marco", {
        destinationCentreName: null,
        agreementSourceQuote: "Convenio marco institucional vigente.",
      }),
    ]);
    const htmlWithAgreement = await renderOffers(withAgreement.offers);
    expect(htmlWithAgreement).toContain(MISSING_CENTRE_TEXT);
    expect(htmlWithAgreement).toContain(
      ">Convenio marco institucional vigente.</q>",
    );
    expect(htmlWithAgreement).toContain(
      'href="https://origen.example.test/convenios/marco"',
    );
    expect(htmlWithAgreement.toLowerCase()).not.toContain("campus");

    const allMissing = explorerOffersFrom([
      rawOffer("vacia", {
        destinationCentreName: null,
        sourceUrl: "",
        sourceQuote: "",
        agreementSourceUrl: "",
        agreementSourceQuote: "",
        callSourceUrl: "",
        callSourceQuote: "",
      }),
    ]);
    const htmlAllMissing = await renderOffers(allMissing.offers);
    expect(htmlAllMissing).toContain(MISSING_CENTRE_TEXT);
    expect(
      htmlAllMissing.match(/Sin cita ni enlace público disponibles\./g),
    ).toHaveLength(3);
    expect(htmlAllMissing).not.toContain("<q");
    expect(htmlAllMissing).not.toContain("href=");
    expect(htmlAllMissing.toLowerCase()).not.toContain("campus");
  });

  it("drops unsafe links across offer, agreement, and call while preserving literal quotes", async () => {
    const unsafe = explorerOffersFrom([
      rawOffer("insegura", {
        destinationCentreName: "Facultad Segura Ficticia",
        sourceUrl: "javascript:alert(1)",
        sourceQuote: "Cita literal de oferta con enlace inseguro.",
        agreementSourceUrl: "data:text/html,<script>alert(1)</script>",
        agreementSourceQuote: "Cita literal de convenio con enlace inseguro.",
        callSourceUrl: "http://127.0.0.1/internal-call",
        callSourceQuote: "Cita literal de convocatoria con host privado.",
      }),
    ]);

    const html = await renderOffers(unsafe.offers);
    expect(html).toContain(
      "Centro de destino según el convenio: Facultad Segura Ficticia",
    );
    expect(html).toContain(">Cita literal de oferta con enlace inseguro.</q>");
    expect(html).toContain(
      ">Cita literal de convenio con enlace inseguro.</q>",
    );
    expect(html).toContain(
      ">Cita literal de convocatoria con host privado.</q>",
    );
    expect(html).not.toContain("href=");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:text/html");
    expect(html).not.toContain("127.0.0.1");

    const unsafeWithoutQuote = explorerOffersFrom([
      rawOffer("insegura-vacia", {
        destinationCentreName: "Facultad Descartada",
        sourceUrl: "ftp://example.org/oferta.pdf",
        sourceQuote: "",
        agreementSourceUrl: "https://user:pass@example.org/convenio",
        agreementSourceQuote: "",
        callSourceUrl: "javascript:void(0)",
        callSourceQuote: "",
      }),
    ]);
    const htmlNoQuote = await renderOffers(unsafeWithoutQuote.offers);
    expect(htmlNoQuote).toContain(MISSING_CENTRE_TEXT);
    expect(htmlNoQuote).not.toContain("Facultad Descartada");
    expect(htmlNoQuote).not.toContain("href=");
    expect(htmlNoQuote).not.toContain("<q");
    expect(
      htmlNoQuote.match(/Sin cita ni enlace público disponibles\./g),
    ).toHaveLength(3);
  });

  it("renders nothing when there are no offers", async () => {
    expect(await renderOffers([])).toBe("");
  });
});
