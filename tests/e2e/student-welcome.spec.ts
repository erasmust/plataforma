import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { associatePlanCourse } from "@ea/catalog";
import { closeDb } from "@ea/db";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { captureJourneyEvidence } from "./evidence.ts";
import {
  chooseWelcomeUniversity,
  expectPath,
  findWelcomeUniversity,
  newEmail,
  signIn,
  signUpAndVerify,
  test,
  waitForAnimations,
} from "./helpers.ts";
import {
  ACTOR_TEAM,
  REGISTRY_URL,
  saveRecord,
  seedPublishedCourse,
} from "./student-catalog-seed.ts";

const PROFILE_API = "/api/estudiante/contexto";
const COURSES_API = "/api/estudiante/asignaturas";

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
] as const;

let sql: pg.Pool;
let suffix: string;
let institutionId: string;
let degreeId: string;
let otherDegreeId: string;
let studyPlanId: string;
let courseIds: string[];

const COURSES = [
  { title: "Redes ficticias", credits: "6 ECTS" },
  { title: "Taller ficticio", credits: "4.5 ECTS" },
  { title: "Seminario ficticio", credits: "3 CFU" },
];

test.beforeAll(async () => {
  sql = new pg.Pool({
    connectionString:
      process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL,
  });
  suffix = randomUUID().slice(0, 6);
  institutionId = await saveRecord("institution", {
    code: `WE-${suffix}`,
    name: `Universidad Bienvenida ${suffix}`,
    country: "ES",
    website: REGISTRY_URL,
  });
  await saveRecord("institution", {
    code: `WN-${suffix}`,
    name: `Universidad Sin Grados ${suffix}`,
    country: "ES",
    website: REGISTRY_URL,
  });
  // A second university, so the welcome asks for it, also on its own.
  const neighbourId = await saveRecord("institution", {
    code: `WV-${suffix}`,
    name: `Universidad Vecina ${suffix}`,
    country: "ES",
    website: REGISTRY_URL,
  });
  await saveRecord("degree", {
    institutionId: neighbourId,
    centreId: null,
    name: `Grado Vecino ${suffix}`,
    level: "grado",
  });
  const degree = (name: string) =>
    saveRecord("degree", {
      institutionId,
      centreId: null,
      name: `${name} ${suffix}`,
      level: "grado",
    });
  degreeId = await degree("Grado Con Asignaturas");
  otherDegreeId = await degree("Grado Sin Asignaturas");
  studyPlanId = await saveRecord("studyPlan", {
    degreeId,
    code: `P-${suffix}`,
    validFrom: "2024-09-01",
    validUntil: null,
    previousId: null,
  });
  courseIds = [];
  for (const [index, input] of COURSES.entries()) {
    const course = await seedPublishedCourse(sql, {
      ...input,
      institutionId,
      code: `W${index}-${suffix}`,
    });
    courseIds.push(course.id);
    await associatePlanCourse(
      { studyPlanId, courseId: course.id, yearOfStudy: 3 },
      ACTOR_TEAM,
    );
  }
});

test.afterAll(async () => {
  await sql.end();
  await closeDb();
});

const title = (page: Page, name: string) =>
  page.getByRole("heading", { name, level: 1 });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const ticket = (page: Page) =>
  page.getByRole("complementary", { name: "Resumen de tu movilidad" });
const course = (page: Page, index: number) =>
  page.getByRole("checkbox", { name: new RegExp(`W${index}-${suffix}`) });

async function chooseStudies(page: Page, degree = "Grado Con Asignaturas") {
  await chooseWelcomeUniversity(page, `Universidad Bienvenida ${suffix}`);
  await button(page, "Continuar").click();
  await page
    .getByRole("radio", { name: new RegExp(`${degree} ${suffix}`) })
    .check();
  await button(page, "Continuar").click();
  await expect(title(page, "¿Cuándo te ves fuera?")).toBeFocused();
}

const chooseNeighbour = async (page: Page) =>
  (await findWelcomeUniversity(page, `Universidad Vecina ${suffix}`)).click();

async function storedProfile(page: Page) {
  const response = await page.request.get(PROFILE_API);
  expect(response.status()).toBe(200);
  return (
    (await response.json()) as { context: Record<string, unknown> | null }
  ).context;
}

/** What this tab, or this browser, keeps. */
const kept = (page: Page, storage: "localStorage" | "sessionStorage") =>
  page.evaluate((name) => JSON.stringify({ ...window[name] }), storage);

