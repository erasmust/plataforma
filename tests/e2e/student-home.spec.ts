import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { loadUserActorByEmail } from "@ea/identity";
import { closeJobs } from "@ea/jobs";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { captureJourneyEvidence } from "./evidence.ts";
import { expectPath, newEmail, signUpAndVerify, test } from "./helpers.ts";
import { saveProfile, seedStudies } from "./student-catalog-seed.ts";

// Student home (M6-04). After the profile it shows the next step and the
// route; with the fictitious scenario of seed:demo (M6-03b) it sees
// the destinations, the credit balance, the activity and the evidence, which
// opens in a side panel, or in a bottom sheet on a phone. Every state is
// covered by the unit tests of _home and the seed:demo integration test.

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

async function expectNoAxeViolations(page: Page) {
  // The evidence settles in after each selection; measure contrast once the
  // animations have finished, not halfway through them.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (a) =>
          a.playState !== "running" ||
          a.effect?.getTiming().iterations === Number.POSITIVE_INFINITY,
      ),
  );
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

test.describe("student home, first visit (M6-04, M6-12, M6-26)", () => {
  test("after the profile, one main action and the route to the destinations, in light and dark", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpAndVerify(page, newEmail());
    await saveProfile(page, await seedStudies("Universidad Primera Visita"));
    await page.goto("/estudiante");

    const headline = page.getByRole("heading", {
      name: "Tu perfil está guardado",
      level: 1,
    });
    await expect(headline).toBeVisible();
    await expect(page.getByText("Desde tu última visita")).toHaveCount(0);
    const route = page.getByRole("complementary", { name: "Tu recorrido" });
    const steps = route.getByRole("listitem");
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(1)).toHaveAttribute("aria-current", "step");
    await expect(steps.nth(0)).toContainText("Perfil");
    await expect(steps.nth(1)).toContainText("Asignaturas");
    await expect(steps.nth(2)).toContainText("Destinos");
    // What each step gives, without promising published guides or a result.
    await expect(steps.nth(0)).toContainText("si ya están publicadas");
    await expect(steps.nth(2)).toContainText("lo que no se puede comprobar");
    await expectNoAxeViolations(page);
    await captureJourneyEvidence(page, testInfo, "student-home-new-account");

    // Reload in dark mode so axe never samples colours mid-transition.
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();
    await expect(headline).toBeVisible();
    await expectNoAxeViolations(page);

    // On a phone the route follows the headline.
    await page.setViewportSize({ width: 390, height: 844 });
    const headlineBox = await headline.boundingBox();
    const routeBox = await route.boundingBox();
    expect(routeBox?.y ?? 0).toBeGreaterThan(headlineBox?.y ?? 0);
    await expectNoAxeViolations(page);
  });
});

// A visible element can still paint part of a long code outside its panel.
async function clippedLines(element: Element) {
  await document.fonts.ready;
  const box = element.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(element);
  return [...range.getClientRects()].filter((line) => {
    const y = line.top + line.height / 2;
    return (
      line.left < box.left ||
      line.right > box.right ||
      line.top < box.top ||
      line.bottom > box.bottom ||
      !element.contains(document.elementFromPoint(line.left + 1, y)) ||
      !element.contains(document.elementFromPoint(line.right - 1, y))
    );
  });
}

for (const mobile of [false, true]) {
  test.describe(mobile ? "student drawer" : "student sidebar", () => {
    test.use({
      viewport: mobile
        ? { width: 320, height: 640 }
        : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
    });

    test("the full demo institution code fits in the account menu", async ({
      page,
    }) => {
      const email = newEmail();
      await signUpAndVerify(page, email);
      const { run } = await seedDemo(email);
      // Keep the loading placeholder behind the drawer until Tab reaches
      // the profile, even when the streamed home is already available.
      if (mobile) await page.clock.pauseAt(Date.now());
      await page.goto("/estudiante");

      const open = page.getByRole("button", { name: "Abrir menú" });
      const loading = page.getByText("Cargando tu inicio…");
      const panel = mobile
        ? page.getByRole("dialog", { name: "Principal" })
        : page.locator("aside:has(nav)");
      if (mobile) {
        await expect(loading).toBeVisible();
        await open.press("Enter");
        await expect(panel).toBeVisible();
      }
      const account = panel.getByRole("button", { name: /^Tu cuenta/ });
      const menu = panel.getByRole("dialog", { name: "Tu cuenta" });
      const profile = menu.getByRole("link", { name: /Tu perfil/i });
      await expect(account).toContainText("Estudiante");
      await account.press("Enter");
      await expect(menu).toBeVisible();
      await page.keyboard.press("Tab");
      await expect(profile).toBeFocused();
      if (mobile) await page.clock.resume();
      // The streamed home fades in: axe would read its contrast halfway.
      await expect(loading).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(profile).toHaveAttribute("href", "/estudiante/contexto");
      const summary = [
        profile.getByText("Grado en Ingeniería Informática (demostración)", {
          exact: true,
        }),
        profile.getByText(`DEMO-ORIG-${run} · 2026/27 · Segundo semestre`, {
          exact: true,
        }),
      ];
      for (const line of summary) await expect(line).toBeVisible();

      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(profile).toBeFocused();
        await expect(profile).toBeInViewport({ ratio: 1 });
        for (const line of summary)
          expect(await line.evaluate(clippedLines)).toEqual([]);
        expect(
          await panel.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBe(0);
        await expectNoAxeViolations(page);
      }
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(account).toBeFocused();
      if (mobile) {
        await page.keyboard.press("Escape");
        await expect(panel).toBeHidden();
        await expect(open).toBeFocused();
      }
    });
  });
}

