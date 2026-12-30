import { closeDb } from "@ea/db";
import { loadUserActorByEmail } from "@ea/identity";
import { closeJobs } from "@ea/jobs";
import { getStudentContext, saveStudentContext } from "@ea/mobility";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { expectPath, newEmail, signUpAndVerify, test } from "./helpers.ts";

// What one page of the student area does to the others: a change made in one
// is seen in the rest, and nobody is moved or loses work without knowing.

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

const DEMO = "(demostración)";

async function openDemo(page: Page) {
  const email = newEmail();
  await signUpAndVerify(page, email);
  const { userId, destinations } = await seedDemo(email, new Date());
  const [bologna = "", brno = "", lodz = ""] = destinations;
  return { email, userId, bologna, brno, lodz };
}

async function setAnalysis(
  userId: string,
  destinationId: string,
  status: string,
) {
  const db = new pg.Client({
    connectionString: process.env.DATABASE_ADMIN_URL,
  });
  await db.connect();
  await db
    .query(
      `UPDATE engine.analysis SET status = $3::text,
         completed_at = CASE WHEN $3::text = 'running' THEN NULL ELSE now() END
       WHERE user_id = $1 AND destination_institution_id = $2`,
      [userId, destinationId, status],
    )
    .finally(() => db.end());
}

const menu = (page: Page) =>
  page.getByRole("navigation", { name: "Principal" });
const title = (page: Page, name: string | RegExp) =>
  page.getByRole("heading", { level: 1, name });
const card = (page: Page) =>
  page.getByRole("link", { name: /^Tu propuesta para/ });

test("changing the period asks to analyse again, on the analysis and in its list", async ({
  page,
}) => {
  const { email } = await openDemo(page);
  const actor = await loadUserActorByEmail(email);
  const current = await getStudentContext(actor);
  if (!current.ok || !current.context) throw new Error("context");
  const c = current.context;
  await page.goto("/estudiante/analisis");
  const row = page.getByRole("listitem").filter({ hasText: `Bolonia ${DEMO}` });
  await expect(row).not.toContainText("Vuelve a analizar");
  const saved = await saveStudentContext(actor, {
    institutionId: c.institutionId,
    degreeId: c.degreeId,
    studyPlanId: c.studyPlanId,
    academicYear: c.academicYear,
    period: "S1",
    languages: c.languages,
    originCourseIds: c.originCourseIds,
  });
  if (!saved.ok) throw new Error(saved.error);

  await page.reload();
  await expect(row).toContainText("Vuelve a analizar");
  await row.getByRole("link").click();
  await expect(
    page.getByText(
      "Has guardado tus asignaturas o tu perfil después de este análisis.",
    ),
  ).toBeInViewport();
  const again = page.getByRole("button", { name: "Volver a analizar" });
  await expect(again).toHaveCount(1);
  await expect(again).toBeInViewport();
});

test("the editor of a proposal asks before losing changes, and only then", async ({
  page,
}) => {
  await openDemo(page);
  await page.goto("/estudiante");
  await card(page).click();
  await page.getByText("Editar la propuesta", { exact: true }).click();
  await page.getByText("Datos de la propuesta", { exact: true }).click();
  const field = page.getByLabel("Título de la propuesta");
  await field.fill("Un título sin guardar");
  const ask = page.getByRole("dialog", { name: "¿Salir sin guardar?" });
  const address = page.url();

  await menu(page).getByRole("link", { name: "Calendario" }).click();
  await expect(ask).toBeVisible();
  await expect(
    ask.getByRole("button", { name: "Seguir editando" }),
  ).toBeFocused();
  await ask.getByRole("button", { name: "Seguir editando" }).click();
  await expect(field).toHaveValue("Un título sin guardar");
  expect(page.url()).toBe(address);

  await page.evaluate(() => window.history.back());
  await expect(ask).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ask).toBeHidden();
  expect(page.url()).toBe(address);

  const [unload] = await Promise.all([
    page.waitForEvent("dialog"),
    page.evaluate(() => window.setTimeout(() => window.location.reload(), 0)),
  ]);
  expect(unload.type()).toBe("beforeunload");
  await unload.dismiss();

  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(title(page, "Un título sin guardar")).toBeVisible();
  await menu(page).getByRole("link", { name: "Calendario" }).click();
  await expectPath(page, "/estudiante/plazos");

  // Leaving without saving is possible, and loses only what was said.
  await page.goBack();
  await page.getByText("Editar la propuesta", { exact: true }).click();
  await page.getByText("Datos de la propuesta", { exact: true }).click();
  await field.fill("Otro que se pierde");
  await menu(page).getByRole("link", { name: "Calendario" }).click();
  await ask.getByRole("button", { name: "Salir sin guardar" }).click();
  await expectPath(page, "/estudiante/plazos");
});

