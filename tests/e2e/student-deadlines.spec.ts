import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { containsForbiddenAcademicTerm } from "@ea/engine";
import { saveCall } from "@ea/institutions";
import { closeJobs } from "@ea/jobs";
import { expect, type Page } from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import {
  attachRandomAuthIp,
  expectPath,
  newEmail,
  signUpAndVerify,
  test,
  waitForAnimations,
} from "./helpers.ts";

const path = "/estudiante/plazos";
test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

async function accessible(page: Page) {
  await waitForAnimations(page);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
    [],
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

test("a visitor must sign in and a new student can reach Plazos from the palette", async ({
  page,
}) => {
  await page.goto(path);
  await expectPath(page, "/entrar");
  expect(new URL(page.url()).searchParams.get("siguiente")).toBe(path);
  await signUpAndVerify(page, newEmail());
  await page
    .getByRole("button", { name: /Busca asignatura, destino o sección/ })
    .click();
  const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
  await expect(palette.getByRole("option", { name: "Plazos" })).toBeVisible();
  await palette.getByRole("combobox").fill("plazos");
  await page.keyboard.press("Enter");
  await expectPath(page, path);
  await expect(
    page.getByRole("link", { name: "Completar mi perfil" }),
  ).toHaveAttribute("href", "/estudiante/contexto");
  await accessible(page);
});

test("one call across four destinations, full dates, evidence, filtering and keyboard access", async ({
  page,
  browser,
}, info) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  const now = new Date();
  const { origin, destinations } = await seedDemo(email, now);
  const data = await page.request.get("/api/estudiante/cribado");
  const { screening } = await data.json();
  const call = screening.destinations[0].offers[0];
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
  }).format(now);
  const date = (n: number) =>
    new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
  const display = (n: number) =>
    new Intl.DateTimeFormat("es-ES", {
      dateStyle: "long",
      timeZone: "UTC",
    }).format(new Date(date(n)));
  const url = "https://example.test/movilidad";
  const event = (
    key: string,
    label: string,
    endsAt: string | null,
    sourceQuote: string,
  ) => ({ key, label, endsAt, sourceQuote, sourceUrl: `${url}/${key}` });
  const result = await saveCall(
    call.callId,
    {
      programmeId: call.programmeId,
      institutionId: origin,
      academicYear: call.academicYear,
      title: "Movilidad internacional · 2026/27",
      applicationOpensAt: date(-5),
      applicationClosesAt: date(3),
      sourceUrl: url,
      sourceQuote: `El plazo de solicitud termina el ${display(3)}. La solicitud se presenta en el portal de movilidad.`,
      deadlines: [
        event(
          "correction",
          "Subsanación",
          date(8),
          `El plazo para subsanar termina el ${display(8)}.`,
        ),
        event(
          "agreement",
          "Acuerdo de estudios",
          date(42),
          `Entrega del acuerdo hasta el ${display(42)}.`,
        ),
        event(
          "housing",
          "Alojamiento",
          date(52),
          `El plazo de alojamiento finaliza el ${display(52)}.`,
        ),
        event(
          "appeal",
          "Alegaciones",
          null,
          "Cinco días hábiles tras la notificación.",
        ),
        event(
          "old",
          "Acreditación de idioma",
          date(-8),
          `Presentación de certificado hasta el ${display(-8)}.`,
        ),
      ],
    },
    "synthetic-deadlines",
  );
  expect(result.ok).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/estudiante");
  await page.getByRole("link", { name: "Ver todos los plazos" }).click();
  await expectPath(page, path);
  const nav = page.getByRole("navigation", { name: "Principal" });
  await expect(nav.getByRole("link", { name: "Plazos" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const next = page.getByRole("region", { name: "Próximos plazos" });
  await expect(next.getByRole("article")).toHaveCount(4);
  const application = next.getByRole("article", { name: "Solicitud de plaza" });
  await expect(
    application.getByRole("link", { name: /Abrir la fuente/ }),
  ).toHaveAttribute("href", url);
  await expect(
    page.getByRole("region", { name: "Por comprobar" }),
  ).toContainText("Alegaciones");
  await expect(
    page.getByRole("region", { name: "Plazos pasados" }),
  ).toContainText("Acreditación de idioma");
  expect(
    containsForbiddenAcademicTerm(
      (await page.locator("main").textContent()) ?? "",
    ),
  ).toBe(false);
  for (const [width, height] of [
    [1440, 1000],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.reload();
      await expect(application).toBeVisible();
      await accessible(page);
      await page.screenshot({
        path: info.outputPath(`plazos-${width}-${colorScheme}.png`),
        fullPage: true,
      });
    }
  }
  await page
    .locator("summary")
    .filter({ hasText: "Todos los destinos" })
    .click();
  await expect(
    page
      .getByRole("navigation", { name: "Filtrar por destino" })
      .getByRole("link", { name: /Bolonia/ }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await application.getByText("Destinos y ofertas").click();
  await expect(
    application.getByRole("link", { name: /Bolonia/ }),
  ).toBeVisible();
  const calendar = page.getByRole("region", { name: "Calendario de plazos" });
  const heading = calendar.getByRole("heading");
  const original = (await heading.textContent()) ?? "";
  await calendar
    .getByRole("button", { name: "Mes siguiente con plazos" })
    .click();
  await expect(heading).not.toHaveText(original);
  await calendar.getByRole("link").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("article:target")).toBeFocused();
  await page
    .getByRole("navigation", { name: "Filtrar por destino" })
    .getByRole("link", { name: /Bolonia/ })
    .click();
  await expect(application).not.toContainText("Brno");
  await expect(application).toContainText("Bolonia");
  const other = await browser.newContext();
  try {
    await attachRandomAuthIp(other);
    const second = await other.newPage();
    await signUpAndVerify(second, newEmail());
    await second.goto(`${path}?destino=${destinations[0]}`);
    await expect(second.getByRole("heading", { name: "Plazos" })).toBeVisible();
    await expect(second.getByRole("main")).not.toContainText("Bolonia");
    await expect(second.getByRole("article")).toHaveCount(0);
  } finally {
    await other.close();
  }
  const saved = await page.request.get("/api/estudiante/destinos");
  expect((await saved.json()).interests).toHaveLength(4);
  expect((await page.request.delete("/api/estudiante/destinos")).ok()).toBe(
    true,
  );
  await page.goto(path);
  await expect(
    page.getByRole("link", { name: "Explorar destinos" }),
  ).toBeVisible();
});
