import { describe, expect, it } from "vitest";
import { offerCoverage } from "./offer-coverage";
import { rehearseSemester, type SemesterInput } from "./semester";
import { common, edition, input, simulate } from "./semester-fixtures";
import { rankSemesters } from "./semester-ranking";

const evidence = simulate();
const offer = {
  ...input.placement,
  period: input.mobilityPeriod,
  sourceUrl: "https://example.org/offer",
  sourceQuote: "SQL at North in S1.",
};
function coverage(selection: SemesterInput) {
  return offerCoverage(selection, [
    {
      ...evidence,
      offer,
      destinationEditions: selection.destinationEditions,
      links: selection.links,
    },
  ]);
}

describe("semester eligibility", () => {
  const restricted: SemesterInput = {
    ...input,
    rules: [
      ...input.rules,
      {
        ...common,
        id: "load",
        type: "minimum_load",
        params: { mode: "credits", system: "ECTS", minimum: "12" },
        sourceQuote: "Minimum semester load is 12 ECTS.",
      },
    ],
  };
  it.each([
    "invalid",
    "2026-02-29",
    "2026-04-31",
    " 2026-09-10",
    "2026-09-10T00:00:00Z",
  ])("blocks assessment reuse for %s", (asOf) => {
    const selection = { ...restricted, asOf };
    const result = rankSemesters(
      selection,
      evidence.fragments,
      evidence.assessments,
    );
    expect(result.rehearsal.initial).toBeNull();
    expect(result.rehearsal).toMatchObject({
      invalidAsOf: true,
      alternatives: [],
      candidates: [],
      excludedByRule: [],
    });
    expect(result.groups).toEqual([]);
    expect(result.outside).toEqual([]);
    const report = coverage(selection);
    expect(report.placements.analyzed).toBe(0);
    expect(report.rows).toMatchObject([
      { index: 0, reason: "invalid_as_of", assessed: [], outside: [] },
    ]);
  });

  it("applies the minimum to both options on a real leap day", () => {
    const selection = { ...restricted, asOf: "2028-02-29" };
    expect(coverage(selection).rows[0]).toMatchObject({
      assessed: [0, 1],
      outside: ["restriction", "restriction"],
    });
    expect(rehearseSemester(selection).invalidAsOf).toBe(false);
  });

  const unsupported = { ...edition(2), creditsValue: "6.0000000000000000001" };
  it.each(["language", "period"])(
    "keeps the %s exclusion and its original references alongside the credit issue",
    (type) => {
      const destination = {
        ...unsupported,
        languages: type === "language" ? ["fr"] : ["en"],
      };
      const selection = {
        ...input,
        destinationEditions: [destination],
        rules: input.rules.map((rule) =>
          rule.type === "period" && type === "period"
            ? { ...rule, params: { compatible: { S1: ["S2" as const] } } }
            : rule,
        ),
      };
      const ruleIndex = selection.rules.findIndex((rule) => rule.type === type);
      const result = rehearseSemester(selection);
      expect(result).toMatchObject({
        initial: null,
        alternatives: [],
        candidates: [],
        creditIssues: [
          {
            editionId: destination.editionId,
            code: "unsupported_credit_precision",
          },
        ],
        excludedByRuleIds: [destination.editionId],
        excludedByRule: [
          {
            editionId: destination.editionId,
            links: [input.links[0]],
            [`${type}Verdicts`]: [
              {
                ruleId: type,
                verdict: "no_cumple",
                sourceUrl: common.sourceUrl,
                sourceQuote: selection.rules[ruleIndex]?.sourceQuote,
              },
            ],
          },
        ],
      });
      expect(coverage(selection).rows[0]).toMatchObject({
        reason: "all_excluded_by_rule",
        exclusions: [{ edition: 0, rules: [ruleIndex] }],
        gaps: { unsupportedDestinationCredits: [0] },
        assessed: [],
      });
    },
  );

  it.each([1, 2])(
    "keeps unsupported editions outside the D30 corpus at topK=%i",
    (topK) => {
      const link = (n: number) => ({
        ...offer,
        editionId: edition(n).editionId,
      });
      const other = { ...edition(4), contents: "SQL queries." };
      const baseline = {
        ...input,
        topK,
        destinationEditions: [edition(3), other],
        links: [...input.links, link(4)],
      };
      const selection = {
        ...baseline,
        destinationEditions: [
          edition(3),
          { ...unsupported, languages: ["fr"] },
          other,
          { ...edition(5), creditsValue: "0", languages: [] },
        ],
        links: [...baseline.links, link(5)],
      };
      const result = rehearseSemester(selection);
      const expected = rehearseSemester(baseline);
      expect(result.candidates).toHaveLength(topK);
      expect(result.candidates).toEqual(expected.candidates);
      expect(result.initial).toEqual(expected.initial);
      expect(result.alternatives).toEqual(expected.alternatives);
      expect(coverage(selection).rows[0]).toMatchObject({
        exclusions: [{ edition: 1, rules: [0] }],
        gaps: { unsupportedDestinationCredits: [1, 3] },
      });
    },
  );
});
