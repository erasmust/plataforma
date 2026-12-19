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

  it.each(["no_cumple", "no_se_puede_comprobar"] as const)(
    "rejects a recommendation when block credits are %s",
    async (verdict) => {
      const scenario = fixtureScenario();
      const outcome = await compute(scenario);
      const block = outcome.blocks[0];
      if (!block) throw new Error("Missing synthetic block");
      expect(block.status).toBe("recomendada");
      const ruleVerdicts = block.ruleVerdicts.map((rule) =>
        rule.type === "block_credits" ? { ...rule, verdict } : rule,
      );
      expect(
        auditEvaluationCredits(scenario, {
          ...outcome,
          blocks: [{ ...block, ruleVerdicts }],
        }),
      ).toContainEqual(expect.objectContaining({ code: "CREDITOS" }));
      expect(
        auditEvaluationCredits(scenario, {
          ...outcome,
          blocks: [{ ...block, status: "condicional", ruleVerdicts }],
        }),
      ).toEqual([]);
    },
  );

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
