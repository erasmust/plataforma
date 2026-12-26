import type { OfferDetail } from "@ea/institutions";
import { describe, expect, it } from "vitest";
import {
  type OfferScope,
  type OfferScopeData,
  offerScopeKey,
  resolveEditionLink,
  resolveOfferScope,
  reviewOfferReference,
} from "./offer-scope.ts";

const scope: OfferScope = {
  offerId: "offer-a",
  destinationInstitutionId: "destination",
  siteType: "campus",
  siteId: "north",
  originInstitutionId: "origin",
  degreeId: "degree",
  academicYear: "2026-27",
  period: "S1",
};

function evidence(sourceQuote: string) {
  return {
    sourceUrl: "https://example.org/offer",
    sourceQuote,
    excerpt: `Anexo. ${sourceQuote} Fin.`,
    reviewed: true,
    public: true,
  };
}

const claim = {
  scope,
  evidence: evidence("Oferta A, campus norte, primer semestre."),
};
const edition = {
  editionId: "edition",
  institutionId: scope.destinationInstitutionId,
  academicYear: scope.academicYear,
  periodNormalized: scope.period,
  status: "published",
} as const;
const link = {
  scope,
  editionId: edition.editionId,
  evidence: evidence(
    "La edición se ofrece en la plaza A del campus norte en S1.",
  ),
};
const deadline = {
  key: "registration",
  label: "Registro",
  startsAt: null,
  endsAt: "2026-03-01",
  sourceUrl: "https://example.org/deadlines",
  sourceQuote: "Registro hasta el 1 de marzo.",
};
const offer: OfferDetail = {
  id: scope.offerId,
  callId: "call",
  agreementId: "agreement",
  degreeId: scope.degreeId,
  originInstitutionId: scope.originInstitutionId,
  programmeId: "programme",
  programmeCode: "P",
  programmeName: "Programa ficticio",
  academicYear: scope.academicYear,
  callTitle: "Convocatoria ficticia",
  applicationOpensAt: null,
  applicationClosesAt: "2026-04-30",
  callDeadlines: [deadline],
  callSourceUrl: "https://example.org/call",
  callSourceQuote: "Solicitud hasta el 30 de abril.",
  destinationInstitutionId: scope.destinationInstitutionId,
  destinationInstitutionCode: "D",
  destinationInstitutionName: "Universidad ficticia",
  destinationInstitutionCountry: "XX",
  destinationCentreId: "north",
  destinationCentreName: "Centro ficticio",
  agreementCode: null,
  iscedCode: null,
  agreementValidFrom: "2026-01-01",
  agreementValidUntil: "2026-05-01",
  agreementSourceUrl: "https://example.org/agreement",
  agreementSourceQuote: "Convenio hasta el 1 de mayo.",
  places: 2,
  months: "10",
  level: null,
  languages: ["en", "fr"],
  languageRequirement: null,
  notes: null,
  sourceUrl: "https://example.org/offer",
  sourceQuote: "Dos plazas.",
};

const data = {
  context: {
    institutionId: "origin",
    degreeId: "degree",
    academicYear: "2026-27",
    period: "S1",
  },
  offers: [offer],
  claims: [claim],
  asOf: "2026-04-30",
} satisfies OfferScopeData;

function accredited() {
  const result = resolveOfferScope(scope, data);
  if (result.status !== "accredited") throw new Error(result.reason);
  return result;
}

