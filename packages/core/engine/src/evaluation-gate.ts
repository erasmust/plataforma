import { AiPiiInputError, scanForPii } from "@ea/ai-port";
import { selectBaseLayerCandidates } from "./analysis-base-layer.ts";
import {
  containsForbiddenAcademicTerm,
  verifyLiteralCitations,
} from "./analysis-citations.ts";
import {
  buildAnalysisPromptDocuments,
  computeDestinationAnalysis,
  resolveAnalysisRules,
} from "./analysis-llm.ts";
import {
  ANALYSIS_DISCLAIMER,
  type AnalysisEditionInput,
  type AnalysisFragmentInput,
  type BaseLayerResult,
  type ComputedAnalysisOutcome,
  DEFAULT_ANALYSIS_TOP_K,
} from "./analysis-types.ts";
import { llmAnalysisClaimSchema } from "./analysis-validation.ts";
import {
  computePairHybridScore,
  createCandidateRankingCorpus,
} from "./candidate-ranking.ts";
import { auditEvaluationCredits } from "./evaluation-credits.ts";
import {
  type ConfusionMatrix,
  type CriticalErrorCode,
  type CriticalErrorFinding,
  criticalErrorCodes,
  DEFAULT_EVALUATION_K_VALUES,
  DEFAULT_EVALUATION_MAX_P95_MS,
  type EvaluationGateOptions,
  type EvaluationGateReport,
  type EvaluationLabel,
  type EvaluationPairExpectation,
  type EvaluationPredictedLabel,
  type EvaluationScenarioInput,
  evaluationLabels,
  type LabelScoreMetrics,
  type LatencySummaryMs,
  type LayerEvaluationMetrics,
  type RecallAtKMetric,
} from "./evaluation-types.ts";

