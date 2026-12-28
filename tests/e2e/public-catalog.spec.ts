import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { expect, type Page, test } from "@playwright/test";
import { save, seedPublicCatalog } from "../fixtures/public-catalog.ts";

import { newEmail, signUpAndVerify } from "./helpers.ts";

test("a student can return to their area from the public catalog", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  await page.goto("/catalogo");
  const menu = page.getByRole("navigation", { name: "Principal" });
  await expect(
    menu.getByRole("link", { name: "Fuentes", exact: true }),
  ).toHaveAttribute("aria-current", "true");
  await expect(
    menu.getByRole("link", { name: "Catálogo", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  const link = menu.getByRole("link", { name: "Inicio", exact: true });
  await expect(link).toHaveAttribute("href", "/estudiante");
  await link.click();
  await expect(page).toHaveURL("/estudiante");
});

// The catalogue is public, so its pages keep answering without a session.
test("the student menu goes on the next page once the session ends in another tab", async ({
  page,
}) => {
  const fixture = await seedPublicCatalog().finally(closeDb);
  await signUpAndVerify(page, newEmail());
  await page.goto("/catalogo");
  const menu = page.getByRole("navigation", { name: "Principal" });
  const studentLinks = page.locator('a[href^="/estudiante"]');
  await expect(menu).toBeVisible();
  const other = await page.context().newPage();
  // The welcome of a new account has no menu; the other pages keep it.
  await other.goto("/estudiante/plazos");
  await other.getByRole("button", { name: /^Tu cuenta/ }).click();
  await other.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(other).toHaveURL("/entrar");
  await openInstitution(
    page,
    fixture.institutionId,
    fixture.institutionName,
    "1 titulación",
  );
  await expect(
    page.getByRole("heading", { name: fixture.institutionName, level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("banner")).toBeVisible();
  await expect(menu).toHaveCount(0);
  await expect(studentLinks).toHaveCount(0);
});

test("a visitor can browse current editions and their original guides", async ({
  page,
}) => {
  const fixture = await seedPublicCatalog().finally(closeDb);
  await page.goto("/");

  for (const [link, heading] of [
    ["Catálogo público", "Catálogo público"],
    [`${fixture.institutionName} 1 titulación`, fixture.institutionName],
    [fixture.degreeName, fixture.degreeName],
  ]) {
    await page.getByRole("link", { name: link, exact: true }).click();
    await expect(
      page.getByRole("heading", { name: heading, level: 1, exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("banner")).toHaveCount(1);
    await expect(
      page.getByRole("navigation", { name: "Principal" }),
    ).toHaveCount(0);
    await expect(page.locator('a[href^="/estudiante"]')).toHaveCount(0);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      violations.filter(
        ({ impact }) => impact === "serious" || impact === "critical",
      ),
    ).toEqual([]);
  }

  await expect(page).toHaveURL(
    `/catalogo/${fixture.institutionId}/${fixture.degreeId}`,
  );
  const plan = page.getByRole("region", { name: "Plan de estudios PLAN-PUB" });
  await expect(plan.getByRole("listitem")).toHaveCount(2);
  for (const [index, edition] of fixture.editions.entries()) {
    const name = `${edition.code} · ${edition.title}`;
    const item = plan
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { name }) });
    await expect(
      item.getByText(index === 0 ? "1,1 ECTS" : "4,35 ECTS", { exact: true }),
    ).toBeVisible();
    await expect(
      item.getByText("Primer semestre", { exact: true }),
    ).toBeVisible();
    await expect(item.getByText("English", { exact: true })).toBeVisible();
    await expect(item.getByText("2026/27", { exact: true })).toBeVisible();
    const captureDate = item.locator("time");
    await expect(captureDate).toHaveText(
      index === 0 ? "11 de septiembre de 2026" : "12 de septiembre de 2026",
    );
    await expect(captureDate).toHaveAttribute(
      "datetime",
      edition.capturedAt.toISOString(),
    );
    const original = item.getByRole("link", {
      name: `Consultar la guía original de ${name}`,
    });
    await expect(original).toHaveAttribute("href", edition.sourceUrl);
    await expect(original).toHaveAttribute("rel", "noopener noreferrer");
  }

  await fitsWidths(page);

  const response = await page.request.get(page.url());
  expect(response.ok()).toBe(true);
  const html = await response.text();
  expect(html).toContain(fixture.editions[0].title);
  const dom = await page
    .locator("html")
    .evaluate((element) => element.outerHTML);
  for (const value of fixture.privateStrings) {
    expect(html).not.toContain(value);
    expect(dom).not.toContain(value);
  }
});

async function fitsWidths(page: Page) {
  for (const width of [320, 390, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      )
      .toBeLessThanOrEqual(0);
  }
}

async function openInstitution(
  page: Page,
  id: string,
  name: string,
  description: string,
) {
  const link = page.locator(`a[href="/catalogo/${id}"]`);
  await expect(link).toHaveAccessibleName(`${name} ${description}`);
  await expect(link.getByText(description, { exact: true })).toBeVisible();
  await link.click();
}

test("an institution without degrees never asks to choose one", async ({
  page,
}) => {
  const name = "Institución ficticia sin titulaciones";
  const id = await save("institution", {
    code: crypto.randomUUID(),
    name,
    country: "País ficticio",
    website: "https://example.test/registro",
  }).finally(closeDb);
  await page.goto("/catalogo");
  await fitsWidths(page);
  await openInstitution(page, id, name, "Sin titulaciones todavía");
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  await expect(
    page.getByText("Todavía no hay titulaciones en esta institución."),
  ).toBeVisible();
  await expect(page.getByText(/^Elige una titulación/)).toHaveCount(0);
});

test("a visitor can search a long list and recover from no matches", async ({
  page,
}) => {
  const institutionName = "Institución ficticia con muchas titulaciones";
  const institutionId = await save("institution", {
    code: crypto.randomUUID(),
    name: institutionName,
    country: "País ficticio",
    website: "https://example.test/registro",
  });
  for (const name of [
    "Biología",
    "Economía",
    "Filosofía",
    "Física",
    "Matemáticas",
    "Química",
  ])
    await save("degree", {
      institutionId,
      name: `Grado ficticio en ${name}`,
      level: "Grado ficticio",
    });
  await closeDb();

  await page.goto("/catalogo");
  await openInstitution(page, institutionId, institutionName, "6 titulaciones");
  const degrees = page.getByRole("region", { name: "Titulaciones" });
  await expect(degrees.getByRole("listitem")).toHaveCount(6);
  const search = page.getByRole("searchbox", { name: "Busca una titulación" });
  await search.fill("QUIMICA grado");
  await expect(degrees.getByRole("listitem")).toHaveText([
    /Grado ficticio en Química/,
  ]);
  await expect(degrees.getByText("1 titulación")).toBeVisible();

  await search.fill("astronomía");
  await expect(degrees.getByText("No hay coincidencias")).toBeVisible();
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);
  await fitsWidths(page);
  await page.getByRole("button", { name: "Borrar la búsqueda" }).click();
  await expect(search).toBeFocused();
  await expect(degrees.getByRole("listitem")).toHaveCount(6);

  // A degree without published guides says so, and an unknown one is a 404.
  await page.getByRole("link", { name: "Grado ficticio en Física" }).click();
  await expect(
    page.getByText("Todavía no hay asignaturas publicadas."),
  ).toBeVisible();
  await page.getByRole("link", { name: institutionName }).click();
  await expect(page).toHaveURL(`/catalogo/${institutionId}`);
  const missing = await page.goto(
    `/catalogo/${institutionId}/${crypto.randomUUID()}`,
  );
  expect(missing?.status()).toBe(404);
  await expect(
    page.getByRole("link", { name: "Volver al catálogo" }),
  ).toHaveAttribute("href", "/catalogo");
});
