import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import {
  associatePlanCourse,
  createCourseDraft,
  type FieldFragmentRefs,
  publishCourseEdition,
  resolveCourse,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import { containsForbiddenAcademicTerm } from "@ea/engine";
import { type EntryKind, saveEntry } from "@ea/institutions";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  recordCaptureReview,
  registerSource,
} from "@ea/sources";
import {
  expect,
  type Locator,
  type Page,
  type Request,
} from "@playwright/test";
import pg from "pg";
import {
  attachRandomAuthIp,
  expectPath,
  newEmail,
  signUpAndVerify,
  test,
} from "./helpers.ts";

const CONTEXT_PATH = "/estudiante/contexto";
const REGISTRY_URL = "https://example.test/i2-08-context-ui";
const ACTOR_TEAM = "synthetic-e2e-context-team";

const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-e2e-context",
  version: "1",
  format: "html",
  fields: {
    code: [{ labelPattern: /^Code$/ }],
    title: [{ selector: "h1" }],
    credits: [{ labelPattern: /^Credits$/ }],
    period: [{ labelPattern: /^Period$/ }],
    languages: [{ labelPattern: /^Language$/ }],
    contents: [{ selector: "#contents" }],
    learningOutcomes: [{ selector: "#outcomes" }],
  },
};

async function waitForSettledFocus(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve());
        });
      }),
  );
}

async function verifyDialogCancelRestoresFocus(
  page: Page,
  options: {
    dialogName: string;
    retainedRadio: Locator;
    rejectedRadio?: Locator;
    cancelKeys: readonly ("Enter" | "Escape")[];
    afterCancel?: () => Promise<void>;
  },
) {
  const dialog = page.getByRole("dialog", { name: options.dialogName });
  const cancelButton = dialog.getByRole("button", { name: "Cancelar" });

  await options.retainedRadio.focus();
  await expect(options.retainedRadio).toBeFocused();

  for (const key of options.cancelKeys) {
    await page.keyboard.press("ArrowDown");
    await expect(dialog).toBeVisible();
    await waitForSettledFocus(page);
    await expect(dialog).toBeVisible();
    if (key === "Enter") {
      await expect(cancelButton).toBeFocused();
    }
    await page.keyboard.press(key);
    await expect(dialog).toBeHidden();
    await waitForSettledFocus(page);
    await expect(options.retainedRadio).toBeChecked();
    await expect(options.retainedRadio).toBeFocused();
    if (options.rejectedRadio) {
      await expect(options.rejectedRadio).not.toBeFocused();
    }
    await options.afterCancel?.();
  }
}

async function verifyInlineDeleteKeyboardFocus(
  page: Page,
  options: { confirmDelete: boolean },
) {
  let deleteRequests = 0;
  const trackDeleteRequest = (request: Request) => {
    if (
      request.method() === "DELETE" &&
      new URL(request.url()).pathname.startsWith("/api/estudiante/contexto")
    ) {
      deleteRequests += 1;
    }
  };
  page.on("request", trackDeleteRequest);
  try {
    const deleteButton = page.getByRole("button", {
      name: "Borrar mi perfil",
    });
    const confirmDeleteButton = page.getByRole("button", {
      name: "Confirmar borrado",
    });
    const cancelDeleteButton = page.getByRole("button", {
      name: "Cancelar",
    });

    await deleteButton.focus();
    await expect(deleteButton).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(confirmDeleteButton).toBeVisible();
    await expect(cancelDeleteButton).toBeVisible();
    await waitForSettledFocus(page);
    await expect(cancelDeleteButton).toBeFocused();
    await expect(confirmDeleteButton).not.toBeFocused();
    expect(deleteRequests).toBe(0);

    await page.keyboard.press("Enter");
    await expect(confirmDeleteButton).toBeHidden();
    await waitForSettledFocus(page);
    await expect(deleteButton).toBeFocused();
    expect(deleteRequests).toBe(0);

    if (options.confirmDelete) {
      await page.keyboard.press("Enter");
      await expect(confirmDeleteButton).toBeVisible();
      await waitForSettledFocus(page);
      await expect(cancelDeleteButton).toBeFocused();
      expect(deleteRequests).toBe(0);

      await page.keyboard.press("Shift+Tab");
      await expect(confirmDeleteButton).toBeFocused();
      expect(deleteRequests).toBe(0);

      await page.keyboard.press("Enter");
      await expect(
        page.locator('main [role="status"][data-slot="alert"]'),
      ).toContainText("Hemos borrado tu perfil.");
      expect(deleteRequests).toBe(1);
    }
  } finally {
    page.off("request", trackDeleteRequest);
  }
}

