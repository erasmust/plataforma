import { grantTeamRole } from "@ea/identity";
import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import {
  activateMfa,
  expectPath,
  newEmail,
  signUpAndVerify,
  test,
} from "./helpers.ts";

const path = "/equipo/instituciones";
const protectedRoutes = [
  path,
  `${path}/centros?crear=1`,
  `${path}/planes?crear=1`,
] as const;
const citation = "Guía académica ficticia de la institución.";
const sourceUrl = "https://example.test/guia";
const academicYearPlanCode = "TEST-CURSO";
const academicYear = "2026-27";
const academicYearMissingCourseQuote =
  "Plan TEST-CURSO acreditado según guía ficticia sin curso.";
const academicYearMissingVersionQuote =
  "Guía ficticia vigente durante el curso 2026-27 sin indicar versión.";
const academicYearCitation =
  "Plan TEST-CURSO acreditado para el curso 2026-27 según guía ficticia.";
const updatedAcademicYearCitation =
  "Plan TEST-CURSO confirmado para el curso 2026/27 en revisión ficticia.";
const studyPlanInvalidMessage =
  "En la vigencia por curso, la cita literal debe incluir el código de versión aislado y ese curso.";
const isoDatePattern = /\d{4}-\d{2}-\d{2}/;

async function create(
  page: Page,
  heading: string,
  values: Record<string, string>,
) {
  await page.getByRole("link", { name: heading, exact: true }).click();
  await expect(
    page.getByRole("heading", { name: heading, level: 1 }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Crear registro" }).click();
  for (const [label, value] of Object.entries(values)) {
    const field = page.getByLabel(label, { exact: true });
    if (await field.evaluate((element) => element.tagName === "SELECT")) {
      await field.selectOption({ label: value });
    } else {
      await field.fill(value);
    }
  }
  await page.getByLabel("URL de la fuente").fill(sourceUrl);
  await page.getByLabel("Cita literal").fill(citation);
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("status")).toHaveText("Registro guardado.");
}

async function submitAndExpectStudyPlanRejection(page: Page) {
  const responsePromise = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `${path}/planes`,
  );
  await page.getByRole("button", { name: "Guardar" }).click();
  await responsePromise;
  const errorAlert = page.locator("#institution-form-error");
  await expect(errorAlert).toBeFocused();
  await expect(errorAlert).toContainText(studyPlanInvalidMessage);
  await expect(page.getByRole("button", { name: "Guardar" })).toBeEnabled();
  await expect(
    page.getByRole("radio", { name: "Curso académico único", exact: true }),
  ).toBeChecked();
  await expect(page.getByLabel("Código", { exact: true })).toHaveValue(
    academicYearPlanCode,
  );
  await expect(
    page.getByLabel("Curso académico acreditado", { exact: true }),
  ).toHaveValue(academicYear);
  await expect(page.getByLabel("Vigente desde")).toHaveCount(0);
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === `${path}/planes` &&
      url.searchParams.get("crear") === "1",
  );
}

function academicYearPlanCards(page: Page) {
  return page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: academicYearPlanCode, exact: true }),
  });
}

async function expectAcademicYearPlanCard(
  card: Locator,
  expectedQuote: string,
) {
  await expect(
    card.getByText("Curso académico acreditado", { exact: true }),
  ).toBeVisible();
  await expect(card.getByText(academicYear, { exact: true })).toBeVisible();
  await expect(card.getByText(expectedQuote, { exact: true })).toBeVisible();
  await expect(
    card.getByRole("link", { name: "Consultar la fuente" }),
  ).toHaveAttribute("href", sourceUrl);
  await expect(card.getByText("Vigente desde")).toHaveCount(0);
  await expect(card.getByText("Vigente hasta (opcional)")).toHaveCount(0);
  await expect(card).not.toContainText(isoDatePattern);
}

async function expectDatePlanPreserved(page: Page) {
  const datePlanCards = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: "TEST-PLAN", exact: true }),
  });
  await expect(datePlanCards).toHaveCount(2);
  await expect(
    datePlanCards.getByText("Vigente desde", { exact: true }),
  ).toHaveCount(2);
  await expect(
    datePlanCards.getByText("2026-09-01", { exact: true }),
  ).toHaveCount(2);
  await expect(
    datePlanCards.getByText("Curso académico acreditado"),
  ).toHaveCount(0);
}

