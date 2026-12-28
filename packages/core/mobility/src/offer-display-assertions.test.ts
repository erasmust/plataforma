import { createHash } from "node:crypto";
import type { OfferDetail } from "@ea/institutions";
import { describe, expect, it } from "vitest";
import { capture } from "../../../../tests/fixtures/offer-conditions.ts";
import { createOfferConditionsVerifier } from "./offer-conditions.ts";
import {
  type OfferDisplayReview,
  readOfferDisplayAssertions as read,
} from "./offer-display-assertions.ts";
import { type OfferScope, resolveOfferScope } from "./offer-scope.ts";
import type { PublicSourceCaptureRecord } from "./reviewed-assertion.ts";

// Four synthetic PostgreSQL updates of one offer. The last two columns
// are independent editorial judgments supplied only in this trial.
const centreText = "El convenio N-1 de SinGuía corresponde al Centro Nube.";
const placesText = "Oferta N-1 para 2026/27. Se ofrecen 3 plazas.";
const generic = "Consúltese el anexo de movilidad.";
const cases = [
  ["ambas", centreText, placesText, true, true],
  ["solo-centro", centreText, generic, true, false],
  ["solo-plazas", generic, placesText, false, true],
  ["genericas", generic, generic, false, false],
] as const;
const offerId = "ed37fcbd-e070-496a-a953-a51927aa1e0e";
const agreementId = "f1e9f170-a98c-4168-9b57-eb3889baf4dc";
const callId = "4ea9ad12-eea7-4760-878a-bcf09de0db98";
const degreeId = "2c413d5d-388c-43d2-87b0-14b955a23ecd";
const programmeId = "226b81a9-f8cf-4508-9bf7-9c4b6ee8c66a";
const originInstitutionId = "b830f089-4fdd-4010-b3c5-b72083ffde99";
const destinationInstitutionId = "ea22606b-73d3-4b18-aecf-19c2213ba2db";
const destinationCentreId = "35489892-f638-4132-9916-be0aa4c7b43b";
const scope = {
  offerId,
  originInstitutionId,
  degreeId,
  destinationInstitutionId,
  siteId: destinationCentreId,
  siteType: "centre",
  academicYear: "2026-27",
  period: "S1",
} as const;
const context = {
  institutionId: originInstitutionId,
  degreeId,
  academicYear: "2026-27",
  period: "S1",
} as const;
const date = { asOf: "2026-11-20", observedAt: new Date("2026-11-20T12:00Z") };
const host = "https://ficticia.example.test/";
const name = "Centro Nube";
function offer(
  agreementSourceQuote = centreText,
  sourceQuote = placesText,
): OfferDetail {
  return {
    id: offerId,
    originInstitutionId,
    degreeId,
    programmeId,
    programmeCode: "P",
    programmeName: "Programa P",
    academicYear: "2026-27",
    callId,
    callTitle: "Llamada N",
    applicationOpensAt: "2026-11-01",
    applicationClosesAt: "2026-12-15",
    callDeadlines: [],
    callSourceUrl: `${host}convocatoria`,
    callSourceQuote:
      "Llamada N para 2026/27. Solicitudes del 1 de noviembre al 15 de diciembre de 2026.",
    destinationInstitutionId,
    destinationInstitutionCode: "U",
    destinationInstitutionName: "SinGuía",
    destinationInstitutionCountry: "País de ensayo",
    destinationCentreId,
    destinationCentreName: name,
    agreementId,
    agreementCode: "N-1",
    iscedCode: null,
    agreementValidFrom: "2026-09-01",
    agreementValidUntil: "2028-08-31",
    agreementSourceUrl: `${host}convenio`,
    agreementSourceQuote,
    places: 3,
    sourceUrl: `${host}oferta`,
    sourceQuote,
    months: null,
    level: null,
    languages: [],
    languageRequirement: null,
    notes: null,
  };
}

function evidence(id: string, sourceQuote: string) {
  const hash = createHash("sha256").update(sourceQuote).digest("hex");
  const sourceUrl = host + id;
  const record = {
    ...capture(),
    institutionId: originInstitutionId,
    sourceUrl,
    sourceId: `source-${id}`,
    captureId: `capture-${id}`,
    extractionId: `extract-${id}`,
    normalizedTextSha256: hash,
    fileKey: `captures/${hash}`,
    fragments: [{ id, field: "section", text: sourceQuote }],
  };
  const citation = {
    sourceUrl,
    sourceQuote,
    sourceId: record.sourceId,
    captureId: record.captureId,
    extractionId: record.extractionId,
    fragmentId: id,
    fragmentField: "section",
    textFingerprint: hash,
    reviewDecidedAt: new Date(record.reviewDecidedAt),
  };
  return { record, citation };
}

