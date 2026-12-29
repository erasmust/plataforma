import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  createIndexedOfferConditionsVerifier,
  type OfferConditionReview,
} from "./offer-conditions.ts";
import type { EditorialEvidenceSnapshot } from "./offer-editorial-at.ts";
import type { ExactOfferEvidenceSnapshot } from "./offer-evidence-at.ts";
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
  lookupUniqueCapture,
  type PublicSourceCaptureRecord,
  safeIdentifier,
} from "./reviewed-assertion.ts";

type ExactLatestReview = NonNullable<
  ExactOfferEvidenceSnapshot["latestReviews"]
>[number];
type ExactReviewHistory = NonNullable<
  EditorialEvidenceSnapshot["reviewHistory"]
>;

// Exact capture-review pin linking a confirmed offer revision to the
// publication review, fragment and text fingerprint of every cited assertion.
export type SavedOfferCitationPin = Readonly<{
  role: "scope" | "agreement" | "call" | `deadline:${string}`;
  extractionId: string;
  captureId: string;
  fragmentId: string;
  textFingerprint: string;
  reviewId: string;
  reviewDecidedAt: bigint;
}>;

// Optional server-owned microsecond instants from a single database read.
// Reuses the editorial head/status/history contracts from #415 without
// fabricating missing coverage or inferring microseconds from Date values.
export type SavedOfferConfirmationInstant = Readonly<
  {
    reference: OfferReference;
    head: string;
  } & (
    | { status: "pending" | "withdrawn" }
    | {
        status: "confirmed";
        revision: string;
        deadlineAssignments: string | null;
        confirmedAt: bigint;
        reviewPins: readonly SavedOfferCitationPin[];
      }
  )
>;

export type SavedOfferExactCaptureInstants = Readonly<
  Pick<
    ExactOfferEvidenceSnapshot["data"]["captures"][number],
    | "extractionId"
    | "captureId"
    | "capturedAt"
    | "extractedAt"
    | "reviewDecidedAt"
    | "reviewId"
  >
>;

export type SavedOfferExactInstants = Readonly<{
  observedAt: bigint;
  confirmations: readonly SavedOfferConfirmationInstant[];
  captures: readonly SavedOfferExactCaptureInstants[];
  latestReviews: ExactOfferEvidenceSnapshot["latestReviews"];
  reviewHistory: EditorialEvidenceSnapshot["reviewHistory"];
}>;

