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

// The tabs of a browser share one session: what one of them does with it, or
// what happens while a tab is hidden, reaches the others.

// With the worker of the installed app, as in production (M6-40).
test.use({
  viewport: { width: 1440, height: 900 },
  serviceWorkers: "allow",
});

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

const notice = (page: Page) =>
  page.getByRole("dialog", { name: "Tu sesión ha terminado" });
const main = (page: Page) => page.locator("main");
const title = (page: Page) => page.getByLabel("Título de la propuesta");

async function demoStudent(page: Page): Promise<string> {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email, new Date());
  return email;
}

/** Leaves a proposal open with a title that is not saved. */
async function writeTitle(page: Page, text: string): Promise<string> {
  const { drafts } = await (
    await page.request.get("/api/estudiante/propuestas/borradores")
  ).json();
  const path = `/estudiante/propuestas/${drafts[0].id}`;
  await page.goto(path);
  await page.getByText("Editar la propuesta", { exact: true }).click();
  await page.getByText("Datos de la propuesta", { exact: true }).click();
  await title(page).fill(text);
  return path;
}

async function enter(page: Page, email: string) {
  await signIn(page, email);
  await expectPath(page, "/estudiante");
}

/** How often the page has asked for the session, and has been loaded. */
function activity(page: Page) {
  const seen = { checks: 0, loads: 0 };
  page.on("request", (request) => {
    if (request.url().includes("/api/auth/get-session")) seen.checks += 1;
  });
  page.on("load", () => {
    seen.loads += 1;
  });
  return seen;
}

/** The tests always see every tab as visible, so the browser is imitated. */
async function hideAndShow(page: Page) {
  await page.evaluate(() => {
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => state,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
}

/** Goes away and comes back as the browser left it, which is imitated too. */
async function leaveInHistory(page: Page) {
  await page.evaluate(() => {
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
  });
}
async function restoreFromHistory(page: Page) {
  await page.evaluate(() => {
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    );
  });
}

const later = (page: Page, minutes: number) =>
  page.clock.setSystemTime(Date.now() + minutes * 60_000);

test("signing out in one tab hides the others, which keep what was written", async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  const email = await demoStudent(page);
  const path = await writeTitle(page, "Sin guardar");
  const seen = activity(page);

  // Another tab of the same account changes nothing.
  const other = await context.newPage();
  await other.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector(".session-ended-dialog"))
        sessionStorage.setItem("noticed", "yes");
    }).observe(document, { childList: true, subtree: true });
  });
  await other.goto("/estudiante");
  await expect(main(other).getByRole("heading").first()).toBeVisible();
  await page.waitForTimeout(1_000);
  expect(seen.checks).toBe(0);
  await expect(title(page)).toHaveValue("Sin guardar");

  await signOut(other);
  await expectPath(other, "/entrar");
  await expect(notice(page)).toBeVisible();
  await expect(main(page)).toBeHidden();
  // The tab that signs out just leaves.
  expect(await other.evaluate(() => sessionStorage.getItem("noticed"))).toBe(
    null,
  );

  await enter(other, email);
  await expect(notice(page)).toBeVisible();
  await notice(page).getByRole("button", { name: "Ya he entrado" }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(title(page)).toHaveValue("Sin guardar");
  await expectPath(page, path);
  expect(seen.loads).toBe(0);
});

test("deleting the account in one tab hides the others", async ({
  page,
  context,
}) => {
  await demoStudent(page);
  await page.goto("/estudiante/plan");
  await expect(main(page).getByRole("heading").first()).toBeVisible();
  const other = await context.newPage();
  await other.goto("/cuenta/seguridad");
  const deletion = main(other).getByRole("form", { name: "Eliminar cuenta" });
  await deletion.getByLabel(/^Contraseña actual/).fill(PASSWORD);
  await deletion.getByRole("checkbox").check();
  await deletion.getByRole("button", { name: /^Eliminar cuenta/ }).click();
  await expectPath(other, "/cuenta/eliminada");
  await expect(notice(page)).toBeVisible();
  await expect(main(page)).toBeHidden();
});

