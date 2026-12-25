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
  it.each([null, "https://example.org/guide?email=student%40example.invalid"])(
    "locates an unpaired origin with an unusable source (%s)",
    (sourceUrl) => {
      const selection = {
        ...input,
        selectedOriginCourseIds: ["course-1", "course-5"],
        originEditions: [
          edition(1),
          {
            ...edition(5),
            institutionId: "home",
            contents: null,
            title: "",
            fieldFragmentRefs: {},
            sourceUrl,
          },
        ],
      };
      const report = offerCoverage(selection, [
        { ...first, ...simulate(selection) },
      ]);
      expect(report.placements).toEqual({ offered: 1, analyzed: 1 });
      expect(report.universities).toEqual({ offered: 1, analyzed: 1 });
      expect(report.rows[0]).toMatchObject({
        assessed: [1],
        outside: ["sin_evaluar", "unverified_total"],
        reason: null,
        gaps: {
          missingOriginSelections: [],
          unsupportedOriginCredits: [],
          unverifiedOriginCreditSources: [1],
          unverifiedDestinationCreditSources: [],
        },
      });
    },
  );

  it("explains why an invalid assessment date prevents analyzing a verified offer", () => {
    const report = offerCoverage({ ...input, asOf: "2026-02-29" }, [first]);
    expect(report.placements).toEqual({ offered: 1, analyzed: 0 });
    expect(report.universities).toEqual({ offered: 1, analyzed: 0 });
    expect(report.rows[0]).toMatchObject({
      reason: "invalid_as_of",
      assessed: [],
      exclusions: [],
    });
  });

  it("keeps all gaps alongside a verified assessment and a rule exclusion", () => {
    const origin = {
      ...edition(5),
      institutionId: "home",
      editionId: "ORIGIN",
      creditsValue: "0",
      sourceUrl: null,
    };
    const destination = {
      ...edition(6),
      editionId: "AWAY",
      creditsSystem: " ",
      sourceUrl: null,
    };
    const mixed = {
      ...input,
      selectedOriginCourseIds: ["COURSE-5", "course-1", "Missing", "missing"],
      originEditions: [edition(1), origin],
      destinationEditions: [
        { ...destination, editionId: "away " },
        edition(2),
        destination,
        { ...edition(3), languages: ["de"] },
      ],
      links: [...input.links, { ...first.offer, editionId: "away" }],
    };
    const result = offerCoverage(mixed, [
      { ...first, ...mixed, ...simulate(mixed) },
    ]);
    expect(result.placements).toEqual({ offered: 1, analyzed: 1 });
    expect(result.universities).toEqual({ offered: 1, analyzed: 1 });
    expect(result.rows[0]).toEqual({
      index: 0,
      reason: null,
      assessed: [0],
      outside: ["unverified_total"],
      exclusions: [{ edition: 3, rules: [0] }],
      gaps: {
        unverifiedDestinationEditions: [0],
        missingOriginSelections: [2, 3],
        unsupportedOriginCredits: [1],
        unsupportedDestinationCredits: [2],
        unverifiedOriginCreditSources: [],
        unverifiedDestinationCreditSources: [],
      },
    });
  });

  it("retains every ambiguous position without assigning credit issues across sides", () => {
    const duplicate = {
      ...edition(2),
      editionId: "Alias",
      creditsValue: "0",
      sourceUrl: null,
    };
    const selection = {
      ...input,
      selectedOriginCourseIds: ["", "COURSE-1", "course-1 "],
      originEditions: [{ ...edition(1), editionId: "ALIAS", sourceUrl: null }],
    };
    const result = offerCoverage(selection, [
      {
        ...first,
        destinationEditions: [
          duplicate,
          { ...duplicate, editionId: "alias", creditsValue: "6" },
          edition(3),
        ],
        links: input.links.map((link) =>
          link.editionId === edition(2).editionId
            ? { ...link, editionId: "alias" }
            : link,
        ),
      },
    ]);
    expect(result.rows[0]?.reason).toBe("no_usable_origin");
    expect(result.rows[0]?.gaps).toEqual({
      unverifiedDestinationEditions: [0, 1],
      missingOriginSelections: [1, 2],
      unsupportedOriginCredits: [],
      unsupportedDestinationCredits: [],
      unverifiedOriginCreditSources: [],
      unverifiedDestinationCreditSources: [],
    });
  });

  it("reports unusable credits even when no destination edition was supplied", () => {
    const selection = {
      ...input,
      originEditions: [{ ...edition(1), creditsValue: "invalid" }],
    };
    const result = offerCoverage(selection, [
      { ...first, destinationEditions: [] },
    ]);
    expect(result.rows[0]?.reason).toBe("no_editions");
    expect(result.rows[0]?.gaps).toEqual({
      unverifiedDestinationEditions: [],
      missingOriginSelections: [],
      unsupportedOriginCredits: [0],
      unsupportedDestinationCredits: [],
      unverifiedOriginCreditSources: [],
      unverifiedDestinationCreditSources: [],
    });
  });

  it("attributes an exclusion to the exact edition, ignoring a padded alias", () => {
    const valid = { ...edition(2), languages: ["de"] };
    const invalid = { ...valid, editionId: `${valid.editionId}\ufeff` };
    const result = offerCoverage(input, [
      { ...first, destinationEditions: [invalid, valid] },
    ]);
    expect(result.rows[0]?.exclusions).toEqual([{ edition: 1, rules: [0] }]);
    expect(result.rows[0]?.gaps.unverifiedDestinationEditions).toEqual([0]);
  });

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
    expect(result.rows[0]?.assessed).toEqual([0, 1]);
    expect(
      first.assessments[result.rows[0]?.assessed[0] ?? -1]?.blocks[0]
        ?.claims?.[0]?.quotedText,
    ).toBe("SQL joins");
    expect(result.rows[2]?.index).toBe(2);
    expect(result.rows[3]?.exclusions).toEqual([{ edition: 0, rules: [0] }]);
    expect(
      input.rules[result.rows[3]?.exclusions[0]?.rules[0] ?? -1]?.sourceQuote,
    ).toBe("Teaching language must be declared.");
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
    expect(result.rows[1]?.assessed).toEqual([]);
  });

  it("does not discard an entire offer for one excluded and one unverified edition", () => {
    const result = offerCoverage(input, [
      {
        ...first,
        destinationEditions: [{ ...edition(2), languages: ["de"] }, edition(4)],
      },
    ]);
    expect(result.rows[0]?.reason).toBe("unverified_editions");
    expect(result.rows[0]?.exclusions).toHaveLength(1);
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
    { campusId: "\u200b" },
    { campusId: "\ufff9" },
    { offerId: "\u2800" },
    { campusId: "north " },
    { offerId: "off\u200ber" },
    { destinationInstitutionId: "\u115f" },
    { academicYear: "\u3164" },
    { destinationInstitutionId: "away " },
    { sourceQuote: " " },
    { sourceQuote: "\u200b\u2060" },
    { sourceQuote: "\u3164" },
    { sourceQuote: "Contact test@example.invalid" },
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
    expect(result.rows[0]?.assessed).toEqual([0, 1]);
    expect(result.rows[0]?.outside).toEqual(["restriction", "restriction"]);
  });
  it("keeps an unjudged alternative separate from the assessed one", () => {
    const result = offerCoverage(input, [
      { ...first, assessments: first.assessments.slice(0, 1) },
    ]);
    expect(result.placements.analyzed).toBe(1);
    expect(result.rows[0]?.outside).toMatchObject(["sin_evaluar"]);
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

  it("uses only the current edition when all eligible courses were excluded", () => {
    const destinationEditions = [edition(2), edition(3)].map((e) => ({
      ...e,
      courseId: "same",
      languages: ["de"],
    }));
    const result = offerCoverage(input, [{ ...first, destinationEditions }]);
    expect(result.rows[0]).toMatchObject({
      reason: "all_excluded_by_rule",
      exclusions: [{ edition: 1, rules: [0] }],
    });
  });
  it.each(["\u200b", "\u3164", "\u115F"])(
    "does not exclude for an invisible rule or analyze on invisible links %j",
    (blank) => {
      const rules = input.rules.map((r) =>
        r.type === "language" ? { ...r, sourceQuote: blank } : r,
      );
      const destinationEditions = [{ ...edition(2), languages: ["de"] }];
      const result = offerCoverage({ ...input, rules }, [
        { ...first, destinationEditions },
      ]);
      expect(result.rows[0]?.exclusions).toEqual([]);
      expect(result.rows[0]?.reason).not.toBe("all_excluded_by_rule");
      for (const sourceQuote of [blank, "Contact test@example.invalid"]) {
        const links = input.links.map((link) => ({ ...link, sourceQuote }));
        const coverage = offerCoverage(input, [{ ...first, links }]);
        expect(coverage.rows[0]?.reason).toBe("unverified_editions");
        expect(coverage.placements.analyzed).toBe(0);
        expect(JSON.stringify(coverage)).not.toContain("example.invalid");
      }
    },
  );
  it("returns only local references, never the URLs and contents of preliminary guides", () => {
    const destinationEditions = input.destinationEditions.map((e) => ({
      ...e,
      sourceUrl: "https://example.org/?email=test%40example.invalid",
    }));
    const result = offerCoverage(input, [{ ...first, destinationEditions }]);
    expect(result.rows[0]).toMatchObject({
      reason: "no_verified_assessment",
      assessed: [],
      gaps: {
        unverifiedDestinationEditions: [],
        unsupportedDestinationCredits: [],
        unverifiedDestinationCreditSources: [0, 1],
      },
    });
    expect(result.placements).toEqual({ offered: 1, analyzed: 0 });
    expect(JSON.stringify(result)).not.toMatch(
      /example\.invalid|https|SQL|course-|10000000/,
    );
  });

  it("reports source gaps only for editions retained in the exact offer and selection", () => {
    const origin = { ...edition(1), sourceUrl: null };
    const destination = { ...edition(3), sourceUrl: null };
    const wrongCampus = { ...edition(4), sourceUrl: null };
    const wrongPeriod = {
      ...edition(5),
      sourceUrl: null,
      periodNormalized: "S2" as const,
    };
    const olderChoice = {
      ...edition(2),
      courseId: destination.courseId,
      sourceUrl: null,
    };
    const result = offerCoverage(
      {
        ...input,
        originEditions: [
          { ...origin, editionId: "0", sourceUrl: null },
          { ...origin, editionId: edition(6).editionId, institutionId: "away" },
          {
            ...origin,
            editionId: edition(7).editionId,
            academicYear: "2025-26",
          },
          {
            ...origin,
            editionId: edition(8).editionId,
            courseId: "unselected",
          },
          origin,
        ],
      },
      [
        {
          ...first,
          destinationEditions: [
            wrongCampus,
            destination,
            olderChoice,
            wrongPeriod,
          ],
          links: [
            ...first.links,
            {
              ...first.offer,
              editionId: wrongCampus.editionId,
              campusId: "south",
            },
            { ...first.offer, editionId: wrongPeriod.editionId },
          ],
          assessments: [],
        },
      ],
    );
    expect(result.rows[0]?.gaps).toMatchObject({
      missingOriginSelections: [],
      unverifiedDestinationEditions: [0, 3],
      unverifiedOriginCreditSources: [4],
      unverifiedDestinationCreditSources: [1],
    });
  });

  it("never attributes a verdict to a draft sharing the applied rule ID", () => {
    const draft = {
      ...common,
      status: "draft" as const,
      id: "language",
      type: "language" as const,
      params: { evidence: "declared_or_accredited", match: "any" } as const,
      sourceQuote: "Another language rule.",
    };
    const result = offerCoverage({ ...input, rules: [...input.rules, draft] }, [
      { ...first, destinationEditions: [{ ...edition(2), languages: ["de"] }] },
    ]);
    expect(result.rows).toEqual([]);
    expect(result.rejected).toEqual([{ index: 0, reason: "ambiguous_rules" }]);
  });
});
