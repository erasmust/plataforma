import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { ANALYSIS_DISCLAIMER, containsForbiddenAcademicTerm } from "@ea/engine";
import { closeJobs } from "@ea/jobs";
import { expect, type Page } from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import {
  newEmail,
  signUpAndVerify,
  test,
  waitForAnimations,
} from "./helpers.ts";

const COMPARISON_PATH = "/estudiante/comparar";
/** The main action once these two are ticked. */
const PAIR = /^Comparar Bolonia.* y Brno/;

async function checkAxe(page: Page) {
  // The detail and the phone sheet fade in; axe must see the final colours.
  await waitForAnimations(page);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    violations.filter(
      ({ impact }) => impact === "serious" || impact === "critical",
    ),
  ).toEqual([]);
}

/** Controls of the page lower than 24 px, or than 44 px on a phone. */
async function smallTargets(page: Page, min: number) {
  return page.evaluate(
    (height) =>
      [...document.querySelectorAll("main :is(a, button, summary)")]
        .map((el) => ({
          name: el.getAttribute("aria-label") ?? el.textContent,
          box: el.getBoundingClientRect(),
        }))
        .filter(({ box }) => box.width > 0 && box.height > 0)
        .filter(({ box }) => box.height < height)
        .map(({ name }) => name),
    min,
  );
}

test.describe("mobile Explorer (#500)", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test.afterAll(async () => {
    await closeJobs();
    await closeDb();
  });

  for (const destination of ["Bolonia", "Brno"]) {
    test(`Enter reopens ${destination} after Escape without duplicate history`, async ({
      page,
    }) => {
      const email = newEmail();
      await signUpAndVerify(page, email);
      await seedDemo(email);
      const filtered = `${COMPARISON_PATH}?q=demo&filtro=estudio&orden=nombre`;
      await page.goto(filtered);
      await expect(
        page.locator("dialog[aria-labelledby=detalle]"),
      ).toBeAttached();
      const rows = page.locator("a[data-destination-row]");
      const first = rows.filter({ hasText: "Bolonia" });
      const other = rows.filter({ hasText: "Brno" });
      // Nothing opens by itself.
      await expect(rows).toHaveCount(4);
      await expect(
        page.locator("[data-destination-row][aria-current]"),
      ).toHaveCount(0);
      const urlOf = (link: typeof first) =>
        link.evaluate((a: HTMLAnchorElement) => a.href);
      const otherUrl = await urlOf(other);
      const historyLength = await page.evaluate(() => history.length);

      const row = rows.filter({ hasText: destination });
      const sheet = page.getByRole("dialog", { name: destination });
      await row.focus();
      for (const action of ["Enter", "Enter", "tap"]) {
        if (action === "tap") await row.tap();
        else await page.keyboard.press("Enter");
        await expect(sheet).toBeVisible();
        await expect(row).toHaveAttribute("aria-current", "true");
        await expect(sheet.locator(":focus")).toHaveCount(1);
        await page.keyboard.press("Escape");
        await expect(sheet).toBeHidden();
        await expect(row).toBeFocused();
      }

      expect(await page.evaluate(() => history.length)).toBe(historyLength + 1);
      if (destination === "Bolonia") {
        await expect(page).toHaveURL(await urlOf(first));
        await other.tap();
        await expect(page.getByRole("dialog", { name: /Brno/ })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(other).toBeFocused();
      }
      await expect(page).toHaveURL(otherUrl);
      await expect(page).toHaveURL(
        /q=demo&filtro=estudio&orden=nombre&destino=/,
      );
      if (destination === "Bolonia") await page.goBack();
      await page.goBack();
      await expect(page).toHaveURL(filtered);
      await expect(
        page.locator("[data-destination-row][aria-current]"),
      ).toHaveCount(0);
      await expect(page.locator("input[type=search]")).toHaveValue("demo");
    });
  }
});

test("Enter on the selected row opens its detail at 640 and 320 px (#63)", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email);
  await closeJobs();
  await closeDb();
  for (const width of [640, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(COMPARISON_PATH);
    await expect(
      page.locator("dialog[aria-labelledby=detalle]"),
    ).toBeAttached();
    const row = page.locator("a[data-destination-row]").first();
    const sheet = page.getByRole("dialog", { name: /demostración/ });
    const url = await row.evaluate((link: HTMLAnchorElement) => link.href);
    await row.focus();
    // The first time it selects the row; the second it is already selected.
    for (let i = 0; i < 2; i++) {
      await page.keyboard.press("Enter");
      await expect(sheet).toBeVisible();
      await expect(row).toHaveAttribute("aria-current", "true");
      await expect(sheet.locator(":focus")).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(row).toBeFocused();
      await expect(page).toHaveURL(url);
    }
  }
});

