import { isIP } from "node:net";
import { MAX_FILE_BYTES } from "@ea/files";
import { Agent, buildConnector, Dispatcher1Wrapper } from "undici";
import { DEFAULT_MIN_INTERVAL_MS, HostRateLimiter } from "./rate-limiter.ts";
import {
  type CachedRobotsEntry,
  DEFAULT_BOT_NAME,
  DEFAULT_USER_AGENT,
  evaluateRobots,
  isSoft404RobotsResponse,
  parseRobotsTxt,
  RobotsCache,
} from "./robots.ts";
import { hasTdmReservationHeader, hasTdmReservationMeta } from "./tdm.ts";
import {
  assertHttpUrl,
  BlockedFetchHostError,
  createPinnedLookup,
  type DnsLookupFn,
  isHostBlocked,
  normalizeHostname,
  resolveSafeFetchTarget,
  UnsafeFetchTargetError,
  type UrlSafetyOptions,
  type ValidatedFetchTarget,
} from "./url-safety.ts";

export type FetchLike = typeof fetch;
export type SleepFn = (ms: number) => Promise<void>;

export type HttpRequestPolicy = {
  allowsTarget: (url: URL) => boolean;
  attemptUrl: (url: URL) => string;
  prioritizeTdmHeader: boolean;
};

export class HttpTargetOutOfScopeError extends Error {
  override name = "HttpTargetOutOfScopeError";
}

export function classifyTargetError(err: unknown, isRedirect: boolean): string {
  if (err instanceof BlockedFetchHostError) return "BLOCKED_HOST";
  if (err instanceof HttpTargetOutOfScopeError) return "OUT_OF_SCOPE";
  if (isRedirect) return "UNSAFE_REDIRECT";
  if (err instanceof UnsafeFetchTargetError) return "UNSAFE_TARGET";
  return "INVALID_TARGET";
}

export async function resolvePoliteHttpTarget(
  url: URL,
  options: UrlSafetyOptions & {
    lookupAddresses?: DnsLookupFn;
    requestPolicy?: HttpRequestPolicy;
  },
): Promise<ValidatedFetchTarget> {
  if (
    options.requestPolicy &&
    !options.requestPolicy.allowsTarget(url) &&
    !isHostBlocked(url.hostname, options.blockedHosts)
  ) {
    throw new HttpTargetOutOfScopeError();
  }
  return resolveSafeFetchTarget(url, options);
}

export async function assertPoliteHttpTarget(
  url: URL,
  options: UrlSafetyOptions & {
    lookupAddresses?: DnsLookupFn;
    requestPolicy?: HttpRequestPolicy;
  },
): Promise<void> {
  await resolvePoliteHttpTarget(url, options);
}

export type ConnectorBuilder = (
  options?: buildConnector.BuildOptions,
) => buildConnector.connector;

function validateConnectOptions(
  target: ValidatedFetchTarget,
  isIpLiteral: boolean,
  opts: buildConnector.Options,
): UnsafeFetchTargetError | null {
  if (opts.socketPath || opts.httpSocket) {
    return new UnsafeFetchTargetError(
      "only new direct connections are allowed",
    );
  }
  if (opts.protocol !== target.protocol) {
    return new UnsafeFetchTargetError("fetch transport protocol mismatch");
  }
  if (normalizeHostname(opts.hostname) !== target.hostname) {
    return new UnsafeFetchTargetError("fetch transport hostname mismatch");
  }
  const requestedPort = opts.port
    ? String(opts.port)
    : opts.protocol === "https:"
      ? "443"
      : "80";
  if (requestedPort !== target.port) {
    return new UnsafeFetchTargetError("fetch transport port mismatch");
  }
  if (target.protocol !== "https:") return null;
  if (isIpLiteral) {
    return opts.servername
      ? new UnsafeFetchTargetError(
          "unexpected TLS servername for IP literal target",
        )
      : null;
  }
  if (
    opts.servername &&
    normalizeHostname(opts.servername) !== target.hostname
  ) {
    return new UnsafeFetchTargetError("TLS servername mismatch");
  }
  return null;
}

/**
 * Wraps undici's connector so every socket for `target` binds exclusively to
 * the validated protocol, hostname, port, verified TLS identity and pinned IP
 * address(es).
 */
