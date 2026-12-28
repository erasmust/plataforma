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

async function fitsWidths(page: Page, widths: number[]) {
  for (const width of widths) {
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
  await page.goto("/estudiante/propuestas");
  await page
    .getByRole("button", { name: /Buscar asignatura, destino o sección/ })
    .click();
  const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
  await expect(
    palette.getByRole("option", { name: "Calendario" }),
  ).toBeVisible();
  await palette.getByRole("combobox").fill("plazos");
  await page.keyboard.press("Enter");
  await expectPath(page, path);
  await expect(
    page.getByRole("link", { name: "Completar mi perfil" }),
  ).toHaveAttribute("href", "/estudiante/contexto");
  await accessible(page);
});

/** Opens every step of a section and reads the page with its detail. */
async function expectNeutralDetails(
  page: Page,
  section: string,
  count: number,
) {
  const rows = page
    .getByRole("region", { name: section })
    .getByRole("listitem")
    .getByRole("button");
  await expect(rows).toHaveCount(count);
  for (const row of await rows.all()) {
    await row.click();
    await expect(row).toHaveAttribute("aria-current", "true");
    const detail = page.getByRole("article");
    await expect(detail).toBeFocused();
    await expect(detail.locator("blockquote").first()).toBeAttached();
    expect(
      containsForbiddenAcademicTerm(
        (await page.locator("main").textContent()) ?? "",
      ),
    ).toBe(false);
  }
}

/** One shared call with four upcoming steps, one undated and one past. */
async function seedAgenda(
  page: Page,
  extra: { label: string; from?: number; to: number }[] = [],
) {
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
        ...extra.map(({ label, from, to }) => ({
          ...event(
            label.toLowerCase(),
            label,
            date(to),
            `${label}: hasta el ${display(to)}.`,
          ),
          startsAt: from === undefined ? null : date(from),
        })),
      ],
    },
    "synthetic-deadlines",
  );
  expect(result.ok).toBe(true);
  return { url, date, display, destinations };
}

