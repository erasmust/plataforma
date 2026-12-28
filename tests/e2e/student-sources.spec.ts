import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import { expect, type Page } from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { expectPath, newEmail, signUpAndVerify, test } from "./helpers.ts";

// «Fuentes» (M6-25): what is quoted from each public guide, the sourced rules
// of the student's university and which of their own guides are there.

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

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

async function signUpWithDemo(page: Page) {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email, new Date());
}

const fits = (page: Page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );

test.describe("sources (M6-25)", () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });

  test("each guide shows its facts, what is quoted from it and where it comes from", async ({
    page,
  }) => {
    await signUpWithDemo(page);
    await page.goto("/estudiante/fuentes");
    await expect(
      page.getByRole("heading", { name: "Guías", level: 1 }),
    ).toBeVisible();
    const sheet = page.getByRole("article");
    await expect(sheet.getByRole("heading", { level: 2 })).toHaveText(
      "Statistical Learning",
    );
    await expect(sheet.getByText("Statistical inference")).toBeVisible();
    await expect(sheet.getByText("12 en destino por 12 aquí")).toBeVisible();
    await expect(sheet.getByText("Coincide con tu estancia")).toBeVisible();
    await expect(
      sheet.getByRole("link", { name: /^Leer la guía original/ }),
    ).toHaveAttribute("href", /^https:\/\//);
    await expect(page.getByText("Está en tu propuesta.")).toBeVisible();
    await expectNoAxeViolations(page);

    const reti = page.getByRole("link", { name: /^Reti di Calcolatori/ });
    await reti.click();
    await expect(page).toHaveURL(/\?guia=/);
    await expect(reti).toHaveAttribute("aria-current", "true");
    await expect(sheet.getByRole("heading", { level: 2 })).toHaveText(
      "Reti di Calcolatori",
    );
    await expect(page.getByText("No está en tu propuesta.")).toBeVisible();
    await page.getByRole("link", { name: "Ver las dos guías" }).click();
    await expect(page).toHaveURL(/\/estudiante\/analisis\/[^?]+\?bloque=/);
  });

  test("each rule shows its quote, whom it reaches and what the analyses found", async ({
    page,
  }) => {
    await signUpWithDemo(page);
    await page.goto("/estudiante/fuentes/normas");
    await expect(
      page.getByRole("heading", { name: "Normas", level: 1 }),
    ).toBeVisible();
    const sheet = page.getByRole("article");
    await expect(sheet.getByRole("blockquote")).toHaveText(/\S/);
    await expect(sheet.getByText("Tu grado", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /^En tu análisis de Bolonia/ }),
    ).toBeVisible();
    await expect(
      page.getByText("La decisión es de tu universidad."),
    ).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("link", { name: /^Idioma/ }).click();
    await expect(page).toHaveURL(/\?norma=/);
    await expect(sheet.getByRole("heading", { level: 2 })).toHaveText("Idioma");
  });

  test("the student sees which of their guides are there and never uploads one", async ({
    page,
  }) => {
    await signUpWithDemo(page);
    await page.goto("/estudiante/fuentes/tuyas");
    await expect(
      page.getByRole("heading", { name: "Tenemos todas tus guías", level: 1 }),
    ).toBeVisible();
    await expect(page.getByText("5 de 5 guías")).toBeVisible();
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    await expect(
      page.getByRole("link", {
        name: /^Bolonia \(demostración\) 18 de 30 ECTS/,
      }),
    ).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("link", { name: "Cambiar mis asignaturas" }).click();
    await expectPath(page, "/estudiante/asignaturas");
  });

  test("without a profile the three pages ask for it", async ({ page }) => {
    await signUpAndVerify(page, newEmail());
    for (const [path, title] of [
      ["/estudiante/fuentes", "Guías"],
      ["/estudiante/fuentes/normas", "Normas"],
      ["/estudiante/fuentes/tuyas", "Tus guías"],
    ] as const) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { name: title, level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Completar mi perfil" }),
      ).toHaveAttribute("href", "/estudiante/contexto");
    }
    await expectNoAxeViolations(page);
  });

  test("the pages are private", async ({ page }) => {
    for (const path of ["", "/normas", "/tuyas"]) {
      await page.goto(`/estudiante/fuentes${path}`);
      await expectPath(page, "/entrar");
    }
  });
});

test.describe("sources on a phone (M6-25)", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    colorScheme: "dark",
    reducedMotion: "reduce",
  });

  test("the list and the sheet are two views with the way back", async ({
    page,
  }) => {
    await signUpWithDemo(page);
    await page.goto("/estudiante/fuentes");
    await expect(page.getByRole("article")).toBeHidden();
    const guide = page.getByRole("link", { name: /^Sistemi Operativi/ });
    expect((await guide.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await guide.tap();
    await expect(page.getByRole("article")).toBeVisible();
    await expect(guide).toBeHidden();
    // The list goes with its title: the page still has one.
    await expect(
      page.getByRole("heading", { name: "Guías", level: 1 }),
    ).toHaveCount(1);
    expect(await fits(page)).toBe(true);
    await expectNoAxeViolations(page);
    await page.getByRole("link", { name: "Todas las guías" }).tap();
    await expect(guide).toBeVisible();

    for (const path of ["/normas", "/tuyas"]) {
      await page.goto(`/estudiante/fuentes${path}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await fits(page)).toBe(true);
      await expectNoAxeViolations(page);
    }

    // The random demo hostname can be narrow enough to hide a collision
    // with the credits. Stress the same label after checking the real page.
    const host = `demo-${"m".repeat(32)}.example.test`;
    const source = page
      .getByRole("main")
      .getByRole("link")
      .getByText(/^demo-\w+\.example\.test/)
      .first();
    const contained = await source.evaluate((label, domain) => {
      label.textContent = label.textContent?.replace(/^[^,]+/, domain) ?? "";
      const range = document.createRange();
      range.selectNodeContents(label);
      const column = label.getBoundingClientRect();
      return Array.from(range.getClientRects()).every(
        (line) => line.left >= column.left && line.right <= column.right,
      );
    }, host);
    await expect(source).toContainText(host);
    expect(contained).toBe(true);
    expect(await fits(page)).toBe(true);
  });
});