test("signing in with another account in one tab discards the others", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const theirs = await demoStudent(page);
  await signOut(page);
  await demoStudent(page);
  await writeTitle(page, "De la primera cuenta");
  const third = await context.newPage();
  await third.goto("/estudiante/comparar?q=Brno");
  await expect(main(third).getByRole("heading").first()).toBeVisible();
  const seen = [activity(page), activity(third)];

  // Without going through «Cerrar sesión»: the session is simply replaced.
  const other = await context.newPage();
  await enter(other, theirs);
  for (const tab of [page, third]) {
    await expect(tab).toHaveURL(/\/estudiante$/);
    await expect(main(tab).getByRole("heading").first()).toBeVisible();
    await expect(notice(tab)).toHaveCount(0);
  }
  await expect(title(page)).toHaveCount(0);

  // Each tab changes once, and none of them starts the others again.
  await page.waitForTimeout(2_000);
  for (const { checks, loads } of seen) {
    expect(loads).toBe(1);
    expect(checks).toBe(1);
  }
});

test("a tab checks the session when it is seen again, but not every time", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await demoStudent(page);
  await writeTitle(page, "Sin guardar");
  const seen = activity(page);

  // The page has just been drawn.
  await hideAndShow(page);
  await later(page, 5);
  await hideAndShow(page);
  await expect.poll(() => seen.checks).toBe(1);
  await hideAndShow(page);
  await page.waitForTimeout(500);
  expect(seen.checks).toBe(1);
  await expect(notice(page)).toHaveCount(0);
  await expect(title(page)).toHaveValue("Sin guardar");

  // Without a connection nothing is known, so nothing changes; the next time
  // it asks again.
  await later(page, 10);
  await page.context().setOffline(true);
  await hideAndShow(page);
  await expect.poll(() => seen.checks).toBe(2);
  await page.waitForTimeout(500);
  await expect(notice(page)).toHaveCount(0);
  await expect(title(page)).toHaveValue("Sin guardar");
  await page.context().setOffline(false);

  const cookies = await page.context().cookies();
  await page.context().clearCookies();
  await hideAndShow(page);
  await expect(notice(page)).toBeVisible();
  await expect(main(page)).toBeHidden();

  await page.context().addCookies(cookies);
  await notice(page).getByRole("button", { name: "Ya he entrado" }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(title(page)).toHaveValue("Sin guardar");
});

test("a public page stays in view for a visitor when the account signs out", async ({
  page,
  context,
}) => {
  await demoStudent(page);
  await page.goto("/catalogo");
  const menu = page.getByRole("navigation", { name: "Principal" });
  await expect(menu).toBeVisible();
  const other = await context.newPage();
  await other.goto("/estudiante");
  await signOut(other);
  await expect(menu).toHaveCount(0);
  await expect(
    main(page).getByRole("heading", { name: "Catálogo público", level: 1 }),
  ).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  await expectPath(page, "/catalogo");
});

test("a public page seen without an account stays as it is", async ({
  page,
  context,
}) => {
  await page.goto("/catalogo");
  await expect(main(page).getByRole("heading").first()).toBeVisible();
  const seen = activity(page);
  const other = await context.newPage();
  await demoStudent(other);
  await signOut(other);
  await later(page, 5);
  await hideAndShow(page);
  await restoreFromHistory(page);
  await page.waitForTimeout(500);
  expect(seen).toEqual({ checks: 0, loads: 0 });
  await expect(notice(page)).toHaveCount(0);
  await expect(main(page)).toBeVisible();
});

