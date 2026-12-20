/**
 * HTTP protective response headers for the web application (S-20 #334).
 *
 * Trade-offs and boundaries:
 * - `script-src` uses a fresh per-request cryptographic nonce plus `'self'`
 *   (no `'unsafe-inline'`), blocking both cross-origin and unnonced inline
 *   scripts while keeping Next.js dynamic chunks and the pre-paint theme script
 *   working. `'unsafe-eval'` is included only in `NODE_ENV=development` for
 *   Next.js/React development stack reconstruction and HMR.
 * - `style-src` keeps `'unsafe-inline'` alongside `'self'` because React/SVG
 *   components use inline `style` attributes (which cannot carry a CSP nonce);
 *   cross-origin stylesheets are still blocked.
 * - `img-src` allows `'self'` and `data:` so the 2FA TOTP QR code rendered via
 *   `QRCode.toDataURL` works without opening external image origins.
 * - `Referrer-Policy: same-origin` preserves full referrers inside the app
 *   while sending no `Referer` header on cross-origin links (such as external
 *   university guides).
 * - `Strict-Transport-Security` and CSP `upgrade-insecure-requests` are emitted
 *   only when the request arrived over HTTPS (directly or via a TLS-terminating
 *   proxy setting `x-forwarded-proto: https`, as in Azure Container Apps), so
 *   plain HTTP local development and E2E runs are never pinned to HTTPS.
 *   `preload` is intentionally omitted until a dedicated production domain is
 *   adopted (M1/S-13).
 */

export const X_NONCE_HEADER = "x-nonce";

export const X_CONTENT_TYPE_OPTIONS_VALUE = "nosniff";
export const X_FRAME_OPTIONS_VALUE = "DENY";
export const REFERRER_POLICY_VALUE = "same-origin";
export const PERMISSIONS_POLICY_VALUE =
  "camera=(), microphone=(), geolocation=()";
export const HSTS_HEADER_VALUE = "max-age=31536000; includeSubDomains";

/** Regex matching an HTTPS first-hop value in `x-forwarded-proto` (case-insensitive). */
export const HTTPS_FORWARDED_PROTO_PATTERN =
  "^\\s*[Hh][Tt][Tt][Pp][Ss]\\s*(?:,.*)?$";

export const STATIC_SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: X_CONTENT_TYPE_OPTIONS_VALUE },
  { key: "X-Frame-Options", value: X_FRAME_OPTIONS_VALUE },
  { key: "Referrer-Policy", value: REFERRER_POLICY_VALUE },
  { key: "Permissions-Policy", value: PERMISSIONS_POLICY_VALUE },
] as const;

export const STATIC_HSTS_HEADERS = [
  { key: "Strict-Transport-Security", value: HSTS_HEADER_VALUE },
] as const;

export type RequestProtocolInput = {
  protocol: string;
  forwardedProto?: string | null;
};

/**
 * Determines whether the incoming request arrived over HTTPS, checking the
 * first hop of `x-forwarded-proto` when present and falling back to the
 * request URL protocol.
 */
export function isHttpsRequest({
  protocol,
  forwardedProto,
}: RequestProtocolInput): boolean {
  const firstHop = forwardedProto?.split(",")[0]?.trim().toLowerCase();
  if (firstHop) return firstHop === "https";
  return protocol.toLowerCase() === "https:";
}

/** Generates a 128-bit cryptographic base64 nonce suitable for CSP3. */
export function createCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("base64");
}

export type DocumentCspOptions = {
  nonce: string;
  isDev: boolean;
  isHttps: boolean;
};

export function buildDocumentCsp({
  nonce,
  isDev,
  isHttps,
}: DocumentCspOptions): string {
  const scriptSources = ["'self'", `'nonce-${nonce}'`];
  if (isDev) scriptSources.push("'unsafe-eval'");

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSources.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "media-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (isHttps) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

export function buildApiCsp({ isHttps }: { isHttps: boolean }): string {
  const directives = [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ];
  if (isHttps) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

export type SecurityHeadersOptions =
  | {
      kind: "document";
      nonce: string;
      isDev: boolean;
      isHttps: boolean;
    }
  | {
      kind: "api";
      isHttps: boolean;
    };

export type SecurityHeaders = {
  "Content-Security-Policy": string;
  "X-Content-Type-Options": string;
  "X-Frame-Options": string;
  "Referrer-Policy": string;
  "Permissions-Policy": string;
  "Strict-Transport-Security"?: string;
};

export function buildSecurityHeaders(
  options: SecurityHeadersOptions,
): SecurityHeaders {
  const headers: SecurityHeaders = {
    "Content-Security-Policy":
      options.kind === "api"
        ? buildApiCsp({ isHttps: options.isHttps })
        : buildDocumentCsp(options),
    "X-Content-Type-Options": X_CONTENT_TYPE_OPTIONS_VALUE,
    "X-Frame-Options": X_FRAME_OPTIONS_VALUE,
    "Referrer-Policy": REFERRER_POLICY_VALUE,
    "Permissions-Policy": PERMISSIONS_POLICY_VALUE,
  };

  if (options.isHttps) {
    headers["Strict-Transport-Security"] = HSTS_HEADER_VALUE;
  }

  return headers;
}
