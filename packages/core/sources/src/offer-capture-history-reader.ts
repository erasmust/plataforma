import type { Db, DbTransaction } from "@ea/db";
import { type SQL, sql } from "drizzle-orm";
import type {
  CaptureReviewDecision,
  CaptureStatus,
  RobotsStatus,
  SourceStatus,
  TdmReservation,
} from "./repository.ts";
import {
  capture,
  capturePurge,
  captureReview,
  extraction,
  fragment,
  source,
} from "./schema.ts";

type Executor = Db | DbTransaction;

/**
 * Caller attestation proving central `authorize()` ran before reading
 * `@ea/sources` internals. This reader never invents authority.
 */
export type PreAuthorizedSourcesRead = Readonly<{
  authorizationVerified: true;
  action: string;
}>;

/** Exact wire format emitted by the single read-only SQL query. */
export type OfferCaptureReviewSqlItem = Readonly<{
  id: string;
  capture_id: string;
  decision: string;
  decided_at_us: string;
}>;

export type OfferCaptureFragmentSqlItem = Readonly<{
  id: string;
  extraction_id: string;
  capture_id: string;
  field: string;
  text: string;
  order_index: number;
}>;

export type OfferCaptureExtractionSqlItem = Readonly<{
  extraction_id: string;
  capture_id: string;
  extracted_at_us: string;
  private_course_catalogue: boolean;
  fragments: readonly OfferCaptureFragmentSqlItem[];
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
  head_review: OfferCaptureReviewSqlItem | null;
  reviews: readonly OfferCaptureReviewSqlItem[];
  extractions: readonly OfferCaptureExtractionSqlItem[];
}>;

export type ExactCaptureReview = Readonly<{
  id: string;
  captureId: string;
  decision: CaptureReviewDecision;
  decidedAt: bigint;
}>;

export type ExactSourceFragment = Readonly<{
  id: string;
  field: string;
  text: string;
}>;

export type ExactCaptureExtraction = Readonly<{
  extractionId: string;
  captureId: string;
  extractedAt: bigint;
  privateCourseCatalogue: boolean;
  fragments: readonly ExactSourceFragment[];
}>;

export type ExactCaptureSnapshot = Readonly<{
  sourceId: string;
  institutionId: string;
  sourceUrl: string;
  sourceStatus: SourceStatus;
  robotsStatus: RobotsStatus;
  tdmReservation: TdmReservation;
  captureId: string;
  captureStatus: CaptureStatus;
  fileKey: string | null;
  normalizedTextSha256: string | null;
  capturedAt: bigint;
  purgedAt: bigint | null;
  headReview: ExactCaptureReview | null;
  reviews: readonly ExactCaptureReview[];
  extractions: readonly ExactCaptureExtraction[];
}>;

export type CapturePresenceState =
  "present_with_decisions" | "present_without_decisions" | "absent" | "invalid";

export type OfferCaptureHistoryReadFailure =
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
    }>;

export type OfferCaptureHistoryReadSuccess = Readonly<{
  status: "ready";
  observedAt: bigint;
  requestedCaptureIds: readonly string[];
  completeCaptureIds: readonly string[];
  presentWithDecisionsCaptureIds: readonly string[];
  presentWithoutDecisionsCaptureIds: readonly string[];
  absentCaptureIds: readonly string[];
  presentWithoutExtractionsCaptureIds: readonly string[];
  purgedCaptureIds: readonly string[];
  invalidCaptureIds: readonly string[];
  unexpectedCaptureIds: readonly string[];
  presenceByCaptureId: ReadonlyMap<string, CapturePresenceState>;
  captures: readonly ExactCaptureSnapshot[];
  latestReviews: readonly ExactCaptureReview[];
  allDecisions: readonly ExactCaptureReview[];
  /** A capture-scoped read never proves destination or batch coverage. */
  coverageProvable: false;
}>;

export type OfferCaptureHistoryReadResult =
  | OfferCaptureHistoryReadFailure
  | OfferCaptureHistoryReadSuccess
  | (Omit<OfferCaptureHistoryReadSuccess, "status"> & {
      readonly status: "partial";
    });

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

