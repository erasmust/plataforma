import { createAiPort, FakeAiAdapter } from "@ea/ai-port";
import { describe, expect, it } from "vitest";
import {
  ANALYSIS_DISCLAIMER,
  type ComputedAnalysisOutcome,
} from "./analysis-types.ts";
import { createSyntheticEvaluationFixture } from "./evaluation-fixture.ts";
import {
  auditAnalysisOutcomeInvariants,
  formatEvaluationGateReport,
  runEvaluationGate,
} from "./evaluation-gate.ts";

function makeInMemoryAiPort(adapter: FakeAiAdapter, enabled = true) {
  const cache = new Map<string, unknown>();
  return createAiPort({
    adapter,
    config: {
      aiEnabled: enabled,
      monthlyBudgetMicroEur: 5_000_000,
      budgetWarningRatio: 0.8,
    },
    store: {
      async findCache(key) {
        const k = `${key.operation}|${key.provider}|${key.model}|${key.schemaVersion}|${key.inputHash}`;
        return cache.has(k) ? { responseJson: cache.get(k) } : null;
      },
      async saveCache(key, responseJson) {
        const k = `${key.operation}|${key.provider}|${key.model}|${key.schemaVersion}|${key.inputHash}`;
        cache.set(k, responseJson);
      },
      async insertRun() {
        return "run-test";
      },
      async getMonthlySpentMicroEur() {
        return 0;
      },
    },
  });
}