// A third, synthetic quotation establishes scope only. No such input was
// available in the four original rows. Never reconstruct it in the reader.
const site = evidence(
  "ambito",
  "Oferta N-1, Grado de ensayo, SinGuía, Centro Nube, S1 de 2026/27.",
);
function fixture(
  agreement = centreText,
  quota = placesText,
  snapshot = offer(agreement, quota),
  proof = site,
) {
  const centre = evidence("convenio", agreement);
  const places = evidence("oferta", quota);
  const { sourceUrl, sourceQuote } = proof.citation;
  const base = resolveOfferScope(scope, {
    context,
    ...date,
    offers: [snapshot],
    claims: [
      {
        scope,
        evidence: {
          public: true,
          reviewed: true,
          sourceUrl,
          sourceQuote,
          excerpt: sourceQuote,
        },
      },
    ],
  });
  if (base.status !== "accredited") throw Error(base.reason);
  const confirmed = {
    reference: base.reference,
    decision: "confirmed",
  } as const;
  const anchor = {
    ...confirmed,
    kind: "site_period",
    citation: proof.citation,
  } as const;
  const link = {
    ...confirmed,
    kind: "agreement_centre",
    agreementId,
    centreId: destinationCentreId,
    name,
    citation: centre.citation,
  } as const;
  const count = {
    ...confirmed,
    kind: "offered_places",
    callId,
    places: 3,
    citation: places.citation,
  } as const;
  const current = {
    context,
    ...date,
    offers: [offer(agreement, quota)],
    reviews: [anchor, link, count],
    captures:
      proof === site
        ? [proof.record, centre.record, places.record]
        : [centre.record, places.record],
  };
  return { anchor, link, count, current, centre, places };
}
const { anchor, link, count, current, centre, places } = fixture();
const missing = (reason: string) => ({ status: "unaccredited", reason });
const approved = (
  value: string | number,
  citation: OfferDisplayReview["citation"],
) => ({ status: "accredited", value, citation });
const linked = approved(name, link.citation);
const counted = approved(3, count.citation);
const neither = (reason: string) => ({
  offerId,
  centre: missing(reason),
  places: missing(reason),
});

const fullAgreement =
  "El convenio N-1 de SinGuía, vigente del 01/09/2026 al 31/08/2028, corresponde al Centro Nube.";
const fullQuota =
  "Oferta N-1 de Programa P y Llamada N para Grado de ensayo, curso 2026/27. SinGuía, Centro Nube, S1. Se ofrecen 3 plazas.";
const full = fixture(
  fullAgreement,
  fullQuota,
  offer(fullAgreement, fullQuota),
  evidence("oferta", fullQuota),
);