test("the table shows how each course fits and compares destinations side by side by keyboard and on a phone (M6-20)", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email);
  await closeJobs();
  await closeDb();
  // Wide enough for every column; with less room the last ones go.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(COMPARISON_PATH);

  // One column per chosen course, one row per analysed destination.
  const table = page.getByRole("table", { name: "Destinos analizados" });
  for (const name of [
    "Estadística II",
    "Redes I",
    "Sistemas Operativos",
    "Ingeniería del Software",
    "Inteligencia Artificial",
    "Créditos recomendados",
    "Plazas",
    "Estancia",
  ])
    await expect(table.getByRole("columnheader", { name })).toBeVisible();
  const bologna = table.getByRole("row", { name: /Bolonia/ });
  await expect(bologna).toContainText("de 30 ECTS");
  // A course without a candidate is not a rejection, and it links to its
  // evidence in the Motor.
  await expect(
    bologna.getByRole("link", {
      name: /Ingeniería del Software en Bolonia.*Sin candidata/,
    }),
  ).toHaveAttribute("href", /\/estudiante\/analisis\/.+bloque=curso-/);
  await expect(
    table.getByRole("row", { name: /Brno/ }).getByText("A revisar").first(),
  ).toBeVisible();
  await expect(table.getByRole("row", { name: /Łódź/ })).toContainText(
    "Estamos analizando este destino",
  );

  // Without an analysis: its own block, with the reason.
  const pending = page.getByRole("list", { name: "Destinos sin analizar" });
  await expect(pending.getByRole("listitem")).toHaveCount(1);
  await expect(pending).toContainText("Dresde");
  await expect(pending).toContainText(
    "Una primera comprobación con las normas citadas no deja ninguna asignatura candidata.",
  );

  // What a heading does is its description, not part of its name.
  const plazas = table.getByRole("columnheader", { name: "Plazas" });
  await expect(plazas).toHaveAccessibleName("Plazas");
  await expect(plazas.getByRole("link")).toHaveAccessibleDescription(
    "Ordena la tabla por esta columna",
  );

  expect(await smallTargets(page, 24)).toEqual([]);

  // With less room, the status words do not push the figure out of sight.
  await page.setViewportSize({ width: 768, height: 900 });
  await expect
    .poll(() =>
      table.evaluate((el) => {
        const box = el.parentElement;
        return box ? box.scrollWidth - box.clientWidth : -1;
      }),
    )
    .toBe(0);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Left out by the search: its own block, with the reason.
  await page.goto(`${COMPARISON_PATH}?filtro=ingles`);
  const outside = page.locator("details", {
    hasText: "fuera de lo que buscas",
  });
  await outside.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(
    outside.getByRole("listitem").filter({ hasText: "Dresde" }),
  ).toContainText("Sin docencia en inglés en sus guías");

  // Choose two by keyboard and put them side by side.
  await page.goto(COMPARISON_PATH);
  // The boxes are explained in sight, beside the filters (M6-29).
  const hint = page.getByText("Marca dos o tres destinos");
  await expect(hint).toBeInViewport({ ratio: 1 });
  expect((await hint.boundingBox())?.width).toBeGreaterThan(150);
  for (const name of ["Bolonia", "Brno"]) {
    await page
      .getByRole("link", { name: new RegExp(`^Comparar ${name}`) })
      .focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("link", {
        name: new RegExp(`^Quitar ${name}.* de la comparación$`),
      }),
    ).toBeVisible();
  }
  await page.getByRole("link", { name: PAIR }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/frente-a-frente\?elegidos=.+/);
  await expect(
    page.getByRole("heading", { level: 1, name: /Falta un análisis.+Brno/ }),
  ).toBeFocused();
  const comparison = page.getByRole("table", { name: "Frente a frente" });
  await expect(
    comparison.getByRole("columnheader", { name: /Bolonia/ }),
  ).toBeVisible();
  await expect(
    comparison.getByRole("columnheader", { name: /Brno/ }),
  ).toBeVisible();
  await expect(
    comparison.getByRole("row", { name: /^Estadística II/ }),
  ).toContainText("Statistical Learning");
  await expect(page.getByText(ANALYSIS_DISCLAIMER)).toBeVisible();
  expect(
    containsForbiddenAcademicTerm(
      (await page.locator("body").textContent()) ?? "",
    ),
  ).toBe(false);
  await checkAxe(page);

  // Only the rows that differ: both offers have the same places.
  const places = comparison.getByRole("rowheader", {
    name: "Plazas",
    exact: true,
  });
  await expect(places).toBeVisible();
  await page.getByRole("link", { name: "Solo lo que cambia" }).click();
  await expect(places).toHaveCount(0);

  // Everything fits on a phone, in both modes, without sideways scrolling.
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
      await checkAxe(page);
    }
  }

  expect(await smallTargets(page, 44)).toEqual([]);

  // Taking one out stays here and asks for the other one; the table keeps
  // the choice, and the focus does not get lost with the link.
  await page
    .getByRole("link", { name: /^Quitar Brno.* de la comparación$/ })
    .focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: /^Falta otro destino frente a Bolonia/ }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await checkAxe(page);
  expect(await smallTargets(page, 44)).toEqual([]);
  await page.getByRole("link", { name: "Volver a los destinos" }).click();
  await expect(table).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(
    page.getByRole("link", { name: /^Quitar Bolonia.* de la comparación$/ }),
  ).toBeVisible();
  await expect(page.getByText("Marca otro destino")).toBeVisible();
  // On a phone the status is a word too, not only a bar and its colour.
  const word = bologna.getByText("Recomendada", { exact: true }).first();
  expect((await word.boundingBox())?.width).toBeGreaterThan(40);
  await checkAxe(page);
  expect(await smallTargets(page, 44)).toEqual([]);
});

test("the focus and the chosen destinations survive removing one and an empty search (M6-20)", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email);
  await closeJobs();
  await closeDb();
  await page.goto(COMPARISON_PATH);
  for (const name of ["Bolonia", "Brno", "Dresde"]) {
    await page
      .getByRole("link", { name: new RegExp(`^Comparar ${name}`) })
      .click();
    await expect(
      page.getByRole("link", { name: new RegExp(`^Quitar ${name}`) }),
    ).toBeVisible();
  }

  // Three to two: the same view stays and its title takes the focus.
  await page.getByRole("link", { name: "Comparar 3 destinos" }).click();
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toBeFocused();
  await page
    .getByRole("link", { name: /^Quitar Dresde.* de la comparación$/ })
    .focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("columnheader", { name: /Dresde/ })).toHaveCount(
    0,
  );
  await expect(title).toBeFocused();

  // A search without results keeps both the way in and the way out.
  await page.getByRole("link", { name: "Volver a los destinos" }).click();
  await page.getByRole("button", { name: "Buscar y filtrar" }).click();
  await page.getByRole("searchbox").fill("zzz");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(
    page.getByText("Ningún destino cumple todos los filtros."),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: PAIR })).toBeVisible();
  await page.getByRole("link", { name: "Quitar selección" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).not.toHaveURL(/elegidos/);
  await expect(page.locator("#resultados")).toBeFocused();
});