/**
 * Standalone parameterized PostgreSQL 17 read-only query matching the Drizzle
 * builder below. Parameters:
 *   $1 :: uuid[]      -- explicit capture inventory (non-empty, deduplicated)
 *   $2 :: timestamptz -- optional fixed cut instant, or NULL for transaction_timestamp()
 *
 * Compatible with `ea_app`, `default_transaction_read_only=on`, and
 * `REPEATABLE READ`. Never filters `capture_review` by the cut instant.
 */
export const OFFER_CAPTURE_HISTORY_PG17_SQL = `-- Single read-only capture and full review-history read for M7-01 (#415).
-- Parameters: $1::uuid[] (explicit capture inventory), $2::timestamptz (optional cut or NULL).
-- The cut limits admissibility downstream; SQL never hides visible or rival decisions.
WITH
clock AS (
  SELECT COALESCE($2::timestamptz, transaction_timestamp()) AS observed_at
),
requested(capture_id, ord) AS (
  SELECT id, ord
  FROM unnest($1::uuid[]) WITH ORDINALITY AS u(id, ord)
),
cap AS (
  SELECT
    c.id,
    c.source_id,
    c.source_url,
    c.status::text AS status,
    c.captured_at,
    c.file_key,
    c.normalized_text_sha256
  FROM sources.capture c
  WHERE c.id IN (SELECT capture_id FROM requested)
),
src AS (
  SELECT
    s.id,
    s.institution_id,
    s.status::text AS status,
    s.robots_status::text AS robots_status,
    s.tdm_reservation::text AS tdm_reservation
  FROM sources.source s
  WHERE s.id IN (SELECT source_id FROM cap)
),
purge AS (
  SELECT p.capture_id, p.purged_at
  FROM sources.capture_purge p
  WHERE p.capture_id IN (SELECT id FROM cap)
),
origin AS MATERIALIZED (
  SELECT
    r.id,
    r.capture_id,
    r.decision::text AS decision,
    r.decided_at
  FROM sources.capture_review r
  WHERE r.capture_id IN (SELECT capture_id FROM requested)
),
ext_frags AS (
  SELECT
    e.id AS extraction_id,
    e.capture_id,
    e.extracted_at,
    NOT (coalesce(e.quality_report->>'privateCourseCatalogue', 'false') = 'false')
      AS private_course_catalogue,
    coalesce(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', f.id,
            'extraction_id', f.extraction_id,
            'capture_id', f.capture_id,
            'field', f.field,
            'text', f.text,
            'order_index', f.order_index
          )
          ORDER BY f.order_index ASC, f.id ASC
        )
        FROM sources.fragment f
        WHERE f.extraction_id = e.id AND f.capture_id = e.capture_id
      ),
      '[]'::jsonb
    ) AS fragments
  FROM sources.extraction e
  WHERE e.capture_id IN (SELECT id FROM cap)
)
SELECT
  req.capture_id::text AS requested_capture_id,
  (EXTRACT(EPOCH FROM clock.observed_at) * 1000000)::bigint::text AS observed_at_us,
  (c.id IS NOT NULL) AS capture_present,
  s.id::text AS source_id,
  s.institution_id::text AS institution_id,
  s.status AS source_status,
  s.robots_status AS robots_status,
  s.tdm_reservation AS tdm_reservation,
  c.id::text AS capture_id,
  c.source_id::text AS capture_source_id,
  c.source_url AS capture_source_url,
  c.status AS capture_status,
  c.file_key AS file_key,
  c.normalized_text_sha256 AS normalized_text_sha256,
  (EXTRACT(EPOCH FROM c.captured_at) * 1000000)::bigint::text AS captured_at_us,
  (EXTRACT(EPOCH FROM p.purged_at) * 1000000)::bigint::text AS purged_at_us,
  rev.review_count AS review_count,
  CASE
    WHEN h.id IS NULL THEN NULL
    ELSE jsonb_build_object(
      'id', h.id,
      'capture_id', h.capture_id,
      'decision', h.decision,
      'decided_at_us', (EXTRACT(EPOCH FROM h.decided_at) * 1000000)::bigint::text
    )
  END AS head_review,
  rev.reviews AS reviews,
  ext.extractions AS extractions
FROM requested req
CROSS JOIN clock
LEFT JOIN cap c ON c.id = req.capture_id
LEFT JOIN src s ON s.id = c.source_id
LEFT JOIN purge p ON p.capture_id = c.id
LEFT JOIN LATERAL (
  SELECT o.id, o.capture_id, o.decision, o.decided_at
  FROM origin o
  WHERE o.capture_id = c.id
  ORDER BY o.decided_at DESC, o.id DESC
  LIMIT 1
) h ON true
CROSS JOIN LATERAL (
  SELECT
    count(*) AS review_count,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id,
          'capture_id', o.capture_id,
          'decision', o.decision,
          'decided_at_us', (EXTRACT(EPOCH FROM o.decided_at) * 1000000)::bigint::text
        )
        ORDER BY o.decided_at DESC, o.id DESC
      ),
      '[]'::jsonb
    ) AS reviews
  FROM origin o
  WHERE o.capture_id = c.id
) rev
CROSS JOIN LATERAL (
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'extraction_id', ef.extraction_id,
        'capture_id', ef.capture_id,
        'extracted_at_us', (EXTRACT(EPOCH FROM ef.extracted_at) * 1000000)::bigint::text,
        'private_course_catalogue', ef.private_course_catalogue,
        'fragments', ef.fragments
      )
      ORDER BY ef.extracted_at ASC, ef.extraction_id ASC
    ),
    '[]'::jsonb
  ) AS extractions
  FROM ext_frags ef
  WHERE ef.capture_id = c.id
) ext
ORDER BY req.ord ASC`;