describe("D39 individual display assertions", () => {
  it.each([
    [originInstitutionId, originInstitutionId],
    [originInstitutionId, originInstitutionId.toUpperCase()],
    [originInstitutionId.toUpperCase(), originInstitutionId],
    [originInstitutionId, originInstitutionId.replace("b", "B")],
  ])(
    "rejects one institution as both parties (%s, %s)",
    (origin, destination) => {
      const parties = {
        originInstitutionId: origin,
        destinationInstitutionId: destination,
      };
      const selector = { ...scope, ...parties };
      const offers = [{ ...offer(fullAgreement, fullQuota), ...parties }];
      const profile = { ...context, institutionId: origin };
      const { sourceQuote, sourceUrl } = full.anchor.citation;
      const base = resolveOfferScope(selector, {
        context: profile,
        ...date,
        offers,
        claims: [
          {
            scope: selector,
            evidence: {
              public: true,
              reviewed: true,
              sourceQuote,
              sourceUrl,
              excerpt: sourceQuote,
            },
          },
        ],
      });
      if (base.status !== "accredited") throw Error(base.reason);
      const reviews = full.current.reviews.map((row) => ({
        ...row,
        reference: base.reference,
      }));
      const captures = full.current.captures.map((row) => ({
        ...row,
        institutionId: origin,
      }));
      expect(
        read(selector, {
          context: profile,
          ...date,
          offers,
          reviews,
          captures,
        }),
      ).toStrictEqual(neither("invalid_condition_identity"));
    },
  );

  it.each(cases)("%s", (key, agreement, quota, hasLink, hasCount) => {
    const row = fixture(agreement, quota);
    const { offers, captures } = row.current;
    expect(
      read(scope, { ...row.current, reviews: [], captures: [] }),
    ).toStrictEqual(neither("missing_review"));
    const reviews = {
      ambas: [row.anchor, row.link, row.count],
      "solo-centro": [row.anchor, row.link],
      "solo-plazas": [row.anchor, row.count],
      genericas: [row.anchor],
    }[key];
    expect(read(scope, { ...row.current, reviews })).toStrictEqual({
      offerId,
      centre: hasLink ? linked : missing("missing_review"),
      places: hasCount ? counted : missing("missing_review"),
    });
    expect(
      read(scope, { ...row.current, reviews, captures: captures.slice(1) }),
    ).toStrictEqual(neither("missing_source"));
    expect(read(scope, { ...full.current, offers })).toStrictEqual(
      neither("conditions_changed"),
    );
  });
  it("uses the same reference as the full conditions witness without borrowing its judgments", () => {
    const { anchor, link, count, current } = full;
    const call = evidence("convocatoria", offer().callSourceQuote);
    const captures = [full.centre.record, full.places.record, call.record];
    const verify = createOfferConditionsVerifier(
      [
        {
          scope,
          offer: offer(fullAgreement, fullQuota),
          deadlines: [],
          scopeCitation: { ...count.citation, reviewed: true },
          agreementCitation: { ...link.citation, reviewed: true },
          callCitation: { ...call.citation, reviewed: true },
        },
      ],
      captures,
    );
    expect(verify(scope, current)).toMatchObject({
      status: "accredited",
      reference: anchor.reference,
    });
    expect(
      read(scope, { ...current, captures, reviews: [anchor] }),
    ).toStrictEqual(neither("missing_review"));
    expect(read(scope, { ...current, captures })).toStrictEqual({
      offerId,
      centre: approved(name, link.citation),
      places: approved(3, count.citation),
    });
  });
});
describe("D39 revision, attribution and isolation", () => {
  function withReviews(...reviews: OfferDisplayReview[]) {
    return read(scope, { ...current, reviews: [anchor, ...reviews] });
  }
  function withCaptures(...captures: PublicSourceCaptureRecord[]) {
    return read(scope, { ...current, captures: [site.record, ...captures] });
  }
  const onlyCentre = (reason: string) => ({
    offerId,
    centre: linked,
    places: missing(reason),
  });
  const onlyCount = (reason: string) => ({
    offerId,
    centre: missing(reason),
    places: counted,
  });

  it.each([
    ["site", site.record, neither],
    ["agreement", centre.record, onlyCount],
    ["quota", places.record, onlyCentre],
  ] as const)(
    "withholds only claims citing disputed %s evidence",
    (_, row, expected) => {
      const changes: Partial<PublicSourceCaptureRecord>[] = [
        { reviewDecision: "rejected" },
        { reviewDecidedAt: new Date("2026-08-02") },
        { normalizedTextSha256: "f".repeat(64) },
        { fileKey: null },
        { sourceUrl: `${host}other` },
        { sourceId: row.sourceId.toUpperCase() },
        { captureStatus: "unavailable" },
        { captureId: row.captureId.toUpperCase(), reviewDecision: null },
        { captureId: "other", institutionId: destinationInstitutionId },
        { captureId: "other", sourceStatus: "blocked" },
        { captureId: "other", robotsStatus: "disallowed" },
        {
          captureId: "other",
          sourceId: row.sourceId.toUpperCase(),
          tdmReservation: "reserved",
        },
      ];
      for (const change of changes) {
        const other = {
          ...row,
          extractionId: "extra",
          fragments: [],
          ...change,
        };
        for (const captures of [
          [other, ...current.captures],
          [...current.captures, other],
        ]) {
          expect(
            read(scope, { ...current, captures }),
            JSON.stringify(change),
          ).toStrictEqual(expected("unreviewed_source"));
        }
      }
    },
  );
  it("preserves independent capture decisions and coherent extractions", () => {
    const extra = {
      ...places.record,
      extractionId: "extra",
      fragments: [],
      extractedAt: new Date("2026-07-02"),
    };
    expect(
      withCaptures(centre.record, places.record, extra, {
        ...extra,
        extractionId: "third",
        captureId: "other",
        reviewDecision: "rejected",
      }),
    ).toStrictEqual({ offerId, centre: linked, places: counted });
  });
  it("keeps fragment collisions visible even on a disputed row", () => {
    const rival = {
      ...places.record,
      extractionId: "extra",
      reviewDecision: "rejected",
      fragments: centre.record.fragments,
    } as const;
    expect(withCaptures(centre.record, places.record, rival)).toStrictEqual({
      offerId,
      centre: missing("ambiguous_fragment"),
      places: missing("unreviewed_source"),
    });
  });
  it.each([
    ["example@example.invalid", "invalid_scope"],
    ["  padded", "invalid_scope"],
    ["123456789", "unavailable"],
  ] as const)("never returns an unsafe offer identifier (%s)", (id, reason) => {
    expect(read({ ...scope, offerId: id }, current)).toStrictEqual({
      ...neither(reason),
      offerId: null,
    });
  });

  it("withdraws just one decision without removing the offer or leaking its former value", () => {
    expect(
      withReviews({ ...link, decision: "withdrawn" }, count),
    ).toStrictEqual(onlyCount("unreviewed_assertion"));
    expect(
      withReviews(link, { ...count, decision: "withdrawn" }),
    ).toStrictEqual(onlyCentre("unreviewed_assertion"));
    expect(withReviews(link, { ...count, citation: null })).toStrictEqual(
      onlyCentre("missing_citation"),
    );
    expect(withReviews({ ...link, citation: null }, count)).toStrictEqual(
      onlyCount("missing_citation"),
    );
    expect(read(scope, { ...current, reviews: [link, count] })).toStrictEqual(
      neither("missing_review"),
    );
    expect(
      read(scope, {
        ...current,
        reviews: [{ ...anchor, decision: "withdrawn" }, link, count],
      }),
    ).toStrictEqual(neither("unreviewed_assertion"));
    expect(withReviews(link, count)).toStrictEqual({
      offerId,
      centre: linked,
      places: counted,
    });
  });
  it("never chooses a count among competing or inconclusive decisions", () => {
    for (const rival of [
      count,
      { ...count, places: 4 },
      { ...count, decision: "withdrawn" as const },
    ]) {
      expect(withReviews(link, count, rival)).toStrictEqual(
        onlyCentre("ambiguous_review"),
      );
      expect(withReviews(rival, count, link)).toStrictEqual(
        onlyCentre("ambiguous_review"),
      );
    }
    expect(
      withReviews(link, { ...count, decision: "ambiguous" }),
    ).toStrictEqual(onlyCentre("ambiguous_review"));
    expect(withReviews(link, count, link)).toStrictEqual(
      onlyCount("ambiguous_review"),
    );
    expect(withReviews(anchor, link, count)).toStrictEqual(
      neither("ambiguous_review"),
    );
    expect(
      read(scope, { ...current, offers: [offer(), { ...offer(), places: 7 }] }),
    ).toStrictEqual(neither("ambiguous_offer"));
  });
  it("keeps an ambiguous quota hidden even with a complete published fragment", () => {
    const quote =
      "Oferta N-1 para 2026/27. Cupos de 3 y 5 plazas según el grado.";
    const row = fixture(centreText, quote);
    const reviews = [
      row.anchor,
      row.link,
      { ...row.count, decision: "ambiguous" as const },
    ];
    expect(read(scope, { ...row.current, reviews })).toStrictEqual(
      onlyCentre("ambiguous_review"),
    );
  });
  it("keeps distinct offers at one institution apart and withholds both values without the scope fragment", () => {
    const sibling = { ...offer(), id: degreeId, places: 4 };
    const offers = [sibling, offer()];
    expect(read(scope, { ...current, offers })).toStrictEqual({
      offerId,
      centre: linked,
      places: counted,
    });
    expect(
      read({ ...scope, offerId: sibling.id }, { ...current, offers }),
    ).toStrictEqual({ ...neither("missing_review"), offerId: sibling.id });
    const captures = [
      { ...site.record, fragments: [] },
      centre.record,
      places.record,
    ];
    expect(read(scope, { ...current, captures })).toStrictEqual(
      neither("missing_fragment"),
    );
  });
  it("does not choose between UUID spellings", () => {
    const alias = { ...scope, offerId: offerId.toUpperCase() };
    const rival = {
      ...count,
      reference: { ...count.reference, scope: alias },
      places: 4,
    };
    expect(withReviews(link, count, rival)).toStrictEqual(
      onlyCentre("ambiguous_review"),
    );
    expect(withReviews(link, rival)).toStrictEqual(
      onlyCentre("missing_review"),
    );
    expect(
      read(scope, {
        ...current,
        offers: [offer(), { ...offer(), id: alias.offerId, places: 4 }],
      }),
    ).toStrictEqual(neither("ambiguous_offer"));
  });
  it.each([0, -1, 1.5, 10_001, Number.NaN, Number.POSITIVE_INFINITY])(
    "refuses an invalid reviewed count %s even with identical rows",
    (places) => {
      const row = { ...offer(), places };
      const data = fixture(centreText, placesText, row);
      const reviews = [data.anchor, data.link, { ...data.count, places }];
      expect(
        read(scope, { ...data.current, offers: [row], reviews }),
      ).toStrictEqual(onlyCentre("places_mismatch"));
    },
  );
  it("binds the exact reviewed value and relationship, never digits or the presence of a centre", () => {
    expect(withReviews(link, { ...count, places: 4 })).toStrictEqual(
      onlyCentre("places_mismatch"),
    );
    expect(withReviews(link, { ...count, callId: agreementId })).toStrictEqual(
      onlyCentre("places_mismatch"),
    );
    expect(withReviews({ ...link, agreementId: offerId }, count)).toStrictEqual(
      onlyCount("centre_mismatch"),
    );
    expect(withReviews({ ...link, centreId: offerId }, count)).toStrictEqual(
      onlyCount("centre_mismatch"),
    );
    expect(withReviews({ ...link, name: "Otro" }, count)).toStrictEqual(
      onlyCount("centre_mismatch"),
    );
    expect(
      withReviews(link, { ...count, reference: full.count.reference }),
    ).toStrictEqual(onlyCentre("places_mismatch"));
    expect(
      withReviews({ ...link, reference: full.link.reference }, count),
    ).toStrictEqual(onlyCount("centre_mismatch"));
  });
  it("rejects a stale snapshot even with unchanged UUIDs and restores the original exactly", () => {
    for (const delta of [
      { places: 4 },
      { agreementCode: "N-2" },
      { agreementValidUntil: "2027-12-01" },
      { destinationCentreName: "Otro" },
      { sourceQuote: generic },
      { agreementSourceQuote: generic },
      { agreementId: offerId },
    ]) {
      expect(
        read(scope, { ...current, offers: [{ ...offer(), ...delta }] }),
      ).toStrictEqual(neither("conditions_changed"));
    }
    expect(read(scope, current)).toStrictEqual({
      offerId,
      centre: linked,
      places: counted,
    });
  });
  it("isolates each dimension of the scope and the student's current context", () => {
    const others: Partial<OfferScope>[] = [
      { degreeId: offerId },
      { offerId: degreeId },
      { originInstitutionId: offerId },
      { destinationInstitutionId: offerId },
      { siteType: "campus" },
      { siteId: offerId },
      { period: "S2" },
      { academicYear: "2027-28" },
    ];
    for (const delta of others) {
      const other = { ...scope, ...delta };
      const reviews = current.reviews.map((row) => ({
        ...row,
        reference: { ...row.reference, scope: other },
      }));
      expect(read(scope, { ...current, reviews })).toStrictEqual(
        neither("missing_review"),
      );
      expect(
        withReviews(link, {
          ...count,
          reference: { ...count.reference, scope: other },
        }),
      ).toStrictEqual(onlyCentre("missing_review"));
    }
    expect(read({ ...scope, offerId: degreeId }, current)).toStrictEqual({
      ...neither("unavailable"),
      offerId: degreeId,
    });
    expect(read(scope, { ...current, context: null })).toStrictEqual(
      neither("context_changed"),
    );
    expect(
      read(scope, { ...current, context: { ...context, period: "S2" } }),
    ).toStrictEqual(neither("context_changed"));
    expect(read(scope, { ...current, offers: [] })).toStrictEqual(
      neither("unavailable"),
    );
  });
  it("refuses both crossed assertions, even when both public fragments are published", () => {
    expect(
      withReviews(
        { ...link, citation: count.citation },
        { ...count, citation: link.citation },
      ),
    ).toStrictEqual({
      offerId,
      centre: missing("centre_mismatch"),
      places: missing("places_mismatch"),
    });
    expect(
      withReviews(link, {
        ...count,
        citation: { ...count.citation, fragmentId: link.citation.fragmentId },
      }),
    ).toStrictEqual(onlyCentre("missing_fragment"));
    expect(
      withReviews(
        { ...link, citation: { ...link.citation, sourceQuote: "Centro Nube" } },
        count,
      ),
    ).toStrictEqual(onlyCount("incomplete_assertion"));
    const directory = evidence(
      "directorio",
      "Directorio de SinGuía. Centro Nube.",
    );
    expect(
      read(scope, {
        ...current,
        captures: [...current.captures, directory.record],
        reviews: [anchor, { ...link, citation: directory.citation }, count],
      }),
    ).toStrictEqual(onlyCount("centre_mismatch"));
  });
  it("rejects changed provenance behind identical text and URL", () => {
    for (const delta of [
      { sourceId: "another" },
      { captureId: "another" },
      { normalizedTextSha256: "f".repeat(64) },
      { reviewDecidedAt: new Date("2026-09-10") },
    ]) {
      expect(
        withCaptures(centre.record, { ...places.record, ...delta }),
      ).toStrictEqual(onlyCentre("citation_changed"));
    }
    expect(
      withCaptures(centre.record, {
        ...places.record,
        institutionId: "unrelated",
      }),
    ).toStrictEqual(onlyCentre("source_institution_mismatch"));
    expect(
      withCaptures(
        { ...centre.record, privateCourseCatalogue: true },
        places.record,
      ),
    ).toStrictEqual(onlyCount("non_public_source"));
    expect(
      withCaptures({ ...centre.record, reviewDecision: null }, places.record),
    ).toStrictEqual(onlyCount("unreviewed_source"));
    expect(
      withCaptures(centre.record, {
        ...places.record,
        reviewDecision: "rejected",
      }),
    ).toStrictEqual(onlyCentre("unreviewed_source"));
  });
  it("requires a complete unique fragment and never falls back to another capture", () => {
    expect(withCaptures(centre.record)).toStrictEqual(
      onlyCentre("missing_source"),
    );
    expect(withCaptures(places.record)).toStrictEqual(
      onlyCount("missing_source"),
    );
    expect(
      withCaptures(centre.record, { ...places.record, fragments: [] }),
    ).toStrictEqual(onlyCentre("missing_fragment"));
    expect(
      withCaptures({ ...centre.record, fragments: [] }, places.record),
    ).toStrictEqual(onlyCount("missing_fragment"));
    expect(
      withCaptures(centre.record, places.record, places.record),
    ).toStrictEqual(onlyCentre("ambiguous_source"));
    const rival = evidence("other", generic).record;
    expect(
      withCaptures(centre.record, places.record, {
        ...rival,
        fragments: [{ id: "OFERTA", field: "section", text: generic }],
      }),
    ).toStrictEqual(onlyCentre("ambiguous_fragment"));
    expect(
      withCaptures(centre.record, {
        ...places.record,
        fragments: [
          {
            id: "oferta",
            field: "section",
            text: `${placesText} De ellas, 2 de otro grado.`,
          },
        ],
      }),
    ).toStrictEqual(onlyCentre("incomplete_assertion"));
  });
  it("uses the observation date, not the clock of the test runner", () => {
    expect(
      read(scope, { ...current, observedAt: new Date("2026-11-20T23:10Z") }),
    ).toStrictEqual(neither("invalid_observation"));
    expect(
      read(scope, {
        ...current,
        asOf: "2026-12-16",
        observedAt: new Date("2026-12-16"),
      }),
    ).toStrictEqual(neither("expired"));
    const future = new Date("2026-11-21");
    expect(
      read(scope, {
        ...current,
        reviews: [
          anchor,
          link,
          {
            ...count,
            citation: { ...count.citation, reviewDecidedAt: future },
          },
        ],
        captures: [
          site.record,
          centre.record,
          { ...places.record, reviewDecidedAt: future },
        ],
      }),
    ).toStrictEqual(onlyCentre("citation_changed"));
  });
});
