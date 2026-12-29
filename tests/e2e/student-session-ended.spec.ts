import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import {
  type Browser,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import {
  activateMfa,
  attachRandomAuthIp,
  expectPath,
  newEmail,
  PASSWORD,
  signUpAndVerify,
  test,
  totp,
} from "./helpers.ts";

// The session can end with the page open. The page is hidden then, and only
// comes back, with what was being written, for the same account.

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
const RETRY = /int[ée]ntalo de nuevo|vuelve a intentarlo/i;
const DRAFTS = "/api/estudiante/propuestas/borradores";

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
  return {
    request: page.request,
    cookies: await context.cookies(),
    close: () => context.close(),
  };
}

async function fillSignIn(page: Page, email: string) {
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
}

async function openDraftEditor(page: Page): Promise<string> {
  const { drafts } = await (await page.request.get(DRAFTS)).json();
  const path = `/estudiante/propuestas/${drafts[0].id}`;
  await page.goto(path);
  await page.getByText("Editar la propuesta", { exact: true }).click();
  await page.getByText("Datos de la propuesta", { exact: true }).click();
  return path;
}

/** Nothing of the page can be seen or reached, whatever is pressed. */
async function expectHidden(page: Page) {
  await expect(notice(page)).toBeVisible();
  await expect(main(page)).toBeHidden();
  await expect(page.getByRole("navigation")).toHaveCount(0);
}

/**
 * Acts without a session: the page is hidden until the session is back, and
 * then `target` can be used again. `back` is where signing in returns to.
 */
async function actSignedOut(page: Page, target: Locator, back?: string) {
  await expect(target).toBeVisible();
  const cookies = await page.context().cookies();
  const { pathname } = new URL(page.url());
  await page.context().clearCookies();
  await target.click();
  await expectHidden(page);
  await expect(
    notice(page).getByRole("link", { name: "Entrar en otra pestaña" }),
  ).toHaveAttribute(
    "href",
    `/entrar?siguiente=${encodeURIComponent(back ?? pathname)}`,
  );
  await page.context().addCookies(cookies);
  await resume(page).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(main(page)).toBeVisible();
  await expect(main(page)).not.toContainText(RETRY);
  expect(new URL(page.url()).pathname).toBe(pathname);
}

test("the page stays hidden until the same account is back, and the change then works", async ({
  page,
}) => {
  const email = await demoStudent(page);
  await page.goto("/estudiante/plan");
  const total = main(page).getByText(/^\d+(,\d+)? de 30 ECTS$/);
  await expect(total).toHaveText("18 de 30 ECTS");
  const join = page.getByRole("button", {
    name: "Unir con Reti di Calcolatori",
  });

  await page.context().clearCookies();
  await join.focus();
  await page.keyboard.press("Enter");
  await expectHidden(page);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);

  // Neither Escape, nor the shortcuts, nor claiming it brings the page back.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expectHidden(page);
  await page.keyboard.press("ControlOrMeta+k");
  await expectHidden(page);
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await resume(page).click();
  await expect(notice(page)).toContainText("Todavía no has entrado");
  await expectHidden(page);
  await page.route("**/api/auth/get-session*", (route) => route.abort());
  await resume(page).click();
  await expect(notice(page)).toContainText("No hemos podido comprobar");
  await expectHidden(page);
  await page.unroute("**/api/auth/get-session*");

  const [other] = await Promise.all([
    page.context().waitForEvent("page"),
    notice(page).getByRole("link", { name: "Entrar en otra pestaña" }).click(),
  ]);
  await fillSignIn(other, email);
  await expectPath(other, "/estudiante/plan");
  await other.close();

  await resume(page).focus();
  await page.keyboard.press("Enter");
  await expect(total).toHaveText("18 de 30 ECTS");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(join).toBeFocused();
  await join.click();
  await expect(total).toHaveText("24 de 30 ECTS");
});

