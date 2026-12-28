import type { AnalysisCourseEdition } from "@ea/catalog";
import type { RuleEvaluationInput, RuleType } from "@ea/institutions";
import type { MobilityPeriod } from "@ea/mobility";

/** Lifecycle states for an academic destination analysis (ARQUITECTURA §6). */
export const analysisStatuses = [
  "queued",
  "running",
  "completed",
  "failed",
  "needs_review",
] as const;
export type AnalysisStatus = (typeof analysisStatuses)[number];

/**
 * Honest block recommendation states (AR-12, D05).
 * Never uses "aprobado", "convalidado" or "reconocido".
 */
export const analysisBlockStatuses = [
  "recomendada",
  "condicional",
  "sin_evaluar",
] as const;
export type AnalysisBlockStatus = (typeof analysisBlockStatuses)[number];

/** Mandatory fixed product disclaimer persisted on every analysis (D05, I2-06a). */
export const ANALYSIS_DISCLAIMER =
  "Esto es una recomendación. Decide tu universidad." as const;

/** Mandatory partial-mode notice when AI is disabled or unavailable (AR-12, I2-06a). */
export const ANALYSIS_PARTIAL_NOTICE =
  "Parecido de temario, sin evaluar. La IA no estaba disponible o está desactivada; se muestran las candidatas ordenadas y los veredictos de normas con su cita. El análisis no se repite solo: vuelve a analizar más adelante." as const;

export const DEFAULT_SIMILARITY_MODEL_VERSION = "base-lexical-v1" as const;
export const DEFAULT_LLM_MODEL_VERSION = "fake-analysis-v1" as const;
export const DEFAULT_PROMPT_VERSION = "i2-06a.v4" as const;
export const DEFAULT_ANALYSIS_TOP_K = 10 as const;

export type AnalysisRuleVerdict = {
  ruleId: string | null;
  type: RuleType;
  verdict: "cumple" | "no_cumple" | "no_se_puede_comprobar";
  reason?: string;
  sourceUrl: string | null;
  sourceQuote: string | null;
};

export type AnalysisCreditConversion = NonNullable<
  RuleEvaluationInput["creditConversions"]
>[number];

export type AnalysisCreditAmount = {
  amount: string;
  system: string;
};

export type AnalysisRuleScope = {
  institutionId: string;
  centreId: string | null;
  degreeId: string;
  studyPlanId: string | null;
};

export type AnalysisEditionInput = AnalysisCourseEdition;

export type AnalysisFragmentInput = {
  id: string;
  extractionId: string;
  field: string;
  text: string;
  sourceUrl: string | null;
};

export type RawClaimCandidate = {
  fragmentId: string;
  quotedText: string;
  rationale: string;
};

export type VerifiedClaim = {
  fragmentId: string;
  quotedText: string;
  rationale: string;
  sourceUrl: string | null;
};

export type DiscardedClaimReason =
  | "empty_quote"
  | "unknown_fragment"
  | "non_thematic_fragment"
  | "not_literal_substring"
  | "empty_rationale"
  | "forbidden_wording";

export type DiscardedClaim = {
  fragmentId: string;
  quotedText: string;
  reason: DiscardedClaimReason;
};

export type CitationVerificationResult = {
  verified: VerifiedClaim[];
  discarded: DiscardedClaim[];
};

export type AnalysisDoubtDraft = {
  blockIndex: number | null;
  code: string;
  message: string;
  sourceUrl: string | null;
};

export type ProposedBlockInput = {
  originCourseEditionIds: readonly string[];
  destinationCourseEditionIds: readonly string[];
  proposedStatus: AnalysisBlockStatus;
  claims: readonly RawClaimCandidate[];
  doubts?: readonly {
    code: string;
    message: string;
    sourceUrl?: string | null;
  }[];
};

export type AnalysisBlockDraft = {
  blockIndex: number;
  originCourseEditionIds: string[];
  destinationCourseEditionIds: string[];
  status: AnalysisBlockStatus;
  originCreditsTotal: string;
  destinationCreditsTotal: string;
  creditsSystem: string;
  ruleVerdicts: AnalysisRuleVerdict[];
  claims: VerifiedClaim[];
  doubts: AnalysisDoubtDraft[];
};

export type AnalysisClaimRecord = {
  id: string;
  blockId: string;
  fragmentId: string;
  quotedText: string;
  rationale: string;
};

export type AnalysisDoubtRecord = {
  id: string;
  analysisId: string;
  blockId: string | null;
  code: string;
  message: string;
  sourceUrl: string | null;
};

export type AnalysisBlockRecord = {
  id: string;
  analysisId: string;
  blockIndex: number;
  originCourseEditionIds: string[];
  destinationCourseEditionIds: string[];
  status: AnalysisBlockStatus;
  originCreditsTotal: string;
  destinationCreditsTotal: string;
  creditsSystem: string;
  ruleVerdicts: AnalysisRuleVerdict[];
  claims: AnalysisClaimRecord[];
  doubts: AnalysisDoubtRecord[];
};

