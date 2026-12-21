import type { RuleRecord } from "@ea/institutions";
import type { MobilityPeriod } from "@ea/mobility";
import type {
  AnalysisDoubtDraft,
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

export type PartialModeAllocation = {
  proposals: ProposedBlockInput[];
  /**
   * Origin courses that received no candidate because every candidate was
   * already assigned to another origin course, in the order they were tried.
   */
  originsWithoutCandidate: AnalysisEditionInput[];
};

/**
 * Allocates candidates to origin courses for partial mode (AI disabled, budget
 * exceeded or provider unavailable; AR-12) and reports the origin courses that
 * ran out of candidates, so the caller can explain each one.
 * Uses each candidate's initial full-catalogue pair scores when available
 * (D30, #338) so top-K truncation does not invert surviving candidates.
 * The allocation rule is the greedy one in origin-code order; it is not
 * changed here (the joint rule is only rehearsed in tests, #29).
 */
export function allocatePartialMode(
  originEditions: readonly AnalysisEditionInput[],
  candidates: readonly BaseLayerCandidate[],
  options: PartialModeProposalOptions = {},
): PartialModeAllocation {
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
  const originsWithoutCandidate: AnalysisEditionInput[] = [];

  for (const origin of orderedOrigins) {
    const bestCandidate = pickPartialModeCandidate(
      origin,
      candidates,
      usedDestinationIds,
      getFallbackCorpus,
      options,
    );
    if (!bestCandidate) {
      originsWithoutCandidate.push(origin);
      continue;
    }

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

  return { proposals, originsWithoutCandidate };
}

/**
 * Builds deterministic, disjoint `sin_evaluar` block proposals for partial mode.
 * Each block carries an explicit "parecido de temario, sin evaluar" note and
 * zero LLM claims. See `allocatePartialMode` for the origins left without one.
 */
export function buildPartialModeProposals(
  originEditions: readonly AnalysisEditionInput[],
  candidates: readonly BaseLayerCandidate[],
  options: PartialModeProposalOptions = {},
): ProposedBlockInput[] {
  return allocatePartialMode(originEditions, candidates, options).proposals;
}

export const ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE =
  "origin_without_candidate_k_cut" as const;
export const ORIGIN_WITHOUT_CANDIDATE_EXHAUSTED_CODE =
  "origin_without_candidate_catalogue_exhausted" as const;

/**
 * Names the course by its title. The code is only a fallback: numeric codes that
 * start with "00" read as a phone number to the personal-data scan, and the
 * title is what the student recognises.
 */
function describeOriginCourse(origin: AnalysisEditionInput): string {
  return origin.title.trim() || origin.code.trim() || "sin título";
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

export type OriginExhaustionInput = {
  originsWithoutCandidate: readonly AnalysisEditionInput[];
  /** Number of origin courses in the analysis. */
  originCount: number;
  /** Candidates kept after the top-K cut (the ones that were allocated). */
  consideredCount: number;
  /** Candidates that passed the period and language rules, before the cut. */
  eligibleCount: number;
  /** Destination guides excluded by a cited period or language rule. */
  excludedByRuleCount: number;
};

/**
 * Explains, for each origin course left without a candidate in partial mode,
 * why it ran out and how to widen the search (I2-05, #29). It never proposes a
 * block, a candidate or an outcome for that course: the abstention stays.
 * Two distinct reasons:
 * - `k_cut`: eligible guides exist beyond the top-K cut, so asking for more
 *   candidates would give the course at least one;
 * - `catalogue_exhausted`: every eligible guide was already considered, so a
 *   larger K changes nothing; only more guides or a review of the rule
 *   exclusions can.
 * Returns analysis-level doubts (no block exists for these courses).
 */
export function buildOriginExhaustionDoubts(
  input: OriginExhaustionInput,
): AnalysisDoubtDraft[] {
  const { originsWithoutCandidate, originCount, consideredCount } = input;
  if (originsWithoutCandidate.length === 0 || input.eligibleCount === 0) {
    // With no eligible guide at all, `no_eligible_candidates` already applies.
    return [];
  }

  const beyondCut = input.eligibleCount - consideredCount;
  const neededCandidates = Math.min(originCount, input.eligibleCount);
  const shortCatalogue =
    originCount > input.eligibleCount
      ? `Aun considerándolas todas, solo hay ${input.eligibleCount} ${plural(input.eligibleCount, "guía elegible", "guías elegibles")} para ${originCount} asignaturas de origen, así que no todas tendrán candidata. `
      : "";

  return originsWithoutCandidate.map((origin) => {
    const label = describeOriginCourse(origin);
    if (beyondCut > 0) {
      return {
        blockIndex: null,
        code: ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE,
        message:
          `La asignatura de origen «${label}» se ha quedado sin candidata en el destino: ` +
          `las ${consideredCount} candidatas consideradas (las más parecidas en conjunto) ya están asignadas a otras asignaturas de origen. ` +
          `Quedan ${beyondCut} ${plural(beyondCut, "guía elegible", "guías elegibles")} del destino fuera de esa selección. ` +
          `Para ampliar la búsqueda hay que considerar al menos ${neededCandidates} candidatas; ` +
          "las que se añadan tendrán menos parecido de temario. " +
          shortCatalogue +
          "No se propone ningún bloque para esta asignatura.",
        sourceUrl: null,
      };
    }
    const excluded =
      input.excludedByRuleCount > 0
        ? ` o revisar ${input.excludedByRuleCount} ${plural(input.excludedByRuleCount, "guía excluida", "guías excluidas")} por normas citadas de periodo o idioma`
        : "";
    return {
      blockIndex: null,
      code: ORIGIN_WITHOUT_CANDIDATE_EXHAUSTED_CODE,
      message:
        `La asignatura de origen «${label}» se ha quedado sin candidata en el destino: ` +
        `solo hay ${input.eligibleCount} ${plural(input.eligibleCount, "guía elegible", "guías elegibles")} ` +
        `para ${originCount} asignaturas de origen y ya están asignadas a otras. ` +
        "Considerar más candidatas no cambia este resultado. " +
        `Para ampliar la búsqueda hace falta que se publiquen más guías del destino${excluded}. ` +
        "No se propone ningún bloque para esta asignatura.",
      sourceUrl: null,
    };
  });
}