test("one call across four destinations, full dates, evidence, filtering and keyboard access", async ({
  page,
  browser,
}, info) => {
  const { url, display, destinations } = await seedAgenda(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/estudiante");
  await page.getByRole("link", { name: "Ver todos los plazos" }).click();
  await expectPath(page, path);
  const nav = page.getByRole("navigation", { name: "Principal" });
  await expect(nav.getByRole("link", { name: "Calendario" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const next = page.getByRole("region", { name: "Próximos plazos" });
  await expect(next.getByRole("listitem")).toHaveCount(4);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Solicitud de plaza: quedan 3 días",
    }),
  ).toBeVisible();
  // The nearest checked date is open from the start, with its own citation.
  const application = page.getByRole("article", { name: "Solicitud de plaza" });
  await expect(application).toContainText(
    `El plazo de solicitud termina el ${display(3)}.`,
  );
  await expect(
    application.getByRole("link", { name: /Abrir la fuente/ }),
  ).toHaveAttribute("href", url);
  await expect(
    page.getByRole("region", { name: "Por comprobar" }),
  ).toContainText("Alegaciones");
  await expect(
    page.getByRole("region", { name: "Plazos pasados" }),
  ).toContainText("Acreditación de idioma");
  // An undated step keeps its quote and never gets a date of its own.
  await page.getByRole("button", { name: /^Alegaciones/ }).click();
  const undated = page.getByRole("article", { name: "Alegaciones" });
  await expect(undated).toBeFocused();
  await expect(undated).toContainText("Fecha por confirmar");
  await expect(undated).toContainText(
    "Cinco días hábiles tras la notificación.",
  );
  await expect(undated.locator("time")).toHaveCount(0);
  // Only one detail is mounted at a time: read the wording of every one.
  for (const [section, count] of [
    ["Próximos plazos", 4],
    ["Por comprobar", 1],
    ["Plazos pasados", 1],
  ] as const)
    await expectNeutralDetails(page, section, count);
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
  await fitsWidths(page, [1024, 320, 390]);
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

test("a calendar day and a list row open their step by keyboard and on a phone", async ({
  page,
}) => {
  const { date, display } = await seedAgenda(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(path);
  const next = page.getByRole("region", { name: "Próximos plazos" });
  const calendar = page.getByRole("region", { name: "Calendario de plazos" });
  const longMonth = (n: number) =>
    new Intl.DateTimeFormat("es-ES", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(date(n)));
  const day = (n: number) =>
    calendar.getByRole("button", {
      name: new RegExp(`, ${display(n)}$`),
    });
  // Later months are reachable, and a day opens its step with the keyboard.
  await expect(
    calendar.getByRole("heading", { name: longMonth(42) }),
  ).toBeVisible();
  await day(42).focus();
  await page.keyboard.press("Enter");
  const agreement = page.getByRole("article", { name: "Acuerdo de estudios" });
  await expect(agreement).toBeFocused();
  await expect(agreement).toContainText(
    `Entrega del acuerdo hasta el ${display(42)}.`,
  );
  await expect(day(42)).toHaveAttribute("aria-pressed", "true");
  // On a phone the detail follows the lists and leads back to the same row.
  await page.setViewportSize({ width: 390, height: 844 });
  const housing = next.getByRole("button", { name: /^Alojamiento/ });
  await housing.click();
  await expect(
    page.getByRole("article", { name: "Alojamiento" }),
  ).toBeFocused();
  await page.getByRole("button", { name: /Volver a la lista/ }).click();
  await expect(housing).toBeFocused();
});

test("steps sharing a day are chosen one by one and lead back to that day", async ({
  page,
}, info) => {
  const { display } = await seedAgenda(page, [
    { label: "Seguro", to: 8 },
    { label: "Beca", from: 8, to: 20 },
    { label: "Encuesta", to: 0 },
  ]);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(path);
  const calendar = page.getByRole("region", { name: "Calendario de plazos" });
  const shared = calendar.getByRole("button", {
    name: new RegExp(`^Elegir entre 3 plazos del .*, ${display(8)}$`),
  });
  const choices = calendar.getByRole("group", {
    name: `3 trámites el ${display(8)}`,
  });
  await expect(shared).toHaveAttribute("aria-expanded", "false");
  await shared.focus();
  await page.keyboard.press("Enter");
  await expect(shared).toHaveAttribute("aria-expanded", "true");
  await expect(choices).toBeFocused();
  await expect(choices.getByRole("button")).toHaveText([
    /Beca.*Apertura/,
    /Seguro.*Cierre/,
    /Subsanación.*Cierre/,
  ]);
  await accessible(page);
  await page.screenshot({
    path: info.outputPath("plazos-mismo-dia.png"),
    fullPage: true,
  });
  // Each step is one choice away, and the detail returns to the same day.
  for (const label of ["Seguro", "Subsanación"]) {
    await choices.getByRole("button", { name: label }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("article", { name: label })).toBeFocused();
    await page
      .getByRole("button", { name: `Volver al ${display(8)} en el calendario` })
      .click();
    await expect(shared).toBeFocused();
  }
  await choices.getByRole("button", { name: "Seguro" }).focus();
  await page.keyboard.press("Escape");
  await expect(choices).toHaveCount(0);
  await expect(shared).toBeFocused();
  // Today keeps its own mark, clear of the selected step that closes today.
  const today = calendar.locator('button[aria-current="date"]');
  await expect(today).toHaveAccessibleName(
    new RegExp(`^Ir al plazo del .*, ${display(0)}$`),
  );
  await today.click();
  await expect(today).toHaveAttribute("aria-pressed", "true");
  const bar = calendar.locator("[data-today-mark]");
  await expect(bar).toHaveCount(1);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const day = await today.boundingBox();
    const mark = await bar.boundingBox();
    if (!day || !mark) throw new Error("today is not drawn");
    // The selection ring takes four pixels around the day.
    expect(mark.y).toBeGreaterThanOrEqual(day.y + day.height + 4);
  }
  // Several months fit side by side: the column is narrower than the target.
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const circle = await today.locator("[data-day-mark]").boundingBox();
    if (!circle) throw new Error("the day is not drawn");
    expect(Math.abs(circle.width - circle.height), `${width}`).toBeLessThan(1);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await calendar.screenshot({ path: info.outputPath("plazos-hoy.png") });
});

test("keeps the call citation when a matching application milestone conflicts with a third source (#362)", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  const now = new Date();
  const { origin } = await seedDemo(email, now);
  const data = await page.request.get("/api/estudiante/cribado");
  const { screening } = await data.json();
  const call = screening.destinations[0].offers[0];
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
  }).format(now);
  const date = (n: number) =>
    new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
  const callUrl = "https://example.test/movilidad/convocatoria";
  const callQuote =
    "Convocatoria oficial: solicitud del 1 al 20 de diciembre de 2026.";
  const matchingUrl = "https://example.test/movilidad/portal-solicitud";
  const matchingQuote =
    "Portal de movilidad: solicitud del 1 al 20 de diciembre de 2026.";
  const conflictUrl = "https://example.test/movilidad/aviso-ampliacion";
  const conflictQuote =
    "Aviso de ampliación: solicitudes abiertas hasta el 22 de diciembre de 2026.";
  const correctionQuote =
    "Subsanación de solicitudes en el plazo indicado por la convocatoria.";
  const result = await saveCall(
    call.callId,
    {
      programmeId: call.programmeId,
      institutionId: origin,
      academicYear: call.academicYear,
      title: "Movilidad internacional · 2026/27",
      applicationOpensAt: "2026-12-01",
      applicationClosesAt: "2026-12-20",
      sourceUrl: callUrl,
      sourceQuote: callQuote,
      deadlines: [
        {
          key: "solicitud",
          label: "Solicitud",
          startsAt: "2026-12-01",
          endsAt: "2026-12-20",
          sourceUrl: matchingUrl,
          sourceQuote: matchingQuote,
        },
        {
          key: "solicitud",
          label: "Solicitud",
          startsAt: "2026-12-01",
          endsAt: "2026-12-20",
          sourceUrl: matchingUrl,
          sourceQuote: matchingQuote,
        },
        {
          key: "solicitud",
          label: "Solicitud",
          startsAt: "2026-12-01",
          endsAt: "2026-12-22",
          sourceUrl: conflictUrl,
          sourceQuote: conflictQuote,
        },
        {
          key: "subsanacion",
          label: "Subsanación",
          startsAt: null,
          endsAt: date(8),
          sourceUrl: "https://example.test/movilidad/subsanacion",
          sourceQuote: correctionQuote,
        },
      ],
    },
    "synthetic-deadlines-362",
  );
  expect(result.ok).toBe(true);

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(path);
  const pending = page.getByRole("region", { name: "Por comprobar" });
  await expect(pending.getByRole("listitem")).toHaveCount(1);
  await expect(pending).toContainText("Fechas distintas en las fuentes");
  await pending.getByRole("button", { name: /^Solicitud de plaza/ }).click();
  const disputed = page.getByRole("article", { name: "Solicitud de plaza" });
  await expect(disputed).toBeFocused();
  await expect(disputed).toContainText("Fechas distintas en las fuentes");
  await expect(disputed).toContainText(callQuote);
  await expect(disputed).toContainText(matchingQuote);
  await expect(disputed).toContainText(conflictQuote);
  const sourceDetails = disputed.getByRole("region", {
    name: "Comparar las fuentes",
  });
  await expect(sourceDetails.locator("blockquote")).toHaveCount(3);
  const hrefs = await sourceDetails
    .getByRole("link", { name: /Abrir la fuente/ })
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(hrefs).toEqual([callUrl, matchingUrl, conflictUrl]);

  const upcoming = page.getByRole("region", { name: "Próximos plazos" });
  await expect(upcoming.getByRole("listitem")).toHaveCount(1);
  await expect(upcoming).toContainText("Subsanación");
  await expect(upcoming).not.toContainText("Solicitud");
  // A disputed date never reaches the title of the page.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Subsanación: quedan 8 días",
  );
  expect(
    containsForbiddenAcademicTerm(
      (await page.locator("main").textContent()) ?? "",
    ),
  ).toBe(false);
  await accessible(page);
});
