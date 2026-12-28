import { createHash } from "node:crypto";
import {
  createOfferConditionsVerifier,
  type OfferConditionReview,
} from "./offer-conditions.ts";
import {
  type OfferReference,
  type OfferScope,
  type OfferScopeData,
  resolveOfferScope,
} from "./offer-scope.ts";
import type { PublicSourceCaptureRecord } from "./reviewed-assertion.ts";

export type SavedOfferConditions = {
  reviews: readonly OfferConditionReview[];
  captures: readonly PublicSourceCaptureRecord[];
};

// D39 covers procedure identities when present. Its older format covers
// the rows but not their assignment to the application or another procedure.
export type DeadlineEvidence = {
  baseRevision: string;
  assignments: string | null;
};

export function compareSavedOffer(
  original: OfferReference,
  current: { reference: OfferReference; deadlines?: DeadlineEvidence },
  saved: DeadlineEvidence | undefined,
) {
  const { deadlines, reference } = current;
  const same = original.revision === reference.revision;
  if (!deadlines) return same ? null : "changed";
  if (saved) {
    if (saved.baseRevision !== deadlines.baseRevision) return "changed";
    if (saved.assignments === deadlines.assignments) return null;
    if (saved.assignments === null) return "unknown_saved_deadline_relation";
    if (deadlines.assignments === null) return "unknown_deadline_relation";
    return "changed";
  }
  // A historical base revision cannot attest to an assignment. A partial
  // reader also cannot tell an older identified revision from a changed row.
  if (original.revision === deadlines.baseRevision)
    return "unknown_saved_deadline_relation";
  if (deadlines.assignments === null) return "unknown_deadline_relation";
  return same ? null : "changed";
}

export function createSavedOfferConditions(conditions: SavedOfferConditions) {
  const verify = createSavedOfferReview(conditions);
  return (scope: OfferScope, data: Omit<OfferScopeData, "claims">) => {
    const checked = verify(scope, data);
    return checked.status === "accredited"
      ? ({ status: checked.status, reference: checked.reference } as const)
      : checked;
  };
}

// Compare the facts shared across extractions, including uncited rows.
// This projection has neither the decision history nor submillisecond times.
function disputedIds(
  captures: SavedOfferConditions["captures"],
  key: "sourceId" | "captureId",
  facts: (row: PublicSourceCaptureRecord) => readonly unknown[],
) {
  const seen = new Map<string, string>();
  const disputed = new Set<string>();
  for (const row of captures) {
    if (typeof row[key] !== "string") continue;
    const id = row[key].toLowerCase();
    const value = JSON.stringify(facts(row));
    if (seen.has(id) && seen.get(id) !== value) disputed.add(id);
    seen.set(id, value);
  }
  return disputed;
}

export function createCitationDisputeCheck(
  captures: SavedOfferConditions["captures"],
) {
  const disputedSources = disputedIds(captures, "sourceId", (r) => [
    r.institutionId,
    r.sourceStatus,
    r.robotsStatus,
    r.tdmReservation,
  ]);
  const disputedCaptures = disputedIds(captures, "captureId", (r) => [
    r.sourceId,
    r.sourceUrl,
    r.captureStatus,
    r.fileKey,
    r.normalizedTextSha256,
    r.reviewDecision,
    r.reviewDecidedAt instanceof Date ? r.reviewDecidedAt.getTime() : null,
  ]);
  return (ref: Pick<PublicSourceCaptureRecord, "sourceId" | "captureId">) =>
    disputedSources.has(ref.sourceId.toLowerCase()) ||
    disputedCaptures.has(ref.captureId.toLowerCase());
}

// Only synthetic snapshots for now. Bind the verifier here so a caller cannot
// supply a result computed for a different selector, profile or date.
export function createSavedOfferReview({
  reviews,
  captures,
}: SavedOfferConditions) {
  const verify = createOfferConditionsVerifier(reviews, captures);
  const isDisputed = createCitationDisputeCheck(captures);
  return (scope: OfferScope, data: Omit<OfferScopeData, "claims">) => {
    // With no claims, missing_scope marks the point after the existing
    // selector, context, unique row and source checks have all passed.
    const prior = resolveOfferScope(scope, { ...data, claims: [] });
    if (prior.status === "not_analyzed" && prior.reason !== "missing_scope")
      return prior;

    const checked = verify(scope, data);
    if (checked.status !== "accredited")
      return { status: checked.status, reason: checked.reason } as const;
    const { reference, citations, citation } = checked;
    const rows = citations.deadlines;
    const claims = [
      citations.scope,
      citations.agreement,
      citations.call,
      ...rows.map((row) => row.citation),
    ];
    if (claims.some(isDisputed))
      return { status: "not_analyzed", reason: "unreviewed_source" } as const;
    if (!rows.length)
      return {
        status: checked.status,
        reference,
        deadlines: undefined,
      } as const;

    // Compare the projection shared by both readers before comparing the
    // extra evidence. Never substitute this projection for the D39 reference.
    let baseRevision = reference.revision;
    if (rows.some((row) => row.procedureId !== undefined)) {
      const base = resolveOfferScope(scope, {
        ...data,
        claims: [
          {
            scope,
            evidence: {
              ...citation,
              public: true,
              reviewed: true,
              excerpt: citation.sourceQuote,
            },
          },
        ],
      });
      if (base.status !== "accredited") return base;
      baseRevision = base.reference.revision;
    }
    const assignments = rows
      .map(({ key, relation, procedureId }) =>
        JSON.stringify([key, relation, procedureId ?? null]),
      )
      .sort();
    return {
      status: checked.status,
      reference,
      deadlines: {
        baseRevision,
        assignments: createHash("sha256")
          .update(JSON.stringify(assignments))
          .digest("hex"),
      },
    } as const;
  };
}