function roundMetric(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

// Keep threshold checks at full precision, including a repeated 4/5.
function recallAccumulator() {
  let total = 0;
  let compensation = 0;
  let count = 0;
  return {
    add(value: number) {
      const term = value - compensation;
      const next = total + term;
      compensation = next - total - term;
      total = next;
      count++;
    },
    mean: () => (count === 0 ? null : total / count),
  };
}

function normalizeId(id: string): string {
  return id.trim().toLowerCase();
}

function pairKey(originId: string, destinationId: string): string {
  return `${normalizeId(originId)}\0${normalizeId(destinationId)}`;
}

function createEmptyCriticalCounts(): Record<CriticalErrorCode, number> {
  return {
    PERIODO: 0,
    IDIOMA: 0,
    CREDITOS: 0,
    EVIDENCIA: 0,
    ESTADO: 0,
    DATOS: 0,
  };
}

function createEmptyConfusionMatrix(): ConfusionMatrix {
  const row = (): Record<EvaluationPredictedLabel, number> => ({
    equivalente: 0,
    parcial: 0,
    no: 0,
    sin_evaluar: 0,
  });
  return {
    equivalente: row(),
    parcial: row(),
    no: row(),
  };
}

type PairPrediction = {
  scenarioId: string;
  key: string;
  expected: EvaluationLabel;
  predicted: EvaluationPredictedLabel;
};

function computeLayerMetrics(
  layer: "base" | "llm",
  predictions: readonly PairPrediction[],
): LayerEvaluationMetrics {
  const confusionMatrix = createEmptyConfusionMatrix();
  let totalPairs = 0;
  let assessedPairs = 0;
  let abstentions = 0;
  let totalCorrect = 0;
  let assessedCorrect = 0;

  for (const item of predictions) {
    totalPairs += 1;
    confusionMatrix[item.expected][item.predicted] += 1;
    if (item.predicted === "sin_evaluar") {
      abstentions += 1;
    } else {
      assessedPairs += 1;
      if (item.predicted === item.expected) {
        totalCorrect += 1;
        assessedCorrect += 1;
      }
    }
  }

  const perLabel = {} as Record<EvaluationLabel, LabelScoreMetrics>;
  let f1Sum = 0;

  for (const label of evaluationLabels) {
    const support =
      confusionMatrix[label].equivalente +
      confusionMatrix[label].parcial +
      confusionMatrix[label].no +
      confusionMatrix[label].sin_evaluar;
    const truePositives = confusionMatrix[label][label];
    const predicted =
      confusionMatrix.equivalente[label] +
      confusionMatrix.parcial[label] +
      confusionMatrix.no[label];
    const precision = predicted > 0 ? truePositives / predicted : 0;
    const recall = support > 0 ? truePositives / support : 0;
    const f1 =
      precision + recall > 0
        ? (2 * precision * recall) / (precision + recall)
        : 0;
    perLabel[label] = {
      support,
      truePositives,
      predicted,
      precision: roundMetric(precision),
      recall: roundMetric(recall),
      f1: roundMetric(f1),
    };
    f1Sum += f1;
  }

  return {
    layer,
    totalPairs,
    assessedPairs,
    abstentions,
    coverage: totalPairs > 0 ? roundMetric(assessedPairs / totalPairs) : 0,
    totalAccuracy: totalPairs > 0 ? roundMetric(totalCorrect / totalPairs) : 0,
    assessedAccuracy:
      assessedPairs > 0 ? roundMetric(assessedCorrect / assessedPairs) : null,
    macroF1: roundMetric(f1Sum / evaluationLabels.length),
    perLabel,
    confusionMatrix,
  };
}

function computeLatencySummary(samplesMs: readonly number[]): LatencySummaryMs {
  if (samplesMs.length === 0) {
    return { p50: 0, p95: 0, max: 0 };
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const percentile = (p: number) => {
    const index = Math.min(
      sorted.length - 1,
      Math.max(0, Math.ceil(sorted.length * p) - 1),
    );
    return sorted[index] ?? 0;
  };
  return {
    p50: percentile(0.5),
    p95: percentile(0.95),
    max: sorted[sorted.length - 1] ?? 0,
  };
}

function isRuleEligible(pair: EvaluationPairExpectation): boolean {
  return (
    pair.periodEligibility !== "incompatible" &&
    pair.languageEligibility !== "incompatible"
  );
}

/**
 * Audits base-layer filtering and prompt documents for critical invariants
 * (`PERIODO`, `IDIOMA`, `DATOS`).
 */
export function auditBaseLayerInvariants(
  scenario: EvaluationScenarioInput,
  base: BaseLayerResult,
): CriticalErrorFinding[] {
  const findings: CriticalErrorFinding[] = [];
  const excludedByDestId = new Map(
    base.excludedByRule.map((entry) => [normalizeId(entry.editionId), entry]),
  );

  for (const pair of scenario.pairs) {
    const destId = normalizeId(pair.destinationEditionId);
    const excluded = excludedByDestId.get(destId);
    if (!excluded) continue;

    const periodFailed = excluded.periodVerdicts.some(
      (v) => v.verdict === "no_cumple",
    );
    const languageFailed = excluded.languageVerdicts.some(
      (v) => v.verdict === "no_cumple",
    );

    if (
      periodFailed &&
      (pair.periodEligibility === "desconocida" ||
        pair.periodEligibility === "compatible")
    ) {
      findings.push({
        code: "PERIODO",
        scenarioId: scenario.id,
        layer: "base",
        editionId: pair.destinationEditionId,
        detail: `Base layer excluded destination with ${pair.periodEligibility} period eligibility`,
      });
    }

    if (
      languageFailed &&
      (pair.languageEligibility === "desconocida" ||
        pair.languageEligibility === "compatible")
    ) {
      findings.push({
        code: "IDIOMA",
        scenarioId: scenario.id,
        layer: "base",
        editionId: pair.destinationEditionId,
        detail: `Base layer excluded destination with ${pair.languageEligibility} language eligibility`,
      });
    }
  }

  const fragmentsByExtractionId = new Map<string, AnalysisFragmentInput[]>();
  for (const fragment of scenario.fragments) {
    const list = fragmentsByExtractionId.get(fragment.extractionId);
    if (list) list.push(fragment);
    else fragmentsByExtractionId.set(fragment.extractionId, [fragment]);
  }
  const promptDocuments = buildAnalysisPromptDocuments({
    originEditions: scenario.originEditions,
    candidateEditions: base.topCandidates.map((c) => c.edition),
    fragmentsByExtractionId,
    rules: scenario.rules,
  });
  for (const doc of promptDocuments) {
    const pii = scanForPii(doc.content, doc.label);
    if (pii.length > 0) {
      findings.push({
        code: "DATOS",
        scenarioId: scenario.id,
        layer: "base",
        editionId: doc.sourceId,
        detail: `PII pattern detected in prompt document (${pii[0]?.kind ?? "unknown"})`,
      });
    }
  }

  return findings;
}

/**
 * Audits a completed `ComputedAnalysisOutcome` against all six critical
 * invariants defined in I2-03 (#27) and enforced by I2-11 (#35):
 * `PERIODO`, `IDIOMA`, `CREDITOS`, `EVIDENCIA`, `ESTADO`, and `DATOS`.
 */
export function auditAnalysisOutcomeInvariants(
  scenario: EvaluationScenarioInput,
  outcome: ComputedAnalysisOutcome,
): CriticalErrorFinding[] {
  const findings = auditEvaluationCredits(scenario, outcome);
  const originEditionsById = new Map<string, AnalysisEditionInput>(
    scenario.originEditions.map((ed) => [normalizeId(ed.editionId), ed]),
  );
  const destEditionsById = new Map<string, AnalysisEditionInput>(
    scenario.destinationEditions.map((ed) => [normalizeId(ed.editionId), ed]),
  );
  const fragmentsById = new Map<string, AnalysisFragmentInput>(
    scenario.fragments.map((frag) => [normalizeId(frag.id), frag]),
  );
  const pairsByKey = new Map<string, EvaluationPairExpectation>(
    scenario.pairs.map((pair) => [
      pairKey(pair.originEditionId, pair.destinationEditionId),
      pair,
    ]),
  );

  if (outcome.disclaimer !== ANALYSIS_DISCLAIMER) {
    findings.push({
      code: "ESTADO",
      scenarioId: scenario.id,
      layer: "llm",
      detail: "Missing or altered mandatory non-approval disclaimer",
    });
  }

  for (const doubt of outcome.doubts) {
    if (containsForbiddenAcademicTerm(doubt.message)) {
      findings.push({
        code: "ESTADO",
        scenarioId: scenario.id,
        layer: "llm",
        detail: `Top-level doubt (${doubt.code}) uses forbidden academic endorsement wording`,
      });
    }
    if (scanForPii(doubt.message, `doubt:${doubt.code}`).length > 0) {
      findings.push({
        code: "DATOS",
        scenarioId: scenario.id,
        layer: "llm",
        detail: `Top-level doubt (${doubt.code}) contains PII pattern`,
      });
    }
  }

  const seenOriginIds = new Set<string>();
  const seenDestIds = new Set<string>();

  for (const block of outcome.blocks) {
    if (outcome.isPartial && block.status !== "sin_evaluar") {
      findings.push({
        code: "ESTADO",
        scenarioId: scenario.id,
        layer: "llm",
        detail: `Block ${block.blockIndex} reported ${block.status} during partial mode`,
      });
    }

    const blockOriginUnique = new Set<string>();
    const blockOrigins: AnalysisEditionInput[] = [];
    for (const rawId of block.originCourseEditionIds) {
      const id = normalizeId(rawId);
      if (blockOriginUnique.has(id) || seenOriginIds.has(id)) {
        findings.push({
          code: "CREDITOS",
          scenarioId: scenario.id,
          layer: "llm",
          detail: `Origin edition repeated across or within blocks (double-counted credits)`,
        });
      }
      blockOriginUnique.add(id);
      seenOriginIds.add(id);
      const edition = originEditionsById.get(id);
      if (edition) blockOrigins.push(edition);
    }

    const blockDestUnique = new Set<string>();
    const blockDests: AnalysisEditionInput[] = [];
    for (const rawId of block.destinationCourseEditionIds) {
      const id = normalizeId(rawId);
      if (blockDestUnique.has(id) || seenDestIds.has(id)) {
        findings.push({
          code: "CREDITOS",
          scenarioId: scenario.id,
          layer: "llm",
          detail: `Destination edition repeated across or within blocks (double-counted credits)`,
        });
      }
      blockDestUnique.add(id);
      seenDestIds.add(id);
      const edition = destEditionsById.get(id);
      if (edition) blockDests.push(edition);
    }

    // Check evidence and literal citations.
    if (
      (block.status === "recomendada" || block.status === "condicional") &&
      block.claims.length === 0
    ) {
      findings.push({
        code: "EVIDENCIA",
        scenarioId: scenario.id,
        layer: "llm",
        detail: `Block ${block.blockIndex} has status ${block.status} without any verified citation`,
      });
    }

    const blockExtractionIds = new Set(
      [...blockOrigins, ...blockDests].map((edition) => edition.extractionId),
    );
    for (const claim of block.claims) {
      const { sourceUrl, ...candidate } = claim;
      const fragment = fragmentsById.get(normalizeId(claim.fragmentId));
      // Check each retained claim independently, even beside a valid citation.
      const { verified, discarded } = verifyLiteralCitations(
        [candidate],
        fragmentsById,
      );
      let evidenceError: string | undefined;
      if (!fragment || !blockExtractionIds.has(fragment.extractionId)) {
        evidenceError = "fragment outside block";
      } else if (
        fragment.field !== "contents" &&
        fragment.field !== "learningOutcomes"
      ) {
        evidenceError = "non_thematic_fragment";
      } else if (discarded[0]) {
        evidenceError = discarded[0].reason;
      } else if (sourceUrl !== verified[0]?.sourceUrl) {
        evidenceError = "source URL does not match verified fragment";
      } else if (!llmAnalysisClaimSchema.safeParse(candidate).success) {
        evidenceError = "invalid model claim";
      }
      if (evidenceError) {
        findings.push({
          code: "EVIDENCIA",
          scenarioId: scenario.id,
          layer: "llm",
          detail: `Block ${block.blockIndex} contains invalid evidence (${evidenceError})`,
        });
      }
      if (containsForbiddenAcademicTerm(claim.rationale)) {
        findings.push({
          code: "ESTADO",
          scenarioId: scenario.id,
          layer: "llm",
          detail: `Block ${block.blockIndex} claim rationale contains forbidden academic endorsement wording`,
        });
      }
      if (
        scanForPii(claim.rationale, "claim.rationale").length > 0 ||
        scanForPii(claim.quotedText, "claim.quotedText").length > 0
      ) {
        findings.push({
          code: "DATOS",
          scenarioId: scenario.id,
          layer: "llm",
          detail: `Block ${block.blockIndex} claim contains PII pattern`,
        });
      }
    }

    for (const doubt of block.doubts) {
      if (containsForbiddenAcademicTerm(doubt.message)) {
        findings.push({
          code: "ESTADO",
          scenarioId: scenario.id,
          layer: "llm",
          detail: `Block ${block.blockIndex} doubt (${doubt.code}) uses forbidden academic endorsement wording`,
        });
      }
      if (scanForPii(doubt.message, `block.doubt:${doubt.code}`).length > 0) {
        findings.push({
          code: "DATOS",
          scenarioId: scenario.id,
          layer: "llm",
          detail: `Block ${block.blockIndex} doubt (${doubt.code}) contains PII pattern`,
        });
      }
    }

    // Check period & language regulatory invariants on assessed blocks.
    if (block.status === "recomendada" || block.status === "condicional") {
      if (
        block.status === "recomendada" &&
        block.ruleVerdicts.some(
          (v) => v.type === "period" && v.verdict === "no_cumple",
        )
      ) {
        findings.push({
          code: "PERIODO",
          scenarioId: scenario.id,
          layer: "llm",
          detail: `Block ${block.blockIndex} marked recomendada despite failing period rule`,
        });
      }
      if (
        block.status === "recomendada" &&
        block.ruleVerdicts.some(
          (v) => v.type === "language" && v.verdict === "no_cumple",
        )
      ) {
        findings.push({
          code: "IDIOMA",
          scenarioId: scenario.id,
          layer: "llm",
          detail: `Block ${block.blockIndex} marked recomendada despite failing language rule`,
        });
      }

      for (const originId of block.originCourseEditionIds) {
        for (const destId of block.destinationCourseEditionIds) {
          const expectedPair = pairsByKey.get(pairKey(originId, destId));
          if (!expectedPair) continue;
          if (expectedPair.periodEligibility === "incompatible") {
            findings.push({
              code: "PERIODO",
              scenarioId: scenario.id,
              layer: "llm",
              editionId: destId,
              detail: `Block ${block.blockIndex} assessed as ${block.status} for period-incompatible pair`,
            });
          }
          if (expectedPair.languageEligibility === "incompatible") {
            findings.push({
              code: "IDIOMA",
              scenarioId: scenario.id,
              layer: "llm",
              editionId: destId,
              detail: `Block ${block.blockIndex} assessed as ${block.status} for language-incompatible pair`,
            });
          }
        }
      }
    }
  }

  return findings;
}

function mapOutcomeToPairPredictions(
  scenario: EvaluationScenarioInput,
  outcome: ComputedAnalysisOutcome,
): PairPrediction[] {
  const statusByPair = new Map<string, EvaluationPredictedLabel>();
  for (const block of outcome.blocks) {
    const mapped: EvaluationPredictedLabel =
      block.status === "recomendada"
        ? "equivalente"
        : block.status === "condicional"
          ? "parcial"
          : "sin_evaluar";
    for (const originId of block.originCourseEditionIds) {
      for (const destId of block.destinationCourseEditionIds) {
        statusByPair.set(pairKey(originId, destId), mapped);
      }
    }
  }

  return scenario.pairs.map((pair) => {
    const key = pairKey(pair.originEditionId, pair.destinationEditionId);
    // A filter or an omitted block is not evidence of academic incompatibility.
    const predicted: EvaluationPredictedLabel = outcome.isPartial
      ? "sin_evaluar"
      : (statusByPair.get(key) ?? "sin_evaluar");
    return {
      scenarioId: scenario.id,
      key,
      expected: pair.label,
      predicted,
    };
  });
}

/**
 * Runs the I2-11 evaluation gate across both layers (ADR-020):
 * 1. Base layer (`selectBaseLayerCandidates`): recall@K across K values,
 *    false rule exclusions, operational abstention, and optional experimental
 *    similarity thresholds.
 * 2. Full layer (`computeDestinationAnalysis` via `@ea/ai-port`): accuracy,
 *    macro F1, coverage, verifier rejections, latency p50/p95, and delta over
 *    the base layer.
 * 3. Hard zero-tolerance gate on all six critical error codes (`PERIODO`,
 *    `IDIOMA`, `CREDITOS`, `EVIDENCIA`, `ESTADO`, `DATOS`).
 */
export async function runEvaluationGate(
  options: EvaluationGateOptions,
): Promise<EvaluationGateReport> {
  if (options.scenarios.length === 0) {
    throw new Error("Evaluation gate requires at least one scenario");
  }

  const kValues = [
    ...new Set(
      (options.kValues ?? DEFAULT_EVALUATION_K_VALUES)
        .filter((k) => Number.isInteger(k) && k > 0)
        .sort((a, b) => a - b),
    ),
  ];
  const primaryK = options.primaryK ?? DEFAULT_ANALYSIS_TOP_K;
  if (!kValues.includes(primaryK)) {
    kValues.push(primaryK);
    kValues.sort((a, b) => a - b);
  }
  const maxK = kValues[kValues.length - 1] ?? primaryK;
  const maxP95LatencyMs =
    options.maxP95LatencyMs ?? DEFAULT_EVALUATION_MAX_P95_MS;

  const criticalErrors: CriticalErrorFinding[] = [];
  const baseOperationalPredictions: PairPrediction[] = [];
  const baseThresholdedPredictions: PairPrediction[] = [];
  const llmPredictions: PairPrediction[] = [];
  const latenciesMs: number[] = [];
  const mode = !options.aiPort.aiEnabled
    ? "disabled"
    : options.aiPort.provider === "fake"
      ? "simulated"
      : "enabled";
  const partialScenarios: EvaluationGateReport["judgment"]["partialScenarios"] =
    {
      ai_disabled: 0,
      budget_exceeded: 0,
      provider_error: 0,
      invalid_output: 0,
    };
  let inputBlocked = false;
  let verifierRejections = 0;

  type KAccumulator = {
    relevantRecall: ReturnType<typeof recallAccumulator>;
    equivalentRecall: ReturnType<typeof recallAccumulator>;
    relevantFound: number;
    relevantTotal: number;
    equivalentFound: number;
    equivalentTotal: number;
    falseRuleExclusions: number;
  };
  const recallAccByK = new Map<number, KAccumulator>();
  for (const k of kValues) {
    recallAccByK.set(k, {
      relevantRecall: recallAccumulator(),
      equivalentRecall: recallAccumulator(),
      relevantFound: 0,
      relevantTotal: 0,
      equivalentFound: 0,
      equivalentTotal: 0,
      falseRuleExclusions: 0,
    });
  }

  let realScenarioCount = 0;
  let controlScenarioCount = 0;

  for (const [index, input] of options.scenarios.entries()) {
    // Suite identifiers can contain private text. Report only the local position.
    const scenario = { ...input, id: `scenario-${index + 1}` };
    const activeRules = resolveAnalysisRules(
      scenario.rules,
      scenario.scope,
      scenario.asOf,
    );
    if (scenario.isControl) controlScenarioCount += 1;
    else realScenarioCount += 1;

    const base = selectBaseLayerCandidates({
      originEditions: scenario.originEditions,
      destinationEditions: scenario.destinationEditions,
      rules: activeRules,
      asOf: scenario.asOf,
      scope: scenario.scope,
      mobilityPeriod: scenario.mobilityPeriod,
      studentLanguages: scenario.studentLanguages,
      accreditedLanguages: scenario.accreditedLanguages,
      topK: maxK,
    });

    criticalErrors.push(
      ...auditBaseLayerInvariants({ ...scenario, rules: activeRules }, base),
    );

    const excludedDestIds = new Set(
      base.excludedByRule.map((entry) => normalizeId(entry.editionId)),
    );
    const rankedDestIds = base.allCandidates.map((c) =>
      normalizeId(c.edition.editionId),
    );
    const eligibleRelevant = scenario.pairs.filter(
      (p) =>
        isRuleEligible(p) &&
        (p.label === "equivalente" || p.label === "parcial"),
    );
    const eligibleEquivalent = scenario.pairs.filter(
      (p) => isRuleEligible(p) && p.label === "equivalente",
    );
    const falseExclusionsCount = scenario.pairs.filter(
      (p) =>
        isRuleEligible(p) &&
        excludedDestIds.has(normalizeId(p.destinationEditionId)),
    ).length;

    for (const k of kValues) {
      const acc = recallAccByK.get(k);
      if (!acc) continue;
      const topKSet = new Set(rankedDestIds.slice(0, k));
      acc.falseRuleExclusions += falseExclusionsCount;

      if (eligibleRelevant.length > 0) {
        const found = eligibleRelevant.filter((p) =>
          topKSet.has(normalizeId(p.destinationEditionId)),
        ).length;
        acc.relevantFound += found;
        acc.relevantTotal += eligibleRelevant.length;
        acc.relevantRecall.add(found / eligibleRelevant.length);
      }

      if (eligibleEquivalent.length > 0) {
        const found = eligibleEquivalent.filter((p) =>
          topKSet.has(normalizeId(p.destinationEditionId)),
        ).length;
        acc.equivalentFound += found;
        acc.equivalentTotal += eligibleEquivalent.length;
        acc.equivalentRecall.add(found / eligibleEquivalent.length);
      }
    }

    // Rank destinations globally, then score each annotated pair against
    // the same eligible corpus. The best origin's score belongs only to it.
    const thresholdContext = options.baseLayerThresholds
      ? {
          origins: new Map(
            scenario.originEditions.map((e) => [normalizeId(e.editionId), e]),
          ),
          destinations: new Map(
            base.allCandidates
              .slice(0, primaryK)
              .map((c) => [normalizeId(c.edition.editionId), c.edition]),
          ),
          corpus: createCandidateRankingCorpus(
            base.allCandidates.map((c) => c.edition),
          ),
        }
      : null;
    for (const pair of scenario.pairs) {
      const key = pairKey(pair.originEditionId, pair.destinationEditionId);
      baseOperationalPredictions.push({
        scenarioId: scenario.id,
        key,
        expected: pair.label,
        predicted: "sin_evaluar",
      });

      if (options.baseLayerThresholds && thresholdContext) {
        const origin = thresholdContext.origins.get(
          normalizeId(pair.originEditionId),
        );
        const destination = thresholdContext.destinations.get(
          normalizeId(pair.destinationEditionId),
        );
        let predicted: EvaluationPredictedLabel = "sin_evaluar";
        if (origin && destination) {
          const { hybridScore: score } = computePairHybridScore({
            origin,
            destination,
            corpus: thresholdContext.corpus,
          });
          if (score >= options.baseLayerThresholds.equivalenteMin)
            predicted = "equivalente";
          else if (score >= options.baseLayerThresholds.parcialMin)
            predicted = "parcial";
          else predicted = "no";
        }
        baseThresholdedPredictions.push({
          scenarioId: scenario.id,
          key,
          expected: pair.label,
          predicted,
        });
      }
    }

    const startedAt = performance.now();
    try {
      const outcome = await computeDestinationAnalysis({
        aiPort: options.aiPort,
        originEditions: scenario.originEditions,
        destinationEditions: scenario.destinationEditions,
        fragments: scenario.fragments,
        rules: scenario.rules,
        asOf: scenario.asOf,
        scope: scenario.scope,
        mobilityPeriod: scenario.mobilityPeriod,
        studentLanguages: scenario.studentLanguages,
        accreditedLanguages: scenario.accreditedLanguages,
        referenceLoad: scenario.referenceLoad,
        creditConversions: scenario.creditConversions,
        conditions: scenario.conditions,
        topK: primaryK,
        similarityModelVersion: options.similarityModelVersion,
        llmModelVersion: options.llmModelVersion,
        promptVersion: options.promptVersion,
      });
      latenciesMs.push(performance.now() - startedAt);
      if (outcome.partialReason) partialScenarios[outcome.partialReason] += 1;
      verifierRejections += outcome.discardedClaims.length;

      criticalErrors.push(...auditAnalysisOutcomeInvariants(scenario, outcome));
      llmPredictions.push(...mapOutcomeToPairPredictions(scenario, outcome));
    } catch (error) {
      latenciesMs.push(performance.now() - startedAt);
      if (error instanceof AiPiiInputError) {
        inputBlocked = true;
        criticalErrors.push({
          code: "DATOS",
          scenarioId: scenario.id,
          layer: "llm",
          detail: "AI port blocked input containing personal data",
        });
        for (const pair of scenario.pairs) {
          llmPredictions.push({
            scenarioId: scenario.id,
            key: pairKey(pair.originEditionId, pair.destinationEditionId),
            expected: pair.label,
            predicted: "sin_evaluar",
          });
        }
      } else {
        throw error;
      }
    }
  }

  const recallByK: RecallAtKMetric[] = kValues.map((k) => {
    const acc = recallAccByK.get(k);
    if (!acc) {
      return {
        k,
        relevantRecallMacro: 0,
        equivalentOnlyRecallMacro: 0,
        relevantFound: 0,
        relevantTotal: 0,
        equivalentFound: 0,
        equivalentTotal: 0,
        falseRuleExclusions: 0,
      };
    }
    return {
      k,
      relevantRecallMacro: roundMetric(acc.relevantRecall.mean() ?? 0),
      equivalentOnlyRecallMacro: roundMetric(acc.equivalentRecall.mean() ?? 0),
      relevantFound: acc.relevantFound,
      relevantTotal: acc.relevantTotal,
      equivalentFound: acc.equivalentFound,
      equivalentTotal: acc.equivalentTotal,
      falseRuleExclusions: acc.falseRuleExclusions,
    };
  });

  const baseLayerOperational = computeLayerMetrics(
    "base",
    baseOperationalPredictions,
  );
  const baseLayerThresholded = options.baseLayerThresholds
    ? computeLayerMetrics("base", baseThresholdedPredictions)
    : null;
  const llmLayer = computeLayerMetrics("llm", llmPredictions);

  const baselinePredictions = baseLayerThresholded
    ? baseThresholdedPredictions
    : baseOperationalPredictions;
  const baselineMetrics = baseLayerThresholded ?? baseLayerOperational;

  let pairsImproved = 0;
  let pairsRegressed = 0;
  for (let i = 0; i < llmPredictions.length; i += 1) {
    const baseItem = baselinePredictions[i];
    const llmItem = llmPredictions[i];
    if (!baseItem || !llmItem) continue;
    const baseOk = baseItem.predicted === baseItem.expected;
    const llmOk = llmItem.predicted === llmItem.expected;
    if (!baseOk && llmOk) pairsImproved += 1;
    else if (baseOk && !llmOk) pairsRegressed += 1;
  }

  const criticalErrorsByCode = createEmptyCriticalCounts();
  for (const err of criticalErrors) {
    criticalErrorsByCode[err.code] += 1;
  }

  const interrupted =
    inputBlocked ||
    partialScenarios.budget_exceeded > 0 ||
    partialScenarios.provider_error > 0 ||
    partialScenarios.invalid_output > 0 ||
    (mode !== "disabled" && partialScenarios.ai_disabled > 0);
  const latencyMs = computeLatencySummary(latenciesMs);
  const thresholdFailures: string[] = [];

  if (options.minRecallAtK !== undefined) {
    const recall = recallAccByK.get(primaryK)?.relevantRecall.mean() ?? null;
    // A mean exactly on the threshold may differ by one rounding unit.
    if (
      recall === null ||
      options.minRecallAtK - recall > Number.EPSILON * options.minRecallAtK
    ) {
      thresholdFailures.push(
        `recall@${primaryK} (${recall ?? "no relevant pairs"}) does not meet minimum threshold (${options.minRecallAtK})`,
      );
    }
  }

  if (latencyMs.p95 > maxP95LatencyMs) {
    thresholdFailures.push(
      `p95 latency (${latencyMs.p95} ms) exceeds maximum (${maxP95LatencyMs} ms)`,
    );
  }

  return {
    passed:
      !interrupted &&
      criticalErrors.length === 0 &&
      thresholdFailures.length === 0,
    generatedAt: (options.now ? options.now() : new Date()).toISOString(),
    scenarioCount: options.scenarios.length,
    realScenarioCount,
    controlScenarioCount,
    primaryK,
    recallByK,
    baseLayerOperational,
    baseLayerThresholded,
    llmLayer,
    judgment: { mode, partialScenarios, interrupted },
    llmDelta:
      !interrupted && llmLayer.assessedPairs > 0
        ? {
            baselineKind: baseLayerThresholded ? "thresholded" : "operational",
            totalAccuracyDelta: roundMetric(
              llmLayer.totalAccuracy - baselineMetrics.totalAccuracy,
            ),
            macroF1Delta: roundMetric(
              llmLayer.macroF1 - baselineMetrics.macroF1,
            ),
            coverageDelta: roundMetric(
              llmLayer.coverage - baselineMetrics.coverage,
            ),
            pairsImproved,
            pairsRegressed,
          }
        : null,
    verifierRejections,
    latencyMs,
    criticalErrors: criticalErrors.map(
      ({ editionId: _privateEditionId, ...finding }) => finding,
    ),
    criticalErrorsByCode,
    thresholdFailures,
  };
}

/**
 * Formats an `EvaluationGateReport` as a clean, PII-free Markdown summary
 * suitable for CLI output or PR comments prior to merging motor changes.
 */
export function formatEvaluationGateReport(
  report: EvaluationGateReport,
): string {
  const lines: string[] = [];
  const modeLabel = {
    disabled: "desactivado",
    simulated: "simulado",
    enabled: "activo",
  }[report.judgment.mode];
  const partial = report.judgment.partialScenarios;
  lines.push(
    `# Puerta de evaluación del motor (I2-11) — ${report.passed ? "APROBADA" : "BLOQUEADA"}`,
  );
  lines.push("");
  lines.push(
    `- Fecha (UTC): \`${report.generatedAt}\` · Escenarios: ${report.scenarioCount} (${report.realScenarioCount} reales, ${report.controlScenarioCount} de control)`,
  );
  lines.push(
    `- Errores críticos: **${report.criticalErrors.length}** (${criticalErrorCodes
      .map((code) => `${code}=${report.criticalErrorsByCode[code]}`)
      .join(", ")})`,
  );
  lines.push(
    `- Juicio ${modeLabel}${report.judgment.interrupted ? " (ejecución interrumpida)" : ""}. Escenarios parciales por IA desactivada (${partial.ai_disabled}), presupuesto (${partial.budget_exceeded}), proveedor (${partial.provider_error}) o salida inválida (${partial.invalid_output}).`,
  );
  lines.push(
    `- Latencia: p50=${report.latencyMs.p50.toFixed(2)} ms · p95=${report.latencyMs.p95.toFixed(2)} ms · max=${report.latencyMs.max.toFixed(2)} ms · Rechazos del verificador de citas: ${report.verifierRejections}`,
  );
  lines.push("");
  lines.push("## Recuperación de capa base (recall@K)");
  lines.push("");
  lines.push(
    "| K | recall@K (relevantes) | recall@K (solo equivalente) | Relevantes | Falsos descartes por norma |",
  );
  lines.push("| --- | --- | --- | --- | --- |");
  for (const row of report.recallByK) {
    lines.push(
      `| ${row.k}${row.k === report.primaryK ? " *" : ""} | ${row.relevantRecallMacro.toFixed(4)} | ${row.equivalentOnlyRecallMacro.toFixed(4)} | ${row.relevantFound}/${row.relevantTotal} | ${row.falseRuleExclusions} |`,
    );
  }
  lines.push("");
  lines.push("## Comparativa por capa (ADR-020)");
  lines.push("");
  lines.push(
    "| Capa | Pares | Cobertura | Exactitud total | Exactitud evaluados | F1 macro | Abstenciones |",
  );
  lines.push("| --- | --- | --- | --- | --- | --- | --- |");
  const rows: Array<[string, LayerEvaluationMetrics]> = [
    ["Capa base (operativa)", report.baseLayerOperational],
    ...(report.baseLayerThresholded
      ? ([["Capa base (umbrales)", report.baseLayerThresholded]] as Array<
          [string, LayerEvaluationMetrics]
        >)
      : []),
    [`Juicio ${modeLabel}`, report.llmLayer],
  ];
  for (const [label, m] of rows) {
    lines.push(
      `| ${label} | ${m.totalPairs} | ${m.coverage.toFixed(4)} | ${m.totalAccuracy.toFixed(4)} | ${m.assessedAccuracy === null ? "—" : m.assessedAccuracy.toFixed(4)} | ${m.macroF1.toFixed(4)} | ${m.abstentions} |`,
    );
  }
  lines.push("");
  if (report.llmDelta)
    lines.push(
      `- Aporte del LLM (${modeLabel}) frente a línea base (${report.llmDelta.baselineKind}): Δ exactitud=${report.llmDelta.totalAccuracyDelta >= 0 ? "+" : ""}${report.llmDelta.totalAccuracyDelta.toFixed(4)}, Δ F1 macro=${report.llmDelta.macroF1Delta >= 0 ? "+" : ""}${report.llmDelta.macroF1Delta.toFixed(4)}, pares ganados=${report.llmDelta.pairsImproved}, pares perdidos=${report.llmDelta.pairsRegressed}`,
    );

  if (report.thresholdFailures.length > 0) {
    lines.push("");
    lines.push("## Umbrales incumplidos");
    for (const failure of report.thresholdFailures) {
      lines.push(`- ${failure}`);
    }
  }

  if (report.criticalErrors.length > 0) {
    lines.push("");
    lines.push("## Errores críticos detectados (bloquean integración)");
    for (const err of report.criticalErrors) {
      lines.push(
        `- **[${err.code}]** escenario \`${err.scenarioId}\` (${err.layer})${err.editionId ? ` edición \`${err.editionId}\`` : ""}: ${err.detail}`,
      );
    }
  }

  return lines.join("\n");
}
