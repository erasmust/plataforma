import {
  createOfferConditionsVerifier,
  type OfferConditionReview,
} from "./offer-conditions.ts";
import {
  type OfferScope,
  type OfferScopeData,
  resolveOfferScope,
} from "./offer-scope.ts";
import type { PublicSourceCaptureRecord } from "./reviewed-assertion.ts";

export type SavedOfferConditions = {
  reviews: readonly OfferConditionReview[];
  captures: readonly PublicSourceCaptureRecord[];
};

// Only synthetic snapshots for now. Bind the verifier here so a caller cannot
// supply a result computed for a different selector, profile or date.
export function createSavedOfferConditions({
  reviews,
  captures,
}: SavedOfferConditions) {
  const verify = createOfferConditionsVerifier(reviews, captures);
  return (scope: OfferScope, data: Omit<OfferScopeData, "claims">) => {
    // With no claims, missing_scope marks the point after the existing
    // selector, context, unique row and source checks have all passed.
    const prior = resolveOfferScope(scope, { ...data, claims: [] });
    if (prior.status === "not_analyzed" && prior.reason !== "missing_scope")
      return prior;

    const checked = verify(scope, data);
    return checked.status === "accredited"
      ? ({ status: checked.status, reference: checked.reference } as const)
      : ({ status: checked.status, reason: checked.reason } as const);
  };
}