/** Axe, no sideways scroll and 44 px targets, in both themes. */
async function checkScreen(page: Page) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await waitForAnimations(page);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      violations.map((v) => ({
        id: v.id,
        nodes: v.nodes.map((n) => n.target.join(" ")),
      })),
      colorScheme,
    ).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
  const small = await page
    .locator("main form")
    .locator("label:has(input), button, select, summary")
    .evaluateAll((nodes) =>
      nodes
        .map((node) => ({
          text: node.textContent,
          height: node.getBoundingClientRect().height,
        }))
        .filter(({ height }) => height > 0 && height < 44),
    );
  expect(small).toEqual([]);
}

for (const { name, ...viewport } of VIEWPORTS) {
  test.describe(`student welcome on a ${name} (M6-26)`, () => {
    test.use({ viewport });

    test("a new account answers three steps from Inicio, goes back without losing them and lands with its profile saved", async ({
      page,
    }, testInfo) => {
      await signUpAndVerify(page, newEmail());
      await expect(title(page, "¿Dónde estudias?")).toBeVisible();
      await expect(page.getByText("Paso 1 de 3")).toBeVisible();
      // Without the menu, but never without a way out.
      const menu = page.getByRole("navigation", {
        name: name === "phone" ? "Secciones" : "Principal",
      });
      await expect(menu).toHaveCount(0);
      const main = page.getByRole("main");
      await expect(
        main.getByRole("link", { name: "erasmust, ir a la portada" }),
      ).toHaveAttribute("href", "/");
      await expect(main.getByRole("link", { name: "Ajustes" })).toHaveAttribute(
        "href",
        "/cuenta/seguridad",
      );
      await expect(
        main.getByRole("button", { name: "Cerrar sesión" }),
      ).toBeVisible();
      await expect(
        page.getByText("Tus datos académicos mínimos"),
      ).toBeVisible();
      // Only universities where there is a degree to choose.
      await expect(
        page.getByRole("radio", { name: /Universidad Sin Grados/ }),
      ).toHaveCount(0);
      await expect(
        page
          .locator("main")
          .getByRole("link", { name: "Explorar el catálogo" }),
      ).toHaveAttribute("href", "/catalogo");
      await checkScreen(page);

      await chooseStudies(page);
      await expect(page.getByText("Paso 2 de 3")).toBeVisible();
      await expect(ticket(page)).toContainText(
        `Grado Con Asignaturas ${suffix}`,
      );
      await page.getByRole("radio", { name: "Primer semestre" }).check();
      await page.getByRole("radio", { name: "Otro curso" }).check();
      await page.getByLabel("¿Qué curso académico?").fill("2029-30");
      await page.getByRole("checkbox", { name: "Inglés" }).check();
      await expect(ticket(page)).toContainText("1.er semestre, 2029/30");
      await checkScreen(page);
      if (name === "desktop") {
        await captureJourneyEvidence(page, testInfo, "student-welcome-when");
      }

      // «Atrás» and the browser's own Back both keep every answer.
      await button(page, "Atrás").click();
      await expect(title(page, "¿Qué estudias?")).toBeFocused();
      await expect(
        page.getByRole("radio", { name: /Grado Con Asignaturas/ }),
      ).toBeChecked();
      await button(page, "Continuar").click();
      await expect(
        page.getByRole("radio", { name: "Primer semestre" }),
      ).toBeChecked();
      await button(page, "Continuar").click();

      await expect(title(page, "¿Qué quieres cursar fuera?")).toBeFocused();
      await expect(page.getByText("Paso 3 de 3")).toBeVisible();
      await course(page, 0).check();
      await course(page, 1).check();
      await expect(ticket(page)).toContainText(/Créditos10,5$/);
      // The guide is from another year: the row says it and links to it.
      await expect(
        page.getByText(`W0-${suffix} · 3.º curso · guía de 2026/27`),
      ).toBeVisible();
      await expect(
        page.getByRole("link", {
          name: /^Ver la guía de Redes ficticias, curso 2026\/27/,
        }),
      ).toHaveAttribute("href", /^https:\/\/example\.test\//);
      // Credits of another system stay apart.
      await course(page, 2).check();
      await expect(ticket(page)).toContainText("10,5 ECTS");
      await expect(ticket(page)).toContainText("3 CFU");
      await expect(ticket(page)).not.toContainText("13,5");
      await course(page, 2).uncheck();
      await checkScreen(page);

      await page.goBack();
      await expect(title(page, "¿Cuándo te ves fuera?")).toBeVisible();
      await expect(page.getByLabel("¿Qué curso académico?")).toHaveValue(
        "2029-30",
      );
      await page.goForward();
      await expect(course(page, 0)).toBeChecked();
      await expect(course(page, 1)).toBeChecked();

      // Until the end the answers are only in this tab: a reload keeps them.
      expect(await storedProfile(page)).toBeNull();
      expect(await kept(page, "localStorage")).not.toContain(degreeId);
      expect(await kept(page, "sessionStorage")).toContain(degreeId);
      await page.reload();
      await expect(title(page, "¿Qué quieres cursar fuera?")).toBeVisible();
      await expect(course(page, 0)).toBeChecked();
      await expect(course(page, 1)).toBeChecked();
      await expect(ticket(page)).toContainText("1.er semestre, 2029/30");

      // A failure keeps the answers and the same button saves them.
      let failures = 1;
      await page.route(`**${PROFILE_API}`, async (route) => {
        if (route.request().method() === "PUT" && failures-- > 0) {
          await route.fulfill({ status: 500, json: { error: "server_error" } });
          return;
        }
        await route.continue();
      });
      await button(page, "Terminar").click();
      const alert = page.locator("main").getByRole("alert");
      await expect(alert).toContainText("Tus respuestas siguen aquí");
      await expect(alert).toBeFocused();
      await expect(course(page, 0)).toBeChecked();

      await button(page, "Terminar").click();
      await expect(page).toHaveURL(/\/estudiante\?perfil=guardado$/);
      await expect(title(page, "Explora tus destinos")).toBeVisible();
      await expect(menu).toBeVisible();
      await expect(
        page.locator('main [role="status"][data-slot="alert"]'),
      ).toContainText("Hemos guardado tu perfil.");
      expect(await storedProfile(page)).toMatchObject({
        institutionId,
        degreeId,
        period: "S1",
        academicYear: "2029-30",
        languages: ["Inglés"],
        originCourseIds: [courseIds[0], courseIds[1]],
      });

      expect(await kept(page, "sessionStorage")).not.toContain(degreeId);
      expect(await kept(page, "localStorage")).not.toContain(degreeId);

      // The welcome is over: neither Back nor its address bring it again.
      await page.goBack();
      await expect(title(page, "Explora tus destinos")).toBeVisible();
      await page.goto("/estudiante/contexto?paso=cuando");
      await expect(title(page, "Mi perfil")).toBeVisible();
    });

    test("the courses can wait", async ({ page }) => {
      await signUpAndVerify(page, newEmail());
      await chooseStudies(page);
      await page.getByRole("radio", { name: "Curso completo" }).check();
      await button(page, "Continuar").click();
      await expect(course(page, 0)).toBeVisible();
      await button(page, "Lo haré luego").click();
      await expect(page).toHaveURL(/\/estudiante\?perfil=guardado$/);
      await expect(title(page, "Elige tus asignaturas")).toBeVisible();
      expect(await storedProfile(page)).toMatchObject({
        period: "anual",
        academicYear: null,
        languages: [],
        originCourseIds: [],
      });
    });

    test("a degree without published courses says so and still saves the profile", async ({
      page,
    }) => {
      await signUpAndVerify(page, newEmail());
      await chooseStudies(page, "Grado Sin Asignaturas");
      await page.getByRole("radio", { name: "Segundo semestre" }).check();
      await button(page, "Continuar").click();
      await expect(
        page.getByRole("heading", {
          name: "Todavía no hay asignaturas publicadas para tu grado",
        }),
      ).toBeVisible();
      await checkScreen(page);
      await button(page, "Lo haré luego").click();
      await expect(title(page, "Tu perfil está guardado")).toBeVisible();
    });
  });
}

test("the welcome works with the keyboard alone, without motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signUpAndVerify(page, newEmail());
  const search = page.getByRole("searchbox", { name: "Buscar universidad" });
  if (await search.isVisible()) await search.fill(`Bienvenida ${suffix}`);
  await page
    .getByRole("radio", {
      name: new RegExp(`Universidad Bienvenida ${suffix}`),
    })
    .focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await expect(title(page, "¿Qué estudias?")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(
    page.getByRole("radio", { name: /Grado Con Asignaturas/ }),
  ).toBeChecked();
  await page.keyboard.press("Enter");
  await expect(title(page, "¿Cuándo te ves fuera?")).toBeFocused();

  // Without a period it says what is missing and moves there.
  await button(page, "Continuar").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "Elige un semestre o el curso completo",
  );
  await expect(
    page.getByRole("radio", { name: "Primer semestre" }),
  ).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByRole("radio", { name: "Segundo semestre" }),
  ).toBeChecked();
  await page.keyboard.press("Enter");
  await expect(title(page, "¿Qué quieres cursar fuera?")).toBeFocused();
  await expect(course(page, 0)).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(button(page, "Terminar")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(title(page, "Explora tus destinos")).toBeVisible();
});