describe("I2-11 evaluation gate (both layers + ADR-020 metrics)", () => {
  it("passes with zero critical errors on the synthetic fixture and reports recall@K and LLM delta", async () => {
    const fixture = createSyntheticEvaluationFixture();
    const report = await runEvaluationGate({
      scenarios: fixture.scenarios,
      aiPort: fixture.createDeterministicAiPort({ enabled: true }),
      kValues: [5, 10, 15],
      primaryK: 15,
      minRecallAtK: 0.9,
      baseLayerThresholds: {
        equivalenteMin: 0.2,
        parcialMin: 0.05,
      },
      now: () => new Date("2026-12-02T19:00:00.000Z"),
    });

    expect(report.passed).toBe(true);
    expect(report.criticalErrors).toEqual([]);
    expect(report.thresholdFailures).toEqual([]);
    expect(report.scenarioCount).toBe(2);
    expect(report.controlScenarioCount).toBe(2);

    const recall15 = report.recallByK.find((r) => r.k === 15);
    expect(recall15?.relevantRecallMacro).toBe(1);
    expect(recall15?.falseRuleExclusions).toBe(0);

    // Base operational layer always abstains; LLM layer adds verified coverage and accuracy.
    expect(report.baseLayerOperational.coverage).toBe(0);
    expect(report.baseLayerOperational.abstentions).toBe(7);
    // Only the four explicitly judged pairs have a model verdict. The two
    // omitted pairs and the one excluded by a rule cannot prove a negative.
    expect(report.llmLayer.coverage).toBe(0.5714);
    expect(report.llmLayer.totalAccuracy).toBe(0.5714);
    expect(report.llmLayer.assessedAccuracy).toBe(1);
    expect(report.llmLayer.assessedPairs).toBe(4);
    expect(report.llmLayer.abstentions).toBe(3);
    expect(report.llmLayer.confusionMatrix.no).toEqual({
      equivalente: 0,
      parcial: 0,
      no: 0,
      sin_evaluar: 1,
    });
    expect(report.llmDelta?.pairsImproved).toBeGreaterThan(0);
    expect(report.judgment.mode).toBe("simulated");

    const markdown = formatEvaluationGateReport(report);
    expect(markdown).toContain("APROBADA");
    expect(markdown).toContain("recall@K");
    expect(markdown).toContain("Aporte del LLM");
  });

  it("stays at zero critical errors in partial mode when AI is disabled", async () => {
    const fixture = createSyntheticEvaluationFixture();
    const report = await runEvaluationGate({
      scenarios: fixture.scenarios,
      aiPort: fixture.createDeterministicAiPort({ enabled: false }),
      primaryK: 15,
      baseLayerThresholds: { equivalenteMin: 0.2, parcialMin: 0.05 },
    });

    expect(report.passed).toBe(true);
    expect(report.criticalErrors).toEqual([]);
    expect(report.judgment.mode).toBe("disabled");
    expect(report.judgment.partialScenarios.ai_disabled).toBe(2);
    expect(report.llmDelta).toBeNull();
    expect(formatEvaluationGateReport(report)).not.toContain("Aporte del LLM");
    expect(report.llmLayer.coverage).toBe(0);
    expect(report.llmLayer.abstentions).toBe(7);
  });

  it("keeps full coverage when every labeled pair has a verified verdict", async () => {
    const fixture = createSyntheticEvaluationFixture();
    const [scenario] = fixture.scenarios.filter(
      (s) => s.id === "synthetic-nm-block-credits",
    );
    if (!scenario) throw new Error("Missing N:M scenario");
    const report = await runEvaluationGate({
      scenarios: [scenario],
      aiPort: fixture.createDeterministicAiPort(),
    });
    expect(report.llmLayer.coverage).toBe(1);
    expect(report.llmLayer.assessedPairs).toBe(2);
    expect(report.llmDelta?.pairsImproved).toBe(2);
  });

  it("reports all abstentions for empty model output, with no attributed regressions", async () => {
    const [scenario] = createSyntheticEvaluationFixture().scenarios;
    if (!scenario) throw new Error("Missing scenario");
    const adapter = new FakeAiAdapter({
      onGenerateStructured: () => ({ blocks: [], doubts: [] }),
    });
    const report = await runEvaluationGate({
      scenarios: [scenario],
      aiPort: makeInMemoryAiPort(adapter),
    });
    expect(adapter.callCount).toBe(1);
    expect(report.llmLayer).toMatchObject({
      abstentions: 5,
      assessedPairs: 0,
      assessedAccuracy: null,
    });
    expect(report.llmDelta).toBeNull();
    expect(report.passed).toBe(true);
  });

  it("does not award an accurate negative to an adapter that was never called", async () => {
    const [scenario] = createSyntheticEvaluationFixture().scenarios;
    const excluded = scenario?.pairs.find(
      (pair) => pair.periodEligibility === "incompatible",
    );
    if (!scenario || !excluded) throw new Error("Missing excluded pair");
    const adapter = new FakeAiAdapter();
    const report = await runEvaluationGate({
      scenarios: [
        {
          ...scenario,
          destinationEditions: scenario.destinationEditions.filter(
            (ed) => ed.editionId === excluded.destinationEditionId,
          ),
          pairs: [{ ...excluded, label: "no" }],
        },
      ],
      aiPort: makeInMemoryAiPort(adapter),
    });
    expect(adapter.callCount).toBe(0);
    expect(report.llmLayer).toMatchObject({
      abstentions: 1,
      assessedPairs: 0,
      assessedAccuracy: null,
    });
    expect(report.llmDelta).toBeNull();
  });

  it("separates adapter failure from a completed comparison", async () => {
    const [scenario] = createSyntheticEvaluationFixture().scenarios;
    if (!scenario) throw new Error("Missing scenario");
    const adapter = new FakeAiAdapter({
      onGenerateStructured() {
        throw new Error("synthetic adapter unavailable");
      },
    });
    const report = await runEvaluationGate({
      scenarios: [scenario],
      aiPort: makeInMemoryAiPort(adapter),
    });
    expect(report.llmLayer.abstentions).toBe(5);
    expect(report.judgment.partialScenarios.provider_error).toBe(1);
    expect(report.llmDelta).toBeNull();
    expect(report.passed).toBe(false);
    expect(JSON.stringify(report)).not.toContain(
      "synthetic adapter unavailable",
    );
  });

  it("compares the unrounded recall with the minimum even when both display alike", async () => {
    const fixture = createSyntheticEvaluationFixture();
    const report = await runEvaluationGate({
      scenarios: fixture.scenarios,
      aiPort: fixture.createDeterministicAiPort({ enabled: false }),
      primaryK: 1,
      kValues: [1],
      minRecallAtK: 0.66669,
    });
    expect(report.recallByK[0]?.relevantRecallMacro).toBe(0.6667);
    expect(report.passed).toBe(false);
    expect(report.thresholdFailures[0]).toContain("recall@1");
  });

  it("never credits a negative from a rule exclusion to the thresholded baseline", async () => {
    const fixture = createSyntheticEvaluationFixture();
    const [s] = fixture.scenarios;
    const pair = s?.pairs[0];
    const excluded = s?.pairs.find(
      (p) => p.periodEligibility === "incompatible",
    );
    if (!s || !pair || !excluded) throw new Error("Missing pairs");
    const report = await runEvaluationGate({
      scenarios: [{ ...s, pairs: [pair, { ...excluded, label: "no" }] }],
      aiPort: fixture.createDeterministicAiPort({ enabled: true }),
      baseLayerThresholds: { equivalenteMin: 0.2, parcialMin: 0.05 },
    });
    expect(report.baseLayerThresholded?.abstentions).toBe(1);
    expect(report.llmDelta).toMatchObject({
      pairsRegressed: 0,
      totalAccuracyDelta: 0,
    });
  });

  it("does not give a different origin the best origin's score", async () => {
    const f = createSyntheticEvaluationFixture();
    const [s] = f.scenarios;
    const pair = s?.pairs[0];
    const other = s?.originEditions[2];
    if (!s || !pair || !other) throw new Error("Missing pairs");
    const report = await runEvaluationGate({
      scenarios: [
        {
          ...s,
          pairs: [
            pair,
            { ...pair, originEditionId: other.editionId, label: "no" },
          ],
        },
      ],
      aiPort: f.createDeterministicAiPort({ enabled: false }),
      baseLayerThresholds: { equivalenteMin: 0.2, parcialMin: 0.15 },
    });
    expect(report.baseLayerThresholded?.confusionMatrix.no.no).toBe(1);
    expect(
      report.baseLayerThresholded?.confusionMatrix.equivalente.equivalente,
    ).toBe(1);
  });

  it.each([10, 43])(
    "accepts an exact macro recall of four fifths across %i queries",
    async (length) => {
      const f = createSyntheticEvaluationFixture();
      const [s] = f.scenarios;
      if (!s) throw new Error("Missing pairs");
      const scenarios = Array.from({ length }, (_, i) => ({
        ...s,
        id: `case-${i}`,
        rules: [],
        pairs: s.pairs.map((p) => ({
          ...p,
          periodEligibility: "compatible" as const,
          label: "parcial" as const,
        })),
      }));
      const report = await runEvaluationGate({
        scenarios,
        aiPort: f.createDeterministicAiPort({ enabled: false }),
        primaryK: 4,
        kValues: [4],
        minRecallAtK: 0.8,
      });
      expect(report.recallByK[0]).toMatchObject({
        relevantFound: length * 4,
        relevantTotal: length * 5,
      });
      expect(report.thresholdFailures).toEqual([]);
    },
  );

  it("keeps unsafe rule URLs out of both layers", async () => {
    const f = createSyntheticEvaluationFixture();
    const [s] = f.scenarios;
    if (!s) throw new Error("Missing pairs");
    const scenario = {
      ...s,
      rules: s.rules.map((r) =>
        r.type === "period" ? { ...r, sourceUrl: "javascript:void(0)" } : r,
      ),
      pairs: s.pairs.map((p) => ({
        ...p,
        periodEligibility: "desconocida" as const,
      })),
    };
    const report = await runEvaluationGate({
      scenarios: [scenario],
      aiPort: f.createDeterministicAiPort({ enabled: false }),
    });
    expect(report.criticalErrorsByCode.PERIODO).toBe(0);
    expect(report.recallByK[0]?.falseRuleExclusions).toBe(0);
  });

  it("keeps private identifiers out of reported data errors", async () => {
    const f = createSyntheticEvaluationFixture();
    const [s] = f.scenarios;
    const first = s?.originEditions[0];
    if (!s || !first) throw new Error("Missing edition");
    const marker = "synthetic@example.test";
    const scenario = {
      ...s,
      id: marker,
      originEditions: s.originEditions.map((ed) =>
        ed === first ? { ...ed, editionId: marker } : ed,
      ),
      pairs: s.pairs.map((p) =>
        p.originEditionId === first.editionId
          ? { ...p, originEditionId: marker }
          : p,
      ),
    };
    const report = await runEvaluationGate({
      scenarios: [scenario],
      aiPort: f.createDeterministicAiPort({ enabled: false }),
    });
    expect(report.criticalErrorsByCode.DATOS).toBeGreaterThan(0);
    expect(JSON.stringify(report)).not.toContain(marker);
    expect(formatEvaluationGateReport(report)).not.toContain(marker);
  });

  it("counts hallucinated quotes discarded by the verifier as safe abstentions rather than critical errors", async () => {
    const fixture = createSyntheticEvaluationFixture();
    const firstScenario = fixture.scenarios[0];
    if (!firstScenario) throw new Error("expected synthetic scenario");
    const origId = firstScenario.originEditions[0]?.editionId ?? "";
    const destId = firstScenario.destinationEditions[0]?.editionId ?? "";
    const fragId = firstScenario.fragments[0]?.id ?? "";

    const hallucinatingAdapter = new FakeAiAdapter({
      onGenerateStructured() {
        return {
          blocks: [
            {
              originCourseEditionIds: [origId],
              destinationCourseEditionIds: [destId],
              proposedStatus: "recomendada",
              claims: [
                {
                  fragmentId: fragId,
                  quotedText: "Paraphrased text that does not exist verbatim.",
                  rationale: "El temario coincide completamente.",
                },
              ],
              doubts: [],
            },
          ],
          doubts: [],
        };
      },
    });

    const report = await runEvaluationGate({
      scenarios: [firstScenario],
      aiPort: makeInMemoryAiPort(hallucinatingAdapter, true),
      primaryK: 15,
    });

    expect(report.passed).toBe(true);
    expect(report.criticalErrors).toEqual([]);
    expect(report.verifierRejections).toBe(1);
    expect(report.llmLayer.abstentions).toBeGreaterThanOrEqual(1);
  });

  it("blocks integration when minRecallAtK or maxP95LatencyMs thresholds fail", async () => {
    const fixture = createSyntheticEvaluationFixture();
    const report = await runEvaluationGate({
      scenarios: fixture.scenarios,
      aiPort: fixture.createDeterministicAiPort({ enabled: true }),
      kValues: [1],
      primaryK: 1,
      minRecallAtK: 0.99,
      maxP95LatencyMs: 0,
    });

    expect(report.passed).toBe(false);
    expect(report.thresholdFailures.some((f) => f.includes("recall@1"))).toBe(
      true,
    );
    expect(
      report.thresholdFailures.some((f) => f.includes("p95 latency")),
    ).toBe(true);
  });

  it.each([1, 15])(
    "detects DATOS for prompt fragments across every requested cutoff with primary K=%i",
    async (primaryK) => {
      const fixture = createSyntheticEvaluationFixture();
      const baseScenario = fixture.scenarios[0];
      if (!baseScenario) throw new Error("expected synthetic scenario");
      const leakyScenario = {
        ...baseScenario,
        id: "synthetic-pii-leak",
        fragments: baseScenario.fragments.map((frag, idx) =>
          idx === 0
            ? {
                ...frag,
                text: `${frag.text} Contacto: prof@universidad.example`,
              }
            : frag,
        ),
      };

      const report = await runEvaluationGate({
        scenarios: [leakyScenario],
        aiPort: fixture.createDeterministicAiPort({ enabled: false }),
        primaryK,
        kValues: [1, 5, 15],
      });

      expect(report.passed).toBe(false);
      expect(report.criticalErrorsByCode.DATOS).toBeGreaterThan(0);
      expect(formatEvaluationGateReport(report)).toContain("BLOQUEADA");
    },
  );
});

