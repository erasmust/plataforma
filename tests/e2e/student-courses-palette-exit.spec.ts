import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { captureJourneyEvidence } from "./evidence.ts";
import { expectPath, newEmail, signUpAndVerify, test } from "./helpers.ts";

const COURSES = "/estudiante/asignaturas";
const HOME = "/estudiante";
const PLAN = "/estudiante/plan";

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

function statistics(page: Page) {
  return page.getByRole("checkbox", { name: /Estadística II/ });
}

function leaveDialog(page: Page) {
  return page.getByRole("dialog", { name: "¿Salir sin guardar?" });
}

function paletteDialog(page: Page) {
  return page.getByRole("dialog", { name: "Buscar en tu área" });
}

function paletteInput(page: Page) {
  return paletteDialog(page).getByRole("combobox", {
    name: "Buscar asignatura, destino o sección",
  });
}

// The mobile summary is a button. The desktop total and its unit are siblings.
async function expectSelection(page: Page, credits: 24 | 30) {
  await expectPath(page, COURSES);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(
    credits / 6,
  );
  await expect(statistics(page)).toBeChecked({ checked: credits === 30 });
  const total = new RegExp(`\\b${credits}\\s*ECTS\\b`);
  if (page.viewportSize()?.width === 390) {
    await expect(
      page.getByRole("button", { name: /Ver selección/ }),
    ).toContainText(total, { useInnerText: true });
  } else {
    await expect(
      page.getByRole("complementary", { name: "Resumen de la selección" }),
    ).toContainText(total, { useInnerText: true });
  }
}

function recordUnexpectedPrompts(page: Page) {
  const prompts: string[] = [];
  page.on("dialog", async (dialog) => {
    prompts.push(dialog.type());
    await dialog.accept();
  });
  return prompts;
}