test("a doubt that was written and not added is not lost without asking", async ({
  page,
}) => {
  await openDemo(page);
  await page.goto("/estudiante");
  await card(page).click();
  await page.getByText("Editar la propuesta", { exact: true }).click();
  const doubt = page.locator("#new-doubt");
  await doubt.fill("¿Cuenta el laboratorio?");
  const ask = page.getByRole("dialog", { name: "¿Salir sin guardar?" });
  await menu(page).getByRole("link", { name: "Calendario" }).click();
  await ask.getByRole("button", { name: "Seguir editando" }).click();
  await expect(doubt).toHaveValue("¿Cuenta el laboratorio?");
  await doubt.fill(" ");
  await menu(page).getByRole("link", { name: "Calendario" }).click();
  await expectPath(page, "/estudiante/plazos");
});

test("without a session only its notice is open, and nothing of the student stays in the browser", async ({
  page,
}) => {
  const { bologna } = await openDemo(page);
  const remembered = async () =>
    (await page.context().cookies()).some((c) => c.name === "destino-actual");
  await page.goto(`/estudiante?destino=${bologna}`);
  await expect.poll(remembered).toBe(true);
  await card(page).click();
  await page.getByText("Editar la propuesta", { exact: true }).click();
  await page.getByText("Datos de la propuesta", { exact: true }).click();
  await page.getByLabel("Título de la propuesta").fill("Sin guardar");
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(
    "**/api/estudiante/propuestas/borradores/*",
    async (route) => {
      await held;
      await route.fulfill({ status: 401, json: { error: "unauthenticated" } });
    },
  );
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  // It waits for the answer, which is that there is no session.
  await menu(page).getByRole("link", { name: "Calendario" }).click();
  answer();
  await expect(
    page.getByRole("dialog", { name: "Tu sesión ha terminado" }),
  ).toBeVisible();
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  expect(await remembered()).toBe(false);
});

test("signing out forgets the destination", async ({ page }) => {
  const { bologna } = await openDemo(page);
  const remembered = async () =>
    (await page.context().cookies()).some((c) => c.name === "destino-actual");
  await page.goto(`/estudiante/plan?destino=${bologna}`);
  await expect.poll(remembered).toBe(true);
  // Expired with no page open to see it.
  const mine = await page.context().cookies();
  await page.context().clearCookies({ name: /session/ });
  await page.goto("/estudiante");
  await expectPath(page, "/entrar");
  await expect.poll(remembered).toBe(false);
  await page.context().addCookies(mine);
  await page.goto("/cuenta/seguridad");
  await expect.poll(remembered).toBe(true);
  await page
    .locator("main")
    .getByRole("button", { name: "Cerrar sesión" })
    .click();
  await expectPath(page, "/entrar");
  await expect.poll(remembered).toBe(false);
});