async function createAcademicYearStudyPlan(page: Page, degree: string) {
  await page
    .getByRole("link", { name: "Planes de estudio", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Planes de estudio", level: 1 }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Crear registro" }).click();

  await expect(
    page.getByRole("radio", { name: "Fechas exactas", exact: true }),
  ).toBeChecked();
  await page
    .getByRole("radio", { name: "Curso académico único", exact: true })
    .check();
  await expect(
    page.getByLabel("Curso académico acreditado", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Vigente desde")).toHaveCount(0);
  await expect(page.getByLabel("Vigente hasta (opcional)")).toHaveCount(0);

  await page
    .getByLabel("Titulación", { exact: true })
    .selectOption({ label: degree });
  await page.getByLabel("Código", { exact: true }).fill(academicYearPlanCode);
  await page
    .getByLabel("Curso académico acreditado", { exact: true })
    .fill(academicYear);
  await page.getByLabel("URL de la fuente").fill(sourceUrl);

  await page.getByLabel("Cita literal").fill(academicYearMissingCourseQuote);
  await submitAndExpectStudyPlanRejection(page);

  await page.getByLabel("Cita literal").fill(academicYearMissingVersionQuote);
  await submitAndExpectStudyPlanRejection(page);

  await page.getByLabel("Cita literal").fill(academicYearCitation);
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("status")).toHaveText("Registro guardado.");
  await expectPath(page, `${path}/planes`);

  const cards = academicYearPlanCards(page);
  await expect(cards).toHaveCount(1);
  await expectAcademicYearPlanCard(cards, academicYearCitation);
  await expectDatePlanPreserved(page);
}

async function verifyAcademicYearNavigation(page: Page, degree: string) {
  await page
    .getByRole("link", { name: "Cohortes de ingreso", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Cohortes de ingreso", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("listitem").filter({ hasText: academicYearPlanCode }),
  ).toHaveCount(0);
  await expect(
    page.getByText(`TEST-PLAN · ${degree} · 2026-09-01 · Versión anterior`),
  ).toBeVisible();

  await page.getByRole("link", { name: "Crear registro" }).click();
  const planSelect = page.getByLabel("Plan de estudio", { exact: true });
  await expect(planSelect).toBeVisible();
  await expect(
    planSelect.locator("option", {
      hasText: `${academicYearPlanCode} · ${degree} · Curso ${academicYear} · Última versión`,
    }),
  ).toHaveCount(1);
  await expect(
    planSelect.locator("option", {
      hasText: `TEST-PLAN · ${degree} · 2026-09-01 · Última versión`,
    }),
  ).toHaveCount(1);

  await page
    .getByRole("link", { name: "Planes de estudio", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Planes de estudio", level: 1 }),
  ).toBeVisible();
  const cards = academicYearPlanCards(page);
  await expect(cards).toHaveCount(1);
  await expectAcademicYearPlanCard(cards, academicYearCitation);
}

async function editAcademicYearStudyPlan(page: Page) {
  await page
    .getByRole("link", { name: `Editar ${academicYearPlanCode}`, exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Editar", level: 2 }),
  ).toBeVisible();
  await expect(
    page.getByRole("radio", { name: "Curso académico único", exact: true }),
  ).toBeChecked();
  await expect(
    page.getByRole("radio", { name: "Fechas exactas", exact: true }),
  ).not.toBeChecked();
  await expect(page.getByLabel("Titulación", { exact: true })).toBeDisabled();
  await expect(page.getByLabel("Código", { exact: true })).toHaveValue(
    academicYearPlanCode,
  );
  await expect(
    page.getByLabel("Curso académico acreditado", { exact: true }),
  ).toHaveValue(academicYear);
  await expect(page.getByLabel("Vigente desde")).toHaveCount(0);
  await expect(page.getByLabel("Vigente hasta (opcional)")).toHaveCount(0);
  await expect(page.getByLabel("Cita literal")).toHaveValue(
    academicYearCitation,
  );

  await page.getByLabel("Cita literal").fill(updatedAcademicYearCitation);
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("status")).toHaveText("Registro guardado.");
  await expectPath(page, `${path}/planes`);

  await page.reload();
  const cards = academicYearPlanCards(page);
  await expect(cards).toHaveCount(2);
  await expectAcademicYearPlanCard(
    cards.filter({ hasText: "Versión anterior" }),
    academicYearCitation,
  );
  await expectAcademicYearPlanCard(
    cards.filter({
      has: page.getByRole("link", {
        name: `Editar ${academicYearPlanCode}`,
        exact: true,
      }),
    }),
    updatedAcademicYearCitation,
  );
  await expectDatePlanPreserved(page);
}

async function expectDatePlanEditPreserved(page: Page) {
  await page
    .getByRole("link", { name: "Editar TEST-PLAN", exact: true })
    .click();
  await expect(
    page.getByRole("radio", { name: "Fechas exactas", exact: true }),
  ).toBeChecked();
  await expect(page.getByLabel("Vigente desde", { exact: true })).toHaveValue(
    "2026-09-01",
  );
  await expect(page.getByLabel("Curso académico acreditado")).toHaveCount(0);
}

async function curateAcademicYearStudyPlan(page: Page, degree: string) {
  await createAcademicYearStudyPlan(page, degree);
  await verifyAcademicYearNavigation(page, degree);
  await editAcademicYearStudyPlan(page);
  await expectDatePlanEditPreserved(page);
}

test("global team with 2FA can curate sourced institutions and their academic records", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await grantTeamRole({ email });
  await page.goto(path);
  await expectPath(page, "/cuenta/seguridad");
  await activateMfa(page);

  await page.goto("/equipo");
  await page.getByRole("link", { name: "Instituciones" }).click();
  await expectPath(page, path);
  await page.getByRole("link", { name: "Crear registro" }).click();
  await page.getByLabel("Código", { exact: true }).fill("TEST-WEB");
  await page.getByLabel("Nombre").fill("Universidad ficticia");
  await page.getByLabel("País").fill("País ficticio");
  await page.getByLabel("Sitio web").fill("https://example.test");
  await page.getByLabel("URL de la fuente").fill(sourceUrl);
  await page.getByLabel("Cita literal").fill("   ");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.locator("#institution-form-error")).toBeFocused();
  await expect(page.getByLabel("Nombre")).toHaveValue("Universidad ficticia");

  await page.getByLabel("Cita literal").fill(citation);
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("status")).toHaveText("Registro guardado.");
  await expect(
    page.getByRole("link", { name: "Consultar la fuente" }),
  ).toHaveAttribute("href", sourceUrl);

  await page.getByRole("link", { name: "Editar Universidad ficticia" }).click();
  await page.getByLabel("Nombre").fill("Institución ficticia");
  await page.getByLabel("Cita literal").fill("Cita ficticia actualizada.");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(
    page.getByRole("heading", { name: "Institución ficticia" }),
  ).toBeVisible();
  await expect(page.getByText("Cita ficticia actualizada.")).toBeVisible();

  await create(page, "Centros", {
    Institución: "Institución ficticia",
    Nombre: "Centro ficticio",
  });
  await create(page, "Titulaciones", {
    Institución: "Institución ficticia",
    "Centro (opcional)": "Centro ficticio",
    Nombre: "Titulación ficticia",
    "Nivel académico": "Grado ficticio",
  });
  const degree = "Titulación ficticia · Institución ficticia";
  await create(page, "Planes de estudio", {
    Titulación: degree,
    Código: "TEST-PLAN",
    "Vigente desde": "2026-09-01",
  });
  await create(page, "Cohortes de ingreso", {
    "Plan de estudio": `TEST-PLAN · ${degree} · 2026-09-01 · Última versión`,
    "Curso de ingreso": "2026-27",
  });
  await create(page, "Vocabulario", {
    Institución: "Institución ficticia",
    Clave: "TEST-TERM",
    Término: "Término ficticio",
    "Ámbito de uso": "Movilidad ficticia",
    "Vigente desde": "2026-09-01",
  });

  await page
    .getByRole("link", { name: "Planes de estudio", exact: true })
    .click();
  await page.getByRole("link", { name: "Editar TEST-PLAN" }).click();
  await page
    .getByLabel("Cita literal")
    .fill("Cita ficticia de la versión nueva.");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(
    page.getByRole("heading", { name: "TEST-PLAN", exact: true }),
  ).toHaveCount(2);
  await expect(
    page.getByText("Versión anterior", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Cohortes de ingreso" }).click();
  await expect(
    page.getByText(`TEST-PLAN · ${degree} · 2026-09-01 · Versión anterior`),
  ).toBeVisible();

  await curateAcademicYearStudyPlan(page, degree);
});

test("visitors must sign in to reach institution curation", async ({
  page,
}) => {
  for (const route of protectedRoutes) {
    await page.goto(route);
    await expectPath(page, "/entrar");
    expect(new URL(page.url()).searchParams.get("siguiente")).toBe(
      route.split("?")[0],
    );
  }
});

test("students are forbidden from the registry and its section forms", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  for (const route of protectedRoutes) {
    const response = await page.goto(route);
    expect(response?.status()).toBe(403);
    await expect(
      page.getByRole("heading", { name: "No tienes acceso a esta página" }),
    ).toBeVisible();
  }
});

test("team without 2FA is sent to account security from the registry and its section forms", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await grantTeamRole({ email });
  for (const route of protectedRoutes) {
    await page.goto(route);
    await expectPath(page, "/cuenta/seguridad");
    await expect(
      page.getByText("Verificación en dos pasos obligatoria"),
    ).toBeVisible();
  }
});
