import { createHash, randomUUID } from "node:crypto";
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
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import {
  attachRandomAuthIp,
  expectPath,
  newEmail,
  signUpAndVerify,
  test,
} from "./helpers.ts";

const COURSES_PATH = "/estudiante/asignaturas";
const REGISTRY_URL = "https://example.test/m6-13-courses-ui";
const ACTOR_TEAM = "synthetic-e2e-courses-team";

const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-e2e-courses",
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

async function checkAxe(page: Page) {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) =>
          animation.playState !== "running" ||
          animation.effect?.getTiming().iterations === Number.POSITIVE_INFINITY,
      ),
  );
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
      sourceQuote: "Cita institucional ficticia para pruebas M6-13.",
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
    credits?: string;
    period?: "S1" | "S2" | "anual" | "desconocido";
    language?: string;
  },
) {
  const source = await registerSource({
    institutionId: input.institutionId,
    url: `https://example.test/m6-13-guia/${input.code}/${randomUUID()}`,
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
  const creditsText = input.credits ?? "6 ECTS";
  const periodValue = input.period ?? "S1";
  const periodHtml =
    periodValue === "desconocido" ? "Sin definir" : periodValue;
  const bytes = Buffer.from(
    `<h1>${input.title}</h1><p>Code: ${input.code}</p><p>Credits: ${creditsText}</p>
     <p>Period: ${periodHtml}</p><p>Language: ${input.language ?? "Español"}</p>
     <p id="contents">Contenidos sintéticos.</p><p id="outcomes">Resultados sintéticos.</p>`,
  );
  const captureId = randomUUID();
  const fileKey = `captures/${createHash("sha256").update(bytes).digest("hex")}`;
  await sql.query(
    `INSERT INTO sources.capture (id, source_id, source_url, status, content_type, file_key, captured_at)
     VALUES ($1, $2, $3, 'downloaded', 'text/html', $4, now())`,
    [captureId, source.id, source.url, fileKey],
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
      periodNormalized: periodValue,
    },
    ACTOR_TEAM,
  );
  await publishCourseEdition(draft.id, ACTOR_TEAM);
  return { course, sourceUrl: source.url };
}

test.describe("student origin course selector (M6-13, #221)", () => {
  test("redirects unauthenticated visitors to sign-in", async ({ page }) => {
    await page.goto(COURSES_PATH);
    await expectPath(page, "/entrar");
  });

  test("enforces degree/plan accreditation, search/filters/credits/modals, concurrency protection, empty confirmation, legacy fragment, and flow to Explorer", async ({
    page,
    browser,
  }) => {
    const dbUrl = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    if (!dbUrl) throw new Error("DATABASE_URL is required for E2E tests");
    const sql = new pg.Pool({ connectionString: dbUrl });

    try {
      const suffix = randomUUID().slice(0, 8);
      const uniId = await save("institution", {
        code: `CSEL-U-${suffix}`,
        name: `Universidad Origen ${suffix}`,
        country: "ES",
        website: REGISTRY_URL,
      });
      const degree1Id = await save("degree", {
        institutionId: uniId,
        centreId: null,
        name: `Grado Datos ${suffix}`,
        level: "grado",
      });
      const degree2Id = await save("degree", {
        institutionId: uniId,
        centreId: null,
        name: `Grado Ajeno ${suffix}`,
        level: "grado",
      });
      const plan1Id = await save("studyPlan", {
        degreeId: degree1Id,
        code: `PL1-${suffix}`,
        validFrom: "2025-09-01",
        validUntil: null,
        previousId: null,
      });
      const plan2Id = await save("studyPlan", {
        degreeId: degree2Id,
        code: `PL2-${suffix}`,
        validFrom: "2025-09-01",
        validUntil: null,
        previousId: null,
      });

      // Two accredited courses in plan 1 (different years, periods, exact decimal credits) + one mixed-system course.
      const c1 = await seedPublishedCourse(sql, {
        institutionId: uniId,
        code: `DAT-101-${suffix}`,
        title: "Álgebra para Datos",
        credits: "4.5 ECTS",
        period: "S1",
      });
      await associatePlanCourse(
        { studyPlanId: plan1Id, courseId: c1.course.id, yearOfStudy: 1 },
        ACTOR_TEAM,
      );

      const c2 = await seedPublishedCourse(sql, {
        institutionId: uniId,
        code: `DAT-202-${suffix}`,
        title: "Optimización Numérica",
        credits: "6 ECTS",
        period: "S2",
      });
      await associatePlanCourse(
        { studyPlanId: plan1Id, courseId: c2.course.id, yearOfStudy: 2 },
        ACTOR_TEAM,
      );

      const cMixed = await seedPublishedCourse(sql, {
        institutionId: uniId,
        code: `DAT-303-${suffix}`,
        title: "Laboratorio Semestral",
        credits: "3 CFU",
        period: "anual",
      });
      await associatePlanCourse(
        { studyPlanId: plan1Id, courseId: cMixed.course.id, yearOfStudy: 3 },
        ACTOR_TEAM,
      );

      // Course in ANOTHER degree at the SAME university -> MUST NOT appear in degree 1's catalog.
      const foreignDegreeCourse = await seedPublishedCourse(sql, {
        institutionId: uniId,
        code: `AJN-999-${suffix}`,
        title: "Derecho Mercantil Ajeno",
        credits: "6 ECTS",
        period: "S1",
      });
      await associatePlanCourse(
        {
          studyPlanId: plan2Id,
          courseId: foreignDegreeCourse.course.id,
          yearOfStudy: 1,
        },
        ACTOR_TEAM,
      );

      await page.setViewportSize({ width: 1440, height: 900 });
      const email = newEmail();
      await signUpAndVerify(page, email);

      // Create saved profile directly via API (representing an existing profile).
      const putRes = await page.request.put("/api/estudiante/contexto", {
        data: {
          institutionId: uniId,
          degreeId: degree1Id,
          studyPlanId: plan1Id,
          academicYear: "2026-27",
          period: "S1",
          languages: ["Inglés"],
          originCourseIds: [],
        },
      });
      expect(putRes.status()).toBe(201);

      // Legacy fragment `/estudiante/contexto#asignaturas` forwards to `/estudiante/asignaturas`.
      await page.goto("/estudiante/contexto#asignaturas");
      await expectPath(page, COURSES_PATH);

      // Navigate via normal Home -> «Elegir asignaturas» -> `/estudiante/asignaturas`.
      await page.goto("/estudiante");
      await expect(
        page.getByRole("heading", { name: "Elige tus asignaturas", level: 1 }),
      ).toBeVisible();
      const chooseLink = page.getByRole("link", { name: "Elegir asignaturas" });
      await expect(chooseLink).toHaveAttribute("href", COURSES_PATH);
      await chooseLink.click();
      await expectPath(page, COURSES_PATH);

      await expect(
        page.getByRole("heading", {
          name: "¿Qué asignaturas te gustaría cursar fuera?",
          level: 1,
        }),
      ).toBeVisible();
      await expect(page.locator("main")).toContainText(`Grado Datos ${suffix}`);
      await expect(page.locator("main")).toContainText(
        `Universidad Origen ${suffix}`,
      );
      await expect(page.locator("main")).toContainText(`Plan PL1-${suffix}`);

      // Verify zero forbidden endorsement wording and zero leakage of other degree's course.
      const mainText = (await page.locator("main").textContent()) ?? "";
      expect(containsForbiddenAcademicTerm(mainText)).toBe(false);
      await expect(page.getByText("Derecho Mercantil Ajeno")).toHaveCount(0);
      await expect(page.getByText(`AJN-999-${suffix}`)).toHaveCount(0);
      await checkAxe(page);

      // Keyboard shortcut `/` focuses search; accent-insensitive search highlights match.
      await page.keyboard.press("/");
      const searchInput = page.getByRole("searchbox", {
        name: "Buscar asignaturas",
      });
      await expect(searchInput).toBeFocused();
      await searchInput.fill("algebra");
      await expect(page.locator("mark.courses-mark")).toHaveText("Álgebra");
      await expect(
        page.locator("#courses-list").getByText("1 asignatura"),
      ).toBeVisible();

      // Select Álgebra while filtered, then filter to year 2 -> Álgebra stays selected in summary!
      await page.getByRole("checkbox", { name: /Álgebra para Datos/ }).check();
      await page.getByRole("button", { name: "Borrar búsqueda" }).click();
      await expect(searchInput).toBeFocused();
      await page
        .getByRole("radio", { name: "2.º curso" })
        .click({ force: true });
      await expect(
        page.getByRole("checkbox", { name: /Optimización Numérica/ }),
      ).toBeVisible();
      await expect(
        page.getByRole("complementary", { name: "Resumen de la selección" }),
      ).toContainText("Álgebra para Datos");

      // Check Optimización Numérica (exact sum 4,5 + 6 = 10,5 ECTS).
      await page
        .getByRole("checkbox", { name: /Optimización Numérica/ })
        .check();
      const summaryAside = page.getByRole("complementary", {
        name: "Resumen de la selección",
      });
      await expect(summaryAside).toContainText("10,5");
      await expect(summaryAside).toContainText("ECTS");

      // Clear filters and add mixed-system course (3 CFU) -> verifiable breakdown, never summed across systems.
      await page.getByRole("button", { name: "Quitar filtros" }).click();
      await page
        .getByRole("checkbox", { name: /Laboratorio Semestral/ })
        .check();
      await expect(summaryAside).toContainText("10,5 ECTS · 3 CFU");

      // Remove mixed-system course from summary.
      await summaryAside
        .getByRole("button", { name: "Quitar Laboratorio Semestral" })
        .click();
      await expect(summaryAside).toContainText("10,5");

      // Guide detail modal shows official link and returns focus on Escape.
      const detailBtn = page.getByRole("button", {
        name: "Ver ficha de Álgebra para Datos",
      });
      await detailBtn.click();
      const detailDialog = page.getByRole("dialog", {
        name: "Álgebra para Datos",
      });
      await expect(detailDialog).toBeVisible();
      await expect(
        detailDialog.getByRole("link", { name: /Abrir guía oficial/ }),
      ).toHaveAttribute("href", c1.sourceUrl);
      await checkAxe(page);
      await page.keyboard.press("Escape");
      await expect(detailDialog).toBeHidden();
      await expect(detailBtn).toBeFocused();

      // Unsaved changes guard on breadcrumb «Inicio».
      await page
        .getByRole("navigation", { name: "Ruta" })
        .getByRole("button", { name: "Inicio" })
        .click();
      const leaveDialog = page.getByRole("dialog", {
        name: "¿Salir sin guardar?",
      });
      await expect(leaveDialog).toBeVisible();
      await leaveDialog
        .getByRole("button", { name: "Seguir eligiendo" })
        .click();
      await expect(leaveDialog).toBeHidden();

      // Recoverable save failure: fail first PATCH, keep selection, retry succeeds.
      let failOnce = true;
      await page.route("**/api/estudiante/contexto", async (route) => {
        if (route.request().method() === "PATCH" && failOnce) {
          failOnce = false;
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: "server_error" }),
          });
          return;
        }
        await route.continue();
      });

      await summaryAside
        .getByRole("button", { name: "Guardar selección" })
        .click();
      await expect(page.locator("main").getByRole("alert")).toContainText(
        "No hemos podido guardar tu selección. Tus cambios siguen aquí: inténtalo de nuevo.",
      );
      await expect(summaryAside).toContainText("10,5");

      // Retry succeeds -> returns to Inicio showing saved selection, «Explorar destinos» and «Editar selección».
      await summaryAside
        .getByRole("button", { name: "Guardar selección" })
        .click();
      await expect(page).toHaveURL(/\/estudiante\?asignaturas=guardadas$/);
      await expect(
        page.locator('main [role="status"][data-slot="alert"]'),
      ).toContainText("Hemos guardado tu selección de asignaturas.");
      await expect(
        page.getByRole("heading", { name: "Explora tus destinos", level: 1 }),
      ).toBeVisible();
      await expect(page.locator("main")).toContainText("2 asignaturas");
      await expect(page.locator("main")).toContainText("10,5 ECTS");
      await checkAxe(page);

      // Follow «Explorar destinos» to existing Explorer route `/estudiante/comparar`.
      const exploreLink = page.getByRole("link", {
        name: "Explorar destinos",
      });
      await expect(exploreLink).toHaveAttribute("href", "/estudiante/comparar");
      await exploreLink.click();
      await expectPath(page, "/estudiante/comparar");

      // Return to Inicio -> «Editar selección» -> test concurrent conflict (409) without silent overwrite.
      await page.goto("/estudiante");
      await page.getByRole("link", { name: "Editar selección" }).click();
      await expectPath(page, COURSES_PATH);

      // Simulate concurrent profile edit from another tab (changes period S1 -> S2 and updatedAt).
      const currentCtxRes = await page.request.get("/api/estudiante/contexto");
      const currentCtx = (
        (await currentCtxRes.json()) as {
          context: {
            id: string;
            originCourseIds: string[];
            updatedAt: string;
          };
        }
      ).context;
      const concurrentPut = await page.request.put("/api/estudiante/contexto", {
        data: {
          institutionId: uniId,
          degreeId: degree1Id,
          studyPlanId: plan1Id,
          academicYear: "2026-27",
          period: "S2",
          languages: ["Inglés"],
          originCourseIds: currentCtx.originCourseIds,
          expectedUpdatedAt: currentCtx.updatedAt,
        },
      });
      expect(concurrentPut.status()).toBe(200);

      // Attempting to save from the stale courses screen MUST surface 409 conflict without overwriting S2.
      await page
        .getByRole("checkbox", { name: /Laboratorio Semestral/ })
        .check();
      await summaryAside
        .getByRole("button", { name: "Guardar selección" })
        .click();
      await expect(page.locator("main").getByRole("alert")).toContainText(
        "Tu perfil o selección cambió en otra pestaña",
      );
      const afterConflict = (
        (await (await page.request.get("/api/estudiante/contexto")).json()) as {
          context: { period: string; originCourseIds: string[] };
        }
      ).context;
      expect(afterConflict.period).toBe("S2");
      expect(afterConflict.originCourseIds).toHaveLength(2);

      // Reload fresh data, empty selection -> requires confirmation -> returns Inicio to step 2.
      const [prompt] = await Promise.all([
        page.waitForEvent("dialog"),
        page.evaluate(() =>
          window.setTimeout(() => window.location.reload(), 0),
        ),
      ]);
      expect(prompt.type()).toBe("beforeunload");
      await Promise.all([
        page.waitForEvent(
          "framenavigated",
          (frame) => frame === page.mainFrame(),
        ),
        prompt.accept(),
      ]);
      await page
        .getByRole("checkbox", { name: /Álgebra para Datos/ })
        .uncheck();
      await page
        .getByRole("checkbox", { name: /Optimización Numérica/ })
        .uncheck();
      await summaryAside
        .getByRole("button", { name: "Guardar selección" })
        .click();
      const emptyConfirm = page.getByRole("dialog", {
        name: "¿Vaciar tu selección?",
      });
      await expect(emptyConfirm).toBeVisible();
      await emptyConfirm
        .getByRole("button", { name: "Vaciar selección" })
        .click();
      await expect(page).toHaveURL(/\/estudiante\?asignaturas=vaciadas$/);
      await expect(
        page.getByRole("heading", { name: "Elige tus asignaturas", level: 1 }),
      ).toBeVisible();

      // Negative student isolation: a second student cannot PATCH the first student's context.
      const otherBrowserCtx = await browser.newContext();
      await attachRandomAuthIp(otherBrowserCtx);
      const otherPage = await otherBrowserCtx.newPage();
      try {
        await signUpAndVerify(otherPage, newEmail());
        const forbiddenPatch = await otherPage.request.patch(
          `/api/estudiante/contexto/${currentCtx.id}`,
          {
            data: {
              originCourseIds: [c1.course.id],
              expectedUpdatedAt: new Date().toISOString(),
            },
          },
        );
        expect(forbiddenPatch.status()).toBe(403);
      } finally {
        await otherBrowserCtx.close();
      }
    } finally {
      await sql.end();
      await closeDb();
    }
  });

  test("preserves unavailable prior selections, handles empty catalog, and passes mobile dark-mode axe checks", async ({
    page,
  }) => {
    const dbUrl = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    if (!dbUrl) throw new Error("DATABASE_URL is required for E2E tests");
    const sql = new pg.Pool({ connectionString: dbUrl });

    try {
      const suffix = randomUUID().slice(0, 8);
      const uniId = await save("institution", {
        code: `MOB-U-${suffix}`,
        name: `Universidad Móvil ${suffix}`,
        country: "ES",
        website: REGISTRY_URL,
      });
      const degreeWithCoursesId = await save("degree", {
        institutionId: uniId,
        centreId: null,
        name: `Grado Móvil ${suffix}`,
        level: "grado",
      });
      const emptyDegreeId = await save("degree", {
        institutionId: uniId,
        centreId: null,
        name: `Grado Sin Catálogo ${suffix}`,
        level: "grado",
      });
      const planId = await save("studyPlan", {
        degreeId: degreeWithCoursesId,
        code: `PMOB-${suffix}`,
        validFrom: "2025-09-01",
        validUntil: null,
        previousId: null,
      });

      const published = await seedPublishedCourse(sql, {
        institutionId: uniId,
        code: `MOB-101-${suffix}`,
        title: "Estructuras de Datos",
        credits: "6 ECTS",
        period: "S1",
      });
      await associatePlanCourse(
        { studyPlanId: planId, courseId: published.course.id, yearOfStudy: 1 },
        ACTOR_TEAM,
      );

      // The retained course initially belongs to the institution but not to this plan.
      const unavailableCourse = await resolveCourse(
        {
          institutionId: uniId,
          code: `OLD-77-${suffix}`,
          title: "Guía Retirada Anterior",
        },
        ACTOR_TEAM,
      );

      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
      await signUpAndVerify(page, newEmail());

      // 1. Mobile dark mode with one unavailable prior selection + one published course.
      const createRes = await page.request.put("/api/estudiante/contexto", {
        data: {
          institutionId: uniId,
          degreeId: degreeWithCoursesId,
          studyPlanId: planId,
          academicYear: "2026-27",
          period: "S1",
          languages: ["Inglés"],
        },
      });
      expect(createRes.status()).toBe(201);
      const { context: legacyContext } = await createRes.json();
      await sql.query(
        "UPDATE mobility.student_context SET origin_course_ids = $1 WHERE id = $2",
        [[unavailableCourse.id], legacyContext.id],
      );

      await page.goto(COURSES_PATH);
      const outsidePlan = page.getByRole("heading", {
        name: "Asignaturas que no tenemos en tu plan actual",
      });
      await expect(outsidePlan).toBeVisible();
      await expect(
        page.getByText("Selección anterior con guía no disponible"),
      ).toHaveCount(0);
      await checkAxe(page);

      // Membership alone changes the classification, without supplying a guide.
      await associatePlanCourse(
        { studyPlanId: planId, courseId: unavailableCourse.id, yearOfStudy: 1 },
        ACTOR_TEAM,
      );
      await page.reload();
      await expect(outsidePlan).toHaveCount(0);
      await expect(
        page.getByText("Selección anterior con guía no disponible"),
      ).toBeVisible();
      await checkAxe(page);

      // Select the available course and save -> unavailable course MUST be preserved!
      await page
        .getByRole("checkbox", { name: /Estructuras de Datos/ })
        .check();
      await page.getByRole("button", { name: /Ver selección/ }).click();
      const mobileSummary = page.getByRole("dialog", { name: "Tu selección" });
      await expect(mobileSummary).toBeVisible();
      await expect(mobileSummary).toContainText("Guía Retirada Anterior");
      await expect(mobileSummary).toContainText("Guía no disponible");
      await expect(mobileSummary).toContainText("Estructuras de Datos");
      await checkAxe(page);

      await mobileSummary
        .getByRole("button", { name: "Guardar selección" })
        .click();
      await expect(page).toHaveURL(/\/estudiante\?asignaturas=guardadas$/);

      const savedAfter = (
        (await (await page.request.get("/api/estudiante/contexto")).json()) as {
          context: { originCourseIds: string[] };
        }
      ).context;
      expect(savedAfter.originCourseIds).toEqual([
        unavailableCourse.id,
        published.course.id,
      ]);

      // 2. Empty degree catalog: profile stays complete, empty state shown cleanly.
      const switchToEmpty = await page.request.put("/api/estudiante/contexto", {
        data: {
          institutionId: uniId,
          degreeId: emptyDegreeId,
          academicYear: "2026-27",
          period: "S1",
          languages: [],
          originCourseIds: [],
        },
      });
      expect(switchToEmpty.status()).toBe(200);

      await page.goto(COURSES_PATH);
      await expect(
        page.getByRole("heading", {
          name: "Todavía no hay asignaturas publicadas para tu grado",
        }),
      ).toBeVisible();
      await expect(page.getByRole("searchbox")).toHaveCount(0);
      await checkAxe(page);
      await page.getByRole("link", { name: "Volver a Inicio" }).click();
      await expectPath(page, "/estudiante");
    } finally {
      await sql.end();
      await closeDb();
    }
  });
});