test("a page that updates itself stays in its destination, whatever another tab opened", async ({
  page,
}) => {
  test.slow();
  const { userId, bologna, brno } = await openDemo(page);
  const other = await page.context().newPage();
  const views = [
    ["/estudiante/plan", title(page, /^Tu semestre en Bolonia/)],
    [
      "/estudiante",
      page.getByRole("region", { name: /^Tu semestre en Bolonia/ }),
    ],
  ] as const;
  for (const [path, view] of views) {
    await setAnalysis(userId, bologna, "running");
    await other.goto(`/estudiante?destino=${bologna}`);
    await expect
      .poll(async () =>
        (await page.context().cookies())
          .find((c) => c.name === "destino-actual")
          ?.value.endsWith(bologna),
      )
      .toBe(true);
    await page.goto(path);
    await expect(view).toBeVisible();
    await other.goto(`/estudiante/plan?destino=${brno}`);
    await expect
      .poll(async () =>
        (await page.context().cookies())
          .find((c) => c.name === "destino-actual")
          ?.value.endsWith(brno),
      )
      .toBe(true);
    await page.bringToFront();
    await setAnalysis(userId, bologna, "completed");
    await expect(
      page.getByText(`Bolonia ${DEMO} ya está analizado.`),
    ).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1_000);
    await expect(view).toBeVisible();
  }
});

const lastOpened = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === "destino-actual")
    ?.value;

test("the menu of a page does not follow what another tab opens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { bologna, brno } = await openDemo(page);
  await page.goto(`/estudiante?destino=${bologna}`);
  await expect(card(page)).toContainText("Bolonia");
  const other = await page.context().newPage();
  await other.goto(`/estudiante/plan?destino=${brno}`);
  await expect
    .poll(async () => (await lastOpened(page))?.endsWith(brno))
    .toBe(true);
  await page.bringToFront();
  const toggle = page.getByRole("button", { name: "Menú completo" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(card(page)).toContainText("Bolonia");
});

test("opening a proposal without chosen courses also remembers its destination", async ({
  page,
}) => {
  const { userId, bologna, brno } = await openDemo(page);
  const db = new pg.Client({
    connectionString: process.env.DATABASE_ADMIN_URL,
  });
  await db.connect();
  await db
    .query(
      "UPDATE mobility.student_context SET origin_course_ids = '{}' WHERE user_id = $1",
      [userId],
    )
    .finally(() => db.end());
  await page.goto(`/estudiante?destino=${brno}`);
  await expect
    .poll(async () => (await lastOpened(page))?.endsWith(brno))
    .toBe(true);
  await page.goto("/estudiante/propuestas");
  await page
    .locator('main a[href^="/estudiante/propuestas/"]')
    .filter({ hasText: "Bolonia" })
    .first()
    .click();
  await expect
    .poll(async () => (await lastOpened(page))?.endsWith(bologna))
    .toBe(true);
});

test("the profile asks before losing changes, and not once they are undone", async ({
  page,
}) => {
  await openDemo(page);
  await page.goto("/estudiante/contexto");
  const ask = page.getByRole("dialog", { name: "¿Salir sin guardar?" });
  // Nothing has been changed yet.
  await menu(page).getByRole("link", { name: "Calendario" }).click();
  await expectPath(page, "/estudiante/plazos");
  await page.goBack();
  await page.getByRole("button", { name: "Editar Periodo" }).click();
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  await menu(page).getByRole("link", { name: "Calendario" }).click();
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Seguir editando" }).click();
  await page.getByRole("radio", { name: "Segundo semestre" }).check();
  await menu(page).getByRole("link", { name: "Calendario" }).click();
  await expectPath(page, "/estudiante/plazos");
});

test("an analysis does not bring back a student who has gone elsewhere", async ({
  page,
}) => {
  const { userId, bologna } = await openDemo(page);
  await setAnalysis(userId, bologna, "failed");
  await page.goto("/estudiante/analisis");
  await page
    .getByRole("listitem")
    .filter({ hasText: `Bolonia ${DEMO}` })
    .getByRole("link")
    .click();
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/estudiante/analisis", async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  const asked = page.waitForRequest(
    (r) =>
      r.method() === "POST" && r.url().endsWith("/api/estudiante/analisis"),
  );
  // Exact: the list has one for each destination, with its name.
  await page
    .getByRole("button", { name: "Volver a analizar", exact: true })
    .click();
  await asked;
  await menu(page).getByRole("link", { name: "Calendario" }).click();
  await expectPath(page, "/estudiante/plazos");
  const answered = page.waitForResponse("**/api/estudiante/analisis");
  answer();
  await (await answered).finished();
  // Long enough for the navigation that must not happen.
  await page.waitForTimeout(1_000);
  await expectPath(page, "/estudiante/plazos");
});