test("changing the degree drops the courses it does not have, and says it", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  await button(page, "Continuar").click();
  await course(page, 0).check();
  await button(page, "Atrás").click();
  await button(page, "Atrás").click();
  await page.getByRole("radio", { name: /Grado Sin Asignaturas/ }).check();
  await button(page, "Continuar").click();
  await button(page, "Continuar").click();
  await expect(page.getByText("Hemos quitado 1 asignatura")).toBeVisible();
  await button(page, "Lo haré luego").click();
  await expect(page).toHaveURL(/perfil=guardado$/);
  expect(await storedProfile(page)).toMatchObject({
    degreeId: otherDegreeId,
    originCourseIds: [],
  });
});

test("clearing answers is asked first, and cancelling keeps them", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  await button(page, "Continuar").click();
  await course(page, 0).check();
  await button(page, "Atrás").click();
  await button(page, "Atrás").click();
  await page.getByText("Añadir mi plan o año de acceso").click();
  await page
    .getByLabel("Plan de estudios (opcional)")
    .selectOption(studyPlanId);

  const degreeDialog = page.getByRole("dialog", {
    name: "Cambiar de titulación",
  });
  const chosen = page.getByRole("radio", { name: /Grado Con Asignaturas/ });
  await chosen.focus();
  await page.keyboard.press("ArrowDown");
  await expect(degreeDialog).toContainText(
    "Solo se conservarán las asignaturas que también estén en la nueva.",
  );
  await page.keyboard.press("Escape");
  await expect(degreeDialog).toBeHidden();
  await expect(chosen).toBeChecked();
  await expect(chosen).toBeFocused();
  await expect(page.getByLabel("Plan de estudios (opcional)")).toHaveValue(
    studyPlanId,
  );

  await button(page, "No es mi universidad").click();
  // The question is the university: the ticket waits for the answer.
  await expect(ticket(page)).not.toContainText(suffix);
  await expect(ticket(page)).toContainText("Tu universidad");
  const search = page.getByRole("searchbox", { name: "Buscar universidad" });
  if (await search.isVisible()) await search.fill(suffix);
  const dialog = page.getByRole("dialog", { name: "Cambiar de universidad" });
  const university = page.getByRole("radio", {
    name: new RegExp(`Universidad Bienvenida ${suffix}`),
  });
  await university.focus();
  await page.keyboard.press("ArrowDown");
  await expect(dialog).toContainText("la asignatura seleccionada");
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(university).toBeChecked();
  await expect(university).toBeFocused();
  await button(page, "Continuar").click();
  await expect(chosen).toBeChecked();

  await button(page, "No es mi universidad").click();
  await chooseNeighbour(page);
  await dialog.getByRole("button", { name: "Cambiar universidad" }).click();
  await button(page, "Continuar").click();
  await expect(title(page, "¿Es este tu grado?")).toBeVisible();
  await expect(ticket(page)).toContainText(`Grado Vecino ${suffix}`);
});