export function createValidatedConnector(
  target: ValidatedFetchTarget,
  connectorBuilder: ConnectorBuilder = buildConnector,
): buildConnector.connector {
  const connectorOptions: buildConnector.BuildOptions = {
    // Node 24 fetch uses the HTTP/1.1 dispatcher compatibility API.
    allowH2: false,
    rejectUnauthorized: true,
    ...(target.addresses !== null
      ? { lookup: createPinnedLookup(target) }
      : {}),
  };
  const baseConnector = connectorBuilder(connectorOptions);
  const isIpLiteral = isIP(target.hostname) !== 0;

  return (opts, callback) => {
    const mismatch = validateConnectOptions(target, isIpLiteral, opts);
    if (mismatch) {
      callback(mismatch, null);
      return;
    }
    const connectOpts =
      target.protocol === "https:" && !isIpLiteral
        ? { ...opts, servername: target.hostname }
        : opts;
    baseConnector(connectOpts, callback);
  };
}

export function createValidatedDispatcher(
  target: ValidatedFetchTarget,
  connectorBuilder: ConnectorBuilder = buildConnector,
): Agent {
  return new Agent({
    allowH2: false,
    connections: 1,
    keepAliveTimeout: 10,
    keepAliveMaxTimeout: 10,
    connect: createValidatedConnector(target, connectorBuilder),
  });
}

export async function fetchWithValidatedTarget(
  fetchFn: FetchLike,
  target: ValidatedFetchTarget,
  init: RequestInit,
): Promise<Response> {
  const dispatcher = createValidatedDispatcher(target);
  try {
    const requestInit = {
      ...init,
      redirect: "manual" as const,
      // Node 24 fetch uses v1 handlers. Adapt this request only, keeping the pinned connector.
      dispatcher: new Dispatcher1Wrapper(dispatcher),
    };
    return await fetchFn(target.url.href, requestInit);
  } finally {
    void dispatcher.close().catch(() => {});
  }
}

export const DEFAULT_MAX_REDIRECTS = 5;
export const DEFAULT_ROBOTS_TIMEOUT_MS = 15_000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const MAX_ROBOTS_BYTES = 500 * 1024;
export const MAX_RETRY_AFTER_MS = 60_000;

export const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
export const REDIRECT_TO_GET_STATUSES = new Set([301, 302, 303]);

export const defaultSleep: SleepFn = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export const defaultRobotsCache = new RobotsCache();
export const defaultRateLimiter = new HostRateLimiter();

export class ResponseTooLargeError extends Error {
  override name = "ResponseTooLargeError";
  constructor() {
    super("response exceeded maximum allowed size");
  }
}

export function cancelBodyQuietly(response: Response): Promise<void> {
  return response.body?.cancel().catch(() => {}) ?? Promise.resolve();
}

export async function readResponseBytesLimited(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const lengthHeader = response.headers.get("content-length");
  if (lengthHeader) {
    const declared = Number(lengthHeader.trim());
    if (Number.isFinite(declared) && declared > maxBytes) {
      await cancelBodyQuietly(response);
      throw new ResponseTooLargeError();
    }
  }

  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw new ResponseTooLargeError();
    }
    return buffer;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new ResponseTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export function parseRetryAfterMs(
  header: string | null,
  nowMs: number,
  maxMs: number,
): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(maxMs, Math.ceil(seconds * 1000));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(maxMs, Math.max(0, dateMs - nowMs));
  }
  return null;
}

export function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

export function isHtmlContentType(contentType: string | null): boolean {
  const normalized = contentType?.toLowerCase() ?? "";
  return normalized.includes("text/html") || normalized.includes("xhtml");
}

/**
 * Extracts `name=value` technical cookie pairs from HTTP `Set-Cookie` headers
 * without logging or persisting their values.
 */
export function extractCookieHeader(headers: Headers): string | null {
  const rawCookies: string[] =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : (() => {
          const single = headers.get("set-cookie");
          return single ? [single] : [];
        })();

  const pairs = new Map<string, string>();
  for (const raw of rawCookies) {
    const firstSegment = raw.split(";", 1)[0]?.trim();
    if (!firstSegment) continue;
    const eq = firstSegment.indexOf("=");
    if (eq <= 0) continue;
    const name = firstSegment.slice(0, eq).trim();
    const value = firstSegment.slice(eq + 1).trim();
    if (!name) continue;
    pairs.set(name, value);
  }

  if (pairs.size === 0) return null;
  return [...pairs.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

/** Merges additional headers safely while enforcing bot User-Agent and same-origin cookie scoping. */
export function buildSafeRequestHeaders(options: {
  userAgent: string;
  extraHeaders?: Record<string, string>;
  method: "GET" | "POST";
  sameOrigin: boolean;
}): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [rawKey, value] of Object.entries(options.extraHeaders ?? {})) {
    const key = rawKey.toLowerCase();
    if (key === "user-agent") continue;
    if (key === "cookie" && !options.sameOrigin) continue;
    if (key === "content-type" && options.method === "GET") continue;
    headers[key] = value;
  }
  headers["user-agent"] = options.userAgent;
  return headers;
}