test.describe("student drawer resizing", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  for (const loading of [true, false]) {
    test(`the last focused link stays visible on resize and rotation ${loading ? "during loading" : "after loading"}`, async ({
      page,
    }) => {
      const email = newEmail();
      await signUpAndVerify(page, email);
      await seedDemo(email);
      if (loading) await page.clock.pauseAt(Date.now());
      await page.goto("/estudiante");
      const placeholder = page.getByText("Cargando tu inicio…");
      if (loading) await expect(placeholder).toBeVisible();
      else await expect(page.locator("main h1")).toBeVisible();

      const open = page.getByRole("button", { name: "Abrir menú" });
      await open.press("Enter");
      const panel = page.getByRole("dialog", { name: "Principal" });
      // The notices stream in with the page; until then the sections are last.
      const last = loading
        ? panel.getByRole("link", { name: "Fuentes" })
        : panel.getByRole("button", { name: /^Avisos/ });
      await last.focus();
      async function expectLastInView() {
        await expect(last).toBeFocused();
        await expect(last).toBeInViewport({ ratio: 1 });
        // Rotation can zoom the page while the loading placeholder is wide.
        // IntersectionObserver alone only checks the layout viewport.
        await expect
          .poll(() =>
            last.evaluate((link) => {
              const { top, bottom } = link.getBoundingClientRect();
              const view = window.visualViewport;
              if (!view) return false;
              return (
                top >= view.offsetTop && bottom <= view.offsetTop + view.height
              );
            }),
          )
          .toBe(true);
        expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);
      }
      await expectLastInView();

      // A wheel event at the top edge does not move the drawer.
      if (!loading) await panel.dispatchEvent("wheel", { deltaY: -1 });
      for (const viewport of [
        { width: 390, height: 520 },
        { width: 844, height: loading ? 320 : 390 },
      ]) {
        await page.setViewportSize(viewport);
        await expectLastInView();
      }
      if (loading) {
        await expect(placeholder).toBeVisible();
        await page.clock.resume();
        await expect(placeholder).toHaveCount(0);
        await expectLastInView();
      } else {
        // Scrolling away deliberately takes precedence until focus changes.
        await page.mouse.move(100, 100);
        await page.mouse.wheel(0, -844);
        await expect(panel).toHaveJSProperty("scrollTop", 0);
        await page.setViewportSize({ width: 844, height: 360 });
        await expect(last).not.toBeInViewport();
        await expect(last).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Tab");
        await expect(last).toBeFocused();
        await page.setViewportSize({ width: 844, height: 320 });
        await expectLastInView();
      }
      await page.keyboard.press("Escape");
      await expect(open).toBeFocused();
    });
  }
});