test("while the courses are not checked again, the ticket does not count them", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  await button(page, "Continuar").click();
  await course(page, 0).check();
  await button(page, "Atrás").click();
  await page.getByRole("radio", { name: "Otro curso" }).check();
  await page.getByLabel("¿Qué curso académico?").fill("2029-30");
  await expect(ticket(page)).toContainText("AsignaturasPor comprobar");
  await page.route(`**${COURSES_API}?**`, (route) => route.abort());
  await button(page, "Continuar").click();
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "No hemos podido cargar las asignaturas",
  );
  await expect(ticket(page)).toContainText("CréditosPor comprobar");
  // Saving now would leave the chosen course out: it says so before.
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "Si guardas ahora, tu perfil quedará sin la asignatura que habías elegido",
  );
  await expect(button(page, "Guardar sin asignaturas")).toBeEnabled();
  // The main button asks for them again: a failure never costs the choice.
  await expect(page.locator('main form button[type="submit"]')).toHaveText(
    "Volver a intentarlo",
  );
  // The longest button of the welcome also fits on a phone.
  const viewport = page.viewportSize();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page
        .locator("main form")
        .evaluate((form) => form.scrollWidth - form.clientWidth),
      `${width} px`,
    ).toBeLessThanOrEqual(0);
  }
  if (viewport) await page.setViewportSize(viewport);
  await expect(button(page, "Lo haré luego")).toHaveCount(0);

  // While they load again there is nothing to save yet.
  await page.unroute(`**${COURSES_API}?**`);
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(`**${COURSES_API}?**`, async (route) => {
    await held;
    await route.continue();
  });
  await button(page, "Volver a intentarlo").click();
  await expect(page.getByText("Buscando las asignaturas")).toBeVisible();
  await expect(page.locator('main form button[type="submit"]')).toBeDisabled();
  answer();
  // Nothing was lost: they count again with the catalogue.
  await expect(course(page, 0)).toBeChecked();
  await expect(ticket(page)).toContainText(/Asignaturas1Créditos6$/);
});