test("a result of another selection is not shown as the current fit (M6-20)", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email);
  await closeJobs();
  await closeDb();
  await page.goto(COMPARISON_PATH);
  const bologna = page
    .getByRole("table", { name: "Destinos analizados" })
    .getByRole("row", { name: /Bolonia/ });
  await expect(bologna).toContainText("Recomendada");

  // Another period, same courses: the old blocks still name them.
  const { context } = await (
    await page.request.get("/api/estudiante/contexto")
  ).json();
  const saved = await page.request.put("/api/estudiante/contexto", {
    data: {
      institutionId: context.institutionId,
      degreeId: context.degreeId,
      studyPlanId: context.studyPlanId,
      academicYear: context.academicYear,
      period: "S1",
      languages: context.languages,
      originCourseIds: context.originCourseIds,
    },
  });
  expect(saved.ok()).toBe(true);

  await page.reload();
  await expect(bologna).toContainText(
    "Este análisis es anterior a tu selección actual.",
  );
  await expect(bologna).not.toContainText(/Recomendada|Condicional|candidata/);
  // Still running, but its result will not be of this selection.
  await expect(
    page
      .getByRole("table", { name: "Destinos analizados" })
      .getByRole("row", { name: /Łódź/ }),
  ).toContainText("se pidió antes de tu selección actual");
  await expect(
    bologna.getByRole("link", { name: /^Ver el análisis anterior/ }),
  ).toHaveAttribute("href", /^\/estudiante\/analisis\/[^?]+$/);
  await checkAxe(page);

  for (const name of ["Bolonia", "Brno"]) {
    await page
      .getByRole("link", { name: new RegExp(`^Comparar ${name}`) })
      .click();
    await expect(
      page.getByRole("link", { name: new RegExp(`^Quitar ${name}`) }),
    ).toBeVisible();
  }
  await page.getByRole("link", { name: PAIR }).click();
  const course = page.getByRole("row", { name: /^Estadística II/ });
  await expect(course).toContainText("Sin analizar");
  await expect(course).toContainText("Resultado anterior");
  await expect(course).not.toContainText(/Recomendada|Condicional|candidata/);
});

