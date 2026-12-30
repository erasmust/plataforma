import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import { expect, type Page } from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import {
  expectPath,
  newEmail,
  PASSWORD,
  signIn,
  signOut,
  signUpAndVerify,
  test,
} from "./helpers.ts";

// With the worker of the installed app, as in production (M6-40).
test.use({ serviceWorkers: "allow" });

type SyntheticOrigin = {
  origin: string;
  recordedExfilHits: () => number;
  recordedReferers: () => Array<string | null>;
  reset: () => void;
  close: () => Promise<void>;
};

async function startSyntheticOriginServer(): Promise<SyntheticOrigin> {
  let exfilHits = 0;
  const referers: Array<string | null> = [];

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");

    if (url.pathname === "/frameable-control") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(
        "<!doctype html><html><body><h1>Control permitido</h1></body></html>",
      );
      return;
    }

    if (url.pathname === "/frame-host") {
      const target = url.searchParams.get("target") ?? "";
      const escapedTarget = target
        .replaceAll("&", "&amp;")
        .replaceAll('"', "&quot;")
        .replaceAll("<", "&lt;");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html>
<html lang="es">
  <body>
    <h1>Origen externo sintético</h1>
    <iframe id="control-frame" src="/frameable-control"></iframe>
    <iframe id="target-frame" src="${escapedTarget}"></iframe>
  </body>
</html>`,
      );
      return;
    }

    if (url.pathname === "/external.js") {
      res.writeHead(200, {
        "content-type": "application/javascript; charset=utf-8",
      });
      res.end("window.__externalScriptRan = true;");
      return;
    }

    if (url.pathname === "/external.css") {
      res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
      res.end("body { background-color: rgb(255, 0, 255) !important; }");
      return;
    }

    if (url.pathname === "/exfil") {
      exfilHits += 1;
      res.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        // Deliberately permissive CORS so only CSP connect-src can block it.
        "access-control-allow-origin": "*",
      });
      res.end(JSON.stringify({ leaked: true }));
      return;
    }

    if (url.pathname === "/referer-collector") {
      referers.push(req.headers.referer ?? null);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><body><h1>Colector</h1></body></html>");
      return;
    }

    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;

  return {
    origin,
    recordedExfilHits: () => exfilHits,
    recordedReferers: () => [...referers],
    reset() {
      exfilHits = 0;
      referers.length = 0;
    },
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}

type CspViolation = {
  effectiveDirective: string;
  violatedDirective: string;
  blockedURI: string;
};

async function trackRuntimeErrorsAndCsp(page: Page) {
  const cspViolations: CspViolation[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  await page.exposeFunction(
    "__recordCspViolation",
    (violation: CspViolation) => {
      cspViolations.push(violation);
    },
  );

  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const record = (
        window as unknown as {
          __recordCspViolation?: (v: CspViolation) => void;
        }
      ).__recordCspViolation;
      record?.({
        effectiveDirective: event.effectiveDirective,
        violatedDirective: event.violatedDirective,
        blockedURI: event.blockedURI,
      });
    });
  });

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  return { cspViolations, consoleErrors, pageErrors };
}

function extractNonce(cspHeader: string | undefined): string | null {
  if (!cspHeader) return null;
  const match = cspHeader.match(/'nonce-([^']+)'/);
  return match?.[1] ?? null;
}

let synthetic: SyntheticOrigin;

test.beforeAll(async () => {
  synthetic = await startSyntheticOriginServer();
});

test.beforeEach(() => {
  synthetic.reset();
});

test.afterAll(async () => {
  await synthetic?.close();
  await closeJobs();
  await closeDb();
});

test.describe("HTTP security headers (S-20 #334)", () => {
  test("sends protective headers, rotates CSP nonces, and applies HSTS only for HTTPS", async ({
    request,
  }) => {
    const first = await request.get("/");
    expect(first.status()).toBe(200);
    const h1 = first.headers();

    expect(h1["x-content-type-options"]).toBe("nosniff");
    expect(h1["x-frame-options"]).toBe("DENY");
    expect(h1["referrer-policy"]).toBe("same-origin");
    expect(h1["permissions-policy"]).toBe(
      "camera=(), microphone=(), geolocation=()",
    );
    expect(h1["x-powered-by"]).toBeUndefined();
    expect(h1["x-nonce"]).toBeUndefined();

    // Local HTTP must never pin HSTS or upgrade subresources to HTTPS.
    expect(h1["strict-transport-security"]).toBeUndefined();
    const csp1 = h1["content-security-policy"] ?? "";
    expect(csp1).toContain("default-src 'self'");
    expect(csp1).toContain("frame-ancestors 'none'");
    expect(csp1).toContain("object-src 'none'");
    expect(csp1).toContain("base-uri 'self'");
    expect(csp1).toContain("form-action 'self'");
    expect(csp1).not.toContain("upgrade-insecure-requests");
    expect(csp1).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp1).not.toMatch(/script-src[^;]*'unsafe-eval'/);

    const nonce1 = extractNonce(csp1);
    expect(nonce1).not.toBeNull();
    expect((nonce1 ?? "").length).toBeGreaterThanOrEqual(16);

    const second = await request.get("/");
    expect(second.status()).toBe(200);
    const nonce2 = extractNonce(second.headers()["content-security-policy"]);
    expect(nonce2).not.toBeNull();
    expect(nonce2).not.toBe(nonce1);

    // API responses get strict non-HTML CSP and nosniff, without HSTS on HTTP.
    const apiHttp = await request.get("/api/health");
    expect(apiHttp.status()).toBe(200);
    expect(apiHttp.headers()["x-content-type-options"]).toBe("nosniff");
    expect(apiHttp.headers()["x-frame-options"]).toBe("DENY");
    expect(apiHttp.headers()["referrer-policy"]).toBe("same-origin");
    expect(apiHttp.headers()["content-security-policy"]).toContain(
      "default-src 'none'",
    );
    expect(apiHttp.headers()["content-security-policy"]).toContain(
      "frame-ancestors 'none'",
    );
    expect(apiHttp.headers()["strict-transport-security"]).toBeUndefined();

    // HTTPS behind Azure Container Apps Envoy (x-forwarded-proto: https)
    // enables HSTS and upgrade-insecure-requests on pages, API and static files.
    const httpsPage = await request.get("/", {
      headers: { "x-forwarded-proto": "https" },
    });
    expect(httpsPage.headers()["strict-transport-security"]).toBe(
      "max-age=31536000; includeSubDomains",
    );
    expect(httpsPage.headers()["content-security-policy"]).toContain(
      "upgrade-insecure-requests",
    );

    const httpsApi = await request.get("/api/health", {
      headers: { "x-forwarded-proto": "https" },
    });
    expect(httpsApi.headers()["strict-transport-security"]).toBe(
      "max-age=31536000; includeSubDomains",
    );
    expect(httpsApi.headers()["content-security-policy"]).toContain(
      "upgrade-insecure-requests",
    );

    const httpsAsset = await request.get("/images/landing/presentation.webp", {
      headers: { "x-forwarded-proto": "https" },
    });
    expect(httpsAsset.status()).toBe(200);
    expect(httpsAsset.headers()["x-content-type-options"]).toBe("nosniff");
    expect(httpsAsset.headers()["strict-transport-security"]).toBe(
      "max-age=31536000; includeSubDomains",
    );
  });

  test("blocks cross-origin framing in Chromium while a control frame renders normally", async ({
    page,
    baseURL,
  }) => {
    const consoleMessages: string[] = [];
    page.on("console", (msg) => consoleMessages.push(msg.text()));

    const targetUrl = `${baseURL}/entrar`;
    await page.goto(
      `${synthetic.origin}/frame-host?target=${encodeURIComponent(targetUrl)}`,
      { waitUntil: "networkidle" },
    );

    // Control check: the synthetic host can frame a page without restrictions.
    await expect(
      page
        .frameLocator("#control-frame")
        .getByRole("heading", { name: "Control permitido" }),
    ).toBeVisible();

    // Denied case: Chromium refuses to display Erasmust inside the external iframe.
    await expect
      .poll(() =>
        consoleMessages.some(
          (msg) =>
            msg.includes("frame-ancestors") || msg.includes("X-Frame-Options"),
        ),
      )
      .toBe(true);

    const targetFrame = page
      .frames()
      .find((frame) => frame.url().startsWith(baseURL ?? "http://localhost"));
    expect(targetFrame).toBeUndefined();
    await expect(
      page.frameLocator("#target-frame").getByRole("heading", { level: 1 }),
    ).toHaveCount(0);
  });

  test("blocks cross-origin scripts, stylesheets, fetch exfiltration, and unnonced inline scripts in Chromium", async ({
    page,
  }) => {
    const tracked = await trackRuntimeErrorsAndCsp(page);

    await page.goto("/entrar");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(tracked.cspViolations).toEqual([]);

    // 1. Cross-origin <script> is blocked by script-src.
    const externalScriptResult = await page.evaluate(
      (scriptUrl) =>
        new Promise<"loaded" | "error">((resolve) => {
          const script = document.createElement("script");
          script.src = scriptUrl;
          script.onload = () => resolve("loaded");
          script.onerror = () => resolve("error");
          document.head.append(script);
        }),
      `${synthetic.origin}/external.js`,
    );
    expect(externalScriptResult).toBe("error");
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __externalScriptRan?: boolean })
            .__externalScriptRan,
      ),
    ).toBeUndefined();

    // 2. Unauthorized inline <script> without nonce is blocked by script-src.
    await page.evaluate(() => {
      const script = document.createElement("script");
      script.textContent = "window.__inlineXssRan = true;";
      document.head.append(script);
    });
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __inlineXssRan?: boolean }).__inlineXssRan,
      ),
    ).toBeUndefined();

    // 3. Cross-origin stylesheet is blocked by style-src.
    const externalCssResult = await page.evaluate(
      (cssUrl) =>
        new Promise<"loaded" | "error">((resolve) => {
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = cssUrl;
          link.onload = () => resolve("loaded");
          link.onerror = () => resolve("error");
          document.head.append(link);
        }),
      `${synthetic.origin}/external.css`,
    );
    expect(externalCssResult).toBe("error");

    // 4. Cross-origin fetch (even with ACAO: *) is blocked by connect-src 'self'.
    const fetchBlocked = await page.evaluate(async (exfilUrl) => {
      try {
        await fetch(exfilUrl);
        return false;
      } catch {
        return true;
      }
    }, `${synthetic.origin}/exfil`);
    expect(fetchBlocked).toBe(true);
    expect(synthetic.recordedExfilHits()).toBe(0);

    // Confirm real Chromium CSP violations were fired for all four blocked cases.
    await expect
      .poll(() => tracked.cspViolations.length)
      .toBeGreaterThanOrEqual(4);
    expect(
      tracked.cspViolations.some(
        (v) =>
          v.effectiveDirective.startsWith("script-src") &&
          v.blockedURI.includes("/external.js"),
      ),
    ).toBe(true);
    expect(
      tracked.cspViolations.some(
        (v) =>
          v.effectiveDirective.startsWith("script-src") &&
          v.blockedURI === "inline",
      ),
    ).toBe(true);
    expect(
      tracked.cspViolations.some(
        (v) =>
          v.effectiveDirective.startsWith("style-src") &&
          v.blockedURI.includes("/external.css"),
      ),
    ).toBe(true);
    expect(
      tracked.cspViolations.some(
        (v) =>
          v.effectiveDirective === "connect-src" &&
          v.blockedURI.includes("/exfil"),
      ),
    ).toBe(true);
  });

  test("enforces nosniff in Chromium when a JSON API endpoint is loaded as a script", async ({
    page,
  }) => {
    const consoleMessages: string[] = [];
    page.on("console", (msg) => consoleMessages.push(msg.text()));

    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // /api/health is same-origin (allowed by CSP script-src 'self'), so only
    // X-Content-Type-Options: nosniff blocks executing application/json as JS.
    const loadOutcome = await page.evaluate(
      () =>
        new Promise<"loaded" | "error">((resolve) => {
          const script = document.createElement("script");
          script.src = "/api/health";
          script.onload = () => resolve("loaded");
          script.onerror = () => resolve("error");
          document.head.append(script);
        }),
    );

    expect(loadOutcome).toBe("error");
    await expect
      .poll(() =>
        consoleMessages.some(
          (msg) =>
            msg.includes("MIME type") &&
            msg.includes("application/json") &&
            msg.includes("strict MIME"),
        ),
      )
      .toBe(true);
  });

  test("strips Referer on cross-origin navigation while keeping it for same-origin navigation", async ({
    page,
    baseURL,
  }) => {
    let sameOriginReferer: string | undefined;
    page.on("request", (req) => {
      if (
        req.isNavigationRequest() &&
        new URL(req.url()).pathname === "/catalogo"
      ) {
        sameOriginReferer = req.headers().referer;
      }
    });

    // Same-origin navigation preserves Referer.
    await page.goto("/entrar");
    await page.evaluate(() => {
      const link = document.createElement("a");
      link.id = "same-origin-link";
      link.href = "/catalogo";
      link.textContent = "Same origin";
      document.body.append(link);
    });
    await page.locator("#same-origin-link").click();
    await expectPath(page, "/catalogo");
    expect(sameOriginReferer).toBe(`${baseURL}/entrar`);

    // Cross-origin navigation from a page with query parameters sends no Referer at all.
    await page.goto(
      "/entrar?siguiente=%2Festudiante%2Fanalisis%2F00000000-0000-0000-0000-000000000001",
    );
    await page.evaluate((collectorUrl) => {
      const link = document.createElement("a");
      link.id = "cross-origin-link";
      link.href = collectorUrl;
      link.textContent = "External";
      document.body.append(link);
    }, `${synthetic.origin}/referer-collector`);
    await page.locator("#cross-origin-link").click();
    await expect(page.getByRole("heading", { name: "Colector" })).toBeVisible();

    expect(synthetic.recordedReferers()).toEqual([null]);
  });

  test("keeps landing CSS, pre-paint theme script, auth, 2FA QR, navigation, and PDF download working with zero CSP violations", async ({
    page,
  }) => {
    const tracked = await trackRuntimeErrorsAndCsp(page);

    // 1. Landing page: CSS, fonts, images, and pre-paint theme script via nonce.
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const stylesAndMedia = await page.evaluate(() => ({
      sheetCount: document.styleSheets.length,
      bgLight: getComputedStyle(document.body).backgroundColor,
    }));
    expect(stylesAndMedia.sheetCount).toBeGreaterThan(0);

    // Persist dark theme and reload: THEME_INIT_SCRIPT must run under the CSP nonce.
    await page.evaluate(() => localStorage.setItem("ea-theme", "dark"));
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const bgDark = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );
    expect(bgDark).not.toBe(stylesAndMedia.bgLight);

    // Reset theme preference to system before auth flow.
    await page.evaluate(() => localStorage.removeItem("ea-theme"));

    // 2. Authentication (sign-up, verification, sign-out, sign-in) and navigation.
    // Wait for the /estudiante home-visit beacon to finish before signing out so
    // it cannot race with session revocation.
    const email = newEmail();
    const waitForVisit = () =>
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
            "/api/estudiante/inicio/visita" &&
          response.request().method() === "POST",
      );
    const [firstVisit] = await Promise.all([
      waitForVisit(),
      signUpAndVerify(page, email),
    ]);
    expect(firstVisit.status()).toBe(204);
    await signOut(page);
    const [secondVisit] = await Promise.all([
      waitForVisit(),
      signIn(page, email),
    ]);
    await expectPath(page, "/estudiante");
    expect(secondVisit.status()).toBe(204);

    // 3. 2FA QR image (data:image/png;base64,...) renders under img-src 'self' data:.
    await page.goto("/cuenta/seguridad");
    const enableForm = page.getByRole("form", {
      name: "Activar la verificación en dos pasos",
    });
    await enableForm.getByLabel("Contraseña").fill(PASSWORD);
    await enableForm
      .getByRole("button", { name: "Activar verificación en dos pasos" })
      .click();
    const qrImage = page.locator('img[src^="data:image/png;base64,"]');
    await expect(qrImage).toBeVisible();
    expect(
      await qrImage.evaluate(
        (img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
      ),
    ).toBe(true);

    // 4. Proposal PDF download (fetch + Blob + object URL) works under CSP.
    await seedDemo(email);
    await page.goto("/estudiante/documentos");
    const downloadButton = page
      .getByRole("button", { name: /Descargar PDF/ })
      .first();
    await expect(downloadButton).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      downloadButton.click(),
    ]);
    const pdfBytes = readFileSync(await download.path());
    expect(pdfBytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(pdfBytes.toString("latin1")).toContain("NO OFICIAL");

    expect(tracked.cspViolations).toEqual([]);
    expect(tracked.consoleErrors).toEqual([]);
    expect(tracked.pageErrors).toEqual([]);
  });
});