export type SavedOfferConditions = {
  reviews: readonly OfferConditionReview[];
  captures: readonly PublicSourceCaptureRecord[];
  exactInstants?: SavedOfferExactInstants;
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
  return (
    scope: OfferScope,
    data: Omit<OfferScopeData, "claims">,
    observedAtMs?: number,
  ) => {
    const checked = verify(scope, data, observedAtMs);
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

const madridDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const guidSchema = z.guid();

function floorMicrosToMs(us: unknown): number {
  if (typeof us !== "bigint") return Number.NaN;
  return Number((us < 0n ? us - 999n : us) / 1000n);
}

function isFiniteMicros(us: unknown): us is bigint {
  if (typeof us !== "bigint") return false;
  const ms = floorMicrosToMs(us);
  return Number.isFinite(ms) && Number.isFinite(new Date(ms).getTime());
}

function isClockCoherent(
  observedAt: unknown,
  asOf: string,
  observedAtMs?: number,
) {
  if (!isFiniteMicros(observedAt)) return false;
  const ms = floorMicrosToMs(observedAt);
  if (madridDay.format(new Date(ms)) !== asOf) return false;
  return (
    observedAtMs === undefined ||
    (Number.isFinite(observedAtMs) && ms === observedAtMs)
  );
}

function normalizeScopeId(value: string) {
  return guidSchema.safeParse(value).success ? value.toLowerCase() : value;
}

// UUID aliases collide as ambiguous; non-UUID literals remain case-sensitive.
function confirmationIndexKey(scope: OfferScope | undefined) {
  if (!scope || !offerScopeKey(scope)) return null;
  return JSON.stringify([
    normalizeScopeId(scope.offerId),
    normalizeScopeId(scope.destinationInstitutionId),
    scope.siteType,
    normalizeScopeId(scope.siteId),
    normalizeScopeId(scope.originInstitutionId),
    normalizeScopeId(scope.degreeId),
    scope.academicYear,
    scope.period,
  ]);
}

function safeLower(value: unknown) {
  return typeof value === "string" ? value.toLowerCase() : null;
}

function uniqueBy<T>(rows: readonly T[], keyOf: (row: T) => string | null) {
  const values = new Map<string, T | null>();
  let malformed = false;
  for (const row of rows) {
    const key = keyOf(row);
    if (key === null) {
      malformed = true;
      continue;
    }
    values.set(key, values.has(key) ? null : row);
  }
  return { values, malformed };
}

function indexExactConfirmations(
  confirmations: readonly SavedOfferConfirmationInstant[],
) {
  const byScope = new Map<string, SavedOfferConfirmationInstant | null>();
  if (!Array.isArray(confirmations)) return byScope;
  for (const entry of structuredClone(confirmations)) {
    if (!entry || typeof entry !== "object" || !entry.reference) continue;
    const key = confirmationIndexKey(entry.reference.scope);
    if (!key) continue;
    byScope.set(key, byScope.has(key) ? null : entry);
  }
  return byScope;
}

function recordOwnerClaim(
  owners: Map<string, string>,
  disputed: Set<string>,
  reviewId: unknown,
  captureId: unknown,
) {
  const capKey = safeLower(captureId);
  if (capKey === null) return false;
  if (reviewId === null || reviewId === undefined) return true;
  const revKey = safeLower(reviewId);
  if (revKey === null) return false;
  if (!revKey) return true;
  const first = owners.get(revKey);
  if (first === undefined) owners.set(revKey, capKey);
  else if (first !== capKey) {
    disputed.add(first);
    disputed.add(capKey);
  }
  return true;
}

function collectDisputedReviewOwners(
  exactCaptures: readonly SavedOfferExactCaptureInstants[],
  latestReviews: readonly ExactLatestReview[],
  decisions: readonly ExactLatestReview[],
) {
  const owners = new Map<string, string>();
  const disputed = new Set<string>();
  let malformed = false;
  for (const row of exactCaptures) {
    if (
      !row ||
      !recordOwnerClaim(owners, disputed, row.reviewId, row.captureId)
    )
      malformed = true;
  }
  for (const row of [...latestReviews, ...decisions]) {
    if (!row || !recordOwnerClaim(owners, disputed, row.id, row.captureId))
      malformed = true;
  }
  return { disputed, malformed };
}

function matchesCapture(
  exact: SavedOfferExactCaptureInstants,
  record: PublicSourceCaptureRecord,
  observedAt: bigint,
) {
  return (
    exact.captureId === record.captureId &&
    isFiniteMicros(exact.capturedAt) &&
    isFiniteMicros(exact.extractedAt) &&
    isFiniteMicros(exact.reviewDecidedAt) &&
    exact.capturedAt <= exact.extractedAt &&
    exact.extractedAt <= exact.reviewDecidedAt &&
    exact.reviewDecidedAt <= observedAt &&
    record.extractedAt instanceof Date &&
    record.reviewDecidedAt instanceof Date &&
    floorMicrosToMs(exact.extractedAt) === record.extractedAt.getTime() &&
    floorMicrosToMs(exact.reviewDecidedAt) === record.reviewDecidedAt.getTime()
  );
}

// Require a one-to-one projection in both directions, including uncited
// extractions. A mismatched pair disputes both captures, not the whole batch.
function checkSiblingCoverage(
  records: CaptureIndex,
  exactCaptures: readonly SavedOfferExactCaptureInstants[],
  byExtraction: ReadonlyMap<string, SavedOfferExactCaptureInstants | null>,
  disputed: Set<string>,
  observedAt: bigint,
) {
  for (const [key, rows] of records.byExtraction) {
    const exact = byExtraction.get(key);
    for (const record of rows) {
      const capKey = safeLower(record.captureId);
      if (capKey === null) return true;
      if (exact?.captureId !== record.captureId) disputed.add(capKey);
    }
  }
  const previousByCapture = new Map<string, SavedOfferExactCaptureInstants>();
  for (const exact of exactCaptures) {
    const capKey = exact.captureId.toLowerCase();
    const previous = previousByCapture.get(capKey);
    const match = lookupUniqueCapture(exact.extractionId, records);
    if (
      !byExtraction.get(exact.extractionId.toLowerCase()) ||
      !match.ok ||
      !matchesCapture(exact, match.record, observedAt) ||
      (previous &&
        (previous.capturedAt !== exact.capturedAt ||
          previous.reviewDecidedAt !== exact.reviewDecidedAt ||
          previous.reviewId !== exact.reviewId))
    )
      disputed.add(capKey);
    previousByCapture.set(capKey, exact);
  }
  return false;
}

function checkHistoryDecisions(
  captures: readonly SavedOfferExactCaptureInstants[],
  decisions: readonly ExactLatestReview[],
  heads: ReadonlyMap<string, ExactLatestReview | null>,
  byId: ReadonlyMap<string, ExactLatestReview | null>,
  disputed: Set<string>,
) {
  const capturedAt = new Map(
    captures.map((row) => [row.captureId.toLowerCase(), row.capturedAt]),
  );
  let malformed = false;
  for (const row of decisions) {
    const capKey = safeLower(row?.captureId);
    const idKey = safeLower(row?.id);
    if (capKey === null || idKey === null) {
      malformed = true;
      continue;
    }
    const head = heads.get(capKey);
    const start = capturedAt.get(capKey);
    const isStaleOrTied =
      !head ||
      !byId.get(idKey) ||
      row.captureId !== head.captureId ||
      !isFiniteMicros(row.decidedAt) ||
      !isFiniteMicros(start) ||
      row.decidedAt < start ||
      !isFiniteMicros(head.decidedAt) ||
      (row.id !== head.id && row.decidedAt >= head.decidedAt);
    if (isStaleOrTied) disputed.add(capKey);
  }
  return malformed;
}

type ExactCaptureIndex =
  | { valid: false }
  | {
      valid: true;
      byExtraction: ReadonlyMap<string, SavedOfferExactCaptureInstants | null>;
      heads: ReadonlyMap<string, ExactLatestReview | null>;
      byDecisionId: ReadonlyMap<string, ExactLatestReview | null>;
      completeIds: ReadonlyMap<string, string | null>;
      disputedCaptures: ReadonlySet<string>;
    };

function hasCompleteHistoryShape(
  exactInstants: SavedOfferExactInstants,
): exactInstants is SavedOfferExactInstants & {
  latestReviews: readonly ExactLatestReview[];
  reviewHistory: ExactReviewHistory;
} {
  const { captures, latestReviews, reviewHistory, observedAt } = exactInstants;
  return (
    isFiniteMicros(observedAt) &&
    Array.isArray(captures) &&
    Array.isArray(latestReviews) &&
    reviewHistory !== null &&
    typeof reviewHistory === "object" &&
    reviewHistory.observedAt === observedAt &&
    Array.isArray(reviewHistory.completeCaptureIds) &&
    Array.isArray(reviewHistory.decisions)
  );
}

function collectCaptureMaps(
  exactCaptures: readonly SavedOfferExactCaptureInstants[],
  latestReviews: readonly ExactLatestReview[],
  history: ExactReviewHistory,
) {
  const byExtraction = uniqueBy(exactCaptures, (r) =>
    safeLower(r?.extractionId),
  );
  const heads = uniqueBy(latestReviews, (r) => safeLower(r?.captureId));
  const byDecisionId = uniqueBy(history.decisions, (r) => safeLower(r?.id));
  const completeIds = uniqueBy(history.completeCaptureIds, safeLower);
  const malformed =
    byExtraction.malformed ||
    heads.malformed ||
    byDecisionId.malformed ||
    completeIds.malformed;
  return {
    byExtraction: byExtraction.values,
    heads: heads.values,
    byDecisionId: byDecisionId.values,
    completeIds: completeIds.values,
    malformed,
  };
}

function indexExactCaptures(
  exactInstants: SavedOfferExactInstants,
  records: CaptureIndex,
): ExactCaptureIndex {
  if (!hasCompleteHistoryShape(exactInstants)) return { valid: false };
  const exactCaptures = structuredClone(exactInstants.captures);
  const latestReviews = structuredClone(exactInstants.latestReviews);
  const history = structuredClone(exactInstants.reviewHistory);
  const maps = collectCaptureMaps(exactCaptures, latestReviews, history);
  const owners = collectDisputedReviewOwners(
    exactCaptures,
    latestReviews,
    history.decisions,
  );
  const disputed = owners.disputed;
  const bad =
    maps.malformed ||
    owners.malformed ||
    checkSiblingCoverage(
      records,
      exactCaptures,
      maps.byExtraction,
      disputed,
      exactInstants.observedAt,
    ) ||
    checkHistoryDecisions(
      exactCaptures,
      history.decisions,
      maps.heads,
      maps.byDecisionId,
      disputed,
    );
  if (bad) return { valid: false };
  return {
    valid: true,
    byExtraction: maps.byExtraction,
    heads: maps.heads,
    byDecisionId: maps.byDecisionId,
    completeIds: maps.completeIds,
    disputedCaptures: disputed,
  };
}

function verifyExactCaptureRecord(
  claim: AccreditedAssertionCitation,
  index: Extract<ExactCaptureIndex, { valid: true }>,
) {
  const extKey = claim.extractionId.toLowerCase();
  const exact = index.byExtraction.get(extKey);
  if (
    !exact ||
    exact.extractionId !== claim.extractionId ||
    exact.captureId !== claim.captureId
  )
    return false;
  const capKey = exact.captureId.toLowerCase();
  const head = index.heads.get(capKey);
  if (
    index.disputedCaptures.has(capKey) ||
    head?.decision !== "published" ||
    head.captureId !== exact.captureId ||
    index.completeIds.get(capKey) !== exact.captureId ||
    typeof exact.reviewId !== "string" ||
    !safeIdentifier(exact.reviewId) ||
    exact.reviewId !== head.id ||
    exact.reviewDecidedAt !== head.decidedAt
  )
    return false;
  return isDeepStrictEqual(head, index.byDecisionId.get(head.id.toLowerCase()));
}

function isConfirmedForReference(
  confirmation: SavedOfferConfirmationInstant | null | undefined,
  reference: OfferReference,
  deadlineAssignments: string | null,
  observedAt: bigint,
): confirmation is Extract<
  SavedOfferConfirmationInstant,
  { status: "confirmed" }
> {
  return (
    confirmation?.status === "confirmed" &&
    typeof confirmation.head === "string" &&
    !!safeIdentifier(confirmation.head) &&
    confirmation.head === confirmation.revision &&
    confirmation.revision === reference.revision &&
    confirmation.deadlineAssignments === deadlineAssignments &&
    isDeepStrictEqual(confirmation.reference, reference) &&
    isFiniteMicros(confirmation.confirmedAt) &&
    confirmation.confirmedAt <= observedAt &&
    Array.isArray(confirmation.reviewPins)
  );
}

type CitationClaim = readonly [
  SavedOfferCitationPin["role"],
  AccreditedAssertionCitation,
];

function pinMatchesClaim(
  pin: SavedOfferCitationPin | null | undefined,
  claim: AccreditedAssertionCitation,
  exact: SavedOfferExactCaptureInstants | null | undefined,
  confirmedAt: bigint,
  observedAt: bigint,
) {
  return (
    !!pin &&
    !!exact &&
    typeof claim.textFingerprint === "string" &&
    claim.textFingerprint.length > 0 &&
    pin.extractionId === claim.extractionId &&
    pin.captureId === claim.captureId &&
    pin.fragmentId === claim.fragmentId &&
    typeof pin.textFingerprint === "string" &&
    pin.textFingerprint === claim.textFingerprint &&
    pin.reviewId === exact.reviewId &&
    isFiniteMicros(pin.reviewDecidedAt) &&
    pin.reviewDecidedAt === exact.reviewDecidedAt &&
    pin.reviewDecidedAt <= confirmedAt &&
    pin.reviewDecidedAt <= observedAt
  );
}

function verifyReviewPins(
  pins: readonly SavedOfferCitationPin[],
  claims: readonly CitationClaim[],
  exactByExtraction: ReadonlyMap<string, SavedOfferExactCaptureInstants | null>,
  confirmedAt: bigint,
  observedAt: bigint,
) {
  const indexed = uniqueBy(pins, (pin) => pin?.role ?? null);
  if (indexed.malformed || pins.length !== claims.length) return false;
  for (const [role, claim] of claims) {
    const pin = indexed.values.get(role);
    const exact = exactByExtraction.get(claim.extractionId.toLowerCase());
    if (!pinMatchesClaim(pin, claim, exact, confirmedAt, observedAt))
      return false;
  }
  return true;
}

const failClosedExactCheck = {
  checkClock: () => "unreviewed_source" as const,
  checkEvidence: () => "unreviewed_source" as const,
};

function createExactInstantsCheck(
  exactInstants: SavedOfferExactInstants | undefined,
  records: CaptureIndex,
) {
  if (exactInstants === undefined) return null;
  if (
    exactInstants === null ||
    typeof exactInstants !== "object" ||
    Array.isArray(exactInstants)
  )
    return failClosedExactCheck;
  const observedAt = exactInstants.observedAt;
  const confirmations = indexExactConfirmations(exactInstants.confirmations);
  const captures = indexExactCaptures(exactInstants, records);

  return {
    checkClock: (asOf: string, observedAtMs?: number) =>
      isClockCoherent(observedAt, asOf, observedAtMs)
        ? null
        : ("unreviewed_source" as const),
    checkEvidence: (
      reference: OfferReference,
      claims: readonly CitationClaim[],
      deadlineAssignments: string | null,
    ): "unreviewed_source" | "unreviewed_assertion" | null => {
      if (!captures.valid) return "unreviewed_source";
      for (const [, claim] of claims) {
        if (!verifyExactCaptureRecord(claim, captures))
          return "unreviewed_source";
      }
      const key = confirmationIndexKey(reference.scope);
      const confirmation = key ? confirmations.get(key) : null;
      if (
        !isConfirmedForReference(
          confirmation,
          reference,
          deadlineAssignments,
          observedAt,
        )
      )
        return "unreviewed_assertion";
      if (
        !verifyReviewPins(
          confirmation.reviewPins,
          claims,
          captures.byExtraction,
          confirmation.confirmedAt,
          observedAt,
        )
      )
        return "unreviewed_assertion";
      return null;
    },
  };
}

type CheckedReview = Extract<
  ReturnType<ReturnType<typeof createIndexedOfferConditionsVerifier>>,
  { status: "accredited" }
>;

function deadlineAssignmentsHash(
  rows: CheckedReview["citations"]["deadlines"],
): string | null {
  if (!rows.length) return null;
  const assignments = rows
    .map(({ key, relation, procedureId }) =>
      JSON.stringify([key, relation, procedureId ?? null]),
    )
    .sort();
  return createHash("sha256").update(JSON.stringify(assignments)).digest("hex");
}

function buildDeadlineEvidence(
  scope: OfferScope,
  data: Omit<OfferScopeData, "claims">,
  checked: CheckedReview,
  assignments: string | null,
) {
  const { reference, citations, citation } = checked;
  const rows = citations.deadlines;
  if (!rows.length || assignments === null)
    return { status: "accredited", reference, deadlines: undefined } as const;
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
  return {
    status: "accredited",
    reference,
    deadlines: { baseRevision, assignments },
  } as const;
}

// Only synthetic snapshots for now. Bind the verifier here so a caller cannot
// supply a result computed for a different selector, profile or date.
export function createSavedOfferReview({
  reviews,
  captures,
  exactInstants,
}: SavedOfferConditions) {
  const records = indexCaptures(captures);
  const verify = createIndexedOfferConditionsVerifier(reviews, records);
  const isDisputed = createCitationDisputeCheck(captures);
  const exact = createExactInstantsCheck(exactInstants, records);
  return (
    scope: OfferScope,
    data: Omit<OfferScopeData, "claims">,
    observedAtMs?: number,
  ) => {
    const clockFailure = exact?.checkClock(data.asOf, observedAtMs);
    if (clockFailure)
      return { status: "not_analyzed", reason: clockFailure } as const;
    // With no claims, missing_scope marks the point after the existing
    // selector, context, unique row and source checks have all passed.
    const prior = resolveOfferScope(scope, { ...data, claims: [] });
    if (prior.status === "not_analyzed" && prior.reason !== "missing_scope")
      return prior;

    const checked = verify(scope, data);
    if (checked.status !== "accredited")
      return { status: checked.status, reason: checked.reason } as const;
    const { citations } = checked;
    const claims: CitationClaim[] = [
      ["scope", citations.scope],
      ["agreement", citations.agreement],
      ["call", citations.call],
      ...citations.deadlines.map(
        ({ key, citation }): CitationClaim => [`deadline:${key}`, citation],
      ),
    ];
    if (claims.some(([, claim]) => isDisputed(claim)))
      return { status: "not_analyzed", reason: "unreviewed_source" } as const;
    const assignments = deadlineAssignmentsHash(citations.deadlines);
    const exactFailure = exact?.checkEvidence(
      checked.reference,
      claims,
      assignments,
    );
    if (exactFailure)
      return { status: "not_analyzed", reason: exactFailure } as const;
    return buildDeadlineEvidence(scope, data, checked, assignments);
  };
}