test("undoing can still be done after the session comes back", async ({
  page,
}) => {
  await demoStudent(page);
  await page.goto("/estudiante/plan");
  const total = main(page).getByText(/^\d+(,\d+)? de 30 ECTS$/);
  await page
    .getByRole("button", { name: "Unir con Reti di Calcolatori" })
    .click();
  await expect(total).toHaveText("24 de 30 ECTS");
  const undo = page.getByRole("button", { name: "Deshacer" });
  const { pathname, search } = new URL(page.url());
  await actSignedOut(page, undo, pathname + search);
  // A failure of the network does not take it away either.
  await page.route(`**${DRAFTS}/*`, (route) => route.abort());
  await undo.click();
  await expect(page.getByText("No se ha podido guardar")).toBeVisible();
  await page.unroute(`**${DRAFTS}/*`);
  await undo.click();
  await expect(total).toHaveText("18 de 30 ECTS");

  await page.goto("/estudiante/comparar/guardados");
  const cards = main(page).locator("[data-saved]");
  const saved = cards.filter({
    has: page.getByRole("button", {
      name: /^Guardar .+ en estudio$/,
      pressed: true,
    }),
  });
  const before = await saved.count();
  await saved
    .first()
    .getByRole("button", { name: /^Guardar .+ en estudio$/, pressed: true })
    .click();
  await expect(undo).toBeEnabled();
  await expect(saved).toHaveCount(before - 1);
  await actSignedOut(page, undo);
  await undo.click();
  await expect(saved).toHaveCount(before);
});

test("a removal cut off by the end of the session is not left without a word", async ({
  page,
}) => {
  await demoStudent(page);
  await page.goto("/estudiante/comparar/guardados");
  const remove = main(page)
    .getByRole("button", { name: /^Guardar .+ en estudio$/, pressed: true })
    .first();
  // It is done, but the session ends before its answer arrives.
  const sent = Promise.withResolvers<void>();
  await page.route("**/api/estudiante/destinos/*", async (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    await route.fetch();
    sent.resolve();
  });
  await remove.click();
  await sent.promise;
  const cookies = await page.context().cookies();
  await page.context().clearCookies();
  // Another change is the one that learns of it.
  await main(page)
    .getByRole("button", { name: "Quitar de finalistas" })
    .last()
    .click();
  await expectHidden(page);
  await page.context().addCookies(cookies);
  await page.unroute("**/api/estudiante/destinos/*");
  await resume(page).click();
  await expect(main(page)).toBeVisible();
  await expect(
    page.getByText(/^No hemos podido confirmar si .+ sigue en tus guardados/),
  ).toBeVisible();
});

test("an edited draft keeps its text for the same account", async ({
  page,
}) => {
  const email = await demoStudent(page);
  const pathname = await openDraftEditor(page);
  const title = page.getByLabel("Título de la propuesta");
  await title.fill("Escrito sin sesión");
  const save = page.getByRole("button", { name: "Guardar borrador" });
  await actSignedOut(page, save);
  await expect(title).toHaveValue("Escrito sin sesión");

  await page.context().clearCookies();
  await save.click();
  await notice(page)
    .getByRole("link", { name: "Entrar aquí y descartar lo no guardado" })
    .click();
  await expectPath(page, "/entrar");
  await fillSignIn(page, email);
  await expectPath(page, pathname);
});

test("another account sees nothing of the first one and its data is safe", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await demoStudent(page);
  const other = await otherStudent(browser);
  const profile = async () =>
    (await (await other.request.get("/api/estudiante/contexto")).json())
      .context;
  const theirs = await profile();
  expect(theirs).not.toBeNull();

  // What was written is thrown away and the other one starts at the home.
  await openDraftEditor(page);
  await page.getByLabel("Título de la propuesta").fill("Texto privado");
  const mine = await page.context().cookies();
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await expectHidden(page);
  await page.context().addCookies(other.cookies);
  await resume(page).click();
  await expect(page).toHaveURL(/\/estudiante$/);
  await expect(notice(page)).toHaveCount(0);
  await expect(main(page)).toBeVisible();
  expect(await page.content()).not.toContain("Texto privado");

  // A confirmation given for one profile never reaches another.
  await page.goto("about:blank");
  await page.context().clearCookies();
  await page.context().addCookies(mine);
  await page.goto("/estudiante/contexto");
  await page.getByRole("button", { name: "Borrar mi perfil" }).click();
  await page.context().clearCookies();
  await page.context().addCookies(other.cookies);
  await page.getByRole("button", { name: "Confirmar borrado" }).click();
  await expect(page).toHaveURL(/\/estudiante$/);
  expect(await profile()).toEqual(theirs);
  await other.close();
});

