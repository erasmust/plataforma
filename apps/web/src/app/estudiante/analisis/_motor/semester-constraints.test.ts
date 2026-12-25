import { containsForbiddenAcademicTerm } from "@ea/engine";
import { describe, expect, it } from "vitest";
import type { SemesterInput } from "./semester";
import { common, edition, input, simulate } from "./semester-fixtures";
import { rankSemesters } from "./semester-ranking";

type Rule = SemesterInput["rules"][number];
type RulePatch =
  { validUntil: string } | { sourceQuote: string } | { sourceUrl: string };
type Doubt = { code: string; message: string; sourceUrl?: string | null };

const langQuote = "Teaching language must be declared.";
const ruleIds = {
  block_credits: "credits",
  minimum_load: "minimum-load",
  language: "language",
} as const;

const verdict = (
  type: keyof typeof ruleIds,
  status: "cumple" | "no_cumple" | "no_se_puede_comprobar",
  sourceQuote: string | null,
  reason?: string,
) => ({
  ruleId: sourceQuote ? ruleIds[type] : null,
  type,
  verdict: status,
  ...(reason ? { reason } : {}),
  sourceQuote,
  sourceUrl: sourceQuote ? common.sourceUrl : null,
});

const unknownLang = verdict(
  "language",
  "no_se_puede_comprobar",
  langQuote,
  "missing_data",
);
const unverifiable = (type: keyof typeof ruleIds) =>
  verdict(type, "no_se_puede_comprobar", null, "no_applicable_sourced_rule");

const ranked = (
  editionId: string,
  recommended: string,
  status?: "recomendada" | "condicional",
) => ({
  recommended,
  combination: { destinations: [{ editionId }] },
  ...(status ? { evaluation: { blocks: [{ status }] } } : {}),
});

const restricted = (editionId: string) => ({
  reason: "restriction",
  combination: { destinations: [{ editionId }] },
});

const minLoad = (minimum: string) => ({
  ...common,
  id: "minimum-load",
  type: "minimum_load" as const,
  params: { mode: "credits" as const, system: "ECTS", minimum },
  sourceQuote: `Minimum semester load is ${minimum} ECTS.`,
});

const patchRule = (
  type: "block_credits" | "language",
  patch: RulePatch,
): Rule[] =>
  input.rules.map((r) =>
    type === "block_credits" && r.type === "block_credits"
      ? { ...r, ...patch }
      : type === "language" && r.type === "language"
        ? { ...r, ...patch }
        : r,
  );

function evaluate(overrides: Partial<SemesterInput>) {
  const selection: SemesterInput = { ...input, ...overrides };
  const { fragments, assessments } = simulate(selection);
  return rankSemesters(selection, fragments, assessments);
}

function expectDoubt(doubts: readonly Doubt[] | undefined, code: string) {
  const doubt = doubts?.find((d) => d.code === code);
  expect(doubt).toMatchObject({ code, sourceUrl: common.sourceUrl });
  expect(doubt?.message.trim().length).toBeGreaterThan(0);
  expect(containsForbiddenAcademicTerm(doubt?.message ?? "")).toBe(false);
}