test("a long list grows with a button and stops at 60 courses", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  await page.route(`**${COURSES_API}?**`, (route) =>
    route.fulfill({
      json: {
        courses: Array.from({ length: 61 }, (_, index) => ({
          courseId: randomUUID(),
          editionId: randomUUID(),
          code: `L${index + 1}`,
          title: `Asignatura larga ${index + 1}`,
          yearOfStudy: null,
          character: null,
          academicYear: "2026-27",
          creditsValue: "6",
          creditsSystem: "ECTS",
          periodRaw: null,
          periodNormalized: "desconocido",
          languages: [],
          sourceUrl: null,
          capturedAt: null,
        })),
      },
    }),
  );
  await button(page, "Continuar").click();
  const rows = page.locator("main").getByRole("checkbox");
  await expect(rows).toHaveCount(6);
  await page.getByRole("button", { name: "Ver más (6 de 61)" }).click();
  await expect(rows).toHaveCount(18);
  await expect(rows.nth(6)).toBeFocused();
  const more = page.getByRole("button", { name: /^Ver más/ });
  while (await more.isVisible()) await more.click();
  await expect(rows).toHaveCount(61);
  for (let index = 0; index < 60; index++) await rows.nth(index).check();
  await expect(
    page.getByText("Has llegado al máximo de 60 asignaturas."),
  ).toBeVisible();
  await expect(rows.nth(60)).toBeDisabled();
  await checkScreen(page);
  await rows.nth(0).uncheck();
  await expect(rows.nth(60)).toBeEnabled();
});

test("an address cannot claim that a profile was deleted", async ({ page }) => {
  await signUpAndVerify(page, newEmail());
  await page.goto("/estudiante?perfil=borrado");
  await expect(title(page, "¿Dónde estudias?")).toBeVisible();
  await expect(page.getByText("Hemos borrado tu perfil.")).toHaveCount(0);
});

test("courses that do not load can be asked again", async ({ page }) => {
  await signUpAndVerify(page, newEmail());
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  let failures = 1;
  await page.route(`**${COURSES_API}?**`, async (route) => {
    if (failures-- > 0) await route.abort();
    else await route.continue();
  });
  await button(page, "Continuar").click();
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "No hemos podido cargar las asignaturas",
  );
  await button(page, "Volver a intentarlo").click();
  await expect(course(page, 0)).toBeVisible();
});

test("no click meant to ask for the courses again saves without them", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  let saves = 0;
  await page.route(`**${PROFILE_API}`, async (route) => {
    if (route.request().method() === "PUT") saves++;
    await route.continue();
  });
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  let asked = 0;
  await page.route(`**${COURSES_API}?**`, async (route) => {
    if (asked++ === 0) return route.abort();
    await held;
    await route.continue();
  });
  await button(page, "Continuar").click();
  const submit = page.locator('main form button[type="submit"]');
  await expect(submit).toHaveText("Volver a intentarlo");
  // Nothing is chosen: the same button would answer «Lo haré luego» next.
  await submit.dblclick();
  await expect(page.getByText("Buscando las asignaturas")).toBeVisible();
  // Someone who loses patience, with the mouse or the keyboard.
  await page.waitForTimeout(1_000);
  await submit.click({ force: true });
  await submit.press("Enter");
  answer();
  await expect(course(page, 0)).toBeVisible();
  await submit.press("Enter");
  expect(saves).toBe(0);
  await expect(page).toHaveURL(/paso=asignaturas$/);
  // Once they can be read, leaving them for later is an answer again.
  await button(page, "Lo haré luego").click();
  await expect(page).toHaveURL(/perfil=guardado$/);
  expect(saves).toBe(1);
});