test("passwords, codes and keys do not outlive the session", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  await page.goto("/cuenta/seguridad");
  const deletion = main(page).getByRole("form", { name: "Eliminar cuenta" });
  const password = deletion.getByLabel(/^Contraseña actual/);
  const enable = main(page).getByRole("form", {
    name: "Activar la verificación en dos pasos",
  });

  // Also while it is being shown.
  await enable.getByLabel("Contraseña").fill(PASSWORD);
  await password.fill(PASSWORD);
  await deletion.getByRole("button", { name: "Mostrar la clave" }).click();
  await deletion.getByRole("checkbox").check();
  await actSignedOut(
    page,
    deletion.getByRole("button", { name: /^Eliminar cuenta/ }),
  );
  await expect(password).toHaveValue("");
  await expect(enable.getByLabel("Contraseña")).toHaveValue("");

  // The key to scan, with a code.
  await enable.getByLabel("Contraseña").fill(PASSWORD);
  await enable.getByRole("button", { name: /^Activar/ }).click();
  await expect(page.getByTestId("totp-secret")).toBeVisible();
  await page.getByLabel("Código de 6 dígitos").fill("123456");
  await actSignedOut(
    page,
    page.getByRole("button", { name: "Confirmar y activar" }),
  );
  await expect(page.getByTestId("totp-secret")).toHaveCount(0);
  await expect(enable).toBeVisible();

  // The backup codes just shown.
  await enable.getByLabel("Contraseña").fill(PASSWORD);
  await enable.getByRole("button", { name: /^Activar/ }).click();
  const secret = (await page.getByTestId("totp-secret").innerText()).trim();
  await page.getByLabel("Código de 6 dígitos").fill(await totp(secret));
  await page.getByRole("button", { name: "Confirmar y activar" }).click();
  const codes = page.getByRole("list", { name: "Códigos de respaldo" });
  await expect(codes).toBeVisible();
  const [first] = await codes.getByRole("listitem").allInnerTexts();
  expect(first).toBeTruthy();
  await password.fill(PASSWORD);
  await deletion.getByRole("checkbox").check();
  await actSignedOut(
    page,
    deletion.getByRole("button", { name: /^Eliminar cuenta/ }),
  );
  expect(await page.content()).not.toContain(first);
  await expect(
    main(page).getByText("La verificación en dos pasos está activada."),
  ).toBeVisible();
});

test("the second factor tells an ended session and a failure of ours from a wrong code", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  await page.goto("/cuenta/seguridad");
  const enable = main(page).getByRole("form", {
    name: "Activar la verificación en dos pasos",
  });
  const activate = enable.getByRole("button", { name: /^Activar/ });
  const alert = main(page).getByRole("alert");
  const answer = (path: string, status: number, code?: string) =>
    page.route(
      `**/api/auth/two-factor/${path}`,
      (route) => route.fulfill({ status, json: code ? { code } : {} }),
      { times: 1 },
    );

  await enable.getByLabel("Contraseña").fill(PASSWORD);
  await answer("enable", 500);
  await activate.click();
  await expect(alert).toContainText("por un problema nuestro");
  await expect(alert).not.toContainText("contraseña no es correcta");
  await activate.click();

  const code = page.getByLabel("Código de 6 dígitos");
  const confirm = page.getByRole("button", { name: "Confirmar y activar" });
  await code.fill("000000");
  await answer("verify-totp", 500);
  await confirm.click();
  await expect(alert).toContainText("por un problema nuestro");
  await confirm.click();
  await expect(alert).toContainText("No hemos podido activar la verificación");

  // What the server answers when another tab has closed this session.
  await answer("verify-totp", 401, "UNAUTHORIZED");
  await confirm.click();
  await expectHidden(page);
  await resume(page).click();
  await activateMfa(page);

  await page.goto("/entrar/verificacion");
  await code.fill("000000");
  await answer("verify-totp", 500);
  await page.getByRole("button", { name: "Verificar" }).click();
  await expect(page.locator('[role="alert"][data-slot="alert"]')).toContainText(
    "por un problema nuestro",
  );
});

test("an analysis in progress stops asking while there is no session", async ({
  page,
}) => {
  await demoStudent(page);
  const { analyses } = await (
    await page.request.get("/api/estudiante/analisis")
  ).json();
  const queued = analyses.find(
    (a: { status: string }) => a.status === "queued",
  );
  let asked = 0;
  page.on("request", (request) => {
    if (request.url().includes("/api/estudiante/analisis/")) asked += 1;
  });
  for (const path of [`/estudiante/analisis/${queued.id}`, "/estudiante"]) {
    await page.goto(path);
    await expect(main(page).getByRole("heading").first()).toBeVisible();
    const cookies = await page.context().cookies();
    await page.context().clearCookies();
    await expect(notice(page)).toBeVisible({ timeout: 20_000 });
    asked = 0;
    await page.waitForTimeout(9_000);
    expect(asked).toBe(0);
    await page.context().addCookies(cookies);
    await resume(page).click();
    await expect.poll(() => asked, { timeout: 30_000 }).toBeGreaterThan(0);
  }
});

