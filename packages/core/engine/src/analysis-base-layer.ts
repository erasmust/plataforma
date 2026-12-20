import type { RuleRecord } from "@ea/institutions";
import type { MobilityPeriod } from "@ea/mobility";
import type {
  AnalysisEditionInput,
  AnalysisRuleScope,
  AnalysisRuleVerdict,
  BaseLayerCandidate,
  BaseLayerExcludedCourse,
  BaseLayerResult,
  ProposedBlockInput,
} from "./analysis-types.ts";
import { DEFAULT_ANALYSIS_TOP_K } from "./analysis-types.ts";
import {
  type CandidateRankingCorpus,
  computePairHybridScore,
  createCandidateRankingCorpus,
  rankCandidateEditionsWithPairScores,
} from "./candidate-ranking.ts";
import {
  evaluateLanguageCompatibility,
  evaluatePeriodCompatibility,
} from "./compatibility.ts";
import { classifyScreenedCourse } from "./screening.ts";

function tokenizeAcademicText(text: string): Set<string> {
  const normalized = text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
  const tokens = normalized.split(/[^a-z0-9]+/g);
  const result = new Set<string>();
  for (const token of tokens) {
    if (token.length >= 3) {
      result.add(token);
    }
  }
  return result;
}

/**
 * Deterministic, zero-network lexical Jaccard similarity between two academic
 * texts in `[0, 1]`. Kept for backwards compatibility alongside the I2-05a
 * hybrid multilingual ranker in `./candidate-ranking.ts`.
 */
export function computeLexicalSimilarity(
  leftText: string,
  rightText: string,
): number {
  const leftTokens = tokenizeAcademicText(leftText);
  const rightTokens = tokenizeAcademicText(rightText);
  if (leftTokens.size === 0 || rightTokens.size === 0) return 0;

  let intersection = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) {
      intersection += 1;
    }
  }
  const union = leftTokens.size + rightTokens.size - intersection;
  if (union === 0) return 0;
  return Math.round((intersection / union) * 1_000_000) / 1_000_000;
}

export type SelectBaseLayerCandidatesInput = {
  originEditions: readonly AnalysisEditionInput[];
  destinationEditions: readonly AnalysisEditionInput[];
  rules: readonly RuleRecord[];
  asOf: string;
  scope: AnalysisRuleScope;
  mobilityPeriod: MobilityPeriod;
  studentLanguages: readonly string[];
  accreditedLanguages?: readonly string[];
  topK?: number;
  vectorsByEditionId?: ReadonlyMap<string, readonly number[]>;
  vectorWeight?: number;
  lexicalWeight?: number;
};

/**
 * Runs the reproducible, zero-external-call base layer (I2-05a, ADR-020, AR-12):
 * 1. Filters destination editions ONLY by period and language when data is
 *    known and a sourced institutional rule declares them incompatible.
 *    Unknown data is NEVER excluded (`no_confirmado` stays eligible).
 * 2. Credits NEVER filter individual candidate courses (they apply at block
 *    and proposal level).
 * 3. Ranks eligible candidates deterministically by hybrid multilingual
 *    similarity (BM25 + character n-grams blended with stored embeddings when
 *    available, degrading gracefully to `lexical_only` when AI is off) and
 *    selects the top K candidates for LLM judgment (or partial-mode output).
 */