test("the home, the menu and the semester speak of the destination opened last", async ({
  page,
}) => {
  const { brno, bologna } = await openDemo(page);
  await page.goto("/estudiante");
  await expect(card(page)).toContainText(`Bolonia ${DEMO}`);
  await page
    .getByRole("region", { name: /guardados/i })
    .getByRole("link", { name: /^Brno/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`destino=${brno}`));
  const semester = page.getByRole("region", { name: /^Tu semestre en Brno/ });
  await expect(semester).toBeVisible();
  // Without a proposal for Brno the menu has none, and the home says of the other.
  await expect(card(page)).toHaveCount(0);
  await expect(
    page.getByText("La que tienes para otro destino sigue en tus propuestas."),
  ).toBeVisible();

  await menu(page).getByRole("link", { name: "Plan de estudios" }).click();
  await menu(page).getByRole("link", { name: "Tu semestre" }).click();
  await expect(title(page, /^Tu semestre en Brno/)).toBeVisible();
  await page.goto("/estudiante");
  await expect(semester).toBeVisible();
  await semester
    .getByRole("link", { name: `Abrir tu semestre en Brno ${DEMO}` })
    .click();
  await expect(title(page, /^Tu semestre en Brno/)).toBeVisible();

  // Chosen in the calendar, it is the one of the rest too.
  await page.goto("/estudiante/plazos");
  await page
    .getByRole("navigation", { name: "Filtrar por destino" })
    .getByRole("link", { name: /^Bolonia/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`destino=${bologna}`));
  await expect(card(page)).toContainText(`Bolonia ${DEMO}`);
  await page.goto("/estudiante/plan");
  await expect(title(page, /^Tu semestre en Bolonia/)).toBeVisible();
});

test("taking out a destination says where its proposal is", async ({
  page,
}) => {
  const { bologna, brno } = await openDemo(page);
  await page.goto(`/estudiante?destino=${bologna}`);
  await expect(card(page)).toBeVisible();
  await page.goto("/estudiante/comparar/guardados");
  const notice = page.getByRole("status").filter({ hasText: "Has quitado" });

  // A finalist first goes back to the others.
  for (const name of ["Brno", "Bolonia"])
    await page
      .getByRole("button", { name: `Quitar de finalistas: ${name} ${DEMO}` })
      .click();
  // Brno has none: nothing is said of a proposal.
  await page
    .getByRole("button", {
      name: `Guardar Brno ${DEMO} en destinos en estudio`,
      pressed: true,
    })
    .click();
  await expect(notice).toContainText(`Has quitado Brno ${DEMO}`);
  await expect(notice).not.toContainText("propuesta");
  await page.getByRole("button", { name: /^Deshacer: Brno/ }).click();
  await expect(page.locator(`[data-saved="${brno}"]`)).toBeVisible();

  await page
    .getByRole("button", {
      name: `Guardar Bolonia ${DEMO} en destinos en estudio`,
      pressed: true,
    })
    .click();
  await expect(notice).toContainText(
    "Tu propuesta se conserva en Mis propuestas.",
  );
  await expect(card(page)).toHaveCount(0);
  await notice.getByRole("link", { name: "Mis propuestas" }).click();
  await expectPath(page, "/estudiante/propuestas");
  await expect(
    page.locator("main").getByText("Propuesta para Bolonia").first(),
  ).toBeVisible();

  // The home and the semester agree on the next one.
  await page.goto("/estudiante");
  await expect(
    page.getByRole("region", { name: /^Tu semestre en Brno/ }),
  ).toBeVisible();
  await page.goto("/estudiante/plan");
  await expect(title(page, /^Tu semestre en Brno/)).toBeVisible();
});

