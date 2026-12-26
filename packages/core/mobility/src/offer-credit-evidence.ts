import type { EditionSnapshotRecord } from "@ea/catalog";
import {
  type OfferEvidence,
  type OfferEvidenceData,
  provideOfferEvidence,
} from "./offer-evidence-provider.ts";
import { type OfferReference, offerScopeKey } from "./offer-scope.ts";
import {
  type AssertionEvidenceRef,
  type CaptureIndex,
  indexCaptures,
  lookupUniqueCapture,
  verifyIndexedAssertion,
} from "./reviewed-assertion.ts";

type CreditFields = Partial<
  Pick<EditionSnapshotRecord, "creditsValue" | "creditsSystem">
>;
type Edition = OfferEvidenceData["editions"][number] & CreditFields;
type Publication = OfferEvidenceData["publications"][number];
type Ready = Extract<OfferEvidence, { status: "ready" }>;
type Entry = Ready["entries"][number];
type Current = Parameters<typeof provideOfferEvidence>[2] & {
  observedAt: Date;
};

// Independent editorial attestation. Fragment IDs are global, including the
// reviewed link to this site, which a namesake must never supply.
type CreditReview = {
  reference: OfferReference;
  courseId: string;
  editionId: string;
  linkFragmentId: string;
  citation: AssertionEvidenceRef | null;
};

export type OfferCreditEvidenceData = Omit<
  OfferEvidenceData,
  "editions" | "publications"
> & {
  editions: readonly Edition[];
  publications: readonly (Publication & {
    version: Publication["version"] & CreditFields;
  })[];
  creditReviews: readonly CreditReview[];
};

function pending<T extends string>(reason: T) {
  return { status: "not_analyzed", reason } as const;
}

const madrid = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function currentConditions(
  { citations }: Ready,
  { observedAt, asOf }: Current,
) {
  return (
    observedAt instanceof Date &&
    Number.isFinite(observedAt.getTime()) &&
    madrid.format(observedAt) === asOf &&
    citations.scope.reviewDecidedAt <= observedAt &&
    citations.agreement.reviewDecidedAt <= observedAt &&
    citations.call.reviewDecidedAt <= observedAt &&
    citations.deadlines.every(
      ({ citation }) => citation.reviewDecidedAt <= observedAt,
    )
  );
}

function checkLiteral(
  index: CaptureIndex,
  edition: Edition,
  citation: AssertionEvidenceRef | null,
) {
  const { creditsValue, creditsSystem } = edition;
  const ids = edition.fieldFragmentRefs.credits;
  if (!citation || !ids?.length || !creditsValue || !creditsSystem)
    return pending("missing_credit_evidence");
  const capture = lookupUniqueCapture(edition.extractionId, index);
  if (!capture.ok) return pending(capture.reason);
  // One whole declaration, including unselected fragments in this extraction.
  if (
    ids.length !== 1 ||
    capture.record.fragments.filter((f) => f.field === "credits").length !== 1
  )
    return pending("ambiguous_credit_evidence");
  if (
    citation.extractionId !== edition.extractionId ||
    citation.fragmentId !== ids[0]
  )
    return pending("credit_fragment_mismatch");
  const checked = verifyIndexedAssertion(citation, index, [
    edition.institutionId,
  ]);
  if (checked.status !== "accredited") return pending(checked.reason);
  if (checked.citation.fragmentField !== "credits")
    return pending("credit_fragment_mismatch");
  // Closed synthetic literals. No parsing prose, rounding or unit conversion.
  if (
    typeof creditsValue !== "string" ||
    !/^(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(creditsValue) ||
    !/[1-9]/u.test(creditsValue) ||
    (creditsSystem !== "ECTS" && creditsSystem !== "LOCAL") ||
    citation.sourceQuote !== `${creditsValue} ${creditsSystem}`
  )
    return pending("credit_value_mismatch");
  return {
    status: "accredited",
    creditsValue,
    creditsSystem,
    citation: checked.citation,
  } as const;
}

function reviewKey(reference: OfferReference, editionId: string) {
  return JSON.stringify([
    offerScopeKey(reference.scope),
    editionId.toLowerCase(),
  ]);
}

function creditVerifier(data: OfferCreditEvidenceData, current: Current) {
  const index = indexCaptures(data.captures);
  // Only look up rows after the provider establishes uniqueness, publication,
  // link, extraction ownership and literal evidence for the requested period.
  const editions = new Map(data.editions.map((e) => [e.editionId, e]));
  const versions = new Map(
    data.publications.map(({ version }) => [version.editionId, version]),
  );
  const reviews = new Map<string, CreditReview | null>();
  for (const review of data.creditReviews) {
    const key = reviewKey(review.reference, review.editionId);
    reviews.set(key, reviews.has(key) ? null : review);
  }

  return ({ result, teaching }: Entry, conditionsCurrent: boolean) => {
    if (result.status !== "accredited") return null;
    if (
      teaching?.status !== "checked" ||
      teaching.period.status !== "accredited"
    )
      return pending("unverified_credit_period");
    const { reference, editionId } = result;
    const review = reviews.get(reviewKey(reference, editionId));
    if (review === null) return pending("ambiguous_credit_review");
    if (!review) return pending("missing_credit_review");
    const edition = editions.get(editionId);
    const version = versions.get(editionId);
    if (
      !edition ||
      !version ||
      review.editionId !== editionId ||
      review.courseId !== result.courseId ||
      review.reference.revision !== reference.revision ||
      review.linkFragmentId !== result.citation.fragmentId ||
      version.creditsValue !== edition.creditsValue ||
      version.creditsSystem !== edition.creditsSystem
    )
      return pending("credit_version_mismatch");
    if (
      !conditionsCurrent ||
      !version.publishedAt ||
      version.publishedAt > current.observedAt ||
      result.citation.reviewDecidedAt > current.observedAt ||
      result.guideCitation.reviewDecidedAt > current.observedAt
    )
      return pending("unverified_credit_date");
    // Identity, period and credits must all belong to this same reviewed extraction.
    return checkLiteral(index, edition, review.citation);
  };
}

/** Synthetic server snapshot. Preserve all independent evidence and reasons. */
export function provideOfferCreditEvidence(
  data: OfferCreditEvidenceData,
  requests: Parameters<typeof provideOfferEvidence>[1],
  current: Current,
) {
  if (!requests.length) return [];
  const verify = creditVerifier(data, current);
  return provideOfferEvidence(data, requests, current).map((offer) => {
    if (offer.status !== "ready") return offer;
    const valid = currentConditions(offer, current);
    return {
      ...offer,
      entries: offer.entries.map((entry) => ({
        ...entry,
        credits: verify(entry, valid),
      })),
    };
  });
}
export type OfferCreditEvidence = ReturnType<
  typeof provideOfferCreditEvidence
>[number];