test("the detail opens beside the table, follows the arrows and closes; columns and an indispensable course change the answer (M6-25)", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email);
  await closeJobs();
  await closeDb();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(COMPARISON_PATH);
  const rows = page.locator("a[data-destination-row]");
  const detail = page.getByRole("region", { name: /demostración/ });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    /^Busco un destino en el segundo semestre.+ en inglés o italiano.+ sin ninguna imprescindible/,
  );
  await expect(page.getByText(/Es Bolonia.+ con 18 de 30 ECTS/)).toBeVisible();
  await expect(detail).toHaveCount(0);

  // Beside the table: both are in view, and the arrows change it.
  await rows.filter({ hasText: "Bolonia" }).click();
  await expect(detail).toHaveAccessibleName(/Bolonia/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const table = page.getByRole("table", { name: "Destinos analizados" });
  const [left, right] = [await table.boundingBox(), await detail.boundingBox()];
  expect((left?.x ?? 0) + (left?.width ?? 0)).toBeLessThanOrEqual(
    right?.x ?? 0,
  );
  expect((right?.x ?? 0) + (right?.width ?? 0)).toBe(1440);
  await expect(
    detail.getByRole("list", { name: "Tus asignaturas" }).getByRole("listitem"),
  ).toHaveCount(5);
  await checkAxe(page);
  await rows.filter({ hasText: "Bolonia" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.filter({ hasText: "Brno" })).toBeFocused();
  await expect(detail).toHaveAccessibleName(/Brno/);
  await expect(rows.filter({ hasText: "Brno" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${COMPARISON_PATH}$`));
  await expect(rows.filter({ hasText: "Brno" })).toBeFocused();

  // Escape right after an arrow wins over the destination it was opening.
  await rows.filter({ hasText: "Brno" }).click();
  await expect(detail).toHaveAccessibleName(/Brno/);
  await rows.filter({ hasText: "Brno" }).focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(page).toHaveURL(new RegExp(`${COMPARISON_PATH}$`));
  await rows.filter({ hasText: "Brno" }).focus();

  // C ticks the destination under the focus and G takes it out of study.
  await page.keyboard.press("c");
  await expect(page).toHaveURL(/elegidos=/);
  await expect(
    page.getByRole("link", { name: /^Quitar Brno.* de la comparación$/ }),
  ).toBeVisible();
  await rows.filter({ hasText: "Brno" }).focus();
  await page.keyboard.press("g");
  await expect(
    page.getByRole("button", {
      name: /^Guardar Brno.* en destinos en estudio$/,
    }),
  ).toHaveAttribute("aria-pressed", "false");

  // A destination that is no longer there does not take a place.
  const gone = "00000000-0000-4000-8000-000000000000";
  await page.goto(`${COMPARISON_PATH}?elegidos=${gone}`);
  for (const name of [/^Comparar Bolonia/, /^Comparar Brno/, /^Comparar Łódź/])
    await page.getByRole("link", { name }).click();
  await expect(
    page.getByRole("link", { name: /^Quitar .+ de la comparación$/ }),
  ).toHaveCount(3);
  await expect(page).not.toHaveURL(new RegExp(gone));

  // Two ticks in a row add up, although the first is not on screen yet.
  await page.goto(COMPARISON_PATH);
  for (const name of [/^Comparar Bolonia/, /^Comparar Brno/])
    await table.getByRole("link", { name }).click({ noWaitAfter: true });
  await expect(page.getByRole("link", { name: PAIR })).toBeVisible();

  // The course found for a cell, by pointer or focus.
  const tip = page.locator("[data-fit-tip]");
  await table.getByRole("link", { name: /^Redes I en Bolonia/ }).focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(tip).toContainText("Reti di Calcolatori");
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();

  // The heading of a column orders by it, and again turns it round.
  await page.goto(COMPARISON_PATH);
  const head = table.getByRole("columnheader", { name: /Destino/ });
  await head.getByRole("link").click();
  await expect(head).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.first()).toContainText("Bolonia");
  await head.getByRole("link").click();
  await expect(head).toHaveAttribute("aria-sort", "descending");
  await expect(rows.first()).toContainText("Łódź");

  // On a phone the same order is in «Buscar y filtrar», not in the headings,
  // which are only heard there.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(table.locator("thead a:visible")).toHaveCount(0);
  await page.getByRole("button", { name: "Buscar y filtrar" }).click();
  await page
    .getByRole("navigation", { name: "Ordenar por" })
    .getByRole("link", { name: "Plazas" })
    .click();
  await expect(page).toHaveURL(/orden=plazas/);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Bologna was read without a candidate for this course; Łódź is unknown.
  await page.goto(COMPARISON_PATH);
  await page
    .getByRole("button", { name: "sin ninguna imprescindible" })
    .click();
  const panel = page.getByRole("dialog", { name: "¿Qué no quieres perder?" });
  await checkAxe(page);
  // Łódź is still being analysed: neither a yes nor a no.
  await expect(
    panel.getByRole("link", { name: /^Ingeniería del Software/ }),
  ).toContainText("1 de 2");
  await panel.getByRole("link", { name: /^Ingeniería del Software/ }).click();
  await expect(page).toHaveURL(/imprescindibles=/);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(rows.filter({ hasText: "Bolonia" })).toHaveCount(0);
  await expect(rows.filter({ hasText: "Łódź" })).toBeVisible();
  const outside = page.locator("details", {
    hasText: "fuera de lo que buscas",
  });
  await outside.locator("summary").click();
  await expect(outside.getByRole("listitem")).toContainText(
    "Sin candidata para Ingeniería del Software",
  );
  // The only complete analysis is out of the search, and it is not denied.
  await expect(
    page.getByText(
      "Ninguno de los destinos que ves tiene un análisis completo.",
    ),
  ).toBeVisible();
  await page.emulateMedia({ colorScheme: "dark" });
  await checkAxe(page);
});

test.describe("the detail as a sheet (M6-25)", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("«Atrás» closes it, and a destination out of the search opens it", async ({
    page,
  }) => {
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email);
    await closeJobs();
    await closeDb();
    await page.goto(COMPARISON_PATH);
    const rows = page.locator("a[data-destination-row]");
    const sheet = page.getByRole("dialog", { name: /Bolonia/ });
    await rows.filter({ hasText: "Bolonia" }).tap();
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/destino=/);
    await page.goBack();
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    await page.goto(`${COMPARISON_PATH}?q=Brno`);
    await page.locator("details summary").click();
    await page
      .locator("details")
      .getByRole("link", { name: /Bolonia/ })
      .tap();
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(rows.filter({ hasText: "Bolonia" })).toBeFocused();
  });
});

test("the saved destinations keep notes, up to three finalists and a way back (M6-25)", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email);
  await closeJobs();
  await closeDb();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${COMPARISON_PATH}/guardados`);
  const finalists = page.getByRole("region", { name: "Finalistas" });
  const others = page.getByRole("region", { name: "Te interesan" });
  const card = (name: string) =>
    page.locator("[data-saved]").filter({ hasText: name });
  await expect(card("Bolonia")).toContainText("de 30 ECTS");
  await checkAxe(page);

  // Whatever the demo starts with, it ends with Bolonia as the only one.
  for (const name of ["Bolonia", "Brno", "Łódź", "Dresde"]) {
    const out = finalists.getByRole("button", {
      name: new RegExp(`^Quitar de finalistas: ${name}`),
    });
    if (await out.count()) {
      await out.focus();
      await page.keyboard.press("Enter");
      const back = others.getByRole("button", {
        name: new RegExp(`^Pasar a finalistas: ${name}`),
      });
      await expect(back).toBeVisible();
      // The focus goes with the card.
      await expect(back).toBeFocused();
    }
  }
  await others
    .getByRole("button", { name: /^Pasar a finalistas: Bolonia/ })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    /^Un finalista/,
  );
  await expect(
    page.getByRole("link", { name: "Ponerlos frente a frente" }),
  ).toHaveCount(0);

  // The note saves itself; the last words are not lost by leaving at once.
  const note = page.getByRole("textbox", { name: /^Tu nota sobre Bolonia/ });
  await note.fill("Me gusta la ciudad");
  await expect(finalists.getByText("Nota guardada")).toBeVisible();
  await note.fill("Me gusta la ciudad y el plan");
  await page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: "Inicio", exact: true })
    .click();
  await expect(page).toHaveURL(/\/estudiante$/);
  await page.goto(`${COMPARISON_PATH}/guardados`);
  await expect(note).toHaveValue("Me gusta la ciudad y el plan");

  // A second one opens the comparison, which starts with the finalists.
  await others
    .getByRole("button", { name: /^Pasar a finalistas: Brno/ })
    .click();
  await page.getByRole("link", { name: "Ponerlos frente a frente" }).click();
  await expect(page).toHaveURL(/\/frente-a-frente$/);
  await expect(page.getByRole("columnheader")).toHaveCount(2);
  await page.goBack();

  // Removing one can be undone.
  const first = others.locator("[data-saved]").first();
  const name = (await first.getByRole("link").innerText()).split("\n")[0] ?? "";
  const saved = async () => {
    const answer = await page.request.get("/api/estudiante/destinos");
    const { interests } = (await answer.json()) as {
      interests: { destinationInstitutionId: string; offerId: string | null }[];
    };
    return new Map(
      interests.map((i) => [i.destinationInstitutionId, i.offerId]),
    );
  };
  const before = await saved();
  await first.getByRole("button", { name: /^Guardar/, pressed: true }).click();
  await expect(page.getByRole("status")).toContainText([
    /Has quitado .+ de tus guardados/,
  ]);
  await page.getByRole("button", { name: "Deshacer" }).click();
  await expect(others.getByText(name)).toBeVisible();
  // With the offer it had, or without one if none was chosen.
  expect(await saved()).toEqual(before);

  await page.setViewportSize({ width: 390, height: 844 });
  await checkAxe(page);
  expect(await smallTargets(page, 44)).toEqual([]);
});

