import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { createAiPort, FakeAiAdapter } from "@ea/ai-port";
import {
  associatePlanCourse,
  createCourseDraft,
  type FieldFragmentRefs,
  publishCourseEdition,
  resolveCourse,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import {
  ANALYSIS_DISCLAIMER,
  containsForbiddenAcademicTerm,
  runDestinationAnalysis,
} from "@ea/engine";
import { type EntryKind, saveEntry, saveRule } from "@ea/institutions";
import { markAffectedAnalysesForReview } from "@ea/memory";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  recordCaptureReview,
  registerSource,
} from "@ea/sources";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { addDestinationEditions } from "../fixtures/analysis-capacity.ts";
import {
  attachRandomAuthIp,
  expectPath,
  expectRecommendationNotice,
  newEmail,
  signUpAndVerify,
  test,
  waitForAnimations,
} from "./helpers.ts";

const ANALYSIS_PATH = "/estudiante/analisis";
const REGISTRY_URL = "https://example.test/i2-09-registro";
const ACTOR_TEAM = "synthetic-e2e-analysis-team";

const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-e2e-analysis",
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
  await waitForAnimations(page);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    violations.filter(
      ({ impact }) => impact === "serious" || impact === "critical",
    ),
  ).toEqual([]);
}

async function save(kind: EntryKind, values: object) {
  const result = await saveEntry(
    kind,
    null,
    {
      ...values,
      sourceUrl: REGISTRY_URL,
      sourceQuote: "Cita institucional ficticia para pruebas I2-09.",
    },
    ACTOR_TEAM,
  );
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

async function seedPublishedGuide(
  sql: pg.Pool,
  input: {
    institutionId: string;
    studyPlanId?: string;
    code: string;
    title: string;
    creditsValue: string;
    language: string;
    contents: string;
    outcomes: string;
    sourceUrl: string;
  },
) {
  const source = await registerSource({
    institutionId: input.institutionId,
    url: `https://example.test/i2-09-fuente/${randomUUID()}`,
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
  if (input.studyPlanId) {
    await associatePlanCourse(
      { studyPlanId: input.studyPlanId, courseId: course.id },
      ACTOR_TEAM,
    );
  }
  const captureId = randomUUID();
  await sql.query(
    `INSERT INTO sources.capture (id, source_id, source_url, status, content_type, file_key, captured_at)
     VALUES ($1, $2, $3, 'downloaded', 'text/html', $4, $5)`,
    [
      captureId,
      source.id,
      input.sourceUrl,
      `captures/${randomUUID()}`,
      new Date("2026-09-15T10:00:00Z"),
    ],
  );
  const { extraction, fragments } = await extractCapture({
    captureId,
    profile,
    files: {
      get: async () =>
        Buffer.from(
          `<h1>${input.title}</h1><p>Code: ${input.code}</p>
          <p>Credits: ${input.creditsValue} ECTS</p><p>Period: S1</p>
          <p>Language: ${input.language}</p><p id="contents">${input.contents}</p>
          <p id="outcomes">${input.outcomes}</p>`,
        ),
      put: async () => {
        throw new Error("Unexpected file write");
      },
      exists: async () => true,
    },
  });
  const fieldFragmentRefs: FieldFragmentRefs = {};
  let contentsFragmentId = "";
  for (const fragment of fragments) {
    if (fragment.field === "contents") {
      contentsFragmentId = fragment.id;
    }
    if (fragment.field === "section") continue;
    const refs = fieldFragmentRefs[fragment.field] ?? [];
    refs.push(fragment.id);
    fieldFragmentRefs[fragment.field] = refs;
  }
  const draft = await createCourseDraft(
    {
      courseId: course.id,
      academicYear: "2026-27",
      extractionId: extraction.id,
      fieldFragmentRefs,
      periodNormalized: "S1",
    },
    ACTOR_TEAM,
  );
  await recordCaptureReview({
    captureId,
    decision: "published",
    decidedBy: ACTOR_TEAM,
    notes: "Revisión ficticia I2-09.",
  });
  const published = await publishCourseEdition(draft.id, ACTOR_TEAM);
  return {
    courseId: course.id,
    editionId: published.edition.id,
    contentsFragmentId,
    sourceUrl: input.sourceUrl,
  };
}

async function seedAnalysisScenario() {
  // A numeric UUID prefix starting with 00 can look like a phone number to the AI guard.
  const tag = `t${randomUUID().slice(0, 8)}`;
  const originName = `Universidad Origen E2E ${tag}`;
  const destinationName = `Universidad Destino E2E ${tag}`;
  const destinationCode = `E2E-DEST-${tag}`;

  const originInstitutionId = await save("institution", {
    code: `E2E-ORIG-${tag}`,
    name: originName,
    country: "España",
    website: REGISTRY_URL,
  });
  const destinationInstitutionId = await save("institution", {
    code: destinationCode,
    name: destinationName,
    country: "Alemania",
    website: REGISTRY_URL,
  });
  const degreeId = await save("degree", {
    institutionId: originInstitutionId,
    name: `Grado Ficticio E2E ${tag}`,
    level: "Grado",
  });
  const studyPlanId = await save("studyPlan", {
    degreeId,
    code: `PLAN-E2E-${tag}`,
    validFrom: "2026-09-01",
  });

  const rules = [
    {
      type: "period" as const,
      params: { compatible: { S1: ["S1", "anual"] } },
      sourceQuote: "Mismo cuatrimestre S1 obligatorio.",
    },
    {
      type: "language" as const,
      params: { evidence: "declared_or_accredited", match: "any" },
      sourceQuote: "Idioma declarado o acreditado por el estudiante.",
    },
    {
      type: "block_credits" as const,
      params: { system: "ECTS", tolerance: "1" },
      sourceQuote: "Bloques con diferencia máxima de 1 ECTS.",
    },
  ];
  for (const rule of rules) {
    const saved = await saveRule(
      null,
      {
        institutionId: originInstitutionId,
        centreId: null,
        degreeId,
        studyPlanId: null,
        type: rule.type,
        status: "published",
        params: rule.params,
        validFrom: "2026-01-01",
        validUntil: null,
        sourceUrl: `${REGISTRY_URL}/norma-${rule.type}`,
        sourceQuote: rule.sourceQuote,
      },
      ACTOR_TEAM,
    );
    if (!saved.ok) throw new Error(`Rule save failed: ${saved.error}`);
  }

  const sql = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  try {
    const originGuide = await seedPublishedGuide(sql, {
      institutionId: originInstitutionId,
      studyPlanId,
      code: `BD-${tag}`,
      title: "Bases de Datos Ficticia",
      creditsValue: "6",
      language: "Español",
      contents: "Modelo relacional, SQL, normalización y transacciones ACID.",
      outcomes: "Diseñar bases de datos relacionales.",
      sourceUrl: `https://example.test/guias/origen-${tag}`,
    });
    const secondOriginGuide = await seedPublishedGuide(sql, {
      institutionId: originInstitutionId,
      studyPlanId,
      code: `RED-${tag}`,
      title: "Redes de Computadores Ficticia",
      creditsValue: "12",
      language: "Español",
      contents: "Arquitectura TCP/IP, encaminamiento y capa de transporte.",
      outcomes: "Analizar protocolos de red.",
      sourceUrl: `https://example.test/guias/origen-redes-${tag}`,
    });
    const destinationQuote =
      "Relational model, SQL queries, normalization and ACID transactions.";
    const destGuide = await seedPublishedGuide(sql, {
      institutionId: destinationInstitutionId,
      code: `DB-${tag}`,
      title: "Database Systems E2E",
      creditsValue: "6",
      language: "Inglés",
      contents: destinationQuote,
      outcomes: "Design relational schemas.",
      sourceUrl: `https://example.test/guias/destino-${tag}`,
    });
    return {
      originName,
      destinationName,
      destinationCode,
      originInstitutionId,
      destinationInstitutionId,
      degreeId,
      studyPlanId,
      originGuide,
      secondOriginGuide,
      destGuide,
      destinationQuote,
    };
  } finally {
    await sql.end();
  }
}

/** The explanation of the five steps comes folded on every visit. */
async function openPipeline(page: Page): Promise<void> {
  await page
    .getByRole("heading", { name: "Cómo se ha llegado a este resultado" })
    .click();
}

test("a visitor is redirected to sign in on /estudiante/analisis and gets 401 on the API", async ({
  page,
  request,
}) => {
  await page.goto(ANALYSIS_PATH);
  await expectPath(page, "/entrar");
  expect(new URL(page.url()).searchParams.get("siguiente")).toBe(ANALYSIS_PATH);

  const apiRes = await request.get("/api/estudiante/analisis");
  expect(apiRes.status()).toBe(401);
  expect(apiRes.headers()["cache-control"]).toBe("private, no-store");
});

test("without chosen courses the student is sent to choose them instead of getting an empty analysis", async ({
  page,
}) => {
  const scenario = await seedAnalysisScenario();
  await signUpAndVerify(page, newEmail());
  const context = {
    institutionId: scenario.originInstitutionId,
    degreeId: scenario.degreeId,
    studyPlanId: scenario.studyPlanId,
    academicYear: "2026-27",
    period: "S1",
    languages: ["Inglés"],
  };
  const save = (originCourseIds: string[]) =>
    page.request.put("/api/estudiante/contexto", {
      data: { ...context, originCourseIds },
    });
  const data = { destinationInstitutionId: scenario.destinationInstitutionId };
  const message = "Todavía no has elegido asignaturas de tu universidad.";
  expect((await save([scenario.originGuide.courseId])).status()).toBe(201);

  // The form was open when the selection was emptied in another tab.
  await page.goto(ANALYSIS_PATH);
  await page
    .getByLabel("Universidad de destino")
    .selectOption(scenario.destinationInstitutionId);
  expect((await save([])).ok()).toBe(true);
  await page.getByRole("button", { name: "Analizar destino" }).click();
  const alert = page.getByRole("alert").filter({ hasText: message });
  await expect(
    alert.getByRole("link", { name: "Elegir asignaturas" }),
  ).toHaveAttribute("href", "/estudiante/asignaturas");
  await checkAxe(page);

  const rejected = await page.request.post("/api/estudiante/analisis", {
    data,
  });
  expect(rejected.status()).toBe(409);
  expect(await rejected.json()).toEqual({ error: "origin_courses_required" });

  // Opened without courses, the page explains it before asking.
  expect(
    (await page.request.post("/api/estudiante/destinos", { data })).status(),
  ).toBe(201);
  await page.reload();
  await expect(page.getByText(message)).toBeVisible();
  await expect(page.getByLabel("Universidad de destino")).toHaveCount(0);

  await page
    .getByRole("button", { name: `Analizar ${scenario.destinationName}` })
    .click();
  await page
    .getByRole("status")
    .filter({ hasText: message })
    .getByRole("link", { name: "Elegir asignaturas" })
    .click();
  await expectPath(page, "/estudiante/asignaturas");
});

test("analysis capacity is private and explained by both the form and the shared button", async ({
  page,
}) => {
  const scenario = await seedAnalysisScenario();
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_ADMIN_URL,
  });
  try {
    await addDestinationEditions(pool, scenario.destGuide.editionId, 500);
  } finally {
    await pool.end();
    await closeDb();
  }
  await signUpAndVerify(page, newEmail());
  const saved = await page.request.put("/api/estudiante/contexto", {
    data: {
      institutionId: scenario.originInstitutionId,
      degreeId: scenario.degreeId,
      studyPlanId: scenario.studyPlanId,
      academicYear: "2026-27",
      period: "S1",
      languages: ["Inglés"],
      originCourseIds: [scenario.originGuide.courseId],
    },
  });
  expect(saved.status()).toBe(201);
  const data = { destinationInstitutionId: scenario.destinationInstitutionId };
  const api = "/api/estudiante/analisis";
  const denied = await page.request.post(api, {
    data: { ...data, contextId: randomUUID() },
  });
  expect(denied.status()).toBe(403);
  expect(await denied.json()).toEqual({ error: "forbidden" });
  const rejected = await page.request.post(api, { data });
  expect(rejected.status()).toBe(422);
  expect(rejected.headers()["cache-control"]).toBe("private, no-store");
  expect(await rejected.json()).toEqual({
    error: "analysis_capacity_exceeded",
  });

  const message =
    "No podemos hacer este análisis porque la cantidad de asignaturas o normas supera el límite de la plataforma.";
  await page.goto(ANALYSIS_PATH);
  await page
    .getByLabel("Universidad de destino")
    .selectOption(scenario.destinationInstitutionId);
  await page.getByRole("button", { name: "Analizar destino" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: message }),
  ).toBeVisible();

  const interest = await page.request.post("/api/estudiante/destinos", {
    data,
  });
  expect(interest.status()).toBe(201);
  await page.reload();
  await page
    .getByRole("button", { name: `Analizar ${scenario.destinationName}` })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: message }),
  ).toBeVisible();
  await expectPath(page, ANALYSIS_PATH);
});

