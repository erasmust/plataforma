import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./helpers.ts";

const VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "mobile-390", width: 390, height: 844 },
  { name: "mobile-320", width: 320, height: 568 },
] as const;

async function expectSceneImages(hero: Locator, scene: "01" | "02" | "03") {
  // The outgoing photo can disappear while the next one is still loading.
  await expect
    .poll(() =>
      hero.locator("img").evaluateAll((images: HTMLImageElement[]) => ({
        photos: images
          .filter((img) => img.closest(".landing-hero-entry-photo"))
          .map((img) => img.getAttribute("src")),
        thumbnails: images.filter((img) => img.closest("button")).length,
        invalid: images
          .filter((img) => !img.complete || img.naturalWidth < 1920)
          .map(({ src, complete, naturalWidth }) => ({
            src,
            complete,
            naturalWidth,
          })),
      })),
    )
    .toEqual({
      photos: expect.arrayContaining([`/images/landing/hero-${scene}.webp`]),
      thumbnails: 3,
      invalid: [],
    });
}

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.map((n) => n.target.join(" ")),
    }));
}

for (const vp of VIEWPORTS) {
  test(`campus hero layout, transparency, controls and scenes at ${vp.name} (M6-06 #180)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto("/");

    const hero = page.locator("[data-landing-hero='true']");
    const header = page.locator("header").first();

    await expect(hero).toBeVisible();
    await expect(header).toBeVisible();

    // Full-bleed hero starts at y = 0 and covers the viewport without horizontal overflow.
    const geometry = await page.evaluate(() => {
      const heroEl = document.querySelector<HTMLElement>("[data-landing-hero]");
      const headerEl = document.querySelector<HTMLElement>("header");
      const heroRect = heroEl?.getBoundingClientRect();
      const headerStyle = headerEl ? getComputedStyle(headerEl) : null;
      return {
        heroTop: heroRect?.top ?? -1,
        heroHeight: heroRect?.height ?? 0,
        innerHeight: window.innerHeight,
        innerWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        overHeroAttr: headerEl?.getAttribute("data-over-hero"),
        headerBg: headerStyle?.backgroundColor ?? "",
        headerBackdrop: headerStyle?.backdropFilter ?? "",
        headerBorderBottom: headerStyle?.borderBottomColor ?? "",
      };
    });

    expect(geometry.heroTop).toBe(0);
    expect(geometry.heroHeight).toBeGreaterThanOrEqual(
      geometry.innerHeight - 2,
    );
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth);
    expect(geometry.overHeroAttr).toBe("true");
    expect(geometry.headerBg).toBe("rgba(0, 0, 0, 0)");
    expect(geometry.headerBackdrop).toBe("none");
    expect(geometry.headerBorderBottom).toBe("rgba(0, 0, 0, 0)");

    // Exact H1, primary/secondary CTAs, and absence of disclaimer or micro-labels inside hero.
    const h1 = hero.getByRole("heading", { level: 1 });
    await expect(h1).toBeVisible();
    await expect(h1).toContainText("Prepara tu Erasmus.");
    await expect(h1).toContainText("Todo en un mismo sitio.");
    const heading = await h1.boundingBox();
    const navigation = await header.boundingBox();
    expect(heading).not.toBeNull();
    expect(navigation).not.toBeNull();
    if (heading && navigation) {
      expect(
        Math.abs(heading.x + heading.width / 2 - vp.width / 2),
      ).toBeLessThan(2);
      expect(heading.y).toBeGreaterThanOrEqual(
        navigation.y + navigation.height,
      );
      expect(heading.y + heading.height).toBeLessThanOrEqual(vp.height / 3 + 2);
    }

    const primaryCta = hero.getByRole("link", { name: "Empezar gratis" });
    const secondaryCta = hero.getByRole("link", {
      name: "Explorar la plataforma",
    });
    await expect(primaryCta).toBeVisible();
    await expect(primaryCta).toHaveAttribute("href", "/registro");
    await expect(secondaryCta).toBeVisible();
    await expect(secondaryCta).toHaveAttribute("href", "#plataforma");

    await expect(hero).not.toContainText(
      "Esto es una recomendación. Decide tu universidad.",
    );
    await expect(hero).not.toContainText("Guías docentes públicas");

    // Synchronized campus caption is visible across desktop, tablet and mobile.
    const caption = hero.locator("[data-hero-caption='true']");
    await expect(caption).toBeVisible();
    await expect(caption).toContainText("París, Francia");
    await expect(
      caption.getByRole("link", { name: "Guilhem Vellut" }),
    ).toBeVisible();
    await expectSceneImages(hero, "01");

    // All three campus scenes switch cleanly and update counter + caption.
    const scene2Btn = hero.getByRole("button", {
      name: /Mostrar escena 02:/,
    });
    const scene3Btn = hero.getByRole("button", {
      name: /Mostrar escena 03:/,
    });
    // Let the controls finish sliding into place before Playwright scrolls to click.
    await expect(hero.locator(".landing-hero-entry-tools")).toHaveCSS(
      "transform",
      "none",
    );
    await scene2Btn.click();
    await expect(hero).toContainText("02 / 03");
    await expect(caption).toContainText("Garching, Alemania");
    await expect(
      caption.getByRole("link", { name: "ESO", exact: true }),
    ).toHaveAttribute(
      "href",
      "https://www.eso.org/public/images/esopia00001sites/",
    );
    await expectSceneImages(hero, "02");

    await scene3Btn.focus();
    await page.keyboard.press("Enter");
    await expect(hero).toContainText("03 / 03");
    await expect(caption).toContainText("Lausana, Suiza");
    await expect(caption.getByRole("link", { name: "1904.CC" })).toBeVisible();
    await expectSceneImages(hero, "03");

    // Manual pause toggle works accessibly (WCAG 2.2.2).
    const pauseBtn = hero.getByRole("button", {
      name: /Pausar cambio automático de escenas/,
    });
    await expect(pauseBtn).toHaveAttribute("aria-pressed", "false");
    await pauseBtn.click();
    const resumeBtn = hero.getByRole("button", {
      name: /Reanudar cambio automático de escenas/,
    });
    await expect(resumeBtn).toHaveAttribute("aria-pressed", "true");

    // Leaving the hero restores a legible solid header surface.
    await page.evaluate((h) => window.scrollTo(0, h + 160), vp.height);
    await expect(header).toHaveAttribute("data-over-hero", "false");
    await expect
      .poll(() => header.evaluate((el) => getComputedStyle(el).backgroundColor))
      .not.toBe("rgba(0, 0, 0, 0)");

    // Mandatory disclaimer still lives in the footer.
    await expect(page.locator("[data-landing-footer='true']")).toContainText(
      "Esto es una recomendación. Decide tu universidad.",
    );
  });
}

test("the descending entrance respects the system motion preference", async ({
  page,
}) => {
  for (const preference of ["no-preference", "reduce"] as const) {
    await page.emulateMedia({ reducedMotion: preference });
    await page.goto("/");
    const photo = page.locator(".landing-hero-entry-photo");
    const title = page.locator(".landing-hero-entry-line").first();
    const reduce = preference === "reduce";
    await expect(photo).toHaveCSS(
      "animation-name",
      reduce ? "none" : "landing-hero-curtain-drop",
    );
    await expect(title).toHaveCSS(
      "animation-name",
      reduce ? "none" : "landing-hero-line-drop",
    );
    if (reduce) {
      await expect(photo).toHaveCSS("clip-path", "none");
      await expect(title).toHaveCSS("transform", "none");
    }
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`no serious axe violations on / in ${theme} mode across viewports (M6-06 #180)`, async ({
    page,
  }) => {
    await page.addInitScript((mode) => {
      window.localStorage.setItem("ea-theme", mode);
    }, theme);

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(
        await seriousViolations(page),
        `axe violations in ${theme} at ${vp.name}`,
      ).toEqual([]);
    }
  });
}
