import { describe, expect, it } from "vitest";
import type { SemesterInput } from "./semester";
import { common, edition, input, simulate } from "./semester-fixtures";
import { rankSemesters } from "./semester-ranking";

type Rule = SemesterInput["rules"][number];
type Conversion = NonNullable<SemesterInput["creditConversions"]>[number];

const origin = edition(1);
const fractionQuote = "Minimum semester load is 2/3 of the reference load.";
const exceptionQuote = "Equal ECTS, or up to 3 ECTS difference in final year.";
const toleranceQuote = "Up to 2 ECTS difference per block.";
const minCreditsQuote = "Minimum semester load is 6 ECTS.";

const publicConversion: Conversion = {
  fromSystem: "CP",
  toSystem: "ECTS",
  numerator: "2",
  denominator: "1",
  sourceQuote: "1 CP equals 2 ECTS.",
  sourceUrl: "https://example.org/conversion",
};

const withCreditRule = (
  rule: Rule,
  extraRules: readonly Rule[] = [],
): Rule[] => [
  ...input.rules.filter((r) => r.type !== "block_credits"),
  rule,
  ...extraRules,
];

const verdict = (
  ruleId: string,
  type: "block_credits" | "minimum_load",
  status: "cumple" | "no_cumple" | "no_se_puede_comprobar",
  sourceQuote: string,
  reason?: string,
) => ({
  ruleId,
  type,
  verdict: status,
  ...(reason ? { reason } : {}),
  sourceQuote,
  sourceUrl: common.sourceUrl,
});

const rankedDest = (
  editionId: string,
  recommended: string,
  extra: string | null,
  extraFields: Record<string, unknown> = {},
) => ({
  recommended,
  extra,
  combination: { destinations: [{ editionId }] },
  ...extraFields,
});

function evaluate(overrides: Partial<SemesterInput>) {
  const selection: SemesterInput = { ...input, ...overrides };
  const { fragments, assessments } = simulate(selection);
  return rankSemesters(selection, fragments, assessments);
}

const conversionRules: Rule[] = withCreditRule(
  {
    ...common,
    id: "credits",
    type: "block_credits",
    params: { system: "ECTS", tolerance: "2" },
    sourceQuote: toleranceQuote,
  },
  [
    {
      ...common,
      id: "minimum-load",
      type: "minimum_load",
      params: { mode: "credits", system: "ECTS", minimum: "6" },
      sourceQuote: minCreditsQuote,
    },
  ],
);

