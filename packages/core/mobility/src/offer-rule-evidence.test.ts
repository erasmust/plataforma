import type { RuleRecord } from "@ea/institutions";
import { describe, expect, it } from "vitest";
import {
  capture,
  context,
  offer,
  review,
  scope,
} from "../../../../tests/fixtures/offer-conditions.ts";
import { createOfferConditionsVerifier } from "./offer-conditions.ts";
import {
  createOfferRuleEvidenceVerifier,
  type OfferRuleReview,
  type RuleReplacementRead,
} from "./offer-rule-evidence.ts";

const current = {
  context: { ...context, centreId: "origin-centre", studyPlanId: "plan" },
  offers: [offer()],
  asOf: "2026-10-10",
};
const conditions = createOfferConditionsVerifier([review()], [capture()])(
  scope,
  current,
);
if (conditions.status !== "accredited") throw Error(conditions.reason);
const { reference } = conditions;
const citation = {
  extractionId: "regulation",
  fragmentId: "languages",
  sourceUrl: "https://example.org/regulation",
  sourceQuote:
    "Grado A, sede Norte, S1 de 2026-27. Se deben acreditar todos los idiomas de docencia.",
  reviewed: true,
};
const regulation = {
  ...capture(),
  sourceId: "regulation-source",
  captureId: "regulation-copy",
  extractionId: citation.extractionId,
  sourceUrl: citation.sourceUrl,
  fragments: [
    { id: citation.fragmentId, field: "section", text: citation.sourceQuote },
    {
      id: "exception",
      field: "section",
      text: `${citation.sourceQuote} Se exceptúan las estancias breves.`,
    },
  ],
};
const rule: RuleRecord = {
  id: "first",
  institutionId: "origin",
  centreId: "origin-centre",
  degreeId: "degree",
  studyPlanId: "plan",
  previousId: null,
  status: "published",
  type: "language",
  params: { evidence: "accredited", match: "all" },
  validFrom: "2026-10-01",
  validUntil: "2026-10-20",
  sourceUrl: citation.sourceUrl,
  sourceQuote: citation.sourceQuote,
};
const entry: OfferRuleReview = {
  reference,
  rule: structuredClone(rule),
  citation,
  linkCitation: citation,
};
const history = { ruleIds: [rule.id], asOf: current.asOf, replacements: [] };

function verifier(reviews: OfferRuleReview[] = [entry], source = regulation) {
  return createOfferRuleEvidenceVerifier({
    conditions: [review()],
    captures: [capture(), source],
    reviews,
  });
}

function pending(reason: string) {
  return { status: "not_analyzed", reason };
}