test("the pages that wait for an analysis change when it ends", async ({
  page,
}) => {
  test.slow();
  const { userId, bologna } = await openDemo(page);
  for (const path of [
    "/estudiante/comparar",
    "/estudiante/comparar/guardados",
    `/estudiante/plan?destino=${bologna}`,
    "/estudiante/analisis",
  ]) {
    await setAnalysis(userId, bologna, "running");
    await page.goto(path);
    // The semester only says it of the courses without a join.
    if (!path.startsWith("/estudiante/plan"))
      await expect(page.locator("main")).toContainText("Analizando");
    await setAnalysis(userId, bologna, "completed");
    await expect(
      page.getByText(`Bolonia ${DEMO} ya está analizado.`),
    ).toBeVisible({ timeout: 15_000 });
  }

  // Nobody is looking: it asks for nothing.
  await setAnalysis(userId, bologna, "running");
  await page.goto("/estudiante/analisis");
  await page.evaluate(() =>
    Object.defineProperty(document, "hidden", { value: true }),
  );
  let asked = 0;
  page.on("request", (r) => {
    if (r.url().includes("/api/estudiante/analisis/")) asked += 1;
  });
  await page.waitForTimeout(6_000);
  expect(asked).toBe(0);
});

test("asking for the state of an analysis always has an answer", async ({
  page,
}) => {
  const { userId, bologna } = await openDemo(page);
  await setAnalysis(userId, bologna, "running");
  await page.goto("/estudiante/analisis");
  await page
    .getByRole("listitem")
    .filter({ hasText: `Bolonia ${DEMO}` })
    .getByRole("link")
    .click();
  await page.getByRole("button", { name: "Comprobar estado" }).click();
  await expect(page.getByText("Sigue en curso.")).toBeVisible();
});

test("a saved version opens its proposal from Documentos", async ({ page }) => {
  await openDemo(page);
  await page.goto("/estudiante/documentos");
  await page.getByRole("link", { name: "Abrir la propuesta" }).click();
  await expect(page).toHaveURL(/\/estudiante\/propuestas\/.+/);
  await expect(title(page, "Propuesta para Bolonia")).toBeVisible();
});

test("a link pressed as soon as the semester opens is followed", async ({
  page,
}) => {
  await openDemo(page);
  for (let i = 0; i < 3; i++) {
    await page.goto("/estudiante");
    const menu = page.getByRole("navigation", { name: "Principal" });
    await menu.getByRole("link", { name: /^Plan de estudios/ }).click();
    await menu.getByRole("link", { name: "Asignaturas" }).click();
    await expectPath(page, "/estudiante/asignaturas");
    // Nothing brings the student back.
    await page.waitForTimeout(500);
    await expectPath(page, "/estudiante/asignaturas");
  }
});

test("an answer that comes late does not bring the student back", async ({
  page,
}) => {
  const { bologna, brno } = await openDemo(page);
  await page.goto(`/estudiante/plan?destino=${bologna}`);
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/estudiante/propuestas/**", async (route) => {
    await held;
    await route.continue();
  });
  const sent = page.waitForRequest("**/api/estudiante/propuestas/**");
  const answered = page.waitForResponse("**/api/estudiante/propuestas/**");
  await page
    .getByRole("button", { name: "Completar con lo que encaja" })
    .click();
  await sent;
  await menu(page).getByRole("link", { name: "Inicio" }).click();
  await page
    .getByRole("region", { name: /guardados/i })
    .getByRole("link", { name: /^Brno/ })
    .click();
  const semester = page.getByRole("region", { name: /^Tu semestre en Brno/ });
  await expect(semester).toBeVisible();
  answer();
  expect((await answered).ok()).toBe(true);
  // Time for the page to be drawn again.
  await page.waitForTimeout(1_000);
  await expect(page).toHaveURL(new RegExp(`destino=${brno}`));
  await expect(semester).toBeVisible();
  await page.goto("/estudiante");
  await expect(semester).toBeVisible();
});
