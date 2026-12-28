import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const titles = [
  "Construye tu perfil",
  "Explora destinos",
  "Prepara tu propuesta de asignaturas",
  "Prepara tus dudas para coordinación",
];

test("the reading line follows the active step to the free side, in both directions", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#recorrido");
  const section = page.locator("#recorrido");
  const marker = section.locator("[data-journey-marker]");
  const cards = section.getByRole("article");
  for (const index of [0, 1, 2, 3, 2, 1, 0]) {
    const card = cards.nth(index);
    await card.evaluate((element) =>
      element.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    await expect(marker).toContainText(titles[index]);
    const image = card.getByRole("img");
    await expect(image).toBeInViewport();
    await expect
      .poll(async () => {
        const [label, picture] = await Promise.all([
          marker.boundingBox(),
          image.boundingBox(),
        ]);
        if (!label || !picture) return false;
        return index % 2 === 0
          ? label.x + label.width <= picture.x + 1
          : label.x >= picture.x + picture.width - 1;
      })
      .toBe(true);
  }
  await page.keyboard.press("PageDown");
  await expect(marker).toContainText(titles[1]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(marker).toBeHidden();
  await expect(cards.nth(1).getByRole("heading")).toBeInViewport();
});

for (const [width, height, theme] of [
  [1440, 900, "dark"],
  [768, 1024, "light"],
  [390, 844, "light"],
] as const) {
  test(`all four steps are readable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({
      colorScheme: theme,
      reducedMotion: width >= 1024 ? "reduce" : "no-preference",
    });
    await page.goto("/#recorrido");
    const section = page.locator("#recorrido");
    const cards = section.getByRole("article");
    await expect(cards).toHaveCount(4);
    for (const [index, title] of titles.entries()) {
      const card = cards.nth(index);
      const heading = card.getByRole("heading", { name: title });
      await heading.scrollIntoViewIfNeeded();
      await expect(heading).toBeInViewport();
      expect((await heading.boundingBox())?.width).toBeGreaterThan(100);
      await expect(
        card.getByText(`Paso ${index + 1}`, { exact: true }),
      ).toBeVisible();
      const image = card.getByRole("img");
      await image.scrollIntoViewIfNeeded();
      await expect
        .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
    }
    await expect(cards.last()).toContainText("vista previa del futuro chat");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    const audit = await new AxeBuilder({ page })
      .include("#recorrido")
      .analyze();
    expect(audit.violations).toEqual([]);
    const next = section.getByRole("link", { name: "Explorar la plataforma" });
    await next.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#plataforma$/);
  });
}
