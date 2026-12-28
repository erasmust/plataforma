import { type NextRequest, NextResponse } from "next/server";
import { isForeignWrite } from "./lib/request-origin";
import {
  buildSecurityHeaders,
  createCspNonce,
  isHttpsRequest,
  type SecurityHeaders,
  X_NONCE_HEADER,
} from "./lib/security-headers";

function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

/** Better Auth checks the origin of its own routes. */
function isAuthPath(pathname: string): boolean {
  return pathname.startsWith("/api/auth/");
}

function applySecurityHeaders(
  response: NextResponse,
  securityHeaders: SecurityHeaders,
): void {
  for (const [key, value] of Object.entries(securityHeaders)) {
    if (value !== undefined) {
      response.headers.set(key, value);
    }
  }
}

/**
 * Applies per-request HTTP security headers (S-20 #334).
 *
 * Document routes receive a fresh cryptographic CSP nonce forwarded to Next.js
 * and RootLayout via `x-nonce` (never echoed back on the response). API routes
 * receive a strict non-HTML CSP. HSTS and `upgrade-insecure-requests` are added
 * only for HTTPS requests so local HTTP development and tests stay unaffected.
 *
 * Writes to our own API from a page of another origin are rejected here, the
 * one place every route goes through. Next.js does it for server actions.
 */
export function proxy(request: NextRequest): NextResponse {
  const isHttps = isHttpsRequest({
    protocol: request.nextUrl.protocol,
    forwardedProto: request.headers.get("x-forwarded-proto"),
  });

  const requestHeaders = new Headers(request.headers);
  // Never trust a client-supplied nonce.
  requestHeaders.delete(X_NONCE_HEADER);

  if (isApiPath(request.nextUrl.pathname)) {
    const securityHeaders = buildSecurityHeaders({ kind: "api", isHttps });
    const response =
      !isAuthPath(request.nextUrl.pathname) &&
      isForeignWrite(request.method, request.headers, isHttps)
        ? NextResponse.json(
            { error: "forbidden" },
            { status: 403, headers: { "cache-control": "private, no-store" } },
          )
        : NextResponse.next({ request: { headers: requestHeaders } });
    applySecurityHeaders(response, securityHeaders);
    return response;
  }

  const nonce = createCspNonce();
  const securityHeaders = buildSecurityHeaders({
    kind: "document",
    nonce,
    isDev: process.env.NODE_ENV === "development",
    isHttps,
  });

  requestHeaders.set(X_NONCE_HEADER, nonce);
  requestHeaders.set(
    "Content-Security-Policy",
    securityHeaders["Content-Security-Policy"],
  );

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  applySecurityHeaders(response, securityHeaders);
  return response;
}

export const config = {
  matcher: [
    // Run on all pages and API routes; immutable static bundles and public
    // media assets still receive baseline headers from next.config.ts.
    "/((?!_next/static|_next/image|images/|icon\\.svg|favicon\\.ico).*)",
  ],
};
