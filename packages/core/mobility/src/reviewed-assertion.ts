import {
  assertHttpUrl,
  type CaptureReviewDecision,
  type CaptureStatus,
  InvalidSourceUrlError,
  type RobotsStatus,
  type SourceStatus,
  scrubPiiText,
  sumPiiBreakdown,
  type TdmReservation,
} from "@ea/sources";
import { z } from "zod";

export type PublicSourceFragment = Readonly<{
  id: string;
  field: string;
  text: string;
}>;

/**
 * Server-owned projection of `sources.source`, `capture`, `extraction`,
 * latest `capture_review` and PII-free `fragment` rows. The reader must join
 * both fragment keys, use the captured URL and check review coverage at DB
 * precision before projecting timestamps to Date. Never built from client input.
 */
export type PublicSourceCaptureRecord = Readonly<{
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
  extractionId: string;
  extractedAt: Date;
  privateCourseCatalogue: boolean;
  reviewDecision: CaptureReviewDecision | null;
  reviewDecidedAt: Date | null;
  fragments: readonly PublicSourceFragment[];
}>;

/** Server-side editorial attestation tying one claim to a reviewed fragment. */
export type AssertionEvidenceRef = Readonly<{
  extractionId: string;
  fragmentId: string;
  sourceUrl: string;
  sourceQuote: string;
  reviewed: boolean;
}>;

export type AccreditedAssertionCitation = Readonly<{
  sourceUrl: string;
  sourceQuote: string;
  sourceId: string;
  captureId: string;
  extractionId: string;
  fragmentId: string;
  fragmentField: string;
  textFingerprint: string | null;
  reviewDecidedAt: Date;
}>;

export type AssertionFailureReason =
  | "invalid_citation"
  | "missing_source"
  | "ambiguous_source"
  | "source_url_mismatch"
  | "source_institution_mismatch"
  | "non_public_source"
  | "unverified_public_access"
  | "unverified_capture"
  | "unreviewed_source"
  | "unreviewed_assertion"
  | "missing_fragment"
  | "ambiguous_fragment"
  | "incomplete_assertion"
  | "quote_not_in_fragment";

export type VerifiedAssertionResult =
  | Readonly<{
      status: "accredited";
      citation: AccreditedAssertionCitation;
      excerpt: string;
    }>
  | Readonly<{
      status: "unaccredited";
      reason: AssertionFailureReason;
    }>;

type FragmentMatch = Readonly<{
  record: PublicSourceCaptureRecord;
  fragment: PublicSourceFragment;
}>;

export type CaptureIndex = Readonly<{
  byExtraction: ReadonlyMap<string, readonly PublicSourceCaptureRecord[]>;
  byFragment: ReadonlyMap<string, FragmentMatch | null>;
}>;

const captureFileKeyPattern = /^captures\/[0-9a-f]{64}$/;
const uuid = z.uuid();

const visibleIdentifier = z
  .string()
  .regex(/[\p{L}\p{N}]/u)
  .refine(
    (value) =>
      value === value.trim() &&
      !/[@\p{Default_Ignorable_Code_Point}\p{C}\p{Zl}\p{Zp}\u2800]/u.test(
        value,
      ),
  );