describe("D39 offer scope", () => {
  it("keys all eight components independently and rejects malformed identities", () => {
    const key = offerScopeKey(scope);
    expect(key).toBe(
      JSON.stringify([
        "offer-a",
        "destination",
        "campus",
        "north",
        "origin",
        "degree",
        "2026-27",
        "S1",
      ]),
    );
    for (const change of [
      { offerId: "offer-b" },
      { destinationInstitutionId: "other" },
      { siteType: "centre" },
      { siteId: "south" },
      { originInstitutionId: "other" },
      { degreeId: "other" },
      { academicYear: "2027-28" },
      { period: "S2" },
    ] as const) {
      const other = offerScopeKey({ ...scope, ...change });
      expect(other).not.toBeNull();
      expect(other).not.toBe(key);
    }
    for (const change of [
      { siteId: " north" },
      { siteId: "a\u200b" },
      { offerId: "" },
      { academicYear: "2026-28" },
      { academicYear: "2026/27" },
      { period: "anual" },
      { siteType: "city" },
    ])
      expect(offerScopeKey({ ...scope, ...change } as OfferScope)).toBeNull();
  });

  it("uses only the server claim and does not echo the selector's extra fields", () => {
    const { period, ...rest } = scope;
    const selector = {
      period,
      ...rest,
      revision: "client",
      evidence: evidence("Sin acreditar."),
    };
    expect(resolveOfferScope(selector, data)).toEqual(accredited());
    expect(resolveOfferScope(selector, { ...data, claims: [] })).toEqual({
      status: "not_analyzed",
      reason: "missing_scope",
    });
  });

  it("requires the exact site and semester even with a named centre and a duration", () => {
    const centre = { ...scope, siteType: "centre" } as const;
    const centreData = { ...data, claims: [{ ...claim, scope: centre }] };
    expect(resolveOfferScope(centre, centreData).status).toBe("accredited");
    expect(resolveOfferScope(scope, centreData)).toEqual({
      status: "not_analyzed",
      reason: "missing_scope",
    });
    expect(
      resolveOfferScope(centre, {
        ...centreData,
        offers: [{ ...offer, destinationCentreId: null }],
      }).status,
    ).toBe("not_analyzed");
    const second = { ...scope, period: "S2" } as const;
    const secondData = {
      ...data,
      context: { ...data.context, period: second.period },
    };
    expect(resolveOfferScope(second, secondData).status).toBe("not_analyzed");
    expect(
      resolveOfferScope(second, {
        ...secondData,
        claims: [{ ...claim, scope: second }],
      }).status,
    ).toBe("accredited");
  });

  it("keeps the original and detects loss, ambiguity, changed context and expiry", () => {
    const { reference } = accredited();
    for (const [changes, reason] of [
      [{ offers: [] }, "unavailable"],
      [{ offers: [offer, offer] }, "ambiguous_offer"],
      [{ claims: [claim, claim] }, "ambiguous_scope"],
      [{ context: null }, "context_changed"],
      [{ context: { ...data.context, degreeId: "other" } }, "context_changed"],
      [
        { context: { ...data.context, institutionId: "other" } },
        "context_changed",
      ],
      [{ context: { ...data.context, academicYear: null } }, "context_changed"],
      [{ asOf: "2026-02-29" }, "invalid_date"],
      [{ asOf: "2026-05-01" }, "expired"],
      [
        { offers: [{ ...offer, agreementValidUntil: "2026-04-29" }] },
        "expired",
      ],
      [
        { offers: [{ ...offer, applicationClosesAt: "2026-04-31" }] },
        "invalid_date",
      ],
      [{ asOf: "2025-12-31" }, "not_yet_valid"],
    ] as const) {
      expect(reviewOfferReference(reference, { ...data, ...changes })).toEqual({
        original: reference,
        reason,
      });
    }
  });

  it("requires unique evidence for the exact scope before reporting availability", () => {
    const sibling = { ...claim, scope: { ...scope, siteId: "south" } };
    const invalid = {
      ...claim,
      evidence: { ...claim.evidence, reviewed: false },
    };
    for (const asOf of ["2025-12-31", "2026-02-29", "2026-05-01"]) {
      for (const [claims, reason] of [
        [[sibling], "missing_scope"],
        [[claim, sibling, claim], "ambiguous_scope"],
        [[sibling, invalid], "invalid_scope_evidence"],
      ] as const) {
        expect(resolveOfferScope(scope, { ...data, claims, asOf })).toEqual({
          status: "not_analyzed",
          reason,
        });
      }
    }
  });

  it("does not substitute a sibling or mix its terms, scope or sources", () => {
    const sibling = { ...scope, offerId: "offer-b" };
    const other = { ...offer, id: sibling.offerId, places: 8 };
    const both = {
      ...data,
      offers: [other, offer],
      claims: [{ ...claim, scope: sibling }, claim],
    };
    expect(resolveOfferScope(scope, both)).toEqual(accredited());
    expect(resolveOfferScope(sibling, both).status).toBe("accredited");
    expect(
      reviewOfferReference(accredited().reference, { ...both, offers: [other] })
        .reason,
    ).toBe("unavailable");
    for (const change of [
      { originInstitutionId: "other" },
      { degreeId: "other" },
      { academicYear: "2027-28" },
      { destinationInstitutionId: "other" },
    ]) {
      expect(
        resolveOfferScope(scope, { ...data, offers: [{ ...offer, ...change }] })
          .status,
      ).toBe("not_analyzed");
    }
  });

  it("separates revision from identity, independent of input order", () => {
    const { reference } = accredited();
    for (const change of [
      { months: null },
      { destinationCentreName: "Centro renombrado" },
      { destinationInstitutionName: "Otro nombre" },
      { callTitle: "Nueva convocatoria" },
      { programmeCode: "P2" },
      { places: 3 },
      { languageRequirement: "B2" },
      { applicationClosesAt: "2026-05-01" },
      { callDeadlines: [{ ...deadline, endsAt: "2026-03-12" }] },
      { sourceQuote: "Otra cita." },
      { agreementSourceUrl: "https://example.org/v2" },
      { callSourceQuote: "Otra convocatoria." },
      { callDeadlines: [{ ...deadline, sourceQuote: "Otra fecha." }] },
    ]) {
      expect(
        reviewOfferReference(reference, {
          ...data,
          offers: [{ ...offer, ...change }],
        }),
      ).toEqual({ original: reference, reason: "changed" });
    }
    expect(
      reviewOfferReference(reference, {
        ...data,
        claims: [{ scope, evidence: evidence("Otra cita revisada.") }],
      }).reason,
    ).toBe("changed");
    expect(
      reviewOfferReference(reference, {
        ...data,
        offers: [{ ...offer, languages: ["fr", "en"] }],
      }).reason,
    ).toBeNull();
  });

  it("checks public, reviewed, verbatim evidence independently for each claim", () => {
    const resolved = accredited();
    expect(resolved.citation).toEqual({
      sourceUrl: claim.evidence.sourceUrl,
      sourceQuote: claim.evidence.sourceQuote,
    });
    for (const change of [
      { reviewed: false },
      { public: false },
      { sourceQuote: "…" },
      { excerpt: "Otra cita" },
      { sourceUrl: "https://127.0.0.1/" },
      { sourceUrl: "https://user@example.org" },
      { sourceUrl: "https://example.org/?email=test%40example.org" },
      { sourceUrl: "https://example.org/doc#person@example.org" },
      { sourceUrl: "https://example.org/%E3%85%A4" },
      { sourceUrl: "file:///example" },
      { sourceQuote: " \u200b " },
    ]) {
      const invalid = { ...claim.evidence, ...change };
      expect(
        resolveOfferScope(scope, {
          ...data,
          claims: [{ scope, evidence: invalid }],
        }).status,
      ).toBe("not_analyzed");
      expect(
        resolveEditionLink(resolved, edition, [{ ...link, evidence: invalid }])
          .status,
      ).toBe("not_analyzed");
    }
  });

  it("requires usable sources before applying agreement or call dates", () => {
    for (const change of [
      { agreementSourceQuote: "\u3164" },
      { callSourceUrl: "http://localhost/" },
      { sourceQuote: "" },
      { callDeadlines: [{ ...deadline, sourceUrl: "file:///test" }] },
    ]) {
      expect(
        resolveOfferScope(scope, {
          ...data,
          offers: [{ ...offer, ...change }],
        }),
      ).toEqual({ status: "not_analyzed", reason: "invalid_offer_source" });
    }
  });

  it("requires a unique link to this edition, guide year and exact scope", () => {
    const resolved = accredited();
    const sibling = { ...link, scope: { ...scope, offerId: "offer-b" } };
    expect(
      resolveEditionLink(resolved, edition, [sibling, link]),
    ).toMatchObject({
      status: "accredited",
      editionId: edition.editionId,
      citation: { sourceQuote: link.evidence.sourceQuote },
    });
    for (const links of [
      [],
      [sibling],
      [{ ...link, editionId: "other" }],
      [{ ...link, scope: { ...scope, siteId: "south" } }],
    ]) {
      expect(resolveEditionLink(resolved, edition, links)).toEqual({
        status: "not_analyzed",
        reason: "missing_link",
      });
    }
    expect(resolveEditionLink(resolved, edition, [link, link])).toEqual({
      status: "not_analyzed",
      reason: "ambiguous_link",
    });
    for (const change of [
      { institutionId: "other" },
      { periodNormalized: "S2" },
      { status: "draft" },
    ] as const) {
      expect(
        resolveEditionLink(resolved, { ...edition, ...change }, [link]).status,
      ).toBe("not_analyzed");
    }
    expect(
      resolveEditionLink(resolved, { ...edition, academicYear: "2025-26" }, [
        link,
      ]),
    ).toMatchObject({
      status: "not_analyzed",
      reason: "guide_year_mismatch",
      guideYear: "2025-26",
    });
  });
});
