import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import {
  type Browser,
  type BrowserContext,
  expect,
  type Page,
} from "@playwright/test";
import pg from "pg";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import {
  attachRandomAuthIp,
  expectPath,
  newEmail,
  PASSWORD,
  signUpAndVerify,
  test,
} from "./helpers.ts";

// A page belongs to the account it was drawn for: what it sends counts for
// that account only, and it comes back only with the permissions of now.

test.use({ viewport: { width: 1440, height: 900 } });

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

const notice = (page: Page) =>
  page.getByRole("dialog", { name: "Tu sesión ha terminado" });
const resume = (page: Page) =>
  notice(page).getByRole("button", { name: "Ya he entrado" });
const main = (page: Page) => page.locator("main");
const API = "/api/estudiante";

async function demoStudent(page: Page): Promise<string> {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email, new Date());
  return email;
}

/** Another student of the demo, in a browser of their own. */
async function otherStudent(browser: Browser) {
  const context = await browser.newContext();
  await attachRandomAuthIp(context);
  const page = await context.newPage();
  await demoStudent(page);
  const read = async (path: string) =>
    (await context.request.get(`${API}/${path}`)).json();
  return {
    context,
    cookies: await context.cookies(),
    data: async () => ({
      profile: await read("contexto"),
      destinations: await read("destinos"),
      drafts: await read("propuestas/borradores"),
      versions: await read("propuestas/versiones"),
      analyses: (await read("analisis")).analyses.map(
        (a: { id: string }) => a.id,
      ),
    }),
  };
}

async function use(
  context: BrowserContext,
  cookies: Awaited<ReturnType<BrowserContext["cookies"]>>,
) {
  await context.clearCookies();
  await context.addCookies(cookies);
}

/** The home of whoever is signed in now, with nothing of the page before. */
async function expectHome(page: Page) {
  await expect(page).toHaveURL(/\/estudiante$/);
  await expect(notice(page)).toHaveCount(0);
  await expect(
    main(page).getByRole("heading", { level: 1 }).first(),
  ).toBeVisible();
}

test("nothing prepared for one account is stored in another", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await demoStudent(page);
  const mine = await page.context().cookies();
  const other = await otherStudent(browser);
  const theirs = await other.data();
  const { drafts } = await (
    await page.request.get(`${API}/propuestas/borradores`)
  ).json();

  const button = (name: string | RegExp) =>
    main(page).getByRole("button", { name }).first();
  /** What is prepared as one account; it answers with how to send it. */
  type Step = [path: string, prepare: () => Promise<() => Promise<unknown>>];
  const writes: Record<string, Step> = {
    profile: [
      "/estudiante/contexto",
      async () => () => button(/^Francés$/).click(),
    ],
    "deletion of the profile": [
      "/estudiante/contexto",
      async () => {
        await button("Borrar mi perfil").click();
        return () => button("Confirmar borrado").click();
      },
    ],
    courses: [
      "/estudiante/asignaturas",
      async () => {
        await main(page).getByRole("checkbox").first().click();
        return () => button("Guardar selección").click();
      },
    ],
    destination: [
      "/estudiante/comparar",
      async () => () => button(/destinos en estudio$/).click(),
    ],
    "undone removal": [
      "/estudiante/comparar/guardados",
      async () => {
        await main(page)
          .getByRole("button", {
            name: /^Guardar .+ en estudio$/,
            pressed: true,
          })
          .first()
          .click();
        const undo = page.getByRole("button", { name: "Deshacer" });
        await expect(undo).toBeEnabled();
        return () => undo.click();
      },
    ],
    analysis: [
      "/estudiante/analisis",
      async () => () => button(/^(Volver a analizar|Analizar)/).click(),
    ],
    "new draft": [
      "/estudiante/propuestas?nueva=1",
      async () => {
        await page.locator("#proposal-destination").selectOption({ index: 1 });
        return () => button("Crear borrador").click();
      },
    ],
    draft: [
      `/estudiante/propuestas/${drafts[0].id}`,
      async () => {
        await page.getByText("Editar la propuesta", { exact: true }).click();
        await page.getByText("Datos de la propuesta", { exact: true }).click();
        await page.getByLabel("Título de la propuesta").fill("Otro título");
        return () => button("Guardar borrador").click();
      },
    ],
    "undone change of the plan": [
      "/estudiante/plan",
      async () => {
        await page
          .getByRole("button", { name: "Unir con Reti di Calcolatori" })
          .click();
        const undo = page.getByRole("button", { name: "Deshacer" });
        await expect(undo).toBeEnabled();
        return () => undo.click();
      },
    ],
  };
  for (const [name, [path, prepare]] of Object.entries(writes)) {
    await test.step(name, async () => {
      // Nothing of the page before is left to send with these cookies.
      await page.goto("about:blank");
      await use(page.context(), mine);
      await page.goto(path);
      await expect(main(page).getByRole("heading").first()).toBeVisible();
      const send = await prepare();
      await use(page.context(), other.cookies);
      await send();
      await expect.soft(page, name).toHaveURL(/\/estudiante$/);
      expect.soft(await other.data(), name).toEqual(theirs);
    });
  }

  // Deleting the account too, even with the same password.
  await page.goto("about:blank");
  await use(page.context(), mine);
  await page.goto("/cuenta/seguridad");
  const deletion = main(page).getByRole("form", { name: "Eliminar cuenta" });
  await deletion.getByLabel(/^Contraseña actual/).fill(PASSWORD);
  await deletion.getByRole("checkbox").check();
  await use(page.context(), other.cookies);
  await deletion.getByRole("button", { name: /^Eliminar cuenta/ }).click();
  await expectHome(page);
  expect(await other.data()).toEqual(theirs);
  await other.context.close();
});

