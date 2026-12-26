import type { OfferDetail } from "@ea/institutions";
import type { OfferConditionReview } from "../../packages/core/mobility/src/offer-conditions.ts";
import type { OfferScope } from "../../packages/core/mobility/src/offer-scope.ts";
import type { PublicSourceCaptureRecord } from "../../packages/core/mobility/src/reviewed-assertion.ts";

export const scope: OfferScope = {
  offerId: "offer",
  originInstitutionId: "origin",
  degreeId: "degree",
  destinationInstitutionId: "destination",
  siteId: "north",
  siteType: "campus",
  academicYear: "2026-27",
  period: "S1",
};
export const context = {
  institutionId: "origin",
  degreeId: "degree",
  academicYear: "2026-27",
  period: "S1",
} as const;
export const sourceUrl = "https://example.org/annex";
export const quotes = {
  scope: "Plazas 2026-27. Grado A, sede Norte, S1. Dos plazas.",
  agreement:
    "Convenio desde el 1 de septiembre hasta el 31 de agosto del curso siguiente.",
  call: "Solicitud del 1 de septiembre al 31 de octubre.",
  item: "Trámite A hasta el 30 de septiembre.",
  other: "Trámite B hasta el 15 de octubre.",
};
export function ref(fragmentId: keyof typeof quotes) {
  return {
    extractionId: "extraction",
    fragmentId,
    reviewed: true,
    sourceUrl,
    sourceQuote: quotes[fragmentId],
  };
}
export function capture() {
  return {
    sourceUrl,
    sourceId: "source",
    institutionId: "origin",
    sourceStatus: "active",
    robotsStatus: "allowed",
    tdmReservation: "none",
    captureId: "capture",
    captureStatus: "downloaded",
    fileKey: `captures/${"a".repeat(64)}`,
    normalizedTextSha256: "b".repeat(64),
    extractionId: "extraction",
    extractedAt: new Date("2026-07-01"),
    privateCourseCatalogue: false,
    reviewDecision: "published",
    reviewDecidedAt: new Date("2026-08-01"),
    fragments: Object.entries(quotes).map(([id, text]) => ({
      id,
      text,
      field: "section",
    })),
  } satisfies PublicSourceCaptureRecord;
}
export const item = {
  key: "registration",
  label: "Solicitud",
  startsAt: null,
  endsAt: "2026-09-30",
  sourceUrl,
  sourceQuote: quotes.item,
};
export const other = {
  ...item,
  key: "other",
  label: "Otro trámite",
  endsAt: "2026-10-15",
  sourceQuote: quotes.other,
};
export function offer(): OfferDetail {
  return {
    id: "offer",
    originInstitutionId: "origin",
    degreeId: "degree",
    academicYear: "2026-27",
    destinationInstitutionId: "destination",
    destinationInstitutionName: "Universidad de destino ficticia",
    destinationInstitutionCountry: "Francia",
    destinationInstitutionCode: "D",
    destinationCentreId: "north",
    destinationCentreName: "Centro de destino ficticio",
    programmeId: "programme",
    programmeCode: "P",
    programmeName: "Programa ficticio de movilidad",
    callId: "call",
    callTitle: "Convocatoria ficticia de movilidad",
    callDeadlines: [{ ...item }],
    applicationOpensAt: "2026-09-01",
    applicationClosesAt: "2026-10-31",
    callSourceUrl: sourceUrl,
    callSourceQuote: quotes.call,
    agreementId: "agreement",
    agreementCode: null,
    iscedCode: null,
    agreementValidFrom: "2026-09-01",
    agreementValidUntil: "2027-08-31",
    agreementSourceUrl: sourceUrl,
    agreementSourceQuote: quotes.agreement,
    languages: ["en", "fr"],
    languageRequirement: null,
    level: null,
    months: null,
    notes: null,
    places: 2,
    sourceUrl,
    sourceQuote: quotes.scope,
  };
}
export const independent = {
  key: item.key,
  relation: "independent",
  citation: ref("item"),
} as const;
export const application = { ...independent, relation: "application" } as const;
export const second = {
  key: other.key,
  relation: "application",
  citation: ref("other"),
} as const;
export function review(
  overrides: Partial<OfferConditionReview> = {},
): OfferConditionReview {
  return {
    scope,
    offer: offer(),
    scopeCitation: ref("scope"),
    agreementCitation: ref("agreement"),
    callCitation: ref("call"),
    deadlines: [independent],
    ...overrides,
  };
}
