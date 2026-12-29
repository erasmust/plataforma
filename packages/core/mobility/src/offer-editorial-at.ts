import { isDeepStrictEqual as same } from "node:util";
import {
  type ExactOfferEvidenceSnapshot,
  inspectOfferEvidenceAtMicros,
} from "./offer-evidence-at.ts";
import type { OfferEvidence } from "./offer-evidence-provider.ts";
import { type OfferReference, offerScopeKey } from "./offer-scope.ts";
import {
  type AccreditedAssertionCitation as Citation,
  safeIdentifier,
} from "./reviewed-assertion.ts";

type Base = ExactOfferEvidenceSnapshot;
type Review = NonNullable<Base["latestReviews"]>[number];
type Pin = Pick<Review, "id" | "decidedAt">;
type Decision<T> = { head: string } & (
  | { status: "pending" | "withdrawn" }
  | { status: "confirmed"; revision: string; evidence: T }
);
type Guide = {
  courseId: string;
  guideYear: string;
  guideCitation: Citation;
  guideReview: Pin;
  publishedAt: bigint;
  confirmedAt: bigint;
};
type Binding = { editionId: string } & Decision<
  Guide & { institutionId: string }
>;
type Approval = { reference: OfferReference; id: string } & Decision<
  Guide & {
    citation: Citation;
    linkReview: Pin;
    catalogRevision: string;
  }
>;

// Synthetic server records only. Completeness, independence and original
// microseconds must come from the reader. A matching clock cannot prove them.
export type EditorialEvidenceSnapshot = Omit<Base, "data"> & {
  data: Omit<
    Base["data"],
    "teachingReviews" | "rules" | "ruleReviews" | "history"
  >;
  // Coverage is explicit per capture. Include rival decisions even if the
  // source selected a single latest row by timestamp and identifier.
  reviewHistory: {
    observedAt: bigint;
    completeCaptureIds: readonly string[];
    decisions: readonly Review[];
  } | null;
  catalog: { observedAt: bigint; bindings: readonly Binding[] } | null;
  editorial: { observedAt: bigint; editions: readonly Approval[] } | null;
};

function unique<T>(rows: readonly T[], key: (row: T) => string) {
  const values = new Map<string, T | null>();
  for (const row of rows) {
    const id = key(row).toLowerCase();
    values.set(id, values.has(id) ? null : row);
  }
  return (key: string) => values.get(key.toLowerCase());
}

// One decision can cover several extractions of the same capture. Collect
// every claim before filtering, including those from incomplete histories.
function disputedReviewOwners(read: EditorialEvidenceSnapshot) {
  const owners = new Map<string, string>();
  const disputed = new Set<string>();
  function claim(reviewId: string | null, captureId: string) {
    if (!reviewId) return;
    const id = reviewId.toLowerCase();
    const owner = captureId.toLowerCase();
    const first = owners.get(id);
    if (first === undefined) owners.set(id, owner);
    else if (first !== owner) {
      disputed.add(first);
      disputed.add(owner);
    }
  }
  for (const row of read.data.captures) claim(row.reviewId, row.captureId);
  for (const row of read.latestReviews ?? []) claim(row.id, row.captureId);
  for (const row of read.reviewHistory?.decisions ?? [])
    claim(row.id, row.captureId);
  return disputed;
}

// Cross-check the supplied head against all decisions, including rejections.
// A UUID ordering can hide a tie. Never fall back to a previous publication.
function coveredCaptures(read: EditorialEvidenceSnapshot, instant: bigint) {
  const history =
    read.reviewHistory?.observedAt === instant ? read.reviewHistory : null;
  const covered = unique(history?.completeCaptureIds ?? [], (id) => id);
  const byId = unique(history?.decisions ?? [], (row) => row.id);
  const heads = unique(read.latestReviews ?? [], (row) => row.captureId);
  const disputed = disputedReviewOwners(read);
  // A decision may precede an extraction, but never its capture.
  const firstDecision = new Map<string, bigint>();
  for (const row of history?.decisions ?? []) {
    const head = heads(row.captureId);
    const first = firstDecision.get(row.captureId);
    if (
      !head ||
      !byId(row.id) ||
      row.captureId !== head.captureId ||
      typeof row.decidedAt !== "bigint" ||
      (row.id !== head.id && row.decidedAt >= head.decidedAt)
    )
      disputed.add(row.captureId.toLowerCase());
    else if (first === undefined || row.decidedAt < first)
      firstDecision.set(row.captureId, row.decidedAt);
  }
  return read.data.captures.map((row) => {
    const head = heads(row.captureId);
    const first = firstDecision.get(row.captureId);
    if (
      head?.captureId === row.captureId &&
      first !== undefined &&
      typeof row.capturedAt === "bigint" &&
      row.capturedAt <= first &&
      covered(row.captureId) === row.captureId &&
      !disputed.has(row.captureId.toLowerCase()) &&
      same(head, byId(head.id))
    )
      return row;
    return { ...row, reviewDecidedAt: null };
  });
}

