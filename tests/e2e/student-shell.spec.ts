import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import {
  expectPath,
  newEmail,
  signOut,
  signUpAndVerify,
  test,
} from "./helpers.ts";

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

test.describe("student frame (M6-02)", () => {
  test("the sidebar marks the current section and hides sections without data", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpAndVerify(page, newEmail());

    const nav = page.getByRole("navigation", { name: "Principal" });
    await expect(nav.getByRole("link", { name: "Inicio" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    for (const name of [
      "Explorador de destinos",
      "Motor de equivalencias",
      "Mis propuestas",
      "Plazos",
      "Documentos",
    ]) {
      await expect(nav.getByRole("link", { name })).toBeVisible();
    }
    for (const name of ["Mensajes", "Histórico", "Becas y costes", "Erasmo"]) {
      await expect(page.getByRole("link", { name })).toHaveCount(0);
    }

    // Without a saved profile the sidebar asks for it and invents nothing.
    await expect(page.getByRole("link", { name: /Tu perfil/ })).toContainText(
      "Complétalo para empezar",
    );

    // The student area has its own frame: one main landmark, no public header.
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("banner")).toHaveCount(0);
    await expectNoAxeViolations(page);

    await nav.getByRole("link", { name: "Motor de equivalencias" }).click();
    await expectPath(page, "/estudiante/analisis");
    await expect(
      nav.getByRole("link", { name: "Motor de equivalencias" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Inicio" })).not.toHaveAttribute(
      "aria-current",
      "page",
    );

    await signOut(page);
  });

  test("the theme choice applies at once, survives a reload and can follow the system again", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpAndVerify(page, newEmail());
    const html = page.locator("html");
    await expect(html).not.toHaveAttribute("data-theme", /.+/);
    // People click the visible label; the radio itself is visually hidden.
    const theme = page.getByRole("group", { name: "Tema" });

    await theme.getByText("Oscuro").click();
    await expect(html).toHaveAttribute("data-theme", "dark");
    await expectNoAxeViolations(page);

    await page.reload();
    await expect(html).toHaveAttribute("data-theme", "dark");
    await expect(page.getByRole("radio", { name: "Oscuro" })).toBeChecked();

    await theme.getByText("Sistema").click();
    await expect(html).not.toHaveAttribute("data-theme", /.+/);
    await page.reload();
    await expect(html).not.toHaveAttribute("data-theme", /.+/);
  });

  test("on a phone the menu opens as a dialog and closes with Escape or after navigating", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signUpAndVerify(page, newEmail());

    const menu = page.getByRole("dialog", { name: "Principal" });
    await expect(menu).toBeHidden();
    await page.getByRole("button", { name: "Abrir menú" }).click();
    await expect(menu).toBeVisible();
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();

    await page.getByRole("button", { name: "Abrir menú" }).click();
    await menu.getByRole("link", { name: "Mis propuestas" }).click();
    await expectPath(page, "/estudiante/propuestas");
    await expect(menu).toBeHidden();
  });

  test("the command palette finds sections with the keyboard and gives the focus back (M6-07)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpAndVerify(page, newEmail());
    await page.goto("/estudiante/propuestas");

    const trigger = page.getByRole("button", {
      name: /Busca asignatura, destino o sección/,
    });
    await trigger.click();
    const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
    const input = palette.getByRole("combobox", {
      name: "Buscar asignatura, destino o sección",
    });
    await expect(input).toBeFocused();
    // Without anything typed, the sections are there.
    await expect(
      palette.getByRole("option", { name: "Explorador de destinos" }),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    // Accents do not matter; both «contexto academico» and «perfil» find it.
    await input.fill("contexto academico");
    await expect(palette.getByRole("option")).toHaveCount(1);
    await expect(
      palette.getByRole("option", { name: "Mi perfil" }),
    ).toBeVisible();
    await input.fill("perfil");
    await expect(
      palette.getByRole("option", { name: "Mi perfil" }),
    ).toBeVisible();
    await input.fill("zzz");
    await expect(palette.getByText("Nada coincide con «zzz».")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(palette).toBeHidden();
    await expect(trigger).toBeFocused();

    // ⌘K or Ctrl+K opens it anywhere; Enter follows the selected option.
    await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await input.fill("motor");
    await expect(
      palette.getByRole("option", { name: "Motor de equivalencias" }),
    ).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expectPath(page, "/estudiante/analisis");
  });
});