for (const width of [390, 1440]) {
  const mobile = width === 390;
  test.describe(`command palette Home exit guard (M6-13 R1, ${width}px)`, () => {
    test.use({
      viewport: { width, height: mobile ? 844 : 900 },
      isMobile: mobile,
      hasTouch: mobile,
    });

    const activate = (target: Locator) =>
      mobile ? target.tap() : target.press("Enter");
    const toggle = (page: Page) =>
      mobile ? statistics(page).tap() : statistics(page).press("Space");
    const mobileSearch = (page: Page) =>
      page.getByRole("button", { name: "Buscar en tu área" });
    const desktopSearch = (page: Page) =>
      page.getByRole("button", {
        name: /Buscar asignatura, destino o sección/,
      });

    async function evidence(page: Page, name: string, credits: 24 | 30) {
      await expectSelection(page, credits);
      const count = await page.getByRole("checkbox", { checked: true }).count();
      await test.step(`palette selection ${width} ${name} ${count} checked ${credits} ECTS`, async () => {
        if (mobile)
          await page
            .getByRole("button", { name: /Ver selección/ })
            .evaluate((el) => el.scrollIntoView({ block: "center" }));
        await captureJourneyEvidence(page, test.info(), `${width}-${name}`);
      });
    }

    async function openPalette(
      page: Page,
      via: "default" | "sidebar-trigger" = "default",
    ) {
      if (mobile) {
        await mobileSearch(page).tap();
      } else if (via === "sidebar-trigger") {
        await desktopSearch(page).focus();
        await desktopSearch(page).press("Enter");
      } else {
        await page.keyboard.press("ControlOrMeta+k");
      }
      const palette = paletteDialog(page);
      const input = paletteInput(page);
      await expect(palette).toBeVisible();
      await expect(input).toBeFocused();
      await expect(input).toHaveValue("");
      return { palette, input };
    }

    async function runCommand(
      page: Page,
      optionName: "Inicio" | "Plan de estudios",
      via: "default" | "sidebar-trigger" = "default",
    ) {
      const { palette, input } = await openPalette(page, via);
      if (mobile) {
        await palette
          .getByRole("option", { name: optionName, exact: true })
          .tap();
      } else {
        await input.fill(optionName);
        await expect(
          palette.getByRole("option", { name: optionName, exact: true }),
        ).toHaveAttribute("aria-selected", "true");
        await input.press("Enter");
      }
    }

    async function returnToCourses(page: Page) {
      const planLink = page
        .getByRole("navigation", { name: mobile ? "Secciones" : "Principal" })
        .getByRole("link", {
          name: mobile
            ? "Plan de estudios"
            : "Plan de estudios 1 análisis a revisar",
          exact: true,
        });
      await activate(planLink);
      await expectPath(page, PLAN);
      if (mobile) await page.getByRole("button", { name: "Abrir menú" }).tap();
      const section = mobile
        ? page.getByRole("dialog", { name: "Principal" })
        : page.getByRole("navigation", { name: "Principal" });
      const courses = section.getByRole("link", {
        name: "Asignaturas",
        exact: true,
      });
      await expect(courses).toHaveAttribute("href", COURSES);
      await activate(courses);
      await expectPath(page, COURSES);
    }

    test.beforeEach(async ({ page }) => {
      const email = newEmail();
      await signUpAndVerify(page, email);
      await seedDemo(email);
      await page.goto(COURSES);
      await expectSelection(page, 30);
    });

    test("palette Home confirms on dirty selection, restores focus on cancel and Escape, and drops edits only on explicit discard", async ({
      page,
    }) => {
      const prompts = recordUnexpectedPrompts(page);
      await toggle(page);
      await expectSelection(page, 24);
      await expect(
        page.getByRole("button", { name: "Guardar selección" }),
      ).toBeEnabled();

      const expectedFocus = mobile ? mobileSearch(page) : statistics(page);
      const dialog = leaveDialog(page);
      const palette = paletteDialog(page);

      // 1. Dirty -> palette -> Inicio opens confirm-leave and closes palette cleanly.
      await runCommand(page, "Inicio");
      await expect(palette).toBeHidden();
      await expect(dialog).toBeVisible();
      await expect(page.locator("dialog[open]")).toHaveCount(1);
      await expectPath(page, COURSES);
      await captureJourneyEvidence(
        page,
        test.info(),
        `${width}-palette-dialog`,
      );

      // 2. Cancel via «Seguir eligiendo» restores focus and keeps 4/24 edits.
      await activate(dialog.getByRole("button", { name: "Seguir eligiendo" }));
      await expect(dialog).toBeHidden();
      await expect(palette).toBeHidden();
      await expect(page.locator("dialog[open]")).toHaveCount(0);
      await expect(expectedFocus).toBeFocused();
      await evidence(page, "palette-cancel", 24);

      // 3. Re-open palette (fresh empty query), choose Inicio, cancel via Escape.
      await runCommand(page, "Inicio");
      await expect(palette).toBeHidden();
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(page.locator("dialog[open]")).toHaveCount(0);
      await expect(expectedFocus).toBeFocused();
      await expectSelection(page, 24);

      // 4. Desktop keyboard via sidebar CommandTrigger restores focus to the trigger.
      if (!mobile) {
        await runCommand(page, "Inicio", "sidebar-trigger");
        await expect(palette).toBeHidden();
        await expect(dialog).toBeVisible();
        await activate(
          dialog.getByRole("button", { name: "Seguir eligiendo" }),
        );
        await expect(dialog).toBeHidden();
        await expect(desktopSearch(page)).toBeFocused();
        await expectSelection(page, 24);
      }

      // 5. Explicit discard navigates once to /estudiante, leaves 0 open dialogs,
      //    clears beforeunload, and restores 5/30 on return.
      await runCommand(page, "Inicio");
      await expect(dialog).toBeVisible();
      await activate(
        dialog.getByRole("button", { name: "Salir sin guardar", exact: true }),
      );
      await expectPath(page, HOME);
      await expect(page.locator("dialog[open]")).toHaveCount(0);
      await page.keyboard.press("Tab");
      await page.reload();
      await expectPath(page, HOME);
      await returnToCourses(page);
      await evidence(page, "palette-discard", 30);
      expect(prompts).toEqual([]);
    });

    test("Home cannot discard a pending save and restores confirmation after a conflict", async ({
      page,
    }) => {
      const prompts = recordUnexpectedPrompts(page);
      await toggle(page);
      await expectSelection(page, 24);
      const breadcrumb = page
        .getByRole("navigation", { name: "Ruta" })
        .getByRole("button", { name: "Inicio" });
      const home = page
        .getByRole("navigation", { name: mobile ? "Secciones" : "Principal" })
        .getByRole("link", { name: "Inicio", exact: true });

      async function holdSave() {
        const intercepted = Promise.withResolvers<Route>();
        await page.route(
          "**/api/estudiante/contexto",
          (route) => intercepted.resolve(route),
          { times: 1 },
        );
        await activate(page.getByRole("button", { name: "Guardar selección" }));
        const route = await intercepted.promise;
        expect(route.request().method()).toBe("PATCH");
        return route;
      }

      async function checkPending() {
        await activate(home);
        await expect(leaveDialog(page)).toBeHidden();
        await runCommand(page, "Inicio");
        await expect(paletteDialog(page)).toBeHidden();
        await expect(leaveDialog(page)).toBeHidden();
        await expect(breadcrumb).toBeDisabled();
        await expectSelection(page, 24);
      }

      const conflict = await holdSave();
      await checkPending();
      await conflict.fulfill({ status: 409, json: { error: "conflict" } });
      await expect(page.locator("main").getByRole("alert")).toContainText(
        "Tu perfil o selección cambió en otra pestaña",
      );
      await expect(breadcrumb).toBeEnabled();
      await runCommand(page, "Inicio");
      await expect(leaveDialog(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(leaveDialog(page)).toBeHidden();
      await expectSelection(page, 24);

      // The server has already saved the draft, but the client has no reply yet.
      const retry = await holdSave();
      const response = await retry.fetch();
      expect(response.ok()).toBe(true);
      await checkPending();
      await retry.fulfill({ response });
      await expect(page).toHaveURL(/\/estudiante\?asignaturas=guardadas$/);
      await returnToCourses(page);
      await expectSelection(page, 24);
      expect(prompts).toEqual([]);
    });

    for (const state of ["clean", "saved"] as const) {
      test(`palette Home navigates directly without prompts when ${state}`, async ({
        page,
      }) => {
        const prompts = recordUnexpectedPrompts(page);
        const credits = state === "saved" ? 24 : 30;
        if (state === "saved") {
          await toggle(page);
          await expectSelection(page, 24);
          await activate(
            page.getByRole("button", { name: "Guardar selección" }),
          );
          await expect(page).toHaveURL(/\/estudiante\?asignaturas=guardadas$/);
          await returnToCourses(page);
          await expectSelection(page, 24);
        }

        await runCommand(page, "Inicio");
        await expectPath(page, HOME);
        await expect(leaveDialog(page)).toBeHidden();
        await expect(page.locator("dialog[open]")).toHaveCount(0);
        await returnToCourses(page);
        await evidence(page, `palette-${state}`, credits);
        expect(prompts).toEqual([]);
      });
    }

    test("another palette command (Plan de estudios) also confirms, leads there on discard and cleans up guards", async ({
      page,
    }) => {
      const prompts = recordUnexpectedPrompts(page);
      await toggle(page);
      await expectSelection(page, 24);

      await runCommand(page, "Plan de estudios");
      await expect(leaveDialog(page)).toBeVisible();
      await expectSelection(page, 24);
      await activate(
        leaveDialog(page).getByRole("button", {
          name: "Salir sin guardar",
          exact: true,
        }),
      );
      await expectPath(page, PLAN);
      await expect(leaveDialog(page)).toBeHidden();
      await expect(paletteDialog(page)).toBeHidden();
      await expect(page.locator("dialog[open]")).toHaveCount(0);

      // Guard must be torn down on unmount: reload and palette -> Inicio stay prompt-free.
      await page.keyboard.press("Tab");
      await page.reload();
      await expectPath(page, PLAN);
      // Next mounts the route announcer in a client effect after the page.
      await expect(page.locator("next-route-announcer")).toBeAttached();
      await runCommand(page, "Inicio");
      await expectPath(page, HOME);
      await expect(leaveDialog(page)).toBeHidden();
      expect(prompts).toEqual([]);
    });
  });
}
