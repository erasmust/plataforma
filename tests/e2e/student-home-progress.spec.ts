import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { newEmail, signUpAndVerify, test } from "./helpers.ts";

// The home knows what is done from the facts, whether the destination is saved
// or not, and says one next step. The unit tests of _home cover every state.

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

const STEP = "Resuelve Redes I en Bolonia (demostración)";

async function openDemo(page: Page) {
  const email = newEmail();
  await signUpAndVerify(page, email);
  const { userId, destinations } = await seedDemo(email, new Date());
  const [bologna = "", brno = ""] = destinations;
  return { userId, bologna, brno };
}

async function sql(text: string, values: unknown[]) {
  const db = new pg.Client({
    connectionString: process.env.DATABASE_ADMIN_URL,
  });
  await db.connect();
  try {
    await db.query(text, values);
  } finally {
    await db.end();
  }
}

const unsave = (userId: string, ids: string[]) =>
  sql(
    "DELETE FROM mobility.destination_interest WHERE user_id = $1 AND destination_institution_id = ANY($2)",
    [userId, ids],
  );

const visitedAWeekAgo = (userId: string) =>
  sql(
    `INSERT INTO mobility.home_visit (user_id, last_seen_at, since_at)
     VALUES ($1, now() - interval '7 days', NULL)
     ON CONFLICT (user_id) DO UPDATE
     SET last_seen_at = excluded.last_seen_at, since_at = NULL`,
    [userId],
  );

async function expectNoAxeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => n.target.join(" ")),
    })),
  ).toEqual([]);
}

test("work with a destination that is not saved is not lost, in light and dark", async ({
  page,
}) => {
  const { userId, bologna } = await openDemo(page);
  await sql("DELETE FROM mobility.destination_interest WHERE user_id = $1", [
    userId,
  ]);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/estudiante");
  const main = page.getByRole("region", { name: /^En Bolonia/ });
  await expect(main).toBeVisible();
  await expect(page.getByText("Explora tus destinos")).toHaveCount(0);
  await expect(main.getByText("Donde más has avanzado")).toBeVisible();
  await expect(main.getByRole("heading", { name: STEP })).toBeVisible();
  const facts = main.getByRole("list", { name: "Hecho hasta ahora" });
  await expect(facts).toContainText("3 de 5 asignaturas unidas");
  await expect(facts).toContainText(/v1 guardada el .+, con cambios después/);
  await expect(
    main.getByRole("link", { name: "Guardarlo en Destinos" }),
  ).toHaveAttribute("href", `/estudiante/comparar?destino=${bologna}`);
  // It is not counted among the saved ones, here or in the menu.
  await expect(
    page.getByRole("region", { name: "Tus destinos guardados" }),
  ).toHaveCount(0);
  await expectNoAxeViolations(page);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await expectNoAxeViolations(page);
});

test("beside a saved destination with a result, the unsaved proposal waits in its line", async ({
  page,
}) => {
  const { userId, bologna } = await openDemo(page);
  await unsave(userId, [bologna]);
  await page.goto("/estudiante");
  await expect(
    page.getByRole("region", { name: /^Tu semestre en Brno/ }),
  ).toBeVisible();
  const line = page.getByRole("list", { name: "Sin guardar:" });
  await expect(line).toContainText("Bolonia (demostración) v1");
  await line.getByRole("link", { name: /^Bolonia/ }).click();
  await expect(
    page.getByRole("region", { name: /^Tu semestre en Bolonia/ }),
  ).toBeVisible();
  await expect(page.getByText("Lo último que abriste")).toBeVisible();
});

test("on a phone the step and the next date come first, and the whole box opens it", async ({
  page,
}) => {
  const { userId } = await openDemo(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/estudiante");
  const step = page.locator("main a.bg-primary");
  await expect(step).toHaveCount(1);
  await expect(page.getByRole("heading", { name: STEP })).toHaveCount(1);
  const bottomOf = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => el.getBoundingClientRect().bottom + window.scrollY);
  // The button, whole and with room above the bar of the first screen; the
  // date, in one screen and a half. Without news, and with them.
  const news = page.locator("details", { hasText: /novedad(es)? desde el/ });
  for (const items of [0, 3]) {
    if (items > 0) {
      await visitedAWeekAgo(userId);
      await page.reload();
    }
    await expect(news).toHaveCount(items > 0 ? 1 : 0);
    await expect(step).toBeVisible();
    expect(await bottomOf("main a.bg-primary")).toBeLessThan(660);
    expect(await bottomOf("section[aria-labelledby=plazos] li")).toBeLessThan(
      1266,
    );
  }
  // One line that a tap opens.
  const line = news.locator("summary");
  await expect(line).toHaveText(/^3 novedades desde el \d+ \w+ \d{4}$/);
  expect((await line.boundingBox())?.height).toBe(44);
  await expect(news.getByRole("link")).toHaveCount(0);
  await line.click();
  await expect(news.getByRole("link")).toHaveCount(3);
  await expect(
    page.getByRole("button", { name: "Mes siguiente" }),
  ).toBeHidden();
  await expect(
    page.getByRole("region", { name: "Actividad" }).getByRole("listitem"),
  ).toHaveCount(4);
  await expectNoAxeViolations(page);

  // Not on the button: on the title of the step.
  const title = await page.getByRole("heading", { name: STEP }).boundingBox();
  if (!title) throw new Error("no box");
  await page.mouse.click(title.x + 5, title.y + 5);
  await expect(
    page.getByRole("dialog", { name: /^Redes I frente a/ }),
  ).toBeVisible();
});

test("the step opens with the keyboard, and what is new is said and linked", async ({
  page,
}) => {
  const { userId } = await openDemo(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/estudiante");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const news = page.getByRole("region", { name: /^Desde tu última visita/ });
  await expect(news).toHaveCount(0);
  await visitedAWeekAgo(userId);
  await page.goto("/estudiante");
  await expect(news.getByRole("listitem")).toHaveCount(3);
  await expect(
    news.getByRole("link", {
      name: "Ha cambiado una guía o una norma de Brno (demostración)",
    }),
  ).toHaveAttribute("href", /^\/estudiante\/analisis\//);
  await expect(
    news.getByRole("link", { name: /^Learning Agreement vence en \d+ días$/ }),
  ).toHaveAttribute("href", "/estudiante/plazos");

  await page.locator("main a.bg-primary").focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog", { name: /^Redes I frente a/ }),
  ).toBeVisible();
});

test("beside Erasmo the dates and the proposal go next to the month", async ({
  page,
}) => {
  await openDemo(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/estudiante");
  await page.waitForLoadState("networkidle");
  const box = async (id: string) => {
    const found = await page
      .locator(`section[aria-labelledby=${id}]`)
      .boundingBox();
    if (!found) throw new Error(`${id} has no box`);
    return found;
  };
  await page.getByRole("button", { name: "Preguntar a Erasmo" }).click();
  await expect(
    page.getByRole("complementary", { name: "Erasmo" }),
  ).toBeVisible();
  const [hero, month, dates, proposal] = await Promise.all(
    ["titular", "mes", "plazos", "propuesta"].map(box),
  );
  if (!hero || !month || !dates || !proposal) throw new Error("no box");
  expect(month.x).toBeCloseTo(hero.x, 0);
  expect(dates.x).toBeGreaterThan(month.x + month.width);
  expect(proposal.x).toBeCloseTo(dates.x, 0);
  // No empty half: the proposal starts before the month ends.
  expect(proposal.y).toBeLessThan(month.y + month.height);
});
