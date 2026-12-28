const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function hostOf(origin: string): string | null {
  try {
    return new URL(origin).host;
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
 * then `Origin` must name the host of the request, as Next.js requires of
 * server actions.
 *
 * Without either header the request is let through: every supported browser
 * sends `Origin` when it writes, so this is not a page acting with someone
 * else's cookie but a client that already holds its own (tests, scripts).
 */
export function isForeignWrite(method: string, headers: Headers): boolean {
  if (SAFE_METHODS.has(method)) return false;
  const site = headers.get("sec-fetch-site");
  if (site) return site !== "same-origin" && site !== "none";
  const origin = headers.get("origin");
  if (origin === null) return false;
  const host = hostOf(origin);
  return (
    host === null ||
    (host !== headers.get("host") && host !== headers.get("x-forwarded-host"))
  );
}