test("a profile created in another tab is not overwritten", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  await button(page, "Continuar").click();
  const other = await page.request.put(PROFILE_API, {
    data: {
      institutionId,
      degreeId: otherDegreeId,
      studyPlanId: null,
      planCohortId: null,
      academicYear: null,
      period: "S2",
      languages: [],
      originCourseIds: [],
    },
  });
  expect(other.status()).toBe(201);
  await button(page, "Lo haré luego").click();
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "cambiaron en otra pestaña",
  );
  expect(await storedProfile(page)).toMatchObject({
    degreeId: otherDegreeId,
    period: "S2",
  });
  await button(page, "Recargar datos").click();
  await expect(title(page, "Tu perfil está guardado")).toBeVisible();
});

test("the answers of the welcome go with the session", async ({ page }) => {
  await signUpAndVerify(page, newEmail());
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Segundo semestre" }).check();
  await page.reload();
  await expect(title(page, "¿Cuándo te ves fuera?")).toBeVisible();
  await expect(
    page.getByRole("radio", { name: "Segundo semestre" }),
  ).toBeChecked();
  expect(await kept(page, "sessionStorage")).toContain(degreeId);

  // Also from the plain address of the home, and Back is not undone.
  await page.goto("/estudiante");
  await expect(title(page, "¿Cuándo te ves fuera?")).toBeVisible();
  await expect(
    page.getByRole("radio", { name: "Segundo semestre" }),
  ).toBeChecked();
  await page.goto("/estudiante?paso=titulacion");
  await expect(title(page, "¿Cuándo te ves fuera?")).toHaveCount(0);

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expectPath(page, "/entrar");
  expect(await kept(page, "sessionStorage")).not.toContain(degreeId);
  await signUpAndVerify(page, newEmail());
  await page.goto("/estudiante?paso=cuando");
  await expect(title(page, "¿Dónde estudias?")).toBeVisible();
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
});

test("other addresses are not taken over by the welcome", async ({ page }) => {
  await signUpAndVerify(page, newEmail());
  // An address cannot skip the questions.
  await page.goto("/estudiante?paso=asignaturas");
  await expect(title(page, "¿Dónde estudias?")).toBeVisible();
  await expect(page).toHaveURL(/\?paso=universidad$/);
  await chooseWelcomeUniversity(page, `Universidad Bienvenida ${suffix}`);
  await expect(title(page, "¿Dónde estudias?")).toBeVisible();
  await page.goto("/estudiante/contexto");
  await expect(title(page, "¿Dónde estudias?")).toBeVisible();
  for (const path of ["/estudiante/asignaturas", "/catalogo"]) {
    await page.goto(path);
    await expectPath(page, path);
    await expect(title(page, "¿Dónde estudias?")).toHaveCount(0);
  }
});

test("the courses of the welcome need a student and coherent studies", async ({
  page,
}) => {
  const query = (values: Record<string, string>) =>
    `${COURSES_API}?${new URLSearchParams(values)}`;
  const valid = { institutionId, degreeId };
  expect((await page.request.get(query(valid))).status()).toBe(401);

  const email = newEmail();
  await signUpAndVerify(page, email);
  const response = await page.request.get(query(valid));
  expect(response.status()).toBe(200);
  const { courses } = (await response.json()) as {
    courses: { courseId: string }[];
  };
  expect(courses.map((entry) => entry.courseId).sort()).toEqual(
    [...courseIds].sort(),
  );
  for (const [values, error] of [
    [{ institutionId, degreeId: "x" }, "invalid"],
    [{ ...valid, academicYear: "2029-31" }, "invalid"],
    [{ ...valid, institutionId: randomUUID() }, "reference"],
    [{ ...valid, studyPlanId: randomUUID() }, "reference"],
  ] as const) {
    const rejected = await page.request.get(query(values));
    expect(rejected.status()).toBe(400);
    expect(await rejected.json()).toEqual({ error });
  }

  // Without the student role there is no access, even with a session.
  await sql.query(
    `UPDATE identity.membership SET revoked_at = now()
     WHERE user_id = (SELECT id FROM identity."user" WHERE email = $1)`,
    [email],
  );
  expect((await page.request.get(query(valid))).status()).toBe(403);
});

