import { isDeepStrictEqual } from "node:util";
import {
  type listEffectiveRuleReplacements,
  type RuleRecord,
  ruleParameters,
} from "@ea/institutions";
import { z } from "zod";
import {
  createIndexedOfferConditionsVerifier,
  type OfferConditionReview,
} from "./offer-conditions.ts";
import {
  type OfferReference,
  type OfferScope,
  type OfferScopeData,
  offerScopeKey,
} from "./offer-scope.ts";
import {
  type AssertionEvidenceRef,
  type CaptureIndex,
  indexCaptures,
  type PublicSourceCaptureRecord,
  safeIdentifier,
  verifyIndexedAssertion,
} from "./reviewed-assertion.ts";

// Independent editorial snapshot including the parameters and any exceptions.
// The same fragment can support both claims if reviewed for both purposes.
export type OfferRuleReview = {
  reference: OfferReference;
  rule: RuleRecord;
  citation: AssertionEvidenceRef | null;
  linkCitation: AssertionEvidenceRef | null;
};

// Complete register read alongside the exact rule versions. An empty result
// only covers the requested IDs and day. A failed read is represented by null.
export type RuleReplacementRead = {
  ruleIds: readonly string[];
  asOf: string;
  replacements: Readonly<
    Awaited<ReturnType<typeof listEffectiveRuleReplacements>>
  >;
};

type Origin = NonNullable<OfferScopeData["context"]> &
  Pick<RuleRecord, "centreId" | "studyPlanId">;
type CurrentOffer = Omit<OfferScopeData, "claims" | "context"> & {
  context: Origin | null;
};

function pending<T extends string>(reason: T) {
  return { status: "not_analyzed", reason } as const;
}

const date = z.iso.date();

function matchesOptionalId(required: string | null, actual: string | null) {
  return (
    required === null || (required === actual && !!safeIdentifier(required))
  );
}

function applies(rule: RuleRecord, origin: Origin, asOf: string) {
  return (
    rule.status === "published" &&
    date.safeParse(rule.validFrom).success &&
    rule.validFrom <= asOf &&
    (rule.validUntil === null ||
      (date.safeParse(rule.validUntil).success && rule.validUntil >= asOf)) &&
    rule.institutionId === origin.institutionId &&
    matchesOptionalId(rule.centreId, origin.centreId) &&
    matchesOptionalId(rule.degreeId, origin.degreeId) &&
    matchesOptionalId(rule.studyPlanId, origin.studyPlanId)
  );
}

function checkCitations(
  review: OfferRuleReview,
  reference: OfferReference,
  index: CaptureIndex,
) {
  const { citation, rule, linkCitation } = review;
  if (!citation) return pending("missing_citation");
  if (
    citation.sourceUrl !== rule.sourceUrl ||
    citation.sourceQuote !== rule.sourceQuote
  )
    return pending("citation_mismatch");
  const assertion = verifyIndexedAssertion(citation, index, [
    rule.institutionId,
  ]);
  if (assertion.status !== "accredited") return pending(assertion.reason);
  if (!linkCitation) return pending("missing_link_citation");
  const link = verifyIndexedAssertion(linkCitation, index, [
    reference.scope.originInstitutionId,
    reference.scope.destinationInstitutionId,
  ]);
  if (link.status !== "accredited") return pending(link.reason);
  return {
    status: "accredited",
    ruleId: rule.id,
    reference,
    citation: assertion.citation,
    linkCitation: link.citation,
  } as const;
}

function reviewKey(scope: OfferScope, ruleId: string) {
  return JSON.stringify([offerScopeKey(scope), ruleId.toLowerCase()]);
}

export function createOfferRuleEvidenceVerifier(data: {
  conditions: readonly OfferConditionReview[];
  captures: readonly PublicSourceCaptureRecord[];
  reviews: readonly OfferRuleReview[];
}) {
  const index = indexCaptures(data.captures);
  const verify = createIndexedOfferConditionsVerifier(data.conditions, index);
  const reviews = new Map<string, OfferRuleReview | null>();
  for (const review of structuredClone(data.reviews)) {
    const key = reviewKey(review.reference.scope, review.rule.id);
    reviews.set(key, reviews.has(key) ? null : review);
  }
  return (
    scope: OfferScope,
    current: CurrentOffer,
    rule: RuleRecord,
    history: RuleReplacementRead | null,
  ) => {
    const offer = verify(scope, current);
    if (offer.status !== "accredited") return offer;
    const review = reviews.get(reviewKey(offer.reference.scope, rule.id));
    if (review === null) return pending("ambiguous_link");
    if (!review || !safeIdentifier(rule.id) || review.rule.id !== rule.id)
      return pending("missing_link");
    if (review.reference.revision !== offer.reference.revision)
      return pending("offer_revision_mismatch");
    if (!isDeepStrictEqual(review.rule, rule))
      return pending("rule_version_mismatch");
    if (!current.context || !applies(rule, current.context, current.asOf))
      return pending("rule_not_applicable");
    if (
      !history ||
      history.asOf !== current.asOf ||
      !history.ruleIds.includes(rule.id)
    )
      return pending("unverified_history");
    // Effective successors count even when absent from the editorial reviews
    // or already expired. Only the register can establish their absence.
    if (
      history.replacements.some(
        ({ previousRuleId }) =>
          previousRuleId.toLowerCase() === rule.id.toLowerCase(),
      )
    )
      return pending("superseded_rule");
    if (!ruleParameters.safeParse(rule).success)
      return pending("rule_not_applicable");
    return checkCitations(review, offer.reference, index);
  };
}
