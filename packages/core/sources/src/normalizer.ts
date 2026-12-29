import { createHash } from "node:crypto";

export type NormalizeInput = {
  bytes: Uint8Array;
  contentType: string | null;
  url: string;
};

/**
 * Connector extension point for content-based change detection (AR-13, #15).
 *
 * Returns the normalized text whose SHA-256 decides whether a guide actually
 * changed (stripping per-download noise such as dynamic signing footers or
 * render dates). Returning `null` falls back to the raw file SHA-256.
 */
export interface ContentNormalizer {
  readonly version: string;
  normalize(input: NormalizeInput): Promise<string | null> | string | null;
  /** An answer it cannot read is a failed visit once there is a good reading.
   * Without it, the raw file is kept and waits for a person. */
  readonly keepsLastReading?: boolean;
  /** Optional single-pass variant for a connector that may withhold
   * academic material during redaction. Its text must match normalize(). */
  normalizeForCapture?(input: NormalizeInput): Promise<{
    text: string;
    partial: boolean;
  } | null>;
}

// Only the coverage marker is persisted. Never hash withheld text, even
// separately, to tell otherwise identical projections apart.
const PARTIAL_SUFFIX = "+partial";

export function isPartialNormalizer(version: string | null): boolean {
  return version?.endsWith(PARTIAL_SUFFIX) ?? false;
}

export const RAW_BYTES_NORMALIZER_VERSION = "raw-bytes@1";

/** Default normalizer: falls back to the raw file SHA-256. */
export const RAW_BYTES_NORMALIZER: ContentNormalizer = {
  version: RAW_BYTES_NORMALIZER_VERSION,
  normalize: () => null,
};

export type CaptureFingerprints = {
  fileSha256: string;
  normalizedTextSha256: string;
  normalizerVersion: string;
};

export function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Computes both fingerprints required by AR-13:
 * - `fileSha256`: exact SHA-256 of the downloaded bytes (storage key).
 * - `normalizedTextSha256`: SHA-256 of the normalized text (or `fileSha256`
 *   when text cannot be extracted or no custom normalizer is supplied).
 */
export async function computeFingerprints(
  input: NormalizeInput,
  normalizer: ContentNormalizer = RAW_BYTES_NORMALIZER,
): Promise<CaptureFingerprints> {
  const fileSha256 = sha256Hex(input.bytes);
  const projection = normalizer.normalizeForCapture
    ? await normalizer.normalizeForCapture(input)
    : { text: await normalizer.normalize(input), partial: false };
  if (!projection || projection.text === null) {
    return {
      fileSha256,
      normalizedTextSha256: fileSha256,
      normalizerVersion: RAW_BYTES_NORMALIZER_VERSION,
    };
  }
  return {
    fileSha256,
    normalizedTextSha256: sha256Hex(projection.text),
    normalizerVersion: projection.partial
      ? normalizer.version + PARTIAL_SUFFIX
      : normalizer.version,
  };
}