type RobotsTdmVeto = {
  status: "reserved";
  httpStatus: number;
  url: URL;
};

type RobotsResolutionInput = {
  origin: string;
  minIntervalMs: number;
  userAgent: string;
  fetchFn: FetchLike;
  robotsCache: RobotsCache;
  rateLimiter: HostRateLimiter;
  maxRedirects: number;
  requestPolicy?: HttpRequestPolicy;
  timeoutMs: number;
  allowPrivateAddresses: boolean;
  blockedHosts?: readonly string[];
  lookupAddresses?: DnsLookupFn;
  now: () => number;
};

type RobotsCacheHop = {
  url: string;
  reservedStatus: number | null;
};

const robotsCacheProvenance = new WeakMap<
  CachedRobotsEntry,
  { origin: string; userAgent: string; hops: readonly RobotsCacheHop[] }
>();

async function resolveRobotsUrl(
  url: URL,
  input: RobotsResolutionInput,
): Promise<ValidatedFetchTarget | null> {
  if (
    input.requestPolicy &&
    (url.origin !== input.origin ||
      (url.pathname !== "/robots.txt" &&
        !input.requestPolicy.allowsTarget(url)))
  ) {
    return null;
  }
  try {
    return await resolveSafeFetchTarget(url, input);
  } catch {
    return null;
  }
}

async function reuseRobotsEntry(
  entry: CachedRobotsEntry,
  input: RobotsResolutionInput,
): Promise<CachedRobotsEntry | RobotsTdmVeto | null> {
  const provenance = robotsCacheProvenance.get(entry);
  if (
    !provenance ||
    provenance.origin !== input.origin ||
    provenance.userAgent !== input.userAgent
  ) {
    return null;
  }

  for (const [index, hop] of provenance.hops.entries()) {
    if (index > input.maxRedirects) return null;
    const url = new URL(hop.url);
    if (!(await resolveRobotsUrl(url, input))) return null;
    if (
      input.requestPolicy?.prioritizeTdmHeader &&
      hop.reservedStatus !== null
    ) {
      return { status: "reserved", httpStatus: hop.reservedStatus, url };
    }
  }
  return entry;
}