describe("M7-02 relative constraints and credit conversions", () => {
  it("checks fractional minimum_load with referenceLoad and keeps options ranked without it", () => {
    const light = edition(2);
    const sufficient = { ...edition(3), creditsValue: "9" };
    const rules = withCreditRule(
      {
        ...common,
        id: "credits",
        type: "block_credits",
        params: { system: "ECTS", tolerance: "3" },
        sourceQuote: "Up to 3 ECTS difference per block.",
      },
      [
        {
          ...common,
          id: "minimum-load",
          type: "minimum_load",
          params: { mode: "fraction", numerator: "2", denominator: "3" },
          sourceQuote: fractionQuote,
        },
      ],
    );

    const withRef = evaluate({
      destinationEditions: [light, sufficient],
      rules,
      referenceLoad: { amount: "12", system: "ECTS" },
    });
    expect(withRef.qualityMetric).toBeNull();
    expect(withRef.groups).toMatchObject([
      [
        rankedDest(sufficient.editionId, "6", "3", {
          doubts: 0,
          evaluation: {
            analysisRuleVerdicts: [
              verdict("minimum-load", "minimum_load", "cumple", fractionQuote),
            ],
          },
        }),
      ],
    ]);
    expect(withRef.outside).toMatchObject([
      {
        reason: "restriction",
        combination: { destinations: [{ editionId: light.editionId }] },
        evaluation: {
          analysisRuleVerdicts: [
            verdict("minimum-load", "minimum_load", "no_cumple", fractionQuote),
          ],
          analysisDoubts: [
            { code: "minimum_load_not_met", sourceUrl: common.sourceUrl },
          ],
        },
      },
    ]);

    const withoutRef = evaluate({
      destinationEditions: [light, sufficient],
      rules,
    });
    expect(withoutRef.outside).toEqual([]);
    expect(withoutRef.groups).toMatchObject([
      [rankedDest(light.editionId, "6", "0", { doubts: 1 })],
      [rankedDest(sufficient.editionId, "6", "3", { doubts: 1 })],
    ]);
    for (const entry of withoutRef.groups.flat()) {
      expect(entry.evaluation.analysisRuleVerdicts).toEqual([
        verdict(
          "minimum-load",
          "minimum_load",
          "no_se_puede_comprobar",
          fractionQuote,
          "missing_data",
        ),
      ]);
      expect(entry.evaluation.analysisDoubts).toMatchObject([
        { code: "minimum_load_not_verifiable", sourceUrl: common.sourceUrl },
      ]);
    }
  });

  it("applies block_credits exception only when its condition is accredited", () => {
    const exact = edition(2);
    const wider = { ...edition(3), creditsValue: "9" };
    const rules = withCreditRule({
      ...common,
      id: "credits",
      type: "block_credits",
      params: {
        system: "ECTS",
        tolerance: "0",
        exception: { condition: "final_year", tolerance: "3" },
      },
      sourceQuote: exceptionQuote,
    });

    const met = evaluate({
      destinationEditions: [exact, wider],
      rules,
      conditions: { final_year: true },
    });
    expect(met.outside).toEqual([]);
    expect(met.groups).toMatchObject([
      [rankedDest(exact.editionId, "6", "0")],
      [
        rankedDest(wider.editionId, "6", "3", {
          evaluation: { blocks: [{ status: "recomendada" }] },
        }),
      ],
    ]);
    expect(
      met.groups[1]?.[0]?.evaluation.blocks[0]?.ruleVerdicts,
    ).toContainEqual(
      verdict(
        "credits",
        "block_credits",
        "cumple",
        exceptionQuote,
        "exception_met",
      ),
    );

    const denied = evaluate({
      destinationEditions: [exact, wider],
      rules,
      conditions: { final_year: false },
    });
    expect(denied.groups).toMatchObject([
      [rankedDest(exact.editionId, "6", "0")],
    ]);
    expect(denied.outside).toMatchObject([
      {
        reason: "restriction",
        combination: { destinations: [{ editionId: wider.editionId }] },
      },
    ]);
    expect(
      denied.outside[0]?.evaluation?.blocks[0]?.ruleVerdicts,
    ).toContainEqual(
      verdict("credits", "block_credits", "no_cumple", exceptionQuote),
    );

    for (const conditions of [undefined, { final_year: null }]) {
      const unknown = evaluate({
        destinationEditions: [exact, wider],
        rules,
        conditions,
      });
      expect(unknown.outside).toEqual([]);
      expect(unknown.groups).toMatchObject([
        [rankedDest(exact.editionId, "6", "0")],
        [
          rankedDest(wider.editionId, "0", "3", {
            evaluation: { blocks: [{ status: "condicional" }] },
          }),
        ],
      ]);
      expect(
        unknown.groups[1]?.[0]?.evaluation.blocks[0]?.ruleVerdicts,
      ).toContainEqual(
        verdict(
          "credits",
          "block_credits",
          "no_se_puede_comprobar",
          exceptionQuote,
          "condition_unknown",
        ),
      );
    }
  });

  it("uses a public-URL credit conversion for constraints without breaking extra-load ties", () => {
    const exact = { ...edition(2), creditsValue: "3", creditsSystem: "CP" };
    const heavier = { ...edition(3), creditsValue: "4", creditsSystem: "CP" };

    const tied = evaluate({
      destinationEditions: [exact, heavier],
      rules: conversionRules,
      creditConversions: [publicConversion],
    });
    expect(tied.qualityMetric).toBeNull();
    expect(tied.outside).toEqual([]);
    expect(tied.groups).toHaveLength(1);
    expect(tied.groups[0]).toHaveLength(2);
    expect(tied.differingOriginEditionIds).toEqual([[origin.editionId]]);
    expect(
      tied.groups[0]
        ?.map((entry) => entry.combination.destinations[0]?.editionId)
        .sort(),
    ).toEqual([exact.editionId, heavier.editionId].sort());
    for (const entry of tied.groups[0] ?? []) {
      expect(entry).toMatchObject({
        recommended: "6",
        doubts: 0,
        extra: null,
        evaluation: {
          analysisRuleVerdicts: [
            verdict("minimum-load", "minimum_load", "cumple", minCreditsQuote),
          ],
          blocks: [{ status: "recomendada" }],
        },
      });
      expect(entry.evaluation.blocks[0]?.ruleVerdicts).toContainEqual(
        verdict("credits", "block_credits", "cumple", toleranceQuote),
      );
    }

    const tooLight = { ...edition(2), creditsValue: "1", creditsSystem: "CP" };
    const compliant = { ...edition(3), creditsValue: "3", creditsSystem: "CP" };
    const filtered = evaluate({
      destinationEditions: [tooLight, compliant],
      rules: conversionRules,
      creditConversions: [publicConversion],
    });
    expect(filtered.groups).toMatchObject([
      [rankedDest(compliant.editionId, "6", null, { doubts: 0 })],
    ]);
    expect(filtered.outside).toMatchObject([
      {
        reason: "restriction",
        combination: { destinations: [{ editionId: tooLight.editionId }] },
        evaluation: {
          analysisRuleVerdicts: [
            verdict(
              "minimum-load",
              "minimum_load",
              "no_cumple",
              minCreditsQuote,
            ),
          ],
        },
      },
    ]);
    expect(
      filtered.outside[0]?.evaluation?.blocks[0]?.ruleVerdicts,
    ).toContainEqual(
      verdict("credits", "block_credits", "no_cumple", toleranceQuote),
    );
  });

  it.each([
    {
      label: "private URL",
      patch: { sourceUrl: "http://127.0.0.1/conversion" },
    },
    {
      label: "email query URL",
      patch: {
        sourceUrl: "https://example.org/conversion?email=student%40example.org",
      },
    },
    {
      label: "URL with surrounding spaces",
      patch: { sourceUrl: " https://example.org/conversion " },
    },
    { label: "U+200B quote", patch: { sourceQuote: "\u200B" } },
    { label: "U+3164 quote", patch: { sourceQuote: "\u3164" } },
    {
      label: "email quote",
      patch: { sourceQuote: "Contact student@example.org." },
    },
  ])("ignores a conversion with unusable evidence ($label)", ({ patch }) => {
    const tooLight = { ...edition(2), creditsValue: "1", creditsSystem: "CP" };
    const exact = { ...edition(3), creditsValue: "3", creditsSystem: "CP" };
    const res = evaluate({
      destinationEditions: [tooLight, exact],
      rules: conversionRules,
      creditConversions: [{ ...publicConversion, ...patch }],
    });

    expect(res.outside).toEqual([]);
    expect(res.groups).toHaveLength(1);
    expect(res.groups[0]).toHaveLength(2);
    expect(res.differingOriginEditionIds).toEqual([[origin.editionId]]);
    for (const entry of res.groups[0] ?? []) {
      expect(entry).toMatchObject({
        recommended: "0",
        doubts: 2,
        extra: null,
        evaluation: {
          analysisRuleVerdicts: [
            verdict(
              "minimum-load",
              "minimum_load",
              "no_se_puede_comprobar",
              minCreditsQuote,
              "missing_conversion",
            ),
          ],
          analysisDoubts: [
            {
              code: "minimum_load_not_verifiable",
              sourceUrl: common.sourceUrl,
            },
          ],
          blocks: [{ status: "condicional" }],
        },
      });
      expect(entry.evaluation.blocks[0]?.ruleVerdicts).toContainEqual(
        verdict(
          "credits",
          "block_credits",
          "no_se_puede_comprobar",
          toleranceQuote,
          "missing_conversion",
        ),
      );
      expect(entry.evaluation.blocks[0]?.doubts).toMatchObject([
        {
          code: "rule_block_credits_not_verifiable",
          sourceUrl: common.sourceUrl,
        },
      ]);
    }
  });
});
