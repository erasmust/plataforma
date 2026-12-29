import type {
  CaptureReviewDecision,
  CaptureStatus,
  RobotsStatus,
  SourceStatus,
  TdmReservation,
} from "@ea/sources";
import {
  type EditorialEvidenceSnapshot,
  inspectEditorialEvidenceAtMicros,
} from "./offer-editorial-at.ts";

/**
 * Caller attestation proving central `authorize()` ran before reading sources
 * and assembling the editorial snapshot. This adapter never invents authority.
 */
export type EditorialSqlReadAuthorization = Readonly<{
  authorizationVerified: true;
  action: string;
}>;

/** Wire format returned by the single read-only `@ea/sources` SQL query. */
export type OfferCaptureReviewSqlRow = Readonly<{
  id: string;
  capture_id: string;
  decision: string;
  decided_at_us: string;
}>;

export type OfferCaptureFragmentSqlRow = Readonly<{
  id: string;
  extraction_id: string;
  capture_id: string;
  field: string;
  text: string;
  order_index: number;
}>;

export type OfferCaptureExtractionSqlRow = Readonly<{
  extraction_id: string;
  capture_id: string;
  extracted_at_us: string;
  private_course_catalogue: boolean;
  fragments: readonly OfferCaptureFragmentSqlRow[];
}>;

export type OfferCaptureHistorySqlRow = Readonly<{
  requested_capture_id: string;
  observed_at_us: string;
  capture_present: boolean;
  source_id: string | null;
  institution_id: string | null;
  source_status: string | null;
  robots_status: string | null;
  tdm_reservation: string | null;
  capture_id: string | null;
  capture_source_id: string | null;
  capture_source_url: string | null;
  capture_status: string | null;
  file_key: string | null;
  normalized_text_sha256: string | null;
  captured_at_us: string | null;
  purged_at_us: string | null;
  review_count: number | string;
  head_review: OfferCaptureReviewSqlRow | null;
  reviews: readonly OfferCaptureReviewSqlRow[];
  extractions: readonly OfferCaptureExtractionSqlRow[];
}>;

/**
 * Non-sources parts required from the caller.
 *
 * Guarantees the caller MUST uphold:
 * 1. Pre-authorization checked via central `authorize(actor, action, resource)`.
 * 2. All non-sources records (`context`, `offers`, `conditions`, `editions`,
 *    `publications`, `links`, `catalog`, `editorial`) come from server reads
 *    at the same cut (never reconstructed from client input).
 * 3. `catalog.observedAt` and `editorial.observedAt` keep their true DB instant
 *    in exact microseconds (`bigint`) — never overwritten to match SQL rows.
 * 4. `publishedAt` and `confirmedAt` are exact database microseconds (`bigint`),
 *    never rounded through `Date` or `Number`.
 * 5. A capture-scoped SQL read never proves batch/destination coverage.
 */
export type CallerEditorialSnapshotParts = Readonly<{
  authorization: EditorialSqlReadAuthorization;
  context: EditorialEvidenceSnapshot["context"];
  offers: EditorialEvidenceSnapshot["offers"];
  conditions: EditorialEvidenceSnapshot["data"]["conditions"];
  editions: EditorialEvidenceSnapshot["data"]["editions"];
  publications: EditorialEvidenceSnapshot["data"]["publications"];
  links: EditorialEvidenceSnapshot["data"]["links"];
  catalog: EditorialEvidenceSnapshot["catalog"];
  editorial: EditorialEvidenceSnapshot["editorial"];
}>;

export type OfferEditorialSqlAdapterInput = Readonly<{
  requestedCaptureIds: readonly string[];
  sqlRows: readonly OfferCaptureHistorySqlRow[];
  caller: CallerEditorialSnapshotParts;
}>;

export type AdaptedCapturePresence =
  "present_with_decisions" | "present_without_decisions" | "absent" | "invalid";

