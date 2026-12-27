import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { expectPath, newEmail, signUpAndVerify, test } from "./helpers.ts";

const COURSES = "/estudiante/asignaturas";
const PLAN = "/estudiante/plan";

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

const statistics = (page: Page) =>
  page.getByRole("checkbox", { name: /Estadística II/ });
const leaveDialog = (page: Page) =>
  page.getByRole("dialog", { name: "¿Salir sin guardar?" });

async function expectEdited(page: Page) {
  await expectPath(page, COURSES);
  await expect(statistics(page)).not.toBeChecked();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(4);
}

/** Addresses of the tab history and the open one. */
const tabHistory = (page: Page) =>
  page.evaluate(() => ({
    entries: window.navigation.entries().map((entry) => entry.url),
    index: window.navigation.currentEntry?.index,
  }));

for (const width of [390, 1440]) {
  const mobile = width === 390;
  test.describe(`leaving the course selection by any route (M6-13, ${width}px)`, () => {
    test.use({
      viewport: { width, height: mobile ? 844 : 900 },
      isMobile: mobile,
      hasTouch: mobile,
    });

    const activate = (target: Locator) =>
      mobile ? target.tap() : target.press("Enter");
    const menu = (page: Page) =>
      mobile
        ? page.getByRole("dialog", { name: "Principal" })
        : page.getByRole("complementary").filter({
            has: page.getByRole("navigation", { name: "Principal" }),
          });
    const account = (page: Page) =>
      menu(page).getByRole("button", { name: /^Tu cuenta/ });
    const keep = (page: Page) =>
      activate(
        leaveDialog(page).getByRole("button", { name: "Seguir eligiendo" }),
      );
    const discard = (page: Page) =>
      activate(
        leaveDialog(page).getByRole("button", {
          name: "Salir sin guardar",
          exact: true,
        }),
      );

    async function openMenu(page: Page) {
      if (!mobile || (await menu(page).isVisible())) return;
      await page.getByRole("button", { name: "Abrir menú" }).tap();
      await expect(menu(page)).toBeVisible();
    }

    /** Reaches the page through a link, so Back stays inside the application. */
    async function enterCourses(page: Page) {
      await openMenu(page);
      await activate(
        menu(page).getByRole("link", { name: "Asignaturas", exact: true }),
      );
      await expectPath(page, COURSES);
      await expect(statistics(page)).toBeChecked();
    }

    async function edit(page: Page) {
      if (mobile) await statistics(page).tap();
      else await statistics(page).press("Space");
      await expectEdited(page);
    }

    async function runCommand(page: Page, name: string) {
      if (mobile)
        await page.getByRole("button", { name: "Buscar en tu área" }).tap();
      else await page.keyboard.press("ControlOrMeta+k");
      const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
      await palette.getByRole("combobox").fill(name);
      const option = palette.getByRole("option", { name, exact: true });
      if (mobile) await option.tap();
      else {
        await expect(option).toHaveAttribute("aria-selected", "true");
        await page.keyboard.press("Enter");
      }
      await expect(palette).toBeHidden();
    }

    async function expectAskedAndKept(page: Page, focus?: Locator) {
      await expect(leaveDialog(page)).toBeVisible();
      await expectPath(page, COURSES);
      await keep(page);
      await expect(leaveDialog(page)).toBeHidden();
      if (focus) await expect(focus).toBeFocused();
      await expectEdited(page);
    }

    test.beforeEach(async ({ page }) => {
      const email = newEmail();
      await signUpAndVerify(page, email);
      await seedDemo(email);
      await page.goto(PLAN);
      await enterCourses(page);
    });

    test("every link of the menu asks, keeps the edit and returns the focus", async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await edit(page);
      await openMenu(page);
      const links = menu(page).locator("a[href^='/']");
      // The foot streams in after the page.
      await expect(
        menu(page).getByRole("link", { name: /Tu propuesta para/ }),
      ).toBeVisible();
      const hrefs = await links.evaluateAll((all) =>
        all.map((link) => link.getAttribute("href")),
      );
      expect(hrefs).toEqual(
        expect.arrayContaining([
          "/estudiante",
          "/estudiante/contexto",
          "/cuenta/seguridad",
          "/estudiante/comparar",
          PLAN,
          "/estudiante/plazos",
          "/estudiante/fuentes",
        ]),
      );
      for (const [index, href] of hrefs.entries()) {
        if (href === COURSES) continue;
        await test.step(`${index} ${href}`, async () => {
          const link = links.nth(index);
          // Profile, settings and notices are inside a panel with its button.
          const panel = await link.evaluate(
            (element) => element.closest("[popover]")?.id,
          );
          if (panel) {
            const trigger = page.locator(`[popovertarget="${panel}"]`);
            await activate(trigger);
            await activate(link);
            await expectAskedAndKept(page, trigger);
          } else {
            await activate(link);
            await expectAskedAndKept(page, link);
          }
        });
      }

      // The link to this same page has nothing to lose.
      await activate(
        menu(page).getByRole("link", { name: "Asignaturas", exact: true }),
      );
      await expect(leaveDialog(page)).toBeHidden();
      await expectEdited(page);
    });

    test("the bar, the palette, the page links and signing out ask too", async ({
      page,
    }) => {
      await edit(page);
      if (mobile) {
        for (const name of ["Destinos", "Plan de estudios", "Calendario"]) {
          const link = page
            .getByRole("navigation", { name: "Secciones" })
            .getByRole("link", { name, exact: true });
          await link.tap();
          await expectAskedAndKept(page, link);
        }
        const pages = page.getByRole("button", { name: /^Asignaturas/ });
        await pages.tap();
        await page
          .getByRole("dialog", { name: /^Páginas de/ })
          .getByRole("link", { name: "Documentos" })
          .tap();
        await expectAskedAndKept(page, pages);
      }
      for (const name of ["Destinos", "Ajustes", "Documentos"]) {
        await runCommand(page, name);
        await expectAskedAndKept(page);
      }

      const detail = page.getByRole("button", { name: /^Ver ficha de/ });
      await activate(detail.first());
      await activate(
        page.getByRole("link", { name: "Ver en el catálogo público" }),
      );
      await expectAskedAndKept(page, detail.first());

      // Signing out keeps the session until the student confirms.
      await openMenu(page);
      await activate(account(page));
      const signOut = menu(page).getByRole("button", { name: "Cerrar sesión" });
      await activate(signOut);
      await expectAskedAndKept(page, account(page));
      expect(
        (await page.request.get("/api/estudiante/contexto")).status(),
      ).toBe(200);
      await activate(account(page));
      await activate(signOut);
      await discard(page);
      await expectPath(page, "/entrar");
    });

    test("discarding leads to the page that was asked for", async ({
      page,
    }) => {
      const prompts: string[] = [];
      page.on("dialog", (dialog) => {
        prompts.push(dialog.type());
        void dialog.accept();
      });
      await edit(page);
      await openMenu(page);
      await activate(
        menu(page).getByRole("link", { name: "Calendario", exact: true }),
      );
      await discard(page);
      await expectPath(page, "/estudiante/plazos");
      await expect(page.locator("dialog[open]")).toHaveCount(0);

      await page.goto(COURSES);
      await expect(statistics(page)).toBeChecked();
      await edit(page);
      await openMenu(page);
      await activate(account(page));
      await activate(
        menu(page).getByRole("link", { name: "Ajustes", exact: true }),
      );
      await discard(page);
      await expectPath(page, "/cuenta/seguridad");

      await page.goto(COURSES);
      await expect(statistics(page)).toBeChecked();
      await edit(page);
      await runCommand(page, "Documentos");
      await discard(page);
      await expectPath(page, "/estudiante/documentos");

      await page.goto(COURSES);
      await expect(statistics(page)).toBeChecked();
      await edit(page);
      await activate(
        page.getByRole("button", { name: /^Ver ficha de/ }).first(),
      );
      await activate(
        page.getByRole("link", { name: "Ver en el catálogo público" }),
      );
      await discard(page);
      await expect(page).toHaveURL(/\/catalogo\/[^/]+\/[^/]+$/);
      expect(prompts).toEqual([]);
    });

    test("Back and Forward ask and leave the history as it was", async ({
      page,
    }) => {
      // goBack would wait for a traversal that the page cancels.
      const step = async (delta: -1 | 1) => {
        const cdp = await page.context().newCDPSession(page);
        const { entries, currentIndex } = await cdp.send(
          "Page.getNavigationHistory",
        );
        const entryId = entries[currentIndex + delta]?.id;
        expect(entryId).toBeDefined();
        await cdp.send("Page.navigateToHistoryEntry", {
          entryId: entryId as number,
        });
        await cdp.detach();
      };
      await page.goBack();
      await expectPath(page, PLAN);
      await page.goForward();
      await expectPath(page, COURSES);
      await openMenu(page);
      await activate(
        menu(page).getByRole("link", { name: "Calendario", exact: true }),
      );
      await expectPath(page, "/estudiante/plazos");
      await page.goBack();
      await expectPath(page, COURSES);

      await edit(page);
      const before = await tabHistory(page);
      await step(-1);
      await expectAskedAndKept(page, statistics(page));
      await step(1);
      await expectAskedAndKept(page, statistics(page));
      expect(await tabHistory(page)).toEqual(before);
      if (!mobile) {
        const back = page.getByRole("button", {
          name: "Volver a donde estabas",
        });
        await back.press("Enter");
        await expectAskedAndKept(page, back);
      }

      await step(1);
      await discard(page);
      await expectPath(page, "/estudiante/plazos");
      expect(await tabHistory(page)).toEqual({
        ...before,
        index: (before.index ?? 0) + 1,
      });

      await page.goBack();
      await expectPath(page, COURSES);
      await expect(statistics(page)).toBeChecked();
      await edit(page);
      await step(-1);
      await discard(page);
      await expectPath(page, PLAN);
      await expect(page.getByRole("main")).toBeVisible();
      expect(await tabHistory(page)).toEqual({
        ...before,
        index: (before.index ?? 0) - 1,
      });

      // Without changes nothing asks, in either direction.
      await page.goForward();
      await expectPath(page, COURSES);
      await page.goBack();
      await expectPath(page, PLAN);
      await expect(leaveDialog(page)).toBeHidden();
    });

    test("a departure that fails keeps the edit guarded", async ({ page }) => {
      await edit(page);
      // The entry to go back to is gone by the time the student confirms.
      await page.evaluate(() => {
        window.navigation.traverseTo = () => {
          const gone = Promise.reject(
            new DOMException("", "InvalidStateError"),
          );
          return { committed: gone, finished: gone };
        };
        window.history.back();
      });
      await discard(page);
      await expect(leaveDialog(page)).toBeHidden();
      await expectEdited(page);
      const destinations = page
        .getByRole("navigation", { name: mobile ? "Secciones" : "Principal" })
        .getByRole("link", { name: "Destinos", exact: true });
      await activate(destinations);
      await expectAskedAndKept(page, destinations);
    });

    test("the back button of the menu asks without the Navigation API", async ({
      page,
    }) => {
      test.skip(mobile, "The button is in the desktop menu");
      await page.addInitScript(() => {
        Reflect.deleteProperty(window, "navigation");
      });
      await page.goto(PLAN);
      await enterCourses(page);
      expect(await page.evaluate(() => "navigation" in window)).toBe(false);
      await edit(page);
      const back = page.getByRole("button", { name: "Volver a donde estabas" });
      await back.press("Enter");
      await expectAskedAndKept(page, back);
      await back.press("Enter");
      await discard(page);
      await expectPath(page, PLAN);
    });

    test("a pending save holds every exit and a conflict asks again", async ({
      page,
    }) => {
      await edit(page);
      const intercepted = Promise.withResolvers<Route>();
      await page.route(
        "**/api/estudiante/contexto",
        (route) => intercepted.resolve(route),
        { times: 1 },
      );
      await activate(page.getByRole("button", { name: "Guardar selección" }));
      const save = await intercepted.promise;
      const destinations = page
        .getByRole("navigation", { name: mobile ? "Secciones" : "Principal" })
        .getByRole("link", { name: "Destinos", exact: true });
      await activate(destinations);
      await runCommand(page, "Documentos");
      await page.evaluate(() => window.history.back());
      await expect(leaveDialog(page)).toBeHidden();
      await expectEdited(page);

      await save.fulfill({ status: 409, json: { error: "conflict" } });
      await expect(page.locator("main").getByRole("alert")).toContainText(
        "Tu perfil o selección cambió en otra pestaña",
      );
      await activate(destinations);
      await expectAskedAndKept(page, destinations);
      await page.evaluate(() => window.history.back());
      await expectAskedAndKept(page);
    });

    test("without changes, or towards another tab, nothing asks", async ({
      page,
    }) => {
      const destinations = page
        .getByRole("navigation", { name: mobile ? "Secciones" : "Principal" })
        .getByRole("link", { name: "Destinos", exact: true });
      if (!mobile) {
        await edit(page);
        for (const options of [
          { modifiers: ["ControlOrMeta" as const] },
          { button: "middle" as const },
        ]) {
          const [other] = await Promise.all([
            page.context().waitForEvent("page"),
            destinations.click(options),
          ]);
          await expectPath(other, "/estudiante/comparar");
          await other.close();
          await expect(leaveDialog(page)).toBeHidden();
          await expectEdited(page);
        }
        // Undone by hand: the same selection as saved.
        await statistics(page).press("Space");
        await expect(statistics(page)).toBeChecked();
      }
      await activate(destinations);
      await expectPath(page, "/estudiante/comparar");
      await page.goBack();
      await expectPath(page, COURSES);
      await runCommand(page, "Documentos");
      await expectPath(page, "/estudiante/documentos");
      await expect(leaveDialog(page)).toBeHidden();
    });
  });
}