test("taking a destination out of the table or its sheet can be undone with its note and its place (M6-25)", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email);
  await closeJobs();
  await closeDb();
  const interests = async () => {
    const answer = await page.request.get("/api/estudiante/destinos");
    const body = (await answer.json()) as {
      interests: {
        id: string;
        destinationInstitutionId: string;
        offerId: string | null;
        priority: number | null;
        notes: string | null;
      }[];
    };
    return body.interests;
  };
  const kept = async () =>
    (await interests())
      .map((i) => [
        i.destinationInstitutionId,
        i.offerId,
        i.priority,
        i.notes ?? "",
      ])
      .sort();
  await page.goto(`${COMPARISON_PATH}/guardados`);
  const card = page.locator("[data-saved]").filter({ hasText: "Brno" });
  const promote = card.getByRole("button", { name: /^Pasar a finalistas/ });
  if (await promote.count()) await promote.click();
  await card.getByRole("textbox").fill("Me gusta la ciudad");
  await expect(card.getByText("Nota guardada")).toBeVisible();
  const before = await kept();
  expect(before.some((i) => i[3] === "Me gusta la ciudad" && i[2])).toBe(true);

  await page.goto(COMPARISON_PATH);
  const remove = page.getByRole("button", {
    name: /^Guardar Brno.* en estudio$/,
    pressed: true,
  });
  const add = page.getByRole("button", {
    name: /^Guardar Brno.* en estudio$/,
    pressed: false,
  });
  const undo = page.getByRole("button", { name: "Deshacer" });
  await remove.first().click();
  await expect(
    page.getByText(/^Has quitado Brno.+ de tus guardados/),
  ).toBeVisible();
  await expect(add.first()).toBeVisible();
  expect(await kept()).toHaveLength(before.length - 1);
  await undo.click();
  await expect(remove.first()).toBeVisible();
  expect(await kept()).toEqual(before);

  // A failure is seen, not only heard.
  await page.route("**/api/estudiante/destinos/*", (route) => route.abort());
  await remove.first().click();
  await expect(
    page.getByRole("status").getByText(/no hemos podido/i),
  ).toBeVisible();
  await page.unroute("**/api/estudiante/destinos/*");
  expect(await kept()).toEqual(before);

  // On a phone the detail is a sheet over the page, and so is the way back.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(COMPARISON_PATH);
  await page
    .locator("a[data-destination-row]")
    .filter({ hasText: "Brno" })
    .click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "Quitar de estudio" }).click();
  await expect(
    sheet.getByRole("button", { name: "Añadir a estudio" }),
  ).toBeVisible();
  await checkAxe(page);
  await sheet.getByRole("button", { name: "Deshacer" }).click();
  await expect(
    sheet.getByRole("button", { name: "Quitar de estudio" }),
  ).toBeVisible();
  expect(await kept()).toEqual(before);
});

