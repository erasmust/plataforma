import { recordAuditEvent } from "@ea/audit";
import { type Db, type DbTransaction, getDb } from "@ea/db";
import { type FileStore, getFileStore, MAX_FILE_BYTES } from "@ea/files";
import { eq } from "drizzle-orm";
import { lockCaptureOriginal } from "./capture-lock.ts";
import {
  buildSafeRequestHeaders,
  cancelBodyQuietly,
  classifyTargetError,
  DEFAULT_MAX_REDIRECTS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_ROBOTS_TIMEOUT_MS,
  defaultRateLimiter,
  defaultRobotsCache,
  defaultSleep,
  evaluateRobotsForUrl,
  type FetchLike,
  fetchWithValidatedTarget,
  type HttpRequestPolicy,
  isHtmlContentType,
  isRetryableStatus,
  MAX_RETRY_AFTER_MS,
  MAX_ROBOTS_BYTES,
  parseRetryAfterMs,
  REDIRECT_STATUSES,
  REDIRECT_TO_GET_STATUSES,
  ResponseTooLargeError,
  readResponseBytesLimited,
  resolvePoliteHttpTarget,
  type SleepFn,
} from "./http-polite.ts";
import {
  type ContentNormalizer,
  computeFingerprints,
  isPartialNormalizer,
  RAW_BYTES_NORMALIZER,
  RAW_BYTES_NORMALIZER_VERSION,
  sha256Hex,
} from "./normalizer.ts";
import { mayRecheckOriginal } from "./purge-originals.ts";
import {
  DEFAULT_MIN_INTERVAL_MS,
  type HostRateLimiter,
} from "./rate-limiter.ts";
import {
  CaptureNotFoundError,
  type CaptureRecord,
  type FetchOutcome,
  getLatestContentCapture,
  getSourceById,
  SourceNotFoundError,
} from "./repository.ts";
import {
  DEFAULT_BOT_NAME,
  DEFAULT_USER_AGENT,
  type RobotsCache,
} from "./robots.ts";
import { capture, fetchAttempt, source } from "./schema.ts";
import { hasTdmReservationHeader, hasTdmReservationMeta } from "./tdm.ts";
import {
  assertHttpUrl,
  type DnsLookupFn,
  type UrlSafetyOptions,
  type ValidatedFetchTarget,
} from "./url-safety.ts";

export {
  DEFAULT_MAX_REDIRECTS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_ROBOTS_TIMEOUT_MS,
  type FetchLike,
  MAX_RETRY_AFTER_MS,
  MAX_ROBOTS_BYTES,
  type SleepFn,
};

/** Internal link from a directed fetch job to its successful download. */
export const recoveryJobId = Symbol("recoveryJobId");

export type FetchSourceInput = {
  sourceId: string;
  [recoveryJobId]?: string;
  /** Optional canonical URL within the source (defaults to `source.url`). */
  targetUrl?: string;
  /**
   * Optional HTTP endpoint URL when POSTing form data while keeping
   * `targetUrl` as the canonical capture URL stored in `sources.capture`.
   */
  requestUrl?: string;
  /** HTTP method for the fetch request (defaults to `"GET"`). */
  method?: "GET" | "POST";
  /** Optional body for `POST` form requests (`application/x-www-form-urlencoded`). */
  requestBody?: string;
  /**
   * Optional extra request headers (e.g. `content-type` or technical `cookie`).
   * `user-agent` is always controlled by the respectful fetcher, and `cookie`
   * is never forwarded across origins on redirect.
   */
  requestHeaders?: Record<string, string>;
  /** Optional connector floor on minimum host spacing in seconds. */
  minIntervalSeconds?: number;
  /** Connector extension point for content-based change detection (AR-13). */
  normalizer?: ContentNormalizer;
  /** Require a complete PDF and a normalized text fingerprint to capture it. */
  requireGuidePdf?: boolean;
  requestPolicy?: HttpRequestPolicy;
  /** Injectable dependencies for deterministic tests. */
  files?: FileStore;
  db?: Db;
  fetchFn?: FetchLike;
  robotsCache?: RobotsCache;
  rateLimiter?: HostRateLimiter;
  lookupAddresses?: DnsLookupFn;
  userAgent?: string;
  botName?: string;
  maxAttempts?: number;
  baseBackoffMs?: number;
  maxRedirects?: number;
  robotsTimeoutMs?: number;
  requestTimeoutMs?: number;
  maxBytes?: number;
  maxRetryAfterMs?: number;
  now?: () => number;
  sleep?: SleepFn;
} & UrlSafetyOptions;

export type FetchSourceResult = {
  outcome: FetchOutcome;
  captureId: string | null;
  storedNewCapture: boolean;
  httpStatus: number | null;
  attempts: number;
  /** Null if the received bytes were discarded after text deduplication. */
  fileKey: string | null;
  /** Fingerprints of the received body, or of the reused original on a 304. */
  fileSha256: string | null;
  normalizedTextSha256: string | null;
  normalizerVersion: string | null;
  /** On unchanged text, the original that the captureId still references. */
  retainedOriginal?: {
    fileKey: string | null;
    fileSha256: string | null;
    normalizerVersion: string | null;
  };
};

function emptyResult(
  outcome: FetchOutcome,
  attempts: number,
  httpStatus: number | null = null,
): FetchSourceResult {
  return {
    outcome,
    captureId: null,
    storedNewCapture: false,
    httpStatus,
    attempts,
    fileKey: null,
    fileSha256: null,
    normalizedTextSha256: null,
    normalizerVersion: null,
  };
}

