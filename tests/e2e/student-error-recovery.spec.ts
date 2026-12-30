import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import pg from "pg";
import { newEmail, signUpAndVerify, test } from "./helpers.ts";

// With the worker of the installed app, as in production (M6-40).
test.use({ serviceWorkers: "allow" });

async function withAdminClient<T>(
  fn: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const connectionString = process.env.DATABASE_ADMIN_URL;
  if (!connectionString) throw new Error("DATABASE_ADMIN_URL is required");
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Drops the connections of the web and rejects new ones until lifted. */
async function cutDatabase() {
  await withAdminClient(async (admin) => {
    await setConnectionLimit(admin, 0);
    await admin.query(`
      SELECT pg_terminate_backend(pid)
      FROM pg_stat_activity
      WHERE usename = 'ea_app' AND datname = current_database()
    `);
  });
}

/** Superusers are exempt, so the admin login can always lift the limit. */
async function setConnectionLimit(admin: pg.Client, limit: 0 | -1) {
  const { rows } = await admin.query("SELECT current_database() AS name");
  await admin.query(
    `ALTER DATABASE ${admin.escapeIdentifier(rows[0].name)} CONNECTION LIMIT ${limit}`,
  );
}

test.describe("student error boundary and DB pool recovery", () => {
  test("shows the Spanish error page inside the student shell when the DB drops and recovers on Reintentar", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpAndVerify(page, newEmail());
    // The welcome of a new account has no menu; the other pages keep it.
    await page.goto("/estudiante/plazos");

    const nav = page.getByRole("navigation", { name: "Principal" });
    await expect(nav).toBeVisible();

    let blocked = false;
    try {
      // Simulate a temporary PostgreSQL drop on the isolated test database:
      // terminate ea_app's idle pool connections and block new logins briefly.
      // The limit is per database: a role limit would reach parallel runs.
      await withAdminClient(async (admin) => {
        await setConnectionLimit(admin, 0);
        blocked = true;
        await admin.query(`
          SELECT pg_terminate_backend(pid)
          FROM pg_stat_activity
          WHERE usename = 'ea_app' AND datname = current_database()
        `);
      });

      // Client navigation keeps StudentLayout mounted while the target page fails.
      await nav.getByRole("link", { name: "Destinos", exact: true }).click();

      const alert = page.getByRole("main").getByRole("alert");
      await expect(
        alert.getByRole("heading", {
          name: "No se ha podido cargar esta página",
        }),
      ).toBeVisible();
      await expect(
        alert.getByRole("button", { name: "Reintentar" }),
      ).toBeVisible();
      await expect(
        alert.getByRole("link", { name: "Volver al inicio" }),
      ).toHaveAttribute("href", "/estudiante");
      await expect(alert).toContainText(/Código del error:\s*\S+/);

      // The student shell stays mounted and no raw DB error leaks to the browser.
      await expect(nav).toBeVisible();
      const bodyText = (await page.locator("body").textContent()) ?? "";
      expect(bodyText).not.toContain("This page couldn't load");
      expect(bodyText).not.toContain("too many connections");
      expect(bodyText).not.toContain("ea_app");

      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(violations).toEqual([]);

      // Restore PostgreSQL connectivity before retrying.
      await withAdminClient(async (admin) => {
        await setConnectionLimit(admin, -1);
      });
      blocked = false;

      await alert.getByRole("button", { name: "Reintentar" }).click();

      await expect(
        page.getByRole("heading", { name: "Destinos", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", {
          name: "No se ha podido cargar esta página",
        }),
      ).toHaveCount(0);
    } finally {
      if (blocked) {
        await withAdminClient(async (admin) => {
          await setConnectionLimit(admin, -1);
        });
      }
    }
  });

  test("says it in Spanish when the page is opened with the DB down, outside and inside the student area", async ({
    page,
  }) => {
    await signUpAndVerify(page, newEmail());
    try {
      await cutDatabase();
      for (const path of ["/cuenta/seguridad", "/estudiante/documentos"]) {
        await page.goto(path);
        // The student layout failed too: one public frame, not its shell.
        const main = page.getByRole("main");
        await expect(main).toHaveCount(1);
        const alert = main.getByRole("alert");
        await expect(
          alert.getByRole("heading", {
            level: 1,
            name: "No hemos podido cargar esta página",
          }),
        ).toBeVisible();
        await expect(
          alert.getByRole("link", { name: "Ir a la portada" }),
        ).toHaveAttribute("href", "/");
        const text = (await page.locator("body").textContent()) ?? "";
        expect(text).not.toContain("This page couldn't load");
        expect(text).not.toContain("too many connections");
        expect(text).not.toContain("ea_app");
        const { violations } = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(violations).toEqual([]);
      }
      // Retrying with the DB still down: the keyboard stays on the message.
      await page.getByRole("button", { name: "Reintentar" }).press("Enter");
      await expect(
        page.getByRole("heading", {
          name: "No hemos podido cargar esta página",
        }),
      ).toBeFocused();
    } finally {
      await withAdminClient((admin) => setConnectionLimit(admin, -1));
    }

    await page.getByRole("button", { name: "Reintentar" }).click();
    await expect(
      page.getByRole("navigation", { name: "Principal" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "No hemos podido cargar esta página" }),
    ).toHaveCount(0);
  });
});