test("the way back keeps the item that was open and nothing that was searched", async ({
  page,
}) => {
  const id = "3f1c2a4e-0b6d-4c1e-9a57-1d2e3f4a5b6c";
  for (const [path, back = path] of [
    [`/estudiante/plan?asignatura=${id}`],
    [`/estudiante/plan?destino=${id}&asignatura=${id}`],
    [`/estudiante/analisis/${id}?bloque=${id}`],
    [`/estudiante/propuestas/${id}`],
    ["/estudiante/plan?destino=texto+libre", "/estudiante/plan"],
  ] as const) {
    await page.goto(path);
    await expectPath(page, "/entrar");
    expect(new URL(page.url()).searchParams.get("siguiente")).toBe(back);
  }

  await demoStudent(page);
  await page.goto("/estudiante/comparar?q=Brno");
  await actSignedOut(
    page,
    main(page)
      .getByRole("button", { name: /destinos en estudio$/ })
      .first(),
    "/estudiante/comparar",
  );
  await expect(page).toHaveURL(/\?q=Brno$/);
});

test("saved destinations, notes, analyses, profile, courses and documents", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await demoStudent(page);

  await page.goto("/estudiante/comparar/guardados");
  await actSignedOut(
    page,
    main(page)
      .getByRole("button", { name: /finalistas: / })
      .first(),
  );
  // The note saves itself: its text stays in the field.
  const note = main(page)
    .getByRole("textbox", { name: /^Tu nota sobre / })
    .first();
  const cookies = await page.context().cookies();
  await page.context().clearCookies();
  await note.fill("Nota sin sesión");
  await expectHidden(page);
  await page.context().addCookies(cookies);
  await resume(page).click();
  await expect(note).toHaveValue("Nota sin sesión");
  await note.focus();
  await note.blur();
  await expect(main(page).getByText("Nota guardada")).toBeVisible();

  await page.goto("/estudiante/analisis");
  await actSignedOut(
    page,
    main(page)
      .getByRole("button", { name: /^(Volver a analizar|Analizar)/ })
      .first(),
  );

  await page.goto("/estudiante/contexto");
  await actSignedOut(
    page,
    main(page).getByRole("button", { name: "Francés", exact: true }),
  );
  // Deleting is confirmed again after signing in.
  await page.getByRole("button", { name: "Borrar mi perfil" }).click();
  await actSignedOut(
    page,
    page.getByRole("button", { name: "Confirmar borrado" }),
  );
  await expect(
    page.getByRole("button", { name: "Confirmar borrado" }),
  ).toHaveCount(0);

  await page.goto("/estudiante/documentos");
  await actSignedOut(
    page,
    main(page)
      .getByRole("button", { name: /^Descargar PDF/ })
      .first(),
  );

  await page.goto("/estudiante/asignaturas");
  const course = main(page).getByRole("checkbox").first();
  const checked = await course.isChecked();
  await course.click();
  await actSignedOut(
    page,
    page.getByRole("button", { name: "Guardar selección" }).first(),
  );
  expect(await course.isChecked()).toBe(!checked);
  // Leave without the unsaved-changes prompt.
  await course.click();
});

test("versions of a proposal: save, recover, delete the draft and create another", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await demoStudent(page);
  await openDraftEditor(page);
  await actSignedOut(
    page,
    page.getByRole("button", { name: "Guardar como versión" }),
  );
  await expect(
    page.getByRole("button", { name: "Guardar como versión" }),
  ).toBeEnabled();

  const recover = page.getByRole("button", {
    name: "Recuperar esta versión, la 1",
  });
  await recover.click();
  await actSignedOut(
    page,
    page.getByRole("button", { name: "Sí, recuperarla" }),
  );
  await expect(recover).toBeEnabled();

  const remove = page.getByRole("button", { name: /^Eliminar borrador/ });
  await remove.click();
  const confirm = page.getByRole("button", { name: /^(Sí|Confirmar)/ });
  await actSignedOut(page, confirm);
  await confirm.click();
  await expectPath(page, "/estudiante/propuestas");

  await page.goto("/estudiante/propuestas?nueva=1");
  await page.locator("#proposal-destination").selectOption({ index: 1 });
  await actSignedOut(
    page,
    page.getByRole("button", { name: "Crear borrador" }),
    "/estudiante/propuestas",
  );
});

