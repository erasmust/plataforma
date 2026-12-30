import { createHash } from "node:crypto";
import type { RuleRecord } from "@ea/institutions";
import {
  type AnalysisCreditAmount,
  type AnalysisCreditConversion,
  type AnalysisEditionInput,
  type AnalysisRuleScope,
  DEFAULT_ANALYSIS_TOP_K,
} from "./analysis-types.ts";
import { evaluateLanguageCompatibility } from "./compatibility.ts";

/** Raise it when the same inputs give other blocks, so that memory does not
 * bring back the previous outcome. Version 2: a block takes the weakest verdict
 * of its courses. */
const BLOCK_POLICY_VERSION = 2;

/** Raise it when `candidate-ranking.ts` or its glossary can order the same
 * guides differently: the order decides which ones reach the model. It is
 * separate from the similarity model version, which also names the stored
 * vectors and must not change with it. Version 2: academic glossary (D53). */
export const CANDIDATE_ORDER_VERSION = 2;

type EvaluationInput = {
  scope: AnalysisRuleScope;
  asOf: string;
  rules: readonly RuleRecord[];
  destinations: readonly Pick<
    AnalysisEditionInput,
    "editionId" | "languages"
  >[];
  declared: readonly string[];
  accredited?: readonly string[];
  topK?: number;
  conditions?: Readonly<Record<string, boolean | null>>;
  referenceLoad?: AnalysisCreditAmount;
  creditConversions?: readonly AnalysisCreditConversion[];
};

/** Reuse only equivalent academic results. Neither a profile nor a digest of a
 * student's language list belongs in memory. Compute the same per-edition
 * compatibility used for both screening and the final N:M verdicts. */
export function analysisEvaluationDigest(input: EvaluationInput): string {
  const language = input.destinations.map((edition) => {
    const result = evaluateLanguageCompatibility({
      rules: input.rules,
      scope: input.scope,
      asOf: input.asOf,
      teachingLanguages: edition.languages,
      declaredLanguages: input.declared,
      accreditedLanguages: input.accredited,
    });
    return {
      id: edition.editionId,
      status: result.status,
      reason: result.reason,
      verdicts: result.citations.map((v) => [v.ruleId, v.verdict, v.reason]),
    };
  });
  language.sort((a, b) => (a.id < b.id ? -1 : Number(a.id > b.id)));
  const load = input.referenceLoad;
  const { centreId, degreeId, studyPlanId } = input.scope;
  const evaluation = {
    blockPolicy: BLOCK_POLICY_VERSION,
    candidateOrder: CANDIDATE_ORDER_VERSION,
    scope: [centreId, degreeId, studyPlanId],
    language,
    topK: input.topK ?? DEFAULT_ANALYSIS_TOP_K,
    referenceLoad: load ? [load.amount, load.system] : null,
    conditions: Object.keys(input.conditions ?? {})
      .sort()
      .map((key) => [key, input.conditions?.[key]]),
    // The evaluator checks every matching conversion and abstains on a
    // conflict, independently of order. Keep the ratio and evidence together.
    conversions: (input.creditConversions ?? [])
      .map((c) =>
        JSON.stringify([
          c.fromSystem,
          c.toSystem,
          c.numerator,
          c.denominator,
          c.sourceUrl,
          c.sourceQuote,
        ]),
      )
      .sort(),
  };
  return createHash("sha256")
    .update(JSON.stringify(evaluation), "utf8")
    .digest("hex");
}