test("another account does not inherit the address, nor the change to undo", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await demoStudent(page);
  const mine = await page.context().cookies();
  const other = await otherStudent(browser);

  await page.goto("/estudiante/comparar?q=Brno");
  await page.context().clearCookies();
  await main(page)
    .getByRole("button", { name: /destinos en estudio$/ })
    .first()
    .click();
  await expect(notice(page)).toBeVisible();
  await use(page.context(), other.cookies);
  await resume(page).click();
  await expectHome(page);

  // A failed undo asks the server for the page again, now as someone else.
  await page.goto("about:blank");
  await use(page.context(), mine);
  await page.goto("/estudiante/plan");
  await page
    .getByRole("button", { name: "Unir con Reti di Calcolatori" })
    .click();
  const undo = page.getByRole("button", { name: "Deshacer" });
  await expect(undo).toBeEnabled();
  await page.route("**/propuestas/borradores/*", (route) => route.abort());
  await use(page.context(), other.cookies);
  await undo.click();
  await expectHome(page);
  await expect(undo).toHaveCount(0);
  await other.context.close();
});

test("the page comes back with the permissions of now", async ({ page }) => {
  const email = await demoStudent(page);
  const { drafts } = await (
    await page.request.get(`${API}/propuestas/borradores`)
  ).json();
  await page.goto(`/estudiante/propuestas/${drafts[0].id}`);
  await page.getByText("Editar la propuesta", { exact: true }).click();
  await page.getByText("Datos de la propuesta", { exact: true }).click();
  await page.getByLabel("Título de la propuesta").fill("Texto privado");
  const cookies = await page.context().cookies();
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(notice(page)).toBeVisible();

  const db = new pg.Pool({
    connectionString: process.env.DATABASE_ADMIN_URL,
  });
  await db.query(
    `UPDATE identity.membership SET revoked_at = now()
     WHERE user_id = (SELECT id FROM identity."user" WHERE email = $1)`,
    [email],
  );
  await db.end();
  await page.context().addCookies(cookies);
  // Never on screen, not even while the server decides.
  await page.evaluate(() => {
    const seen = { shown: false };
    Object.assign(window, { seen });
    const field = document.querySelector<HTMLElement>("main form");
    const look = () => {
      if (field?.isConnected && field.offsetParent) seen.shown = true;
      requestAnimationFrame(look);
    };
    look();
  });
  await resume(page).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Guardar borrador" }),
  ).toHaveCount(0);
  expect(await page.content()).not.toContain("Texto privado");
  expect(
    await page.evaluate(
      () => (window as unknown as { seen: { shown: boolean } }).seen.shown,
    ),
  ).toBe(false);
});