async function insertAttempt(
  db: Db | DbTransaction,
  values: {
    sourceId: string;
    targetUrl: string;
    host: string;
    outcome: FetchOutcome;
    httpStatus?: number | null;
    attemptNumber?: number;
    captureId?: string | null;
    errorCode?: string | null;
    durationMs: number;
  },
): Promise<void> {
  await db.insert(fetchAttempt).values({
    sourceId: values.sourceId,
    targetUrl: values.targetUrl,
    host: values.host,
    outcome: values.outcome,
    httpStatus: values.httpStatus ?? null,
    attemptNumber: values.attemptNumber ?? 1,
    captureId: values.captureId ?? null,
    errorCode: values.errorCode ?? null,
    durationMs: Math.max(0, Math.round(values.durationMs)),
  });
}

export async function recordFetchFailure(
  db: Db,
  input: {
    sourceId: string;
    requestUrl: string;
    httpStatus: number | null;
    attempts: number;
    errorCode: string;
    durationMs: number;
  },
): Promise<FetchSourceResult> {
  await insertAttempt(db, {
    sourceId: input.sourceId,
    targetUrl: input.requestUrl,
    host: new URL(input.requestUrl).host.toLowerCase(),
    outcome: "failed",
    httpStatus: input.httpStatus,
    attemptNumber: input.attempts || 1,
    errorCode: input.errorCode,
    durationMs: input.durationMs,
  });
  return emptyResult("failed", input.attempts, input.httpStatus);
}

async function recordNonContentCapture(
  db: Db | DbTransaction,
  input: {
    sourceId: string;
    sourceUrl: string;
    status: "reserved" | "unavailable";
    httpStatus: number | null;
  },
): Promise<CaptureRecord> {
  const [row] = await db
    .insert(capture)
    .values({
      sourceId: input.sourceId,
      sourceUrl: input.sourceUrl,
      status: input.status,
      httpStatus: input.httpStatus,
      fileKey: null,
      fileSha256: null,
      fileSizeBytes: null,
    })
    .returning();
  if (!row) throw new Error("capture insert returned no row");
  return row;
}

/** Persists the same link-only veto for declared, bootstrap and guide reservations. */
export async function recordTdmReservation(
  db: Db,
  input: {
    sourceId: string;
    sourceUrl: string;
    requestUrl: string;
    requestHost?: string;
    httpStatus: number | null;
    attempts: number;
    durationMs: number;
  },
): Promise<FetchSourceResult> {
  const reservedCapture = await db.transaction(async (tx) => {
    if (input.httpStatus !== null) {
      await tx
        .update(source)
        .set({ tdmReservation: "reserved" })
        .where(eq(source.id, input.sourceId));
    }
    const row = await recordNonContentCapture(tx, {
      sourceId: input.sourceId,
      sourceUrl: input.sourceUrl,
      status: "reserved",
      httpStatus: input.httpStatus,
    });
    await insertAttempt(tx, {
      sourceId: input.sourceId,
      targetUrl: input.requestUrl,
      host: input.requestHost ?? new URL(input.requestUrl).host.toLowerCase(),
      outcome: "reserved",
      httpStatus: input.httpStatus,
      attemptNumber: input.attempts || 1,
      captureId: row.id,
      errorCode: "TDM_RESERVED",
      durationMs: input.durationMs,
    });
    return row;
  });
  return {
    ...emptyResult("reserved", input.attempts, input.httpStatus),
    captureId: reservedCapture.id,
    storedNewCapture: true,
  };
}

function hasPdfHeader(bytes: Uint8Array): boolean {
  return /^\s*%PDF-\d\.\d[\t \r\n]/.test(
    new TextDecoder().decode(bytes.subarray(0, 1024)),
  );
}

function decodePdfSyntax(bytes: Uint8Array): string {
  return new TextDecoder("latin1").decode(bytes).replaceAll("\0", " ");
}

function hasXrefTable(bytes: Uint8Array, offset: number): boolean {
  const text = decodePdfSyntax(bytes.subarray(offset));
  const subsection =
    /[\t\n\f\r ]*(?:(\d+)[\t ]+(\d+)[\t ]*(?:\r\n|[\r\n])|(trailer)[\t\n\f\r ]*<<)/y;
  const entry = /\d{10}[\t ]+\d{5}[\t ]+[nf][\t ]*(?:\r\n|[\r\n])/y;
  subsection.lastIndex = "xref".length;
  let hasEntries = false;
  let section = subsection.exec(text);
  while (section) {
    if (section[3]) return hasEntries;
    const count = Number(section[2]);
    // At least 18 bytes per entry, even with the shortest accepted line ending.
    if (!Number.isSafeInteger(count) || count > text.length / 18) return false;
    entry.lastIndex = subsection.lastIndex;
    for (let index = 0; index < count; index++) {
      if (!entry.test(text)) return false;
    }
    hasEntries ||= count > 0;
    subsection.lastIndex = entry.lastIndex;
    section = subsection.exec(text);
  }
  return false;
}

