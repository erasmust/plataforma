import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import {
  attachRandomAuthIp,
  expectPath,
  newEmail,
  PASSWORD,
  signUpAndVerify,
  test,
  waitForAnimations,
} from "./helpers.ts";

// Erasmo answers with the student's own data and takes them to the place.
// The questions it understands and whose data it reads are tested apart.

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 120_000 });

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

const API = "**/api/estudiante/erasmo";
const WHY = "¿Por qué Redes I es condicional en Bolonia?";
const column = (page: Page) =>
  page.getByRole("complementary", { name: "Erasmo" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Erasmo" });
const field = (page: Page) =>
  page.getByRole("textbox", { name: "Pregunta a Erasmo" });
const opener = (page: Page) =>
  page.getByRole("button", { name: "Preguntar a Erasmo", exact: true });

/** On a phone it is only an icon, in its bar. */
const bubble = (page: Page) =>
  page.getByRole("button", { name: "Erasmo", exact: true });

/** `after`: what is taken from the scenario, with the student as $1. */
async function demoStudent(page: Page, after: string[] = []) {
  const email = newEmail();
  await signUpAndVerify(page, email);
  const { userId } = await seedDemo(email, new Date());
  // The scenario dates its last edit a minute ahead of now.
  const db = new pg.Client({
    connectionString: process.env.DATABASE_ADMIN_URL,
  });
  await db.connect();
  await db.query(
    "UPDATE mobility.proposal_draft SET updated_at = now() WHERE user_id = $1",
    [userId],
  );
  for (const query of after) await db.query(query, [userId]);
  await db.end();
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
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

test("answers beside the page, with its quotes, and survives a change of page", async ({
  page,
}) => {
  await demoStudent(page);
  await page.goto("/estudiante");
  await opener(page).click();
  await expect(field(page)).toBeFocused();
  await expect(column(page).getByText("¿Qué necesitas?")).toBeVisible();
  // It takes its own space: nothing of the page is under it.
  const main = await page.locator("main").boundingBox();
  const beside = await column(page).boundingBox();
  expect((main?.x ?? 0) + (main?.width ?? 0)).toBeLessThanOrEqual(
    (beside?.x ?? 0) + 1,
  );

  await field(page).fill(WHY);
  await page.keyboard.press("Enter");
  await expect(
    column(page).getByRole("status").filter({ hasText: "es condicional" }),
  ).toHaveCount(1);
  await column(page)
    .getByText(/^Ver l.*cita/)
    .click();
  await expect(column(page).getByText("«Architettura TCP/IP»")).toBeVisible();
  await accessible(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await accessible(page);

  await column(page).getByRole("link", { name: "Ver el análisis" }).click();
  await page.waitForURL("**/estudiante/analisis/**");
  await expect(column(page).getByText(WHY)).toBeVisible();
  await page.reload();
  await expect(column(page).getByText(WHY)).toBeVisible();
  // Open since before: what is typed in the page stays in the page.
  await page.waitForLoadState("networkidle");
  await expect(field(page)).not.toBeFocused();

  await column(page).getByRole("button", { name: "Empezar de nuevo" }).click();
  await expect(column(page).getByText(WHY)).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(column(page)).toHaveCount(0);
  await expect(opener(page)).toHaveAttribute("aria-expanded", "false");
  // Also after the reload, which forgot what had opened it.
  await expect(opener(page)).toBeFocused();
});

test("keeps the focus when the next page draws it again", async ({ page }) => {
  await demoStudent(page);
  await page.goto("/estudiante");
  await opener(page).click();
  await field(page).fill("donde cambio la contraseña");
  await page.keyboard.press("Enter");
  const link = column(page).getByRole("link", { name: /Ajustes/ });
  await link.focus();
  await page.keyboard.press("Enter");
  await expectPath(page, "/cuenta/seguridad");
  await expect(field(page)).toBeFocused();
});

test("the search passes a question on, and stays a search for the rest", async ({
  page,
}) => {
  await demoStudent(page);
  await page.goto("/estudiante");
  await page
    .getByRole("button", {
      name: "Pregunta por asignaturas y plazos",
    })
    .click();
  const palette = page.getByRole("dialog", { name: "Buscar" });
  await page.keyboard.type("plazos");
  await expect(palette.getByRole("option").first()).toHaveText("Calendario");
  await expect(palette.getByRole("option").last()).toHaveText(
    "Preguntar a Erasmo: «plazos»",
  );
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("¿qué plazos tengo?");
  await expect(palette.getByRole("option").first()).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(
    column(page)
      .getByRole("listitem")
      .filter({ hasText: /^Learning Agreement/ }),
  ).toBeVisible();
  await expect(field(page)).toBeFocused();

  // One of the home's own suggestions follows the same conversation.
  await page
    .getByRole("main")
    .getByRole("list", { name: "Sugerencias" })
    .getByRole("button", { name: "¿Qué hago ahora?" })
    .click();
  await expect(
    column(page)
      .getByRole("listitem")
      .getByText(/^Lo siguiente:/),
  ).toBeVisible();
});

test("the search finds the same from any page, and only what is one's own", async ({
  page,
  browser,
}) => {
  await demoStudent(page);
  const palette = page.getByRole("dialog", { name: "Buscar" });
  const options = palette.getByRole("option");
  for (const path of [
    "/estudiante/fuentes",
    "/estudiante/plazos",
    "/estudiante/asignaturas",
    "/estudiante/documentos",
    "/catalogo",
    "/cuenta/seguridad",
  ]) {
    await page.goto(path);
    // The shortcut does nothing until the page has started.
    await expect(async () => {
      if (!(await palette.isVisible()))
        await page.keyboard.press("ControlOrMeta+k");
      await expect(palette).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await page.keyboard.type("redes");
    await expect(options.first(), path).toContainText("Redes I");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("bolonia");
    await expect(options.first(), path).toContainText("Bolonia");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("semestre");
    await expect(options.first(), path).toHaveText("Plan de estudios");
  }
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("redes bolonia");
  await page.keyboard.press("Enter");
  await page.waitForURL("**/estudiante?destino=*&asignatura=*");

  const context = await browser.newContext();
  await attachRandomAuthIp(context);
  const other = await context.newPage();
  await signUpAndVerify(other, newEmail());
  await other.goto("/estudiante/fuentes");
  await expect(async () => {
    const dialog = other.getByRole("dialog", { name: "Buscar" });
    if (!(await dialog.isVisible()))
      await other.keyboard.press("ControlOrMeta+k");
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await other.keyboard.type("redes");
  await expect(other.getByText("Nada coincide con «redes».")).toBeVisible();
  await context.close();
});

test("a guide points at the control and ticks what the state says", async ({
  page,
}) => {
  await demoStudent(page);
  await page.goto("/estudiante/plazos");
  await opener(page).click();
  await field(page).fill("como descargo el pdf");
  await page.keyboard.press("Enter");
  await column(page)
    .getByRole("button", { name: /^Guíame/ })
    .click();
  const steps = column(page).locator("[data-erasmo-guide] li");
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(0)).toContainText("(Hecho)");
  await expect(steps.nth(1)).toHaveAttribute("aria-current", "step");
  await steps.nth(1).getByRole("button", { name: "Enséñame dónde" }).click();
  await page.waitForURL("**/estudiante/propuestas/**");
  const save = page.locator('[data-erasmo="version"]').first();
  await expect(save).toBeFocused();
  await expect(
    page.getByRole("group", { name: "Erasmo te señala el sitio" }),
  ).toBeVisible();
  await expect(page.locator("[data-erasmo-ring]")).toBeInViewport();
  await accessible(page);
  await save.click();
  await expect(steps.nth(1)).toContainText("(Hecho)");
  await expect(steps.nth(2)).toHaveAttribute("aria-current", "step");
});

const kept = (page: Page) =>
  page.evaluate(() => sessionStorage.getItem("erasmust-erasmo"));

async function askDeadlines(page: Page) {
  // Later, a session that has just ended would close the page on its answer.
  const visit = page.waitForResponse("**/api/estudiante/inicio/visita");
  await page.goto("/estudiante");
  await visit;
  await opener(page).click();
  await field(page).fill("que plazos tengo");
  await page.keyboard.press("Enter");
  await expect(
    column(page)
      .getByRole("listitem")
      .filter({ hasText: /^Learning Agreement/ }),
  ).toBeVisible();
  expect(await kept(page)).toContain("que plazos tengo");
}

const NO_COURSES =
  "UPDATE mobility.student_context SET origin_course_ids = '{}' WHERE user_id = $1";
const only = (code: string | null) => `
  DELETE FROM mobility.destination_interest WHERE user_id = $1
  AND destination_institution_id NOT IN
    (SELECT id FROM institutions.institution WHERE name LIKE '${code ?? "-"}%')`;
const NO_DRAFT = "DELETE FROM mobility.proposal_draft WHERE user_id = $1";

// The step in turn of each guide, on its real page. What is done has no place
// to show, so each one starts from the state that leaves it pending.
for (const { ask, step, after } of [
  { ask: "quiero cambiar mis asignaturas", step: 1, after: [NO_COURSES] },
  { ask: "¿Cómo guardo un destino?", step: 1, after: [only(null)] },
  { ask: "¿Cómo guardo un destino?", step: 2, after: [only("Bolonia")] },
  { ask: "¿Cómo analizo un destino?", step: 2, after: [only("Dresde")] },
  { ask: "¿Cómo creo una propuesta?", step: 1, after: [NO_DRAFT] },
  { ask: "¿Cómo creo una propuesta?", step: 2, after: [] },
])
  test(`shows the place of step ${step + 1}: ${ask}`, async ({ page }) => {
    await demoStudent(page, after);
    await page.goto("/estudiante/plazos");
    await opener(page).click();
    await field(page).fill(ask);
    await page.keyboard.press("Enter");
    await column(page)
      .getByRole("button", { name: /^Guíame/ })
      .first()
      .click();
    const current = column(page).locator("[data-erasmo-guide] li").nth(step);
    await expect(current).toHaveAttribute("aria-current", "step");
    await current.getByRole("button", { name: "Enséñame dónde" }).click();
    await expect(page.locator("[data-erasmo-ring]")).toBeInViewport();
    await expect(
      page.getByRole("group", { name: "Erasmo te señala el sitio" }),
    ).toBeVisible();
    await accessible(page);
  });

test("says the rows of an answer to who does not see them", async ({
  page,
}) => {
  await demoStudent(page);
  await askDeadlines(page);
  await expect(
    column(page).getByRole("status").filter({ hasText: "próximo" }),
  ).toContainText("Learning Agreement, ");
});

test("shows and says what it has understood, and lets it be changed", async ({
  page,
}) => {
  await demoStudent(page);
  await page.goto("/estudiante");
  await opener(page).click();
  await field(page).fill("por que redes es condicional");
  await page.keyboard.press("Enter");
  const turns = column(page).locator("ol > li");
  const about = "Redes I · Bolonia (demostración)";
  await expect(turns.last().getByText(about)).toBeVisible();
  await expect(
    column(page).getByRole("status").filter({ hasText: about }),
  ).toHaveCount(1);
  await accessible(page);
  await turns.last().getByRole("button", { name: "Cambiar destino" }).click();
  await expect(turns).toHaveCount(2);
  await turns
    .last()
    .getByRole("button", { name: "Brno (demostración)" })
    .click();
  await expect(
    turns.last().getByText("Redes I · Brno (demostración)"),
  ).toBeVisible();
  // It stays there when the question is another one.
  await field(page).fill("que encaja alli");
  await page.keyboard.press("Enter");
  await expect(turns).toHaveCount(4);
  await expect(
    turns.last().getByText(/^Sobre: Brno \(demostración\)$/),
  ).toBeVisible();
});

test("leaves the page its room beside the column", async ({ page }) => {
  await demoStudent(page);
  await page.goto("/estudiante");
  const deadlines = page.getByRole("region", { name: "Próximas fechas" });
  const next = page.locator("main h1").first();
  const month = page.locator('section[aria-labelledby="mes"]');
  const beside = async () => {
    const [a, b] = [await month.boundingBox(), await next.boundingBox()];
    return a !== null && b !== null && a.x > b.x + 300;
  };
  for (const width of [1280, 1440, 1535]) {
    await page.setViewportSize({ width, height: 900 });
    await opener(page).click();
    await expect(column(page)).toBeVisible();
    // Below, but still in the page.
    await expect(deadlines).toBeVisible();
    await expect.poll(beside).toBe(false);
    await accessible(page);
    await page.keyboard.press("Escape");
    await expect(column(page)).toHaveCount(0);
    await expect.poll(beside).toBe(true);
  }
});

test("has its button on every page, over none of its controls", async ({
  page,
}) => {
  test.slow();
  await demoStudent(page);
  // One analysis and one proposal, whatever their identifiers.
  const details: string[] = [];
  for (const section of ["/analisis", "/propuestas"]) {
    await page.goto(`/estudiante${section}`);
    const link = page.locator(`main a[href^="/estudiante${section}/"]`).first();
    const href = await link.getAttribute("href");
    details.push((href ?? "").replace("/estudiante", "").replace(/[?#].*/, ""));
  }
  expect(details.every((path) => path.length > 12)).toBe(true);
  for (const width of [1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of [
      "",
      "/comparar",
      "/comparar/mapa",
      "/comparar/guardados",
      "/comparar/frente-a-frente",
      "/plan",
      "/asignaturas",
      "/analisis",
      "/propuestas",
      "/documentos",
      "/plazos",
      "/fuentes",
      "/contexto",
      ...details,
    ]) {
      await page.goto(`/estudiante${path}`);
      await expect(opener(page)).toBeInViewport({ ratio: 1 });
      // The end of the page is not there until its content has come.
      const covered = async () => {
        await page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
          for (const el of document.querySelectorAll("main *"))
            if (/auto|scroll/.test(getComputedStyle(el).overflowY))
              el.scrollTop = el.scrollHeight;
        });
        return await opener(page).evaluate((button) => {
          const own = button.getBoundingClientRect();
          return [
            ...document.querySelectorAll<HTMLElement>(
              "main a, main button, main input, main select, main textarea",
            ),
          ]
            .filter((el) => el.checkVisibility())
            .filter((el) => {
              const at = el.getBoundingClientRect();
              return (
                at.width > 1 &&
                at.left < own.right &&
                at.right > own.left &&
                at.top < own.bottom &&
                at.bottom > own.top
              );
            })
            .map((el) => el.textContent);
        });
      };
      await expect(async () => {
        const height = () =>
          page.evaluate(() => document.documentElement.scrollHeight);
        const before = await height();
        await page.waitForTimeout(400);
        expect(await height()).toBe(before);
        expect(await covered(), `${path} at ${width}`).toEqual([]);
      }).toPass({ timeout: 10_000 });
    }
  }
});

test("is a dialog where a column does not fit", async ({ page }) => {
  await demoStudent(page);
  for (const width of [1024, 1279]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/estudiante");
    await opener(page).click();
    await expect(sheet(page)).toBeVisible();
    expect(await sheet(page).boundingBox()).toMatchObject({
      x: width - 372,
      width: 372,
    });
    // Nothing behind it can be reached while it covers it.
    expect(await sheet(page).evaluate((el) => el.matches(":modal"))).toBe(true);
    await accessible(page);
    await page.mouse.click(200, 400);
    await expect(sheet(page)).toBeHidden();
    await expect(opener(page)).toBeFocused();
  }
});

test("forgets the conversation however the session ends", async ({
  page,
  context,
}) => {
  await demoStudent(page);
  await askDeadlines(page);

  // It expires, and the same person comes back.
  const cookies = await context.cookies();
  await context.clearCookies();
  await field(page).fill("que hago ahora");
  await page.keyboard.press("Enter");
  const notice = page.getByRole("dialog", { name: "Tu sesión ha terminado" });
  await expect(notice).toBeVisible();
  await expect.poll(() => kept(page)).toBeNull();
  await context.addCookies(cookies);
  await notice.getByRole("button", { name: "Ya he entrado" }).click();
  await expect(notice).toHaveCount(0);

  // Signed out in another tab.
  await askDeadlines(page);
  const other = await context.newPage();
  await other.goto("/estudiante");
  await other.getByRole("button", { name: /^Tu cuenta/ }).click();
  await other.getByRole("button", { name: "Cerrar sesión" }).click();
  await expectPath(other, "/entrar");
  await expect(notice).toBeVisible();
  await expect.poll(() => kept(page)).toBeNull();
});

test("forgets the conversation with the account", async ({ page }) => {
  await demoStudent(page);
  await askDeadlines(page);
  await page.goto("/cuenta/seguridad");
  await page.locator("#delete-account-password").fill(PASSWORD);
  await page.locator("#delete-account-confirm").check();
  await page
    .getByRole("button", { name: "Eliminar cuenta definitivamente" })
    .click();
  await expectPath(page, "/cuenta/eliminada");
  expect(await kept(page)).toBeNull();
});

test("says what failed and keeps the question", async ({ page, context }) => {
  await demoStudent(page);
  await page.goto("/estudiante");
  await opener(page).click();
  await expect(
    column(page).getByRole("list", { name: "Sugerencias" }),
  ).toBeVisible();
  await context.setOffline(true);
  await field(page).fill("que plazos tengo");
  await page.keyboard.press("Enter");
  await expect(
    column(page).getByRole("listitem").getByText("No hay conexión."),
  ).toBeVisible();
  await context.setOffline(false);
  await page.route(API, (route) => route.fulfill({ status: 503, body: "{}" }));
  await column(page).getByRole("button", { name: "Reintentar" }).click();
  await expect(
    column(page)
      .getByRole("listitem")
      .getByText("No he podido mirar tus datos."),
  ).toBeVisible();
  await accessible(page);
  await page.unroute(API);
  await column(page).getByRole("button", { name: "Reintentar" }).click();
  await expect(
    column(page)
      .getByRole("listitem")
      .filter({ hasText: /^Learning Agreement/ }),
  ).toBeVisible();
  await expect(column(page).getByText("que plazos tengo")).toHaveCount(1);

  // The session ended elsewhere: the same notice as everywhere.
  await context.clearCookies();
  await field(page).fill("que hago ahora");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Tu sesión ha terminado" }),
  ).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("has its own icon beside the brand", async ({ page }) => {
    await demoStudent(page);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/estudiante");
      const brand = page
        .getByRole("link", { name: "Erasmust" })
        .filter({ visible: true });
      const drawing = (of: ReturnType<typeof bubble>) =>
        of.locator("svg").innerHTML();
      expect(await drawing(bubble(page))).not.toBe(await drawing(brand));
      const [a, b] = [
        await bubble(page).boundingBox(),
        await brand.boundingBox(),
      ];
      expect(a).toMatchObject({ width: 44, height: 44 });
      expect((a?.x ?? width) + 44).toBeLessThanOrEqual(b?.x ?? 0);
      expect((b?.x ?? width) + (b?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }
  });

  test("covers the page and leaves it to show the place", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await demoStudent(page);
    await page.goto("/estudiante");
    await accessible(page);
    await bubble(page).click();
    await expect(sheet(page)).toBeVisible();
    await accessible(page);
    await field(page).fill(WHY);
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route(API, async (route) => {
      await held;
      await route.continue();
    });
    await sheet(page).getByRole("button", { name: "Enviar" }).click();
    await expect(
      sheet(page).getByRole("listitem").getByText("Buscando en tus datos…"),
    ).toBeVisible();
    await expect(sheet(page).locator(".erasmo-busy")).toHaveCSS(
      "animation-name",
      "none",
    );
    answer();
    await sheet(page).getByRole("link", { name: "Ver el detalle" }).click();
    await expect(sheet(page)).toBeHidden();
    // The detail opens over the page, no longer behind Erasmo.
    const detail = page.locator("dialog[open]");
    await expect(detail).toContainText("Redes I");
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
    await bubble(page).click();
    await accessible(page);
    await page.keyboard.press("Escape");
    await expect(sheet(page)).toBeHidden();
    await expect(bubble(page)).toBeFocused();
    // Never open on its own over a page that has just loaded.
    await bubble(page).click();
    await page.reload();
    await expect(bubble(page)).toBeVisible();
    await expect(sheet(page)).toBeHidden();
  });
});

test("is not in the welcome nor for visitors, and signing out forgets it", async ({
  page,
}) => {
  await page.goto("/catalogo");
  await expect(opener(page)).toHaveCount(0);
  const email = newEmail();
  await signUpAndVerify(page, email);
  await page.goto("/estudiante");
  await expect(page.locator("[data-welcome]")).toBeAttached();
  await expect(opener(page)).toBeHidden();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("¿qué plazos tengo?");
  await expect(
    page.getByRole("option", { name: /Preguntar a Erasmo/ }),
  ).toHaveCount(0);

  await seedDemo(email, new Date());
  await page.goto("/estudiante");
  await opener(page).click();
  await field(page).fill("que plazos tengo");
  await page.keyboard.press("Enter");
  await expect(
    column(page)
      .getByRole("listitem")
      .filter({ hasText: /^Learning Agreement/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: /^Tu cuenta/ }).click();
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expectPath(page, "/entrar");
  expect(
    await page.evaluate(() => sessionStorage.getItem("erasmust-erasmo")),
  ).toBeNull();
});

test("explains a word with its official quote and says it when it does not know", async ({
  page,
}) => {
  await demoStudent(page);
  await page.goto("/estudiante/plazos");
  await opener(page).click();
  const ask = async (question: string) => {
    await field(page).fill(question);
    await page.keyboard.press("Enter");
  };
  await ask("¿Qué es un ECTS?");
  await column(page)
    .getByText(/^Ver l.*cita/)
    .click();
  await expect(
    column(page)
      .getByText(/Real Decreto 1125\/2003/)
      .first(),
  ).toBeVisible();
  await accessible(page);

  await ask("me faltan creditos");
  await expect(
    column(page)
      .getByRole("link", { name: /Redes I/ })
      .first(),
  ).toBeVisible();

  // Close to what it knows, but another thing: it never answers for it.
  await ask("¿hay ascensor en la residencia?");
  await expect(
    column(page).getByText("¿hay ascensor en la residencia?"),
  ).toBeVisible();
  await expect(
    column(page)
      .getByRole("status")
      .filter({ hasText: "prefiero decírtelo a inventar" }),
  ).toHaveCount(1);
  await accessible(page);
});

test("tells the date to change the agreement from the one to hand it in", async ({
  page,
}) => {
  await demoStudent(page);
  await page.goto("/estudiante/plazos");
  await opener(page).click();
  const ask = async (question: string) => {
    await field(page).fill(question);
    await page.keyboard.press("Enter");
  };
  await ask("¿Puedo cambiar asignaturas cuando esté allí?");
  await expect(
    column(page)
      .getByText(/cinco semanas siguientes/)
      .first(),
  ).toBeVisible();
  await ask("¿hasta cuándo?");
  await expect(column(page).getByText("¿hasta cuándo?")).toBeVisible();
  await expect(
    column(page)
      .getByRole("status")
      .filter({ hasText: /cinco semanas siguientes/ }),
  ).toHaveCount(1);
  await expect(column(page).getByText(/^Este es el próximo plazo/)).toHaveCount(
    0,
  );

  await ask("¿Qué plazo tiene el Learning Agreement?");
  await expect(
    column(page)
      .getByText(/tiene dos plazos distintos/)
      .first(),
  ).toBeVisible();
  await accessible(page);
});

test("goes on about what it explained and says what the platform says of their data", async ({
  page,
}) => {
  await demoStudent(page);
  await page.goto("/estudiante/plazos");
  await opener(page).click();
  const ask = async (question: string) => {
    await field(page).fill(question);
    await page.keyboard.press("Enter");
  };
  await ask("¿Qué es el Learning Agreement?");
  await expect(
    column(page)
      .getByText(/es el documento que dice qué vas a estudiar/)
      .first(),
  ).toBeVisible();
  await ask("¿y quién lo firma?");
  await expect(
    column(page)
      .getByText(/necesita el visto bueno de tres partes/)
      .first(),
  ).toBeVisible();

  await ask("¿quién puede ver mis datos?");
  await expect(
    column(page)
      .getByText(/^Quién puede verlos no lo sé/)
      .first(),
  ).toBeVisible();
  await accessible(page);
  await column(page).getByRole("link", { name: "Ir a Mi perfil" }).click();
  await expectPath(page, "/estudiante/contexto");
  await expect(
    page.getByRole("heading", { name: "Tus datos académicos mínimos" }),
  ).toBeVisible();
});