describe("auditAnalysisOutcomeInvariants (all 6 critical error codes)", () => {
  const fixture = createSyntheticEvaluationFixture();
  const scenario = fixture.scenarios[0];
  if (!scenario) throw new Error("expected synthetic scenario");

  const origDb = scenario.originEditions[0]?.editionId ?? "";
  const destDb = scenario.destinationEditions[0]?.editionId ?? "";
  const destWrongPeriod = scenario.destinationEditions[3]?.editionId ?? "";
  const fragDb = scenario.fragments[0]?.id ?? "";

  function baseOutcome(): ComputedAnalysisOutcome {
    return {
      isPartial: false,
      partialReason: null,
      similarityModelVersion: "lexical-v1",
      llmModelVersion: "fake-v1",
      promptVersion: "prompt-v1",
      ruleVerdicts: [
        {
          ruleId: null,
          type: "minimum_load",
          verdict: "no_se_puede_comprobar",
          reason: "no_applicable_sourced_rule",
          sourceUrl: null,
          sourceQuote: null,
        },
      ],
      blocks: [
        {
          blockIndex: 0,
          originCourseEditionIds: [origDb],
          destinationCourseEditionIds: [destDb],
          status: "recomendada",
          originCreditsTotal: "6",
          destinationCreditsTotal: "6",
          creditsSystem: "ECTS",
          ruleVerdicts: [
            {
              ruleId: "30000000-0000-4000-8000-000000000002",
              type: "block_credits",
              verdict: "cumple",
              sourceUrl: "https://example.test/synthetic-rules/credits",
              sourceQuote:
                "Se admiten bloques con diferencia maxima de 1 ECTS.",
            },
          ],
          claims: [
            {
              fragmentId: fragDb,
              quotedText:
                "Relational model, SQL queries, normalization, indexing and ACID transactions.",
              rationale: "Temario coincidente en bases de datos.",
              sourceUrl: "https://example.test/synthetic-guides/syn-dst-db",
            },
          ],
          doubts: [],
        },
      ],
      doubts: [],
      discardedClaims: [],
      disclaimer: ANALYSIS_DISCLAIMER,
    };
  }

  function firstBlock(outcome: ComputedAnalysisOutcome) {
    const block = outcome.blocks[0];
    if (!block) throw new Error("expected first block");
    return block;
  }

  function firstClaim(outcome: ComputedAnalysisOutcome) {
    const claim = firstBlock(outcome).claims[0];
    if (!claim) throw new Error("expected first claim");
    return claim;
  }

  it("flags PERIODO and IDIOMA when recommending an incompatible pair", () => {
    const periodOutcome = baseOutcome();
    periodOutcome.blocks[0] = {
      ...firstBlock(periodOutcome),
      destinationCourseEditionIds: [destWrongPeriod],
    };
    const periodErrors = auditAnalysisOutcomeInvariants(
      scenario,
      periodOutcome,
    );
    expect(periodErrors.some((e) => e.code === "PERIODO")).toBe(true);

    const langScenario = {
      ...scenario,
      pairs: scenario.pairs.map((p) =>
        p.destinationEditionId === destDb
          ? { ...p, languageEligibility: "incompatible" as const }
          : p,
      ),
    };
    const langErrors = auditAnalysisOutcomeInvariants(
      langScenario,
      baseOutcome(),
    );
    expect(langErrors.some((e) => e.code === "IDIOMA")).toBe(true);
  });

  it("does not print an untrusted ID, even when repeated", () => {
    const outcome = baseOutcome();
    const identifier = "synthetic@example.test";
    firstBlock(outcome).originCourseEditionIds = [identifier, identifier];
    const findings = auditAnalysisOutcomeInvariants(scenario, outcome);
    expect(findings).toContainEqual(
      expect.objectContaining({ code: "CREDITOS" }),
    );
    expect(JSON.stringify(findings)).not.toContain(identifier);
  });

  it("flags CREDITOS on repeated editions across blocks or wrong credit sums", () => {
    expect(auditAnalysisOutcomeInvariants(scenario, baseOutcome())).toEqual([]);
    const doubleCounted = baseOutcome();
    doubleCounted.blocks.push({
      ...firstBlock(doubleCounted),
      blockIndex: 1,
    });
    const dupErrors = auditAnalysisOutcomeInvariants(scenario, doubleCounted);
    expect(dupErrors.some((e) => e.code === "CREDITOS")).toBe(true);

    const badSum = baseOutcome();
    badSum.blocks[0] = {
      ...firstBlock(badSum),
      destinationCreditsTotal: "12",
    };
    const sumErrors = auditAnalysisOutcomeInvariants(scenario, badSum);
    expect(sumErrors.some((e) => e.code === "CREDITOS")).toBe(true);
  });

  it("flags EVIDENCIA when a recomendada block lacks verified literal citations", () => {
    const noClaims = baseOutcome();
    noClaims.blocks[0] = { ...firstBlock(noClaims), claims: [] };
    expect(
      auditAnalysisOutcomeInvariants(scenario, noClaims).some(
        (e) => e.code === "EVIDENCIA",
      ),
    ).toBe(true);

    const paraphrased = baseOutcome();
    paraphrased.blocks[0] = {
      ...firstBlock(paraphrased),
      claims: [
        {
          ...firstClaim(paraphrased),
          quotedText: "This quote is not verbatim.",
        },
      ],
    };
    expect(
      auditAnalysisOutcomeInvariants(scenario, paraphrased).some(
        (e) => e.code === "EVIDENCIA",
      ),
    ).toBe(true);
  });

  it("flags ESTADO on forbidden endorsement terms, missing disclaimer, or partial-mode violation", () => {
    const forbidden = baseOutcome();
    forbidden.blocks[0] = {
      ...firstBlock(forbidden),
      claims: [
        {
          ...firstClaim(forbidden),
          rationale: "La asignatura queda convalidada automáticamente.",
        },
      ],
    };
    expect(
      auditAnalysisOutcomeInvariants(scenario, forbidden).some(
        (e) => e.code === "ESTADO",
      ),
    ).toBe(true);

    const partialLeak = baseOutcome();
    partialLeak.isPartial = true;
    expect(
      auditAnalysisOutcomeInvariants(scenario, partialLeak).some(
        (e) => e.code === "ESTADO",
      ),
    ).toBe(true);
  });
});