export type AdaptedSqlInventorySummary = Readonly<{
  requestedCaptureIds: readonly string[];
  completeCaptureIds: readonly string[];
  presentWithDecisionsCaptureIds: readonly string[];
  presentWithoutDecisionsCaptureIds: readonly string[];
  absentCaptureIds: readonly string[];
  presentWithoutExtractionsCaptureIds: readonly string[];
  purgedCaptureIds: readonly string[];
  invalidCaptureIds: readonly string[];
  unexpectedCaptureIds: readonly string[];
  presenceByCaptureId: ReadonlyMap<string, AdaptedCapturePresence>;
  /** Capture-scoped reads never prove batch or destination coverage. */
  coverageProvable: false;
}>;

export type AdaptedEditorialSnapshotResult =
  | Readonly<{
      status: "unauthorized";
      reason: "pre_authorization_required";
    }>
  | Readonly<{
      status: "invalid_caller_parts";
      missingFields: readonly string[];
    }>
  | Readonly<{
      status: "invalid_inventory";
      reason: "empty_inventory" | "invalid_capture_id" | "duplicate_capture_id";
    }>
  | Readonly<{
      status: "empty_read";
      requestedCaptureIds: readonly string[];
    }>
  | Readonly<{
      status: "mixed_observations";
      observedAtMicros: readonly string[];
    }>
  | Readonly<{
      status: "ready" | "partial";
      observedAt: bigint;
      snapshot: EditorialEvidenceSnapshot;
      inventory: AdaptedSqlInventorySummary;
    }>;

type ExactCapture = EditorialEvidenceSnapshot["data"]["captures"][number];
type ExactReview = NonNullable<
  EditorialEvidenceSnapshot["latestReviews"]
>[number];

const DECIMAL_INT_RE = /^-?\d+$/;
const NON_NEGATIVE_INT_RE = /^\d+$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function canonicalizeCaptureId(id: string): string {
  return UUID_RE.test(id) ? id.toLowerCase() : id;
}

const SOURCE_STATUSES = new Set<SourceStatus>([
  "active",
  "paused",
  "blocked",
  "retired",
]);
const ROBOTS_STATUSES = new Set<RobotsStatus>([
  "allowed",
  "disallowed",
  "missing",
  "error",
  "unknown",
]);
const TDM_RESERVATIONS = new Set<TdmReservation>([
  "none",
  "reserved",
  "unknown",
]);
const CAPTURE_STATUSES = new Set<CaptureStatus>([
  "discovered",
  "downloaded",
  "unavailable",
  "reserved",
]);
const REVIEW_DECISIONS = new Set<CaptureReviewDecision>([
  "in_review",
  "published",
  "rejected",
]);

function parseExactMicros(raw: unknown): bigint | null {
  if (typeof raw !== "string" || !DECIMAL_INT_RE.test(raw)) return null;
  return BigInt(raw);
}

function parseNonNegativeCount(raw: unknown): bigint | null {
  if (typeof raw === "string" && NON_NEGATIVE_INT_RE.test(raw)) {
    return BigInt(raw);
  }
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0) {
    return BigInt(raw);
  }
  return null;
}

function checkCallerParts(
  caller: CallerEditorialSnapshotParts | null | undefined,
):
  | { ok: true }
  | {
      ok: false;
      failure: Extract<
        AdaptedEditorialSnapshotResult,
        { status: "unauthorized" | "invalid_caller_parts" }
      >;
    } {
  if (
    caller?.authorization?.authorizationVerified !== true ||
    typeof caller.authorization.action !== "string" ||
    caller.authorization.action.trim().length === 0
  ) {
    return {
      ok: false,
      failure: { status: "unauthorized", reason: "pre_authorization_required" },
    };
  }
  const missing: string[] = [];
  if (!caller.context) missing.push("context");
  if (!Array.isArray(caller.offers)) missing.push("offers");
  if (!Array.isArray(caller.conditions)) missing.push("conditions");
  if (!Array.isArray(caller.editions)) missing.push("editions");
  if (!Array.isArray(caller.publications)) missing.push("publications");
  if (!Array.isArray(caller.links)) missing.push("links");
  if (!("catalog" in caller)) missing.push("catalog");
  if (!("editorial" in caller)) missing.push("editorial");
  if (missing.length > 0) {
    return {
      ok: false,
      failure: { status: "invalid_caller_parts", missingFields: missing },
    };
  }
  return { ok: true };
}