export async function resolveRobots(
  input: RobotsResolutionInput,
): Promise<CachedRobotsEntry | RobotsTdmVeto> {
  const cached = input.robotsCache.get(input.origin);
  if (cached) {
    const reusable = await reuseRobotsEntry(cached, input);
    if (reusable && input.robotsCache.get(input.origin) === cached) {
      return reusable;
    }
  }

  // A refused route may still be reusable by another consumer of this origin.
  // Leave the cached entry in place until a fresh request can replace it.
  const hops: RobotsCacheHop[] = [];
  const cacheEntry = (entry: CachedRobotsEntry) => {
    robotsCacheProvenance.set(entry, {
      origin: input.origin,
      userAgent: input.userAgent,
      hops,
    });
    input.robotsCache.set(input.origin, entry);
    return entry;
  };

  const checkedAt = new Date(input.now());
  const errorEntry = (): CachedRobotsEntry => ({
    status: "error",
    parsed: null,
    rawRules: null,
    checkedAt,
  });

  let currentUrl = new URL(`${input.origin}/robots.txt`);

  for (let hop = 0; hop <= input.maxRedirects; hop++) {
    const validatedTarget = await resolveRobotsUrl(currentUrl, input);
    if (!validatedTarget) {
      // Do not cache transient or unsafe resolutions for the full TTL.
      return errorEntry();
    }

    let response: Response;
    try {
      response = await input.rateLimiter.request(
        currentUrl.host,
        input.minIntervalMs,
        () =>
          fetchWithValidatedTarget(input.fetchFn, validatedTarget, {
            method: "GET",
            headers: { "user-agent": input.userAgent },
            signal: AbortSignal.timeout(input.timeoutMs),
          }),
      );
    } catch {
      return errorEntry();
    }

    const reservedStatus = hasTdmReservationHeader(response.headers)
      ? response.status
      : null;
    hops.push({ url: currentUrl.href, reservedStatus });
    if (input.requestPolicy?.prioritizeTdmHeader && reservedStatus !== null) {
      await cancelBodyQuietly(response);
      return {
        status: "reserved",
        httpStatus: reservedStatus,
        url: currentUrl,
      };
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      await cancelBodyQuietly(response);
      const location = response.headers.get("location");
      if (!location || hop >= input.maxRedirects) {
        return errorEntry();
      }
      try {
        currentUrl = new URL(location, currentUrl);
      } catch {
        return errorEntry();
      }
      continue;
    }

    if (response.status === 401 || response.status === 403) {
      await cancelBodyQuietly(response);
      const entry: CachedRobotsEntry = {
        status: "disallowed",
        parsed: null,
        rawRules: null,
        checkedAt,
      };
      return cacheEntry(entry);
    }

    if (response.status === 404 || response.status === 410) {
      await cancelBodyQuietly(response);
      const entry: CachedRobotsEntry = {
        status: "missing",
        parsed: null,
        rawRules: null,
        checkedAt,
      };
      return cacheEntry(entry);
    }

    // Fail closed on 429, unexpected 4xx, 5xx or non-200 2xx; never cache 24 h.
    if (response.status !== 200) {
      await cancelBodyQuietly(response);
      return errorEntry();
    }

    let rawBytes: Uint8Array;
    try {
      rawBytes = await readResponseBytesLimited(response, MAX_ROBOTS_BYTES);
    } catch {
      return errorEntry();
    }

    const body = new TextDecoder().decode(rawBytes);
    if (
      isSoft404RobotsResponse({
        status: response.status,
        finalUrl: currentUrl.href,
        contentType: response.headers.get("content-type"),
        body,
      })
    ) {
      const entry: CachedRobotsEntry = {
        status: "missing",
        parsed: null,
        rawRules: null,
        checkedAt,
      };
      return cacheEntry(entry);
    }

    const entry: CachedRobotsEntry = {
      status: "parsed",
      parsed: parseRobotsTxt(body),
      rawRules: body,
      checkedAt,
    };
    return cacheEntry(entry);
  }

  return errorEntry();
}

export type EvaluatedRobotsCheck =
  | { kind: "error"; entry: CachedRobotsEntry }
  | { kind: "reserved"; httpStatus: number; url: URL }
  | {
      kind: "evaluated";
      entry: CachedRobotsEntry;
      allowed: boolean;
      crawlDelaySeconds: number | null;
      persistedStatus: "allowed" | "disallowed" | "missing";
    };

export async function evaluateRobotsForUrl(input: {
  url: URL;
  minIntervalMs: number;
  userAgent: string;
  botName: string;
  fetchFn: FetchLike;
  robotsCache: RobotsCache;
  rateLimiter: HostRateLimiter;
  maxRedirects: number;
  requestPolicy?: HttpRequestPolicy;
  timeoutMs: number;
  allowPrivateAddresses: boolean;
  blockedHosts?: readonly string[];
  lookupAddresses?: DnsLookupFn;
  now: () => number;
}): Promise<EvaluatedRobotsCheck> {
  const entry = await resolveRobots({
    origin: input.url.origin,
    minIntervalMs: input.minIntervalMs,
    userAgent: input.userAgent,
    fetchFn: input.fetchFn,
    robotsCache: input.robotsCache,
    rateLimiter: input.rateLimiter,
    maxRedirects: input.maxRedirects,
    requestPolicy: input.requestPolicy,
    timeoutMs: input.timeoutMs,
    allowPrivateAddresses: input.allowPrivateAddresses,
    blockedHosts: input.blockedHosts,
    lookupAddresses: input.lookupAddresses,
    now: input.now,
  });

  if (entry.status === "error") {
    return { kind: "error", entry };
  }
  if (entry.status === "reserved") {
    return { kind: "reserved", httpStatus: entry.httpStatus, url: entry.url };
  }

  const pathAndQuery = `${input.url.pathname}${input.url.search}`;
  const evaluation =
    entry.status === "disallowed"
      ? { allowed: false, crawlDelaySeconds: null }
      : entry.status === "parsed" && entry.parsed
        ? evaluateRobots(entry.parsed, pathAndQuery, input.botName)
        : { allowed: true, crawlDelaySeconds: null };

  const persistedStatus = !evaluation.allowed
    ? "disallowed"
    : entry.status === "parsed"
      ? "allowed"
      : "missing";

  return {
    kind: "evaluated",
    entry,
    allowed: evaluation.allowed,
    crawlDelaySeconds: evaluation.crawlDelaySeconds,
    persistedStatus,
  };
}

