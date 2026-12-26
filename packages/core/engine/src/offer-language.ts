import {
  evaluateRules,
  type RuleRecord,
  ruleParameters,
} from "@ea/institutions";
import type {
  DimensionCompatibility,
  RuleCitation,
  ScreeningRuleScope,
} from "./types.ts";

// Completeness must come from the same authorized read, never from array length.
// Values use one reviewed, context-specific vocabulary. This checks teaching
// languages only. Offer admission, levels and certificate validity are separate.
type EvidenceSet = { values: readonly string[]; complete: boolean };
type OfferLanguageInput = {
  rules: readonly RuleRecord[];
  asOf: string;
  scope: ScreeningRuleScope;
  vocabulary: ReadonlySet<string>;
  teaching: EvidenceSet;
  declared: EvidenceSet;
  certified: EvidenceSet;
};

type Gap =
  | "ambiguous_rule"
  | "unverified_vocabulary"
  | "unknown_certificates"
  | "unknown_declarations"
  | "unknown_teaching";
type PendingRule = { ruleId: string; gaps: Gap[] };

// Array methods can skip holes. Keep each observed value, but a missing
// position invalidates the completeness claim for this list alone.
function observedEvidence({ values, complete }: EvidenceSet): EvidenceSet {
  const observed = values.filter(
    (value, index) => Object.hasOwn(values, index) && typeof value === "string",
  );
  return {
    values: observed,
    complete: complete && observed.length === values.length,
  };
}

// A repeated ID cannot bind selected evidence to a unique parameter set.
function indexRules(rules: readonly RuleRecord[]) {
  const byId = new Map<string, RuleRecord | null>();
  for (const rule of rules) {
    const key = rule.id.toLowerCase();
    byId.set(key, byId.has(key) ? null : rule);
  }
  return byId;
}

function matchMembers(match: "any" | "all", members: (boolean | null)[]) {
  if (match === "any" && members.includes(true)) return true;
  if (match === "all" && members.includes(false)) return false;
  return members.includes(null) ? null : match === "all";
}

function compare(input: OfferLanguageInput, rule: RuleRecord) {
  const parsed = ruleParameters.parse(rule);
  if (parsed.type !== "language")
    throw Error("Expected an accredited language rule");
  const { match, evidence } = parsed.params;
  const useDeclarations = evidence === "declared_or_accredited";
  const { teaching, declared, certified, vocabulary } = input;
  const known = (value: string) =>
    /^[a-z]{2}$/u.test(value) && vocabulary.has(value);
  const available = useDeclarations
    ? [...certified.values, ...declared.values]
    : certified.values;
  const incompleteVocabulary = available.some((v) => !known(v));
  const closed =
    certified.complete &&
    (!useDeclarations || declared.complete) &&
    !incompleteVocabulary;
  const members = teaching.values.map((code) => {
    if (!known(code)) return null;
    if (available.includes(code)) return true;
    return closed ? false : null;
  });
  // An incomplete teaching list can have another member. Empty is never proof.
  const missingTeaching = !teaching.complete || !members.length;
  if (missingTeaching) members.push(null);
  const passed = matchMembers(match, members);
  const gaps: Gap[] = [];
  if (passed !== null) return { passed, gaps };
  if (incompleteVocabulary || teaching.values.some((v) => !known(v)))
    gaps.push("unverified_vocabulary");
  if (missingTeaching) gaps.push("unknown_teaching");
  if (!certified.complete) gaps.push("unknown_certificates");
  if (useDeclarations && !declared.complete) gaps.push("unknown_declarations");
  return { passed, gaps };
}

function summarize(
  citations: RuleCitation[],
  pendingRules: PendingRule[],
): DimensionCompatibility {
  if (citations.some((c) => c.verdict === "no_cumple"))
    return { status: "no_compatible", citations };
  if (pendingRules.length)
    return { status: "desconocido", reason: "missing_data", citations };
  if (!citations.length)
    return {
      status: "no_se_puede_comprobar",
      reason: "no_applicable_sourced_rule",
      citations,
    };
  return { status: "compatible", citations };
}

// The provider must accredit the rules for this exact offer and revision.
// Keep institutional selection (scope, validity, successors, citations and order).
// Resolve missing language evidence independently for each applicable rule.
export function evaluateOfferLanguage(input: OfferLanguageInput): {
  language: DimensionCompatibility;
  pendingRules: PendingRule[];
} {
  const { rules, asOf, scope } = input;
  const selected = evaluateRules(rules, { asOf, scope }, ["language"]);
  const byId = indexRules(rules);
  const observed = {
    ...input,
    teaching: observedEvidence(input.teaching),
    declared: observedEvidence(input.declared),
    certified: observedEvidence(input.certified),
  };
  const citations: RuleCitation[] = [];
  const pendingRules: PendingRule[] = [];
  for (const selectedRule of selected) {
    if (selectedRule.ruleId === null) continue;
    const { ruleId, sourceUrl, sourceQuote, type } = selectedRule;
    const key = ruleId.toLowerCase();
    const rule = byId.get(key);
    if (rule === undefined) continue; // Already reported this ambiguous ID.
    if (rule === null) {
      pendingRules.push({ ruleId, gaps: ["ambiguous_rule"] });
      byId.delete(key);
      continue;
    }
    const { passed, gaps } = compare(observed, rule);
    const citation = { ruleId, type, sourceUrl, sourceQuote };
    if (passed === null) {
      pendingRules.push({ ruleId, gaps });
      citations.push({
        ...citation,
        verdict: "no_se_puede_comprobar",
        reason: "missing_data",
      });
    } else {
      citations.push({ ...citation, verdict: passed ? "cumple" : "no_cumple" });
    }
  }
  return { language: summarize(citations, pendingRules), pendingRules };
}