async function fitsWidths(page: Page) {
  const original = page.viewportSize();
  for (const width of [320, 390, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      )
      .toBeLessThanOrEqual(0);
  }
  if (original) await page.setViewportSize(original);
}

async function checkAxe(page: Page) {
  // After a client navigation the title streams in with the page.
  await expect(page).toHaveTitle(/\S/);
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) =>
          animation.playState !== "running" ||
          animation.effect?.getTiming().iterations === Number.POSITIVE_INFINITY,
      ),
  );
  // axe measures only the uncovered part of a target: from the top, no row is
  // half hidden under the sticky bar.
  await page.evaluate(() => window.scrollTo(0, 0));
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.map((n) => n.target.join(" ")),
    })),
  ).toEqual([]);
}

async function save(kind: EntryKind, values: object): Promise<string> {
  const res = await saveEntry(
    kind,
    null,
    {
      ...values,
      sourceUrl: REGISTRY_URL,
      sourceQuote: "Cita institucional ficticia para pruebas I2-08 y M6-12.",
    },
    ACTOR_TEAM,
  );
  if (!res.ok) throw new Error(`Save failed: ${res.error}`);
  return res.id;
}

async function seedPublishedCourse(
  sql: pg.Pool,
  input: {
    institutionId: string;
    code: string;
    title: string;
  },
) {
  const source = await registerSource({
    institutionId: input.institutionId,
    url: `https://example.test/i2-08-guia/${randomUUID()}`,
    kind: "html",
    connector: profile.profileId,
  });
  const course = await resolveCourse(
    {
      institutionId: input.institutionId,
      code: input.code,
      title: input.title,
    },
    ACTOR_TEAM,
  );
  const captureId = randomUUID();
  await sql.query(
    `INSERT INTO sources.capture (id, source_id, source_url, status, content_type, file_key, captured_at)
     VALUES ($1, $2, $3, 'downloaded', 'text/html', $4, now())`,
    [captureId, source.id, source.url, `captures/${randomUUID()}`],
  );
  const bytes = Buffer.from(
    `<h1>${input.title}</h1><p>Code: ${input.code}</p><p>Credits: 6 ECTS</p>
     <p>Period: S1</p><p>Language: Español</p>
     <p id="contents">Contenidos sintéticos.</p><p id="outcomes">Resultados sintéticos.</p>`,
  );
  const extracted = await extractCapture({
    captureId,
    profile,
    files: {
      get: async () => bytes,
      put: async () => {
        throw new Error("Unexpected file write");
      },
      exists: async () => true,
    },
  });
  await recordCaptureReview({
    captureId,
    decision: "published",
    decidedBy: ACTOR_TEAM,
  });
  const refs: FieldFragmentRefs = {};
  for (const fragment of extracted.fragments) {
    if (fragment.field === "section") continue;
    const list = refs[fragment.field] ?? [];
    list.push(fragment.id);
    refs[fragment.field] = list;
  }
  const draft = await createCourseDraft(
    {
      courseId: course.id,
      academicYear: "2026-27",
      extractionId: extracted.extraction.id,
      fieldFragmentRefs: refs,
      periodNormalized: "S1",
    },
    ACTOR_TEAM,
  );
  await publishCourseEdition(draft.id, ACTOR_TEAM);
  return course;
}

