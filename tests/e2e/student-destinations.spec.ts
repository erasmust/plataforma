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
      await expect(first).toHaveAttribute("aria-current", "true");
      const otherUrl = await other.evaluate(
        (link: HTMLAnchorElement) => link.href,
      );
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

      if (destination === "Bolonia") {
        await expect(page).toHaveURL(filtered);
        expect(await page.evaluate(() => history.length)).toBe(historyLength);
        await other.tap();
        await expect(page.getByRole("dialog", { name: /Brno/ })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(other).toBeFocused();
      }
      await expect(page).toHaveURL(otherUrl);
      await expect(page).toHaveURL(
        /q=demo&filtro=estudio&orden=nombre&destino=/,
      );
      expect(await page.evaluate(() => history.length)).toBe(historyLength + 1);
      await page.goBack();
      await expect(page).toHaveURL(filtered);
      await expect(first).toHaveAttribute("aria-current", "true");
      await expect(page.getByRole("searchbox")).toHaveValue("demo");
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
    const row = page.locator("a[data-destination-row][aria-current=true]");
    await expect(row).toHaveCount(1);
    const url = page.url();
    await row.focus();
    await page.keyboard.press("Enter");
    const sheet = page.getByRole("dialog", { name: /demostración/ });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(row).toBeFocused();
    await expect(page).toHaveURL(url);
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
    "Estado",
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
    "Las normas citadas no dejan ninguna asignatura candidata.",
  );

  expect(await smallTargets(page, 24)).toEqual([]);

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
  await expect(page.getByText("Marca dos o tres destinos")).toBeVisible();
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
  await page.getByRole("link", { name: "Comparar 2 destinos" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/elegidos=.+&vista=comparar/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Frente a frente" }),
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

  // Taking one out goes back to the table, which keeps the other, and the
  // focus does not get lost with the link.
  await page
    .getByRole("link", { name: /^Quitar Brno.* de la comparación$/ })
    .focus();
  await page.keyboard.press("Enter");
  await expect(table).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(
    page.getByRole("link", { name: /^Quitar Bolonia.* de la comparación$/ }),
  ).toBeVisible();
  await expect(page.getByText("Marca otro destino")).toBeVisible();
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
  const title = page.getByRole("heading", { name: "Frente a frente" });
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
  await page.getByRole("searchbox").fill("zzz");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(
    page.getByText("Ningún destino cumple todos los filtros."),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Comparar 2 destinos" }),
  ).toBeVisible();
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
  await page.getByRole("link", { name: "Comparar 2 destinos" }).click();
  const course = page.getByRole("row", { name: /^Estadística II/ });
  await expect(course).toContainText("Sin analizar");
  await expect(course).toContainText("Resultado anterior");
  await expect(course).not.toContainText(/Recomendada|Condicional|candidata/);
});
