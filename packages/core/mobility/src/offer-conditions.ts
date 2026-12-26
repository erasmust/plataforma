import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { CallDeadline, OfferDetail } from "@ea/institutions";
import {
  type OfferReference,
  type OfferScope,
  type OfferScopeData,
  offerScopeKey,
  resolveOfferScope,
} from "./offer-scope.ts";
import {
  type AccreditedAssertionCitation,
  type AssertionEvidenceRef,
  type CaptureIndex,
  indexCaptures,
  type PublicSourceCaptureRecord,
  safeIdentifier,
  verifyIndexedAssertion,
} from "./reviewed-assertion.ts";

type DeadlineRelation = "application" | "independent";

// A single editorial assertion covers both the dates and, when supplied,
// the independent procedure's identity within this call.
type DeadlineAssertion = AssertionEvidenceRef & {
  readonly procedureId?: string;
};

type DeadlineCitation = {
  key: string;
  relation: DeadlineRelation;
  procedureId?: string;
  citation: AccreditedAssertionCitation;
};

// Server-owned editorial snapshot, independent of the current listOffers row.
// The offer quotation must attest the exact site and period together. A deadline
// key locates a row within this snapshot, never the meaning of its label.
export type OfferConditionReview = Readonly<{
  scope: OfferScope;
  offer: OfferDetail;
  scopeCitation: AssertionEvidenceRef | null;
  agreementCitation: AssertionEvidenceRef | null;
  callCitation: AssertionEvidenceRef | null;
  deadlines: readonly {
    key: string;
    relation: DeadlineRelation | null;
    citation: DeadlineAssertion | null;
  }[];
}>;

function pending<T extends string>(reason: T) {
  return { status: "not_analyzed", reason } as const;
}

function checkCitation(
  ref: AssertionEvidenceRef | null,
  url: string,
  quote: string,
  index: CaptureIndex,
  institutions: string[],
) {
  if (!ref) return pending("missing_citation");
  if (ref.sourceUrl !== url || ref.sourceQuote !== quote)
    return pending("citation_mismatch");
  const result = verifyIndexedAssertion(ref, index, institutions);
  return result.status === "accredited" ? result : pending(result.reason);
}

type Bounds = Pick<CallDeadline, "startsAt" | "endsAt">;

function dateWindow(
  rows: Bounds[],
  conflict: "conflicting_application_dates" | "conflicting_deadline_dates",
) {
  const starts = new Set(rows.map((row) => row.startsAt));
  const ends = new Set(rows.map((row) => row.endsAt));
  starts.delete(null);
  ends.delete(null);
  const [start] = starts;
  const [end] = ends;
  if (starts.size > 1 || ends.size > 1) return pending(conflict);
  if (start && end && start > end) return pending("invalid_date");
  return { status: "accredited", start, end } as const;
}

function indexDeadlines(review: OfferConditionReview) {
  const { offer, deadlines } = review;
  const byKey = new Map(deadlines.map((item) => [item.key, item]));
  const keys = new Set(offer.callDeadlines.map((d) => d.key));
  if (
    byKey.size !== deadlines.length ||
    keys.size !== offer.callDeadlines.length
  )
    return pending("ambiguous_deadline");
  if (keys.size !== byKey.size || ![...keys].every(safeIdentifier))
    return pending("deadline_review_mismatch");
  return { status: "indexed", byKey } as const;
}

function checkDeadlines(review: OfferConditionReview, index: CaptureIndex) {
  const { offer } = review;
  const indexed = indexDeadlines(review);
  if (indexed.status === "not_analyzed") return indexed;
  const citations: DeadlineCitation[] = [];
  const applications: Bounds[] = [
    { startsAt: offer.applicationOpensAt, endsAt: offer.applicationClosesAt },
  ];
  const procedures = new Map<string, CallDeadline[]>();
  let unidentified = 0;
  for (const row of offer.callDeadlines) {
    const item = indexed.byKey.get(row.key);
    if (!item) return pending("deadline_review_mismatch");
    const { relation } = item;
    if (relation !== "application" && relation !== "independent")
      return pending("unknown_deadline_relation");
    const result = checkCitation(
      item.citation,
      row.sourceUrl,
      row.sourceQuote,
      index,
      [offer.originInstitutionId],
    );
    if (result.status === "not_analyzed") return result;
    if (row.startsAt === null && row.endsAt === null)
      return pending("missing_deadline_dates");
    const procedureId = item.citation?.procedureId;
    const evidence = { key: row.key, relation, citation: result.citation };
    if (procedureId === undefined) {
      if (relation === "application") applications.push(row);
      else unidentified++;
      citations.push(evidence);
      continue;
    }
    if (relation !== "independent" || !safeIdentifier(procedureId))
      return pending("invalid_procedure_identity");
    const rows = procedures.get(procedureId) ?? [];
    rows.push(row);
    procedures.set(procedureId, rows);
    citations.push({ ...evidence, procedureId });
  }
  const window = dateWindow(applications, "conflicting_application_dates");
  if (window.status === "not_analyzed") return window;
  if (!window.start && !window.end) return pending("missing_application_dates");

  // A lone independent row needs no cross-row identity comparison.
  if (unidentified > 1 || (unidentified === 1 && procedures.size > 0))
    return pending("missing_procedure_identity");
  for (const rows of procedures.values()) {
    if (rows.length === 1) continue;
    const result = dateWindow(rows, "conflicting_deadline_dates");
    if (result.status === "not_analyzed") return result;
  }
  return { ...window, citations };
}