test("student launches an analysis, sees progress, reads verified evidence and doubts with WCAG 2.2 AA, and another student gets 403", async ({
  page,
  browser,
}) => {
  const scenario = await seedAnalysisScenario();

  const studentAEmail = newEmail();
  await signUpAndVerify(page, studentAEmail);

  // Save academic context via the student API so the student can request an analysis.
  const contextRes = await page.request.put("/api/estudiante/contexto", {
    data: {
      institutionId: scenario.originInstitutionId,
      degreeId: scenario.degreeId,
      studyPlanId: scenario.studyPlanId,
      academicYear: "2026-27",
      period: "S1",
      languages: ["Español", "Inglés"],
      originCourseIds: [scenario.originGuide.courseId],
    },
  });
  expect(contextRes.status()).toBe(201);

  await page.goto("/estudiante");
  await page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: "Plan de estudios" })
    .click();
  await page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: "Tus análisis" })
    .click();
  await expectPath(page, ANALYSIS_PATH);

  await expect(
    page.getByRole("heading", { name: "Tus análisis", level: 1 }),
  ).toBeVisible();
  await expectRecommendationNotice(page, ANALYSIS_DISCLAIMER);
  await checkAxe(page);

  await page
    .getByLabel("Universidad de destino")
    .selectOption(scenario.destinationInstitutionId);
  await page.getByRole("button", { name: "Analizar destino" }).click();

  await expect(page).toHaveURL(/\/estudiante\/analisis\/[0-9a-f-]{36}$/);
  const analysisId = page.url().split("/").at(-1) ?? "";
  expect(analysisId).toMatch(/^[0-9a-f-]{36}$/);

  // Progress state while queued (Motor header, M6-09).
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: `Estamos analizando ${scenario.destinationName}`,
    }),
  ).toBeVisible();
  await expect(page.getByText("Analizando destino…")).toBeVisible();
  // The steps are listed, but the page does not know which one it is in.
  const steps = page.getByRole("list", { name: "Qué hace el análisis" });
  await expect(steps.getByRole("listitem")).toHaveText([
    /Guías/,
    /Candidatas/,
    /Normas/,
    /Lectura y citas/,
  ]);
  await expect(steps.locator("[aria-current]")).toHaveCount(0);
  await expect(
    page.getByText("No podemos decirte en cuál está ahora."),
  ).toBeVisible();
  await checkAxe(page);
  await expectRecommendationNotice(page, ANALYSIS_DISCLAIMER);

  // Execute the queued analysis deterministically with FakeAiAdapter.
  const adapter = new FakeAiAdapter({
    provider: "fake-e2e-analysis",
    onGenerateStructured() {
      return {
        blocks: [
          {
            originCourseEditionIds: [scenario.originGuide.editionId],
            destinationCourseEditionIds: [scenario.destGuide.editionId],
            proposedStatus: "recomendada",
            claims: [
              {
                fragmentId: scenario.destGuide.contentsFragmentId,
                quotedText: scenario.destinationQuote,
                rationale:
                  "El temario del destino cubre el modelo relacional, SQL y transacciones ACID.",
              },
            ],
            doubts: [
              {
                code: "check_lab_language",
                message:
                  "Confirmar con coordinación el idioma de las sesiones prácticas.",
                sourceUrl: scenario.destGuide.sourceUrl,
              },
            ],
          },
        ],
        doubts: [],
      };
    },
  });
  const aiPort = createAiPort({
    adapter,
    config: {
      aiEnabled: true,
      monthlyBudgetMicroEur: 1_000_000,
      budgetWarningRatio: 0.8,
    },
  });
  try {
    await runDestinationAnalysis(analysisId, { aiPort });
  } finally {
    await closeDb();
  }

  await page.reload();

  // Motor header (M6-21): the question, the result, status and two actions.
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: new RegExp(
        `^¿Qué cursar en ${scenario.destinationName} en lugar de Bases de Datos Ficticia ?\\?$`,
      ),
    }),
  ).toBeVisible();
  await expect(page.getByText(/^1 equivalencia( para tus|$)/)).toBeVisible();
  await expect(page.getByText(/^Análisis completado/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Volver a analizar" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Pasar a mi propuesta" }),
  ).toHaveAttribute("href", `/estudiante/propuestas?analysisId=${analysisId}`);
  // «Cómo se ha llegado» with the figures the analysis stores (block 2).
  await openPipeline(page);
  const pipeline = page.getByRole("list", {
    name: "Cómo se ha llegado a este resultado",
  });
  await expect(pipeline.getByRole("listitem")).toHaveCount(5);
  await expect(pipeline).toContainText("2 guías");
  const reading = pipeline
    .getByRole("listitem")
    .filter({ hasText: "Lectura y equivalencias" });
  await expect(
    reading.getByText(
      "1 cita verificada · 0 asignaturas sin equivalencia propuesta",
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  await expect(pipeline).toContainText(
    "Sin cambios registrados en este análisis",
  );
  // The number of candidates is not stored, so that step shows none.
  await expect(pipeline.getByRole("listitem").nth(1)).not.toContainText(
    /\d+ candidatas/,
  );
  await expectRecommendationNotice(page, ANALYSIS_DISCLAIMER);
  // Blocks and detail (block 3): the only block opens by default, with the
  // destination quote on its side, its layers, verdict and open doubt.
  const rows = page
    .getByRole("list", {
      name: `Equivalencias y asignaturas de ${scenario.destinationName}`,
    })
    .getByRole("link");
  // The course of the question opens the list; Escape gives the focus back.
  const coursePart = page.getByRole("button", {
    name: "Bases de Datos Ficticia",
  });
  await expect(rows).toHaveCount(0);
  await coursePart.click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute("aria-current", "true");
  await checkAxe(page);
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(0);
  await expect(coursePart).toBeFocused();
  const detail = page.locator("section[aria-labelledby=detalle]");
  await expect(
    detail.getByRole("heading", { level: 2, name: /Database Systems E2E/ }),
  ).toBeVisible();
  await expect(detail.getByText("Recomendada", { exact: true })).toBeVisible();
  // The heading is described by the status that comes before it.
  const detailHeading = detail.getByRole("heading", { level: 2 });
  await expect(detailHeading).toHaveAccessibleDescription(/^Recomendada/);
  await expect(detailHeading).not.toHaveAccessibleDescription(/A revisar/);
  await expect(detail.getByText(scenario.destinationQuote)).toBeVisible();
  // The two layers of the verdict stay apart: fixed rules and AI reading.
  const rules = detail.getByRole("region", { name: "Normas que se aplican" });
  await expect(rules).toContainText("Comprobación automática");
  await expect(rules.getByRole("listitem")).toHaveCount(3);
  await expect(detail).toContainText(
    "Lectura automática. Las citas mostradas están comprobadas en el texto original.",
  );
  await expect(steps).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText(/\bIA\b/);
  await expect(
    detail.getByText(
      "El temario del destino cubre el modelo relacional, SQL y transacciones ACID.",
    ),
  ).toBeVisible();
  await expect(detail).toContainText("Hay citas verificadas");
  await expect(
    detail.getByText(
      "Confirmar con coordinación el idioma de las sesiones prácticas.",
    ),
  ).toBeVisible();
  await expect(
    detail.getByRole("button", {
      name: "Crear propuesta con esta equivalencia",
    }),
  ).toBeVisible();

  const sourceLink = detail
    .getByRole("link", { name: /^Ver la fuente/ })
    .first();
  await expect(sourceLink).toHaveAttribute(
    "href",
    scenario.destGuide.sourceUrl,
  );

  // Zero forbidden endorsement wording anywhere in visible text.
  const bodyText = (await page.locator("body").textContent()) ?? "";
  expect(containsForbiddenAcademicTerm(bodyText)).toBe(false);

  await checkAxe(page);

  // Regression (#178): while the context matches the analysis, the header
  // shows the verified 6 ECTS total; after modifying the context to 18 ECTS,
  // reopening the historical analysis shows only the block count.
  await expect(
    page.getByText("1 equivalencia para tus 6 ECTS", { exact: true }),
  ).toBeVisible();
  const updatedContextRes = await page.request.put("/api/estudiante/contexto", {
    data: {
      institutionId: scenario.originInstitutionId,
      degreeId: scenario.degreeId,
      studyPlanId: scenario.studyPlanId,
      academicYear: "2026-27",
      period: "S1",
      languages: ["Español", "Inglés"],
      originCourseIds: [
        scenario.originGuide.courseId,
        scenario.secondOriginGuide.courseId,
      ],
    },
  });
  expect(updatedContextRes.status()).toBe(200);
  // «Tus análisis» (block 5): one row per destination with its latest
  // analysis; the name opens its Motor.
  await page.goto(ANALYSIS_PATH);
  await expect(
    page.getByRole("heading", { level: 1, name: "Tus análisis" }),
  ).toBeVisible();
  const listRow = page
    .getByRole("listitem")
    .filter({ hasText: scenario.destinationName });
  // Another course was chosen since: it is not presented as up to date.
  await expect(listRow).toContainText("Vuelve a analizar");
  await expect(listRow).not.toContainText("Completado");
  await expect(listRow).toContainText("Fuera de tus destinos");
  // Long codes would break the row on phones: they are read inside (M6-29).
  const code = page.getByText(/E2E-DEST-/);
  await expect(listRow.locator(code)).toBeVisible();
  const desktop = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(listRow.locator(code)).toBeHidden();
  await checkAxe(page);
  await listRow
    .getByRole("link", { name: scenario.destinationName, exact: true })
    .click();
  await expectPath(page, `${ANALYSIS_PATH}/${analysisId}`);
  // Still on the phone, where the list hides it: the whole code is here.
  await expect(
    page.getByText(`Código de la universidad: ${scenario.destinationCode}`, {
      exact: true,
    }),
  ).toBeVisible();
  await page.setViewportSize(desktop);
  await openPipeline(page);
  await expect(
    reading.getByText("1 cita verificada", { exact: true }),
  ).toBeVisible();
  await expect(reading).not.toContainText(
    /\d+ (?:asignaturas? sin equivalencia propuesta|abstenci)/,
  );
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: new RegExp(
        `^¿Qué cursar en ${scenario.destinationName} en lugar de Bases de Datos Ficticia ?\\?$`,
      ),
    }),
  ).toBeVisible();
  await expect(page.getByText("1 equivalencia", { exact: true })).toBeVisible();
  await expect(page.getByText(/para tus/)).toHaveCount(0);

  // A new version of the destination guide puts the analysis under review
  // (block 4): the band names the guide, the block is marked «A revisar»,
  // its timeline shows the change and it can no longer be added.
  try {
    await markAffectedAnalysesForReview({
      triggerKind: "course_edition_superseded",
      previousVersionId: scenario.destGuide.editionId,
      newVersionId: randomUUID(),
      reason: "e2e: guía de destino actualizada",
      actorUserId: "e2e",
    });
  } finally {
    await closeDb();
  }
  await page.reload();
  const band = page.locator("section[aria-labelledby=revision]");
  await expect(band).toContainText(
    `La guía de Database Systems E2E, de ${scenario.destinationName}, cambió el`,
  );
  const reviewRows = page
    .getByRole("list", {
      name: `Equivalencias y asignaturas de ${scenario.destinationName}`,
    })
    .getByRole("link");
  await page.getByRole("button", { name: "Bases de Datos Ficticia" }).click();
  await expect(reviewRows.first()).toContainText("A revisar");
  await page.keyboard.press("Escape");
  const reviewDetail = page.locator("section[aria-labelledby=detalle]");
  await expect(
    reviewDetail.getByRole("heading", { level: 2 }),
  ).toHaveAccessibleDescription(/^Recomendada.*A revisar/);
  await expect(
    reviewDetail.getByRole("heading", { name: "Cambios en el tiempo" }),
  ).toBeVisible();
  await expect(reviewDetail).toContainText(
    "Cambio en destino: la guía de Database Systems E2E tiene una versión nueva.",
  );
  await expect(
    reviewDetail.getByRole("button", { name: /propuesta/ }),
  ).toHaveCount(0);
  await expect(reviewDetail).toContainText(
    "Vuelve a analizarlo antes de añadir esta equivalencia.",
  );
  await checkAxe(page);

  // Negative actor: another student gets the same 404 page on foreign and nonexistent IDs, and 403 on the API.
  const otherContext = await browser.newContext();
  await attachRandomAuthIp(otherContext);
  const otherPage = await otherContext.newPage();
  try {
    await signUpAndVerify(otherPage, newEmail());

    const foreignPageRes = await otherPage.goto(
      `/estudiante/analisis/${analysisId}`,
    );
    expect(foreignPageRes?.status()).toBe(404);

    const nonexistentPageRes = await otherPage.goto(
      `/estudiante/analisis/${randomUUID()}`,
    );
    expect(nonexistentPageRes?.status()).toBe(404);

    const foreignApiRes = await otherPage.request.get(
      `/api/estudiante/analisis/${analysisId}`,
    );
    expect(foreignApiRes.status()).toBe(403);
    expect(foreignApiRes.headers()["cache-control"]).toBe("private, no-store");
  } finally {
    await otherContext.close();
  }
});