test("a second click on «Continuar» does not answer the next screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await signUpAndVerify(page, newEmail());
  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT") saves.push(request.url());
  });
  // Two separate clicks: `dblclick()` is too quick to reach the next screen.
  const clickTwice = async (wait: number) => {
    const target = button(page, "Continuar");
    await target.click({ trial: true });
    const box = await target.boundingBox();
    if (!box) throw new Error("«Continuar» is not on screen");
    const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
    await page.mouse.click(...at);
    await page.waitForTimeout(wait);
    await page.mouse.click(...at);
    // Long enough for a wrong answer to show.
    await page.waitForTimeout(1000);
  };
  for (const wait of [60, 200, 450]) {
    // By its own address: the plain one goes on where the student was.
    await page.goto("/estudiante?paso=universidad");
    await page.waitForLoadState("networkidle");
    await chooseNeighbour(page);
    await clickTwice(wait);
    await expect(title(page, "¿Es este tu grado?")).toBeVisible();
  }
  await button(page, "Sí, es el mío").click();
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  for (const wait of [60, 200, 450]) {
    await clickTwice(wait);
    await expect(title(page, "¿Qué quieres cursar fuera?")).toBeVisible();
    expect(saves).toEqual([]);
    await button(page, "Atrás").click();
  }
  expect(await storedProfile(page)).toBeNull();

  // The keyboard never waits, and neither does a click a moment later.
  await button(page, "Continuar").focus();
  await page.keyboard.press("Enter");
  await expect(title(page, "¿Qué quieres cursar fuera?")).toBeFocused();
  await button(page, "Lo haré luego").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/perfil=guardado$/);
  expect(saves).toHaveLength(1);
});

test("insisting while the courses load does not save the profile without them", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await signUpAndVerify(page, newEmail());
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  await button(page, "Continuar").click();
  await course(page, 0).check();
  await button(page, "Atrás").click();
  await page.getByRole("radio", { name: "Otro curso" }).check();
  await page.getByLabel("¿Qué curso académico?").fill("2029-30");
  let fail = () => {};
  const held = new Promise<void>((resolve) => {
    fail = resolve;
  });
  await page.route(`**${COURSES_API}?**`, async (route) => {
    await held;
    await route.abort();
  });
  await button(page, "Continuar").click();
  const submit = page.locator('main form button[type="submit"]');
  await expect(submit).toBeDisabled();
  // The wait of the new screen is over: only the one of the list protects.
  await page.waitForTimeout(800);
  fail();
  await expect(submit).toBeEnabled();
  const box = await submit.boundingBox();
  if (!box) throw new Error("The button is not on screen");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(1000);
  await expect(title(page, "¿Qué quieres cursar fuera?")).toBeVisible();
  expect(await storedProfile(page)).toBeNull();

  // Once it can be read, the button answers.
  await button(page, "Guardar sin asignaturas").click();
  await expect(page).toHaveURL(/perfil=guardado$/);
});

test("nothing is cut on a 320 px phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await signUpAndVerify(page, newEmail());
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Segundo semestre" }).check();
  await checkScreen(page);
  const cut = await page
    .locator('label:has(input[name="period"])')
    .evaluateAll((cards) =>
      cards
        .filter((card) => card.scrollWidth > card.clientWidth)
        .map((card) => card.textContent),
    );
  expect(cut).toEqual([]);
  // No word of the ticket is split between two lines.
  const split = await ticket(page).evaluate((root) => {
    const words: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of (node.textContent ?? "").matchAll(/\p{L}+/gu)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        if (range.getClientRects().length > 1) words.push(match[0]);
      }
    }
    return words;
  });
  expect(split).toEqual([]);
});