export type PoliteHttpOptions = {
  fetchFn?: FetchLike;
  robotsCache?: RobotsCache;
  rateLimiter?: HostRateLimiter;
  lookupAddresses?: DnsLookupFn;
  userAgent?: string;
  botName?: string;
  minIntervalSeconds?: number;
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

export type PoliteHttpRequestInput = PoliteHttpOptions & {
  url: string;
  method?: "GET" | "POST";
  body?: string;
  headers?: Record<string, string>;
  requestPolicy?: HttpRequestPolicy;
};

export type PoliteHttpResult =
  | {
      outcome: "ok";
      httpStatus: number;
      finalUrl: string;
      headers: Headers;
      contentType: string | null;
      bytes: Uint8Array;
      attempts: number;
    }
  | {
      outcome: "robots_disallowed";
      httpStatus: number | null;
      errorCode: "ROBOTS_DISALLOWED";
    }
  | {
      outcome: "reserved";
      httpStatus: number | null;
      errorCode: "TDM_RESERVED";
      finalUrl?: string;
      attempts?: number;
    }
  | {
      outcome: "failed";
      httpStatus: number | null;
      errorCode: string;
      attempts?: number;
    };

/**
 * Executes a single respectful HTTP request (used by connector discovery and
 * session bootstrap steps) with the exact same safeguards as `fetchSource`:
 * SSRF validation, fail-closed `robots.txt` check, per-host rate limiting,
 * bot `User-Agent`, manual redirect re-validation, capped retries, streaming
 * byte cap and TDM reservation enforcement.
 */
export async function politeHttpRequest(
  input: PoliteHttpRequestInput,
): Promise<PoliteHttpResult> {
  const fetchFn = input.fetchFn ?? fetch;
  const robotsCache = input.robotsCache ?? defaultRobotsCache;
  const rateLimiter = input.rateLimiter ?? defaultRateLimiter;
  const userAgent = input.userAgent ?? DEFAULT_USER_AGENT;
  const botName = input.botName ?? DEFAULT_BOT_NAME;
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
  const method = input.method ?? "GET";
  const requestPolicy = input.requestPolicy;

  const parsedUrl = assertHttpUrl(input.url, { allowPrivateAddresses });

  let initialTarget: ValidatedFetchTarget;
  try {
    initialTarget = await resolvePoliteHttpTarget(parsedUrl, {
      allowPrivateAddresses,
      blockedHosts,
      lookupAddresses: input.lookupAddresses,
      requestPolicy,
    });
  } catch (err) {
    return {
      outcome: "failed",
      httpStatus: null,
      errorCode: classifyTargetError(err, false),
    };
  }

  const baseIntervalMs = Math.max(
    DEFAULT_MIN_INTERVAL_MS,
    (input.minIntervalSeconds ?? 5) * 1000,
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
    return reservedResponse(
      initialRobots.httpStatus,
      initialRobots.url,
      1,
      requestPolicy,
    );
  }
  if (initialRobots.kind === "error") {
    return {
      outcome: "failed",
      httpStatus: null,
      errorCode: "ROBOTS_UNAVAILABLE",
    };
  }
  if (!initialRobots.allowed) {
    return {
      outcome: "robots_disallowed",
      httpStatus: null,
      errorCode: "ROBOTS_DISALLOWED",
    };
  }

  const initialIntervalMs = Math.max(
    baseIntervalMs,
    (initialRobots.crawlDelaySeconds ?? 0) * 1000,
  );

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let currentUrl = parsedUrl;
    let currentMethod: "GET" | "POST" = method;
    let currentBody = method === "POST" ? input.body : undefined;
    let currentIntervalMs = initialIntervalMs;
    let response: Response | null = null;
    let abortResult: PoliteHttpResult | null = null;
    let networkFailed = false;

    for (let hop = 0; hop <= maxRedirects; hop++) {
      let hopTarget: ValidatedFetchTarget;
      if (hop === 0 && attempt === 1) {
        hopTarget = initialTarget;
      } else {
        try {
          hopTarget = await resolvePoliteHttpTarget(currentUrl, {
            allowPrivateAddresses,
            blockedHosts,
            lookupAddresses: input.lookupAddresses,
            requestPolicy,
          });
        } catch (err) {
          abortResult = {
            outcome: "failed",
            httpStatus: null,
            errorCode: classifyTargetError(err, hop > 0),
            ...(requestPolicy && { attempts: attempt }),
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
          return reservedResponse(
            hopRobots.httpStatus,
            hopRobots.url,
            attempt,
            requestPolicy,
          );
        }
        if (hopRobots.kind === "error") {
          abortResult = {
            outcome: "failed",
            httpStatus: null,
            errorCode: "ROBOTS_UNAVAILABLE",
          };
          break;
        }
        if (!hopRobots.allowed) {
          abortResult = {
            outcome: "robots_disallowed",
            httpStatus: null,
            errorCode: "ROBOTS_DISALLOWED",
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
        extraHeaders: input.headers,
        method: currentMethod,
        sameOrigin,
      });

      let hopResponse: Response;
      try {
        hopResponse = await rateLimiter.request(
          currentUrl.host,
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
        return reservedResponse(
          hopResponse.status,
          currentUrl,
          attempt,
          requestPolicy,
        );
      }

      if (REDIRECT_STATUSES.has(hopResponse.status)) {
        await cancelBodyQuietly(hopResponse);
        const location = hopResponse.headers.get("location");
        if (!location) {
          abortResult = {
            outcome: "failed",
            httpStatus: hopResponse.status,
            errorCode: "REDIRECT_MISSING_LOCATION",
          };
          break;
        }
        if (hop >= maxRedirects) {
          abortResult = {
            outcome: "failed",
            httpStatus: hopResponse.status,
            errorCode: "TOO_MANY_REDIRECTS",
          };
          break;
        }
        try {
          currentUrl = new URL(location, currentUrl);
        } catch {
          abortResult = {
            outcome: "failed",
            httpStatus: hopResponse.status,
            errorCode: "INVALID_REDIRECT_URL",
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

    if (abortResult) return abortResult;

    if (networkFailed || !response) {
      if (attempt < maxAttempts) {
        await sleep(
          Math.min(maxRetryAfterMs, baseBackoffMs * 2 ** (attempt - 1)),
        );
        continue;
      }
      return {
        outcome: "failed",
        httpStatus: null,
        errorCode: "NETWORK_ERROR",
      };
    }

    if (isRetryableStatus(response.status)) {
      await cancelBodyQuietly(response);
      if (attempt < maxAttempts) {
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
      return {
        outcome: "failed",
        httpStatus: response.status,
        errorCode: `HTTP_${response.status}`,
      };
    }

    if (response.status < 200 || response.status >= 300) {
      await cancelBodyQuietly(response);
      return {
        outcome: "failed",
        httpStatus: response.status,
        errorCode: `HTTP_${response.status}`,
      };
    }

    if (hasTdmReservationHeader(response.headers)) {
      await cancelBodyQuietly(response);
      return reservedResponse(
        response.status,
        currentUrl,
        attempt,
        requestPolicy,
      );
    }

    let bytes: Uint8Array;
    try {
      bytes = await readResponseBytesLimited(response, maxBytes);
    } catch (err) {
      return {
        outcome: "failed",
        httpStatus: response.status,
        errorCode:
          err instanceof ResponseTooLargeError
            ? "RESPONSE_TOO_LARGE"
            : "BODY_READ_ERROR",
      };
    }

    const contentType = response.headers.get("content-type");
    if (
      isHtmlContentType(contentType) &&
      hasTdmReservationMeta(new TextDecoder().decode(bytes))
    ) {
      return reservedResponse(
        response.status,
        currentUrl,
        attempt,
        requestPolicy,
      );
    }

    return {
      outcome: "ok",
      httpStatus: response.status,
      finalUrl: currentUrl.href,
      headers: response.headers,
      contentType,
      bytes,
      attempts: attempt,
    };
  }

  return {
    outcome: "failed",
    httpStatus: null,
    errorCode: "NETWORK_ERROR",
  };
}

function reservedResponse(
  httpStatus: number,
  url: URL,
  attempts: number,
  requestPolicy?: HttpRequestPolicy,
): PoliteHttpResult {
  return {
    outcome: "reserved",
    httpStatus,
    errorCode: "TDM_RESERVED",
    ...(requestPolicy && { finalUrl: url.href, attempts }),
  };
}
