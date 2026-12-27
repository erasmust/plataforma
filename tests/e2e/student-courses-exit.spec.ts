import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import { expect, type Locator, type Page } from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { captureJourneyEvidence } from "./evidence.ts";
import { expectPath, newEmail, signUpAndVerify, test } from "./helpers.ts";

const COURSES = "/estudiante/asignaturas";
const HOME = "/estudiante";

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

async function editSelection(page: Page) {
  await statistics(page).press("Space");
  await expectSelection(page, 24);
  await expect(
    page.getByRole("button", { name: "Guardar selección" }),
  ).toBeEnabled();
}

// A cancelled reload never reaches the load event that page.reload() waits for.
// Schedule the browser action and wait for navigation only after explicit discard.
async function reload(page: Page, action: "cancel" | "discard") {
  const [dialog] = await Promise.all([
    page.waitForEvent("dialog", { timeout: 5000 }),
    page.evaluate(() => window.setTimeout(() => window.location.reload(), 0)),
  ]);
  expect(dialog.type()).toBe("beforeunload");
  if (action === "cancel") {
    await dialog.dismiss();
    return;
  }
  await Promise.all([
    page.waitForEvent("framenavigated", (frame) => frame === page.mainFrame()),
    dialog.accept(),
  ]);
}

for (const width of [390, 1440]) {
  const mobile = width === 390;
  test.describe(`course selection on exit (M6-13, ${width}px)`, () => {
    test.use({
      viewport: { width, height: mobile ? 844 : 900 },
      isMobile: mobile,
      hasTouch: mobile,
    });

    const home = (page: Page) =>
      page
        .getByRole("navigation", { name: mobile ? "Secciones" : "Principal" })
        .getByRole("link", { name: "Inicio", exact: true });
    const activate = (target: Locator) =>
      mobile ? target.tap() : target.press("Enter");
    const toggle = (page: Page) =>
      mobile ? statistics(page).tap() : statistics(page).press("Space");
    async function evidence(page: Page, name: string, credits: 24 | 30) {
      await expectSelection(page, credits);
      const count = await page.getByRole("checkbox", { checked: true }).count();
      await test.step(`selection ${width} ${name} ${count} checked ${credits} ECTS`, async () => {
        if (mobile)
          await page
            .getByRole("button", { name: /Ver selección/ })
            .evaluate((el) => el.scrollIntoView({ block: "center" }));
        await captureJourneyEvidence(page, test.info(), `${width}-${name}`);
      });
    }
    function recordUnexpectedPrompts(page: Page) {
      const prompts: string[] = [];
      page.on("dialog", async (dialog) => {
        prompts.push(dialog.type());
        await dialog.accept();
      });
      return prompts;
    }

    test.beforeEach(async ({ page }) => {
      const email = newEmail();
      await signUpAndVerify(page, email);
      await seedDemo(email);
      await page.goto(COURSES);
      await expectSelection(page, 30);
    });

    async function navigate(
      page: Page,
      destination: "Inicio" | "Plan de estudios",
    ) {
      const link = page
        .getByRole("navigation", { name: mobile ? "Secciones" : "Principal" })
        .getByRole("link", {
          name:
            !mobile && destination === "Plan de estudios"
              ? "Plan de estudios 1 análisis a revisar"
              : destination,
          exact: true,
        });
      if (mobile) await link.tap();
      else await link.press("Enter");
      if (destination === "Plan de estudios") {
        await expectPath(page, "/estudiante/plan");
        if (mobile)
          await page.getByRole("button", { name: "Abrir menú" }).tap();
        const section = mobile
          ? page.getByRole("dialog", { name: "Principal" })
          : page.getByRole("navigation", { name: "Principal" });
        const courses = section.getByRole("link", {
          name: "Asignaturas",
          exact: true,
        });
        await expect(courses).toHaveAttribute(
          "href",
          "/estudiante/asignaturas",
        );
        if (mobile) await courses.tap();
        else await courses.press("Enter");
      }
    }

    for (const route of ["breadcrumb", "global"] as const) {
      test(`${route} Home keeps edits on cancel and drops them only on explicit discard`, async ({
        page,
      }) => {
        const prompts = recordUnexpectedPrompts(page);
        await editSelection(page);
        const dialog = leaveDialog(page);
        const open = async () => {
          if (route === "global") await navigate(page, "Inicio");
          else
            await page
              .getByRole("navigation", { name: "Ruta" })
              .getByRole("button", { name: "Inicio" })
              .press("Enter");
          await expect(dialog).toBeVisible();
          await expectPath(page, COURSES);
        };
        await open();
        await captureJourneyEvidence(
          page,
          test.info(),
          `${width}-${route}-dialog`,
        );
        await activate(
          dialog.getByRole("button", { name: "Seguir eligiendo" }),
        );
        await expect(dialog).toBeHidden();
        await expect(
          route === "global"
            ? home(page)
            : page
                .getByRole("navigation", { name: "Ruta" })
                .getByRole("button", { name: "Inicio" }),
        ).toBeFocused();
        await evidence(page, `${route}-cancel`, 24);
        await open();
        await activate(
          dialog.getByRole("button", {
            name: "Salir sin guardar",
            exact: true,
          }),
        );
        await expectPath(page, HOME);
        await page.keyboard.press("Tab");
        await page.reload();
        await expectPath(page, HOME);
        await navigate(page, "Plan de estudios");
        await evidence(page, `${route}-discard`, 30);
        expect(prompts).toEqual([]);
      });
    }

    test("reload keeps edits on cancel and restores saved credits on discard", async ({
      page,
    }) => {
      const prompts: string[] = [];
      page.on("dialog", (d) => {
        prompts.push(d.type());
      });
      await toggle(page);
      await evidence(page, "edit", 24);
      await reload(page, "cancel");
      await evidence(page, "reload-cancel", 24);
      await reload(page, "discard");
      await evidence(page, "reload-discard", 30);
      expect(prompts).toEqual(["beforeunload", "beforeunload"]);
    });

    test("Home respects focus and tab boundaries, unmounting clears the guard", async ({
      page,
    }) => {
      const prompts = recordUnexpectedPrompts(page);
      await toggle(page);
      await expectSelection(page, 24);
      if (!mobile) {
        const [other] = await Promise.all([
          page.context().waitForEvent("page"),
          home(page).click({ modifiers: ["ControlOrMeta"] }),
        ]);
        await expectPath(other, HOME);
        await other.close();
        await expect(leaveDialog(page)).toBeHidden();
        await expectSelection(page, 24);
      } else {
        await page.getByRole("button", { name: "Abrir menú" }).tap();
        const drawer = page.getByRole("dialog", { name: "Principal" });
        const drawerHome = drawer.getByRole("link", {
          name: "Inicio",
          exact: true,
        });
        await drawerHome.tap();
        await expect(leaveDialog(page)).toBeVisible();
        await leaveDialog(page)
          .getByRole("button", { name: "Seguir eligiendo" })
          .tap();
        await expect(drawerHome).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(drawer).toBeHidden();
        await expectSelection(page, 24);
      }
      const logo = page.getByRole("link", {
        name: "erasmust, ir al inicio",
        exact: true,
      });
      await activate(logo);
      await expect(leaveDialog(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(logo).toBeFocused();
      await expectSelection(page, 24);
      await activate(
        page
          .getByRole("navigation", { name: mobile ? "Secciones" : "Principal" })
          .getByRole("link", { name: "Plan de estudios", exact: false }),
      );
      await expect(leaveDialog(page)).toBeVisible();
      await expectPath(page, COURSES);
      await activate(
        leaveDialog(page).getByRole("button", {
          name: "Salir sin guardar",
          exact: true,
        }),
      );
      await expectPath(page, "/estudiante/plan");
      await page.keyboard.press("Tab");
      await page.reload();
      await expectPath(page, "/estudiante/plan");
      await activate(home(page));
      await expectPath(page, HOME);
      expect(prompts).toEqual([]);
    });

    for (const state of ["clean", "saved", "reverted"] as const) {
      test(`${state} selection survives reload and both Home routes without prompts`, async ({
        page,
      }) => {
        const prompts = recordUnexpectedPrompts(page);
        const credits = state === "saved" ? 24 : 30;
        if (state === "reverted") {
          await toggle(page);
          await expectSelection(page, 24);
          await activate(home(page));
          await expect(leaveDialog(page)).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(home(page)).toBeFocused();
          await expectSelection(page, 24);
          await toggle(page);
          await evidence(page, "reverted", 30);
        }
        if (state === "saved") {
          await toggle(page);
          await expectSelection(page, 24);
          await activate(
            page.getByRole("button", { name: "Guardar selección" }),
          );
          await expect(page).toHaveURL(/\/estudiante\?asignaturas=guardadas$/);
          await navigate(page, "Plan de estudios");
        }
        await expectSelection(page, credits);
        // Activate the page so Chromium can surface a spurious native prompt.
        await page.keyboard.press("Tab");
        await page.reload();
        await evidence(page, `${state}-reload`, credits);
        await navigate(page, "Inicio");
        await expectPath(page, HOME);
        await navigate(page, "Plan de estudios");
        await expectSelection(page, credits);
        await page
          .getByRole("navigation", { name: "Ruta" })
          .getByRole("link", { name: "Inicio" })
          .press("Enter");
        await expectPath(page, HOME);
        await navigate(page, "Plan de estudios");
        await expectSelection(page, credits);
        expect(prompts).toEqual([]);
      });
    }
  });
}
