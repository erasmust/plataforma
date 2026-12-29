import { expect } from "@playwright/test";
import { test } from "./helpers.ts";

for (const dynamic of [false, true]) {
  test(`reduced motion stops autoplay and allows instant scene selection (${dynamic ? "live change" : "initial preference"})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.install();
    await page.emulateMedia({
      reducedMotion: dynamic ? "no-preference" : "reduce",
    });
    await page.goto("/");
    const hero = page.locator("[data-landing-hero]");
    const progress = hero.locator(".landing-hero-progress-bar");
    if (dynamic) {
      await expect(progress).toHaveCSS("animation-play-state", "running");
      await page.clock.fastForward(2500);
      await page.emulateMedia({ reducedMotion: "reduce" });
    }
    const first = hero.getByRole("button", { name: /Mostrar escena 01/ });
    await expect(progress).toHaveCSS("animation-play-state", "paused");
    const position = await progress.evaluate(
      (el) => getComputedStyle(el).transform,
    );
    await page.clock.fastForward(14000);
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await expect(progress).toHaveCSS("animation-play-state", "paused");
    await expect(progress).toHaveCSS("transform", position);
    const resume = hero.getByRole("button", { name: /Reanudar cambio/ });
    await expect(resume).toHaveAttribute("aria-pressed", "true");
    for (const n of ["02", "03", "01"]) {
      const pick = hero.getByRole("button", {
        name: new RegExp(`Mostrar escena ${n}`),
      });
      await pick.focus();
      await page.keyboard.press("Enter");
      await expect(pick).toHaveAttribute("aria-pressed", "true");
      const photo = hero.locator(".landing-hero-entry-photo");
      await expect(photo.locator("img")).toHaveCount(1);
      expect(
        await photo.evaluate(
          (el) => el.getAnimations({ subtree: true }).length,
        ),
      ).toBe(0);
      await expect(photo.locator("img")).toHaveAttribute(
        "src",
        new RegExp(`hero-${n}`),
      );
    }
    await resume.click();
    await page.mouse.move(0, 0);
    await page.locator("header a").first().focus();
    await page.clock.fastForward(14000);
    await expect(
      hero.getByRole("button", { name: /Mostrar escena 02/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await hero.getByRole("button", { name: /Pausar cambio/ }).click();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.mouse.move(0, 0);
    await page.locator("header a").first().focus();
    await page.clock.fastForward(14000);
    await expect(
      hero.getByRole("button", { name: /Mostrar escena 02/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(resume).toBeVisible();
  });
}

test("the principles wait too when less motion is asked for", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(
    page.getByRole("button", {
      name: "Reanudar cambio automático de principios",
    }),
  ).toHaveAttribute("aria-pressed", "true");
  // What takes the focus does not end under the fixed header.
  await expect(page.locator("html")).toHaveCSS("scroll-padding-top", "88px");
});

for (const [width, height] of [
  [320, 568],
  [390, 844],
  [1440, 900],
]) {
  test(`full screen menu keeps keyboard focus visible for two cycles in each direction at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    if (width >= 1024) await page.mouse.wheel(0, 300);
    const menu = page.locator("header button");
    await menu.click();
    const drawer = page.locator("#landing-drawer");
    const links = drawer.getByRole("link");
    await expect(links.first()).toBeFocused();
    const cycle = [
      ...(await links.all()),
      drawer.locator("input:checked"),
      page.locator("header a").first(),
      page.locator("header a[href='/registro']"),
      menu,
    ];
    for (const direction of [1, -1]) {
      for (let step = 1; step <= 2 * cycle.length; step++) {
        await page.keyboard.press(direction === 1 ? "Tab" : "Shift+Tab");
        const stop =
          cycle[(step * direction + cycle.length * 2) % cycle.length];
        await expect(stop).toBeFocused();
        expect(
          await stop.evaluate((el) => {
            const visible =
              el instanceof HTMLInputElement ? el.labels?.[0] : el;
            if (!visible) return false;
            const box = visible.getBoundingClientRect();
            return visible.contains(
              document.elementFromPoint(
                box.x + box.width / 2,
                box.y + box.height / 2,
              ),
            );
          }),
        ).toBe(true);
      }
    }
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    if (width >= 1024) await page.evaluate(() => window.scrollTo(0, 0));
    const scene = page.getByRole("button", { name: /Mostrar escena 02/ });
    await scene.click();
    await expect(scene).toHaveAttribute("aria-pressed", "true");
    if (width >= 1024) await page.mouse.wheel(0, 300);
    await menu.click();
    await links.first().press("Enter");
    await expect(page).toHaveURL(/#plataforma$/);
    await expect(page.locator("#plataforma")).toBeInViewport();
    await menu.click();
    await drawer.locator("a[href='/entrar']").click();
    await expect(page).toHaveURL(/\/entrar$/);
  });
}