function current<T extends Decision<unknown>>(
  decision: T | null | undefined,
): decision is Extract<T, { status: "confirmed" }> {
  return (
    decision?.status === "confirmed" &&
    !!decision.evidence &&
    !!safeIdentifier(decision.head) &&
    decision.head === decision.revision
  );
}

type Ready = Extract<OfferEvidence, { status: "ready" }>;
type Result = Ready["entries"][number]["result"];
type Cited = Extract<
  Result,
  { status: "accredited" } | { reason: "guide_year_mismatch" }
>;

function subject(reference: OfferReference, id: string) {
  return JSON.stringify([offerScopeKey(reference.scope), id]);
}

// The catalog binds this exact review to the publication. A later review
// alone cannot establish what backed the publication, even in the same ms.
function ordered(
  binding: Guide,
  approval: Guide & { linkReview: Pin },
  instant: bigint,
) {
  return (
    typeof binding.publishedAt === "bigint" &&
    typeof binding.confirmedAt === "bigint" &&
    typeof approval.confirmedAt === "bigint" &&
    binding.guideReview.decidedAt <= binding.publishedAt &&
    binding.publishedAt <= binding.confirmedAt &&
    binding.confirmedAt <= approval.confirmedAt &&
    approval.linkReview.decidedAt <= approval.confirmedAt &&
    approval.confirmedAt <= instant
  );
}

function reviewPins(data: EditorialEvidenceSnapshot["data"]) {
  const captures = unique(data.captures, (row) => row.extractionId);

  return (citation: Citation, pin: Pin) => {
    const row = captures(citation.extractionId);
    return (
      !!citation.textFingerprint &&
      !!row &&
      !!pin?.id &&
      typeof pin.decidedAt === "bigint" &&
      row.extractionId === citation.extractionId &&
      row.captureId === citation.captureId &&
      row.reviewId === pin.id &&
      row.reviewDecidedAt === pin.decidedAt
    );
  };
}

function verifier(read: EditorialEvidenceSnapshot, instant: bigint) {
  const { data, catalog, editorial } = read;
  const bindings = unique(
    catalog?.observedAt === instant ? catalog.bindings : [],
    (row) => row.editionId,
  );
  const approvals = unique(
    editorial?.observedAt === instant ? editorial.editions : [],
    (row) => subject(row.reference, row.id),
  );
  const editions = unique(data.editions, (row) => row.editionId);
  const pinned = reviewPins(data);

  return (reference: OfferReference, id: string | null, result: Cited) => {
    if (!id) return false;
    const binding = bindings(id);
    const approval = approvals(subject(reference, id));
    const edition = editions(id);
    if (
      !current(binding) ||
      !current(approval) ||
      !edition ||
      binding.editionId !== id ||
      approval.id !== id ||
      !same(approval.reference, reference)
    )
      return false;
    const guide = binding.evidence,
      review = approval.evidence;
    return (
      review.catalogRevision === binding.revision &&
      guide.institutionId === edition.institutionId &&
      guide.courseId === edition.courseId &&
      review.courseId === edition.courseId &&
      guide.publishedAt === edition.publishedAt &&
      review.publishedAt === edition.publishedAt &&
      guide.guideYear === result.guideYear &&
      review.guideYear === result.guideYear &&
      same(guide.guideCitation, result.guideCitation) &&
      same(review.guideCitation, result.guideCitation) &&
      same(review.citation, result.citation) &&
      same(guide.guideReview, review.guideReview) &&
      pinned(result.guideCitation, guide.guideReview) &&
      pinned(result.citation, review.linkReview) &&
      ordered(guide, review, instant)
    );
  };
}

/** Internal edition-only projection. Only withhold evidence from one temporal
 * read. Never recover a citation from the register or an earlier response. */
export function inspectEditorialEvidenceAtMicros(
  instant: bigint,
  snapshot: EditorialEvidenceSnapshot,
  requests: Parameters<typeof inspectOfferEvidenceAtMicros>[2],
) {
  const read = structuredClone(snapshot);
  if (typeof instant !== "bigint" || read.observedAt !== instant)
    return { status: "unverified_instant", coverage: null } as const;
  const data = {
    ...read.data,
    captures: coveredCaptures(read, instant),
    teachingReviews: [],
    rules: [],
    ruleReviews: [],
    history: null,
  };
  const audit = inspectOfferEvidenceAtMicros(
    instant,
    { ...read, data },
    requests,
  );
  if (audit.status !== "inspected") return audit;
  const verified = verifier(read, instant);
  const rows = audit.rows.map((row) => {
    if (row.status !== "ready") return row;
    const { reference, citations, selectionOnly } = row;
    const entries = row.entries.map(({ editionId, result, otherOffers }) => {
      const hold =
        (result.status === "accredited" ||
          result.reason === "guide_year_mismatch") &&
        !verified(reference, editionId, result);
      return {
        editionId,
        result: hold
          ? ({
              status: "not_analyzed",
              reason: "missing_editorial_confirmation",
            } as const)
          : result,
        otherOffers: otherOffers.filter((other) =>
          verified(other.reference, editionId, other),
        ),
      };
    });
    return {
      status: "ready",
      reference,
      citations,
      selectionOnly,
      coverage: null,
      entries,
    } as const;
  });
  return { ...audit, rows };
}
