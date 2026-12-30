import { createServer, request as forward } from "node:http";
import type { AddressInfo } from "node:net";
import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import { devices, expect, type Page, type Response } from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import {
  expectPath,
  newEmail,
  signIn,
  signOut,
  signUpAndVerify,
  test,
} from "./helpers.ts";

// Erasmust on the home screen of a phone (M6-40): how it is installed, what it
// shows without connection and, above all, that it keeps nothing of anybody.

test.use({ serviceWorkers: "allow" });

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

/** Until the worker answers for this page, the browser shows its own error. */
async function workerReady(page: Page) {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

const offline = (page: Page) =>
  page.getByRole("heading", {
    name: "No hemos podido abrir la página",
    level: 1,
  });

/** Every address kept with the Cache API, whoever kept it. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const found: string[] = [];
    for (const name of await caches.keys()) {
      found.push(name);
      const cache = await caches.open(name);
      for (const { url } of await cache.keys()) found.push(url);
    }
    return found;
  });

test("the browser accepts the app, and its icons survive the mask", async ({
  page,
}) => {
  await page.goto("/entrar");
  await workerReady(page);
  const cdp = await page.context().newCDPSession(page);
  const { errors, data } = await cdp.send("Page.getAppManifest");
  expect(errors).toEqual([]);
  const { installabilityErrors } = await cdp.send(
    "Page.getInstallabilityErrors",
  );
  expect(
    installabilityErrors.filter(({ errorId }) => errorId !== "in-incognito"),
  ).toEqual([]);

  const manifest = JSON.parse(data ?? "");
  expect(manifest).toMatchObject({
    name: "Erasmust",
    start_url: "/estudiante",
    scope: "/",
    display: "standalone",
  });

  const apple = await page
    .locator('link[rel="apple-touch-icon"]')
    .getAttribute("href");
  const icons = [
    ...manifest.icons,
    { src: apple, sizes: "180x180", purpose: "apple" },
  ];
  for (const { src, sizes, purpose } of icons) {
    const { width, reach, clear } = await page.evaluate(async (address) => {
      const image = new Image();
      image.src = address;
      await image.decode();
      const { width, height } = image;
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no canvas");
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, width, height);
      // How far from the centre the drawing gets, in widths of the icon.
      let reach = 0;
      let clear = false;
      for (let i = 0; i < width * height; i++) {
        const at = i * 4;
        if ((data[at + 3] ?? 0) < 255) clear = true;
        if ([0, 1, 2, 3].every((n) => data[at + n] === data[n])) continue;
        const x = (i % width) + 0.5 - width / 2;
        const y = Math.floor(i / width) + 0.5 - height / 2;
        reach = Math.max(reach, Math.hypot(x, y) / width);
      }
      return { width, reach, clear };
    }, src);
    expect(`${width}x${width}`, src).toBe(sizes);
    expect(reach, src).toBeGreaterThan(0.25);
    if (purpose === "any") continue;
    // The smallest mask is a circle of 80 % of the width. iPhone paints black
    // what is clear.
    expect(reach, src).toBeLessThanOrEqual(0.4);
    expect(clear, src).toBe(false);
  }
});

test("it opens in the student area, or asks to sign in first", async ({
  page,
}) => {
  await page.goto("/estudiante");
  await expect(page).toHaveURL(/\/entrar\?siguiente=%2Festudiante$/);
  await signUpAndVerify(page, newEmail());
  await page.goto("/estudiante");
  await expectPath(page, "/estudiante");
});

test("without connection it says so, and goes on when it comes back", async ({
  page,
  context,
}) => {
  await page.goto("/entrar");
  await workerReady(page);
  await context.setOffline(true);
  await page.goto("/registro");
  await expect(offline(page)).toBeVisible();
  await expect(page).toHaveTitle("No hemos podido abrir la página · Erasmust");
  expect(
    (await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations,
  ).toEqual([]);

  const retry = page.getByRole("link", { name: "Reintentar" });
  await retry.click();
  await expect(offline(page)).toBeVisible();
  await context.setOffline(false);
  await retry.click();
  await expectPath(page, "/registro");
  await expect(
    page.getByRole("button", { name: "Crear cuenta" }),
  ).toBeVisible();
});

test("nothing of a student stays in the device, with or without session", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const answers: Response[] = [];
  page.on("response", (response) => answers.push(response));

  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email, new Date());
  await workerReady(page);
  const pages = [
    "/estudiante",
    "/estudiante/contexto",
    "/estudiante/plan",
    "/estudiante/propuestas",
    "/estudiante/documentos",
    "/estudiante/analisis",
    "/cuenta/seguridad",
  ];
  for (const path of pages) {
    await page.goto(path);
    await expect(page.locator("main")).toBeVisible();
    await page.waitForLoadState("networkidle");
  }
  expect(
    await page.evaluate(async () => (await fetch("/api/auth/get-session")).ok),
  ).toBe(true);
  expect(await stored(page)).toEqual([]);

  // The other place where a browser keeps answers is its own cache.
  const { origin } = new URL(page.url());
  const kept = answers
    .filter((answer) => {
      const { pathname, origin: from } = new URL(answer.url());
      return (
        from === origin &&
        answer.status() === 200 &&
        answer.request().method() === "GET" &&
        (pathname.startsWith("/api/") || pages.includes(pathname)) &&
        !/no-store/.test(answer.headers()["cache-control"] ?? "")
      );
    })
    .map((answer) => answer.url());
  expect([...new Set(kept)]).toEqual([]);

  await page.goto("/estudiante");
  await signOut(page);
  expect(await stored(page)).toEqual([]);

  // The student area cannot be opened again from the device.
  await context.setOffline(true);
  for (const path of pages) {
    await page.goto(path);
    await expect(offline(page)).toBeVisible();
    expect(await page.content()).not.toContain(email);
  }
  await context.setOffline(false);

  // The check above does see what is stored.
  await page.goto("/entrar");
  await page.evaluate(async () => {
    const cache = await caches.open("control");
    await cache.put("/control", new Response("control"));
  });
  expect(await stored(page)).toEqual(["control", `${origin}/control`]);
});

test("a deployment replaces the worker at once", async ({ page, baseURL }) => {
  let deployed = "";
  const app = new URL(baseURL ?? "");
  const server = createServer((incoming, answer) => {
    incoming.pipe(
      forward(
        {
          host: app.hostname,
          port: app.port,
          path: incoming.url,
          method: incoming.method,
          headers: { ...incoming.headers, "accept-encoding": "identity" },
        },
        (response) => {
          const { "content-length": _, ...headers } = response.headers;
          answer.writeHead(response.statusCode ?? 500, headers);
          if (incoming.url !== "/sw.js" || !deployed) {
            response.pipe(answer);
            return;
          }
          response.setEncoding("utf8");
          let text = "";
          response.on("data", (chunk) => {
            text += chunk;
          });
          response.on("end", () =>
            answer.end(text.replaceAll("Reintentar", deployed)),
          );
        },
      ),
    );
  });
  await new Promise<void>((done) => server.listen(0, "localhost", done));
  const origin = `http://localhost:${(server.address() as AddressInfo).port}`;
  try {
    await page.goto(`${origin}/entrar`);
    await workerReady(page);
    deployed = "Volver a probar";
    // One page of the new version is enough.
    await page.goto(`${origin}/registro`);
    await page.waitForFunction(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return !registration?.installing && !registration?.waiting;
    });
    await page.context().setOffline(true);
    await expect(async () => {
      await page.goto(`${origin}/entrar`);
      await expect(page.getByRole("link", { name: deployed })).toBeVisible({
        timeout: 500,
      });
    }).toPass({ timeout: 10_000 });
  } finally {
    await page.context().setOffline(false);
    server.closeAllConnections();
    server.close();
  }
});

test("an open page of an old version loads the new one when it moves", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email, new Date());
  await page.reload();
  await workerReady(page);
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  const go = (name: string) =>
    page
      .getByRole("navigation", { name: "Principal" })
      .getByRole("link", { name })
      .click();
  await go("Destinos");
  await expectPath(page, "/estudiante/comparar");
  expect(loads).toBe(0);

  // As if the server had been deployed again since the page was opened.
  await page.route("**/estudiante/**", async (route) => {
    if (!route.request().headers().rsc) return route.fallback();
    const response = await route.fetch();
    const body = (await response.text()).replace(/"b":"[^"]+"/, '"b":"new"');
    return route.fulfill({ response, body });
  });
  await go("Fuentes");
  await expectPath(page, "/estudiante/fuentes");
  await expect.poll(() => loads).toBe(1);
});

test.describe("how to install it", () => {
  const section = (page: Page) =>
    page.getByRole("region", { name: "En el móvil" });

  for (const [phone, text] of [
    ["iPhone 15", "Toca Compartir"],
    ["Pixel 7", "Abre el menú del navegador"],
  ] as const) {
    const { userAgent, viewport, isMobile, hasTouch } = devices[phone] ?? {};
    test.describe(phone, () => {
      test.use({ userAgent, viewport, isMobile, hasTouch });
      test("Ajustes says it, only outside the installed app", async ({
        page,
      }) => {
        await signUpAndVerify(page, newEmail());
        await expect(section(page)).toHaveCount(0);
        await page.goto("/cuenta/seguridad");
        await expect(section(page)).toContainText(text);
        expect(
          (await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations,
        ).toEqual([]);

        await page.addInitScript(() => {
          const real = window.matchMedia.bind(window);
          window.matchMedia = (query) =>
            real(query.includes("standalone") ? "all" : query);
        });
        await page.reload();
        await expect(
          page.getByRole("region", { name: "Aspecto" }),
        ).toBeVisible();
        await page.waitForLoadState("networkidle");
        await expect(section(page)).toHaveCount(0);
      });
    });
  }

  test("a computer is told nothing", async ({ page }) => {
    const email = newEmail();
    await signUpAndVerify(page, email);
    await signOut(page);
    await signIn(page, email);
    await expectPath(page, "/estudiante");
    await page.goto("/cuenta/seguridad");
    await expect(page.getByRole("region", { name: "Aspecto" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(section(page)).toHaveCount(0);
  });
});
