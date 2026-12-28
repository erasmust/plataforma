import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { getFileStore } from "@ea/files";
import { grantTeamRole } from "@ea/identity";
import { extractCaptureWithConnector, listCaptureReviews } from "@ea/sources";
import { expect, type Page } from "@playwright/test";
import { privateCatalogueFixture } from "../fixtures/private-course-cards.ts";
import {
  removedEmail,
  seedReviewBackoffice,
  seedReviewPlanVariants,
} from "../fixtures/review-backoffice.ts";
import {
  activateMfa,
  expectPath,
  newEmail,
  signUpAndVerify,
  test,
} from "./helpers.ts";

const paths = [
  "/equipo/fuentes",
  "/equipo/revision",
  "/equipo/cobertura",
] as const;
const originalPath = (id: string) => `/api/equipo/revision/${id}/original`;
const detailPath = (id: string) => `/equipo/revision?captura=${id}`;
const privateCardPath = `${detailPath(randomUUID())}&ficha=X-SYN-A`;

async function checkAxe(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    violations.filter(
      ({ impact }) => impact === "serious" || impact === "critical",
    ),
  ).toEqual([]);
}

test("a visitor must sign in to use all review routes", async ({ page }) => {
  for (const path of paths) {
    await page.goto(path);
    await expectPath(page, "/entrar");
    expect(new URL(page.url()).searchParams.get("siguiente")).toBe(path);
  }
  await page.goto(privateCardPath);
  await expectPath(page, "/entrar");
  expect((await page.request.get(originalPath(randomUUID()))).status()).toBe(
    401,
  );
});

test("a signed-in student cannot use any review route", async ({ page }) => {
  await signUpAndVerify(page, newEmail());
  for (const path of paths) expect((await page.goto(path))?.status()).toBe(403);
  expect((await page.goto(privateCardPath))?.status()).toBe(403);
  expect((await page.request.get(originalPath(randomUUID()))).status()).toBe(
    403,
  );
});

test("team without MFA is gated on all review routes", async ({ page }) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await grantTeamRole({ email });
  for (const path of paths) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/cuenta\/seguridad\?motivo=equipo$/);
  }
  await page.goto(privateCardPath);
  await expect(page).toHaveURL(/\/cuenta\/seguridad\?motivo=equipo$/);
  expect((await page.request.get(originalPath(randomUUID()))).status()).toBe(
    403,
  );
});