function hasXrefStream(bytes: Uint8Array, offset: number): boolean {
  // XRef streams have a directly readable dictionary before the encoded bytes.
  const header = decodePdfSyntax(bytes.subarray(offset, offset + 16 * 1024));
  const object = /^\d+[\t\n\f\r ]+\d+[\t\n\f\r ]+obj[\t\n\f\r ]*<</.exec(
    header,
  );
  if (!object) return false;

  const token =
    /[\t\n\f\r ]+|%[^\r\n]*|<<|>>|<[\da-f\s]*>|\((?:\\[\s\S]|[^\\()])*\)|\/[^\t\n\f\r ()<>[\]{}/%]+|[[\]]|[^\t\n\f\r ()<>[\]{}/%]+/iy;
  token.lastIndex = object[0].length;
  const entries = new Map<string, string[]>();
  const delimiters: string[] = [];
  let value: string[] | undefined;
  let match = token.exec(header);
  while (match) {
    const raw = match[0];
    const part = raw.startsWith("/")
      ? raw.replace(/#([\da-f]{2})/gi, (_, hex: string) =>
          String.fromCharCode(Number.parseInt(hex, 16)),
        )
      : raw;
    if (part === ">>" && delimiters.length === 0) break;
    if (!/^[\t\n\f\r %]/.test(part)) {
      if (
        part.startsWith("/") &&
        delimiters.length === 0 &&
        value?.length !== 0
      ) {
        if (entries.has(part)) return false;
        value = [];
        entries.set(part, value);
      } else {
        if (!value) return false;
        value.push(part);
        if (part === "<<" || part === "[") {
          delimiters.push(part === "<<" ? ">>" : "]");
        } else if (
          (part === ">>" || part === "]") &&
          delimiters.pop() !== part
        ) {
          return false;
        }
      }
    }
    match = token.exec(header);
  }
  if (!match) return false;

  const stream = /^[\t\n\f\r ]*stream[\t ]*(?:\r\n|\n|\r)/.exec(
    header.slice(token.lastIndex),
  );
  const lengthText = entries.get("/Length")?.join(" ") ?? "";
  const sizeText = entries.get("/Size")?.join(" ") ?? "";
  const length = Number(lengthText);
  const size = Number(sizeText);
  const widths = entries.get("/W")?.join(" ");
  if (
    !stream ||
    entries.get("/Type")?.join(" ") !== "/XRef" ||
    !widths ||
    !/^\[ \d+ \d+ \d+ \]$/.test(widths) ||
    !/^\+?\d+$/.test(sizeText) ||
    !/^\+?\d+$/.test(lengthText) ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    !Number.isSafeInteger(length) ||
    length <= 0
  ) {
    return false;
  }
  const end = offset + token.lastIndex + stream[0].length + length;
  return /^[\t\n\f\r ]*endstream[\t\n\f\r ]+endobj\b/.test(
    decodePdfSyntax(bytes.subarray(end, end + 64)),
  );
}

function hasCompletePdfEnvelope(bytes: Uint8Array): boolean {
  if (!hasPdfHeader(bytes)) return false;
  // PDF.js can recover text even when the final cross-reference or EOF is lost.
  const decoder = new TextDecoder();
  const tail = decoder.decode(bytes.subarray(-1024));
  const trailer =
    /(?:^|[\r\n])startxref[\t \r\n]+(\d+)[\t \r\n]+%%EOF[\t \r\n]*$/.exec(tail);
  if (!trailer) return false;
  const xrefOffset = Number(trailer[1]);
  if (!Number.isSafeInteger(xrefOffset) || xrefOffset >= bytes.length) {
    return false;
  }
  const prefix = decodePdfSyntax(bytes.subarray(xrefOffset, xrefOffset + 5));
  return /^xref[\t\n\f\r ]/.test(prefix)
    ? hasXrefTable(bytes, xrefOffset)
    : hasXrefStream(bytes, xrefOffset);
}

/** Call after the normal MIME-based check on a body read under the HTTP byte cap. */
export function hasMislabeledTdmReservation(
  bytes: Uint8Array,
  contentType: string | null,
): boolean {
  return (
    !isHtmlContentType(contentType) &&
    !hasCompletePdfEnvelope(bytes) &&
    hasTdmReservationMeta(new TextDecoder().decode(bytes))
  );
}

/**
 * Fetches a registered source respectfully (I1-05):
 * - refuses to download inactive (`paused`, `blocked`, `retired`) sources;
 * - validates target and redirect URLs against SSRF (private/loopback/metadata
 *   hosts blocked by default unless `allowPrivateAddresses` is set for tests);
 * - refuses to download sources with TDM reservation (records link-only `reserved`);
 * - checks and caches `robots.txt` fail-closed (including soft-404 HTML detection);
 * - follows redirects manually up to `maxRedirects`, re-evaluating `robots.txt`
 *   and per-host rate limits on every hop;
 * - identifies itself as the project bot with contact URL;
 * - uses conditional `ETag` and `Last-Modified` requests on `GET`;
 * - retries transient errors (`429`, `5xx`, network) with capped backoff;
 * - enforces request timeouts and streaming byte caps before loading into RAM;
 * - computes dual fingerprints (file SHA-256 + normalized text SHA-256, AR-13);
 * - stores a new append-only capture under `captures/` only when text changed.
 */
export async function fetchSource(
  input: FetchSourceInput,
): Promise<FetchSourceResult> {
  return fetchRegisteredSource(input, "incremental");
}