describe("D39 evidence for one rule version and one offer revision", () => {
  it("returns only the exact reference, rule ID and reviewed citations", () => {
    const snapshot = structuredClone(entry);
    const verify = verifier([snapshot]);
    snapshot.rule.params = { evidence: "accredited", match: "any" };
    const result = verify(scope, current, rule, history);
    const expected = {
      sourceId: regulation.sourceId,
      captureId: regulation.captureId,
      extractionId: citation.extractionId,
      fragmentId: citation.fragmentId,
      fragmentField: "section",
      textFingerprint: regulation.normalizedTextSha256,
      reviewDecidedAt: regulation.reviewDecidedAt,
      sourceQuote: rule.sourceQuote,
      sourceUrl: rule.sourceUrl,
    };
    expect(result).toEqual({
      status: "accredited",
      reference,
      ruleId: rule.id,
      citation: expected,
      linkCitation: expected,
    });
  });

  it("checks a general minimum and a separate offer link without accepting a lower amount", () => {
    const minimum = {
      ...citation,
      fragmentId: "minimum",
      sourceQuote: "El mínimo de movilidad es de 12 créditos ECTS.",
    };
    const link = {
      ...citation,
      fragmentId: "link",
      sourceQuote:
        "El mínimo de movilidad se aplica a la sede Norte del grado A en S1 de 2026-27.",
    };
    const version = {
      ...rule,
      centreId: null,
      degreeId: null,
      studyPlanId: null,
      validUntil: null,
      type: "minimum_load",
      params: { mode: "credits", system: "ECTS", minimum: "12" },
      sourceQuote: minimum.sourceQuote,
    } satisfies RuleRecord;
    const verify = verifier(
      [{ reference, rule: version, citation: minimum, linkCitation: link }],
      {
        ...regulation,
        fragments: [minimum, link].map(({ fragmentId, sourceQuote }) => ({
          id: fragmentId,
          field: "section",
          text: sourceQuote,
        })),
      },
    );
    const read = {
      ...history,
      ruleIds: [version.id, "other"],
      replacements: [{ previousRuleId: "other", newRuleId: "next" }],
    };
    expect(verify(scope, current, version, read)).toMatchObject({
      status: "accredited",
      citation: { fragmentId: "minimum" },
      linkCitation: { fragmentId: "link" },
    });
    const altered = { ...version, params: { ...version.params, minimum: "6" } };
    expect(verify(scope, current, altered, read)).toEqual(
      pending("rule_version_mismatch"),
    );
  });

  it.each([
    ["1", "not_analyzed"],
    ["2", "accredited"],
    ["4", "accredited"],
  ])(
    "checks a reviewed exception of %s against the base tolerance",
    (tolerance, status) => {
      const sourceQuote = `Grado A, sede Norte, S1 de 2026-27. Tolerancia de 2 ECTS y de ${tolerance} ECTS para estancias breves.`;
      const credits = { ...citation, fragmentId: "credits", sourceQuote };
      const version = {
        ...rule,
        type: "block_credits",
        params: {
          system: "ECTS",
          tolerance: "2",
          exception: { condition: "breve", tolerance },
        },
        sourceQuote,
      } satisfies RuleRecord;
      const snapshot = {
        reference,
        rule: version,
        citation: credits,
        linkCitation: credits,
      };
      const verify = verifier([snapshot], {
        ...regulation,
        fragments: [
          { id: credits.fragmentId, field: "section", text: sourceQuote },
        ],
      });
      const result = verify(scope, current, version, history);
      if (status === "accredited") expect(result.status).toBe(status);
      else expect(result).toEqual(pending("rule_not_applicable"));
    },
  );

  it.each([
    { type: "period" },
    {
      type: "minimum_load",
      params: { mode: "credits", system: "ECTS", minimum: "1,5" },
    },
    {
      type: "minimum_load",
      params: { mode: "fraction", numerator: "3", denominator: "2" },
    },
  ] satisfies Partial<RuleRecord>[])(
    "rejects invalid parameters even when both records agree on %o",
    (change) => {
      const version = { ...rule, ...change };
      const verify = verifier([{ ...entry, rule: version }]);
      expect(verify(scope, current, version, history)).toEqual(
        pending("rule_not_applicable"),
      );
    },
  );

  it("requires the integrated conditions check before using a review", () => {
    const changed = { ...current, offers: [{ ...offer(), places: 3 }] };
    expect(verifier()(scope, changed, rule, history)).toEqual(
      pending("conditions_changed"),
    );
  });

  it.each([
    { siteId: "south" },
    { siteId: "NORTH" },
    { siteType: "centre" as const },
    { period: "S2" as const },
    { offerId: "other" },
    { academicYear: "2025-26" },
    { destinationInstitutionId: "other" },
  ])("does not borrow a review from %o", (change) => {
    const other = { ...reference, scope: { ...scope, ...change } };
    const verify = verifier([{ ...entry, reference: other }]);
    expect(verify(scope, current, rule, history)).toEqual(
      pending("missing_link"),
    );
  });

  it("distinguishes an earlier revision, another version and duplicate reviews", () => {
    const previous = { ...reference, revision: "earlier" };
    const verify = verifier([{ ...entry, reference: previous }]);
    expect(verify(scope, current, rule, history)).toEqual(
      pending("offer_revision_mismatch"),
    );
    expect(
      verifier()(scope, current, { ...rule, id: "other" }, history),
    ).toEqual(pending("missing_link"));
    expect(verifier([entry, entry])(scope, current, rule, history)).toEqual(
      pending("ambiguous_link"),
    );
  });

  it.each([
    { params: { evidence: "accredited", match: "any" } },
    { type: "period" },
    { previousId: "previous" },
    { validFrom: "2026-09-01" },
    { validUntil: null },
    { status: "draft" },
    { centreId: null },
    { sourceQuote: "Otra norma." },
  ] satisfies Partial<RuleRecord>[])(
    "rejects a changed snapshot field %o",
    (change) => {
      expect(
        verifier()(scope, current, { ...rule, ...change }, history),
      ).toEqual(pending("rule_version_mismatch"));
    },
  );

  it.each([
    { centreId: "other" },
    { studyPlanId: "other" },
    { studyPlanId: null },
  ])("checks the resolved origin context %o", (change) => {
    const data = { ...current, context: { ...current.context, ...change } };
    expect(verifier()(scope, data, rule, history)).toEqual(
      pending("rule_not_applicable"),
    );
  });

  it.each([
    { institutionId: "destination" },
    { degreeId: "other" },
    { status: "draft" },
    { validFrom: "2026-09-31" },
  ] satisfies Partial<RuleRecord>[])(
    "requires an applicable published version %o",
    (change) => {
      const candidate = { ...rule, ...change };
      const verify = verifier([{ ...entry, rule: candidate }]);
      expect(verify(scope, current, candidate, history)).toEqual(
        pending("rule_not_applicable"),
      );
    },
  );

  it.each([
    ["2026-09-30", "not_analyzed"],
    ["2026-10-01", "accredited"],
    ["2026-10-20", "accredited"],
    ["2026-10-21", "not_analyzed"],
  ])("uses inclusive rule dates on %s", (asOf, status) => {
    const result = verifier()(scope, { ...current, asOf }, rule, {
      ...history,
      asOf,
    });
    expect(result.status).toBe(status);
    if (result.status === "not_analyzed")
      expect(result.reason).toBe("rule_not_applicable");
  });

  it.each([
    null,
    { ...history, asOf: "2026-10-09" },
    { ...history, ruleIds: ["other"] },
  ])("requires a confirmed read for this ID and day %o", (read) => {
    expect(verifier()(scope, current, rule, read)).toEqual(
      pending("unverified_history"),
    );
  });

  it.each([
    ["2026-10-09", "accredited"],
    ["2026-10-10", "superseded_rule"],
    ["2026-10-13", "superseded_rule"],
  ])(
    "never revives a predecessor when the unreviewed successor expires (%s)",
    (asOf, expected) => {
      // Independent register projection. Only the predecessor has a review and a citation.
      const successor = {
        previousRuleId: rule.id,
        newRuleId: "second",
        validFrom: "2026-10-10",
        validUntil: "2026-10-12",
      };
      const { previousRuleId, newRuleId } = successor;
      const read: RuleReplacementRead = {
        ruleIds: [rule.id],
        asOf,
        replacements:
          asOf >= successor.validFrom ? [{ previousRuleId, newRuleId }] : [],
      };
      const result = verifier()(scope, { ...current, asOf }, rule, read);
      expect(
        result.status === "accredited" ? result.status : result.reason,
      ).toBe(expected);
    },
  );

  it.each([
    [{ citation: null }, "missing_citation"],
    [
      { citation: { ...citation, sourceUrl: offer().sourceUrl } },
      "citation_mismatch",
    ],
    [
      { citation: { ...citation, sourceQuote: "Otra norma." } },
      "citation_mismatch",
    ],
    [
      { citation: { ...citation, fragmentId: "exception" } },
      "incomplete_assertion",
    ],
    [{ citation: { ...citation, reviewed: false } }, "unreviewed_assertion"],
    [{ linkCitation: null }, "missing_link_citation"],
    [
      { linkCitation: { ...citation, reviewed: false } },
      "unreviewed_assertion",
    ],
  ] as const)("requires both reviewed assertions %o", (change, reason) => {
    const verify = verifier([{ ...entry, ...change }]);
    expect(verify(scope, current, rule, history)).toEqual(pending(reason));
  });

  it("checks the issuer even if the destination has the same quotation", () => {
    const verify = verifier([entry], {
      ...regulation,
      institutionId: "destination",
    });
    expect(verify(scope, current, rule, history)).toEqual(
      pending("source_institution_mismatch"),
    );
  });
});
