const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function parseOrigin(origin: string): URL | null {
  try {
    return new URL(origin);
  } catch {
    return null; // Includes the opaque origin, sent as "null".
  }
}

/**
 * Whether a request that writes comes from a page of another origin. The
 * session cookie says who the student is, not which page sent the request.
 *
 * `Sec-Fetch-Site` decides when present: the browser sets it, pages cannot
 * change it and it does not depend on what a proxy does to `Host`. Browsers
 * leave it out over plain HTTP outside localhost, and old ones never send it;
 * then `Origin` must be the one of the request: its protocol and its host.
 * `isHttps` says how the browser connected (`isHttpsRequest`).
 */
export function isForeignWrite(
  method: string,
  headers: Headers,
  isHttps: boolean,
): boolean {
  if (SAFE_METHODS.has(method)) return false;
  const site = headers.get("sec-fetch-site");
  if (site) return site !== "same-origin" && site !== "none";
  const origin = headers.get("origin");
  if (origin === null) return false;
  const page = parseOrigin(origin);
  return (
    page === null ||
    page.protocol !== (isHttps ? "https:" : "http:") ||
    (page.host !== headers.get("host") &&
      page.host !== headers.get("x-forwarded-host"))
  );
}
