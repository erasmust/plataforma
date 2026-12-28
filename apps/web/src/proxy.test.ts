import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import {
  HSTS_HEADER_VALUE,
  PERMISSIONS_POLICY_VALUE,
  REFERRER_POLICY_VALUE,
  X_CONTENT_TYPE_OPTIONS_VALUE,
  X_FRAME_OPTIONS_VALUE,
  X_NONCE_HEADER,
} from "./lib/security-headers.ts";
import { proxy } from "./proxy.ts";

describe("web security headers proxy", () => {
  it("sets a fresh CSP nonce on document routes, ignores client x-nonce, and omits HSTS over HTTP", () => {
    const req = new NextRequest("http://localhost:3100/entrar", {
      headers: { [X_NONCE_HEADER]: "forged-client-nonce" },
    });
    const res = proxy(req);

    const csp = res.headers.get("content-security-policy") ?? "";
    const match = csp.match(/'nonce-([^']+)'/);
    expect(match).not.toBeNull();
    const nonce = match?.[1] ?? "";
    expect(nonce).not.toBe("forged-client-nonce");

    // Forwarded to Next.js / Server Components, never exposed to the browser.
    expect(res.headers.get(`x-middleware-request-${X_NONCE_HEADER}`)).toBe(
      nonce,
    );
    expect(res.headers.get(X_NONCE_HEADER)).toBeNull();
    expect(res.headers.get("x-content-type-options")).toBe(
      X_CONTENT_TYPE_OPTIONS_VALUE,
    );
    expect(res.headers.get("x-frame-options")).toBe(X_FRAME_OPTIONS_VALUE);
    expect(res.headers.get("referrer-policy")).toBe(REFERRER_POLICY_VALUE);
    expect(res.headers.get("permissions-policy")).toBe(
      PERMISSIONS_POLICY_VALUE,
    );
    expect(res.headers.get("strict-transport-security")).toBeNull();
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("enables HSTS and upgrade-insecure-requests for direct and forwarded HTTPS document requests", () => {
    const directHttps = proxy(new NextRequest("https://example.test/"));
    expect(directHttps.headers.get("strict-transport-security")).toBe(
      HSTS_HEADER_VALUE,
    );
    expect(directHttps.headers.get("content-security-policy")).toContain(
      "upgrade-insecure-requests",
    );

    const proxiedHttps = proxy(
      new NextRequest("http://localhost:3100/catalogo", {
        headers: { "x-forwarded-proto": "https" },
      }),
    );
    expect(proxiedHttps.headers.get("strict-transport-security")).toBe(
      HSTS_HEADER_VALUE,
    );
    expect(proxiedHttps.headers.get("content-security-policy")).toContain(
      "upgrade-insecure-requests",
    );
  });

  it("applies strict non-HTML CSP to API routes and strips any client x-nonce", () => {
    const httpApi = proxy(
      new NextRequest("http://localhost:3100/api/health", {
        headers: { [X_NONCE_HEADER]: "forged" },
      }),
    );
    expect(httpApi.headers.get("content-security-policy")).toBe(
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    expect(httpApi.headers.get(`x-middleware-request-${X_NONCE_HEADER}`)).toBe(
      null,
    );
    expect(httpApi.headers.get("x-content-type-options")).toBe("nosniff");
    expect(httpApi.headers.get("x-frame-options")).toBe("DENY");
    expect(httpApi.headers.get("referrer-policy")).toBe("same-origin");
    expect(httpApi.headers.get("strict-transport-security")).toBeNull();

    const httpsApi = proxy(
      new NextRequest("http://localhost:3100/api/auth/get-session", {
        headers: { "x-forwarded-proto": "https" },
      }),
    );
    expect(httpsApi.headers.get("strict-transport-security")).toBe(
      HSTS_HEADER_VALUE,
    );
    expect(httpsApi.headers.get("content-security-policy")).toContain(
      "upgrade-insecure-requests",
    );
  });

  it("rejects writes to our API from another origin and keeps the API headers", async () => {
    const send = (path: string, method: string, origin?: string) =>
      proxy(
        new NextRequest(`https://ea.example.test${path}`, {
          method,
          headers: { host: "ea.example.test", ...(origin && { origin }) },
        }),
      );
    const other = "https://other.example.test";
    const visit = "/api/estudiante/inicio/visita";

    const rejected = send(visit, "POST", other);
    expect(rejected.status).toBe(403);
    expect(await rejected.json()).toEqual({ error: "forbidden" });
    expect(rejected.headers.get("cache-control")).toBe("private, no-store");
    expect(rejected.headers.get("content-security-policy")).toContain(
      "default-src 'none'",
    );

    expect(send(visit, "POST", "https://ea.example.test").status).toBe(200);
    expect(send(visit, "POST").status).toBe(200);
    expect(send(visit, "GET", other).status).toBe(200);
    expect(send(visit, "POST", "http://ea.example.test").status).toBe(403);
    // Better Auth answers for its own routes.
    expect(send("/api/auth/sign-in/email", "POST", other).status).toBe(200);
  });

  it("knows the origin of a write behind the proxy that ends HTTPS", () => {
    const send = (origin: string) =>
      proxy(
        new NextRequest("http://10.0.0.4:3000/api/estudiante/inicio/visita", {
          method: "POST",
          headers: {
            host: "ea.example.test",
            "x-forwarded-proto": "https",
            origin,
          },
        }),
      ).status;
    expect(send("https://ea.example.test")).toBe(200);
    expect(send("http://ea.example.test")).toBe(403);
  });
});