/** Re-fetches the public source of a capture, keeping the previous row intact. */
export async function recoverCaptureOriginal(
  captureId: string,
  options: Omit<FetchSourceInput, "sourceId" | "targetUrl"> = {},
): Promise<FetchSourceResult> {
  const db = options.db ?? getDb();
  const [previous] = await db
    .select({
      sourceId: capture.sourceId,
      sourceUrl: capture.sourceUrl,
    })
    .from(capture)
    .where(eq(capture.id, captureId));
  if (!previous) throw new CaptureNotFoundError();

  return fetchRegisteredSource(
    {
      ...options,
      db,
      sourceId: previous.sourceId,
      targetUrl: previous.sourceUrl,
    },
    "recovery",
  );
}

// Old projections do not say whether redaction hid academic material.
// Recheck only a retained, intact original and never persist its transient text.
/**
 * Hash of the kept original read with the current normalizer. Null if the
 * original is gone, damaged or can no longer be read.
 */
async function currentTextOfOriginal(
  db: Db,
  files: FileStore,
  latest: CaptureRecord,
  normalizer: ContentNormalizer,
): Promise<string | null> {
  const { fileKey, fileSha256, fileSizeBytes } = latest;
  if (
    !fileKey ||
    !fileSha256 ||
    !/^[0-9a-f]{64}$/.test(fileSha256) ||
    fileKey !== `captures/${fileSha256}` ||
    fileSizeBytes === null ||
    fileSizeBytes <= 0 ||
    fileSizeBytes > MAX_FILE_BYTES
  )
    return null;
  const bytes = await db.transaction(
    async (tx) => {
      await lockCaptureOriginal(tx, fileKey);
      if (!(await mayRecheckOriginal(tx, latest.id))) return null;
      try {
        return await files.get(fileKey);
      } catch {
        return null;
      }
    },
    // A purge may commit while the advisory lock is pending. Check the
    // current mark and deadline in a fresh snapshot after acquiring it.
    { isolationLevel: "read committed" },
  );
  if (
    !bytes ||
    bytes.byteLength !== fileSizeBytes ||
    sha256Hex(bytes) !== fileSha256
  )
    return null;
  const projection = await computeFingerprints(
    { bytes, contentType: latest.contentType, url: latest.sourceUrl },
    normalizer,
  );
  return projection.normalizerVersion === normalizer.version
    ? projection.normalizedTextSha256
    : null;
}

