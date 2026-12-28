import { expect } from "@playwright/test";
import { newEmail, signUpAndVerify, test } from "./helpers.ts";

const VISIT = "/api/estudiante/inicio/visita";
const CONTEXT = "/api/estudiante/contexto";
const OVERSIZED = JSON.stringify("x".repeat(3 * 1024 * 1024));

test("the student API only accepts writes from its own pages, with a bounded body", async ({
  page,
  browser,
  baseURL,
}) => {
  await signUpAndVerify(page, newEmail());
  await page.goto("/estudiante");

  await test.step("the pages of the app can write", async () => {
    const status = await page.evaluate(async (url) => {
      const session = await (await fetch("/api/auth/get-session")).json();
      // As `accountFetch` does.
      const headers = { "x-page-account": session.user.id };
      return (await fetch(url, { method: "POST", headers })).status;
    }, VISIT);
    expect(status).toBe(204);
    const old = await page.request.post(VISIT, {
      headers: { origin: baseURL ?? "" },
    });
    expect(old.status()).toBe(204);
  });

  await test.step("a page of another origin cannot, even with the session", async () => {
    const foreign = [
      { origin: "https://other.example.test" },
      { origin: "null" },
      { origin: baseURL ?? "", "sec-fetch-site": "same-site" },
    ];
    for (const headers of foreign) {
      for (const path of [VISIT, VISIT.replace("/api/", "/%61pi/")]) {
        const res = await page.request.post(path, { headers });
        // Anything but a success: an encoded path may not exist at all.
        expect(res.ok(), `${path} ${JSON.stringify(headers)}`).toBe(false);
      }
      const res = await page.request.post(VISIT, { headers });
      expect(res.status()).toBe(403);
      expect(await res.json()).toEqual({ error: "forbidden" });
    }
  });

  await test.step("text the database cannot store is invalid", async () => {
    const res = await page.request.post("/api/estudiante/destinos", {
      data: {
        destinationInstitutionId: "872f9363-64a8-4241-bb88-1d5891e9336b",
        notes: "Nota\0",
      },
    });
    expect(res.status()).toBe(400);
    const list = await page.request.get(
      "/api/estudiante/destinos?ownerUserId=%00",
    );
    expect(list.status()).toBe(400);
  });

  await test.step("the session is checked before the size of the body", async () => {
    const headers = { "content-type": "application/json" };
    const tooLarge = await page.request.put(CONTEXT, {
      headers,
      data: OVERSIZED,
    });
    expect(tooLarge.status()).toBe(413);

    const visitor = await browser.newContext({ baseURL });
    try {
      for (const data of [OVERSIZED, "{"]) {
        for (const method of ["PUT", "PATCH"]) {
          const res = await visitor.request.fetch(CONTEXT, {
            method,
            headers,
            data,
          });
          expect(res.status()).toBe(401);
        }
      }
    } finally {
      await visitor.close();
    }
  });
});