test("unsaved courses: the notice stays usable, Back waits and another account takes nothing", async ({
  page,
  browser,
}) => {
  const email = await demoStudent(page);
  const other = await otherStudent(browser);
  const statistics = page.getByRole("checkbox", { name: /Estadística II/ });
  async function endWhileSaving() {
    await page.goto("/estudiante/plan");
    await page
      .getByRole("navigation", { name: "Principal" })
      .getByRole("link", { name: "Asignaturas", exact: true })
      .click();
    await expectPath(page, "/estudiante/asignaturas");
    await statistics.press("Space");
    await expect(statistics).not.toBeChecked();
    const cookies = await page.context().cookies();
    await page.context().clearCookies();
    await page.getByRole("button", { name: "Guardar selección" }).click();
    await expectHidden(page);
    return cookies;
  }

  const cookies = await endWhileSaving();
  // Back does not leave, nor does it open a question nobody can see.
  await page.evaluate(() => window.history.back());
  await expectHidden(page);
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await page.context().addCookies(cookies);
  await resume(page).click();
  await expect(main(page)).toBeVisible();
  await expectPath(page, "/estudiante/asignaturas");
  await expect(statistics).not.toBeChecked();

  // The browser itself asks before the edit is lost.
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Guardar selección" }).click();
  await expectHidden(page);
  const asked = page.waitForEvent("dialog");
  const link = notice(page).getByRole("link", { name: /^Entrar aquí/ });
  await Promise.all([
    asked.then((dialog) => {
      expect(dialog.type()).toBe("beforeunload");
      return dialog.accept();
    }),
    link.click(),
  ]);
  await expectPath(page, "/entrar");
  await fillSignIn(page, email);
  await expectPath(page, "/estudiante/asignaturas");
  await expect(statistics).toBeChecked();

  // The edit is thrown away without a question for another account.
  await endWhileSaving();
  await page.context().addCookies(other.cookies);
  await resume(page).click();
  await expect(page).toHaveURL(/\/estudiante$/);
  await expect(notice(page)).toHaveCount(0);
  await expect(main(page)).toBeVisible();
  await page.goto("/estudiante/asignaturas");
  await expect(statistics).toBeChecked();
  await other.close();
});

/** A proposal whose session ended with a title that was not saved. */
async function endWithTitle(page: Page, title: string) {
  await openDraftEditor(page);
  await page.getByLabel("Título de la propuesta").fill(title);
  const cookies = await page.context().cookies();
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await expectHidden(page);
  await expect(notice(page)).toContainText(
    "Puede que lo último que has pedido no se haya guardado. Compruébalo al volver.",
  );
  await page.context().addCookies(cookies);
}

test("what was written survives a connection lost while the page comes back", async ({
  page,
}) => {
  await demoStudent(page);
  await endWithTitle(page, "Sin guardar");
  let dropped = 0;
  await page.route(
    (url) => url.searchParams.has("_rsc"),
    (route) => {
      dropped += 1;
      return route.abort("connectionreset");
    },
  );
  // Next loads the whole page instead: the browser asks first.
  const asked = page.waitForEvent("dialog");
  await resume(page).click();
  const question = await asked;
  expect(question.type()).toBe("beforeunload");
  await question.dismiss();
  expect(dropped).toBeGreaterThan(0);
  await expect(notice(page)).toContainText("No hemos podido comprobar");
  await expectHidden(page);

  await page.unrouteAll();
  await resume(page).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(page.getByLabel("Título de la propuesta")).toHaveValue(
    "Sin guardar",
  );
});

test("coming back does not wait for ever for an answer", async ({ page }) => {
  test.setTimeout(90_000);
  await demoStudent(page);
  await endWithTitle(page, "Sin guardar");
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/auth/get-session*", async (route) => {
    await held;
    await route.abort().catch(() => {});
  });
  await resume(page).click();
  await expect(
    notice(page).getByRole("button", { name: "Comprobando…" }),
  ).toBeVisible();
  await expect(notice(page)).toContainText("No hemos podido comprobar", {
    timeout: 20_000,
  });
  answer();
  await page.unrouteAll();

  // The same for the page itself, which may still fail after that.
  let fail = () => {};
  const waiting = new Promise<void>((resolve) => {
    fail = resolve;
  });
  await page.route(
    (url) => url.searchParams.has("_rsc"),
    async (route) => {
      await waiting;
      await route.abort("connectionreset").catch(() => {});
    },
  );
  await resume(page).click();
  await expect(
    notice(page).getByRole("button", { name: "Comprobando…" }),
  ).toBeVisible();
  await expect(notice(page)).toContainText("No hemos podido comprobar", {
    timeout: 20_000,
  });
  const asked = page.waitForEvent("dialog");
  fail();
  await (await asked).dismiss();
  await page.unrouteAll();
  await resume(page).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(page.getByLabel("Título de la propuesta")).toHaveValue(
    "Sin guardar",
  );
});