test.describe("student profile onboarding and context UI (I2-08, M6-12)", () => {
  test("redirects unauthenticated visitors to sign-in", async ({ page }) => {
    await page.goto(CONTEXT_PATH);
    await expectPath(page, "/entrar");
  });

  test("completes step-by-step onboarding, error retry, course preservation, editing, deletion and student isolation", async ({
    page,
    browser,
  }) => {
    const dbUrl = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    if (!dbUrl) throw new Error("DATABASE_URL is required for E2E tests");
    const sql = new pg.Pool({ connectionString: dbUrl });

    try {
      const suffix = randomUUID().slice(0, 8);
      const uniAId = await save("institution", {
        code: `UNI-A-${suffix}`,
        name: `Universidad Alfa ${suffix}`,
        country: "ES",
        website: REGISTRY_URL,
      });
      const uniBId = await save("institution", {
        code: `UNI-B-${suffix}`,
        name: `Universidad Beta ${suffix}`,
        country: "ES",
        website: REGISTRY_URL,
      });
      for (let index = 1; index <= 7; index += 1) {
        await save("institution", {
          code: `UNI-X${index}-${suffix}`,
          name: `Universidad Extra ${index} ${suffix}`,
          country: "ES",
          website: REGISTRY_URL,
        });
      }
      const degreeA1Id = await save("degree", {
        institutionId: uniAId,
        centreId: null,
        name: `Grado Alfa Uno ${suffix}`,
        level: "grado",
      });
      const degreeA2Id = await save("degree", {
        institutionId: uniAId,
        centreId: null,
        name: `Grado Alfa Dos ${suffix}`,
        level: "grado",
      });
      await save("degree", {
        institutionId: uniBId,
        centreId: null,
        name: `Grado Beta Uno ${suffix}`,
        level: "grado",
      });
      const studyPlanId = await save("studyPlan", {
        degreeId: degreeA1Id,
        code: `PLAN-${suffix}`,
        validFrom: "2024-09-01",
        validUntil: null,
        previousId: null,
      });
      const cohortId = await save("planCohort", {
        degreeId: degreeA1Id,
        studyPlanId,
        academicYear: "2025-26",
      });
      const course = await seedPublishedCourse(sql, {
        institutionId: uniAId,
        code: `CTX-${suffix}`,
        title: `Sistemas Distribuidos ${suffix}`,
      });
      await associatePlanCourse(
        { studyPlanId, courseId: course.id, yearOfStudy: 3 },
        ACTOR_TEAM,
      );

      await page.setViewportSize({ width: 1440, height: 900 });
      const email = newEmail("ctx-student");
      await signUpAndVerify(page, email, "ContextoTest!2026");

      await page.goto("/estudiante");
      await expect(
        page.getByRole("heading", { name: "Construye tu perfil", level: 1 }),
      ).toBeVisible();
      await page.getByRole("link", { name: "Completar mi perfil" }).click();
      await expectPath(page, CONTEXT_PATH);

      const pageText = (await page.locator("main").textContent()) ?? "";
      expect(containsForbiddenAcademicTerm(pageText)).toBe(false);
      await checkAxe(page);

      // Step 1: University (validates empty submit, does not auto-advance).
      await expect(
        page.getByRole("heading", {
          name: "¿En qué universidad estudias?",
          level: 1,
        }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Continuar" }).click();
      await expect(page.locator("main").getByRole("alert")).toContainText(
        "Elige una opción para continuar.",
      );

      await page
        .getByRole("radio", { name: new RegExp(`Universidad Alfa ${suffix}`) })
        .check();
      // No auto-advance: heading stays on step 1 until user presses Continuar.
      await expect(
        page.getByRole("heading", {
          name: "¿En qué universidad estudias?",
          level: 1,
        }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Continuar" }).click();

      // Step 2: Degree filtered to Uni A only, with optional plan & cohort.
      await expect(
        page.getByRole("heading", {
          name: "¿Qué titulación estudias?",
          level: 1,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("radio", {
          name: new RegExp(`Grado Beta Uno ${suffix}`),
        }),
      ).toHaveCount(0);
      await page
        .getByRole("radio", { name: new RegExp(`Grado Alfa Uno ${suffix}`) })
        .check();

      await page
        .getByLabel("Plan de estudios (opcional)")
        .selectOption(studyPlanId);
      await page
        .getByLabel("Cohorte o año de acceso (opcional)")
        .selectOption(cohortId);

      // Switching degree via keyboard when plan/cohort exist asks for
      // confirmation; cancelling with Enter on Cancelar or Escape keeps them
      // and restores focus to the retained selected option.
      await verifyDialogCancelRestoresFocus(page, {
        dialogName: "Cambiar de titulación",
        retainedRadio: page.getByRole("radio", {
          name: new RegExp(`Grado Alfa Uno ${suffix}`),
        }),
        rejectedRadio: page.getByRole("radio", {
          name: new RegExp(`Grado Alfa Dos ${suffix}`),
        }),
        cancelKeys: ["Enter", "Escape"],
        afterCancel: async () => {
          await expect(
            page.getByLabel("Plan de estudios (opcional)"),
          ).toHaveValue(studyPlanId);
          await expect(
            page.getByLabel("Cohorte o año de acceso (opcional)"),
          ).toHaveValue(cohortId);
        },
      });

      await page.getByRole("button", { name: "Continuar" }).click();

      // Step 3: Academic year (optional, supports future years via «Otro curso»).
      await expect(
        page.getByRole("heading", {
          name: "¿En qué curso te gustaría irte?",
          level: 1,
        }),
      ).toBeVisible();
      await page.getByRole("radio", { name: "Otro curso" }).check();
      await page.getByLabel("¿Qué curso académico?").fill("2029-31");
      await page.getByRole("button", { name: "Continuar" }).click();
      await expect(page.locator("main").getByRole("alert")).toContainText(
        "AAAA-AA",
      );
      await page.getByLabel("¿Qué curso académico?").fill("2029-30");
      await page.getByRole("button", { name: "Continuar" }).click();

      // Step 4: Period + test Back preserves Step 3 answer without loss.
      await expect(
        page.getByRole("heading", {
          name: "¿Cuánto tiempo te gustaría estar fuera?",
          level: 1,
        }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Atrás" }).click();
      await expect(page.getByLabel("¿Qué curso académico?")).toHaveValue(
        "2029-30",
      );
      await page.getByRole("button", { name: "Continuar" }).click();
      await page.getByRole("radio", { name: /Segundo semestre/ }).check();
      await page.getByRole("button", { name: "Continuar" }).click();

      // Step 5: Languages + «Otro» validation.
      await expect(
        page.getByRole("heading", {
          name: "¿En qué idiomas puedes cursar asignaturas?",
          level: 1,
        }),
      ).toBeVisible();
      await page.getByRole("checkbox", { name: "Inglés", exact: true }).check();
      await page.getByRole("checkbox", { name: "Otro", exact: true }).check();
      await page.getByRole("button", { name: "Ver resumen" }).click();
      await expect(page.locator("main").getByRole("alert")).toContainText(
        "Escribe el idioma o desmarca «Otro».",
      );
      await page.getByLabel("¿Qué otro idioma?").fill("Polaco");
      await page.getByRole("button", { name: "Ver resumen" }).click();

      // Summary screen («Revisa tu perfil»).
      await expect(
        page.getByRole("heading", { name: "Revisa tu perfil", level: 1 }),
      ).toBeVisible();
      await expect(page.locator("main")).toContainText(
        `Universidad Alfa ${suffix}`,
      );
      await expect(page.locator("main")).toContainText(
        `Grado Alfa Uno ${suffix}`,
      );
      await expect(page.locator("main")).toContainText(`Plan PLAN-${suffix}`);
      await expect(page.locator("main")).toContainText("Cohorte 2025/26");
      await expect(page.locator("main")).toContainText("2029/30");
      await expect(page.locator("main")).toContainText("Segundo semestre");
      await expect(page.locator("main")).toContainText("Inglés, Polaco");
      await checkAxe(page);

      // Edit university from summary -> cancel change via Escape and Enter on
      // Cancelar keeps answers intact and returns focus to the retained radio.
      await page.getByRole("button", { name: "Editar Universidad" }).click();
      const universityAlfaRadio = page.getByRole("radio", {
        name: new RegExp(`Universidad Alfa ${suffix}`),
      });
      await verifyDialogCancelRestoresFocus(page, {
        dialogName: "Cambiar de universidad",
        retainedRadio: universityAlfaRadio,
        cancelKeys: ["Escape", "Enter"],
      });

      // When the selected university is filtered out, cancelling with Escape
      // restores focus to the filter input and keeps its query and selection.
      const institutionFilter = page.getByLabel("Buscar universidad");
      const universityDialog = page.getByRole("dialog", {
        name: "Cambiar de universidad",
      });
      const betaName = `Universidad Beta ${suffix}`;
      await institutionFilter.fill(betaName);
      await expect(universityAlfaRadio).toHaveCount(0);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Space");
      await expect(universityDialog).toBeVisible();
      await waitForSettledFocus(page);
      await page.keyboard.press("Escape");
      await expect(universityDialog).toBeHidden();
      await waitForSettledFocus(page);
      await expect(institutionFilter).toBeFocused();
      await expect(institutionFilter).toHaveValue(betaName);
      await institutionFilter.fill("");
      await expect(universityAlfaRadio).toBeChecked();

      await page.getByRole("button", { name: "Ver resumen" }).click();
      await expect(
        page.getByRole("heading", { name: "Revisa tu perfil", level: 1 }),
      ).toBeVisible();
      await expect(page.locator("main")).toContainText(
        `Grado Alfa Uno ${suffix}`,
      );
      await expect(page.locator("main")).toContainText(`Plan PLAN-${suffix}`);
      await expect(page.locator("main")).toContainText("Cohorte 2025/26");

      // A stale profile and a temporary failure must both keep the answers.
      const failures = [
        { status: 409, json: { error: "conflict" } },
        { status: 500, json: { error: "server_error" } },
      ];
      await page.route("**/api/estudiante/contexto", async (route) => {
        const failure = route.request().method() === "PUT" && failures.shift();
        if (failure) {
          await route.fulfill(failure);
          return;
        }
        await route.continue();
      });

      const reload = page.getByRole("button", { name: "Recargar datos" });
      await page.getByRole("button", { name: "Guardar perfil" }).click();
      await expect(page.locator("main").getByRole("alert")).toContainText(
        "Tu perfil o tu selección de asignaturas cambiaron en otra pestaña.",
      );
      await expect(reload).toBeVisible();
      await expect(page.locator("main")).toContainText("Inglés, Polaco");

      await page.getByRole("button", { name: "Guardar perfil" }).click();
      await expect(page.locator("main").getByRole("alert")).toContainText(
        "No hemos podido guardar tu perfil. Tus respuestas siguen aquí: inténtalo de nuevo.",
      );
      await expect(reload).toBeHidden();
      await expect(page.locator("main")).toContainText("Inglés, Polaco");

      await page.getByRole("button", { name: "Guardar perfil" }).click();
      await expect(page).toHaveURL(/\/estudiante\?perfil=guardado$/);
      // The catalogue of «Fuentes» opens the degree of the profile.
      const expectCatalogue = async (href: string) => {
        const tab = await page.context().newPage();
        await tab.goto("/estudiante/fuentes");
        await expect(
          tab
            .getByRole("navigation", { name: "Principal" })
            .getByRole("link", { name: "Catálogo" }),
        ).toHaveAttribute("href", href);
        await tab.close();
      };
      await expectCatalogue(`/catalogo/${uniAId}/${degreeA1Id}`);
      await expect(
        page.locator('main [role="status"][data-slot="alert"]'),
      ).toContainText("Hemos guardado tu perfil.");
      await expect(
        page.getByRole("heading", { name: "Elige tus asignaturas", level: 1 }),
      ).toBeVisible();
      await checkAxe(page);

      // Click «Elegir asignaturas» -> opens dedicated /estudiante/asignaturas (M6-13).
      const chooseCoursesLink = page.getByRole("link", {
        name: "Elegir asignaturas",
      });
      await expect(chooseCoursesLink).toHaveAttribute(
        "href",
        "/estudiante/asignaturas",
      );
      await chooseCoursesLink.click();
      await expectPath(page, "/estudiante/asignaturas");
      await expect(
        page.getByRole("heading", {
          name: "¿Qué asignaturas te gustaría cursar fuera?",
          level: 1,
        }),
      ).toBeVisible();

      // Select origin course and save selection -> returns to Inicio ready to explore destinations.
      await page.getByLabel(`CTX-${suffix}`, { exact: false }).check();
      await page.getByRole("button", { name: "Guardar selección" }).click();
      await expect(page).toHaveURL(/\/estudiante\?asignaturas=guardadas$/);
      await expect(
        page.locator('main [role="status"][data-slot="alert"]'),
      ).toContainText("Hemos guardado tu selección de asignaturas.");
      await expect(
        page.getByRole("heading", { name: "Explora tus destinos", level: 1 }),
      ).toBeVisible();

      // The palette uses the same public degree as the profile's sidebar.
      await page.keyboard.press("ControlOrMeta+k");
      const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
      await palette.getByRole("combobox").fill("catalogo");
      await palette.getByRole("combobox").press("Enter");
      await expectPath(page, `/catalogo/${uniAId}/${degreeA1Id}`);
      await expect(
        page.getByRole("heading", {
          name: `Grado Alfa Uno ${suffix}`,
          level: 1,
        }),
      ).toBeVisible();

      // Open «Mi perfil»: shows saved course summary without stealing focus to delete.
      await page.goto(CONTEXT_PATH);
      await expect(
        page.getByRole("heading", { name: "Mi perfil", level: 1 }),
      ).toBeVisible();
      await waitForSettledFocus(page);
      await expect(
        page.getByRole("button", { name: "Borrar mi perfil" }),
      ).not.toBeFocused();
      await expect(page.locator("#asignaturas")).toContainText(`CTX-${suffix}`);
      // Every answer says what it is used for.
      await expect(
        page
          .getByRole("region", { name: "Tu movilidad" })
          .getByRole("listitem")
          .filter({ hasText: "Idiomas" }),
      ).toContainText("Los comparamos con el idioma");
      await fitsWidths(page);

      // Editing an unrelated profile field (Periodo) MUST preserve selected courses, plan, cohort and future year.
      // A language is on or off with one press, and it is stored at once.
      const german = page.getByRole("button", { name: "Alemán", exact: true });
      for (const on of ["true", "false"]) {
        const stored = page.waitForResponse(
          (r) => r.request().method() === "PUT" && r.ok(),
        );
        await german.click();
        await stored;
        await expect(german).toHaveAttribute("aria-pressed", on);
        await expect(german).not.toHaveAttribute("aria-disabled");
        await expect(german).toBeFocused();
      }
      await page.getByRole("button", { name: "Editar Periodo" }).click();
      await page.getByRole("radio", { name: /Curso completo/ }).check();
      await page.getByRole("button", { name: "Ver resumen" }).click();
      // Only the answer that differs from the saved profile is marked.
      await expect(page.getByText("Cambiado", { exact: true })).toHaveCount(1);
      await expect(
        page
          .getByRole("listitem")
          .filter({ hasText: "Cambiado" })
          .getByRole("button", { name: "Editar Periodo" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Guardar perfil" }).click();
      await expect(
        page.locator('main [role="status"][data-slot="alert"]'),
      ).toContainText("Hemos guardado tu perfil.");
      await waitForSettledFocus(page);
      await expect(
        page.getByRole("button", { name: "Borrar mi perfil" }),
      ).not.toBeFocused();
      await expect(page.locator("#asignaturas")).toContainText(`CTX-${suffix}`);

      const ownResponse = await page.request.get("/api/estudiante/contexto");
      expect(ownResponse.status()).toBe(200);
      const ownData = (await ownResponse.json()) as {
        context: {
          id: string;
          period: string;
          academicYear: string | null;
          studyPlanId: string | null;
          planCohortId: string | null;
          languages: string[];
          originCourseIds: string[];
        };
      };
      expect(ownData.context.period).toBe("anual");
      expect(ownData.context.academicYear).toBe("2029-30");
      expect(ownData.context.studyPlanId).toBe(studyPlanId);
      expect(ownData.context.planCohortId).toBe(cohortId);
      expect(ownData.context.languages).toEqual(["Inglés", "Polaco"]);
      expect(ownData.context.originCourseIds).toEqual([course.id]);

      // A degree change in the profile keeps the prior selection as promised.
      await page.getByRole("button", { name: /Editar Titulación/i }).click();
      await page
        .getByRole("radio", { name: new RegExp(`Grado Alfa Dos ${suffix}`) })
        .click();
      await page
        .getByRole("dialog", { name: "Cambiar de titulación" })
        .getByRole("button", { name: "Cambiar titulación" })
        .click();
      await page.getByRole("button", { name: "Ver resumen" }).click();
      await page.getByRole("button", { name: "Guardar perfil" }).click();
      await expect(
        page.getByRole("heading", { name: "Mi perfil", level: 1 }),
      ).toBeVisible();
      const changedDegree = await page.request.get("/api/estudiante/contexto");
      await expectCatalogue(`/catalogo/${uniAId}/${degreeA2Id}`);
      expect(changedDegree.status()).toBe(200);
      expect((await changedDegree.json()).context).toMatchObject({
        degreeId: degreeA2Id,
        studyPlanId: null,
        planCohortId: null,
        originCourseIds: [course.id],
      });

      // Negative isolation: a second student cannot access or delete this context.
      const otherBrowserContext = await browser.newContext();
      await attachRandomAuthIp(otherBrowserContext);
      const otherPage = await otherBrowserContext.newPage();
      try {
        await signUpAndVerify(
          otherPage,
          newEmail("ctx-other"),
          "OtroEstudiante!2026",
        );
        const forbiddenGet = await otherPage.request.get(
          `/api/estudiante/contexto/${ownData.context.id}`,
        );
        expect(forbiddenGet.status()).toBe(403);
        const forbiddenDelete = await otherPage.request.delete(
          `/api/estudiante/contexto/${ownData.context.id}`,
        );
        expect(forbiddenDelete.status()).toBe(403);
      } finally {
        await otherBrowserContext.close();
      }

      // Navigate to /estudiante/comparar and confirm the empty-context alert is gone.
      await page.goto("/estudiante/comparar");
      await expect(
        page.getByText("Configura primero tu contexto académico"),
      ).toHaveCount(0);

      // Return to /estudiante/contexto, verify confirming university change warns about selected courses, then self-delete.
      await page.goto(CONTEXT_PATH);
      await page.getByRole("button", { name: "Editar Universidad" }).click();
      await page
        .getByRole("radio", { name: new RegExp(`Universidad Beta ${suffix}`) })
        .click();
      const uniConfirmWithCourses = page.getByRole("dialog", {
        name: "Cambiar de universidad",
      });
      await expect(uniConfirmWithCourses).toContainText(
        "la asignatura seleccionada",
      );
      await uniConfirmWithCourses
        .getByRole("button", { name: "Cambiar universidad" })
        .click();
      await expect(uniConfirmWithCourses).toBeHidden();
      // Continuing after university change forces choosing a degree for the new university.
      await page.getByRole("button", { name: "Continuar" }).click();
      await expect(
        page.getByRole("heading", {
          name: "¿Qué titulación estudias?",
          level: 1,
        }),
      ).toBeVisible();
      await page
        .getByRole("radio", { name: new RegExp(`Grado Beta Uno ${suffix}`) })
        .check();
      await page.getByRole("button", { name: "Ver resumen" }).click();
      await expect(page.locator("main")).toContainText("Curso completo");
      await expect(page.locator("main")).toContainText("2029/30");
      await expect(page.locator("main")).toContainText("Inglés, Polaco");
      // Discard unsaved changes returns to «Mi perfil» with original Uni A and course intact.
      await page.getByRole("button", { name: "Descartar cambios" }).click();
      await expect(
        page.getByRole("heading", { name: "Mi perfil", level: 1 }),
      ).toBeVisible();
      await expect(page.locator("main")).toContainText(
        `Universidad Alfa ${suffix}`,
      );
      await expect(page.locator("#asignaturas")).toContainText(`CTX-${suffix}`);

      // Inline delete confirmation with keyboard: opening focuses Cancelar (safe
      // option), cancelling returns focus to Borrar mi perfil without firing
      // DELETE, and explicit keyboard confirmation still deletes the profile.
      await verifyInlineDeleteKeyboardFocus(page, { confirmDelete: true });
      await expectCatalogue("/catalogo");
      await expect(page).toHaveTitle(/Mi perfil/);
      await checkAxe(page);

      const afterDelete = await page.request.get("/api/estudiante/contexto");
      expect(afterDelete.status()).toBe(200);
      const afterData = (await afterDelete.json()) as { context: null };
      expect(afterData.context).toBeNull();
    } finally {
      await sql.end();
      await closeDb();
    }
  });

  test("explains course unavailability when no guides are published, and passes axe on mobile, dark mode and reduced motion", async ({
    page,
  }) => {
    const suffix = randomUUID().slice(0, 8);
    const noGuidesInstitutionId = await save("institution", {
      code: `NOG-${suffix}`,
      name: `Universidad Catalogo Vacio ${suffix}`,
      country: "ES",
      website: REGISTRY_URL,
    });
    await save("degree", {
      institutionId: noGuidesInstitutionId,
      centreId: null,
      name: `Grado Sin Guias ${suffix}`,
      level: "grado",
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await signUpAndVerify(page, newEmail("ctx-empty"), "VacioTest!2026");

    await page.goto("/estudiante");
    await checkAxe(page);
    await page.getByRole("link", { name: "Completar mi perfil" }).click();
    await expectPath(page, CONTEXT_PATH);
    await checkAxe(page);
    await fitsWidths(page);

    // Complete wizard with keyboard / radio taps for institution with 0 published courses and 0 plans/cohorts.
    await page
      .getByRole("radio", {
        name: new RegExp(`Universidad Catalogo Vacio ${suffix}`),
      })
      .check();
    await page.getByRole("button", { name: "Continuar" }).click();

    await page
      .getByRole("radio", { name: new RegExp(`Grado Sin Guias ${suffix}`) })
      .check();
    // Optional plan/cohort details must NOT be rendered when no options exist.
    await expect(page.getByLabel("Plan de estudios (opcional)")).toHaveCount(0);
    await expect(
      page.getByLabel("Cohorte o año de acceso (opcional)"),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Continuar" }).click();

    // Academic year optional: continue directly with default «Aún no lo sé».
    await page.getByRole("button", { name: "Continuar" }).click();

    await page.getByRole("radio", { name: /Primer semestre/ }).check();
    await page.getByRole("button", { name: "Continuar" }).click();

    // Languages optional: continue directly with none selected.
    await page.getByRole("button", { name: "Ver resumen" }).click();
    await expect(page.locator("main")).toContainText("Aún no lo sé");
    await expect(page.locator("main")).toContainText("Sin especificar");
    await checkAxe(page);

    await page.getByRole("button", { name: "Guardar perfil" }).click();
    await expect(page).toHaveURL(/\/estudiante\?perfil=guardado$/);
    await expect(
      page.getByRole("heading", { name: "Tu perfil está guardado", level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Aún no hay asignaturas publicadas" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Mi perfil" })).toHaveAttribute(
      "href",
      "/estudiante/contexto",
    );
    await expect(
      page.getByRole("link", { name: "Ver sección de asignaturas" }),
    ).toHaveAttribute("href", "/estudiante/asignaturas");
    await checkAxe(page);

    // Open saved profile on mobile/dark/reduced-motion and verify inline delete
    // keyboard safety without stealing focus on load or triggering DELETE.
    await page.getByRole("link", { name: "Mi perfil" }).click();
    await expectPath(page, CONTEXT_PATH);
    await expect(
      page.getByRole("heading", { name: "Mi perfil", level: 1 }),
    ).toBeVisible();
    await waitForSettledFocus(page);
    await expect(
      page.getByRole("button", { name: "Borrar mi perfil" }),
    ).not.toBeFocused();
    await verifyInlineDeleteKeyboardFocus(page, { confirmDelete: false });
    await checkAxe(page);

    await closeDb();
  });
});
