import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const SIZES = [
  ["phone", 360, 740],
  ["tablet", 768, 1024],
  ["desktop", 1440, 900],
] as const;

for (const theme of ["light", "dark"] as const) {
  for (const [name, width, height] of SIZES) {
    test(`the landing has no serious axe violations or sideways scroll (${name}, ${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Prepara tu Erasmus. Todo en un mismo sitio.",
      );
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBe(0);
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(
        violations.filter(({ impact }) =>
          ["serious", "critical"].includes(impact ?? ""),
        ),
      ).toEqual([]);
    });
  }
}

test("the first screen on a phone says what it is and how to start", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("link", { name: "Empezar gratis" }).first(),
  ).toBeInViewport({ ratio: 1 });
  await expect(
    main.getByRole("link", { name: "Ver un ejemplo" }),
  ).toBeInViewport({ ratio: 1 });
});

test("the keyboard reaches the example, marked as fictitious, and the ways in", async ({
  page,
}) => {
  await page.goto("/");
  const main = page.getByRole("main");
  await main.getByRole("link", { name: "Ver un ejemplo" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#ejemplo$/);
  const example = page.getByRole("region", {
    name: "Una asignatura, dos destinos y una duda que resolver",
  });
  await expect(example.getByRole("heading", { level: 2 })).toBeInViewport();
  await expect(example.getByText("Ejemplo con datos ficticios")).toBeVisible();
  await expect(example.getByText("Condicional")).toBeVisible();
  await expect(example.getByText("Recomendada")).toBeVisible();

  const links: [string, string][] = [
    ["Empezar gratis", "/registro"],
    ["Ver el catálogo", "/catalogo"],
  ];
  for (const [name, href] of links)
    await expect(main.getByRole("link", { name }).last()).toHaveAttribute(
      "href",
      href,
    );
  await expect(
    page.getByRole("banner").getByRole("link", { name: "Entrar" }),
  ).toHaveAttribute("href", "/entrar");
});

test("the hero and the footer say who decides", async ({ page }) => {
  await page.goto("/");
  for (const place of ["main", "contentinfo"] as const)
    await expect(
      page
        .getByRole(place)
        .getByText("Esto es una recomendación. Decide tu universidad."),
    ).toBeVisible();
});