async function fetchRegisteredSource(
  input: FetchSourceInput,
  mode: "incremental" | "recovery",
): Promise<FetchSourceResult> {
  const db = input.db ?? getDb();
  const files = input.files ?? getFileStore();
  const fetchFn = input.fetchFn ?? fetch;
  const robotsCache = input.robotsCache ?? defaultRobotsCache;
  const rateLimiter = input.rateLimiter ?? defaultRateLimiter;
  const userAgent = input.userAgent ?? DEFAULT_USER_AGENT;
  const botName = input.botName ?? DEFAULT_BOT_NAME;
  const normalizer = input.normalizer ?? RAW_BYTES_NORMALIZER;
  const method = input.method ?? "GET";
  const maxAttempts = Math.max(1, input.maxAttempts ?? 3);
  const baseBackoffMs = Math.max(0, input.baseBackoffMs ?? 1_000);
  const maxRedirects = Math.max(0, input.maxRedirects ?? DEFAULT_MAX_REDIRECTS);
  const robotsTimeoutMs = Math.max(
    1,
    input.robotsTimeoutMs ?? DEFAULT_ROBOTS_TIMEOUT_MS,
  );
  const requestTimeoutMs = Math.max(
    1,
    input.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
  );
  const maxBytes = Math.max(1, input.maxBytes ?? MAX_FILE_BYTES);
  const maxRetryAfterMs = Math.max(
    0,
    input.maxRetryAfterMs ?? MAX_RETRY_AFTER_MS,
  );
  const allowPrivateAddresses = input.allowPrivateAddresses ?? false;
  const blockedHosts = input.blockedHosts;
  const now = input.now ?? (() => Date.now());
  const sleep = input.sleep ?? defaultSleep;

  const src = await getSourceById(input.sourceId, db);
  if (!src) throw new SourceNotFoundError();

  const targetUrl = input.targetUrl ?? src.url;
  const requestUrl = input.requestUrl ?? targetUrl;
  const parsedTargetUrl = assertHttpUrl(targetUrl, { allowPrivateAddresses });
  const parsedUrl = assertHttpUrl(requestUrl, { allowPrivateAddresses });
  const host = parsedUrl.host.toLowerCase();
  const startMs = now();
  const requestPolicy = input.requestPolicy;
  const attemptUrl = (url: URL) => requestPolicy?.attemptUrl(url) ?? url.href;
  const initialAttemptUrl = requestPolicy
    ? attemptUrl(parsedTargetUrl)
    : targetUrl;

  // 0. Never fetch paused, blocked or retired sources.
  if (src.status !== "active") {
    await insertAttempt(db, {
      sourceId: src.id,
      targetUrl: initialAttemptUrl,
      host,
      outcome: "failed",
      errorCode: `SOURCE_${src.status.toUpperCase()}`,
      durationMs: now() - startMs,
    });
    return emptyResult("failed", 0);
  }

  // 1. Respect declared TDM reservation before making any HTTP request.
  if (src.tdmReservation === "reserved") {
    return recordTdmReservation(db, {
      sourceId: src.id,
      sourceUrl: targetUrl,
      requestUrl: initialAttemptUrl,
      requestHost: host,
      httpStatus: null,
      attempts: 0,
      durationMs: now() - startMs,
    });
  }

  // 2. Verify initial target and request host safety before issuing any request.
  let initialRequestTarget: ValidatedFetchTarget;
  try {
    const canonicalTarget = await resolvePoliteHttpTarget(parsedTargetUrl, {
      allowPrivateAddresses,
      blockedHosts,
      lookupAddresses: input.lookupAddresses,
      requestPolicy,
    });
    initialRequestTarget =
      parsedUrl.href === parsedTargetUrl.href
        ? canonicalTarget
        : await resolvePoliteHttpTarget(parsedUrl, {
            allowPrivateAddresses,
            blockedHosts,
            lookupAddresses: input.lookupAddresses,
            requestPolicy,
          });
  } catch (err) {
    const code = classifyTargetError(err, false);
    await insertAttempt(db, {
      sourceId: src.id,
      targetUrl: initialAttemptUrl,
      host,
      outcome: "failed",
      errorCode: code,
      durationMs: now() - startMs,
    });
    return emptyResult("failed", 0);
  }

  // 3. Check robots.txt for the initial target (fail-closed, persisted on source).
  const baseIntervalMs = Math.max(
    DEFAULT_MIN_INTERVAL_MS,
    src.minIntervalSeconds * 1000,
    (input.minIntervalSeconds ?? 0) * 1000,
  );
  const initialRobots = await evaluateRobotsForUrl({
    url: parsedUrl,
    minIntervalMs: baseIntervalMs,
    userAgent,
    botName,
    fetchFn,
    robotsCache,
    rateLimiter,
    maxRedirects,
    requestPolicy,
    timeoutMs: robotsTimeoutMs,
    allowPrivateAddresses,
    blockedHosts,
    lookupAddresses: input.lookupAddresses,
    now,
  });

  if (initialRobots.kind === "reserved") {
    return recordTdmReservation(db, {
      sourceId: src.id,
      sourceUrl: targetUrl,
      requestUrl: attemptUrl(initialRobots.url),
      httpStatus: initialRobots.httpStatus,
      attempts: 1,
      durationMs: now() - startMs,
    });
  }
  if (initialRobots.kind === "error") {
    await db
      .update(source)
      .set({
        robotsStatus: "error",
        robotsCheckedAt: initialRobots.entry.checkedAt,
      })
      .where(eq(source.id, src.id));
    await insertAttempt(db, {
      sourceId: src.id,
      targetUrl: initialAttemptUrl,
      host,
      outcome: "failed",
      errorCode: "ROBOTS_UNAVAILABLE",
      durationMs: now() - startMs,
    });
    return emptyResult("failed", 0);
  }

  await db
    .update(source)
    .set({
      robotsStatus: initialRobots.persistedStatus,
      robotsCheckedAt: initialRobots.entry.checkedAt,
      robotsRules: initialRobots.entry.rawRules,
    })
    .where(eq(source.id, src.id));

  if (!initialRobots.allowed) {
    await insertAttempt(db, {
      sourceId: src.id,
      targetUrl: initialAttemptUrl,
      host,
      outcome: "robots_disallowed",
      errorCode: "ROBOTS_DISALLOWED",
      durationMs: now() - startMs,
    });
    return emptyResult("robots_disallowed", 0);
  }

  // 4. Prepare conditional headers from the latest downloaded capture.
  const latest =
    mode === "incremental"
      ? await getLatestContentCapture(src.id, targetUrl, db)
      : null;
  const initialIntervalMs = Math.max(
    baseIntervalMs,
    (initialRobots.crawlDelaySeconds ?? 0) * 1000,
  );

  // 5. Polite fetch with manual redirects and exponential backoff retries.
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const attemptStart = now();
    let currentUrl = parsedUrl;
    let currentMethod: "GET" | "POST" = method;
    let currentBody = method === "POST" ? input.requestBody : undefined;
    let currentIntervalMs = initialIntervalMs;
    let response: Response | null = null;
    let redirectAbort: {
      outcome: FetchOutcome;
      errorCode: string;
      httpStatus: number | null;
      hopUrl: URL;
    } | null = null;
    let networkFailed = false;
    const reserveResponse = (httpStatus: number, emitter = currentUrl) =>
      recordTdmReservation(db, {
        sourceId: src.id,
        sourceUrl: targetUrl,
        requestUrl: attemptUrl(emitter),
        httpStatus,
        attempts: attempt,
        durationMs: now() - attemptStart,
      });

    for (let hop = 0; hop <= maxRedirects; hop++) {
      const hopHost = currentUrl.host.toLowerCase();
      let hopTarget: ValidatedFetchTarget;
      if (hop === 0 && attempt === 1) {
        hopTarget = initialRequestTarget;
      } else {
        try {
          hopTarget = await resolvePoliteHttpTarget(currentUrl, {
            allowPrivateAddresses,
            blockedHosts,
            lookupAddresses: input.lookupAddresses,
            requestPolicy,
          });
        } catch (err) {
          redirectAbort = {
            outcome: "failed",
            errorCode: classifyTargetError(err, hop > 0),
            httpStatus: null,
            hopUrl: currentUrl,
          };
          break;
        }
      }

      if (hop > 0) {
        const hopRobots = await evaluateRobotsForUrl({
          url: currentUrl,
          minIntervalMs: baseIntervalMs,
          userAgent,
          botName,
          fetchFn,
          robotsCache,
          rateLimiter,
          maxRedirects,
          requestPolicy,
          timeoutMs: robotsTimeoutMs,
          allowPrivateAddresses,
          blockedHosts,
          lookupAddresses: input.lookupAddresses,
          now,
        });

        if (hopRobots.kind === "reserved") {
          return reserveResponse(hopRobots.httpStatus, hopRobots.url);
        }
        if (hopRobots.kind === "error") {
          redirectAbort = {
            outcome: "failed",
            errorCode: "ROBOTS_UNAVAILABLE",
            httpStatus: null,
            hopUrl: currentUrl,
          };
          break;
        }

        if (!hopRobots.allowed) {
          redirectAbort = {
            outcome: "robots_disallowed",
            errorCode: "ROBOTS_DISALLOWED",
            httpStatus: null,
            hopUrl: currentUrl,
          };
          break;
        }

        currentIntervalMs = Math.max(
          baseIntervalMs,
          (hopRobots.crawlDelaySeconds ?? 0) * 1000,
        );
      }

      const sameOrigin = currentUrl.origin === parsedUrl.origin;
      const headers = buildSafeRequestHeaders({
        userAgent,
        extraHeaders: input.requestHeaders,
        method: currentMethod,
        sameOrigin,
      });
      if (hop === 0 && currentMethod === "GET") {
        if (latest?.etag) headers["if-none-match"] = latest.etag;
        if (latest?.lastModified) {
          headers["if-modified-since"] = latest.lastModified;
        }
      }

      let hopResponse: Response;
      try {
        hopResponse = await rateLimiter.request(
          hopHost,
          currentIntervalMs,
          () =>
            fetchWithValidatedTarget(fetchFn, hopTarget, {
              method: currentMethod,
              headers,
              body: currentMethod === "POST" ? currentBody : undefined,
              signal: AbortSignal.timeout(requestTimeoutMs),
            }),
        );
      } catch {
        networkFailed = true;
        break;
      }

      if (
        requestPolicy?.prioritizeTdmHeader &&
        hasTdmReservationHeader(hopResponse.headers)
      ) {
        await cancelBodyQuietly(hopResponse);
        return reserveResponse(hopResponse.status);
      }

      if (REDIRECT_STATUSES.has(hopResponse.status)) {
        await cancelBodyQuietly(hopResponse);
        const location = hopResponse.headers.get("location");
        if (!location) {
          redirectAbort = {
            outcome: "failed",
            errorCode: "REDIRECT_MISSING_LOCATION",
            httpStatus: hopResponse.status,
            hopUrl: currentUrl,
          };
          break;
        }
        if (hop >= maxRedirects) {
          redirectAbort = {
            outcome: "failed",
            errorCode: "TOO_MANY_REDIRECTS",
            httpStatus: hopResponse.status,
            hopUrl: currentUrl,
          };
          break;
        }
        try {
          currentUrl = new URL(location, currentUrl);
        } catch {
          redirectAbort = {
            outcome: "failed",
            errorCode: "INVALID_REDIRECT_URL",
            httpStatus: hopResponse.status,
            hopUrl: currentUrl,
          };
          break;
        }
        if (REDIRECT_TO_GET_STATUSES.has(hopResponse.status)) {
          currentMethod = "GET";
          currentBody = undefined;
        }
        continue;
      }

      response = hopResponse;
      break;
    }

    if (redirectAbort) {
      await insertAttempt(db, {
        sourceId: src.id,
        targetUrl: attemptUrl(redirectAbort.hopUrl),
        host: redirectAbort.hopUrl.host.toLowerCase(),
        outcome: redirectAbort.outcome,
        httpStatus: redirectAbort.httpStatus,
        attemptNumber: attempt,
        errorCode: redirectAbort.errorCode,
        durationMs: now() - attemptStart,
      });
      return emptyResult(
        redirectAbort.outcome,
        attempt,
        redirectAbort.httpStatus,
      );
    }

    if (networkFailed || !response) {
      const hasMore = attempt < maxAttempts;
      await insertAttempt(db, {
        sourceId: src.id,
        targetUrl: attemptUrl(currentUrl),
        host: currentUrl.host.toLowerCase(),
        outcome: hasMore ? "retryable_error" : "failed",
        attemptNumber: attempt,
        errorCode: "NETWORK_ERROR",
        durationMs: now() - attemptStart,
      });
      if (hasMore) {
        await sleep(
          Math.min(maxRetryAfterMs, baseBackoffMs * 2 ** (attempt - 1)),
        );
        continue;
      }
      return emptyResult("failed", attempt);
    }

    const finalHost = currentUrl.host.toLowerCase();

    if (response.status === 304) {
      await cancelBodyQuietly(response);
      const outcome = mode === "recovery" ? "failed" : "not_modified";
      await insertAttempt(db, {
        sourceId: src.id,
        targetUrl: attemptUrl(currentUrl),
        host: finalHost,
        outcome,
        httpStatus: 304,
        attemptNumber: attempt,
        captureId: latest?.id ?? null,
        durationMs: now() - attemptStart,
      });
      return {
        outcome,
        captureId: latest?.id ?? null,
        storedNewCapture: false,
        httpStatus: 304,
        attempts: attempt,
        fileKey: latest?.fileKey ?? null,
        fileSha256: latest?.fileSha256 ?? null,
        normalizedTextSha256: latest?.normalizedTextSha256 ?? null,
        normalizerVersion: latest?.normalizerVersion ?? null,
      };
    }

    if (isRetryableStatus(response.status)) {
      await cancelBodyQuietly(response);
      const hasMore = attempt < maxAttempts;
      await insertAttempt(db, {
        sourceId: src.id,
        targetUrl: attemptUrl(currentUrl),
        host: finalHost,
        outcome: hasMore ? "retryable_error" : "failed",
        httpStatus: response.status,
        attemptNumber: attempt,
        errorCode: `HTTP_${response.status}`,
        durationMs: now() - attemptStart,
      });
      if (hasMore) {
        const retryAfter = parseRetryAfterMs(
          response.headers.get("retry-after"),
          now(),
          maxRetryAfterMs,
        );
        const exponential = Math.min(
          maxRetryAfterMs,
          baseBackoffMs * 2 ** (attempt - 1),
        );
        await sleep(Math.max(exponential, retryAfter ?? 0));
        continue;
      }
      return emptyResult("failed", attempt, response.status);
    }

    if (response.status === 404 || response.status === 410) {
      await cancelBodyQuietly(response);
      const unavailableCapture = await recordNonContentCapture(db, {
        sourceId: src.id,
        sourceUrl: targetUrl,
        status: "unavailable",
        httpStatus: response.status,
      });
      await insertAttempt(db, {
        sourceId: src.id,
        targetUrl: attemptUrl(currentUrl),
        host: finalHost,
        outcome: "unavailable",
        httpStatus: response.status,
        attemptNumber: attempt,
        captureId: unavailableCapture.id,
        errorCode: `HTTP_${response.status}`,
        durationMs: now() - attemptStart,
      });
      return {
        outcome: "unavailable",
        captureId: unavailableCapture.id,
        storedNewCapture: true,
        httpStatus: response.status,
        attempts: attempt,
        fileKey: null,
        fileSha256: null,
        normalizedTextSha256: null,
        normalizerVersion: null,
      };
    }

    if (response.status < 200 || response.status >= 300) {
      await cancelBodyQuietly(response);
      await insertAttempt(db, {
        sourceId: src.id,
        targetUrl: attemptUrl(currentUrl),
        host: finalHost,
        outcome: "failed",
        httpStatus: response.status,
        attemptNumber: attempt,
        errorCode: `HTTP_${response.status}`,
        durationMs: now() - attemptStart,
      });
      return emptyResult("failed", attempt, response.status);
    }

    // 6. Check TDM reservation HTTP header BEFORE reading the body into RAM.
    if (hasTdmReservationHeader(response.headers)) {
      await cancelBodyQuietly(response);
      return reserveResponse(response.status);
    }

    // 7. Stream body with a hard byte cap before checking HTML TDM meta and hashing.
    let bytes: Uint8Array;
    try {
      bytes = await readResponseBytesLimited(response, maxBytes);
    } catch (err) {
      const errorCode =
        err instanceof ResponseTooLargeError
          ? "RESPONSE_TOO_LARGE"
          : "BODY_READ_ERROR";
      await insertAttempt(db, {
        sourceId: src.id,
        targetUrl: attemptUrl(currentUrl),
        host: finalHost,
        outcome: "failed",
        httpStatus: response.status,
        attemptNumber: attempt,
        errorCode,
        durationMs: now() - attemptStart,
      });
      return emptyResult("failed", attempt, response.status);
    }

    const contentType = response.headers.get("content-type");
    if (
      (isHtmlContentType(contentType) &&
        hasTdmReservationMeta(new TextDecoder().decode(bytes))) ||
      (input.requireGuidePdf && hasMislabeledTdmReservation(bytes, contentType))
    ) {
      return reserveResponse(response.status);
    }

    // 8. Require a complete PDF and usable AR-13 text when the connector opts in.
    const invalidPdf =
      input.requireGuidePdf &&
      (response.status === 206 || !hasCompletePdfEnvelope(bytes));
    const fingerprints = invalidPdf
      ? null
      : await computeFingerprints(
          { bytes, contentType, url: currentUrl.href },
          normalizer,
        );
    if (
      !fingerprints ||
      (input.requireGuidePdf &&
        fingerprints.normalizerVersion === RAW_BYTES_NORMALIZER_VERSION)
    ) {
      await insertAttempt(db, {
        sourceId: src.id,
        targetUrl: attemptUrl(currentUrl),
        host: finalHost,
        outcome: "failed",
        httpStatus: response.status,
        attemptNumber: attempt,
        errorCode: "INVALID_GUIDE_PDF",
        durationMs: now() - attemptStart,
      });
      return emptyResult("failed", attempt, response.status);
    }

    // A page without the guide, such as a maintenance notice, must not take the
    // place of a reading that had it.
    if (
      normalizer.version !== RAW_BYTES_NORMALIZER_VERSION &&
      latest?.normalizerVersion &&
      latest.normalizerVersion !== RAW_BYTES_NORMALIZER_VERSION &&
      fingerprints.normalizerVersion === RAW_BYTES_NORMALIZER_VERSION
    ) {
      await insertAttempt(db, {
        sourceId: src.id,
        targetUrl: attemptUrl(currentUrl),
        host: finalHost,
        outcome: "failed",
        httpStatus: response.status,
        attemptNumber: attempt,
        errorCode: "GUIDE_TEXT_MISSING",
        durationMs: now() - attemptStart,
      });
      return emptyResult("failed", attempt, response.status);
    }

    // The last reading may come from an earlier version of the connector. Its
    // original, read again now, says whether the guide itself has changed.
    const sameTextToday =
      latest !== null &&
      latest.normalizedTextSha256 !== fingerprints.normalizedTextSha256 &&
      latest.normalizerVersion !== normalizer.version &&
      latest.normalizerVersion !== null &&
      // It had no guide text yet: this is its first real reading.
      latest.normalizerVersion !== RAW_BYTES_NORMALIZER_VERSION &&
      !isPartialNormalizer(latest.normalizerVersion) &&
      fingerprints.normalizerVersion === normalizer.version &&
      (await currentTextOfOriginal(db, files, latest, normalizer)) ===
        fingerprints.normalizedTextSha256;

    if (
      latest &&
      (sameTextToday ||
        latest.normalizedTextSha256 === fingerprints.normalizedTextSha256)
    ) {
      // The visible text may be identical because a private boundary
      // obscured the changed passage. Record the uncertainty without
      // claiming freshness or keeping another copy of the same projection.
      if (
        !sameTextToday &&
        (isPartialNormalizer(fingerprints.normalizerVersion) ||
          isPartialNormalizer(latest.normalizerVersion) ||
          (normalizer.normalizeForCapture &&
            latest.normalizerVersion !== normalizer.version &&
            latest.fileSha256 !== fingerprints.fileSha256 &&
            (await currentTextOfOriginal(db, files, latest, normalizer)) !==
              latest.normalizedTextSha256))
      ) {
        await insertAttempt(db, {
          sourceId: src.id,
          targetUrl: attemptUrl(currentUrl),
          host: finalHost,
          outcome: "failed",
          httpStatus: response.status,
          attemptNumber: attempt,
          errorCode: "GUIDE_TEXT_INDETERMINATE",
          durationMs: now() - attemptStart,
        });
        return emptyResult("failed", attempt, response.status);
      }
      await insertAttempt(db, {
        sourceId: src.id,
        targetUrl: attemptUrl(currentUrl),
        host: finalHost,
        outcome: "unchanged",
        httpStatus: response.status,
        attemptNumber: attempt,
        captureId: latest.id,
        durationMs: now() - attemptStart,
      });
      return {
        outcome: "unchanged",
        captureId: latest.id,
        storedNewCapture: false,
        httpStatus: response.status,
        attempts: attempt,
        fileKey:
          latest.fileSha256 === fingerprints.fileSha256 ? latest.fileKey : null,
        fileSha256: fingerprints.fileSha256,
        normalizedTextSha256: fingerprints.normalizedTextSha256,
        normalizerVersion: fingerprints.normalizerVersion,
        retainedOriginal: {
          fileKey: latest.fileKey,
          fileSha256: latest.fileSha256,
          normalizerVersion: latest.normalizerVersion,
        },
      };
    }

    // 9. Store bytes in the dedicated captures/ space and insert append-only capture.
    const fileKey = `captures/${fingerprints.fileSha256}`;
    const etag = response.headers.get("etag");
    const lastModified = response.headers.get("last-modified");

    const created = await db.transaction(async (tx) => {
      // Take the source FK lock before the original, in recovery lock order.
      await tx
        .select({ id: source.id })
        .from(source)
        .where(eq(source.id, src.id))
        .for("key share");
      await lockCaptureOriginal(tx, fileKey);
      const storedKey = await files.put(bytes, { space: "captures" });
      if (storedKey !== fileKey)
        throw new Error("stored original key mismatch");

      const [row] = await tx
        .insert(capture)
        .values({
          sourceId: src.id,
          sourceUrl: targetUrl,
          status: "downloaded",
          httpStatus: response.status,
          contentType,
          fileSha256: fingerprints.fileSha256,
          fileSizeBytes: bytes.byteLength,
          fileKey,
          normalizedTextSha256: fingerprints.normalizedTextSha256,
          normalizerVersion: fingerprints.normalizerVersion,
          etag,
          lastModified,
        })
        .returning();
      if (!row) throw new Error("capture insert returned no row");

      await tx.insert(fetchAttempt).values({
        // The queue's database-generated UUID identifies this successful
        // attempt even if the worker exits before it can enqueue extraction.
        id: input[recoveryJobId],
        sourceId: src.id,
        targetUrl: attemptUrl(currentUrl),
        host: finalHost,
        outcome: "downloaded",
        httpStatus: response.status,
        attemptNumber: attempt,
        captureId: row.id,
        durationMs: Math.max(0, Math.round(now() - attemptStart)),
      });

      await recordAuditEvent(
        {
          actorUserId: null,
          action: "source.capture_created",
          subjectType: "capture",
          subjectId: row.id,
          metadata: {
            sourceId: src.id,
            status: "downloaded",
          },
        },
        tx,
      );

      return row;
    });

    return {
      outcome: "downloaded",
      captureId: created.id,
      storedNewCapture: true,
      httpStatus: response.status,
      attempts: attempt,
      fileKey,
      fileSha256: fingerprints.fileSha256,
      normalizedTextSha256: fingerprints.normalizedTextSha256,
      normalizerVersion: fingerprints.normalizerVersion,
    };
  }

  throw new Error("unreachable fetch retry state");
}