function checkReview(review: OfferConditionReview, index: CaptureIndex) {
  const { offer } = review;
  const parties = [offer.originInstitutionId, offer.destinationInstitutionId];
  if (
    offer.originInstitutionId === offer.destinationInstitutionId ||
    ![
      offer.id,
      offer.programmeId,
      offer.callId,
      offer.agreementId,
      offer.degreeId,
      review.scope.siteId,
      ...parties,
    ].every(safeIdentifier)
  )
    return pending("invalid_condition_identity");
  const scope = checkCitation(
    review.scopeCitation,
    offer.sourceUrl,
    offer.sourceQuote,
    index,
    parties,
  );
  if (scope.status === "not_analyzed") return scope;
  const agreement = checkCitation(
    review.agreementCitation,
    offer.agreementSourceUrl,
    offer.agreementSourceQuote,
    index,
    parties,
  );
  if (agreement.status === "not_analyzed") return agreement;
  const call = checkCitation(
    review.callCitation,
    offer.callSourceUrl,
    offer.callSourceQuote,
    index,
    [offer.originInstitutionId],
  );
  if (call.status === "not_analyzed") return call;
  const deadlines = checkDeadlines(review, index);
  if (deadlines.status === "not_analyzed") return deadlines;
  return {
    status: "accredited",
    citations: {
      scope: scope.citation,
      agreement: agreement.citation,
      call: call.citation,
      deadlines: deadlines.citations,
    },
    start: deadlines.start,
    end: deadlines.end,
  } as const;
}

function byDeadlineKey(a: { key: string }, b: { key: string }) {
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

function reviewedReference(
  reference: OfferReference,
  deadlines: readonly DeadlineCitation[],
): OfferReference {
  // Keep the original D39 reference for reviews predating procedure identities.
  if (!deadlines.some((row) => row.procedureId !== undefined)) return reference;
  const assignments = deadlines
    .toSorted(byDeadlineKey)
    .map(({ key, relation, procedureId }) => [
      key,
      relation,
      procedureId ?? null,
    ]);
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
        "offer-deadlines-v1",
        offerScopeKey(reference.scope),
        reference.revision,
        assignments,
      ]),
    )
    .digest("hex");
  return { ...reference, revision };
}

// Compare the independent snapshot without introducing another offer identity.
// Like the D39 revision, ignore only the order of languages and deadlines.
function ordered(offer: OfferDetail) {
  return {
    ...offer,
    languages: offer.languages.toSorted(),
    callDeadlines: offer.callDeadlines.toSorted(byDeadlineKey),
  };
}

export function createOfferConditionsVerifier(
  reviews: readonly OfferConditionReview[],
  captures: readonly PublicSourceCaptureRecord[],
) {
  return createIndexedOfferConditionsVerifier(reviews, indexCaptures(captures));
}

export function createIndexedOfferConditionsVerifier(
  reviews: readonly OfferConditionReview[],
  index: CaptureIndex,
) {
  const byScope = new Map<string, OfferConditionReview | null>();
  for (const review of structuredClone(reviews)) {
    const key = offerScopeKey(review.scope);
    if (key) byScope.set(key, byScope.has(key) ? null : review);
  }

  return (scope: OfferScope, data: Omit<OfferScopeData, "claims">) => {
    const key = offerScopeKey(scope);
    if (!key) return pending("invalid_scope");
    const review = byScope.get(key);
    if (review === null) return pending("ambiguous_review");
    if (!review) return pending("missing_review");
    return resolveConditions(scope, data, review, index);
  };
}

function resolveConditions(
  scope: OfferScope,
  data: Omit<OfferScopeData, "claims">,
  review: OfferConditionReview,
  index: CaptureIndex,
) {
  const rows = data.offers.filter((offer) => offer.id === scope.offerId);
  if (!rows[0]) return pending("unavailable");
  if (rows.length !== 1) return pending("ambiguous_offer");
  if (!isDeepStrictEqual(ordered(rows[0]), ordered(review.offer)))
    return pending("conditions_changed");

  const checked = checkReview(review, index);
  if (checked.status === "not_analyzed") return checked;
  const { sourceUrl, sourceQuote } = checked.citations.scope;
  const evidence = {
    sourceUrl,
    sourceQuote,
    excerpt: sourceQuote,
    public: true,
    reviewed: true,
  };
  const resolved = resolveOfferScope(scope, {
    ...data,
    offers: rows,
    claims: [{ scope: review.scope, evidence }],
  });
  if (resolved.status === "not_analyzed") return resolved;
  if (checked.start && data.asOf < checked.start)
    return pending("not_yet_valid");
  if (checked.end && data.asOf > checked.end) return pending("expired");
  return {
    ...resolved,
    reference: reviewedReference(
      resolved.reference,
      checked.citations.deadlines,
    ),
    citations: checked.citations,
  };
}
