import type { AiPort } from "@ea/ai-port";
import type { RuleRecord } from "@ea/institutions";
import type { MobilityPeriod } from "@ea/mobility";
import { z } from "zod";
import type {
  AnalysisCreditAmount,
  AnalysisCreditConversion,
  AnalysisEditionInput,
  AnalysisFragmentInput,
  AnalysisRuleScope,
  ComputedAnalysisOutcome,
} from "./analysis-types.ts";

/** Ground-truth academic labels from I2-03 (#27). */
export const evaluationLabels = ["equivalente", "parcial", "no"] as const;
export type EvaluationLabel = (typeof evaluationLabels)[number];

/** Predicted label including honest operational abstention (`sin_evaluar`). */
export type EvaluationPredictedLabel = EvaluationLabel | "sin_evaluar";

/** Regulatory eligibility annotated separately in the private I2-03 manifest. */
export const regulatoryEligibilityValues = [
  "compatible",
  "incompatible",
  "desconocida",
] as const;
export type RegulatoryEligibility =
  (typeof regulatoryEligibilityValues)[number];

/** Critical invariant failure codes defined in I2-03 (#27) and enforced by I2-11 (#35). */
export const criticalErrorCodes = [
  "PERIODO",
  "IDIOMA",
  "CREDITOS",
  "EVIDENCIA",
  "ESTADO",
  "DATOS",
] as const;
export type CriticalErrorCode = (typeof criticalErrorCodes)[number];

export const DEFAULT_EVALUATION_K_VALUES = [5, 10, 15, 20] as const;
export const DEFAULT_EVALUATION_MAX_P95_MS = 120_000;

export const evaluationLabelSchema = z.enum(evaluationLabels);
export const regulatoryEligibilitySchema = z.enum(regulatoryEligibilityValues);

/** Public 3-column CSV row schema (`origin_edition_id,destination_edition_id,label`, I2-03). */
export type EvaluationPublicCsvRow = {
  originEditionId: string;
  destinationEditionId: string;
  label: EvaluationLabel;
};

export type EvaluationPairExpectation = {
  originEditionId: string;
  destinationEditionId: string;
  label: EvaluationLabel;
  periodEligibility?: RegulatoryEligibility;
  languageEligibility?: RegulatoryEligibility;
};

export type EvaluationScenarioInput = {
  id: string;
  pilot?: string;
  isControl?: boolean;
  originEditions: readonly AnalysisEditionInput[];
  destinationEditions: readonly AnalysisEditionInput[];
  fragments: readonly AnalysisFragmentInput[];
  rules: readonly RuleRecord[];
  asOf: string;
  scope: AnalysisRuleScope;
  mobilityPeriod: MobilityPeriod;
  studentLanguages: readonly string[];
  accreditedLanguages?: readonly string[];
  referenceLoad?: AnalysisCreditAmount;
  creditConversions?: readonly AnalysisCreditConversion[];
  conditions?: Readonly<Record<string, boolean | null>>;
  pairs: readonly EvaluationPairExpectation[];
};

export type BaseLayerLabelThresholds = {
  equivalenteMin: number;
  parcialMin: number;
};

export type EvaluationGateOptions = {
  scenarios: readonly EvaluationScenarioInput[];
  aiPort: AiPort;
  kValues?: readonly number[];
  primaryK?: number;
  minRecallAtK?: number;
  maxP95LatencyMs?: number;
  baseLayerThresholds?: BaseLayerLabelThresholds;
  similarityModelVersion?: string;
  llmModelVersion?: string;
  promptVersion?: string;
  now?: () => Date;
};

export type CriticalErrorFinding = {
  code: CriticalErrorCode;
  scenarioId: string;
  layer: "base" | "llm";
  detail: string;
  editionId?: string;
};

export type RecallAtKMetric = {
  k: number;
  relevantRecallMacro: number;
  equivalentOnlyRecallMacro: number;
  relevantFound: number;
  relevantTotal: number;
  equivalentFound: number;
  equivalentTotal: number;
  falseRuleExclusions: number;
};

export type LabelScoreMetrics = {
  support: number;
  truePositives: number;
  predicted: number;
  precision: number;
  recall: number;
  f1: number;
};

export type ConfusionMatrix = Record<
  EvaluationLabel,
  Record<EvaluationPredictedLabel, number>
>;

export type LayerEvaluationMetrics = {
  layer: "base" | "llm";
  totalPairs: number;
  assessedPairs: number;
  abstentions: number;
  coverage: number;
  totalAccuracy: number;
  assessedAccuracy: number | null;
  macroF1: number;
  perLabel: Record<EvaluationLabel, LabelScoreMetrics>;
  confusionMatrix: ConfusionMatrix;
};

export type LlmLayerDelta = {
  baselineKind: "operational" | "thresholded";
  totalAccuracyDelta: number;
  macroF1Delta: number;
  coverageDelta: number;
  pairsImproved: number;
  pairsRegressed: number;
};

export type LatencySummaryMs = {
  p50: number;
  p95: number;
  max: number;
};

export type EvaluationGateReport = {
  passed: boolean;
  generatedAt: string;
  scenarioCount: number;
  realScenarioCount: number;
  controlScenarioCount: number;
  primaryK: number;
  recallByK: readonly RecallAtKMetric[];
  baseLayerOperational: LayerEvaluationMetrics;
  baseLayerThresholded: LayerEvaluationMetrics | null;
  llmLayer: LayerEvaluationMetrics;
  judgment: {
    mode: "disabled" | "simulated" | "enabled";
    partialScenarios: Record<
      NonNullable<ComputedAnalysisOutcome["partialReason"]>,
      number
    >;
    interrupted: boolean;
  };
  /** Only comparable when the run completed and at least one pair was assessed. */
  llmDelta: LlmLayerDelta | null;
  verifierRejections: number;
  latencyMs: LatencySummaryMs;
  criticalErrors: readonly CriticalErrorFinding[];
  criticalErrorsByCode: Record<CriticalErrorCode, number>;
  thresholdFailures: readonly string[];
};