test("team with MFA reviews guides, publishes to the public catalog and checks coverage", async ({
  page,
}) => {
  const fixture = await seedReviewBackoffice(getFileStore()).finally(closeDb);
  const variants = await seedReviewPlanVariants(fixture.institutionId).finally(
    closeDb,
  );
  const email = newEmail();
  await signUpAndVerify(page, email);
  await grantTeamRole({ email });
  await page.goto("/cuenta/seguridad");
  await activateMfa(page);
  await page.goto("/equipo");

  await page.getByRole("link", { name: "Fuentes", exact: true }).click();
  const source = page.getByRole("listitem").filter({
    has: page.getByRole("link", { name: fixture.source.url, exact: true }),
  });
  await expect(source.getByText("Permitido", { exact: true })).toBeVisible();
  await expect(
    source.getByText("Sin reserva detectada", { exact: true }),
  ).toBeVisible();
  await expect(
    source.getByRole("link", { name: "Consultar aviso legal" }),
  ).toHaveAttribute("href", "https://example.test/condiciones");
  await expect(
    source.getByText("Resumen de condiciones ficticio."),
  ).toBeVisible();
  await checkAxe(page);

  await page.getByRole("link", { name: "Volver al equipo" }).click();
  await page.getByRole("link", { name: "Revisión de capturas" }).click();
  const rejectedLink = page.getByRole("link", {
    name: new RegExp(fixture.rejected.title),
  });
  await rejectedLink.click();
  await expect(
    page.getByRole("heading", { name: "Informe de calidad" }),
  ).toBeVisible();
  await expect(page.getByText("Falta el campo «Idiomas».")).toBeVisible();
  await expect(
    page.getByText(/Datos personales eliminados: [1-9]/),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Fragmentos limpios" })
      .getByText(fixture.rejected.content),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Abrir la guía pública/ }),
  ).toHaveAttribute("href", fixture.rejected.url);
  await expect(
    page.getByRole("link", { name: "Descargar el original capturado" }),
  ).toHaveAttribute("href", originalPath(fixture.rejected.id));
  expect(
    await page.locator("html").evaluate((node) => node.outerHTML),
  ).not.toContain(removedEmail);
  const response = await page.request.get(originalPath(fixture.rejected.id));
  expect(response.status()).toBe(200);
  expect(response.headers()).toMatchObject({
    "content-disposition": expect.stringMatching(/^attachment/),
    "content-type": "application/octet-stream",
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
  });
  expect(await response.body()).toEqual(fixture.rejected.bytes);
  expect((await page.request.get(originalPath("incorrecto"))).status()).toBe(
    400,
  );

  await checkAxe(page);
  await page
    .getByLabel("Nota de revisión")
    .fill("Nota ficticia de seguimiento");
  await page.getByRole("button", { name: "Anotar", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Nota guardada." }),
  ).toBeVisible();
  await expect(page.getByText("Nota ficticia de seguimiento")).toBeVisible();
  await expect(rejectedLink).toBeVisible();

  await page.getByLabel("Nota de revisión").fill("Motivo ficticio del rechazo");
  await page.getByRole("button", { name: "Rechazar", exact: true }).click();
  await page.getByRole("button", { name: "Confirmar rechazo" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Captura rechazada." }),
  ).toBeVisible();
  await expect(page.getByText("Motivo ficticio del rechazo")).toBeVisible();
  await expect(rejectedLink).toHaveCount(0);

  const publishLink = page.getByRole("link", {
    name: new RegExp(fixture.published.title),
  });
  await publishLink.click();
  await page.getByLabel("Curso académico").fill("2026-27");
  await page.getByLabel("Periodo normalizado").selectOption("S1");
  const plans = page.getByRole("group", {
    name: "Planes de estudios (opcional)",
  });
  const variantName = ({ centreName, validUntil }: typeof variants.north) =>
    `${variants.degreeName} · ${variants.code} · ${centreName} · Vigencia del ${variants.validFrom} al ${validUntil}`;
  // The superseded version cannot be published, so it is not offered.
  await expect(
    plans.getByRole("checkbox", {
      name: variantName(variants.north),
      exact: true,
    }),
  ).toHaveCount(0);
  for (const variant of [variants.south, variants.northRevision]) {
    const name = variantName(variant);
    const checkbox = plans.getByRole("checkbox", { name, exact: true });
    await expect(checkbox).toHaveValue(variant.id);
    await expect(checkbox).not.toBeChecked();
    const evidence = plans.getByRole("link", {
      name: `Ficha oficial del plan (nueva pestaña) ${name}`,
      exact: true,
    });
    await expect(evidence).toHaveAttribute("href", variant.sourceUrl);
    await expect(evidence).toHaveAttribute("target", "_blank");
    await expect(
      plans.getByText(variant.sourceQuote, { exact: true }),
    ).toBeVisible();
  }
  const north = plans.getByRole("checkbox", {
    name: variantName(variants.northRevision),
    exact: true,
  });
  await north.press("Space");
  await expect(north).toBeChecked();
  await expect(
    plans.getByRole("checkbox", {
      name: variantName(variants.south),
      exact: true,
    }),
  ).not.toBeChecked();
  await north.press("Space");
  await expect(north).not.toBeChecked();

  const primaryPlan = plans.getByRole("checkbox", { name: /PLAN-REV/ });
  const sharedPlan = plans.getByRole("checkbox", { name: /PLAN-COMPARTIDO/ });
  const otherPlan = plans.getByRole("checkbox", { name: /PLAN-OTRO/ });
  await expect(primaryPlan).not.toBeChecked();
  await expect(sharedPlan).not.toBeChecked();
  await expect(otherPlan).not.toBeChecked();
  await primaryPlan.check();
  await sharedPlan.check();
  await page.getByRole("button", { name: "Publicar", exact: true }).click();
  const summary = page.getByRole("group", { name: "Revisa antes de publicar" });
  await expect(summary).toContainText("PLAN-REV");
  await expect(summary).toContainText("PLAN-COMPARTIDO");
  await expect(summary).not.toContainText("PLAN-OTRO");
  await checkAxe(page);
  await summary.getByRole("button", { name: "Confirmar publicación" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Edición publicada en el catálogo." }),
  ).toBeVisible();
  await expect(publishLink).toHaveCount(0);

  await page.goto(detailPath(fixture.purged.id));
  await expect(
    page.getByText("Original eliminado por retención", { exact: true }),
  ).toBeVisible();
  expect(
    (await page.request.get(originalPath(fixture.purged.id))).status(),
  ).toBe(410);
  await page.goto(detailPath(fixture.absent.id));
  await expect(
    page.getByText("Original no disponible", { exact: true }),
  ).toBeVisible();
  expect(
    (await page.request.get(originalPath(fixture.absent.id))).status(),
  ).toBe(404);

  await page.getByRole("link", { name: "Volver al equipo" }).click();
  await page.getByRole("link", { name: "Cobertura de guías" }).click();
  const counts = (table: string, label: string | RegExp) =>
    page
      .getByRole("table", { name: table })
      .getByRole("row")
      .filter({ has: page.getByRole("rowheader", { name: label }) })
      .getByRole("cell");
  await expect(
    counts("Por institución o destino", fixture.institutionName),
  ).toHaveText(["1", "4", "0", "1", "1"]);
  await expect(counts("Por plan de estudios", /PLAN-REV/)).toHaveText([
    "2",
    "2",
    "0",
    "1",
    "1",
  ]);
  await expect(counts("Por plan de estudios", /PLAN-COMPARTIDO/)).toHaveText([
    "1",
    "1",
    "0",
    "0",
    "1",
  ]);
  await expect(counts("Por plan de estudios", /PLAN-OTRO/)).toHaveText([
    "0",
    "0",
    "0",
    "0",
    "0",
  ]);
  await checkAxe(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("heading", { name: "Cobertura de guías", level: 1 }),
  ).toBeVisible();
  expect(await page.locator("html").evaluate((node) => node.scrollWidth)).toBe(
    390,
  );
  await checkAxe(page);

  await page.goto("/catalogo");
  await page
    .getByRole("link", {
      name: new RegExp(`^${fixture.institutionName} \\d+ titulaci`),
    })
    .click();
  await page
    .getByRole("link", { name: fixture.degreeName, exact: true })
    .click();
  const courseHeading = {
    name: `${fixture.published.code} · ${fixture.published.title}`,
    exact: true,
  };
  await expect(page.getByRole("heading", courseHeading)).toHaveCount(2);
  for (const plan of ["PLAN-REV", "PLAN-COMPARTIDO"]) {
    const region = page.getByRole("region", {
      name: `Plan de estudios ${plan}`,
      exact: true,
    });
    await expect(region.getByRole("heading", courseHeading)).toBeVisible();
  }
  await expect(
    page.getByRole("heading", { name: new RegExp(fixture.rejected.title) }),
  ).toHaveCount(0);
});

test("team with MFA reads private course evidence without changing the capture review", async ({
  page,
}) => {
  const { captureId, source } = await privateCatalogueFixture();
  await extractCaptureWithConnector(captureId);
  const before = await listCaptureReviews(captureId);
  const email = newEmail();
  await signUpAndVerify(page, email);
  await grantTeamRole({ email });
  await page.goto("/cuenta/seguridad");
  await activateMfa(page);
  await page.goto("/equipo/revision");
  await page.getByRole("link").filter({ hasText: source.url }).click();
  await expect(
    page.getByRole("button", { name: "Publicar", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("link", { name: "X-SYN-A · Taller I", exact: true })
    .click();
  const card = page.getByRole("region", {
    name: "X-SYN-A · Taller I",
    exact: true,
  });
  await expect(card.getByText("Contenidos · Página 14")).toBeVisible();
  await expect(card.getByText("Contenido exclusivo alfa.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Rechazar", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("link", { name: "X-SYN-B · Taller II", exact: true })
    .click();
  await expect(
    page.getByText("COURSE DESCRIPTION: NA.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Contenido exclusivo alfa.")).toHaveCount(0);
  await checkAxe(page);
  expect(await listCaptureReviews(captureId).finally(closeDb)).toEqual(before);
});