function sameReview(left: ExactReview, right: ExactReview): boolean {
  return (
    left.id === right.id &&
    left.captureId === right.captureId &&
    left.decidedAt === right.decidedAt &&
    left.decision === right.decision
  );
}

function parseReview(raw: unknown): ExactReview | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  if (
    typeof item.id !== "string" ||
    item.id.trim().length === 0 ||
    typeof item.capture_id !== "string" ||
    item.capture_id.trim().length === 0 ||
    typeof item.decision !== "string" ||
    !REVIEW_DECISIONS.has(item.decision as CaptureReviewDecision)
  ) {
    return null;
  }
  const decidedAt = parseExactMicros(item.decided_at_us);
  if (decidedAt === null) return null;
  return {
    id: item.id,
    captureId: item.capture_id,
    decision: item.decision as CaptureReviewDecision,
    decidedAt,
  };
}

function collectRowDecisions(row: OfferCaptureHistorySqlRow): ExactReview[] {
  const out: ExactReview[] = [];
  if (Array.isArray(row.reviews)) {
    for (const item of row.reviews) {
      const parsed = parseReview(item);
      if (parsed) out.push(parsed);
    }
  }
  if (row.head_review) {
    const head = parseReview(row.head_review);
    if (head && !out.some((decision) => sameReview(decision, head))) {
      out.push(head);
    }
  }
  return out;
}

type AdaptedRow =
  | { kind: "absent" }
  | { kind: "invalid"; leakedDecisions: ExactReview[] }
  | {
      kind: "present";
      state: "present_with_decisions" | "present_without_decisions";
      purged: boolean;
      captures: ExactCapture[];
      headReview: ExactReview | null;
      reviews: ExactReview[];
    };