test("the partial reading keeps its evidence when the student deletes the selection and returns", async ({
  page,
}, testInfo) => {
  const scenario = await seedAnalysisScenario();
  await signUpAndVerify(page, newEmail());
  const saved = await page.request.put("/api/estudiante/contexto", {
    data: {
      institutionId: scenario.originInstitutionId,
      degreeId: scenario.degreeId,
      studyPlanId: scenario.studyPlanId,
      academicYear: "2026-27",
      period: "S1",
      languages: ["Español", "Inglés"],
      originCourseIds: [
        scenario.originGuide.courseId,
        scenario.secondOriginGuide.courseId,
      ],
    },
  });
  expect(saved.status()).toBe(201);
  // Only the stored context and trusted worker settings determine the rules,
  // credit conversion and retrieval parameters of the asynchronous analysis.
  for (const override of [
    { conditions: { synthetic: true } },
    { referenceLoad: { amount: "20", system: "ECTS" } },
    {
      creditConversions: [
        {
          fromSystem: "test-units",
          toSystem: "ECTS",
          numerator: "3",
          denominator: "1",
          sourceUrl: "https://example.test/credits",
          sourceQuote: "Texto ficticio",
        },
      ],
    },
    { topK: 1 },
    { asOf: "2025-03-01" },
    { academicYear: "2025-26" },
    { aiEnabled: true },
  ]) {
    const denied = await page.request.post("/api/estudiante/analisis", {
      data: {
        destinationInstitutionId: scenario.destinationInstitutionId,
        ...override,
      },
    });
    expect(denied.status()).toBe(400);
    expect(await denied.json()).toEqual({ error: "invalid" });
  }
  const requested = await page.request.post("/api/estudiante/analisis", {
    data: { destinationInstitutionId: scenario.destinationInstitutionId },
  });
  expect(requested.status()).toBe(201);
  const { analysis } = await requested.json();
  try {
    await runDestinationAnalysis(analysis.id, {
      aiPort: createAiPort({
        adapter: new FakeAiAdapter(),
        config: {
          aiEnabled: false,
          monthlyBudgetMicroEur: 0,
          budgetWarningRatio: 0.8,
        },
      }),
    });
  } finally {
    await closeDb();
  }
  const detailPath = `${ANALYSIS_PATH}/${analysis.id}`;
  const pipeline = page.getByRole("list", {
    name: "Cómo se ha llegado a este resultado",
  });
  const reading = pipeline
    .getByRole("listitem")
    .filter({ hasText: "Lectura y equivalencias" });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto(detailPath);
      await expect(page.locator("html")).toHaveAttribute("lang", /^es(?:-|$)/);
      await openPipeline(page);
      const figure = reading.getByText(
        "Sin lectura automática · 1 asignatura sin equivalencia propuesta",
        { exact: true },
      );
      await figure.scrollIntoViewIfNeeded();
      await expect(figure).toBeInViewport();
      await checkAxe(page);
      await testInfo.attach(`motor-${width}-${colorScheme}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }
  }
  // The list keeps the selection in the URL and works with the keyboard:
  // arrows move between rows, Enter opens one and focuses its detail.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(detailPath);
  const rows = page
    .getByRole("list", {
      name: `Equivalencias y asignaturas de ${scenario.destinationName}`,
    })
    .getByRole("link");
  const coursePart = page
    .getByRole("heading", { level: 1 })
    .getByRole("button")
    .nth(1);
  // Before the list: a press outside closes it.
  await openPipeline(page);
  await coursePart.click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute("aria-current", "true");
  await expect(rows.nth(1)).toContainText("Sin evaluar");
  await expect(page.locator("section[aria-labelledby=detalle]")).toContainText(
    "No disponemos de una lectura automática válida de las guías",
  );
  // Without a reading the page says so, and vouches for no quote.
  const main = page.getByRole("main");
  await expect(main).toContainText(
    "Sin lectura automática: parecido de temario, sin evaluar",
  );
  await expect(main).toContainText(
    "No disponemos de una lectura automática válida de las guías: solo se comparó el parecido de temario.",
  );
  await expect(main).not.toContainText("Sus citas están comprobadas");
  // The general doubts are not checked: the engine stores their wording.
  for (const part of [
    page.locator("section[aria-labelledby=detalle]"),
    pipeline,
  ])
    await expect(part).not.toContainText(/\bIA\b/);
  await rows.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?bloque=curso-/);
  // The panel closes with the choice made and the focus stays in the question.
  await expect(rows).toHaveCount(0);
  await expect(coursePart).toBeFocused();
  await coursePart.click();
  await expect(rows.nth(1)).toHaveAttribute("aria-current", "true");
  await expect(rows.nth(1)).not.toContainText("Sin candidata");
  await page.keyboard.press("Escape");
  const uncoveredDetail = page.locator("section[aria-labelledby=detalle]");
  await expect(uncoveredDetail).toContainText(scenario.destinationName);
  await expect(uncoveredDetail).toContainText(
    "El análisis se hizo sin una lectura automática válida de las guías.",
  );
  await expect(uncoveredDetail).not.toContainText("Sin candidata");
  await checkAxe(page);
  // The command palette says the same as the row.
  const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
  const paletteInput = palette.getByRole("combobox");
  await expect(async () => {
    if (!(await palette.isVisible()))
      await page.keyboard.press("ControlOrMeta+k");
    await expect(paletteInput).toBeFocused({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await paletteInput.fill("sin equivalencia");
  const uncovered = palette.getByRole("option", {
    name: /^Sin equivalencia propuesta: /,
  });
  await expect(uncovered).toHaveCount(1);
  await expect(uncovered).toContainText("Sin evaluar");
  await expect(uncovered).not.toContainText("Sin candidata");
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await page.goBack();
  await expect(page).not.toHaveURL(/bloque=/);
  await coursePart.click();
  await expect(rows.first()).toHaveAttribute("aria-current", "true");

  const deleted = await page.request.delete("/api/estudiante/contexto");
  expect(deleted.status()).toBe(200);
  await page.goto(ANALYSIS_PATH);
  await page
    .getByRole("link", { name: scenario.destinationName, exact: true })
    .click();
  await expectPath(page, detailPath);
  await openPipeline(page);
  await expect(
    reading.getByText("Sin lectura automática", { exact: true }),
  ).toBeVisible();
  await expect(reading).not.toContainText(
    /\d+ (?:asignaturas? sin equivalencia propuesta|abstenci)/,
  );
});
