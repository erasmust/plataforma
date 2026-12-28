import { isDeepStrictEqual } from "node:util";
import type { OfferDetail } from "@ea/institutions";
import { z } from "zod";
import {
  type OfferReference,
  type OfferScope,
  type OfferScopeData,
  offerScopeKey,
  resolveOfferScope,
} from "./offer-scope.ts";
import {
  type AccreditedAssertionCitation,
  type CaptureIndex,
  indexCaptures,
  isSafeCitationText,
  type PublicSourceCaptureRecord,
  safeIdentifier,
  verifyIndexedAssertion,
} from "./reviewed-assertion.ts";
import { createCitationDisputeCheck } from "./saved-offer-conditions.ts";

// Independent server decisions, including withdrawals and conflicting rows.
// Each confirmation attests the exact meaning and value for this revision.
// The scope citation covers site AND period, never inferred from the profile.
export type OfferDisplayReview = {
  reference: OfferReference;
  decision: "confirmed" | "withdrawn" | "ambiguous";
  citation: AccreditedAssertionCitation | null;
} & (
  | { kind: "site_period" }
  | {
      kind: "agreement_centre";
      agreementId: string;
      centreId: string;
      name: string;
    }
  | { kind: "offered_places"; callId: string; places: number }
);

type Current = Omit<OfferScopeData, "claims"> & {
  observedAt: Date;
  reviews: readonly OfferDisplayReview[];
  captures: readonly PublicSourceCaptureRecord[];
};

const institutionUuid = z.guid();
const madrid = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function pending<T extends string>(reason: T) {
  return { status: "unaccredited", reason } as const;
}

function check(
  kind: OfferDisplayReview["kind"],
  key: string,
  reviews: readonly OfferDisplayReview[],
  index: CaptureIndex,
  parties: string[],
  observedAt: Date,
) {
  const rows = reviews.filter((row) => row.kind === kind);
  const [review] = rows;
  if (!review) return pending("missing_review");
  if (rows.length !== 1 || review.decision === "ambiguous")
    return pending("ambiguous_review");
  if (offerScopeKey(review.reference.scope) !== key)
    return pending("missing_review");
  const { citation } = review;
  if (!citation) return pending("missing_citation");
  const verified = verifyIndexedAssertion(
    { ...citation, reviewed: review.decision === "confirmed" },
    index,
    parties,
  );
  if (verified.status === "unaccredited") return verified;
  if (
    !isDeepStrictEqual(citation, verified.citation) ||
    citation.reviewDecidedAt > observedAt
  )
    return pending("citation_changed");
  return { status: "checked", review, citation: verified.citation } as const;
}

/** Display only. Does not verify conditions, availability of places or eligibility. */
export function readOfferDisplayAssertions(
  scope: OfferScope,
  current: Current,
) {
  const { offers, context, asOf, observedAt } = current;
  const { offerId, originInstitutionId, destinationInstitutionId } = scope;
  const unavailable = (reason: string) => ({
    offerId: safeIdentifier(offerId) || null,
    centre: pending(reason),
    places: pending(reason),
  });
  const key = offerScopeKey(scope);
  if (!key) return unavailable("invalid_scope");
  if (
    !(observedAt instanceof Date) ||
    !Number.isFinite(observedAt.getTime()) ||
    madrid.format(observedAt) !== asOf
  )
    return unavailable("invalid_observation");
  const parties = [originInstitutionId, destinationInstitutionId];
  // Count aliases as rivals, never as positive matches.
  const matches = offers.filter(
    (row) => row.id.toLowerCase() === offerId.toLowerCase(),
  );
  if (matches.length > 1) return unavailable("ambiguous_offer");
  const [offer] = matches;
  if (offer?.id !== offerId) return unavailable("unavailable");
  if (
    originInstitutionId === destinationInstitutionId ||
    // Reject aliases of the same UUID without folding opaque identifiers.
    (institutionUuid.safeParse(originInstitutionId).success &&
      originInstitutionId.toLowerCase() ===
        destinationInstitutionId.toLowerCase()) ||
    ![
      ...parties,
      offerId,
      scope.siteId,
      scope.degreeId,
      offer.programmeId,
      offer.agreementId,
      offer.callId,
    ].every(safeIdentifier)
  )
    return unavailable("invalid_condition_identity");

  const reviews = current.reviews.filter(
    (row) =>
      offerScopeKey(row.reference.scope)?.toLowerCase() === key.toLowerCase(),
  );
  const index = indexCaptures(current.captures);
  const isDisputed = createCitationDisputeCheck(current.captures);
  const inspect = (kind: OfferDisplayReview["kind"]) => {
    const result = check(kind, key, reviews, index, parties, observedAt);
    return result.status === "checked" && isDisputed(result.citation)
      ? pending("unreviewed_source")
      : result;
  };
  const site = inspect("site_period");
  if (site.status === "unaccredited") return unavailable(site.reason);
  const { sourceQuote, sourceUrl } = site.citation;
  const resolved = resolveOfferScope(scope, {
    context,
    asOf,
    offers,
    claims: [
      {
        scope: site.review.reference.scope,
        evidence: {
          public: true,
          reviewed: true,
          sourceQuote,
          sourceUrl,
          excerpt: sourceQuote,
        },
      },
    ],
  });
  if (resolved.status === "not_analyzed") return unavailable(resolved.reason);
  const { revision } = resolved.reference;
  if (site.review.reference.revision !== revision)
    return unavailable("conditions_changed");

  return {
    offerId,
    centre: agreementCentre(inspect("agreement_centre"), offer, revision),
    places: offeredPlaces(inspect("offered_places"), offer, revision),
  };
}

type Checked = ReturnType<typeof check>;

function agreementCentre(
  result: Checked,
  offer: OfferDetail,
  revision: string,
) {
  if (result.status === "unaccredited") return result;
  const { review, citation } = result;
  if (
    review.kind !== "agreement_centre" ||
    review.reference.revision !== revision ||
    review.agreementId !== offer.agreementId ||
    review.centreId !== offer.destinationCentreId ||
    !safeIdentifier(review.centreId) ||
    review.name !== offer.destinationCentreName ||
    !isSafeCitationText(review.name) ||
    citation.sourceUrl !== offer.agreementSourceUrl ||
    citation.sourceQuote !== offer.agreementSourceQuote
  )
    return pending("centre_mismatch");
  return { status: "accredited", value: review.name, citation } as const;
}

function offeredPlaces(result: Checked, offer: OfferDetail, revision: string) {
  if (result.status === "unaccredited") return result;
  const { review, citation } = result;
  if (
    review.kind !== "offered_places" ||
    review.reference.revision !== revision ||
    review.callId !== offer.callId ||
    review.places !== offer.places ||
    // Same input bounds as institutions' offerInput.
    !Number.isSafeInteger(review.places) ||
    review.places < 1 ||
    review.places > 10_000 ||
    citation.sourceUrl !== offer.sourceUrl ||
    citation.sourceQuote !== offer.sourceQuote
  )
    return pending("places_mismatch");
  return { status: "accredited", value: review.places, citation } as const;
}
