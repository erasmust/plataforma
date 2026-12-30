import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import {
  attachRandomAuthIp,
  newEmail,
  signUpAndVerify,
  test,
  waitForAnimations,
} from "./helpers.ts";
import {
  REGISTRY_URL,
  saveProfile,
  saveRecord,
  seedStudies,
} from "./student-catalog-seed.ts";

// Where an analysis can be asked for, and what a link that leads nowhere says.

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 120_000 });

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

/** A page that does not come fails there, not at the end of the test. */
const SOON = { timeout: 30_000 };

const ANALYSES = "/estudiante/analisis";
const PROPOSALS = "/estudiante/propuestas";

async function query<T extends pg.QueryResultRow>(
  sql: string,
  values: unknown[],
): Promise<T[]> {
  const db = new pg.Client({
    connectionString: process.env.DATABASE_ADMIN_URL,
    connectionTimeoutMillis: 10_000,
    // On the server too: nothing is left waiting for a lock.
    statement_timeout: 10_000,
    query_timeout: 15_000,
  });
  await db.connect();
  try {
    return (await db.query<T>(sql, values)).rows;
  } finally {
    await db.end();
  }
}

const university = (name: string, country: string) =>
  saveRecord("institution", {
    code: `LL-${randomUUID().slice(0, 8)}`,
    name,
    country,
    website: REGISTRY_URL,
  });

const withoutCountry = (id: string) =>
  query("UPDATE institutions.institution SET country = '' WHERE id = $1", [id]);

async function demoStudent(page: Page) {
  const email = newEmail();
  await signUpAndVerify(page, email);
  return seedDemo(email, new Date());
}