export function selectBaseLayerCandidates(
  input: SelectBaseLayerCandidatesInput,
): BaseLayerResult {
  const topK = Math.max(1, input.topK ?? DEFAULT_ANALYSIS_TOP_K);

  const eligibleEntries: Array<{
    edition: AnalysisEditionInput;
    screeningStatus: "candidata" | "no_confirmado";
    periodVerdicts: AnalysisRuleVerdict[];
    languageVerdicts: AnalysisRuleVerdict[];
  }> = [];
  const excludedByRule: BaseLayerExcludedCourse[] = [];
  const evaluatedRuleIds = new Set<string>();

  for (const edition of input.destinationEditions) {
    const period = evaluatePeriodCompatibility({
      rules: input.rules,
      asOf: input.asOf,
      scope: input.scope,
      mobilityPeriod: input.mobilityPeriod,
      teachingPeriod: edition.periodNormalized,
    });
    const language = evaluateLanguageCompatibility({
      rules: input.rules,
      asOf: input.asOf,
      scope: input.scope,
      teachingLanguages: edition.languages,
      declaredLanguages: input.studentLanguages,
      accreditedLanguages: input.accreditedLanguages,
    });

    const periodVerdicts: AnalysisRuleVerdict[] = period.citations.map((c) => {
      evaluatedRuleIds.add(c.ruleId);
      return {
        ruleId: c.ruleId,
        type: c.type,
        verdict: c.verdict,
        ...(c.reason ? { reason: c.reason } : {}),
        sourceUrl: c.sourceUrl,
        sourceQuote: c.sourceQuote,
      };
    });
    const languageVerdicts: AnalysisRuleVerdict[] = language.citations.map(
      (c) => {
        evaluatedRuleIds.add(c.ruleId);
        return {
          ruleId: c.ruleId,
          type: c.type,
          verdict: c.verdict,
          ...(c.reason ? { reason: c.reason } : {}),
          sourceUrl: c.sourceUrl,
          sourceQuote: c.sourceQuote,
        };
      },
    );

    const screeningStatus = classifyScreenedCourse(period, language);
    if (screeningStatus === "excluida_por_norma") {
      excludedByRule.push({
        editionId: edition.editionId,
        code: edition.code,
        periodVerdicts,
        languageVerdicts,
      });
      continue;
    }

    eligibleEntries.push({
      edition,
      screeningStatus,
      periodVerdicts,
      languageVerdicts,
    });
  }

  const rankedScores = rankCandidateEditionsWithPairScores({
    originEditions: input.originEditions,
    destinationEditions: eligibleEntries.map((entry) => entry.edition),
    vectorsByEditionId: input.vectorsByEditionId,
    vectorWeight: input.vectorWeight,
    lexicalWeight: input.lexicalWeight,
  });
  const scoreByEditionId = new Map(
    rankedScores.map((score) => [score.editionId, score]),
  );

  const allCandidates: BaseLayerCandidate[] = eligibleEntries.map((entry) => {
    const score = scoreByEditionId.get(entry.edition.editionId);
    const pairScoresByOriginEditionId = score
      ? new Map(
          [...score.pairScoresByOriginEditionId.entries()].map(
            ([originId, pair]) => [originId, pair.hybridScore],
          ),
        )
      : undefined;
    return {
      edition: entry.edition,
      screeningStatus: entry.screeningStatus,
      similarityScore: score?.hybridScore ?? 0,
      rankingMode: score?.mode ?? "lexical_only",
      lexicalScore: score?.lexicalScore ?? 0,
      vectorScore: score?.vectorScore ?? null,
      bestOriginEditionId: score?.bestOriginEditionId ?? null,
      ...(pairScoresByOriginEditionId ? { pairScoresByOriginEditionId } : {}),
      periodVerdicts: entry.periodVerdicts,
      languageVerdicts: entry.languageVerdicts,
    };
  });

  allCandidates.sort((left, right) => {
    if (left.similarityScore !== right.similarityScore) {
      return right.similarityScore - left.similarityScore;
    }
    const leftLexical = left.lexicalScore ?? left.similarityScore;
    const rightLexical = right.lexicalScore ?? right.similarityScore;
    if (leftLexical !== rightLexical) {
      return rightLexical - leftLexical;
    }
    if (left.screeningStatus !== right.screeningStatus) {
      return left.screeningStatus === "candidata" ? -1 : 1;
    }
    if (left.edition.code !== right.edition.code) {
      return left.edition.code < right.edition.code ? -1 : 1;
    }
    if (left.edition.editionId !== right.edition.editionId) {
      return left.edition.editionId < right.edition.editionId ? -1 : 1;
    }
    return 0;
  });

  return {
    topCandidates: allCandidates.slice(0, topK),
    allCandidates,
    excludedByRule,
    evaluatedRuleIds: [...evaluatedRuleIds].sort(),
  };
}

export type PartialModeProposalOptions = {
  vectorsByEditionId?: ReadonlyMap<string, readonly number[]>;
  vectorWeight?: number;
  lexicalWeight?: number;
};