test.describe("undoing a removal when something goes wrong (M6-25)", () => {
  const API = "/api/estudiante/destinos";
  const ONE = `**${API}/*`;
  const ALL = `**${API}`;
  type Interest = {
    id: string;
    offerId: string | null;
    priority: number | null;
    notes: string | null;
  };
  const undo = (page: Page) => page.getByRole("button", { name: "Deshacer" });
  const bookmark = (page: Page, name: string) =>
    page.getByRole("button", {
      name: new RegExp(`^Guardar ${name}.* en estudio$`),
    });

  async function interests(page: Page) {
    const answer = await page.request.get(API);
    return ((await answer.json()) as { interests: Interest[] }).interests;
  }
  const noted = async (page: Page) =>
    (await interests(page))
      .filter((i) => i.notes)
      .map(({ offerId, priority, notes }) => ({ offerId, priority, notes }));
  const patch = async (page: Page, id: string, data: object) => {
    const answer = await page.request.patch(`${API}/${id}`, { data });
    expect(answer.ok()).toBe(true);
  };

  /** Brno, a finalist with a note, on the page asked for. */
  async function open(page: Page, path = COMPARISON_PATH) {
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email);
    await closeJobs();
    await closeDb();
    await page.goto(`${COMPARISON_PATH}/guardados`);
    const card = page.locator("[data-saved]").filter({ hasText: "Brno" });
    const promote = card.getByRole("button", { name: /^Pasar a finalistas/ });
    if (await promote.count()) await promote.click();
    await card.getByRole("textbox").fill("Me gusta la ciudad");
    await expect(card.getByText("Nota guardada")).toBeVisible();
    await page.goto(path);
    const [saved] = (await interests(page)).filter((i) => i.notes);
    if (!saved) throw new Error("Brno is not saved");
    return saved;
  }

  test("brings back what was saved, also if another tab changed it", async ({
    page,
  }) => {
    const { id } = await open(page);
    // The page still shows the first note.
    await patch(page, id, { notes: "Cambiada en otra pestaña" });
    const before = await noted(page);
    await bookmark(page, "Brno").first().click();
    await undo(page).click();
    await expect(page.getByText(/^Brno.+ vuelve a estar en/)).toBeVisible();
    expect(await noted(page)).toEqual(before);
    expect(before[0]?.notes).toBe("Cambiada en otra pestaña");
  });

  test("can be tried again after a failure, from the same place", async ({
    page,
  }) => {
    await open(page);
    const before = await noted(page);
    await bookmark(page, "Brno").first().click();
    await expect(bookmark(page, "Brno").first()).toBeEnabled();
    await page.route(ALL, (route) => route.abort());
    await undo(page).focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("status").getByText(/no hemos podido/i),
    ).toBeVisible();
    await expect(undo(page)).toBeFocused();
    await page.unroute(ALL);
    await page.keyboard.press("Enter");
    await expect(page.getByText(/^Brno.+ vuelve a estar en/)).toBeVisible();
    expect(await noted(page)).toEqual(before);

    // A removal that fails leaves the focus on its bookmark.
    await page.route(ONE, (route) => route.abort());
    const remove = bookmark(page, "Brno").first();
    await expect(remove).toBeEnabled();
    await remove.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("status").getByText(/no hemos podido/i),
    ).toBeVisible();
    await expect(remove).toBeFocused();
  });

  test("says what cannot come back: the offer or the place", async ({
    page,
  }) => {
    const saved = await open(page);
    // It had an offer that is gone: the server itself turns it down.
    await page.route(ONE, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.interest.offerId = randomUUID();
      await route.fulfill({ response, json: body });
    });
    await bookmark(page, "Brno").first().click();
    await undo(page).click();
    await expect(
      page.getByText(/^Brno.+ vuelve .+ sin la oferta que tenía/),
    ).toBeVisible();
    expect(await noted(page)).toEqual([
      { offerId: null, priority: saved.priority, notes: "Me gusta la ciudad" },
    ]);
    await page.unroute(ONE);

    // Its place was taken by a third one.
    await page.route(ALL, (route) =>
      route.request().postDataJSON()?.priority
        ? route.fulfill({ status: 409, json: { error: "limit" } })
        : route.continue(),
    );
    await expect(bookmark(page, "Brno").first()).toBeEnabled();
    await bookmark(page, "Brno").first().click();
    await undo(page).click();
    await expect(
      page.getByText(/^Brno.+ no entre los finalistas/),
    ).toBeVisible();
    expect(await noted(page)).toEqual([
      { offerId: null, priority: null, notes: "Me gusta la ciudad" },
    ]);
  });

  test("two destinations in a row do not wait for each other nor hide a failure", async ({
    page,
  }) => {
    const { id } = await open(page);
    const count = (await interests(page)).length;
    const [brno, bolonia] = [
      bookmark(page, "Brno").first(),
      bookmark(page, "Bolonia").first(),
    ];
    const was = await bolonia.getAttribute("aria-pressed");
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    // The first one answers last, and badly.
    await page.route(`**${API}/${id}`, async (route) => {
      await held;
      await route.abort();
    });
    await brno.click();
    await expect(brno).toBeDisabled();
    await expect(bolonia).toBeEnabled();
    await bolonia.click();
    const now = was === "true" ? "false" : "true";
    await expect(bolonia).toHaveAttribute("aria-pressed", now);
    await expect(bolonia).toBeEnabled();
    await expect(brno).toBeDisabled();
    answer();
    const status = page.getByRole("status");
    await expect(status.getByText(/^Brno.*: No hemos podido/)).toBeVisible();
    await expect(status.getByText(/^Has .+ Bolonia/)).toBeVisible();
    await expect(brno).toBeEnabled();
    await expect(brno).toHaveAttribute("aria-pressed", "true");
    expect(await interests(page)).toHaveLength(
      count + (now === "true" ? 1 : -1),
    );
  });

  test("two removals are undone one after the other", async ({ page }) => {
    await open(page);
    const bolonia = bookmark(page, "Bolonia").first();
    if ((await bolonia.getAttribute("aria-pressed")) !== "true") {
      await bolonia.click();
      await expect(bolonia).toHaveAttribute("aria-pressed", "true");
      await expect(bolonia).toBeEnabled();
    }
    const kept = async () =>
      (await interests(page))
        .map(({ offerId, priority, notes }) =>
          JSON.stringify({ offerId, priority, notes }),
        )
        .sort();
    const before = await kept();
    const brno = bookmark(page, "Brno").first();
    await brno.click();
    await expect(brno).toHaveAttribute("aria-pressed", "false");
    // All is still before the second one, which leaves the first notice there.
    await expect(brno).toBeEnabled();
    await bolonia.click();
    await expect(bolonia).toHaveAttribute("aria-pressed", "false");
    await expect(bolonia).toBeEnabled();
    await expect(undo(page)).toHaveCount(2);
    await page.getByRole("button", { name: /^Deshacer: Bolonia/ }).click();
    await expect(bolonia).toHaveAttribute("aria-pressed", "true");
    await expect(bolonia).toBeEnabled();
    await page.getByRole("button", { name: /^Deshacer: Brno/ }).click();
    await expect(brno).toHaveAttribute("aria-pressed", "true");
    expect(await kept()).toEqual(before);
  });

  test("does not offer an older copy when the answer is cut short", async ({
    page,
  }) => {
    const { id } = await open(page);
    await patch(page, id, { notes: "Cambiada en otra pestaña" });
    await page.route(ONE, async (route) => {
      await route.fetch();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: '{"deleted":true,"id":"',
      });
    });
    const brno = bookmark(page, "Brno").first();
    await brno.click();
    await expect(
      page.getByText(/^Has quitado Brno.+ no podemos deshacerlo/),
    ).toBeVisible();
    await expect(undo(page)).toHaveCount(0);
    // The page is drawn again with what there is.
    await expect(brno).toHaveAttribute("aria-pressed", "false");
    expect(await noted(page)).toEqual([]);
  });

  test("pressing the bookmark again brings back all that was saved", async ({
    page,
  }) => {
    await open(page);
    const before = await noted(page);
    const brno = bookmark(page, "Brno").first();
    await brno.click();
    await expect(brno).toHaveAttribute("aria-pressed", "false");
    await expect(brno).toBeEnabled();
    // A failure does not take the way back.
    await page.route(ALL, (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
    await brno.click();
    await expect(
      page.getByRole("status").getByText(/no hemos podido/i),
    ).toBeVisible();
    await expect(undo(page)).toHaveCount(1);
    await page.unroute(ALL);
    await brno.click();
    await expect(brno).toHaveAttribute("aria-pressed", "true");
    expect(await noted(page)).toEqual(before);
  });

  test("a note left as it was is not a change of this page", async ({
    page,
  }) => {
    const { id } = await open(page, `${COMPARISON_PATH}/guardados`);
    const card = page.locator("[data-saved]").filter({ hasText: "Brno" });
    await card.getByRole("textbox").press("End");
    await card.getByRole("textbox").pressSequentially(" ");
    await card.getByRole("textbox").blur();
    await patch(page, id, { notes: "Cambiada en otra pestaña" });
    const before = await noted(page);
    // A finalist has no bookmark: it is taken out after leaving them.
    await card.getByRole("button", { name: /^Quitar de finalistas/ }).click();
    await card
      .getByRole("button", {
        name: /^Guardar .+ en estudio$/,
        pressed: true,
      })
      .click();
    await undo(page).click();
    await expect(page.getByText(/^Brno.+ vuelve a estar en/)).toBeVisible();
    expect((await noted(page))[0]?.notes).toBe(before[0]?.notes);
  });

  test("a removal without an answer is not taken for one that failed", async ({
    page,
  }) => {
    await open(page);
    await page.route(ONE, async (route) => {
      await route.fetch();
      await route.abort();
    });
    const brno = bookmark(page, "Brno").first();
    await brno.click();
    await expect(
      page.getByText(/^No hemos podido confirmar si Brno.+ sigue en/),
    ).toBeVisible();
    await expect(undo(page)).toHaveCount(0);
    await expect(brno).toHaveAttribute("aria-pressed", "false");
  });

  test("an old undo does not bring back what another tab has replaced", async ({
    page,
  }) => {
    await open(page);
    const brno = bookmark(page, "Brno").first();
    await brno.click();
    await expect(brno).toHaveAttribute("aria-pressed", "false");
    await expect(undo(page)).toBeVisible();
    // Another tab saves it again, with another note.
    const other = await page.context().newPage();
    await other.goto(COMPARISON_PATH);
    const before = (await interests(other)).map(({ id }) => id);
    const again = bookmark(other, "Brno").first();
    await again.click();
    await expect(again).toHaveAttribute("aria-pressed", "true");
    const saved = (await interests(other)).find(
      ({ id }) => !before.includes(id),
    );
    await patch(other, saved?.id ?? "", { notes: "La más reciente" });
    // A change of another destination draws this tab again.
    await bookmark(page, "Bolonia").first().click();
    await expect(brno).toHaveAttribute("aria-pressed", "true");
    await expect(brno).toBeEnabled();
    await page.route(ONE, async (route) => {
      await route.fetch();
      await route.abort();
    });
    await brno.click();
    await expect(
      page.getByText(/No hemos podido confirmar si Brno.+ sigue en/),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Deshacer: Brno/ }),
    ).toHaveCount(0);
  });

  test("without a connection the page and what it can undo stay", async ({
    page,
    context,
  }) => {
    await open(page);
    const brno = bookmark(page, "Brno").first();
    await brno.click();
    await expect(brno).toHaveAttribute("aria-pressed", "false");
    await expect(brno).toBeEnabled();
    const other = page
      .getByRole("button", {
        name: /^Guardar .+ en estudio$/,
        pressed: true,
      })
      .first();
    await context.setOffline(true);
    await other.click();
    await expect(
      page.getByText(/No hemos podido confirmar si .+ sigue en/),
    ).toBeVisible();
    await expect(other).toBeEnabled();
    await context.setOffline(false);
    await undo(page).click();
    await expect(brno).toHaveAttribute("aria-pressed", "true");
    expect((await noted(page))[0]?.notes).toBe("Me gusta la ciudad");
  });

  test("two presses at once ask only once", async ({ page }) => {
    await open(page);
    let asked = 0;
    page.on("request", (request) => {
      if (request.method() === "DELETE") asked += 1;
    });
    const brno = bookmark(page, "Brno").first();
    await brno.evaluate((button: HTMLElement) => {
      button.click();
      button.click();
    });
    await expect(undo(page)).toHaveCount(1);
    await expect(brno).toHaveAttribute("aria-pressed", "false");
    expect(asked).toBe(1);
  });

  test("the page stays where it is when the mouse is used", async ({
    page,
  }) => {
    await open(page);
    await page.setViewportSize({ width: 390, height: 500 });
    await page.goto(`${COMPARISON_PATH}/guardados`);
    const last = page
      .getByRole("button", { name: /^Guardar .+ en estudio$/ })
      .last();
    const was = await last.getAttribute("aria-pressed");
    if (was === "false") {
      await last.click();
      await expect(page.getByText(/^Has guardado/)).toBeVisible();
    }
    const removable = page
      .getByRole("button", {
        name: /^Guardar .+ en estudio$/,
        pressed: true,
      })
      .last();
    await removable.scrollIntoViewIfNeeded();
    await expect(removable).toBeEnabled();
    const top = await page.evaluate(() => window.scrollY);
    expect(top).toBeGreaterThan(100);
    await removable.click();
    await expect(undo(page)).toBeEnabled();
    await page.getByRole("button", { name: /^Cerrar el aviso/ }).click();
    await expect(undo(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(50);
  });

  test("closing a notice gives the focus back to its destination", async ({
    page,
  }) => {
    const close = page.getByRole("button", { name: /^Cerrar el aviso/ });
    await open(page, `${COMPARISON_PATH}/mapa`);
    const button = bookmark(page, "Brno").first();
    await button.click();
    await expect(button).toBeEnabled();
    await close.press("Enter");
    await expect(close).toHaveCount(0);
    await expect(button).toBeFocused();
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(COMPARISON_PATH);
    await page
      .locator("a[data-destination-row]")
      .filter({ hasText: "Brno" })
      .click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("button", { name: "Quitar de estudio" }).click();
    const add = sheet.getByRole("button", { name: "Añadir a estudio" });
    await expect(add).toBeEnabled();
    await close.press("Enter");
    await expect(close).toHaveCount(0);
    await expect(add).toBeFocused();

    // Its card may be gone: then, to the title of the page.
    await page.goto(`${COMPARISON_PATH}/guardados`);
    await page
      .getByRole("button", {
        name: /^Guardar .+ en estudio$/,
        pressed: true,
      })
      .first()
      .click();
    await expect(undo(page)).toBeVisible();
    await expect(undo(page)).toBeEnabled();
    await close.press("Enter");
    await expect(close).toHaveCount(0);
    await expect(page.locator("h1:focus, [data-saved] :focus")).toHaveCount(1);
  });

  test("the notice is at hand in a sheet opened afterwards", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    const before = await noted(page);
    const row = page
      .locator("a[data-destination-row]")
      .filter({ hasText: "Brno" });
    await row.click();
    const sheet = page.getByRole("dialog");
    // There before it has anything to say, so that it is read out.
    await expect(sheet.getByRole("status")).toBeAttached();
    await expect(sheet.getByRole("status")).toBeEmpty();
    // Only what is new: with several, not all of them each time.
    await expect(sheet.getByRole("status")).toHaveAttribute(
      "aria-atomic",
      "false",
    );
    await sheet.getByRole("button", { name: "Quitar de estudio" }).click();
    await expect(undo(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(undo(page)).toBeVisible();
    await row.click();
    await sheet.getByRole("button", { name: "Deshacer" }).click();
    await expect(
      sheet.getByRole("button", { name: "Quitar de estudio" }),
    ).toBeVisible();
    expect(await noted(page)).toEqual(before);
  });

  test("works from the map too", async ({ page }) => {
    await open(page, `${COMPARISON_PATH}/mapa`);
    const before = await noted(page);
    const button = bookmark(page, "Brno").first();
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "false");
    expect(await noted(page)).toEqual([]);
    await undo(page).click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    expect(await noted(page)).toEqual(before);
  });
});