/** One analysis and one proposal of the student. */
async function theirThings(userId: string) {
  const [analysis] = await query<{ id: string }>(
    "SELECT id FROM engine.analysis WHERE user_id = $1 AND status = 'completed' LIMIT 1",
    [userId],
  );
  const [draft] = await query<{ id: string }>(
    "SELECT id FROM mobility.proposal_draft WHERE user_id = $1 LIMIT 1",
    [userId],
  );
  if (!analysis || !draft) throw new Error("The scenario has no analysis");
  return { analysis: analysis.id, draft: draft.id };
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

test("offers to analyse only universities of another country, the saved ones first", async ({
  page,
}) => {
  const run = randomUUID().slice(0, 6);
  const home = await university(`Universidad de aquí ${run}`, "España");
  const abroad = await university(`Universidad de fuera ${run}`, "Noruega");
  const unknown = await university(`Universidad sin país ${run}`, "Italia");
  await withoutCountry(unknown);
  const { destinations, origin, userId } = await demoStudent(page);

  await page.goto(ANALYSES, SOON);
  const select = page.getByLabel("Universidad de destino");
  const offered = (id: string) => select.locator(`option[value="${id}"]`);
  await expect(offered(abroad)).toHaveCount(1);
  await expect(offered(home)).toHaveCount(0);
  await expect(offered(origin)).toHaveCount(0);
  await expect(
    page.getByText("No salen las universidades de España"),
  ).toBeVisible();
  // What is not known is said, never hidden.
  await expect(offered(unknown)).toHaveText(/no consta su país/);

  // Dresde is saved and has no analysis: it is the first one and the chosen.
  const [bologna, brno, lodz, dresden] = destinations as [
    string,
    string,
    string,
    string,
  ];
  await expect(
    select.locator("optgroup").first().locator("option"),
  ).toHaveCount(1);
  await expect(select.locator("optgroup").first()).toHaveAttribute(
    "label",
    "Tus destinos guardados",
  );
  await expect(select).toHaveValue(dresden);
  // With an analysis, done or on its way, it is not new.
  for (const id of [bologna, brno, lodz])
    await expect(offered(id)).toHaveCount(0);
  const list = page.getByRole("region", { name: "Destinos y análisis" });
  const row = (name: string) =>
    list.getByRole("listitem").filter({ hasText: name });
  await expect(
    row("Brno").getByRole("button", { name: /Volver a analizar/ }),
  ).toBeVisible();
  await expect(row("Łódź").getByText("Analizando…")).toBeVisible();
  await expect(row("Łódź").getByRole("button")).toHaveCount(0);
  await expect(row("Bolonia").getByRole("button")).toHaveCount(0);
  await accessible(page);

  // One they saved is never hidden, not even from their own country.
  await query(
    `INSERT INTO mobility.destination_interest (user_id, origin_institution_id, destination_institution_id)
     VALUES ($1, $2, $3)`,
    [userId, origin, home],
  );
  await page.reload(SOON);
  await expect(offered(home)).toHaveText(/en tu país, sin oferta conocida/);
  await expect(
    page.getByText(
      "no nos consta ninguna oferta vigente para tu curso y tu titulación",
    ),
  ).toBeVisible();
  await accessible(page);

  await page.goto(`${PROPOSALS}?nueva=1`, SOON);
  await expect(offered(abroad)).toHaveCount(1);
  await expect(offered(home)).toHaveText(/en tu país, sin oferta conocida/);
  await expect(offered(unknown)).toHaveText(/no consta su país/);
  await accessible(page);
});

test("hides nothing when the country of the student's university is not known", async ({
  page,
}) => {
  const run = randomUUID().slice(0, 6);
  const studies = await seedStudies(`Origen sin país ${run}`);
  await withoutCountry(studies.institutionId);
  const other = await university(`Universidad cualquiera ${run}`, "España");
  await signUpAndVerify(page, newEmail());
  await saveProfile(page, studies);
  await page.goto(PROPOSALS, SOON);
  const select = page.getByLabel("Universidad de destino");
  await expect(select.locator(`option[value="${other}"]`)).toHaveCount(1);
  await expect(
    select.locator(`option[value="${studies.institutionId}"]`),
  ).toHaveCount(0);
  await expect(
    page.getByText("No consta el país de tu universidad"),
  ).toBeVisible();
});

test("a link to something that is not there, or not theirs, says the same to everybody", async ({
  page,
  browser,
}) => {
  test.slow();
  const { userId } = await demoStudent(page);
  const { analysis, draft } = await theirThings(userId);
  const cases = [
    {
      base: ANALYSES,
      own: analysis,
      title: "Este análisis no está en tu cuenta",
      action: "Ver tus análisis",
    },
    {
      base: PROPOSALS,
      own: draft,
      title: "Esta propuesta no está en tu cuenta",
      action: "Ver tus propuestas",
    },
  ];
  for (const { base, own } of cases)
    expect((await page.goto(`${base}/${own}`, SOON))?.status()).toBe(200);

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  await attachRandomAuthIp(context);
  const other = await context.newPage();
  try {
    // A visitor signs in first, whatever the address is.
    for (const { base, own } of cases)
      for (const id of [own, randomUUID(), "nada"]) {
        await other.goto(`${base}/${id}`, SOON);
        const at = new URL(other.url());
        expect(at.pathname).toBe("/entrar");
        // What is not an address of the area is not a place to return to.
        expect(at.searchParams.get("siguiente")).toBe(
          id === "nada" ? "/estudiante" : `${base}/${id}`,
        );
      }

    // Another student: theirs, unknown or malformed, all the same.
    const email = newEmail();
    await signUpAndVerify(other, email);
    for (const { base, own, title, action } of cases) {
      const seen = new Set<string>();
      for (const id of [own, randomUUID(), "nada"]) {
        const response = await other.goto(`${base}/${id}`, SOON);
        expect(response?.status()).toBe(404);
        const main = other.getByRole("main");
        await expect(main.getByRole("heading", { level: 1 })).toHaveText(title);
        await expect(
          other.getByRole("navigation").filter({ hasText: "Destinos" }).first(),
        ).toBeVisible();
        const box = await main.getByRole("heading", { level: 1 }).boundingBox();
        const edge = await main.boundingBox();
        expect((box?.x ?? 0) - (edge?.x ?? 0)).toBeGreaterThanOrEqual(16);
        expect((box?.y ?? 0) - (edge?.y ?? 0)).toBeGreaterThanOrEqual(16);
        seen.add(`${await other.title()}\n${await main.innerText()}`);
      }
      expect(seen.size).toBe(1);
      await accessible(other);
      await other.getByRole("main").getByRole("link", { name: action }).click();
      await other.waitForURL((url) => url.pathname === base);
    }
    await other.setViewportSize({ width: 390, height: 844 });
    await other.goto(`${ANALYSES}/${analysis}`, SOON);
    await accessible(other);

    // Somebody without the student role: refused before any id is read.
    await query(
      `UPDATE identity.membership SET revoked_at = now()
       WHERE user_id = (SELECT id FROM identity."user" WHERE email = $1)`,
      [email],
    );
    for (const { base, own } of cases) {
      const seen = new Set<string>();
      for (const id of [own, randomUUID()]) {
        const response = await other.goto(`${base}/${id}`, SOON);
        expect(response?.status()).toBe(403);
        const heading = other.getByRole("heading", {
          name: "No tienes acceso a esta página",
        });
        expect((await heading.boundingBox())?.x).toBeGreaterThanOrEqual(16);
        seen.add(await other.locator("body").innerText());
      }
      expect(seen.size).toBe(1);
    }
  } finally {
    await context.close();
  }
});

test("while it is analysed the student can leave, reload and learn that it failed", async ({
  page,
}) => {
  const { userId } = await demoStudent(page);
  const [running] = await query<{ id: string }>(
    `UPDATE engine.analysis SET created_at = now() - interval '25 minutes'
     WHERE user_id = $1 AND status IN ('queued', 'running') RETURNING id`,
    [userId],
  );
  await page.goto(`${ANALYSES}/${running?.id}`, SOON);
  const wait = page.getByRole("status").filter({ hasText: "Analizando" });
  await expect(wait).toContainText("Puedes cerrar esta página");
  await expect(wait).toContainText("Pedido hace 25 minutos");
  await expect(wait).toContainText("Está tardando");
  await accessible(page);
  await page.reload(SOON);
  await expect(wait).toContainText("Pedido hace 25 minutos");

  // Without an answer it says so instead of going on as if nothing happened.
  await page.route("**/api/estudiante/analisis/*", (route) => route.abort());
  await expect(wait).toContainText("No podemos comprobar", { timeout: 25_000 });
  await page.unroute("**/api/estudiante/analisis/*");

  await query("UPDATE engine.analysis SET status = 'failed' WHERE id = $1", [
    running?.id,
  ]);
  await expect(page.getByText("no llegó a completarse")).toBeVisible({
    timeout: 25_000,
  });
  await expect(
    page.getByRole("button", { name: "Volver a analizar" }),
  ).toBeVisible();
  await page.goto(ANALYSES, SOON);
  const row = page.getByRole("listitem").filter({ hasText: "Łódź" });
  await expect(row.getByText("No se pudo analizar")).toBeVisible();
  await expect(
    row.getByRole("button", { name: /Volver a analizar/ }),
  ).toBeVisible();
});