describe("M7-02 semester constraints", () => {
  it("moves block_credits violations to outside with cited verdict and reason while ranking compliant alternatives", () => {
    const tooSmall = { ...edition(2), creditsValue: "3" };
    const matching = edition(3);
    const res = evaluate({ destinationEditions: [tooSmall, matching] });
    expect(res.groups).toMatchObject([
      [{ ...ranked(matching.editionId, "6", "recomendada"), extra: "0" }],
    ]);
    expect(res.outside).toMatchObject([restricted(tooSmall.editionId)]);
    const block = res.outside[0]?.evaluation?.blocks[0];
    expect(block?.ruleVerdicts).toContainEqual(
      verdict("block_credits", "no_cumple", "Equal ECTS."),
    );
    expectDoubt(block?.doubts, "rule_block_credits_not_met");
  });

  it("moves minimum_load violations to outside with cited verdict and reason even with lower extra load", () => {
    const light = edition(2);
    const sufficient = { ...edition(3), creditsValue: "9" };
    const loadRule = minLoad("9");
    const res = evaluate({
      destinationEditions: [light, sufficient],
      rules: [
        ...input.rules.filter((r) => r.type !== "block_credits"),
        {
          ...common,
          id: "credits",
          type: "block_credits" as const,
          params: { system: "ECTS", tolerance: "3" },
          sourceQuote: "Up to 3 ECTS difference per block.",
        },
        loadRule,
      ],
    });
    expect(res.groups).toMatchObject([
      [{ ...ranked(sufficient.editionId, "6"), extra: "3", doubts: 0 }],
    ]);
    expect(res.groups[0]?.[0]?.evaluation.analysisRuleVerdicts).toEqual([
      verdict("minimum_load", "cumple", loadRule.sourceQuote),
    ]);
    expect(res.outside).toMatchObject([restricted(light.editionId)]);
    const rejected = res.outside[0]?.evaluation;
    expect(rejected?.analysisRuleVerdicts).toEqual([
      verdict("minimum_load", "no_cumple", loadRule.sourceQuote),
    ]);
    expectDoubt(rejected?.analysisDoubts, "minimum_load_not_met");
  });

  it("excludes incompatible languages in rehearsal.excludedByRule and keeps unknown language conditional with zero recommended credits", () => {
    const incompatible = { ...edition(2), languages: ["fr"] };
    const unknown = { ...edition(3), languages: [] };
    const compatible = { ...edition(4), languages: ["en"] };
    const dests = [incompatible, unknown, compatible];
    const res = evaluate({
      destinationEditions: dests,
      links: dests.map(({ editionId }) => ({
        ...input.placement,
        editionId,
        period: "S1" as const,
        sourceQuote: "SQL at North in S1.",
        sourceUrl: "https://example.org/offer",
      })),
    });
    expect(res.rehearsal).toMatchObject({
      excludedByRuleIds: [incompatible.editionId],
      excludedByRule: [
        {
          editionId: incompatible.editionId,
          code: incompatible.code,
          links: [{ editionId: incompatible.editionId }],
          languageVerdicts: [verdict("language", "no_cumple", langQuote)],
        },
      ],
    });
    expect(res.outside).toEqual([]);
    expect(res.groups).toMatchObject([
      [ranked(compatible.editionId, "6", "recomendada")],
      [ranked(unknown.editionId, "0", "condicional")],
    ]);
    const unknownBlock = res.groups[1]?.[0]?.evaluation.blocks[0];
    expect(unknownBlock?.ruleVerdicts).toContainEqual(unknownLang);
    expectDoubt(unknownBlock?.doubts, "rule_language_not_verifiable");
  });

  it("does not add recommended credits for an unknown-language conditional block inside a multi-block semester", () => {
    const compilers = {
      title: "Compilers",
      contents: "Lexing, parsing and SQL joins.",
    };
    const originA = edition(1);
    const originB = { ...edition(4), institutionId: "home", ...compilers };
    const unknownDest = { ...edition(3), ...compilers, languages: [] };
    const res = evaluate({
      selectedOriginCourseIds: [originA.courseId, originB.courseId],
      originEditions: [originA, originB],
      destinationEditions: [edition(2), unknownDest],
    });
    expect(res.selectedTotal).toEqual({ total: "12", system: "ECTS" });
    expect(res.outside).toEqual([]);
    expect(res.groups).toMatchObject([
      [{ recommended: "6" }],
      [ranked(unknownDest.editionId, "0", "condicional")],
    ]);
    const full = res.groups[0]?.[0];
    const blocks = full?.evaluation.blocks ?? [];
    expect(full?.combination.blocks).toHaveLength(2);
    expect(blocks.map((b) => b.status).sort()).toEqual([
      "condicional",
      "recomendada",
    ]);
    expect(blocks.find((b) => b.status === "condicional")).toMatchObject({
      destinationCourseEditionIds: [unknownDest.editionId],
      ruleVerdicts: expect.arrayContaining([unknownLang]),
    });
  });

  it.each<{ label: string; patch: RulePatch }>([
    { label: "expired before asOf", patch: { validUntil: "2026-08-31" } },
    { label: "missing a literal source quote", patch: { sourceQuote: "   " } },
    {
      label: "using a non-public source URL",
      patch: { sourceUrl: "http://127.0.0.1/rules" },
    },
  ])(
    "does not accredit a block_credits, minimum_load, or language veto when the rule is $label",
    ({ patch }) => {
      const checkBlock = (
        type: "block_credits" | "language",
        dest: ReturnType<typeof edition>,
      ) => {
        const res = evaluate({
          destinationEditions: [dest],
          rules: patchRule(type, patch),
        });
        expect(res.rehearsal.excludedByRule).toEqual([]);
        expect(res.outside).toEqual([]);
        expect(res.groups).toMatchObject([
          [ranked(dest.editionId, "0", "condicional")],
        ]);
        expect(
          res.groups[0]?.[0]?.evaluation.blocks[0]?.ruleVerdicts,
        ).toContainEqual(unverifiable(type));
      };
      checkBlock("block_credits", { ...edition(2), creditsValue: "3" });
      checkBlock("language", { ...edition(2), languages: ["fr"] });

      const load = evaluate({
        destinationEditions: [edition(2)],
        rules: [...input.rules, { ...minLoad("18"), ...patch }],
      });
      expect(load.outside).toEqual([]);
      expect(load.groups).toMatchObject([[{ recommended: "6" }]]);
      expect(load.groups[0]?.[0]?.evaluation).toMatchObject({
        analysisRuleVerdicts: [unverifiable("minimum_load")],
        analysisDoubts: [{ code: "minimum_load_not_verifiable" }],
      });
    },
  );
});
