/** Candidate courses, evidence-based comparison, applicable rules, N:M blocks without double-counting credits, statuses (recommended, conditional, not assessed) and abstention. */
export const moduleInfo = { name: "engine", layer: "core" } as const;

export {
  buildPartialModeProposals,
  computeLexicalSimilarity,
  type PartialModeProposalOptions,
  type SelectBaseLayerCandidatesInput,
  selectBaseLayerCandidates,
} from "./analysis-base-layer.ts";
export {
  type BuildDisjointBlocksInput,
  type BuildDisjointBlocksResult,
  buildDisjointAnalysisBlocks,
  type EvaluateProposalMinimumLoadInput,
  evaluateProposalMinimumLoad,
  type ProposalRuleEvaluationResult,
  type ResolveHonestBlockStatusInput,
  resolveHonestBlockStatus,
} from "./analysis-blocks.ts";
export {
  containsForbiddenAcademicTerm,
  verifyLiteralCitations,
} from "./analysis-citations.ts";
export {
  type CreditSystemSumResult,
  compareExactCredits,
  ExactCreditError,
  formatExactDecimalUnits,
  parseExactDecimalUnits,
  sumEditionCredits,
  sumExactCredits,
} from "./analysis-credits.ts";
export {
  type AnalyzeDestinationJobPayload,
  analyzeDestinationJobPayloadSchema,
  engineAnalyzeDestinationJob,
  engineIndexEditionEmbeddingJob,
  type IndexEditionEmbeddingJobPayload,
  indexEditionEmbeddingJobPayloadSchema,
} from "./analysis-jobs.ts";
export {
  type BuildPromptDocumentsInput,
  buildAnalysisPromptDocuments,
  type ComputeDestinationAnalysisInput,
  computeDestinationAnalysis,
} from "./analysis-llm.ts";
export {
  AnalysisContextMissingError,
  AnalysisNotFoundError,
  getDestinationAnalysis,
  listDestinationAnalyses,
  listOriginAnalysisEditions,
  type RequestAnalysisOptions,
  type RunAnalysisOptions,
  type RunAnalysisResult,
  requestDestinationAnalysis,
  runDestinationAnalysis,
  selectOneCurrentEditionPerCourse,
} from "./analysis-service.ts";
export {
  ANALYSIS_DISCLAIMER,
  ANALYSIS_PARTIAL_NOTICE,
  type AnalysisAuthError,
  type AnalysisBlockDraft,
  type AnalysisBlockRecord,
  type AnalysisBlockStatus,
  type AnalysisChangeRecord,
  type AnalysisClaimRecord,
  type AnalysisContextSummary,
  type AnalysisCreditAmount,
  type AnalysisCreditConversion,
  type AnalysisDetailRecord,
  type AnalysisDoubtDraft,
  type AnalysisDoubtRecord,
  type AnalysisEditionInput,
  type AnalysisFragmentInput,
  type AnalysisRuleScope,
  type AnalysisRuleVerdict,
  type AnalysisStatus,
  analysisBlockStatuses,
  analysisStatuses,
  type BaseLayerCandidate,
  type BaseLayerExcludedCourse,
  type BaseLayerResult,
  type CitationVerificationResult,
  type ComputedAnalysisOutcome,
  DEFAULT_ANALYSIS_TOP_K,
  DEFAULT_LLM_MODEL_VERSION,
  DEFAULT_PROMPT_VERSION,
  DEFAULT_SIMILARITY_MODEL_VERSION,
  type DiscardedClaim,
  type DiscardedClaimReason,
  type GetAnalysisResult,
  type ListAnalysesResult,
  type ProposedBlockInput,
  type RawClaimCandidate,
  type RequestAnalysisInput,
  type RequestAnalysisResult,
  type VerifiedClaim,
} from "./analysis-types.ts";
export {
  analysisIdSchema,
  type LlmAnalysisOutput,
  llmAnalysisBlockSchema,
  llmAnalysisClaimSchema,
  llmAnalysisDoubtSchema,
  llmAnalysisOutputSchema,
  type ParsedRequestAnalysisInput,
  requestAnalysisInputSchema,
} from "./analysis-validation.ts";
export {
  type CandidateRankingCorpus,
  type CandidateRankingMode,
  type ComputePairHybridScoreInput,
  computeCosineSimilarity,
  computeMultilingualLexicalSimilarity,
  computePairHybridScore,
  computeRawCosineSimilarity,
  computeVectorSimilarity,
  createCandidateRankingCorpus,
  DEFAULT_HYBRID_LEXICAL_WEIGHT,
  DEFAULT_HYBRID_VECTOR_WEIGHT,
  LEXICAL_BM25_WEIGHT,
  LEXICAL_NGRAM_WEIGHT,
  normalizeAcademicText,
  type PairHybridScore,
  type RankCandidateEditionsInput,
  type RankedCandidateScore,
  type RankedCandidateScoreWithPairs,
  rankCandidateEditions,
  rankCandidateEditionsWithPairScores,
} from "./candidate-ranking.ts";
export {
  aggregateDimensionCompatibility,
  type EvaluateLanguageInput,
  type EvaluatePeriodInput,
  evaluateLanguageCompatibility,
  evaluatePeriodCompatibility,
} from "./compatibility.ts";
export {
  computeGuideCoverage,
  selectCurrentEditionsPerCourse,
} from "./coverage.ts";
export {
  DEFAULT_EMBEDDING_SCHEMA_VERSION,
  type IndexEditionEmbeddingOptions,
  type IndexEditionEmbeddingResult,
  indexEditionEmbedding,
  loadStoredVectorsForEditions,
} from "./edition-embeddings.ts";
export {
  EvaluationDatasetError,
  parseEvaluationSuiteJson,
  parsePublicEvaluationCsv,
} from "./evaluation-csv.ts";
export { createSyntheticEvaluationFixture } from "./evaluation-fixture.ts";
export {
  auditAnalysisOutcomeInvariants,
  auditBaseLayerInvariants,
  formatEvaluationGateReport,
  runEvaluationGate,
} from "./evaluation-gate.ts";
export {
  type BaseLayerLabelThresholds,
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
  type EvaluationPublicCsvRow,
  type EvaluationScenarioInput,
  evaluationLabelSchema,
  evaluationLabels,
  type LabelScoreMetrics,
  type LatencySummaryMs,
  type LayerEvaluationMetrics,
  type LlmLayerDelta,
  type RecallAtKMetric,
  type RegulatoryEligibility,
  regulatoryEligibilitySchema,
  regulatoryEligibilityValues,
} from "./evaluation-types.ts";
export {
  classifyScreenedCourse,
  screenDestinations,
} from "./screening.ts";
export { screenDestinationsForStudent } from "./service.ts";
export {
  type CompatibilityStatus,
  type CourseScreeningStatus,
  type DestinationOfferMetadata,
  type DestinationScreeningItem,
  type DestinationScreeningReport,
  type DestinationScreeningStatus,
  type DimensionCompatibility,
  type GuideCoverage,
  type GuideCoverageStatus,
  type RuleCitation,
  SCREENING_DISCLAIMER,
  SCREENING_VERSION,
  type ScreenDestinationsInput,
  type ScreenDestinationsResult,
  type ScreenedCourse,
  type ScreeningError,
  type ScreeningQueryOptions,
  type ScreeningRuleScope,
  type ScreeningStudentInput,
} from "./types.ts";
export {
  type ParsedScreeningQuery,
  screeningQuerySchema,
} from "./validation.ts";