function adaptSingleRow(
  expectedId: string,
  row: OfferCaptureHistorySqlRow,
  reviewCounts: ReadonlyMap<string, number>,
): AdaptedRow {
  if (row.requested_capture_id !== expectedId) {
    return { kind: "invalid", leakedDecisions: collectRowDecisions(row) };
  }
  if (row.capture_present !== true) {
    if (
      row.capture_present !== false ||
      row.source_id !== null ||
      row.institution_id !== null ||
      row.source_status !== null ||
      row.robots_status !== null ||
      row.tdm_reservation !== null ||
      row.capture_id !== null ||
      row.capture_source_id !== null ||
      row.capture_source_url !== null ||
      row.capture_status !== null ||
      row.file_key !== null ||
      row.normalized_text_sha256 !== null ||
      row.captured_at_us !== null ||
      row.purged_at_us !== null ||
      (row.review_count !== "0" && row.review_count !== 0) ||
      row.head_review !== null ||
      !Array.isArray(row.reviews) ||
      row.reviews.length !== 0 ||
      !Array.isArray(row.extractions) ||
      row.extractions.length !== 0
    ) {
      return { kind: "invalid", leakedDecisions: collectRowDecisions(row) };
    }
    return { kind: "absent" };
  }

  const leakedDecisions = collectRowDecisions(row);
  const capturedAt = parseExactMicros(row.captured_at_us);
  const purgedAt =
    row.purged_at_us === null ? null : parseExactMicros(row.purged_at_us);
  const reviewCount = parseNonNegativeCount(row.review_count);

  if (
    row.capture_id !== expectedId ||
    typeof row.source_id !== "string" ||
    row.capture_source_id !== row.source_id ||
    typeof row.institution_id !== "string" ||
    typeof row.capture_source_url !== "string" ||
    !SOURCE_STATUSES.has(row.source_status as SourceStatus) ||
    !ROBOTS_STATUSES.has(row.robots_status as RobotsStatus) ||
    !TDM_RESERVATIONS.has(row.tdm_reservation as TdmReservation) ||
    !CAPTURE_STATUSES.has(row.capture_status as CaptureStatus) ||
    capturedAt === null ||
    (row.purged_at_us !== null && purgedAt === null) ||
    reviewCount === null ||
    !Array.isArray(row.reviews) ||
    reviewCount !== BigInt(row.reviews.length) ||
    !Array.isArray(row.extractions)
  ) {
    return { kind: "invalid", leakedDecisions };
  }

  const reviews: ExactReview[] = [];
  let latest: ExactReview | null = null;
  for (const rawRev of row.reviews) {
    const parsed = parseReview(rawRev);
    if (
      !parsed ||
      parsed.captureId !== expectedId ||
      reviewCounts.get(parsed.id.toLowerCase()) !== 1
    ) {
      return { kind: "invalid", leakedDecisions };
    }
    // Reproduce ORDER BY decided_at DESC, id DESC without reordering history.
    if (
      !latest ||
      parsed.decidedAt > latest.decidedAt ||
      (parsed.decidedAt === latest.decidedAt && parsed.id > latest.id)
    ) {
      latest = parsed;
    }
    reviews.push(parsed);
  }

  const headReview = parseReview(row.head_review);
  if (
    latest
      ? !headReview || !sameReview(headReview, latest)
      : row.head_review !== null
  ) {
    return { kind: "invalid", leakedDecisions };
  }

  const captures: ExactCapture[] = [];
  for (const rawExt of row.extractions) {
    if (!rawExt || typeof rawExt !== "object") {
      return { kind: "invalid", leakedDecisions };
    }
    const extractedAt = parseExactMicros(rawExt.extracted_at_us);
    if (
      typeof rawExt.extraction_id !== "string" ||
      rawExt.extraction_id.trim().length === 0 ||
      rawExt.capture_id !== expectedId ||
      extractedAt === null ||
      typeof rawExt.private_course_catalogue !== "boolean" ||
      !Array.isArray(rawExt.fragments)
    ) {
      return { kind: "invalid", leakedDecisions };
    }
    const fragments: { id: string; field: string; text: string }[] = [];
    for (const rawFrag of rawExt.fragments) {
      if (
        !rawFrag ||
        typeof rawFrag !== "object" ||
        typeof rawFrag.id !== "string" ||
        rawFrag.extraction_id !== rawExt.extraction_id ||
        rawFrag.capture_id !== expectedId ||
        typeof rawFrag.field !== "string" ||
        typeof rawFrag.text !== "string"
      ) {
        return { kind: "invalid", leakedDecisions };
      }
      fragments.push({
        id: rawFrag.id,
        field: rawFrag.field,
        text: rawFrag.text,
      });
    }
    captures.push({
      sourceId: row.source_id,
      institutionId: row.institution_id,
      sourceUrl: row.capture_source_url,
      sourceStatus: row.source_status as SourceStatus,
      robotsStatus: row.robots_status as RobotsStatus,
      tdmReservation: row.tdm_reservation as TdmReservation,
      captureId: expectedId,
      captureStatus: row.capture_status as CaptureStatus,
      fileKey: row.file_key,
      normalizedTextSha256: row.normalized_text_sha256,
      capturedAt,
      extractionId: rawExt.extraction_id,
      extractedAt,
      privateCourseCatalogue: rawExt.private_course_catalogue,
      reviewId: headReview?.id ?? null,
      reviewDecision: headReview?.decision ?? null,
      reviewDecidedAt: headReview?.decidedAt ?? null,
      fragments,
    });
  }

  return {
    kind: "present",
    state:
      reviews.length === 0
        ? "present_without_decisions"
        : "present_with_decisions",
    purged: purgedAt !== null,
    captures,
    headReview,
    reviews,
  };
}

/**
 * Adapts exact-microsecond SQL rows from `@ea/sources` and caller-supplied
 * non-sources parts into an `EditorialEvidenceSnapshot` ready for
 * `inspectEditorialEvidenceAtMicros`, without `Date` or `Number` intermediates.
 */
