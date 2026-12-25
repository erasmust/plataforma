import { describe, expect, it } from "vitest";
import { type OfferCase, offerCoverage } from "./offer-coverage";
import { common, edition, input, simulate } from "./semester-fixtures";

const first: OfferCase = {
  offer: {
    ...input.placement,
    period: "S1",
    sourceUrl: "https://example.org/offer",
    sourceQuote: "SQL at North in S1.",
  },
  links: input.links,
  destinationEditions: input.destinationEditions,
  ...simulate(),
};

describe("M7-01 coverage of supplied offers", () => {
  it("counts universities separately and preserves sources for offers without a judgment", () => {
    const second = {
      ...first,
      offer: {
        ...first.offer,
        offerId: "other",
        campusId: "south",
        sourceQuote: "Other offer, South.",
      },
    };
    const missing = {
      ...first,
      offer: {
        ...first.offer,
        destinationInstitutionId: "empty",
        sourceQuote: "Empty, North.",
      },
      destinationEditions: [],
      links: [],
    };
    const excluded = {
      ...first,
      offer: {
        ...first.offer,
        destinationInstitutionId: "third",
        sourceQuote: "Third, North.",
      },
      destinationEditions: [
        { ...edition(2), institutionId: "third", languages: ["de"] },
      ],
      links: input.links.map((link) => ({
        ...link,
        destinationInstitutionId: "third",
      })),
    };
    const result = offerCoverage(input, [first, second, missing, excluded]);
    expect(result.placements).toEqual({ offered: 4, analyzed: 1 });
    expect(result.universities).toEqual({ offered: 3, analyzed: 1 });
    expect(result.rows.map((row) => row.reason)).toEqual([
      null,
      "unverified_editions",
      "no_editions",
      "all_excluded_by_rule",
    ]);
    expect(result.rows[0]?.result.groups.flat()).toHaveLength(2);
    expect(
      result.rows[0]?.result.groups[0]?.[0]?.evaluation.blocks[0]?.claims[0]
        ?.quotedText,
    ).toBe("SQL joins");
    expect(result.rows[2]?.offer).toEqual(missing.offer);
    expect(result.rows[3]?.result.rehearsal.excludedByRule).toMatchObject([
      {
        links: [excluded.links[0]],
        languageVerdicts: [
          {
            verdict: "no_cumple",
            sourceQuote: "Teaching language must be declared.",
          },
        ],
      },
    ]);
  });

  it.each([
    { offerId: "other" },
    { campusId: "other" },
    { period: "S2" as const },
    { academicYear: "2027-28" },
    { destinationInstitutionId: "other" },
  ])("does not transfer judgments across %j", (change) => {
    const other = {
      ...first,
      offer: { ...first.offer, ...change },
      links: first.links.map((link) => ({ ...link, ...change })),
    };
    const result = offerCoverage(input, [first, other]);
    expect(result.placements).toEqual({ offered: 2, analyzed: 1 });
    expect(result.rows[1]?.reason).not.toBeNull();
    expect(result.rows[1]?.result.groups).toEqual([]);
  });

  it("does not discard an entire offer for one excluded and one unverified edition", () => {
    const result = offerCoverage(input, [
      {
        ...first,
        destinationEditions: [{ ...edition(2), languages: ["de"] }, edition(4)],
      },
    ]);
    expect(result.rows[0]?.reason).toBe("unverified_editions");
    expect(result.rows[0]?.result.rehearsal.excludedByRule).toHaveLength(1);
  });

  it("rejects repeated scopes without picking the most favorable result", () => {
    const result = offerCoverage(input, [first, { ...first, assessments: [] }]);
    expect(result.rejected).toEqual(
      [0, 1].map((index) => ({ index, reason: "ambiguous_offer" })),
    );
    expect(result.placements).toEqual({ offered: 0, analyzed: 0 });
    expect(result.universities).toEqual({ offered: 0, analyzed: 0 });
  });

  it.each([
    { campusId: " " },
    { destinationInstitutionId: "away " },
    { sourceQuote: " " },
    { sourceUrl: "https://example.org/?email=test%40example.org" },
    { sourceUrl: "http://localhost/offer" },
  ])("excludes unsupported scopes from both counts and output %j", (change) => {
    const result = offerCoverage(input, [
      { ...first, offer: { ...first.offer, ...change } },
    ]);
    expect(result.rows).toEqual([]);
    expect(result.universities.offered).toBe(0);
    expect(result.rejected).toEqual([{ index: 0, reason: "unverified_offer" }]);
  });

  it("counts a sourced assessment even if a rule prevents ranking it", () => {
    const restricted = {
      ...input,
      rules: [
        ...input.rules,
        {
          ...common,
          id: "minimum-load",
          type: "minimum_load" as const,
          params: { mode: "credits" as const, system: "ECTS", minimum: "12" },
          sourceQuote: "Minimum semester load is 12 ECTS.",
        },
      ],
    };
    const result = offerCoverage(restricted, [
      { ...first, ...simulate(restricted) },
    ]);
    expect(result.placements.analyzed).toBe(1);
    expect(result.rows[0]?.result.groups).toEqual([]);
    expect(
      result.rows[0]?.result.outside.map((option) => option.reason),
    ).toEqual(["restriction", "restriction"]);
  });
  it("keeps an unjudged alternative separate from the assessed one", () => {
    const result = offerCoverage(input, [
      { ...first, assessments: first.assessments.slice(0, 1) },
    ]);
    expect(result.placements.analyzed).toBe(1);
    expect(result.rows[0]?.result.outside).toMatchObject([
      { reason: "sin_evaluar" },
    ]);
  });
  it("never counts candidates, duplicate judgments or missing citations as analysis", () => {
    for (const change of [
      { assessments: [] },
      { assessments: [...first.assessments, ...first.assessments] },
      { fragments: [] },
    ]) {
      const result = offerCoverage(input, [{ ...first, ...change }]);
      expect(result.placements.analyzed).toBe(0);
      expect(result.rows[0]?.reason).toBe("no_verified_assessment");
    }
  });
});