function compareOriginsByCode(
  left: AnalysisEditionInput,
  right: AnalysisEditionInput,
): number {
  if (left.code !== right.code) {
    return left.code < right.code ? -1 : 1;
  }
  if (left.editionId !== right.editionId) {
    return left.editionId < right.editionId ? -1 : 1;
  }
  return 0;
}

function isBetterPartialCandidate(
  candidate: BaseLayerCandidate,
  pairScore: number,
  bestCandidate: BaseLayerCandidate | null,
  bestScore: number,
): boolean {
  if (bestCandidate === null || pairScore > bestScore) {
    return true;
  }
  if (pairScore !== bestScore) {
    return false;
  }
  if (candidate.edition.code !== bestCandidate.edition.code) {
    return candidate.edition.code < bestCandidate.edition.code;
  }
  return candidate.edition.editionId < bestCandidate.edition.editionId;
}

function pickPartialModeCandidate(
  origin: AnalysisEditionInput,
  candidates: readonly BaseLayerCandidate[],
  usedDestinationIds: ReadonlySet<string>,
  getFallbackCorpus: () => CandidateRankingCorpus,
  options: PartialModeProposalOptions,
): BaseLayerCandidate | null {
  let bestCandidate: BaseLayerCandidate | null = null;
  let bestScore = -1;

  for (const candidate of candidates) {
    if (usedDestinationIds.has(candidate.edition.editionId)) continue;
    const preserved = candidate.pairScoresByOriginEditionId?.get(
      origin.editionId,
    );
    const pairScore =
      preserved !== undefined && Number.isFinite(preserved)
        ? preserved
        : computePairHybridScore({
            origin,
            destination: candidate.edition,
            corpus: getFallbackCorpus(),
            vectorsByEditionId: options.vectorsByEditionId,
            vectorWeight: options.vectorWeight,
            lexicalWeight: options.lexicalWeight,
          }).hybridScore;

    if (
      isBetterPartialCandidate(candidate, pairScore, bestCandidate, bestScore)
    ) {
      bestCandidate = candidate;
      bestScore = pairScore;
    }
  }

  return bestCandidate;
}

/**
 * Builds deterministic, disjoint `sin_evaluar` block proposals for partial mode
 * (AI disabled, budget exceeded, or provider unavailable; AR-12).
 * Uses each candidate's initial full-catalogue pair scores when available
 * (D30, #338) so top-K truncation does not invert surviving candidates.
 * Each block carries an explicit "parecido de temario, sin evaluar" note and
 * zero LLM claims.
 */
export function buildPartialModeProposals(
  originEditions: readonly AnalysisEditionInput[],
  candidates: readonly BaseLayerCandidate[],
  options: PartialModeProposalOptions = {},
): ProposedBlockInput[] {
  if (originEditions.length === 0 || candidates.length === 0) {
    return [];
  }

  let fallbackCorpus: CandidateRankingCorpus | null = null;
  const getFallbackCorpus = (): CandidateRankingCorpus => {
    fallbackCorpus ??= createCandidateRankingCorpus(
      candidates.map((candidate) => candidate.edition),
    );
    return fallbackCorpus;
  };

  const orderedOrigins = [...originEditions].sort(compareOriginsByCode);
  const usedDestinationIds = new Set<string>();
  const proposals: ProposedBlockInput[] = [];

  for (const origin of orderedOrigins) {
    const bestCandidate = pickPartialModeCandidate(
      origin,
      candidates,
      usedDestinationIds,
      getFallbackCorpus,
      options,
    );
    if (!bestCandidate) break;

    usedDestinationIds.add(bestCandidate.edition.editionId);
    proposals.push({
      originCourseEditionIds: [origin.editionId],
      destinationCourseEditionIds: [bestCandidate.edition.editionId],
      proposedStatus: "sin_evaluar",
      claims: [],
      doubts: [
        {
          code: "partial_mode_unassessed",
          message:
            "Parecido de temario, sin evaluar: ordenación preliminar sin evaluación de IA.",
          sourceUrl: bestCandidate.edition.sourceUrl,
        },
      ],
    });
  }

  return proposals;
}
