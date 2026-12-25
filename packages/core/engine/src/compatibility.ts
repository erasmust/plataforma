import {
  evaluateRules,
  type RuleRecord,
  type RuleVerdict,
} from "@ea/institutions";
import type {
  CompatibilityStatus,
  DimensionCompatibility,
  RuleCitation,
  ScreeningRuleScope,
} from "./types.ts";

function cleanLanguages(
  values: readonly string[] | undefined,
): string[] | undefined {
  if (values === undefined) return undefined;
  return values.map((v) => v.trim()).filter((v) => v.length > 0);
}

function toCitation(
  verdict: Extract<RuleVerdict, { ruleId: string }>,
): RuleCitation {
  return {
    ruleId: verdict.ruleId,
    type: verdict.type,
    verdict: verdict.verdict,
    ...(verdict.reason ? { reason: verdict.reason } : {}),
    sourceUrl: verdict.sourceUrl,
    sourceQuote: verdict.sourceQuote,
  };
}

function mapVerdictsToCompatibility(
  verdicts: readonly RuleVerdict[],
): DimensionCompatibility {
  const sourced = verdicts.filter(
    (v): v is Extract<RuleVerdict, { ruleId: string }> => v.ruleId !== null,
  );
  if (sourced.length === 0) {
    return {
      status: "no_se_puede_comprobar",
      citations: [],
      reason: "no_applicable_sourced_rule",
    };
  }

  const citations = sourced.map(toCitation);
  if (sourced.some((v) => v.verdict === "no_cumple")) {
    return { status: "no_compatible", citations };
  }
  if (sourced.every((v) => v.verdict === "cumple")) {
    return { status: "compatible", citations };
  }
  const missing = sourced.find(
    (v) => v.verdict === "no_se_puede_comprobar" && v.reason === "missing_data",
  );
  if (missing) {
    return { status: "desconocido", citations, reason: "missing_data" };
  }
  const otherReason = sourced.find(
    (v) => v.verdict === "no_se_puede_comprobar",
  )?.reason;
  return {
    status: "no_se_puede_comprobar",
    citations,
    ...(otherReason ? { reason: otherReason } : {}),
  };
}

function isDeclaredOrAccreditedLanguageRule(
  rule: RuleRecord | undefined,
): boolean {
  return (
    rule !== undefined &&
    rule.type === "language" &&
    typeof rule.params === "object" &&
    rule.params !== null &&
    "evidence" in rule.params &&
    rule.params.evidence === "declared_or_accredited"
  );
}

export type EvaluatePeriodInput = {
  rules: readonly RuleRecord[];
  asOf: string;
  scope: ScreeningRuleScope;
  mobilityPeriod: string | null;
  teachingPeriod: string | null;
};

/**
 * Evaluates period compatibility strictly through `@ea/institutions`
 * `evaluateRules`. Never treats unknown data or missing sourced rules as
 * incompatible.
 */
export function evaluatePeriodCompatibility(
  input: EvaluatePeriodInput,
): DimensionCompatibility {
  const verdicts = evaluateRules(
    input.rules,
    {
      asOf: input.asOf,
      scope: input.scope,
      periods: {
        mobility: input.mobilityPeriod,
        teaching: input.teachingPeriod,
      },
    },
    ["period"],
  );
  return mapVerdictsToCompatibility(verdicts);
}

export type EvaluateLanguageInput = {
  rules: readonly RuleRecord[];
  asOf: string;
  scope: ScreeningRuleScope;
  teachingLanguages: readonly string[];
  declaredLanguages: readonly string[];
  accreditedLanguages?: readonly string[];
};

/**
 * Evaluates language compatibility strictly through `@ea/institutions`
 * `evaluateRules`.
 *
 * - Rules requiring `evidence: "accredited"` abstain as `desconocido` when the
 *   student's accredited certificates are unknown (the student never uploads
 *   documents).
 * - Rules accepting `evidence: "declared_or_accredited"` evaluate against the
 *   student's declared languages once both student and course languages are
 *   known, while abstaining as `desconocido` whenever either side is empty.
 */