export function assertPreAuthorizedSourcesRead(
  auth: PreAuthorizedSourcesRead,
): void {
  if (
    auth?.authorizationVerified !== true ||
    typeof auth.action !== "string" ||
    auth.action.trim().length === 0
  ) {
    throw new Error("pre_authorization_required");
  }
}

function floorDivMod(
  dividend: bigint,
  divisor: bigint,
): readonly [bigint, bigint] {
  let quotient = dividend / divisor;
  let remainder = dividend % divisor;
  if (remainder < 0n) {
    quotient -= 1n;
    remainder += divisor;
  }
  return [quotient, remainder] as const;
}

/**
 * Formats exact Unix epoch microseconds to a PostgreSQL UTC `timestamptz`
 * literal (`YYYY-MM-DD HH:MM:SS.ffffff+00`) using pure BigInt arithmetic.
 * Never routes through `Date` or `Number`.
 */
export function formatMicrosAsPgTimestamptz(us: bigint): string {
  const [totalSeconds, micros] = floorDivMod(us, 1_000_000n);
  const [days, secondsOfDay] = floorDivMod(totalSeconds, 86_400n);
  // Howard Hinnant's exact civil-from-days algorithm in pure BigInt.
  const z = days + 719_468n;
  const era = (z >= 0n ? z : z - 146_096n) / 146_097n;
  const doe = z - era * 146_097n;
  const yoe = (doe - doe / 1_460n + doe / 36_524n - doe / 146_096n) / 365n;
  const y = yoe + era * 400n;
  const doy = doe - (365n * yoe + yoe / 4n - yoe / 100n);
  const mp = (5n * doy + 2n) / 153n;
  const day = doy - (153n * mp + 2n) / 5n + 1n;
  const month = mp + (mp < 10n ? 3n : -9n);
  const year = y + (month <= 2n ? 1n : 0n);

  const hour = secondsOfDay / 3_600n;
  const minute = (secondsOfDay % 3_600n) / 60n;
  const second = secondsOfDay % 60n;

  const pad = (value: bigint, width: number) =>
    value.toString().padStart(width, "0");
  const yearStr =
    year < 0n
      ? `-${(-year).toString().padStart(4, "0")}`
      : year.toString().padStart(4, "0");
  return `${yearStr}-${pad(month, 2)}-${pad(day, 2)} ${pad(hour, 2)}:${pad(minute, 2)}:${pad(second, 2)}.${pad(micros, 6)}+00`;
}