export type AnalysisChangeRecord = {
  kind: "course_edition_superseded" | "rule_version_published";
  previousVersionId: string;
  newVersionId: string;
  at: Date;
};

export type AnalysisDetailRecord = {
  id: string;
  userId: string;
  originInstitutionId: string;
  destinationInstitutionId: string;
  contextId: string;
  /**
   * Immutable fingerprint at request time. A queued job may run with updated
   * evidence or a newer prompt. Only the execution fingerprint in @ea/memory
   * determines whether the resulting analysis can be reused.
   */
  inputFingerprint: string;
  status: AnalysisStatus;
  isPartial: boolean;
  similarityModelVersion: string;
  llmModelVersion: string | null;
  promptVersion: string | null;
  ruleVerdicts: AnalysisRuleVerdict[];
  disclaimer: string;
  createdAt: Date;
  completedAt: Date | null;
  /**
   * When a change in a guide or rule marked this analysis for review
   * (`needs_review`), from its memory record; absent or null otherwise.
   */
  reviewMarkedAt?: Date | null;
  /**
   * Changes that marked this analysis for review, oldest first: a guide that
   * superseded an edition it used, or a new version of one of its rules.
   * Only `getDestinationAnalysis` reads them (one analysis at a time).
   */
  changes?: AnalysisChangeRecord[];
  /**
   * Course editions (origin and destination) the analysis read as input,
   * from its `@ea/memory` dependencies. They prove which edition of a chosen
   * course was used even when the course got no block. Only
   * `getDestinationAnalysis` reads them; empty when no memory was recorded.
   */
  inputEditionIds?: string[];
  blocks: AnalysisBlockRecord[];
  doubts: AnalysisDoubtRecord[];
};

export type BaseLayerCandidate = {
  edition: AnalysisEditionInput;
  screeningStatus: "candidata" | "no_confirmado";
  similarityScore: number;
  rankingMode?: "hybrid" | "lexical_only";
  lexicalScore?: number;
  vectorScore?: number | null;
  bestOriginEditionId?: string | null;
  /**
   * Initial hybrid scores per origin edition computed against the full
   * eligible destination catalogue before top-K truncation (D30, #338).
   */
  pairScoresByOriginEditionId?: ReadonlyMap<string, number>;
  periodVerdicts: AnalysisRuleVerdict[];
  languageVerdicts: AnalysisRuleVerdict[];
};

export type BaseLayerExcludedCourse = {
  editionId: string;
  code: string;
  periodVerdicts: AnalysisRuleVerdict[];
  languageVerdicts: AnalysisRuleVerdict[];
};

export type BaseLayerResult = {
  topCandidates: BaseLayerCandidate[];
  allCandidates: BaseLayerCandidate[];
  excludedByRule: BaseLayerExcludedCourse[];
  evaluatedRuleIds: string[];
};

export type ComputedAnalysisOutcome = {
  isPartial: boolean;
  partialReason:
    | "ai_disabled"
    | "budget_exceeded"
    | "provider_error"
    | "invalid_output"
    | null;
  similarityModelVersion: string;
  llmModelVersion: string | null;
  promptVersion: string | null;
  ruleVerdicts: AnalysisRuleVerdict[];
  blocks: AnalysisBlockDraft[];
  doubts: AnalysisDoubtDraft[];
  discardedClaims: DiscardedClaim[];
  disclaimer: typeof ANALYSIS_DISCLAIMER;
};

export type AnalysisAuthError =
  "unauthenticated" | "forbidden" | "mfa_required";

export type RequestAnalysisInput = {
  destinationInstitutionId: string;
  contextId?: string;
  ownerUserId?: string;
  academicYear?: string;
  asOf?: string;
  topK?: number;
  referenceLoad?: AnalysisCreditAmount;
  conditions?: Record<string, boolean | null>;
  creditConversions?: AnalysisCreditConversion[];
};

export type RequestAnalysisResult =
  | {
      ok: true;
      analysis: AnalysisDetailRecord;
      reused: boolean;
      enqueued: boolean;
      jobId: string | null;
    }
  | {
      ok: false;
      error:
        | AnalysisAuthError
        | "invalid"
        | "context_required"
        | "origin_courses_required"
        | "same_institution"
        | "analysis_capacity_exceeded"
        | "reference";
    };

export type GetAnalysisResult =
  | { ok: true; analysis: AnalysisDetailRecord }
  | { ok: false; error: AnalysisAuthError | "invalid" };

export type ListAnalysesResult =
  | { ok: true; analyses: AnalysisDetailRecord[] }
  | { ok: false; error: AnalysisAuthError | "invalid" };

export type AnalysisContextSummary = {
  contextId: string;
  userId: string;
  originInstitutionId: string;
  degreeId: string;
  studyPlanId: string | null;
  academicYear: string | null;
  period: MobilityPeriod;
  languages: string[];
  originCourseIds: string[];
};