export function evaluateLanguageCompatibility(
  input: EvaluateLanguageInput,
): DimensionCompatibility {
  const teachingClean = cleanLanguages(input.teachingLanguages);
  const teaching =
    teachingClean && teachingClean.length > 0 ? teachingClean : undefined;
  const declaredClean = cleanLanguages(input.declaredLanguages);
  const declared =
    declaredClean && declaredClean.length > 0 ? declaredClean : undefined;
  const accredited = cleanLanguages(input.accreditedLanguages);

  const initialVerdicts = evaluateRules(
    input.rules,
    {
      asOf: input.asOf,
      scope: input.scope,
      languages: {
        teaching,
        declared,
        accredited,
      },
    },
    ["language"],
  );

  if (
    accredited !== undefined ||
    declared === undefined ||
    teaching === undefined
  ) {
    return mapVerdictsToCompatibility(initialVerdicts);
  }

  const ruleById = new Map(input.rules.map((r) => [r.id, r]));
  const needsDeclaredEvaluation = initialVerdicts.some(
    (v) =>
      v.ruleId !== null &&
      v.verdict === "no_se_puede_comprobar" &&
      v.reason === "missing_data" &&
      isDeclaredOrAccreditedLanguageRule(ruleById.get(v.ruleId)),
  );

  if (!needsDeclaredEvaluation) {
    return mapVerdictsToCompatibility(initialVerdicts);
  }

  const declaredVerdicts = evaluateRules(
    input.rules,
    {
      asOf: input.asOf,
      scope: input.scope,
      languages: {
        teaching,
        declared,
        accredited: [],
      },
    },
    ["language"],
  );
  const declaredByRuleId = new Map(
    declaredVerdicts
      .filter(
        (v): v is Extract<RuleVerdict, { ruleId: string }> => v.ruleId !== null,
      )
      .map((v) => [v.ruleId, v]),
  );

  const merged = initialVerdicts.map((v) => {
    if (v.ruleId === null) return v;
    const matchedRule = ruleById.get(v.ruleId);
    if (matchedRule && isDeclaredOrAccreditedLanguageRule(matchedRule)) {
      return declaredByRuleId.get(v.ruleId) ?? v;
    }
    return v;
  });

  return mapVerdictsToCompatibility(merged);
}

/**
 * The destination status summarizes the best outcome. Each citation keeps
 * its own verdict and reason. Course attribution stays on ScreenedCourse.
 */
export function aggregateDimensionCompatibility(
  items: readonly DimensionCompatibility[],
): DimensionCompatibility {
  if (items.length === 0) {
    return {
      status: "no_se_puede_comprobar",
      citations: [],
      reason: "no_applicable_sourced_rule",
    };
  }

  let status: CompatibilityStatus;
  if (items.some((i) => i.status === "compatible")) {
    status = "compatible";
  } else if (items.some((i) => i.status === "desconocido")) {
    status = "desconocido";
  } else if (items.some((i) => i.status === "no_se_puede_comprobar")) {
    status = "no_se_puede_comprobar";
  } else {
    status = "no_compatible";
  }

  const citationMap = new Map<string, RuleCitation>();
  for (const item of items) {
    for (const citation of item.citations) {
      const key = JSON.stringify([
        citation.ruleId,
        citation.type,
        citation.verdict,
        citation.reason,
        citation.sourceUrl,
        citation.sourceQuote,
      ]);
      citationMap.set(key, citation);
    }
  }

  const citations = [...citationMap]
    .sort(([left], [right]) => (left < right ? -1 : Number(left > right)))
    .map(([, citation]) => ({ ...citation }));

  if (citations.length === 0) {
    const firstReason = items.find((i) => i.reason)?.reason;
    return {
      status,
      citations: [],
      ...(firstReason ? { reason: firstReason } : {}),
    };
  }

  const reason =
    status === "desconocido" || status === "no_se_puede_comprobar"
      ? items.find((i) => i.status === status && i.reason)?.reason
      : undefined;

  return {
    status,
    citations,
    ...(reason ? { reason } : {}),
  };
}
