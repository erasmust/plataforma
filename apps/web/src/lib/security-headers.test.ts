import { describe, expect, it } from "vitest";
import {
  buildApiCsp,
  buildDocumentCsp,
  buildSecurityHeaders,
  createCspNonce,
  HSTS_HEADER_VALUE,
  HTTPS_FORWARDED_PROTO_PATTERN,
  isHttpsRequest,
  PERMISSIONS_POLICY_VALUE,
  REFERRER_POLICY_VALUE,
  X_CONTENT_TYPE_OPTIONS_VALUE,
  X_FRAME_OPTIONS_VALUE,
} from "./security-headers.ts";

describe("isHttpsRequest", () => {
  it("detects direct HTTPS and rejects direct HTTP", () => {
    expect(isHttpsRequest({ protocol: "https:" })).toBe(true);
    expect(isHttpsRequest({ protocol: "http:" })).toBe(false);
  });

  it("uses the first hop of x-forwarded-proto when present", () => {
    expect(isHttpsRequest({ protocol: "http:", forwardedProto: "https" })).toBe(
      true,
    );
    expect(
      isHttpsRequest({ protocol: "http:", forwardedProto: "HTTPS, http" }),
    ).toBe(true);
    expect(
      isHttpsRequest({ protocol: "https:", forwardedProto: "http, https" }),
    ).toBe(false);
    expect(isHttpsRequest({ protocol: "https:", forwardedProto: "   " })).toBe(
      true,
    );
  });

  it("matches the static next.config x-forwarded-proto regex consistently", () => {
    const regex = new RegExp(HTTPS_FORWARDED_PROTO_PATTERN);
    expect(regex.test("https")).toBe(true);
    expect(regex.test("https ")).toBe(true);
    expect(regex.test("HTTPS, http")).toBe(true);
    expect(regex.test(" https , http ")).toBe(true);
    expect(regex.test("http")).toBe(false);
    expect(regex.test("http, https")).toBe(false);
  });
});

describe("createCspNonce", () => {
  it("produces fresh 128-bit base64 nonces without whitespace", () => {
    const first = createCspNonce();
    const second = createCspNonce();
    expect(first).not.toBe(second);
    expect(Buffer.from(first, "base64").byteLength).toBe(16);
    expect(first).not.toMatch(/\s/);
  });
});

describe("buildDocumentCsp", () => {
  it("builds a strict nonce-based CSP for production HTTP without unsafe-eval or upgrade-insecure-requests", () => {
    const csp = buildDocumentCsp({
      nonce: "abc123==",
      isDev: false,
      isHttps: false,
    });
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'nonce-abc123=='");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("img-src 'self' data:");
    expect(csp).toContain("font-src 'self'");
    expect(csp).toContain("media-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("adds unsafe-eval only in development mode", () => {
    const csp = buildDocumentCsp({
      nonce: "devnonce==",
      isDev: true,
      isHttps: false,
    });
    expect(csp).toContain("script-src 'self' 'nonce-devnonce==' 'unsafe-eval'");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("adds upgrade-insecure-requests only for HTTPS requests", () => {
    const csp = buildDocumentCsp({
      nonce: "tlsnonce==",
      isDev: false,
      isHttps: true,
    });
    expect(csp).toContain("upgrade-insecure-requests");
  });
});

describe("buildApiCsp", () => {
  it("locks down API responses and adds upgrade-insecure-requests only for HTTPS", () => {
    const httpCsp = buildApiCsp({ isHttps: false });
    expect(httpCsp).toBe(
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );

    const httpsCsp = buildApiCsp({ isHttps: true });
    expect(httpsCsp).toBe(
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; upgrade-insecure-requests",
    );
  });
});

describe("buildSecurityHeaders", () => {
  it("omits HSTS over HTTP and includes it over HTTPS", () => {
    const httpHeaders = buildSecurityHeaders({
      kind: "document",
      nonce: "n1",
      isDev: false,
      isHttps: false,
    });
    expect(httpHeaders["X-Content-Type-Options"]).toBe(
      X_CONTENT_TYPE_OPTIONS_VALUE,
    );
    expect(httpHeaders["X-Frame-Options"]).toBe(X_FRAME_OPTIONS_VALUE);
    expect(httpHeaders["Referrer-Policy"]).toBe(REFERRER_POLICY_VALUE);
    expect(httpHeaders["Permissions-Policy"]).toBe(PERMISSIONS_POLICY_VALUE);
    expect(httpHeaders["Strict-Transport-Security"]).toBeUndefined();

    const httpsHeaders = buildSecurityHeaders({
      kind: "api",
      isHttps: true,
    });
    expect(httpsHeaders["Strict-Transport-Security"]).toBe(HSTS_HEADER_VALUE);
    expect(httpsHeaders["Content-Security-Policy"]).toContain(
      "default-src 'none'",
    );
  });
});