test("a wrong code whose answer is cut short does not end the session", async ({
  page,
}) => {
  // The status arrives and the connection drops before the reason does.
  await page.addInitScript(() => {
    const send = window.fetch;
    window.fetch = async (input, init) => {
      const response = await send(input, init);
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes("/two-factor/verify-totp")) return response;
      return new Response(
        new ReadableStream({
          start: (c) => c.error(new TypeError("dropped")),
        }),
        { status: response.status },
      );
    };
  });
  await signUpAndVerify(page, newEmail());
  await page.goto("/cuenta/seguridad");
  const enable = main(page).getByRole("form", {
    name: "Activar la verificación en dos pasos",
  });
  await enable.getByLabel("Contraseña").fill(PASSWORD);
  await enable.getByRole("button", { name: /^Activar/ }).click();
  const code = page.getByLabel("Código de 6 dígitos");
  const confirm = page.getByRole("button", { name: "Confirmar y activar" });
  await code.fill("000000");
  await confirm.click();
  await expect(main(page).getByRole("alert")).toContainText(
    "No hemos podido activar la verificación",
  );
  await expect(page.getByTestId("totp-secret")).toBeVisible();
  await expect(notice(page)).toHaveCount(0);

  await page.context().clearCookies();
  await confirm.click();
  await expect(notice(page)).toBeVisible();
});

test("unsaved courses stay protected when signing out fails", async ({
  page,
}) => {
  await demoStudent(page);
  await page.goto("/estudiante/asignaturas");
  const course = main(page).getByRole("checkbox").first();
  await course.click();
  const question = page.getByRole("dialog", { name: "¿Salir sin guardar?" });
  await page.route("**/api/auth/sign-out", (route) => route.abort());
  await page.getByRole("button", { name: /^Tu cuenta/ }).click();
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await question.getByRole("button", { name: "Salir sin guardar" }).click();
  await expect(question).toHaveCount(0);

  await main(page).getByRole("checkbox").nth(1).click();
  const plan = page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: "Calendario", exact: true });
  await plan.click();
  await expect(question).toBeVisible();
  await expectPath(page, "/estudiante/asignaturas");
  await question.getByRole("button", { name: "Seguir eligiendo" }).click();

  await page.unroute("**/api/auth/sign-out");
  await page.getByRole("button", { name: /^Tu cuenta/ }).click();
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await question.getByRole("button", { name: "Salir sin guardar" }).click();
  await expectPath(page, "/entrar");
});

test("a download that was on its way does nothing once the session has ended", async ({
  page,
}) => {
  await demoStudent(page);
  const { drafts } = await (
    await page.request.get(`${API}/propuestas/borradores`)
  ).json();
  await page.goto(`/estudiante/propuestas/${drafts[0].id}`);
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  let ready = false;
  await page.route("**/exportar", async (route) => {
    const response = await route.fetch();
    ready = true;
    await held;
    await route.fulfill({ response }).catch(() => {});
  });
  let downloads = 0;
  page.on("download", () => {
    downloads += 1;
  });
  await main(page).getByRole("button", { name: /PDF/ }).first().click();
  await expect.poll(() => ready).toBe(true);
  // Something else on the page finds out first.
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Guardar como versión" }).click();
  await expect(notice(page)).toBeVisible();
  answer();
  await page.waitForTimeout(1_500);
  expect(downloads).toBe(0);
  await expect(notice(page)).toBeVisible();
});

test("a page that arrives for another account drops what was on its way", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await demoStudent(page);
  const other = await otherStudent(browser);
  await page.goto("/estudiante/comparar/guardados");
  // A note that is being saved, and a refusal that asks for the page again.
  let sent = false;
  await page.route("**/api/estudiante/destinos/*", async (route) => {
    if (route.request().method() === "PATCH") {
      sent = true;
      return;
    }
    await route.fulfill({ status: 409, json: { error: "limit" } });
  });
  let dropped = false;
  page.on("requestfailed", (request) => {
    if (request.method() === "PATCH") dropped = true;
  });
  // The old page stays loaded: only the guard can drop the note.
  let leaving = false;
  await page.route("**/estudiante", async (route) => {
    if (!route.request().isNavigationRequest()) return route.continue();
    leaving = true;
  });
  await main(page).getByRole("textbox").first().fill("Una nota privada");
  await expect.poll(() => sent).toBe(true);
  await use(page.context(), other.cookies);
  await main(page)
    .getByRole("button", { name: /^Guardar .+ en estudio$/, pressed: true })
    .first()
    .click();
  await expect.poll(() => leaving).toBe(true);
  await expect.poll(() => dropped).toBe(true);
  await other.context.close();
});