test("a session that ends before saving says how to go on and keeps the answers", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  await button(page, "Continuar").click();
  await course(page, 0).check();
  await page.context().clearCookies();
  await button(page, "Terminar").click();
  const notice = page.getByRole("dialog", { name: "Tu sesión ha terminado" });
  const link = notice.getByRole("link", { name: "Entrar en otra pestaña" });
  const [other] = await Promise.all([page.waitForEvent("popup"), link.click()]);
  await signIn(other, email);
  await expectPath(other, "/estudiante");
  await other.close();
  await notice.getByRole("button", { name: "Ya he entrado" }).click();
  await expect(notice).toHaveCount(0);
  await button(page, "Terminar").click();
  await expect(page).toHaveURL(/perfil=guardado$/);
  expect(await storedProfile(page)).toMatchObject({
    degreeId,
    originCourseIds: [courseIds[0]],
  });
});

test("courses asked for without a session can be asked again once back", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  const cookies = await page.context().cookies();
  await page.context().clearCookies();
  await button(page, "Continuar").click();
  const notice = page.getByRole("dialog", { name: "Tu sesión ha terminado" });
  await expect(notice).toBeVisible();
  await page.context().addCookies(cookies);
  await notice.getByRole("button", { name: "Ya he entrado" }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "No hemos podido cargar las asignaturas",
  );
  await button(page, "Volver a intentarlo").click();
  await expect(course(page, 0)).toBeVisible();
});

test("an answer cannot be sent before the page is ready", async ({ page }) => {
  await signUpAndVerify(page, newEmail());
  let load = () => {};
  const held = new Promise<void>((resolve) => {
    load = resolve;
  });
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/estudiante", { waitUntil: "commit" });
  await expect(title(page, "¿Dónde estudias?")).toBeVisible();
  await expect(button(page, "Continuar")).toBeDisabled();
  load();
  await expect(button(page, "Continuar")).toBeEnabled();
  await expect(page).toHaveURL(/\/estudiante$/);
});

test("each question is announced once, and an old selection is not", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  await expect(
    page.getByRole("group", { name: "¿Dónde estudias?" }),
  ).toHaveCount(1);
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  await button(page, "Continuar").click();
  await course(page, 0).check();
  const live = page.locator('main form > p[role="status"]');
  await expect(live).toHaveText("1 asignatura, 6 ECTS");
  await button(page, "Atrás").click();
  await expect(title(page, "¿Cuándo te ves fuera?")).toBeFocused();
  await expect(live).toBeEmpty();
});

test("more courses than the maximum, added up from two answers, are not sent", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  await chooseStudies(page);
  await page.getByRole("radio", { name: "Primer semestre" }).check();
  const offered = Array.from({ length: 62 }, (_, index) => ({
    courseId: randomUUID(),
    editionId: randomUUID(),
    code: `M${index + 1}`,
    title: `Asignatura sumada ${index + 1}`,
    yearOfStudy: null,
    character: null,
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: null,
    periodNormalized: "desconocido",
    languages: [],
    sourceUrl: null,
    capturedAt: null,
  }));
  // The other year only offers the last two.
  await page.route(`**${COURSES_API}?**`, (route) =>
    route.fulfill({
      json: {
        courses: route.request().url().includes("academicYear=2029-30")
          ? offered.slice(60)
          : offered,
      },
    }),
  );
  const rows = page.locator("main").getByRole("checkbox");
  await button(page, "Continuar").click();
  await expect(rows).toHaveCount(6);
  const more = page.getByRole("button", { name: /^Ver más/ });
  while (await more.isVisible()) await more.click();
  for (let index = 0; index < 60; index++) await rows.nth(index).check();
  await button(page, "Atrás").click();
  await page.getByRole("radio", { name: "Otro curso" }).check();
  await page.getByLabel("¿Qué curso académico?").fill("2029-30");
  await button(page, "Continuar").click();
  await expect(rows).toHaveCount(2);
  await rows.nth(0).check();
  await rows.nth(1).check();
  await button(page, "Atrás").click();
  await page.getByRole("radio", { name: "Aún no lo sé" }).check();
  await button(page, "Continuar").click();
  await expect(ticket(page)).toContainText("Asignaturas62");

  await button(page, "Terminar").click();
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "Puedes elegir 60 asignaturas como máximo",
  );
  expect(await storedProfile(page)).toBeNull();
  await rows.nth(0).uncheck();
  await rows.nth(1).uncheck();
  await page.unroute(`**${COURSES_API}?**`);
  await page.route(`**${PROFILE_API}`, (route) =>
    route.fulfill({ status: 500, json: { error: "server_error" } }),
  );
  const sent = page.waitForRequest((request) => request.method() === "PUT");
  await button(page, "Terminar").click();
  expect((await sent).postDataJSON().originCourseIds).toHaveLength(60);
});