test("the map says in which countries a course fits, with the list beside it (M7-05)", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email);
  await closeJobs();
  await closeDb();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${COMPARISON_PATH}/mapa`);
  const map = page.getByRole("region", { name: "Mapa de destinos" });
  const list = page.getByRole("list", { name: "Destinos" });
  await expect(list.getByRole("listitem")).toHaveCount(4);
  // The keyboard goes as the page reads: the map and then its list.
  expect(
    await map.evaluate(
      (el, other) =>
        Boolean(
          other &&
            el.compareDocumentPosition(other) &
              Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      await list.elementHandle(),
    ),
  ).toBe(true);
  const italy = map.getByRole("link", { name: /^Italia/ });
  await expect(italy).toHaveAccessibleName(/1 destino, recomendada/);
  await expect(
    map.getByRole("link", { name: /^Polonia.*analizando/ }),
  ).toBeAttached();
  await expect(
    map.getByRole("link", { name: /^Alemania.*sin analizar/ }),
  ).toBeAttached();
  await checkAxe(page);

  // By keyboard: the country opens, takes the focus and gives it back.
  await italy.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/pais=IT/);
  const card = page.getByRole("region", { name: /^Italia/ });
  await expect(card).toContainText("Bolonia");
  await expect(card.locator("..")).toBeFocused();
  await checkAxe(page);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await expect(italy).toBeFocused();

  // Another course, another answer; the zoom never leaves its limits.
  await page
    .getByRole("button", { name: /^Asignatura: Estadística II/ })
    .click();
  await page.getByRole("link", { name: "Ingeniería del Software" }).click();
  await expect(page).toHaveURL(/asignatura=/);
  await expect(italy).toHaveAccessibleName(/sin candidata/);
  await expect(map.getByRole("button", { name: "Alejar" })).toBeDisabled();
  for (let i = 0; i < 4; i += 1)
    await map.getByRole("button", { name: "Acercar" }).click();
  await expect(map.getByRole("button", { name: "Acercar" })).toBeDisabled();
  await map.getByRole("button", { name: "Ver todos los destinos" }).click();
  await expect(map.getByRole("button", { name: "Alejar" })).toBeDisabled();

  await page.setViewportSize({ width: 390, height: 844 });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await checkAxe(page);
  }
  expect(await smallTargets(page, 44)).toEqual([]);
});
