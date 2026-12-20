import { type NextRequest, NextResponse } from "next/server";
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
    const response = NextResponse.next({
      request: { headers: requestHeaders },
    });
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