/** Parses an exact decimal microsecond string from SQL without Date or Number. */
export function parseExactMicros(raw: unknown): bigint | null {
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

function validateRequestedInventory(
  captureIds: readonly string[],
  requireUuid: boolean,
): Extract<
  OfferCaptureHistoryReadFailure,
  { status: "invalid_inventory" }
> | null {
  if (captureIds.length === 0) {
    return { status: "invalid_inventory", reason: "empty_inventory" };
  }
  const seen = new Set<string>();
  for (const id of captureIds) {
    if (
      typeof id !== "string" ||
      id.trim().length === 0 ||
      id !== id.trim() ||
      (requireUuid && !UUID_RE.test(id))
    ) {
      return { status: "invalid_inventory", reason: "invalid_capture_id" };
    }
    const lower = id.toLowerCase();
    if (seen.has(lower)) {
      return { status: "invalid_inventory", reason: "duplicate_capture_id" };
    }
    seen.add(lower);
  }
  return null;
}

/**
 * Builds the single read-only Drizzle SQL query directly against the real
 * `@ea/sources` schema tables. Never filters `sources.capture_review` by cut.
 */
export function buildOfferCaptureHistorySqlQuery(
  captureIds: readonly string[],
  cutoffMicros: bigint | null = null,
): SQL {
  const error = validateRequestedInventory(captureIds, true);
  if (error) throw new Error(`invalid_capture_inventory:${error.reason}`);
  const canonicalIds = captureIds.map(canonicalizeCaptureId);
  const idParams = sql.join(
    canonicalIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const cutoffExpr =
    cutoffMicros === null
      ? sql`transaction_timestamp()`
      : sql`${formatMicrosAsPgTimestamptz(cutoffMicros)}::timestamptz`;

  return sql`WITH
clock AS (
  SELECT ${cutoffExpr} AS observed_at
),
requested(capture_id, ord) AS (
  SELECT id, ord
  FROM unnest(ARRAY[${idParams}]::uuid[]) WITH ORDINALITY AS u(id, ord)
),
cap AS (
  SELECT
    ${capture.id} AS id,
    ${capture.sourceId} AS source_id,
    ${capture.sourceUrl} AS source_url,
    ${capture.status}::text AS status,
    ${capture.capturedAt} AS captured_at,
    ${capture.fileKey} AS file_key,
    ${capture.normalizedTextSha256} AS normalized_text_sha256
  FROM ${capture}
  WHERE ${capture.id} IN (SELECT capture_id FROM requested)
),
src AS (
  SELECT
    ${source.id} AS id,
    ${source.institutionId} AS institution_id,
    ${source.status}::text AS status,
    ${source.robotsStatus}::text AS robots_status,
    ${source.tdmReservation}::text AS tdm_reservation
  FROM ${source}
  WHERE ${source.id} IN (SELECT source_id FROM cap)
),
purge AS (
  SELECT ${capturePurge.captureId} AS capture_id, ${capturePurge.purgedAt} AS purged_at
  FROM ${capturePurge}
  WHERE ${capturePurge.captureId} IN (SELECT id FROM cap)
),
origin AS MATERIALIZED (
  SELECT
    ${captureReview.id} AS id,
    ${captureReview.captureId} AS capture_id,
    ${captureReview.decision}::text AS decision,
    ${captureReview.decidedAt} AS decided_at
  FROM ${captureReview}
  WHERE ${captureReview.captureId} IN (SELECT capture_id FROM requested)
),
ext_frags AS (
  SELECT
    ${extraction.id} AS extraction_id,
    ${extraction.captureId} AS capture_id,
    ${extraction.extractedAt} AS extracted_at,
    NOT (coalesce(${extraction.qualityReport}->>'privateCourseCatalogue', 'false') = 'false')
      AS private_course_catalogue,
    coalesce(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', ${fragment.id},
            'extraction_id', ${fragment.extractionId},
            'capture_id', ${fragment.captureId},
            'field', ${fragment.field},
            'text', ${fragment.text},
            'order_index', ${fragment.orderIndex}
          )
          ORDER BY ${fragment.orderIndex} ASC, ${fragment.id} ASC
        )
        FROM ${fragment}
        WHERE ${fragment.extractionId} = ${extraction.id}
          AND ${fragment.captureId} = ${extraction.captureId}
      ),
      '[]'::jsonb
    ) AS fragments
  FROM ${extraction}
  WHERE ${extraction.captureId} IN (SELECT id FROM cap)
)
SELECT
  req.capture_id::text AS requested_capture_id,
  (EXTRACT(EPOCH FROM clock.observed_at) * 1000000)::bigint::text AS observed_at_us,
  (c.id IS NOT NULL) AS capture_present,
  s.id::text AS source_id,
  s.institution_id::text AS institution_id,
  s.status AS source_status,
  s.robots_status AS robots_status,
  s.tdm_reservation AS tdm_reservation,
  c.id::text AS capture_id,
  c.source_id::text AS capture_source_id,
  c.source_url AS capture_source_url,
  c.status AS capture_status,
  c.file_key AS file_key,
  c.normalized_text_sha256 AS normalized_text_sha256,
  (EXTRACT(EPOCH FROM c.captured_at) * 1000000)::bigint::text AS captured_at_us,
  (EXTRACT(EPOCH FROM p.purged_at) * 1000000)::bigint::text AS purged_at_us,
  rev.review_count AS review_count,
  CASE
    WHEN h.id IS NULL THEN NULL
    ELSE jsonb_build_object(
      'id', h.id,
      'capture_id', h.capture_id,
      'decision', h.decision,
      'decided_at_us', (EXTRACT(EPOCH FROM h.decided_at) * 1000000)::bigint::text
    )
  END AS head_review,
  rev.reviews AS reviews,
  ext.extractions AS extractions
FROM requested req
CROSS JOIN clock
LEFT JOIN cap c ON c.id = req.capture_id
LEFT JOIN src s ON s.id = c.source_id
LEFT JOIN purge p ON p.capture_id = c.id
LEFT JOIN LATERAL (
  SELECT o.id, o.capture_id, o.decision, o.decided_at
  FROM origin o
  WHERE o.capture_id = c.id
  ORDER BY o.decided_at DESC, o.id DESC
  LIMIT 1
) h ON true
CROSS JOIN LATERAL (
  SELECT
    count(*) AS review_count,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id,
          'capture_id', o.capture_id,
          'decision', o.decision,
          'decided_at_us', (EXTRACT(EPOCH FROM o.decided_at) * 1000000)::bigint::text
        )
        ORDER BY o.decided_at DESC, o.id DESC
      ),
      '[]'::jsonb
    ) AS reviews
  FROM origin o
  WHERE o.capture_id = c.id
) rev
CROSS JOIN LATERAL (
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'extraction_id', ef.extraction_id,
        'capture_id', ef.capture_id,
        'extracted_at_us', (EXTRACT(EPOCH FROM ef.extracted_at) * 1000000)::bigint::text,
        'private_course_catalogue', ef.private_course_catalogue,
        'fragments', ef.fragments
      )
      ORDER BY ef.extracted_at ASC, ef.extraction_id ASC
    ),
    '[]'::jsonb
  ) AS extractions
  FROM ext_frags ef
  WHERE ef.capture_id = c.id
) ext
ORDER BY req.ord ASC`;
}

function sameReview(
  left: ExactCaptureReview,
  right: ExactCaptureReview,
): boolean {
  return (
    left.id === right.id &&
    left.captureId === right.captureId &&
    left.decidedAt === right.decidedAt &&
    left.decision === right.decision
  );
}

function parseReviewItem(raw: unknown): ExactCaptureReview | null {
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

function parseExtractions(
  captureId: string,
  rawExtractions: unknown,
): { ok: true; extractions: ExactCaptureExtraction[] } | { ok: false } {
  if (!Array.isArray(rawExtractions)) return { ok: false };
  const extractions: ExactCaptureExtraction[] = [];
  for (const rawExt of rawExtractions) {
    if (!rawExt || typeof rawExt !== "object") return { ok: false };
    const ext = rawExt as Record<string, unknown>;
    const extractedAt = parseExactMicros(ext.extracted_at_us);
    if (
      typeof ext.extraction_id !== "string" ||
      ext.extraction_id.trim().length === 0 ||
      ext.capture_id !== captureId ||
      extractedAt === null ||
      typeof ext.private_course_catalogue !== "boolean" ||
      !Array.isArray(ext.fragments)
    ) {
      return { ok: false };
    }
    const fragments: ExactSourceFragment[] = [];
    for (const rawFrag of ext.fragments) {
      if (!rawFrag || typeof rawFrag !== "object") return { ok: false };
      const frag = rawFrag as Record<string, unknown>;
      if (
        typeof frag.id !== "string" ||
        frag.extraction_id !== ext.extraction_id ||
        frag.capture_id !== captureId ||
        typeof frag.field !== "string" ||
        typeof frag.text !== "string"
      ) {
        return { ok: false };
      }
      fragments.push({ id: frag.id, field: frag.field, text: frag.text });
    }
    extractions.push({
      extractionId: ext.extraction_id,
      captureId,
      extractedAt,
      privateCourseCatalogue: ext.private_course_catalogue,
      fragments,
    });
  }
  return { ok: true, extractions };
}

type ParsedRowOutcome =
  | { kind: "absent" }
  | { kind: "invalid"; leakedDecisions: ExactCaptureReview[] }
  | {
      kind: "present";
      snapshot: ExactCaptureSnapshot;
      state: "present_with_decisions" | "present_without_decisions";
    };

function parseSingleRequestedRow(
  expectedId: string,
  row: OfferCaptureHistorySqlRow,
  reviewCounts: ReadonlyMap<string, number>,
): ParsedRowOutcome {
  if (row.requested_capture_id !== expectedId) {
    return { kind: "invalid", leakedDecisions: collectValidDecisions(row) };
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
      return { kind: "invalid", leakedDecisions: collectValidDecisions(row) };
    }
    return { kind: "absent" };
  }

  const leakedDecisions = collectValidDecisions(row);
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
    reviewCount !== BigInt(row.reviews.length)
  ) {
    return { kind: "invalid", leakedDecisions };
  }

  const reviews: ExactCaptureReview[] = [];
  let latest: ExactCaptureReview | null = null;
  for (const item of row.reviews) {
    const parsed = parseReviewItem(item);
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

  const headReview = parseReviewItem(row.head_review);
  if (
    latest
      ? !headReview || !sameReview(headReview, latest)
      : row.head_review !== null
  ) {
    return { kind: "invalid", leakedDecisions };
  }

  const parsedExts = parseExtractions(expectedId, row.extractions);
  if (!parsedExts.ok) {
    return { kind: "invalid", leakedDecisions };
  }

  return {
    kind: "present",
    state:
      reviews.length === 0
        ? "present_without_decisions"
        : "present_with_decisions",
    snapshot: {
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
      purgedAt,
      headReview,
      reviews,
      extractions: parsedExts.extractions,
    },
  };
}

function collectValidDecisions(
  row: OfferCaptureHistorySqlRow,
): ExactCaptureReview[] {
  const out: ExactCaptureReview[] = [];
  if (Array.isArray(row.reviews)) {
    for (const item of row.reviews) {
      const parsed = parseReviewItem(item);
      if (parsed) out.push(parsed);
    }
  }
  if (row.head_review) {
    const head = parseReviewItem(row.head_review);
    if (head && !out.some((decision) => sameReview(decision, head))) {
      out.push(head);
    }
  }
  return out;
}

/**
 * Parses raw SQL rows emitted by the single read-only query in exact
 * microseconds without `Date` or `Number` intermediates.
 *
 * - Rejects mixed `observed_at_us` across rows (never mixes observations).
 * - Distinguishes `present_without_decisions` from `absent` captures.
 * - Never infers coverage from `latestReviews` or drops rival decisions.
 * - Preserves foreign/cross-capture review claims so disputes are detected.
 */
export function parseOfferCaptureHistorySqlRows(
  requestedCaptureIds: readonly string[],
  rows: readonly OfferCaptureHistorySqlRow[],
): OfferCaptureHistoryReadResult {
  const inventoryError = validateRequestedInventory(requestedCaptureIds, false);
  if (inventoryError) return inventoryError;

  const canonicalRequestedIds = requestedCaptureIds.map(canonicalizeCaptureId);

  if (rows.length === 0) {
    return {
      status: "empty_read",
      requestedCaptureIds: [...canonicalRequestedIds],
    };
  }

  const observedSet = new Set<string>();
  let observedAt: bigint | null = null;
  for (const row of rows) {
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
  const foreignDecisions: ExactCaptureReview[] = [];

  // A malformed decision still claims its ID. Only requested histories
  // count towards row integrity, but any rival can disqualify a latest review.
  const owners = new Map<string, string>();
  const disputed = new Set<string>();
  function claim(
    review: OfferCaptureReviewSqlItem | null,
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

  for (const row of rows) {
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
      foreignDecisions.push(...collectValidDecisions(row));
      continue;
    }
    const list = rowsByRequested.get(matchKey);
    if (list) list.push(row);
    else rowsByRequested.set(matchKey, [row]);
  }

  const completeCaptureIds: string[] = [];
  const presentWithDecisionsCaptureIds: string[] = [];
  const presentWithoutDecisionsCaptureIds: string[] = [];
  const absentCaptureIds: string[] = [];
  const presentWithoutExtractionsCaptureIds: string[] = [];
  const purgedCaptureIds: string[] = [];
  const invalidCaptureIds: string[] = [];
  const presenceByCaptureId = new Map<string, CapturePresenceState>();
  const captures: ExactCaptureSnapshot[] = [];
  const latestReviews: ExactCaptureReview[] = [];
  const allDecisions: ExactCaptureReview[] = [...foreignDecisions];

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
      for (const dup of matched)
        allDecisions.push(...collectValidDecisions(dup));
      continue;
    }
    const parsed = parseSingleRequestedRow(id, matched[0], reviewCounts);
    if (parsed.kind === "absent") {
      absentCaptureIds.push(id);
      presenceByCaptureId.set(id, "absent");
      continue;
    }
    if (parsed.kind === "invalid") {
      invalidCaptureIds.push(id);
      presenceByCaptureId.set(id, "invalid");
      allDecisions.push(...parsed.leakedDecisions);
      continue;
    }
    presenceByCaptureId.set(id, parsed.state);
    completeCaptureIds.push(id);
    if (parsed.state === "present_with_decisions") {
      presentWithDecisionsCaptureIds.push(id);
    } else {
      presentWithoutDecisionsCaptureIds.push(id);
    }
    if (parsed.snapshot.extractions.length === 0) {
      presentWithoutExtractionsCaptureIds.push(id);
    }
    if (parsed.snapshot.purgedAt !== null) {
      purgedCaptureIds.push(id);
    }
    captures.push(parsed.snapshot);
    if (parsed.snapshot.headReview && !disputed.has(id)) {
      latestReviews.push(parsed.snapshot.headReview);
    }
    allDecisions.push(...parsed.snapshot.reviews);
  }

  return {
    status:
      invalidCaptureIds.length || unexpectedCaptureIds.length
        ? "partial"
        : "ready",
    observedAt,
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
    captures,
    latestReviews,
    allDecisions,
    coverageProvable: false,
  };
}

/**
 * Executes the single read-only SQL query against PostgreSQL (requires prior
 * authorization via central `authorize()`) and returns exact microsecond rows.
 */
export async function readOfferCaptureHistoryFromDb(
  input: Readonly<{
    authorization: PreAuthorizedSourcesRead;
    captureIds: readonly string[];
    cutoffMicros?: bigint | null;
  }>,
  executor: Executor,
): Promise<OfferCaptureHistoryReadResult> {
  assertPreAuthorizedSourcesRead(input.authorization);
  const captureIds = [...input.captureIds];
  const cutoffMicros = input.cutoffMicros ?? null;
  const inventoryError = validateRequestedInventory(captureIds, true);
  if (inventoryError) return inventoryError;
  const query = buildOfferCaptureHistorySqlQuery(captureIds, cutoffMicros);
  const result = await executor.execute(query);
  const rows = result.rows as unknown as readonly OfferCaptureHistorySqlRow[];
  const parsed = parseOfferCaptureHistorySqlRows(captureIds, rows);
  if (
    cutoffMicros !== null &&
    "observedAt" in parsed &&
    parsed.observedAt !== cutoffMicros
  ) {
    return {
      status: "mixed_observations",
      observedAtMicros: [parsed.observedAt.toString()],
    };
  }
  return parsed;
}