test("a course being joined when another tab signs out does not leave the plan", async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  const email = await demoStudent(page);
  await page.goto("/estudiante/plan");
  const total = main(page).getByText(/^\d+(,\d+)? de 30 ECTS$/);
  await page
    .getByRole("button", { name: "Unir con Reti di Calcolatori" })
    .click();
  await expect(total).toHaveText("24 de 30 ECTS");
  const undo = page.getByRole("button", { name: "Deshacer" });
  await expect(undo).toBeEnabled();
  const address = page.url();
  // The change to undo is on its way, and never reaches the server.
  let sent = false;
  await page.route("**/propuestas/borradores/*", () => {
    sent = true;
  });
  await undo.click();
  await expect.poll(() => sent).toBe(true);
  const other = await context.newPage();
  await other.goto("/estudiante/plazos");
  await signOut(other);
  await expect(notice(page)).toBeVisible();
  await page.waitForTimeout(1_000);
  expect(page.url()).toBe(address);

  await page.unrouteAll();
  await enter(other, email);
  await notice(page).getByRole("button", { name: "Ya he entrado" }).click();
  await expect(notice(page)).toHaveCount(0);
  await undo.click();
  await expect(total).toHaveText("18 de 30 ECTS");
});

test("a page brought back from the history stays hidden until it is checked", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await demoStudent(page);
  await writeTitle(page, "Sin guardar");
  const checking = page.getByRole("dialog", { name: "Comprobamos tu sesión" });

  await page.context().setOffline(true);
  await leaveInHistory(page);
  await expect(main(page)).toBeHidden({ timeout: 100 });
  await restoreFromHistory(page);
  await expect(checking).toContainText("No hemos podido comprobarla");
  await expect(main(page)).toBeHidden();
  await expect(notice(page)).toHaveCount(0);
  await checking.getByRole("button", { name: "Volver a comprobar" }).click();
  await expect(checking).toContainText("No hemos podido comprobarla");
  await expect(main(page)).toBeHidden();
  await expect(
    checking.getByRole("link", { name: /^Salir de esta página/ }),
  ).toHaveAttribute("href", "/");

  // As soon as there is a connection it is checked without asking.
  await page.context().setOffline(false);
  await expect(checking).toHaveCount(0);
  await expect(title(page)).toHaveValue("Sin guardar");
  await expect(title(page)).toBeVisible();

  await page.context().clearCookies();
  await leaveInHistory(page);
  await restoreFromHistory(page);
  await expect(notice(page)).toBeVisible();
  await expect(checking).toHaveCount(0);
  await expect(main(page)).toBeHidden();
});

test("a public page brought back from the history is loaded again", async ({
  page,
}) => {
  await demoStudent(page);
  await page.goto("/catalogo");
  const menu = page.getByRole("navigation", { name: "Principal" });
  await expect(menu).toBeVisible();
  await page.context().clearCookies();
  // The menu is there before the page can answer to anything.
  await expect(async () => {
    await leaveInHistory(page);
    await expect(menu).toBeHidden({ timeout: 100 });
  }).toPass();
  await restoreFromHistory(page);
  await expect(
    main(page).getByRole("heading", { name: "Catálogo público", level: 1 }),
  ).toBeVisible();
  await expect(menu).toHaveCount(0);
});

test("signing out goes to the way in even if another answer says first that nobody is signed in", async ({
  page,
}) => {
  await demoStudent(page);

  // The visit is sent as the page opens. Here it reaches the server after the
  // session has closed, and its answer arrives before the one of signing out.
  const closed = Promise.withResolvers<void>();
  const refused = Promise.withResolvers<void>();
  await page.route("**/api/estudiante/inicio/visita", async (route) => {
    await closed.promise;
    await route.fulfill({ response: await route.fetch() });
    refused.resolve();
  });
  await page.route("**/api/auth/sign-out", async (route) => {
    const response = await route.fetch();
    closed.resolve();
    await refused.promise;
    await route.fulfill({ response });
  });

  await page.goto("/estudiante");
  const visit = page.waitForResponse("**/api/estudiante/inicio/visita");
  await page.getByRole("button", { name: /^Tu cuenta/ }).click();
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  expect((await visit).status()).toBe(401);
  await expectPath(page, "/entrar");
});
