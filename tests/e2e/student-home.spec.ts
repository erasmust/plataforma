import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { loadUserActorByEmail } from "@ea/identity";
import { closeJobs } from "@ea/jobs";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { captureJourneyEvidence } from "./evidence.ts";
import { expectPath, newEmail, signUpAndVerify, test } from "./helpers.ts";

// Student home (M6-04). A new account sees the headline, the next step and
// «Empieza aquí»; with the fictitious scenario of seed:demo (M6-03b) it sees
// the destination tabs, the credit balance, the matrix and the evidence,
// which opens in a bottom sheet on a phone. Every state is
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

test.describe("student home, first visit (M6-04, M6-12)", () => {
  test("a new account sees «Construye tu perfil» with a single primary action, in light and dark", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpAndVerify(page, newEmail());

    await expect(
      page.getByRole("heading", {
        name: "Construye tu perfil",
        level: 1,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Cuéntanos qué estudias y cuándo quieres irte para poder elegir tus asignaturas.",
      ),
    ).toBeVisible();
    await expect(page.getByText("Desde tu última visita")).toHaveCount(0);

    const cta = page.getByRole("link", { name: "Completar mi perfil" });
    await expect(cta).toHaveCount(1);
    await expect(cta).toHaveAttribute("href", "/estudiante/contexto");

    const route = page.getByRole("complementary", { name: "Tu recorrido" });
    const steps = route.getByRole("listitem");
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(0)).toHaveAttribute("aria-current", "step");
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
    await expect(cta).toBeVisible();
    await expectNoAxeViolations(page);

    await cta.click();
    await expectPath(page, "/estudiante/contexto");
  });

  test("on a phone the route follows the headline", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signUpAndVerify(page, newEmail());

    const headline = page.getByRole("heading", {
      name: "Construye tu perfil",
      level: 1,
    });
    const route = page.getByRole("complementary", { name: "Tu recorrido" });
    await expect(headline).toBeVisible();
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

    test("the full demo institution code fits in the profile link", async ({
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
      const profile = panel.getByRole("link", { name: /Tu perfil/i });
      await panel
        .getByRole("link", { name: "erasmust, ir al inicio" })
        .press("Tab");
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
      const { run } = await seedDemo(email);
      if (loading) await page.clock.pauseAt(Date.now());
      await page.goto("/estudiante");
      const placeholder = page.getByText("Cargando tu inicio…");
      if (loading) await expect(placeholder).toBeVisible();
      else await expect(page.locator("main h1")).toBeVisible();

      const open = page.getByRole("button", { name: "Abrir menú" });
      await open.press("Enter");
      const panel = page.getByRole("dialog", { name: "Principal" });
      await expect(
        panel.getByRole("link", { name: /Tu perfil/i }),
      ).toContainText(`DEMO-ORIG-${run}`);
      const last = panel.getByRole("link", { name: "Seguridad de la cuenta" });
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
        { width: 844, height: 390 },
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
  test("destinations, balance, matrix, evidence, deadlines and proposal work with the keyboard, in light and dark", async ({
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
    await expect(stages.nth(3)).toContainText("Segundo semestre");
    const todo = page.getByRole("region", { name: "Te toca" });
    await expect(
      todo.getByRole("link", { name: /^Revisa Redes I/ }),
    ).toBeVisible();

    const matrix = page.getByRole("table", {
      name: "Tus asignaturas en cada destino",
    });
    await expect(matrix).toBeVisible();
    const evidence = page.getByRole("complementary", {
      name: "Redes I frente a Reti di Calcolatori",
    });
    await expect(evidence.getByText("Dudas para coordinación")).toBeVisible();
    await expect(evidence.getByText("Normas de tu centro")).toBeVisible();

    // Block 5: sourced deadlines, the proposal in focus and the fixed notice.
    const deadlines = page.getByRole("region", { name: "Próximas fechas" });
    await expect(deadlines.getByText("Learning Agreement")).toBeVisible();
    await deadlines.getByText("Fuente", { exact: true }).click();
    await expect(
      deadlines.getByRole("link", { name: /^Abrir la fuente/ }),
    ).toBeVisible();
    const proposal = page.getByRole("region", { name: "Tu propuesta" });
    await expect(
      proposal.getByText("Cambios sin guardar como versión"),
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

    // Arrows move between cells, Enter opens the evidence, Escape goes back.
    await matrix.locator('[data-cell][aria-current="true"]').focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    const heading = page.locator("#evidencia");
    await expect(heading).toHaveAccessibleName(
      "Redes I frente a Computer Communications and Networks",
    );
    await expect(heading).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(
      matrix.getByRole("link", { name: /^Redes I en Brno/ }),
    ).toBeFocused();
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
    await expect(matrix).toBeVisible();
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
    await expect(page.locator("#evidencia")).toBeVisible();
    expect(await settled()).toEqual([]);

    await page
      .getByRole("table", { name: "Tus asignaturas en cada destino" })
      .getByRole("link", { name: /^Sistemas Operativos en Bolonia/ })
      .click();
    await expect(page.locator("#evidencia")).toHaveAccessibleName(
      "Sistemas Operativos frente a Sistemi Operativi",
    );
    await expect.poll(settled).toEqual(["1"]);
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
    const matrix = page.getByRole("table", {
      name: "Tus asignaturas en cada destino",
    });
    // The analysis read the guide of this course and found nothing.
    const software = matrix.getByRole("link", {
      name: /^Ingeniería del Software en Bolonia/,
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
    await expect(
      matrix.getByRole("link", { name: /^Redes I en Bolonia/ }),
    ).toContainText("Resultado anterior");
    // Still running, but asked for the other selection.
    const running = matrix.getByRole("link", { name: /^Redes I en Łódź/ });
    await expect(running).toContainText("Sin analizar");
    await expect(running).not.toContainText("Analizando");
    await expect(matrix).not.toContainText(
      /Recomendada|Condicional|Sin candidata/,
    );
    await expect(
      page.getByRole("list", { name: "Tus asignaturas en Bolonia" }),
    ).not.toContainText(/Recomendada|Condicional|Sin candidata/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "vuelve a analizar con tus asignaturas de hoy",
    );
    const evidence = page.getByRole("complementary", {
      name: / en Bolonia \(demostración\)$/,
    });
    await expect(evidence).toContainText("es anterior a tu selección actual");
    await expect(
      evidence.getByRole("link", { name: "Abrir en el motor" }),
    ).toHaveAttribute("href", /\/estudiante\/analisis\/.+/);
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
    await other.getByRole("button", { name: "Cerrar la evidencia" }).click();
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

    // «Abrir en el motor» opens the Motor on the block of the cell.
    const evidence = page.getByRole("complementary", {
      name: "Redes I frente a Reti di Calcolatori",
    });
    await evidence.getByRole("link", { name: "Abrir en el motor" }).click();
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
      palette.getByRole("option", { name: /^Bloque 3: Sistemas Operativos/ }),
    ).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(
      detail.getByRole("heading", { level: 2, name: /^Sistemas Operativos/ }),
    ).toBeFocused();

    // On a phone the chosen block opens in the same bottom sheet as the home.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    const rows = page.locator("a[data-block-row]");
    await expect(rows).toHaveCount(4);
    await rows.filter({ hasText: "Ingeniería del Software" }).click();
    const sheet = page.getByRole("dialog", {
      name: "Ingeniería del Software en Bolonia (demostración)",
    });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText(
      "El motor no propone ninguna asignatura de Bolonia (demostración) con cita suficiente.",
    );
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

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

    const evidence = page.getByRole("complementary", {
      name: "Redes I frente a Reti di Calcolatori",
    });
    const proposal = page.getByRole("region", { name: "Tu propuesta" });
    await expect(
      proposal
        .getByRole("list", { name: "Versiones guardadas" })
        .getByRole("listitem"),
    ).toHaveCount(1);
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
    await expect(
      proposal
        .getByRole("list", { name: "Versiones guardadas" })
        .getByRole("listitem"),
    ).toHaveCount(1);
    await expect(
      proposal.getByText("Cambios sin guardar como versión"),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    // Brno's guide changed: its blocks are reviewed in the engine first.
    await page
      .getByRole("navigation", { name: "Destino en foco" })
      .getByRole("link", { name: /^Brno \(demostración\)/ })
      .click();
    await expect(page.locator("[data-home-pending]")).toHaveCount(0);
    await expect(page.locator("#evidencia")).toHaveAccessibleName(/frente a/);
    await expect(
      page.getByRole("button", { name: /Añadir|Crear propuesta/ }),
    ).toHaveCount(0);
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
    const heading = page.locator("#evidencia");
    await expect(heading).toHaveAccessibleName(/^Sistemas Operativos frente a/);
    await expect(heading).toBeFocused();
    await expect(
      page
        .getByRole("navigation", { name: "Destino en foco" })
        .getByRole("link", { name: /^Brno \(demostración\)/ }),
    ).toHaveAttribute("aria-current", "true");

    // The home also offers its actions: the draft of the destination in focus.
    await page.keyboard.press("ControlOrMeta+k");
    await input.fill("borrador");
    await expect(palette.getByRole("option")).toHaveCount(0);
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

  test("«Desde tu última visita» tells what changed since the previous visit (M6-08)", async ({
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
    const line = page
      .locator("p")
      .filter({ hasText: "Desde tu última visita" });
    await expect(
      line.getByRole("link", {
        name: "una guía de Brno (demostración) ha cambiado",
      }),
    ).toHaveAttribute("href", /^\/estudiante\/analisis\//);
    await expect(
      line.getByRole("link", {
        name: "Bolonia (demostración) ya está analizado",
      }),
    ).toBeVisible();
    // The Learning Agreement was already within two weeks two days ago.
    await expect(line).not.toContainText("Learning Agreement");
    await expectNoAxeViolations(page);

    // Within the same visit the line stays.
    await page.reload();
    await expect(line).toContainText(
      "Bolonia (demostración) ya está analizado",
    );
  });
});
