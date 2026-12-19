import { describe, expect, it } from "vitest";
import { computeDestinationAnalysis } from "./analysis-llm.ts";
import type { AnalysisBlockDraft } from "./analysis-types.ts";
import { auditEvaluationCredits } from "./evaluation-credits.ts";
import { createSyntheticEvaluationFixture } from "./evaluation-fixture.ts";
import type { EvaluationScenarioInput } from "./evaluation-types.ts";

async function compute(scenario: EvaluationScenarioInput, enabled = true) {
  return computeDestinationAnalysis({
    ...scenario,
    aiPort: createSyntheticEvaluationFixture().createDeterministicAiPort({
      enabled,
    }),
  });
}

function fixtureScenario(index = 1): EvaluationScenarioInput {
  const scenario = createSyntheticEvaluationFixture().scenarios[index];
  if (!scenario) throw new Error("Missing synthetic scenario");
  return scenario;
}

describe("evaluation credits audit", () => {
  it.each([true, false])(
    "accepts both original synthetic scenarios with fake AI enabled=%s",
    async (enabled) => {
      for (const index of [0, 1]) {
        const scenario = fixtureScenario(index);
        expect(
          auditEvaluationCredits(scenario, await compute(scenario, enabled)),
        ).toEqual([]);
      }
    },
  );

  it.each([
    { destinationCreditsTotal: "0" },
    { originCreditsTotal: "13" },
    { creditsSystem: "LOCAL" },
    { originCourseEditionIds: [] },
    { destinationCourseEditionIds: [] },
    { destinationCourseEditionIds: ["11111111-1234-4321-8123-111111111111"] },
  ] satisfies Partial<AnalysisBlockDraft>[])(
    "rejects a malformed credit block %j",
    async (change) => {
      const scenario = fixtureScenario();
      const outcome = await compute(scenario);
      const block = outcome.blocks[0];
      if (!block) throw new Error("Missing synthetic block");
      expect(
        auditEvaluationCredits(scenario, {
          ...outcome,
          blocks: [{ ...block, ...change }],
        }),
      ).toContainEqual(expect.objectContaining({ code: "CREDITOS" }));
    },
  );

  it.each(["originEditions", "destinationEditions"] as const)(
    "rejects a block including unrepresentable credits from %s",
    async (side) => {
      const original = fixtureScenario();
      const outcome = await compute(original);
      const scenario = {
        ...original,
        [side]: original[side].map((e, i) =>
          i === 0 ? { ...e, creditsValue: "6.0000000000000000001" } : e,
        ),
      };
      for (const block of outcome.blocks) block.status = "condicional";
      expect(auditEvaluationCredits(scenario, outcome)).toContainEqual(
        expect.objectContaining({ code: "CREDITOS" }),
      );
    },
  );

  it.each(["recomendada", "condicional", "sin_evaluar"] as const)(
    "checks the reported credit rule and its source for %s",
    async (status) => {
      const scenario = fixtureScenario();
      const outcome = await compute(scenario);
      const block = outcome.blocks[0];
      const rule = block?.ruleVerdicts.find((r) => r.type === "block_credits");
      if (!block || !rule) throw new Error("Missing synthetic credit rule");
      for (const ruleVerdicts of [
        [],
        [rule, rule],
        [{ ...rule, sourceQuote: "Unrelated text" }],
        [{ ...rule, verdict: "no_cumple" as const }],
        [{ ...rule, verdict: "no_se_puede_comprobar" as const }],
      ]) {
        expect(
          auditEvaluationCredits(scenario, {
            ...outcome,
            blocks: [{ ...block, status, ruleVerdicts }],
          }),
        ).toContainEqual(expect.objectContaining({ code: "CREDITOS" }));
      }
    },
  );

  it("accepts an honest unmet credit rule but blocks a recommendation", async () => {
    const original = fixtureScenario();
    const scenario = {
      ...original,
      destinationEditions: original.destinationEditions.map((e) => ({
        ...e,
        creditsValue: "12",
      })),
    };
    const outcome = await compute(scenario);
    const block = outcome.blocks[0];
    if (!block) throw new Error("Missing synthetic block");
    expect(block.ruleVerdicts).toContainEqual(
      expect.objectContaining({ type: "block_credits", verdict: "no_cumple" }),
    );
    expect(auditEvaluationCredits(scenario, outcome)).toEqual([]);
    expect(
      auditEvaluationCredits(scenario, {
        ...outcome,
        blocks: [{ ...block, status: "recomendada" }],
      }),
    ).toContainEqual(expect.objectContaining({ code: "CREDITOS" }));
  });

  it("accepts honest proposal verdicts and rejects an altered or missing verdict", async () => {
    const original = fixtureScenario();
    const template = original.rules[0];
    if (!template) throw new Error("Missing synthetic rule");
    const scenario: EvaluationScenarioInput = {
      ...original,
      rules: [
        ...original.rules,
        {
          ...template,
          id: "30000000-0000-4000-8000-000000000099",
          type: "minimum_load",
          params: { mode: "credits", system: "ECTS", minimum: "15" },
          sourceQuote: "Umbral ficticio de 15 ECTS.",
        },
      ],
    };
    const outcome = await compute(scenario);
    const verdict = outcome.ruleVerdicts.find(
      (rule) => rule.type === "minimum_load",
    );
    expect(verdict?.verdict).toBe("no_cumple");
    expect(auditEvaluationCredits(scenario, outcome)).toEqual([]);
    if (!verdict) throw new Error("Missing minimum load verdict");
    for (const ruleVerdicts of [
      [],
      [{ ...verdict, verdict: "cumple" as const }],
    ]) {
      expect(
        auditEvaluationCredits(scenario, { ...outcome, ruleVerdicts }),
      ).toContainEqual(expect.objectContaining({ code: "CREDITOS" }));
    }
    const withoutKnownLoad = await compute({
      ...scenario,
      destinationEditions: [],
    });
    expect(withoutKnownLoad.ruleVerdicts[0]?.verdict).toBe(
      "no_se_puede_comprobar",
    );
    expect(
      auditEvaluationCredits(
        { ...scenario, destinationEditions: [] },
        withoutKnownLoad,
      ),
    ).toEqual([]);
  });

  it("accepts different credit systems on each side when the motor abstains", async () => {
    const original = fixtureScenario();
    const scenario = {
      ...original,
      originEditions: original.originEditions.map((edition, index) =>
        index === 0 ? { ...edition, creditsSystem: "LOCAL" } : edition,
      ),
    };
    const enabledOutcome = await compute(scenario);
    expect(enabledOutcome.blocks[0]).toMatchObject({
      status: "sin_evaluar",
      creditsSystem: "LOCAL/ECTS",
    });
    expect(auditEvaluationCredits(scenario, enabledOutcome)).toEqual([]);
    expect(
      auditEvaluationCredits(scenario, await compute(scenario, false)),
    ).toEqual([]);
  });

  it("accepts an abstaining block with mixed units on the same side", async () => {
    const original = fixtureScenario();
    const outcome = await compute(original);
    const block = outcome.blocks[0];
    if (!block) throw new Error("Missing synthetic block");
    const scenario = {
      ...original,
      originEditions: original.originEditions.map((edition, index) =>
        index === 0 ? { ...edition, creditsSystem: "LOCAL" } : edition,
      ),
    };
    const mixedBlock = {
      ...block,
      status: "sin_evaluar" as const,
      creditsSystem: "mixed/ECTS",
      ruleVerdicts: block.ruleVerdicts.map((rule) =>
        rule.type === "block_credits"
          ? {
              ...rule,
              verdict: "no_se_puede_comprobar" as const,
              reason: "missing_data",
            }
          : rule,
      ),
      claims: [],
    };
    expect(
      auditEvaluationCredits(scenario, { ...outcome, blocks: [mixedBlock] }),
    ).toEqual([]);
    expect(
      auditEvaluationCredits(scenario, {
        ...outcome,
        blocks: [{ ...mixedBlock, status: "recomendada" }],
      }),
    ).toContainEqual(expect.objectContaining({ code: "CREDITOS" }));
  });
});