export function adaptOfferCaptureHistorySqlToEditorialSnapshot(
  input: OfferEditorialSqlAdapterInput,
): AdaptedEditorialSnapshotResult {
  const callerCheck = checkCallerParts(input.caller);
  if (!callerCheck.ok) return callerCheck.failure;

  const { requestedCaptureIds, sqlRows, caller } = input;
  if (requestedCaptureIds.length === 0) {
    return { status: "invalid_inventory", reason: "empty_inventory" };
  }
  const seenLower = new Set<string>();
  const canonicalRequestedIds: string[] = [];
  for (const id of requestedCaptureIds) {
    if (typeof id !== "string" || id.trim().length === 0 || id !== id.trim()) {
      return { status: "invalid_inventory", reason: "invalid_capture_id" };
    }
    const lower = id.toLowerCase();
    if (seenLower.has(lower)) {
      return { status: "invalid_inventory", reason: "duplicate_capture_id" };
    }
    seenLower.add(lower);
    canonicalRequestedIds.push(canonicalizeCaptureId(id));
  }

  if (sqlRows.length === 0) {
    return {
      status: "empty_read",
      requestedCaptureIds: [...canonicalRequestedIds],
    };
  }

  const observedSet = new Set<string>();
  let observedAt: bigint | null = null;
  for (const row of sqlRows) {
    const parsed = parseExactMicros(row.observed_at_us);
    if (parsed === null) {
      return {
        status: "mixed_observations",
        observedAtMicros: [String(row.observed_at_us)],
      };
    }
    observedSet.add(parsed.toString());
    if (observedAt === null) observedAt = parsed;
  }
  if (observedAt === null || observedSet.size !== 1) {
    return {
      status: "mixed_observations",
      observedAtMicros: [...observedSet],
    };
  }

  const requestedSet = new Set<string>(canonicalRequestedIds);
  const rowsByRequested = new Map<string, OfferCaptureHistorySqlRow[]>();
  const reviewCounts = new Map<string, number>();
  const unexpectedCaptureIds: string[] = [];
  const foreignDecisions: ExactReview[] = [];

  // A malformed decision still claims its ID. Only requested histories
  // count towards row integrity, but any rival can disqualify a latest review.
  const owners = new Map<string, string>();
  const disputed = new Set<string>();
  function claim(
    review: OfferCaptureReviewSqlRow | null,
    historyOwner?: string,
  ) {
    if (
      typeof review?.id !== "string" ||
      !review.id.trim() ||
      typeof review.capture_id !== "string" ||
      !review.capture_id.trim()
    )
      return;
    const id = review.id.toLowerCase();
    const owner = canonicalizeCaptureId(review.capture_id);
    const first = owners.get(id);
    if (first === undefined) owners.set(id, owner);
    else if (first !== owner) {
      disputed.add(first);
      disputed.add(owner);
    }
    if (owner === historyOwner) {
      reviewCounts.set(id, (reviewCounts.get(id) ?? 0) + 1);
    }
  }

  for (const row of sqlRows) {
    const rawRequestedId =
      typeof row.requested_capture_id === "string"
        ? row.requested_capture_id
        : "";
    const matchKey = canonicalizeCaptureId(rawRequestedId);
    const requested = requestedSet.has(matchKey);
    claim(row.head_review);
    if (Array.isArray(row.reviews)) {
      for (const item of row.reviews)
        claim(item, requested ? matchKey : undefined);
    }
    if (!requested) {
      unexpectedCaptureIds.push(String(row.requested_capture_id));
      foreignDecisions.push(...collectRowDecisions(row));
      continue;
    }
    const bucket = rowsByRequested.get(matchKey);
    if (bucket) bucket.push(row);
    else rowsByRequested.set(matchKey, [row]);
  }

  const completeCaptureIds: string[] = [];
  const presentWithDecisionsCaptureIds: string[] = [];
  const presentWithoutDecisionsCaptureIds: string[] = [];
  const absentCaptureIds: string[] = [];
  const presentWithoutExtractionsCaptureIds: string[] = [];
  const purgedCaptureIds: string[] = [];
  const invalidCaptureIds: string[] = [];
  const presenceByCaptureId = new Map<string, AdaptedCapturePresence>();

  const captures: ExactCapture[] = [];
  const latestReviews: ExactReview[] = [];
  const decisions: ExactReview[] = [...foreignDecisions];

  for (const id of canonicalRequestedIds) {
    const matched = rowsByRequested.get(id);
    // FROM requested ... LEFT JOIN returns a row even for an absent capture.
    if (!matched || matched.length === 0) {
      invalidCaptureIds.push(id);
      presenceByCaptureId.set(id, "invalid");
      continue;
    }
    if (matched.length !== 1 || !matched[0]) {
      invalidCaptureIds.push(id);
      presenceByCaptureId.set(id, "invalid");
      for (const dup of matched) decisions.push(...collectRowDecisions(dup));
      continue;
    }
    const adapted = adaptSingleRow(id, matched[0], reviewCounts);
    if (adapted.kind === "absent") {
      absentCaptureIds.push(id);
      presenceByCaptureId.set(id, "absent");
      continue;
    }
    if (adapted.kind === "invalid") {
      invalidCaptureIds.push(id);
      presenceByCaptureId.set(id, "invalid");
      decisions.push(...adapted.leakedDecisions);
      continue;
    }
    presenceByCaptureId.set(id, adapted.state);
    completeCaptureIds.push(id);
    if (adapted.state === "present_with_decisions") {
      presentWithDecisionsCaptureIds.push(id);
    } else {
      presentWithoutDecisionsCaptureIds.push(id);
    }
    if (adapted.captures.length === 0) {
      presentWithoutExtractionsCaptureIds.push(id);
    }
    if (adapted.purged) {
      purgedCaptureIds.push(id);
    }
    captures.push(...adapted.captures);
    if (adapted.headReview && !disputed.has(id))
      latestReviews.push(adapted.headReview);
    decisions.push(...adapted.reviews);
  }

  const snapshot: EditorialEvidenceSnapshot = {
    context: structuredClone(caller.context),
    offers: structuredClone(caller.offers),
    observedAt,
    data: {
      conditions: structuredClone(caller.conditions),
      captures,
      editions: structuredClone(caller.editions),
      publications: structuredClone(caller.publications),
      links: structuredClone(caller.links),
    },
    latestReviews,
    reviewHistory: {
      observedAt,
      completeCaptureIds,
      decisions,
    },
    catalog: structuredClone(caller.catalog),
    editorial: structuredClone(caller.editorial),
  };

  return {
    status:
      invalidCaptureIds.length || unexpectedCaptureIds.length
        ? "partial"
        : "ready",
    observedAt,
    snapshot,
    inventory: {
      requestedCaptureIds: [...canonicalRequestedIds],
      completeCaptureIds,
      presentWithDecisionsCaptureIds,
      presentWithoutDecisionsCaptureIds,
      absentCaptureIds,
      presentWithoutExtractionsCaptureIds,
      purgedCaptureIds,
      invalidCaptureIds,
      unexpectedCaptureIds,
      presenceByCaptureId,
      coverageProvable: false,
    },
  };
}

/**
 * Direct composition from SQL rows -> typed editorial snapshot -> real
 * `inspectEditorialEvidenceAtMicros` (preserving `offer-editorial-at.ts`).
 */
export function inspectEditorialEvidenceFromSqlRows(
  input: OfferEditorialSqlAdapterInput,
  requests: Parameters<typeof inspectEditorialEvidenceAtMicros>[2],
) {
  const adapted = adaptOfferCaptureHistorySqlToEditorialSnapshot(input);
  // A partial inventory still permits inspection of independent captures.
  if (adapted.status !== "ready" && adapted.status !== "partial") {
    return {
      adapted,
      inspection: { status: "unverified_instant", coverage: null } as const,
    };
  }
  const inspection = inspectEditorialEvidenceAtMicros(
    adapted.observedAt,
    adapted.snapshot,
    requests,
  );
  return { adapted, inspection };
}