test.describe("student home with the demo scenario (M6-04, blocks 3 to 5)", () => {
  test("a stale Home link cannot restore a removed destination still offered in Compare (M6-27)", async ({
    page,
  }) => {
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    const path = "/api/estudiante/destinos";
    const { interests } = await (await page.request.get(path)).json();
    const brno = interests[1];
    const removed = await page.request.delete(`${path}/${brno.id}`);
    expect(removed.ok()).toBe(true);

    const id = brno.destinationInstitutionId;
    await page.goto(
      `/estudiante?destino=${id}&scope=full&followedDestinationIds=${id}`,
    );
    const tabs = page.getByRole("navigation", { name: "Destino en foco" });
    await expect(tabs.getByRole("link", { name: /^Bolonia/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(tabs.getByRole("link", { name: /^Brno/ })).toHaveCount(0);
    await expect(
      page
        .getByRole("region", { name: "Próximas fechas" })
        .getByText("Learning Agreement"),
    ).toBeVisible();

    await page.goto("/estudiante/comparar");
    await expect(
      page.locator("a[data-destination-row]", {
        hasText: "Brno (demostración)",
      }),
    ).toBeVisible();
  });

  test("destinations, balance, evidence, activity, deadlines and proposal work with the keyboard, in light and dark", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.goto("/estudiante");

    const tabs = page.getByRole("navigation", { name: "Destino en foco" });
    await expect(
      tabs.getByRole("link", { name: /^Bolonia \(demostración\)/ }),
    ).toHaveAttribute("aria-current", "true");
    await expect(
      page.getByRole("heading", {
        name: "Tu semestre en Bolonia (demostración)",
      }),
    ).toBeVisible();
    const balance = page.getByRole("list", {
      name: "Tus asignaturas en Bolonia (demostración)",
    });
    await expect(balance.getByRole("listitem")).toHaveCount(5);
    await expect(balance.getByRole("listitem").first()).toContainText(
      /Redes I.*Condicional/,
    );
    await expect(
      page.locator("section[aria-labelledby=balanza] time"),
    ).toHaveText(/^Analizado /);

    // Three of the four saved destinations are here; the rest, one step away.
    await expect(
      page.getByRole("link", { name: "Ver los 4 guardados" }),
    ).toHaveAttribute("href", "/estudiante/comparar/guardados");

    // The main piece (M6-19): demonstrable credits, one primary button and
    // the phases of the mobility.
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "En Bolonia (demostración) hay 18 de 30 créditos recomendados",
      }),
    ).toBeVisible();
    await expect(page.locator("main .bg-primary")).toHaveCount(1);
    const stages = page
      .getByRole("list", { name: "Fases de tu movilidad" })
      .getByRole("listitem");
    await expect(stages).toHaveCount(5);
    await expect(stages.first()).toHaveAttribute("aria-current", "step");
    await expect(stages.first()).toContainText("3 de 4 pasos");
    // Only the first thing missing, so the cell keeps the height of the row.
    await expect(stages.first()).toContainText(
      "Falta decidir alguna asignatura",
    );
    await expect(stages.first()).not.toContainText("guardar la propuesta");
    // The Learning Agreement has its date on this page (M6-29).
    await expect(stages.nth(2)).not.toContainText("Sin fecha");
    await expect(stages.nth(3)).toContainText("Segundo semestre");
    const todo = page.getByRole("region", { name: "Te toca" });
    // One next step (M6-29), said once and beside its button: it used to be
    // explained in «Te toca», where nothing could be clicked. That list only
    // has the rest, and a deadline opens the calendar, not another website.
    const step = page.getByRole("heading", {
      name: "Resuelve Redes I en Bolonia (demostración)",
    });
    await expect(step).toHaveCount(1);
    await expect(
      page.getByRole("region", { name: /^En Bolonia/ }).filter({ has: step }),
    ).toBeVisible();
    const redes = await balance
      .getByRole("link", { name: /^Redes I/ })
      .getAttribute("href");
    expect(redes).toMatch(/asignatura=[^&]+#evidencia$/);
    await expect(page.locator("main a.bg-primary")).toHaveAttribute(
      "href",
      redes ?? "",
    );
    await expect(todo.getByRole("link", { name: /Redes I/ })).toHaveCount(0);
    await expect(
      todo.getByRole("link", {
        name: /^Learning Agreement\s*Vence en \d+ días, \d+ \w+ \d{4}/,
      }),
    ).toHaveAttribute("href", "/estudiante/plazos");

    // Comparing opens with the finalists, and their cards say so (M6-29).
    const saved = page.getByRole("region", { name: "Tus destinos guardados" });
    await expect(
      saved.getByRole("link", { name: "Comparar tus finalistas" }),
    ).toHaveAttribute("href", "/estudiante/comparar/frente-a-frente");
    await expect(saved.getByText(/^Finalista · /)).toHaveCount(3);

    // The table of every destination belongs to the comparison, not here.
    await expect(page.getByRole("main").getByRole("table")).toHaveCount(0);
    await expect(page.getByText("Compara tus destinos")).toHaveCount(0);

    // «Actividad»: dated facts, newest first, each linked to its place.
    const activity = page
      .getByRole("region", { name: "Actividad" })
      .getByRole("listitem");
    await expect(activity).toHaveCount(4);
    await expect(
      activity.getByRole("link", {
        name: /^El análisis de Brno \(demostración\) está por revisar/,
      }),
    ).toHaveAttribute("href", /^\/estudiante\/analisis\//);
    await expect(
      activity.getByRole("link", { name: /^Versión 1 de tu propuesta/ }),
    ).toHaveAttribute("href", /^\/estudiante\/propuestas\//);

    // Block 5: sourced deadlines, the proposal in focus and the fixed notice.
    const deadlines = page.getByRole("region", { name: "Próximas fechas" });
    await expect(deadlines.getByText("Learning Agreement")).toBeVisible();
    await deadlines.getByText("Fuente", { exact: true }).click();
    await expect(
      deadlines.getByRole("link", { name: /^Abrir la fuente/ }),
    ).toBeVisible();
    const proposal = page.getByRole("region", { name: "Tu propuesta" });
    await expect(
      proposal.getByText(
        "Última versión: v1. Después has cambiado el borrador.",
      ),
    ).toBeVisible();
    await expect(
      proposal.getByRole("button", { name: "PDF NO OFICIAL de la versión v1" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("note")
        .getByText("Esto es una recomendación. Decide tu universidad."),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    // Enter opens the evidence in a side panel and Escape goes back.
    const course = balance.getByRole("link", { name: /^Redes I/ });
    const panel = page.getByRole("dialog", { name: /^Redes I frente a/ });
    await expect(page.locator("#evidencia")).toBeHidden();
    await course.focus();
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAccessibleName(
      "Redes I frente a Reti di Calcolatori",
    );
    await expect(panel.getByText("Dudas para coordinación")).toBeVisible();
    await expect(panel.getByText("Normas de tu centro")).toBeVisible();
    // It slides in from the right edge and rests on it.
    await expect
      .poll(async () => {
        const box = await panel.boundingBox();
        return Math.round((box?.x ?? 0) + (box?.width ?? 0));
      })
      .toBe(1440);
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(course).toBeFocused();

    await tabs.getByRole("link", { name: /^Brno \(demostración\)/ }).click();
    await expect(
      tabs.getByRole("link", { name: /^Brno \(demostración\)/ }),
    ).toHaveAttribute("aria-current", "true");
    // The instant feedback of the selection is gone once the page is new.
    await expect(page.locator("[data-home-pending]")).toHaveCount(0);
    await expect(
      proposal.getByText("Aún no tienes propuesta para Brno (demostración)."),
    ).toBeVisible();

    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();
    await expect(activity).toHaveCount(4);
    await expectNoAxeViolations(page);
  });

  test("the first evidence is still, and new evidence only moves, never fades (A3)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.addInitScript(() => {
      const seen: string[] = [];
      Object.assign(window, { settled: seen });
      document.addEventListener("animationstart", (event) => {
        if (event.animationName === "home-settle")
          seen.push(getComputedStyle(event.target as Element).opacity);
      });
    });
    const settled = () =>
      page.evaluate(() => (window as unknown as { settled: string[] }).settled);
    await page.goto("/estudiante");
    const courses = page.getByRole("list", {
      name: "Tus asignaturas en Bolonia (demostración)",
    });
    await courses.getByRole("link", { name: /^Redes I/ }).click();
    await expect(page.locator("#evidencia")).toBeVisible();
    expect(await settled()).toEqual([]);
    await page.keyboard.press("Escape");

    await courses.getByRole("link", { name: /^Sistemas Operativos/ }).click();
    await expect(page.locator("#evidencia")).toHaveAccessibleName(
      "Sistemas Operativos frente a Sistemi Operativi",
    );
    await expect.poll(settled).toEqual(["1"]);
  });

  test("a course chosen before the page is ready opens its evidence, and only then", async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    const evidence = page.locator("#evidencia");
    const list = (p: Page) =>
      p.getByRole("list", {
        name: "Tus asignaturas en Bolonia (demostración)",
      });

    // As soon as the link works, before the rest of the page.
    const early = await browser.newContext({
      storageState: await page.context().storageState(),
      viewport: { width: 1440, height: 1000 },
    });
    const hydrated = await early.newPage();
    await hydrated.addInitScript(() => {
      let done = false;
      const look = () => {
        const link = [...document.querySelectorAll("li.home-course a")].find(
          (a) => a.textContent?.includes("Redes I"),
        ) as HTMLElement | undefined;
        if (link && Object.keys(link).some((k) => k.startsWith("__reactP"))) {
          done = true;
          link.click();
        }
      };
      new MutationObserver(() => !done && look()).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
      });
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        if (done) return;
        look();
        port2.postMessage(0);
      };
      port2.postMessage(0);
    });
    await hydrated.goto("/estudiante");
    await expect(hydrated).toHaveURL(/asignatura=/);
    await expect(hydrated.locator("#evidencia")).toBeVisible();
    await early.close();

    // Before any script: the link loads the page of that course.
    let release = () => {};
    const scripts = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/_next/static/chunks/*.js", async (route) => {
      await scripts;
      await route.continue();
    });
    await page.goto("/estudiante", { waitUntil: "commit" });
    await list(page)
      .getByRole("link", { name: /^Redes I/ })
      .click({ noWaitAfter: true });
    await expect(page).toHaveURL(/asignatura=/);
    release();
    await expect(evidence).toBeVisible();
    await expect(evidence).toHaveAccessibleName(/^Redes I frente a/);

    // Neither the address on its own, nor reloading, nor Back open it.
    const address = page.url();
    const ready = () =>
      expect(page.getByRole("button", { name: /^Tu cuenta/ })).toBeVisible();
    await page.reload();
    await ready();
    await page.waitForTimeout(1_000);
    await expect(evidence).toBeHidden();
    await page.goto("/estudiante/plazos");
    await page.goto(address);
    await ready();
    await page.waitForTimeout(1_000);
    await expect(evidence).toBeHidden();
    await page.goto("/estudiante/plazos");
    await page.goBack();
    await ready();
    await page.waitForTimeout(1_000);
    await expect(evidence).toBeHidden();
  });

  test("the ring moves to the new destination and its legend marks the courses (M6-19)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.goto("/estudiante");
    const semester = page.locator("section[aria-labelledby=balanza]");
    const legend = semester.getByRole("list", {
      name: "Resaltar asignaturas por estado",
    });
    const marked = semester.locator("li[data-hl]");
    const conditional = legend.getByRole("button", { name: /^Condicional/ });
    // The status names its courses, so it never depends on seeing the mark.
    await expect(conditional).toHaveAccessibleName(
      "Condicional 6 ECTS: Redes I",
    );

    // The pointer has to arrive again if it was there before hydration.
    await expect(async () => {
      await page.mouse.move(0, 0);
      await conditional.hover();
      await expect(marked).toHaveCount(1, { timeout: 500 });
    }).toPass({ timeout: 10_000 });
    await expect(marked).toContainText("Redes I");
    await expect(semester.locator("circle[data-hl]")).toHaveCount(1);
    await page.mouse.move(0, 0);
    await expect(marked).toHaveCount(0);

    // The same with the keyboard; Enter keeps the mark after leaving.
    await conditional.focus();
    await expect(marked).toHaveCount(1);
    await page.keyboard.press("Shift+Tab");
    await expect(marked).toHaveCount(3);
    await page.keyboard.press("Enter");
    await expect(
      legend.getByRole("button", { name: /^Recomendada/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("heading", { level: 1 }).click();
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await expect(marked).toHaveCount(3);
    await expectNoAxeViolations(page);

    // Same arcs, new lengths: they travel instead of being drawn again.
    const arcs = semester.locator("circle.home-arc");
    await expect(arcs).toHaveCount(5);
    await arcs.evaluateAll((nodes) => {
      const moved: string[] = [];
      Object.assign(window, { moved });
      for (const node of nodes) {
        node.setAttribute("data-same", "");
        node.addEventListener("transitionrun", (event) =>
          moved.push((event as TransitionEvent).propertyName),
        );
      }
    });
    await page
      .getByRole("navigation", { name: "Destino en foco" })
      .getByRole("link", { name: /^Brno/ })
      .click();
    await expect(
      page.getByRole("heading", { name: "Tu semestre en Brno (demostración)" }),
    ).toBeVisible();
    await expect(semester.locator("circle[data-same]")).toHaveCount(5);
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { moved: string[] }).moved),
      )
      .toContain("stroke-dashoffset");
    // The mark belonged to the other destination.
    await expect(legend.locator('[aria-pressed="true"]')).toHaveCount(0);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(arcs.first()).toHaveCSS("transition-duration", "0s");
  });

  test("the desktop page has no empty column and no width scrolls sideways (M4)", async ({
    page,
  }) => {
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/estudiante");
    // The page streams in behind its skeleton: measure it once it is in place.
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const box = async (id: string) => {
      const found = await page
        .locator(`section[aria-labelledby=${id}]`)
        .boundingBox();
      if (!found) throw new Error(`${id} has no box`);
      return found;
    };
    const [hero, dates, proposal, semester, todo, month] = await Promise.all([
      box("titular"),
      box("plazos"),
      box("propuesta"),
      box("balanza"),
      box("te-toca"),
      box("mes"),
    ]);
    // Main column and side column, each aligned with its own edge.
    expect(semester.x).toBeCloseTo(hero.x, 0);
    expect(todo.x + todo.width).toBeCloseTo(hero.x + hero.width, 0);
    expect(dates.x).toBeCloseTo(month.x, 0);
    expect(proposal.x).toBeCloseTo(month.x, 0);
    expect(month.x).toBeGreaterThan(hero.x + hero.width);
    expect(month.y).toBeLessThan(hero.y);

    for (const width of [1440, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          ),
        )
        .toBe(0);
    }

    // At 320 px the title of the saved destinations and its link fit whole,
    // and a button that names a university of 200 characters takes more lines.
    const saved = page.locator("section[aria-labelledby=guardados]");
    const compare = saved.getByRole("link", {
      name: "Comparar tus finalistas",
    });
    const step = page.locator("main a.bg-primary");
    await step.evaluate((el) => {
      el.textContent = `Revisar el análisis de ${"Universidad de Ejemplo ".repeat(8)}${"x".repeat(16)}`;
    });
    for (const [item, parent] of [
      [compare, saved],
      [step, page.locator("section[aria-labelledby=titular]")],
    ] as const) {
      const [inner, outer] = await Promise.all([
        item.boundingBox(),
        parent.boundingBox(),
      ]);
      if (!inner || !outer) throw new Error("no box");
      expect(inner.x).toBeGreaterThanOrEqual(outer.x);
      expect(inner.x + inner.width).toBeLessThanOrEqual(
        outer.x + outer.width + 0.5,
      );
      expect(
        await item.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(0);
    }
  });

  test("the current phase says what is missing in the narrow row too", async ({
    page,
  }) => {
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto("/estudiante");
    const phases = page.getByRole("list", { name: "Fases de tu movilidad" });
    const detail = phases.getByText("Falta decidir alguna asignatura");
    await expect(detail).toBeVisible();
    // The width where the row has no room for every detail.
    const width = (await phases.boundingBox())?.width ?? 0;
    expect(width).toBeGreaterThan(600);
    expect(width).toBeLessThan(820);
    const box = await detail.boundingBox();
    expect(box?.width).toBeGreaterThan(20);
    await expect(phases.getByRole("listitem").nth(1)).toContainText(
      "Plazo por confirmar",
    );
    await expectNoAxeViolations(page);
  });

  test("changing destination with the keyboard goes on from the headline (M6-24)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.goto("/estudiante");
    const other = page
      .getByRole("navigation", { name: "Cambiar de destino" })
      .getByRole("link", { name: /^Brno/ });
    // The feedback of the selection needs the page hydrated.
    await expect(
      page.getByRole("button", { name: "Mes siguiente" }),
    ).toBeVisible();
    await page.waitForLoadState("networkidle");
    await other.focus();
    await page.keyboard.press("Enter");
    const headline = page.getByRole("heading", { level: 1 });
    await expect(headline).toContainText("Brno (demostración)");
    await expect(headline).toBeFocused();

    // On a phone two saved destinations show, and one is always the current.
    await page.setViewportSize({ width: 390, height: 844 });
    for (const name of ["Łódź", "Dresde"]) {
      await page
        .getByRole("navigation", { name: "Cambiar de destino" })
        .getByRole("link", { name: new RegExp(`^${name}`) })
        .click();
      await expect(headline).toContainText(name);
      const saved = page.getByRole("navigation", { name: "Destino en foco" });
      await expect(saved.getByRole("link")).toHaveCount(2);
      await expect(saved.locator('[aria-current="true"]')).toBeVisible();
    }
  });

  test("an analysis older than the saved selection is not shown as the current fit (M6-19)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.goto("/estudiante");
    const courses = page.getByRole("list", { name: /^Tus asignaturas en / });
    // The analysis read the guide of this course and found nothing.
    const software = courses.getByRole("link", {
      name: /^Ingeniería del Software/,
    });
    await expect(software).toContainText("Sin candidata");

    // Another period, same courses.
    const { context } = await (
      await page.request.get("/api/estudiante/contexto")
    ).json();
    const saved = await page.request.put("/api/estudiante/contexto", {
      data: {
        institutionId: context.institutionId,
        degreeId: context.degreeId,
        studyPlanId: context.studyPlanId,
        academicYear: context.academicYear,
        period: "S1",
        languages: context.languages,
        originCourseIds: context.originCourseIds,
      },
    });
    expect(saved.ok()).toBe(true);
    await page.reload();

    await expect(software).toContainText("Sin analizar");
    await expect(courses).not.toContainText(
      /Recomendada|Condicional|Sin candidata/,
    );
    // It says why; the next step below is what asks to analyse again.
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "el análisis es anterior a tu selección actual",
    );
    await expect(
      page.getByRole("heading", { name: /^Vuelve a analizar Bolonia/ }),
    ).toBeVisible();
    await page
      .getByRole("region", { name: /^Tu semestre en Bolonia/ })
      .getByRole("link", { name: /^Redes I/ })
      .click();
    const evidence = page.getByRole("dialog", {
      name: / en Bolonia \(demostración\)$/,
    });
    await expect(evidence).toContainText("es anterior a tu selección actual");
    await expect(
      evidence.getByRole("link", { name: "Ver en el análisis" }),
    ).toHaveAttribute("href", /\/estudiante\/analisis\/.+/);
    await page.keyboard.press("Escape");

    // Still running, but asked for the other selection.
    await page
      .getByRole("navigation", { name: "Cambiar de destino" })
      .getByRole("link", { name: /^Łódź/ })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Łódź");
    await expect(courses).toContainText("Sin analizar");
    await expect(courses).not.toContainText("Analizando");
    await expectNoAxeViolations(page);
  });

  test("on a phone the evidence opens in a bottom sheet", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.goto("/estudiante");

    const courses = page.locator(
      "section[aria-labelledby=balanza] a[data-sheet]",
    );
    await expect(courses).toHaveCount(5);
    // The other destinations and the sources of a date are full targets.
    for (const target of [
      ...(await page
        .getByRole("navigation", { name: "Cambiar de destino" })
        .getByRole("link")
        .all()),
      page.getByText("Fuente", { exact: true }).first(),
    ]) {
      await expect(target).toBeVisible();
      expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    const sheet = page.getByRole("dialog", {
      name: "Redes I frente a Reti di Calcolatori",
    });
    await expect(sheet).toBeHidden();

    // The course in focus opens at once; Escape closes and returns focus.
    const current = page.locator('a[data-sheet][aria-current="true"]');
    await current.click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText("Dudas para coordinación")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(current).toBeFocused();

    // Another course opens the sheet and fills it once the page is new.
    await courses.filter({ hasText: "Ingeniería del Software" }).click();
    const other = page.getByRole("dialog", {
      name: "Ingeniería del Software en Bolonia (demostración)",
    });
    await expect(other).toBeVisible();
    await expect(page).toHaveURL(/asignatura=/);
    await expect(page.locator("[data-home-pending]")).toHaveCount(0);
    await other.getByRole("button", { name: "Cerrar el detalle" }).click();
    await expect(other).toBeHidden();
  });

  test("the Motor opens on the cell's block, in a bottom sheet on a phone, and from the palette (M6-09)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.goto("/estudiante");

    // «Ver en el análisis» opens the Motor on the block of the cell.
    await page
      .getByRole("region", { name: /^Tu semestre en Bolonia/ })
      .getByRole("link", { name: /^Redes I/ })
      .click();
    const evidence = page.getByRole("dialog", {
      name: "Redes I frente a Reti di Calcolatori",
    });
    await evidence.getByRole("link", { name: "Ver en el análisis" }).click();
    await expect(page).toHaveURL(
      /\/estudiante\/analisis\/[0-9a-f-]{36}\?bloque=/,
    );
    const detail = page.locator("section[aria-labelledby=detalle]");
    await expect(
      detail.getByRole("heading", { level: 2, name: /^Redes I/ }),
    ).toBeVisible();

    // The palette lists the blocks and opens one with its detail focused.
    const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
    const input = palette.getByRole("combobox");
    await expect(async () => {
      if (!(await palette.isVisible()))
        await page.keyboard.press("ControlOrMeta+k");
      await expect(input).toBeFocused({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await input.fill("sistemas operativi");
    await expect(
      palette.getByRole("option", {
        name: /^Equivalencia 3: Sistemas Operativos/,
      }),
    ).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(
      detail.getByRole("heading", { level: 2, name: /^Sistemas Operativos/ }),
    ).toBeFocused();

    // On a phone the course is changed in the question, like everywhere.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const question = page.getByRole("heading", { level: 1 });
    await question.getByRole("button", { name: "Sistemas Operativos" }).click();
    const rows = page
      .getByRole("list", { name: "Equivalencias y asignaturas de Bolonia" })
      .getByRole("link");
    await expect(rows).toHaveCount(4);
    await rows.filter({ hasText: "Ingeniería del Software" }).click();
    await expect(
      question.getByRole("button", { name: "Ingeniería del Software" }),
    ).toBeVisible();
    await expect(rows).toHaveCount(0);
    await expect(detail).toContainText(
      "El análisis no propone ninguna asignatura de Bolonia (demostración) para esta.",
    );
    await expectNoAxeViolations(page);

    // Another destination keeps the course of the question.
    await question.getByRole("button", { name: /^Bolonia/ }).click();
    await page
      .getByRole("list", { name: "Destinos analizados" })
      .getByRole("link", { name: /^Brno/ })
      .click();
    await expect(question.getByRole("button", { name: /^Brno/ })).toBeVisible();
    await expect(
      question.getByRole("button", { name: "Ingeniería del Software" }),
    ).toBeVisible();

    // «Tus análisis»: one row per destination in study, with its status.
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/estudiante/analisis");
    const brno = page
      .getByRole("listitem")
      .filter({ hasText: "Brno (demostración)" });
    await expect(brno).toContainText("A revisar");
    await expectNoAxeViolations(page);
  });

  test("the evidence adds its block to the proposal without saving a version (M6-05)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.goto("/estudiante");

    const evidence = page.getByRole("dialog", {
      name: "Redes I frente a Reti di Calcolatori",
    });
    const proposal = page.getByRole("region", { name: "Tu propuesta" });
    await expect(
      proposal
        .getByRole("list", { name: "Versiones guardadas" })
        .getByRole("listitem"),
    ).toHaveCount(1);
    await page
      .getByRole("region", { name: /^Tu semestre en Bolonia/ })
      .getByRole("link", { name: /^Redes I/ })
      .click();
    await evidence
      .getByRole("button", { name: "Añadir a mi propuesta" })
      .click();
    await expect(evidence.getByRole("status")).toHaveText(
      "Añadido a tu propuesta para Bolonia (demostración). Aún no es una versión: guárdala cuando quieras.",
    );
    // The page is new: the block is marked, and still only one version.
    await expect(evidence.getByText("En tu propuesta")).toBeVisible();
    await expect(
      evidence.getByRole("button", { name: "Añadir a mi propuesta" }),
    ).toHaveCount(0);
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(evidence).toBeHidden();
    await expect(
      proposal
        .getByRole("list", { name: "Versiones guardadas" })
        .getByRole("listitem"),
    ).toHaveCount(1);
    await expect(
      proposal.getByText(
        "Última versión: v1. Después has cambiado el borrador.",
      ),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    // Brno's guide changed: its blocks are reviewed in the engine first.
    await page
      .getByRole("navigation", { name: "Destino en foco" })
      .getByRole("link", { name: /^Brno \(demostración\)/ })
      .click();
    await expect(page.locator("[data-home-pending]")).toHaveCount(0);
    await page
      .getByRole("region", { name: /^Tu semestre en Brno/ })
      .getByRole("link", { name: /^Redes I/ })
      .click();
    await expect(
      page.getByRole("dialog", { name: /^Redes I frente a/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Añadir|Crear propuesta/ }),
    ).toHaveCount(0);
  });

  test("replacing a block of the proposal is asked again when the draft changes (I2-10)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.goto("/estudiante");
    await page
      .getByRole("region", { name: /^Tu semestre en Bolonia/ })
      .getByRole("link", { name: /^Redes I/ })
      .click();
    const evidence = page.getByRole("dialog", {
      name: "Redes I frente a Reti di Calcolatori",
    });
    const overlaps = [
      { blockId: "otro", origin: ["Redes I"], destination: ["Otra"] },
    ];
    await page.route(
      "**/api/estudiante/propuestas/bloques",
      (route) =>
        route.fulfill({ status: 409, json: { error: "overlap", overlaps } }),
      { times: 1 },
    );
    const add = evidence.getByRole("button", { name: "Añadir a mi propuesta" });
    await add.click();
    const replace = evidence.getByRole("button", {
      name: "Sustituir esa equivalencia",
    });
    await expect(replace).toBeVisible();

    // Another tab saves the draft, and this page learns of it.
    const api = "/api/estudiante/propuestas/borradores";
    const { drafts } = await (await page.request.get(api)).json();
    for (const { id, revision, ...draft } of drafts) {
      const { title, academicYear, period, blocks, doubts } = draft;
      const saved = await page.request.put(`${api}/${id}`, {
        data: {
          title,
          academicYear,
          period,
          blocks,
          doubts,
          expectedRevision: revision,
        },
      });
      expect(saved.status()).toBe(200);
    }
    await page.evaluate(() =>
      (
        window as unknown as { next: { router: { refresh(): void } } }
      ).next.router.refresh(),
    );
    await expect(replace).toHaveCount(0);
    await expect(evidence.getByRole("status")).toHaveText(
      /^Tu propuesta ha cambiado desde que abriste esta página/,
    );
    await expect(add).toBeFocused();
    await expectNoAxeViolations(page);
    await add.click();
    await expect(evidence.getByText("En tu propuesta")).toBeVisible();
  });

  test("a replacement that is refused gives the focus back to the button (I2-10)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.goto("/estudiante");
    await page
      .getByRole("region", { name: /^Tu semestre en Bolonia/ })
      .getByRole("link", { name: /^Redes I/ })
      .click();
    const evidence = page.getByRole("dialog", {
      name: "Redes I frente a Reti di Calcolatori",
    });
    const overlaps = [
      { blockId: "otro", origin: ["Redes I"], destination: ["Otra"] },
    ];
    const add = evidence.getByRole("button", { name: "Añadir a mi propuesta" });
    const replace = evidence.getByRole("button", {
      name: "Sustituir esa equivalencia",
    });
    for (const [error, status, text] of [
      ["not_ready", 409, /^Este análisis ya no está al día/],
      ["too_large", 413, /^Tu propuesta ocupa demasiado/],
      ["conflict", 409, /^Tu propuesta ha cambiado/],
    ] as const) {
      const answers = [
        { status: 409, json: { error: "overlap", overlaps } },
        { status, json: { error } },
      ];
      await page.route(
        "**/api/estudiante/propuestas/bloques",
        (route) => route.fulfill(answers.shift()),
        { times: answers.length },
      );
      await add.click();
      await replace.focus();
      await page.keyboard.press("Enter");
      await expect(evidence.getByRole("status")).toHaveText(text);
      await expect(replace).toHaveCount(0);
      await expect(add).toBeFocused();
    }
  });

  test("a question about a block that is already in goes away and leaves the focus on its heading (I2-10)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.goto("/estudiante");
    await page
      .getByRole("region", { name: /^Tu semestre en Bolonia/ })
      .getByRole("link", { name: /^Redes I/ })
      .click();
    const evidence = page.getByRole("dialog", {
      name: "Redes I frente a Reti di Calcolatori",
    });
    const api = "/api/estudiante/propuestas/bloques";
    const overlaps = [
      { blockId: "otro", origin: ["Redes I"], destination: ["Otra"] },
    ];
    let asked: unknown;
    await page.route(
      `**${api}`,
      (route) => {
        asked = route.request().postDataJSON();
        return route.fulfill({
          status: 409,
          json: { error: "overlap", overlaps },
        });
      },
      { times: 1 },
    );
    await evidence
      .getByRole("button", { name: "Añadir a mi propuesta" })
      .click();
    const replace = evidence.getByRole("button", {
      name: "Sustituir esa equivalencia",
    });
    await replace.focus();

    // Another tab adds the same block: there is no button to go back to.
    const added = await page.request.post(api, { data: asked });
    expect(added.status()).toBe(200);
    await page.evaluate(() =>
      (
        window as unknown as { next: { router: { refresh(): void } } }
      ).next.router.refresh(),
    );
    await expect(evidence.getByText("En tu propuesta")).toBeVisible();
    await expect(replace).toHaveCount(0);
    await expect(evidence.locator(":is(h1, h2, h3, h4):focus")).toHaveCount(1);
    await expectNoAxeViolations(page);
  });

  test("the command palette goes to a course in a destination and opens its evidence (M6-07)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.goto("/estudiante");

    const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
    const input = palette.getByRole("combobox");
    // The shortcut works once the page is hydrated; under load that can take
    // a moment after the first paint, so try again until the palette opens.
    await expect(async () => {
      if (!(await palette.isVisible()))
        await page.keyboard.press("ControlOrMeta+k");
      await expect(input).toBeFocused({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await input.fill("sistemas brno");
    const option = palette.getByRole("option", {
      name: /^Sistemas Operativos en Brno \(demostración\)/,
    });
    await expect(option).toHaveAttribute("aria-selected", "true");
    await expectNoAxeViolations(page);
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/destino=.*asignatura=/);
    const evidence = page.getByRole("dialog", {
      name: /^Sistemas Operativos frente a/,
    });
    await expect(evidence).toBeVisible();
    await expect(
      evidence.getByRole("button", { name: "Cerrar el detalle" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(evidence).toBeHidden();
    await expect(
      page
        .getByRole("navigation", { name: "Destino en foco" })
        .getByRole("link", { name: /^Brno \(demostración\)/ }),
    ).toHaveAttribute("aria-current", "true");

    // The home also offers its actions: the draft of the destination in focus.
    await page.keyboard.press("ControlOrMeta+k");
    await input.fill("borrador");
    await expect(palette.getByRole("option")).toHaveText([
      "Preguntar a Erasmo: «borrador»",
    ]);
    await input.fill("bolonia");
    await page.keyboard.press("Enter");
    await expect(
      page
        .getByRole("navigation", { name: "Destino en foco" })
        .getByRole("link", { name: /^Bolonia \(demostración\)/ }),
    ).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("ControlOrMeta+k");
    await input.fill("borrador");
    await expect(
      palette.getByRole("option", {
        name: "Abrir el borrador de Bolonia (demostración)",
      }),
    ).toBeVisible();
  });

  test("«Avisos» tells what asks for attention and what changed since the previous visit (M6-08)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    // A previous visit two days ago, before the demo analyses finished.
    const actor = await loadUserActorByEmail(email);
    if (actor.kind !== "user") throw new Error("user");
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      await db.query(
        `INSERT INTO mobility.home_visit (user_id, last_seen_at, since_at)
         VALUES ($1, now() - interval '2 days', NULL)
         ON CONFLICT (user_id) DO UPDATE
           SET last_seen_at = excluded.last_seen_at, since_at = NULL`,
        [actor.userId],
      );
    } finally {
      await db.end();
    }

    const recorded = page.waitForResponse((r) =>
      r.url().endsWith("/api/estudiante/inicio/visita"),
    );
    await page.goto("/estudiante");
    expect((await recorded).status()).toBe(204);
    const bell = page
      .getByRole("complementary")
      .getByRole("button", { name: /^Avisos/ });
    await expect(bell).toHaveAccessibleName("Avisos 2 requieren tu atención");
    const notices = page.getByRole("dialog", { name: "Avisos" });
    await bell.click();
    await expect(notices).toBeVisible();
    await expect(
      notices.getByRole("link", { name: /^Learning Agreement/ }),
    ).toHaveAttribute("target", "_blank");
    await expect(
      notices.getByRole("link", {
        name: /^Revisa el análisis de Brno \(demostración\)/,
      }),
    ).toHaveAttribute("href", /^\/estudiante\/analisis\//);
    await expect(
      notices.getByRole("heading", { name: "Desde tu última visita" }),
    ).toBeVisible();
    const news = notices.getByRole("link", {
      name: "Bolonia (demostración) ya está analizado",
    });
    await expect(news).toBeVisible();
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(notices).toBeHidden();
    await expect(bell).toBeFocused();

    // Within the same visit the news stay, and lead to their destination.
    await page.reload();
    await bell.click();
    await news.click();
    await expect(notices).toBeHidden();
    await expect(page).toHaveURL(/\/estudiante\?destino=/);
  });

  test("the sidebar shows the proposal, goes back and can be narrowed (M6-24)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const email = newEmail();
    await signUpAndVerify(page, email);
    await seedDemo(email, new Date());
    await page.goto("/estudiante");
    const rail = page.getByRole("complementary").first();
    const back = rail.getByRole("button", { name: "Volver a donde estabas" });
    await expect(back).toBeDisabled();
    const proposal = rail.getByRole("link", {
      name: /^Tu propuesta para Bolonia \(demostración\)/,
    });
    await expect(proposal).toContainText("Borrador · última: v1");
    await proposal.click();
    await expect(page).toHaveURL(/\/estudiante\/propuestas\//);
    await back.click();
    await expectPath(page, "/estudiante");
    await expect(back).toBeDisabled();

    const menu = rail.getByRole("button", { name: "Menú completo" });
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    expect((await rail.boundingBox())?.width).toBe(60);
    // The icons keep their names.
    await expect(
      rail.getByRole("link", { name: "Destinos", exact: true }),
    ).toBeVisible();
    await expect(proposal).toBeVisible();
    await expectNoAxeViolations(page);
    await page.reload();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await menu.click();
    expect((await rail.boundingBox())?.width).toBe(236);
  });
});