const LABELED_CONTACT_PHONE_PATTERN =
  /(?:^|[^a-z0-9])(?:tel(?:efono)?|tfno|tlf|phone|mobile|movil|fax|whatsapp|contact(?:o)?)\.?[\s:=#/-]{0,4}(?:\(\+?\d{1,3}\)|\+?\d)[\d\s().-]{5,23}\d(?!\d)/i;

const CONTACT_URI_SCHEME_PATTERN = /(?:mailto:|tel:\s*\+?\d)/i;

const CONTACT_QUERY_KEY_PATTERN =
  /^(?:e-?mail|mail|correo|tel(?:efono)?|tfno|tlf|phone|mobile|movil|fax|whatsapp|contact(?:o)?|dni|nie|nif|pasaporte|passport)$/i;

export function foldDiacriticsLower(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

export function containsContactPii(value: string): boolean {
  if (typeof value !== "string" || value.length === 0) return false;
  const nfc = value.normalize("NFC");
  if (
    nfc.includes("@") ||
    /^\s*\+?\d{9,15}\s*$/.test(nfc) ||
    CONTACT_URI_SCHEME_PATTERN.test(nfc) ||
    LABELED_CONTACT_PHONE_PATTERN.test(foldDiacriticsLower(nfc))
  ) {
    return true;
  }
  return sumPiiBreakdown(scrubPiiText(nfc).breakdown) > 0;
}

export function safeIdentifier(value: string): string {
  // A UUID can start with a digit sequence resembling an international phone.
  if (uuid.safeParse(value).success) return value;
  return visibleIdentifier.safeParse(value).success &&
    !containsContactPii(value)
    ? value
    : "";
}

export function isSafeCitationText(value: string): boolean {
  return (
    typeof value === "string" &&
    !containsContactPii(value) &&
    !/(?!\r|\n|\t)\p{Cc}|\u2800/u.test(value) &&
    /(?!\p{Default_Ignorable_Code_Point})[\p{L}\p{N}]/u.test(value)
  );
}

function hasUnsafeQueryContact(parsed: URL): boolean {
  for (const [key, val] of parsed.searchParams.entries()) {
    if (
      CONTACT_QUERY_KEY_PATTERN.test(foldDiacriticsLower(key)) &&
      val.trim()
    ) {
      return true;
    }
    if (containsContactPii(`${key}=${val}`) || containsContactPii(val)) {
      return true;
    }
  }
  return false;
}

export function isSafePublicUrl(sourceUrl: string): boolean {
  if (
    typeof sourceUrl !== "string" ||
    !/^https?:\/\//i.test(sourceUrl) ||
    /[\s\\\p{C}]/u.test(sourceUrl)
  ) {
    return false;
  }
  try {
    const parsed = assertHttpUrl(sourceUrl);
    const decoded = decodeURIComponent(sourceUrl);
    if (
      /[@\\\p{Default_Ignorable_Code_Point}\p{C}\u2800]|%40/iu.test(decoded) ||
      containsContactPii(decoded)
    ) {
      return false;
    }
    return (
      !hasUnsafeQueryContact(parsed) &&
      !containsContactPii(decodeURIComponent(parsed.pathname)) &&
      !containsContactPii(decodeURIComponent(parsed.hash))
    );
  } catch (error) {
    if (error instanceof InvalidSourceUrlError || error instanceof URIError) {
      return false;
    }
    throw error;
  }
}

export function indexCaptures(
  captures: readonly PublicSourceCaptureRecord[],
): CaptureIndex {
  const byExtraction = new Map<string, PublicSourceCaptureRecord[]>();
  const byFragment = new Map<string, FragmentMatch | null>();
  for (const record of structuredClone(captures)) {
    const key = record.extractionId.toLowerCase();
    const existing = byExtraction.get(key);
    if (existing) existing.push(record);
    else byExtraction.set(key, [record]);
    // Fragment IDs are global. A collision, even across extractions, is
    // ambiguous regardless of the order or spelling of the UUIDs.
    for (const fragment of record.fragments) {
      const id = fragment.id.toLowerCase();
      byFragment.set(id, byFragment.has(id) ? null : { record, fragment });
    }
  }
  return { byExtraction, byFragment };
}

export function checkCapturePublicAndReviewed(
  record: PublicSourceCaptureRecord,
): AssertionFailureReason | null {
  if (
    !isSafePublicUrl(record.sourceUrl) ||
    !safeIdentifier(record.institutionId) ||
    !safeIdentifier(record.sourceId) ||
    !safeIdentifier(record.captureId) ||
    !safeIdentifier(record.extractionId) ||
    !/^[a-f0-9]{64}$/i.test(record.normalizedTextSha256 ?? "")
  ) {
    return "invalid_citation";
  }
  if (
    record.sourceStatus !== "active" ||
    record.robotsStatus === "disallowed" ||
    record.tdmReservation === "reserved" ||
    record.privateCourseCatalogue !== false
  ) {
    return "non_public_source";
  }
  if (
    (record.robotsStatus !== "allowed" && record.robotsStatus !== "missing") ||
    record.tdmReservation !== "none"
  ) {
    return "unverified_public_access";
  }
  if (
    record.captureStatus !== "downloaded" ||
    !record.fileKey ||
    !captureFileKeyPattern.test(record.fileKey)
  ) {
    return "unverified_capture";
  }
  if (
    record.reviewDecision !== "published" ||
    !(record.reviewDecidedAt instanceof Date) ||
    Number.isNaN(record.reviewDecidedAt.getTime()) ||
    !(record.extractedAt instanceof Date) ||
    Number.isNaN(record.extractedAt.getTime()) ||
    record.reviewDecidedAt.getTime() < record.extractedAt.getTime()
  ) {
    return "unreviewed_source";
  }
  return null;
}

export function lookupUniqueCapture(
  extractionId: string,
  captures: CaptureIndex,
):
  | Readonly<{ ok: true; record: PublicSourceCaptureRecord }>
  | Readonly<{ ok: false; reason: "missing_source" | "ambiguous_source" }> {
  const matches = captures.byExtraction.get(extractionId.toLowerCase());
  if (!matches || matches.length === 0) {
    return { ok: false, reason: "missing_source" };
  }
  if (matches.length !== 1 || !matches[0]) {
    return { ok: false, reason: "ambiguous_source" };
  }
  if (matches[0].extractionId !== extractionId) {
    return { ok: false, reason: "missing_source" };
  }
  return { ok: true, record: matches[0] };
}

/** Locates a literal excerpt. Only the caller can check its full context. */
export function locateReviewedQuote(
  ref: AssertionEvidenceRef,
  captures: CaptureIndex,
  allowedInstitutionIds: readonly string[],
):
  | Extract<VerifiedAssertionResult, { status: "unaccredited" }>
  | {
      status: "located";
      citation: AccreditedAssertionCitation;
      excerpt: string;
    } {
  if (
    !safeIdentifier(ref.extractionId) ||
    !safeIdentifier(ref.fragmentId) ||
    !isSafePublicUrl(ref.sourceUrl) ||
    !isSafeCitationText(ref.sourceQuote)
  ) {
    return { status: "unaccredited", reason: "invalid_citation" };
  }
  const found = lookupUniqueCapture(ref.extractionId, captures);
  if (!found.ok) return { status: "unaccredited", reason: found.reason };

  const { record } = found;
  if (record.sourceUrl !== ref.sourceUrl) {
    return { status: "unaccredited", reason: "source_url_mismatch" };
  }
  if (!allowedInstitutionIds?.includes(record.institutionId)) {
    return { status: "unaccredited", reason: "source_institution_mismatch" };
  }
  const captureFailure = checkCapturePublicAndReviewed(record);
  if (captureFailure) {
    return { status: "unaccredited", reason: captureFailure };
  }
  if (ref.reviewed !== true) {
    return { status: "unaccredited", reason: "unreviewed_assertion" };
  }

  const match = captures.byFragment.get(ref.fragmentId.toLowerCase());
  if (match === null) {
    return { status: "unaccredited", reason: "ambiguous_fragment" };
  }
  if (match?.record !== record || match.fragment.id !== ref.fragmentId) {
    return { status: "unaccredited", reason: "missing_fragment" };
  }
  const { fragment } = match;
  if (!safeIdentifier(fragment.field) || !isSafeCitationText(fragment.text)) {
    return { status: "unaccredited", reason: "invalid_citation" };
  }
  if (!fragment.text.includes(ref.sourceQuote)) {
    return { status: "unaccredited", reason: "quote_not_in_fragment" };
  }
  const reviewDecidedAt = record.reviewDecidedAt as Date;
  return {
    status: "located",
    citation: {
      sourceUrl: ref.sourceUrl,
      sourceQuote: ref.sourceQuote,
      sourceId: record.sourceId,
      captureId: record.captureId,
      extractionId: record.extractionId,
      fragmentId: fragment.id,
      fragmentField: fragment.field,
      textFingerprint: record.normalizedTextSha256,
      reviewDecidedAt: new Date(reviewDecidedAt),
    },
    excerpt: fragment.text,
  };
}

/**
 * Verifies one editorial assertion against server-side public source captures,
 * publication review timestamps and PII-free literal fragments.
 */
export function verifyPublicReviewedAssertion(
  ref: AssertionEvidenceRef,
  captures: readonly PublicSourceCaptureRecord[],
  allowedInstitutionIds: readonly string[],
): VerifiedAssertionResult {
  return verifyIndexedAssertion(
    ref,
    indexCaptures(captures),
    allowedInstitutionIds,
  );
}

export function verifyIndexedAssertion(
  ref: AssertionEvidenceRef,
  captures: CaptureIndex,
  allowedInstitutionIds: readonly string[],
): VerifiedAssertionResult {
  const found = locateReviewedQuote(ref, captures, allowedInstitutionIds);

  if (found.status === "unaccredited") return found;
  if (found.excerpt !== ref.sourceQuote)
    return { status: "unaccredited", reason: "incomplete_assertion" };
  return { ...found, status: "accredited" };
}
