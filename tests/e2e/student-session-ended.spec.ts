import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import { expect, type Locator, type Page } from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import {
  expectPath,
  newEmail,
  PASSWORD,
  signUpAndVerify,
  test,
} from "./helpers.ts";

// The session can end with the page open. What the student does next says so
// and offers to sign in and come back, with the page as it was, instead of
// asking to try again what cannot work.

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

const notice = (page: Page) =>
  page.getByRole("dialog", { name: "Tu sesión ha terminado" });
const RETRY = /int[ée]ntalo de nuevo|vuelve a intentarlo/i;

async function demoStudent(page: Page): Promise<string> {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email, new Date());
  return email;
}

async function fillSignIn(page: Page, email: string) {
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
}

/** Acts without a session, checks the notice and gives the session back. */
async function actSignedOut(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  const cookies = await page.context().cookies();
  const { pathname, search } = new URL(page.url());
  await page.context().clearCookies();
  await target.click();
  await expect(notice(page)).toBeVisible();
  await expect(
    notice(page).getByRole("link", { name: "Entrar en otra pestaña" }),
  ).toHaveAttribute(
    "href",
    `/entrar?siguiente=${encodeURIComponent(pathname + search)}`,
  );
  await notice(page).getByRole("button", { name: "Cerrar" }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText(RETRY);
  expect(new URL(page.url()).pathname).toBe(pathname);
  await expect(target).toBeEnabled();
  await page.context().addCookies(cookies);
}

test("«Tu semestre» stays as it was and the change works after signing in elsewhere", async ({
  page,
}) => {
  const email = await demoStudent(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/estudiante/plan");
  const total = page.getByRole("main").getByText(/^\d+(,\d+)? de 30 ECTS$/);
  await expect(total).toHaveText("18 de 30 ECTS");
  const join = page.getByRole("button", {
    name: "Unir con Reti di Calcolatori",
  });

  await page.context().clearCookies();
  await join.click();
  await expect(notice(page)).toBeVisible();
  await expect(total).toHaveText("18 de 30 ECTS");
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);

  const [other] = await Promise.all([
    page.context().waitForEvent("page"),
    notice(page).getByRole("link", { name: "Entrar en otra pestaña" }).click(),
  ]);
  await fillSignIn(other, email);
  await expectPath(other, "/estudiante/plan");
  await other.close();

  await notice(page).getByRole("button", { name: "Cerrar" }).click();
  await join.click();
  await expect(total).toHaveText("24 de 30 ECTS");
});

test("an edited draft keeps its text until the student decides, and signing in returns to it", async ({
  page,
}) => {
  const email = await demoStudent(page);
  const { drafts } = await (
    await page.request.get("/api/estudiante/propuestas/borradores")
  ).json();
  const pathname = `/estudiante/propuestas/${drafts[0].id}`;
  await page.goto(pathname);
  await page.getByText("Editar la propuesta", { exact: true }).click();
  await page.getByText("Datos de la propuesta", { exact: true }).click();
  const title = page.getByLabel("Título de la propuesta");
  await title.fill("Escrito sin sesión");
  await actSignedOut(
    page,
    page.getByRole("button", { name: "Guardar borrador" }),
  );
  await expect(title).toHaveValue("Escrito sin sesión");

  await page.context().clearCookies();
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await notice(page)
    .getByRole("link", { name: "Entrar aquí y volver a esta página" })
    .click();
  await expectPath(page, "/entrar");
  await fillSignIn(page, email);
  await expectPath(page, pathname);

  // Opening the page itself without a session also comes back to it.
  await page.context().clearCookies();
  await page.reload();
  await expectPath(page, "/entrar");
  expect(new URL(page.url()).searchParams.get("siguiente")).toBe(pathname);
});

test("every other action of the student says that the session has ended", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await demoStudent(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const main = page.getByRole("main");

  await page.goto("/estudiante/comparar");
  await actSignedOut(
    page,
    main.getByRole("button", { name: /destinos en estudio$/ }).first(),
  );

  await page.goto("/estudiante/comparar/guardados");
  await actSignedOut(
    page,
    main.getByRole("button", { name: /finalistas: / }).first(),
  );
  // The note saves itself: its text stays in the field.
  const note = main.getByRole("textbox", { name: /^Tu nota sobre / }).first();
  const cookies = await page.context().cookies();
  await page.context().clearCookies();
  await note.fill("Nota sin sesión");
  await expect(notice(page)).toBeVisible();
  await page.context().addCookies(cookies);
  await notice(page).getByRole("button", { name: "Cerrar" }).click();
  await expect(note).toHaveValue("Nota sin sesión");
  await note.blur();
  await expect(main.getByText("Nota guardada")).toBeVisible();

  await page.goto("/estudiante/analisis");
  await actSignedOut(
    page,
    main.getByRole("button", { name: /^(Volver a analizar|Analizar)/ }).first(),
  );

  await page.goto("/estudiante/contexto");
  await actSignedOut(
    page,
    main.getByRole("button", { name: "Francés", exact: true }),
  );

  await page.goto("/estudiante/documentos");
  await actSignedOut(
    page,
    main.getByRole("button", { name: /^Descargar PDF/ }).first(),
  );

  await page.goto("/estudiante/asignaturas");
  const course = main.getByRole("checkbox").first();
  const checked = await course.isChecked();
  await course.click();
  await actSignedOut(
    page,
    page.getByRole("button", { name: "Guardar selección" }).first(),
  );
  expect(await course.isChecked()).toBe(!checked);
  // Leave without the unsaved-changes prompt.
  await course.click();

  await page.goto("/cuenta/seguridad");
  const form = main.getByRole("form", { name: "Eliminar cuenta" });
  await form.getByLabel(/^Contraseña actual/).fill(PASSWORD);
  await form.getByRole("checkbox").check();
  await actSignedOut(page, form.getByRole("button", { name: /^Eliminar/ }));
});
