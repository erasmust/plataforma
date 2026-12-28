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
import { ANALYSIS_DISCLAIMER, containsForbiddenAcademicTerm } from "@ea/engine";
import {
  type EntryKind,
  saveAgreement,
  saveCall,
  saveEntry,
  saveOffer,
  saveProgramme,
  saveRule,
} from "@ea/institutions";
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
  waitForAnimations,
} from "./helpers.ts";

const COMPARISON_PATH = "/estudiante/comparar";
// The detail is a region beside the table; with less width, a sheet.
test.use({ viewport: { width: 1440, height: 900 } });
const REGISTRY_URL = "https://example.test/i3-05-registro";
const DEADLINE_URL = "https://example.test/i3-05-plazos";
const ACTOR_TEAM = "synthetic-e2e-comparison-team";

const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-e2e-comparison",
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
  // The detail and the phone sheet fade in; axe must see the final colours.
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

async function requireSavedId(
  promise: Promise<{ ok: true; id: string } | { ok: false; error: string }>,
): Promise<string> {
  const res = await promise;
  if (!res.ok) throw new Error(`Save failed: ${res.error}`);
  return res.id;
}

async function save(kind: EntryKind, values: object) {
  return requireSavedId(
    saveEntry(
      kind,
      null,
      {
        ...values,
        sourceUrl: REGISTRY_URL,
        sourceQuote: "Cita institucional ficticia para pruebas I3-05.",
      },
      ACTOR_TEAM,
    ),
  );
}

async function seedPublishedDestinationGuide(
  sql: pg.Pool,
  input: {
    institutionId: string;
    code: string;
    title: string;
    credits?: string;
    periodRaw: string | null;
    periodNormalized: "S1" | "S2" | "anual" | "desconocido";
    language: string | null;
  },
) {
  const source = await registerSource({
    institutionId: input.institutionId,
    url: `https://example.test/i3-05-guia/${randomUUID()}`,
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
     VALUES ($1, $2, $3, 'downloaded', 'text/html', $4, $5)`,
    [
      captureId,
      source.id,
      `https://example.test/i3-05-guia/${input.code.toLowerCase()}`,
      `captures/${randomUUID()}`,
      new Date("2026-09-15T10:00:00Z"),
    ],
  );
  const html = [
    `<h1>${input.title}</h1>`,
    `<p>Code: ${input.code}</p>`,
    `<p>Credits: ${input.credits ?? "6 ECTS"}</p>`,
    input.periodRaw ? `<p>Period: ${input.periodRaw}</p>` : "",
    input.language ? `<p>Language: ${input.language}</p>` : "",
    `<p id="contents">Contenidos sintéticos de ${input.title}.</p>`,
    `<p id="outcomes">Resultados sintéticos de ${input.title}.</p>`,
  ].join("\n");

  const { extraction, fragments } = await extractCapture({
    captureId,
    profile,
    files: {
      get: async () => Buffer.from(html),
      put: async () => {
        throw new Error("Unexpected file write");
      },
      exists: async () => true,
    },
  });
  const fieldFragmentRefs: FieldFragmentRefs = {};
  for (const fragment of fragments) {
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
      periodNormalized: input.periodNormalized,
    },
    ACTOR_TEAM,
  );
  await recordCaptureReview({
    captureId,
    decision: "published",
    decidedBy: ACTOR_TEAM,
    notes: "Revisión ficticia I3-05.",
  });
  await publishCourseEdition(draft.id, ACTOR_TEAM);
  return course.id;
}

async function seedComparisonScenario(withAlternative = false) {
  const tag = randomUUID().slice(0, 8);
  const originName = `Universidad Origen Comp ${tag}`;
  const destReadyName = `Universidad Destino Lista ${tag}`;
  const destUnknownName = `Universidad Destino Sin Confirmar ${tag}`;

  const originInstitutionId = await save("institution", {
    code: `CMP-ORIG-${tag}`,
    name: originName,
    country: "España",
    website: REGISTRY_URL,
  });
  const destReadyId = await save("institution", {
    code: `CMP-DEST-A-${tag}`,
    name: destReadyName,
    country: "Noruega",
    website: REGISTRY_URL,
  });
  const destUnknownId = await save("institution", {
    code: `CMP-DEST-B-${tag}`,
    name: destUnknownName,
    country: "Polonia",
    website: REGISTRY_URL,
  });
  const degreeId = await save("degree", {
    institutionId: originInstitutionId,
    name: `Grado Comp E2E ${tag}`,
    level: "Grado",
  });
  const studyPlanId = await save("studyPlan", {
    degreeId,
    code: `PLAN-CMP-${tag}`,
    validFrom: "2026-09-01",
  });

  await requireSavedId(
    saveRule(
      null,
      {
        institutionId: originInstitutionId,
        centreId: null,
        degreeId,
        studyPlanId: null,
        type: "period",
        status: "published",
        params: { compatible: { S1: ["S1", "anual"] } },
        validFrom: "2026-01-01",
        validUntil: null,
        sourceUrl: `${REGISTRY_URL}/norma-periodo`,
        sourceQuote: "Coincidencia de cuatrimestre S1.",
      },
      ACTOR_TEAM,
    ),
  );
  await requireSavedId(
    saveRule(
      null,
      {
        institutionId: originInstitutionId,
        centreId: null,
        degreeId,
        studyPlanId: null,
        type: "language",
        status: "published",
        params: { evidence: "declared_or_accredited", match: "any" },
        validFrom: "2026-01-01",
        validUntil: null,
        sourceUrl: `${REGISTRY_URL}/norma-idioma`,
        sourceQuote: "Idioma acreditado o declarado.",
      },
      ACTOR_TEAM,
    ),
  );

  const programmeId = await requireSavedId(
    saveProgramme(
      null,
      {
        code: `CMP-PROG-${tag}`,
        name: "Movilidad Europea Ficticia",
        sourceUrl: REGISTRY_URL,
        sourceQuote: "Programa ficticio de movilidad.",
      },
      ACTOR_TEAM,
    ),
  );
  const callId = await requireSavedId(
    saveCall(
      null,
      {
        programmeId,
        institutionId: originInstitutionId,
        academicYear: "2026-27",
        title: `Convocatoria 2026-27 (${tag})`,
        applicationOpensAt: "2026-11-01",
        applicationClosesAt: "2026-12-20",
        deadlines: [
          {
            key: "solicitud",
            label: "Plazo de solicitud general",
            startsAt: "2026-11-01",
            endsAt: "2026-12-20",
            sourceUrl: DEADLINE_URL,
            sourceQuote: "Del 1 de noviembre al 20 de diciembre.",
          },
        ],
        sourceUrl: DEADLINE_URL,
        sourceQuote: "Convocatoria ficticia 2026-27.",
      },
      ACTOR_TEAM,
    ),
  );

  const destinationCentreId = await save("centre", {
    institutionId: destReadyId,
    name: "Escuela de Artes Ficticia",
  });
  const agrA = await requireSavedId(
    saveAgreement(
      null,
      {
        programmeId,
        originInstitutionId,
        destinationInstitutionId: destReadyId,
        destinationCentreId,
        code: `AGR-A-${tag}`,
        validFrom: "2026-01-01",
        validUntil: "2028-12-31",
        sourceUrl: `${REGISTRY_URL}/convenio-a`,
        sourceQuote: "El convenio A cubre la Escuela de Artes Ficticia.",
      },
      ACTOR_TEAM,
    ),
  );
  const agrB = await requireSavedId(
    saveAgreement(
      null,
      {
        programmeId,
        originInstitutionId,
        destinationInstitutionId: destUnknownId,
        code: `AGR-B-${tag}`,
        validFrom: "2026-01-01",
        validUntil: "2028-12-31",
        sourceUrl: REGISTRY_URL,
        sourceQuote: "Convenio ficticio B.",
      },
      ACTOR_TEAM,
    ),
  );

  const offerAId = await requireSavedId(
    saveOffer(
      null,
      {
        callId,
        agreementId: agrA,
        degreeId,
        places: 3,
        months: "5",
        level: "Grado",
        languages: ["Inglés"],
        sourceUrl: `${REGISTRY_URL}/oferta-a`,
        sourceQuote: "3 plazas en destino A.",
      },
      ACTOR_TEAM,
    ),
  );
  await requireSavedId(
    saveOffer(
      null,
      {
        callId,
        agreementId: agrB,
        degreeId,
        places: 2,
        months: "5",
        level: "Grado",
        languages: [],
        sourceUrl: `${REGISTRY_URL}/oferta-b`,
        sourceQuote: "2 plazas en destino B.",
      },
      ACTOR_TEAM,
    ),
  );

  const alternativeId = withAlternative
    ? await requireSavedId(
        saveOffer(
          null,
          {
            callId,
            agreementId: agrA,
            degreeId,
            places: 1,
            months: "10",
            languages: ["Francés"],
            languageRequirement: "B2",
            sourceUrl: `${REGISTRY_URL}/alternativa`,
            sourceQuote: "Una plaza de diez meses en francés con requisito B2.",
          },
          ACTOR_TEAM,
        ),
      )
    : null;

  const sql = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  try {
    await seedPublishedDestinationGuide(sql, {
      institutionId: destReadyId,
      code: `CMP-DB-${tag}`,
      title: "Database Systems Comp",
      periodRaw: "S1",
      periodNormalized: "S1",
      language: "Inglés",
    });
    await seedPublishedDestinationGuide(sql, {
      institutionId: destUnknownId,
      code: `CMP-UNK-${tag}`,
      title: "Seminar Unknown Meta",
      periodRaw: null,
      periodNormalized: "desconocido",
      language: null,
    });
  } finally {
    await sql.end();
    await closeDb();
  }

  return {
    originInstitutionId,
    degreeId,
    studyPlanId,
    destReadyId,
    destReadyName,
    destUnknownId,
    destUnknownName,
    offerAId,
    alternativeId,
  };
}

test("a visitor is redirected to sign in on /estudiante/comparar and gets 401 on /api/estudiante/cribado", async ({
  page,
  request,
}) => {
  await page.goto(COMPARISON_PATH);
  await expectPath(page, "/entrar");
  expect(new URL(page.url()).searchParams.get("siguiente")).toBe(
    COMPARISON_PATH,
  );

  const apiRes = await request.get("/api/estudiante/cribado");
  expect(apiRes.status()).toBe(401);
  expect(apiRes.headers()["cache-control"]).toBe("private, no-store");
});

test("course disclosures retain opposite language verdicts and open by keyboard", async ({
  page,
}) => {
  const scenario = await seedComparisonScenario();
  const sql = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  try {
    for (const i of [1, 2, 3, 4]) {
      await seedPublishedDestinationGuide(sql, {
        institutionId: scenario.destReadyId,
        code: `LANG-${i}`,
        title: `Language sample ${i}`,
        periodRaw: "S1",
        periodNormalized: "S1",
        language: i === 4 ? "Francés" : "Inglés",
      });
    }
  } finally {
    await sql.end();
    await closeDb();
  }

  await signUpAndVerify(page, newEmail());

  const ctxRes = await page.request.put("/api/estudiante/contexto", {
    data: {
      institutionId: scenario.originInstitutionId,
      degreeId: scenario.degreeId,
      studyPlanId: scenario.studyPlanId,
      academicYear: "2026-27",
      period: "S1",
      languages: ["Español", "Inglés"],
      originCourseIds: [],
    },
  });
  expect(ctxRes.status()).toBe(201);

  await page.goto(COMPARISON_PATH);
  await page
    .locator("a[data-destination-row]", { hasText: scenario.destReadyName })
    .click();
  await expect(page).toHaveURL(/destino=/);
  const detail = page.getByRole("region", { name: scenario.destReadyName });
  const excluded = detail
    .getByRole("link", { name: /Ver norma de idioma \(no cumple\)/ })
    .locator("..");
  await expect(excluded.getByText(/Language sample 4/)).toBeVisible();
  const summary = detail
    .locator("summary")
    .filter({ hasText: "de idioma (cumple)" });
  await expect(summary).toHaveAccessibleName(
    "Ver las 4 asignaturas afectadas de idioma (cumple)",
  );
  const list = summary.locator("..").getByRole("list");
  await expect(list).toBeHidden();
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(list.getByRole("listitem")).toHaveCount(4);
  await expect(list.getByText(/Language sample 1/)).toBeVisible();
  await expect(list.getByText(/Language sample 4/)).toHaveCount(0);
  await checkAxe(page);
  await summary.press("Space");
  await expect(list).toBeHidden();
});

test("student compares studied destinations with viability, unknown metadata kept as No confirmado, sourced deadlines, WCAG 2.2 AA, and private isolation", async ({
  page,
  browser,
}) => {
  const scenario = await seedComparisonScenario();

  await signUpAndVerify(page, newEmail());

  const ctxRes = await page.request.put("/api/estudiante/contexto", {
    data: {
      institutionId: scenario.originInstitutionId,
      degreeId: scenario.degreeId,
      studyPlanId: scenario.studyPlanId,
      academicYear: "2026-27",
      period: "S1",
      languages: ["Español", "Inglés"],
      originCourseIds: [],
    },
  });
  expect(ctxRes.status()).toBe(201);

  // Add the second destination (unknown period/language) via API with a personal note.
  const interestBRes = await page.request.post("/api/estudiante/destinos", {
    data: {
      destinationInstitutionId: scenario.destUnknownId,
      priority: 2,
      notes: "Revisar idioma de prácticas antes de decidir.",
    },
  });
  expect(interestBRes.status()).toBe(201);
  const interestBPayload = (await interestBRes.json()) as {
    interest: { id: string };
  };

  await page.goto("/estudiante");
  await page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: "Destinos", exact: true })
    .click();
  await expectPath(page, COMPARISON_PATH);

  // The Explorer (M6-10, #223) lists the whole offer and remembers the real
  // degree, period and empty selection with a link to /estudiante/asignaturas.
  await expect(
    page.getByRole("heading", { level: 1, name: /^Busco un destino/ }),
  ).toBeVisible();
  const reminder = page.getByRole("region", {
    name: "Tu contexto y selección de origen",
  });
  await expect(reminder.getByText("Primer semestre")).toBeVisible();
  await expect(reminder.getByText("Sin asignaturas elegidas")).toBeVisible();
  await expect(
    reminder.getByRole("link", { name: "Elegir asignaturas" }),
  ).toHaveAttribute("href", "/estudiante/asignaturas");

  // The bookmark adds the ready destination to «en estudio» right from its card.
  await page
    .getByRole("button", {
      name: `Añadir ${scenario.destReadyName} a destinos en estudio`,
    })
    .click();
  await expect(
    page.getByRole("button", {
      name: `Quitar ${scenario.destReadyName} de destinos en estudio`,
    }),
  ).toHaveAttribute("aria-pressed", "true");

  // «Solo en estudio» keeps both studied destinations.
  await page.getByRole("button", { name: "Buscar y filtrar" }).click();
  await page.getByRole("link", { name: /^Solo en estudio/ }).click();
  await expect(page).toHaveURL(/filtro=estudio/);
  const results = page.getByRole("region", { name: /destinos?$/ });
  await expect(results.getByText(scenario.destReadyName)).toBeVisible();
  await expect(results.getByText(scenario.destUnknownName)).toBeVisible();

  // Fixed recommendation disclaimer and zero forbidden academic endorsement words.
  await expect(page.getByText(ANALYSIS_DISCLAIMER)).toBeVisible();

  // The ready destination in detail: honest status, sourced deadline.
  await page
    .locator("a[data-destination-row]", { hasText: scenario.destReadyName })
    .click();
  await expect(page).toHaveURL(/destino=/);
  const detail = page.getByRole("region", { name: scenario.destReadyName });
  await expect(detail.getByText("Sin obstáculos conocidos")).toBeVisible();
  await expect(detail.getByText("Plazo de solicitud general")).toBeVisible();
  await expect(
    detail.getByText("1 de noviembre de 2026 – 20 de diciembre de 2026"),
  ).toBeVisible();
  await expect(
    detail.getByRole("link", { name: /^Ver fuente del plazo/ }),
  ).toHaveAttribute("href", DEADLINE_URL);
  // Every verdict keeps the rule of the centre that backs it, with its quote
  // and source, plus the candidates and the offer's source.
  await expect(
    detail.getByRole("heading", { name: "Normas de tu centro" }),
  ).toBeVisible();
  await expect(
    detail.getByText("Coincidencia de cuatrimestre S1."),
  ).toBeVisible();
  await expect(
    detail.getByRole("link", { name: /^Ver norma de periodo/ }),
  ).toHaveAttribute("href", `${REGISTRY_URL}/norma-periodo`);
  await expect(
    detail.getByRole("link", { name: /^Ver norma de idioma/ }),
  ).toHaveAttribute("href", `${REGISTRY_URL}/norma-idioma`);
  await expect(detail.getByText(/\d+ candidatas? \(/)).toBeVisible();
  await expect(
    detail.getByRole("link", { name: /^Ver fuente de la oferta/ }).first(),
  ).toBeVisible();
  await expect(
    detail.getByText(/Centro de destino.*Escuela de Artes Ficticia/),
  ).toBeVisible();
  await expect(
    detail.getByText("El convenio A cubre la Escuela de Artes Ficticia."),
  ).toBeVisible();
  await expect(
    detail.getByText("Convocatoria ficticia 2026-27."),
  ).toBeVisible();
  await expect(
    detail.locator(`a[href="${REGISTRY_URL}/convenio-a"]`),
  ).toHaveAttribute("rel", "noopener noreferrer");

  // Unknown metadata stays eligible as «No confirmado», never discarded, and
  // the student's own note is there.
  await page
    .locator("a[data-destination-row]", { hasText: scenario.destUnknownName })
    .click();
  const unknown = page.getByRole("region", { name: scenario.destUnknownName });
  await expect(unknown.getByText("Con datos por confirmar")).toBeVisible();
  await expect(unknown.getByText("Convenio ficticio B.")).toBeVisible();
  await expect(unknown.getByText(/Escuela de Artes Ficticia/)).toHaveCount(0);
  await expect(
    unknown.getByText(/ningún análisis registrado para este destino/),
  ).toBeVisible();
  await expect(unknown.getByText("No confirmado").first()).toBeVisible();
  await expect(
    unknown.getByText("Revisar idioma de prácticas antes de decidir."),
  ).toBeVisible();

  // Keyboard (M6-10, block 3): arrows move between rows, Enter opens one
  // and takes the focus to its detail. Neither has an analysis yet, so both
  // are in their own block (M6-20).
  const cards = page
    .getByRole("list", { name: "Destinos sin analizar" })
    .locator("a[data-destination-row]");
  await expect(cards).toHaveCount(2);
  await cards.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(cards.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(cards.first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(cards.first()).toHaveAttribute("aria-current", "true");
  await expect(page.locator("#detalle")).toBeFocused();
  const selectedUrl = page.url();
  await page.keyboard.press("Escape");
  await expect(cards.first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#detalle")).toBeFocused();
  await expect(page).toHaveURL(selectedUrl);

  // The palette finds any destination of the offer and opens its detail.
  await page
    .getByRole("button", { name: /Buscar asignatura, destino o sección/ })
    .click();
  const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
  await palette
    .getByRole("combobox", { name: "Buscar asignatura, destino o sección" })
    .fill(scenario.destUnknownName);
  await expect(
    palette.getByRole("option", { name: new RegExp(scenario.destUnknownName) }),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(
    page.getByRole("region", { name: scenario.destUnknownName }),
  ).toBeVisible();

  const bodyText = (await page.locator("body").textContent()) ?? "";
  expect(containsForbiddenAcademicTerm(bodyText)).toBe(false);

  await checkAxe(page);

  // On a phone the detail opens in the shared bottom sheet; Escape closes it.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${COMPARISON_PATH}?filtro=estudio`);
  await page
    .locator("a[data-destination-row]", { hasText: scenario.destReadyName })
    .click();
  const sheet = page.getByRole("dialog", { name: scenario.destReadyName });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText("Sin obstáculos conocidos")).toBeVisible();
  await checkAxe(page);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });

  // Negative actor: another student cannot read Student A's studied destination (403).
  const otherContext = await browser.newContext();
  await attachRandomAuthIp(otherContext);
  const otherPage = await otherContext.newPage();
  try {
    await signUpAndVerify(otherPage, newEmail());
    const foreignRes = await otherPage.request.get(
      `/api/estudiante/destinos/${interestBPayload.interest.id}`,
    );
    expect(foreignRes.status()).toBe(403);
    expect(foreignRes.headers()["cache-control"]).toBe("private, no-store");
  } finally {
    await otherContext.close();
  }
});

test("a bookmark never selects one of two offers by position and the saved offer survives reload (#281)", async ({
  page,
}) => {
  const scenario = await seedComparisonScenario(true);
  await signUpAndVerify(page, newEmail());
  const context = await page.request.put("/api/estudiante/contexto", {
    data: {
      institutionId: scenario.originInstitutionId,
      degreeId: scenario.degreeId,
      studyPlanId: scenario.studyPlanId,
      academicYear: "2026-27",
      period: "S1",
      languages: ["Francés"],
      originCourseIds: [],
    },
  });
  expect(context.status()).toBe(201);
  await page.goto(`${COMPARISON_PATH}?destino=${scenario.destReadyId}`);
  const detail = page.getByRole("region", { name: scenario.destReadyName });
  // The alternative offer is not an additional destination or analysis.
  const coverage = page.getByText(
    "2 destinos ofertados · 0 con análisis completo · 0 con análisis parcial",
    { exact: true },
  );
  await expect(coverage).toBeVisible();
  await expect(
    detail.getByText(
      /ninguna asignatura publicada queda como candidata con las normas citadas/,
    ),
  ).toBeVisible();
  await expect(detail.getByText("5 meses · Inglés")).toBeVisible();
  await expect(detail.getByText("10 meses · Francés · B2")).toBeVisible();
  await expect(detail.getByText("Plazo de solicitud general")).toHaveCount(1);
  await checkAxe(page);
  const added = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/estudiante/destinos") &&
      r.request().method() === "POST",
  );
  // Beside the detail the row has no room for its bookmark: the detail has it.
  await detail.getByRole("button", { name: "Añadir a estudio" }).click();
  const response = await added;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON()).toEqual({
    destinationInstitutionId: scenario.destReadyId,
  });
  await expect(
    detail.getByRole("button", { name: "Quitar de estudio" }),
  ).toBeVisible();
  // Read back the persisted bookmark after the UI refresh.
  const saved = await page.request.get("/api/estudiante/destinos");
  expect(saved.ok()).toBe(true);
  const { interests } = await saved.json();
  expect(interests).toMatchObject([
    { destinationInstitutionId: scenario.destReadyId, offerId: null },
  ]);
  const [interest] = interests;
  // Use the existing owner API to simulate a previously saved preference.
  const updated = await page.request.patch(
    `/api/estudiante/destinos/${interest.id}`,
    {
      data: { offerId: scenario.alternativeId },
    },
  );
  expect(updated.ok()).toBe(true);
  await page.reload();
  await expect(coverage).toBeVisible();
  await expect(detail.getByText(/universidad de destino/)).toBeVisible();
  await expect(detail.getByText("10 meses", { exact: true })).toBeVisible();
  await expect(detail.getByText("Francés · B2", { exact: true })).toBeVisible();
  await expect(
    detail.getByRole("link", { name: /^Ver fuente de la oferta/ }),
  ).toHaveAttribute("href", `${REGISTRY_URL}/alternativa`);
  await expect(detail.getByText("5 meses · Inglés")).toHaveCount(0);
});

async function seedFirstVisitExplorerScenario() {
  const tag = randomUUID().slice(0, 8);
  const originInstitutionId = await save("institution", {
    code: `EXP-ORIG-${tag}`,
    name: `Universidad Origen Exp ${tag}`,
    country: "España",
    website: REGISTRY_URL,
  });
  const degreeName = `Grado Explorador E2E ${tag}`;
  const degreeId = await save("degree", {
    institutionId: originInstitutionId,
    name: degreeName,
    level: "Grado",
  });
  const studyPlanId = await save("studyPlan", {
    degreeId,
    code: `PLAN-EXP-${tag}`,
    validFrom: "2026-09-01",
  });
  const emptyDegreeName = `Grado Sin Oferta E2E ${tag}`;
  const emptyDegreeId = await save("degree", {
    institutionId: originInstitutionId,
    name: emptyDegreeName,
    level: "Grado",
  });
  const unplannedDegreeId = await save("degree", {
    institutionId: originInstitutionId,
    name: `Grado Sin Plan E2E ${tag}`,
    level: "Grado",
  });
  const emptyStudyPlanId = await save("studyPlan", {
    degreeId: emptyDegreeId,
    code: `PLAN-EMPTY-${tag}`,
    validFrom: "2026-09-01",
  });

  const programmeId = await requireSavedId(
    saveProgramme(
      null,
      {
        code: `EXP-PROG-${tag}`,
        name: "Movilidad Europea Explorador",
        sourceUrl: REGISTRY_URL,
        sourceQuote: "Programa ficticio para pruebas #223.",
      },
      ACTOR_TEAM,
    ),
  );
  const callId = await requireSavedId(
    saveCall(
      null,
      {
        programmeId,
        institutionId: originInstitutionId,
        academicYear: "2026-27",
        title: `Convocatoria Explorador 2026/27 (${tag})`,
        applicationOpensAt: "2026-11-01",
        applicationClosesAt: "2026-12-20",
        deadlines: [
          {
            key: "subsanacion",
            label: "Subsanación",
            startsAt: null,
            endsAt: "2026-12-22",
            sourceUrl: `${DEADLINE_URL}/correcciones`,
            sourceQuote: "Correcciones hasta el 22 de diciembre.",
          },
        ],
        sourceUrl: DEADLINE_URL,
        sourceQuote: "Solicitudes del 1 de noviembre al 20 de diciembre.",
      },
      ACTOR_TEAM,
    ),
  );

  const destinations: { id: string; name: string }[] = [];
  for (let index = 1; index <= 8; index++) {
    const num = String(index).padStart(2, "0");
    const name = `Universidad Destino ${num} ${tag}`;
    const destId = await save("institution", {
      code: `EXP-D${num}-${tag}`,
      name,
      country: index % 2 === 0 ? "DE" : "NO",
      website: REGISTRY_URL,
    });
    const agreementId = await requireSavedId(
      saveAgreement(
        null,
        {
          programmeId,
          originInstitutionId,
          destinationInstitutionId: destId,
          code: `AGR-EXP-${num}-${tag}`,
          validFrom: "2026-01-01",
          validUntil: "2028-12-31",
          sourceUrl: REGISTRY_URL,
          sourceQuote: `Convenio ficticio ${num}.`,
        },
        ACTOR_TEAM,
      ),
    );
    await requireSavedId(
      saveOffer(
        null,
        {
          callId,
          agreementId,
          degreeId,
          places: index,
          months: "5",
          level: "Grado",
          languages: ["Inglés"],
          sourceUrl: `${REGISTRY_URL}/oferta-${num}`,
          sourceQuote: `${index} plazas en destino ${num}.`,
        },
        ACTOR_TEAM,
      ),
    );
    destinations.push({ id: destId, name });
  }

  let originCourse1Id: string;
  let originCourse2Id: string;
  let staleOriginCourseId: string;

  const sql = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  try {
    originCourse1Id = await seedPublishedDestinationGuide(sql, {
      institutionId: originInstitutionId,
      code: `ORIG-1-${tag}`,
      title: "Fundamentos de Programación",
      credits: "6 ECTS",
      periodRaw: "S1",
      periodNormalized: "S1",
      language: "Español",
    });
    originCourse2Id = await seedPublishedDestinationGuide(sql, {
      institutionId: originInstitutionId,
      code: `ORIG-2-${tag}`,
      title: "Bases de Datos",
      credits: "4.5 ECTS",
      periodRaw: "S1",
      periodNormalized: "S1",
      language: "Español",
    });
    const stale = await resolveCourse(
      {
        institutionId: originInstitutionId,
        code: `ORIG-STALE-${tag}`,
        title: "Asignatura Antigua Sin Guía",
      },
      ACTOR_TEAM,
    );
    staleOriginCourseId = stale.id;

    for (const courseId of [
      originCourse1Id,
      originCourse2Id,
      staleOriginCourseId,
    ]) {
      await associatePlanCourse({ studyPlanId, courseId }, ACTOR_TEAM);
    }
    await associatePlanCourse(
      { studyPlanId: emptyStudyPlanId, courseId: originCourse1Id },
      ACTOR_TEAM,
    );

    const firstDest = destinations[0];
    if (firstDest) {
      await seedPublishedDestinationGuide(sql, {
        institutionId: firstDest.id,
        code: `DEST-1-${tag}`,
        title: "Distributed Databases",
        credits: "6 ECTS",
        periodRaw: "S1",
        periodNormalized: "S1",
        language: "Inglés",
      });
    }
  } finally {
    await sql.end();
    await closeDb();
  }

  return {
    tag,
    originInstitutionId,
    degreeId,
    degreeName,
    studyPlanId,
    emptyDegreeId,
    emptyDegreeName,
    emptyStudyPlanId,
    unplannedDegreeId,
    originCourse1Id,
    originCourse2Id,
    staleOriginCourseId,
    destinations,
  };
}

test("a saved course outside the current plan cannot contribute credits (#268)", async ({
  page,
}) => {
  const scenario = await seedFirstVisitExplorerScenario();
  await signUpAndVerify(page, newEmail());
  const selection = {
    institutionId: scenario.originInstitutionId,
    academicYear: "2026-27",
    period: "S1",
    languages: ["Español", "Inglés"],
    originCourseIds: [scenario.originCourse1Id, scenario.originCourse2Id],
  };
  const changePlan = async (degreeId: string, studyPlanId: string | null) => {
    const response = await page.request.put("/api/estudiante/contexto", {
      data: { ...selection, degreeId, studyPlanId },
    });
    expect(response.ok()).toBe(true);
    expect((await response.json()).context.originCourseIds).toEqual(
      selection.originCourseIds,
    );
    await page.goto(COMPARISON_PATH);
  };
  const reminder = page.getByRole("region", {
    name: "Tu contexto y selección de origen",
  });
  await changePlan(scenario.degreeId, scenario.studyPlanId);
  await expect(reminder).toContainText("10,5 ECTS");
  for (const plan of [scenario.emptyStudyPlanId, null]) {
    await changePlan(scenario.emptyDegreeId, plan);
    await expect(reminder).toContainText(
      "1 asignatura que no tenemos en tu plan actual",
    );
    await expect(reminder).not.toContainText("ECTS");
    await expect(reminder).not.toContainText("sin guía publicada");
    // The course has its guide: it is not waiting for one.
    await page.goto("/estudiante/fuentes/tuyas");
    await expect(
      page.getByRole("heading", { name: /^No tenemos .+ en tu plan actual$/ }),
    ).toHaveCount(2);
    await expect(page.getByText("No hemos encontrado")).toHaveCount(0);
  }
  await page.goto("/estudiante/asignaturas");
  await expect(
    page.getByText("No la tenemos en tu plan", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      /^No tenemos 1 asignatura de tu selección en tu plan actual/,
    ),
  ).toBeVisible();
  await expect(page.getByText(/guía no está disponible/)).toHaveCount(0);
  await expect(
    page.getByText(/1 sin créditos confirmados/).first(),
  ).toBeVisible();

  // Without any plan it cannot be said that a course is outside it.
  const [destination] = scenario.destinations;
  const studied = await page.request.post("/api/estudiante/destinos", {
    data: { destinationInstitutionId: destination?.id },
  });
  expect(studied.ok()).toBe(true);
  await changePlan(scenario.unplannedDegreeId, null);
  await expect(reminder).toContainText(
    "No se puede comprobar si 2 asignaturas pertenecen a tu plan actual",
  );
  await expect(reminder).not.toContainText("que no tenemos en tu plan");
  await expect(reminder).not.toContainText("sin guía publicada");
  await page.goto("/estudiante");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "no se puede comprobar tu plan de estudios",
  );
  await expect(page.getByText(/no tenemos .+ en tu plan/i)).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Revisar mi perfil" }).first(),
  ).toHaveAttribute("href", "/estudiante/contexto");
  await checkAxe(page);

  // Nor that its guide is missing, in the plan, the proposal or the selection.
  const noGuide = page.getByText(/sin guía publicada|no hay una guía/i);
  const unsure = page
    .getByText("No se puede comprobar si es de tu plan de estudios")
    .filter({ visible: true });
  await page.goto("/estudiante/plan");
  await expect(unsure).toHaveCount(2);
  await expect(
    page.getByText(/^No se puede comprobar si esta asignatura pertenece/),
  ).toBeVisible();
  await expect(noGuide).toHaveCount(0);
  await checkAxe(page);
  const drafted = await page.request.put(
    "/api/estudiante/propuestas/borradores",
    {
      data: {
        destinationInstitutionId: destination?.id,
        title: "Propuesta ficticia",
        academicYear: "2026-27",
        period: "S1",
        blocks: [],
        doubts: [],
      },
    },
  );
  expect(drafted.status()).toBe(201);
  const { draft } = await drafted.json();
  await page.goto(`/estudiante/propuestas/${draft.id}`);
  await expect(unsure).toHaveCount(2);
  await expect(noGuide).toHaveCount(0);
  await page.goto("/estudiante/asignaturas");
  await expect(
    page.getByRole("heading", {
      name: "No se puede comprobar tu plan de estudios",
    }),
  ).toBeVisible();
  await expect(page.getByText(/guía no disponible/i)).toHaveCount(0);
  await checkAxe(page);

  // Outside a known plan, its guide is not what is missing either.
  await changePlan(scenario.emptyDegreeId, scenario.emptyStudyPlanId);
  await page.goto("/estudiante/plan");
  await expect(
    page.getByText("No la tenemos en tu plan actual").filter({ visible: true }),
  ).toHaveCount(1);
  await expect(noGuide).toHaveCount(0);
  await changePlan(scenario.degreeId, scenario.studyPlanId);
  await expect(reminder).toContainText("10,5 ECTS");
});

test("first-visit Explorer shows provable ECTS, handles stale selection, empty offer, shortcut search, internal scroll, and direct analysis without saving (#223)", async ({
  page,
}) => {
  const scenario = await seedFirstVisitExplorerScenario();
  await signUpAndVerify(page, newEmail());

  // 1. Empty offer for degree preserves profile & selection and explains clearly.
  const emptyOfferCtx = await page.request.put("/api/estudiante/contexto", {
    data: {
      institutionId: scenario.originInstitutionId,
      degreeId: scenario.emptyDegreeId,
      studyPlanId: scenario.emptyStudyPlanId,
      academicYear: "2026-27",
      period: "S1",
      languages: ["Español", "Inglés"],
      originCourseIds: [scenario.originCourse1Id],
    },
  });
  expect(emptyOfferCtx.status()).toBe(201);

  await page.goto(COMPARISON_PATH);
  const emptyReminder = page.getByRole("region", {
    name: "Tu contexto y selección de origen",
  });
  await expect(emptyReminder.getByText(scenario.emptyDegreeName)).toBeVisible();
  await expect(
    emptyReminder.getByText("1 asignatura de origen (6 ECTS)"),
  ).toBeVisible();
  await expect(
    emptyReminder.getByRole("link", { name: "Editar selección" }),
  ).toHaveAttribute("href", "/estudiante/asignaturas");
  await expect(
    page.getByText("Aún no hay oferta publicada para tu titulación"),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Volver a Inicio" }),
  ).toHaveAttribute("href", "/estudiante");
  await expect(
    page.getByRole("link", { name: "Ver tus asignaturas" }),
  ).toHaveAttribute("href", "/estudiante/asignaturas");
  await checkAxe(page);

  // 2. Stale/old selection (one chosen course lacks a published guide):
  // never shows an unproven ECTS total.
  const staleCtx = await page.request.put("/api/estudiante/contexto", {
    data: {
      institutionId: scenario.originInstitutionId,
      degreeId: scenario.degreeId,
      studyPlanId: scenario.studyPlanId,
      academicYear: "2026-27",
      period: "S1",
      languages: ["Español", "Inglés"],
      originCourseIds: [scenario.originCourse1Id],
    },
  });
  expect(staleCtx.status()).toBe(200);
  const { context: legacyContext } = await staleCtx.json();
  const sql = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  try {
    await sql.query(
      "UPDATE mobility.student_context SET origin_course_ids = $1 WHERE id = $2",
      [
        [scenario.originCourse1Id, scenario.staleOriginCourseId],
        legacyContext.id,
      ],
    );
  } finally {
    await sql.end();
  }

  await page.goto(COMPARISON_PATH);
  const staleReminder = page.getByRole("region", {
    name: "Tu contexto y selección de origen",
  });
  await expect(
    staleReminder.getByText("2 asignaturas de origen"),
  ).toBeVisible();
  await expect(staleReminder.getByText("1 sin guía publicada")).toBeVisible();
  await expect(staleReminder).not.toContainText("ECTS");

  await page.locator("a[data-destination-row]").first().click();

  // A separate correction deadline must not hide the application window (#281).
  const application = page
    .getByRole("listitem")
    .filter({ has: page.getByText("Plazo de solicitud", { exact: true }) });
  await expect(
    application.getByText("Solicitudes del 1 de noviembre al 20 de diciembre."),
  ).toBeVisible();
  await expect(
    application.getByRole("link", { name: /^Ver fuente del plazo/ }),
  ).toHaveAttribute("href", DEADLINE_URL);
  const correction = page
    .getByRole("listitem")
    .filter({ has: page.getByText("Subsanación", { exact: true }) });
  await expect(
    correction.getByText("Correcciones hasta el 22 de diciembre."),
  ).toBeVisible();
  await expect(
    correction.getByRole("link", { name: /^Ver fuente del plazo/ }),
  ).toHaveAttribute("href", `${DEADLINE_URL}/correcciones`);

  // 3. Full UI journey from saved profile -> Inicio -> /estudiante/asignaturas
  // -> choose 2 courses (6 + 4.5 = 10,5 ECTS) & save -> Inicio -> Explorador
  // -> «Editar selección» -> edit to 1 course (6 ECTS) & save -> Explorador.
  const profileOnlyCtx = await page.request.put("/api/estudiante/contexto", {
    data: {
      institutionId: scenario.originInstitutionId,
      degreeId: scenario.degreeId,
      studyPlanId: scenario.studyPlanId,
      academicYear: "2026-27",
      period: "S1",
      languages: ["Español", "Inglés"],
      originCourseIds: [],
    },
  });
  expect(profileOnlyCtx.status()).toBe(200);

  await page.goto("/estudiante");
  await expect(
    page.getByRole("heading", { name: "Elige tus asignaturas", level: 1 }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Elegir asignaturas" }).click();
  await expectPath(page, "/estudiante/asignaturas");

  await page.getByLabel(`ORIG-1-${scenario.tag}`, { exact: false }).check();
  await page.getByLabel(`ORIG-2-${scenario.tag}`, { exact: false }).check();
  await page.getByRole("button", { name: "Guardar selección" }).click();
  await expect(page).toHaveURL(/\/estudiante\?asignaturas=guardadas$/);
  await expect(
    page.getByRole("heading", { name: "Explora tus destinos", level: 1 }),
  ).toBeVisible();

  const exploreLink = page
    .getByRole("link", { name: "Explorar destinos" })
    .first();
  await expect(exploreLink).toHaveAttribute("href", COMPARISON_PATH);
  await exploreLink.click();
  await expectPath(page, COMPARISON_PATH);

  const validReminder = page.getByRole("region", {
    name: "Tu contexto y selección de origen",
  });
  await expect(validReminder.getByText(scenario.degreeName)).toBeVisible();
  await expect(
    validReminder.getByText("2 asignaturas de origen (10,5 ECTS)"),
  ).toBeVisible();
  const editSelectionLink = validReminder.getByRole("link", {
    name: "Editar selección",
  });
  await expect(editSelectionLink).toHaveAttribute(
    "href",
    "/estudiante/asignaturas",
  );

  // Jump from Explorer back to /estudiante/asignaturas, edit selection, save, and return.
  await editSelectionLink.click();
  await expectPath(page, "/estudiante/asignaturas");
  await expect(
    page.getByLabel(`ORIG-1-${scenario.tag}`, { exact: false }),
  ).toBeChecked();
  await expect(
    page.getByLabel(`ORIG-2-${scenario.tag}`, { exact: false }),
  ).toBeChecked();
  await page.getByLabel(`ORIG-2-${scenario.tag}`, { exact: false }).uncheck();
  await page.getByRole("button", { name: "Guardar selección" }).click();
  await expect(page).toHaveURL(/\/estudiante\?asignaturas=guardadas$/);
  await page.getByRole("link", { name: "Explorar destinos" }).first().click();
  await expectPath(page, COMPARISON_PATH);
  await expect(
    page
      .getByRole("region", { name: "Tu contexto y selección de origen" })
      .getByText("1 asignatura de origen (6 ECTS)"),
  ).toBeVisible();

  // Empty «Solo en estudio» state is distinct from no-offer and no-matches.
  await page.getByRole("button", { name: "Buscar y filtrar" }).click();
  await page.getByRole("link", { name: /^Solo en estudio/ }).click();
  await expect(page).toHaveURL(/filtro=estudio/);
  await expect(
    page.getByText("Aún no has guardado destinos en estudio"),
  ).toBeVisible();
  await page.getByRole("link", { name: "Ver todos los destinos" }).click();
  await expect(page).toHaveURL(new RegExp(`${COMPARISON_PATH}$`));

  // 4. Prominent no-JS GET search form + `/` shortcut + clear link.
  const searchForm = page.locator(
    `form[method="get"][action="${COMPARISON_PATH}"]`,
  );
  await expect(searchForm).toBeAttached();
  const searchInput = page.getByRole("searchbox", { name: "Buscar destino" });
  // `/` opens the panel with the field ready.
  await page.keyboard.press("/");
  await expect(searchForm).toBeVisible();
  await expect(searchInput).toBeFocused();
  await searchInput.fill("inexistente-xyz");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/q=inexistente-xyz/);
  await expect(
    page.getByText("Ningún destino cumple todos los filtros."),
  ).toBeVisible();
  await expect(searchForm).toBeHidden();
  await expect(
    page.getByRole("link", { name: "Quitar «inexistente-xyz»" }),
  ).toBeVisible();
  await page.keyboard.press("/");
  await expect(
    page.getByRole("link", { name: "Limpiar búsqueda" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Quitar filtros y búsqueda" }).click();
  await expect(page).toHaveURL(new RegExp(`${COMPARISON_PATH}$`));
  await expect(page.locator("input[type=search]")).toHaveValue("");

  // 5. Responsive internal scroll on desktop (1440x900) and mobile (390x844),
  // keeping the way to search above, with axe WCAG 2.2 AA in light and dark.
  await page.setViewportSize({ width: 1440, height: 900 });
  const listContainer = page.locator("[data-explorer-list]");
  await expect(listContainer).toBeVisible();
  const desktopScroll = await listContainer.evaluate((el) => {
    el.scrollTop = 200;
    return {
      overflows: el.scrollHeight > el.clientHeight,
      scrollTop: el.scrollTop,
    };
  });
  expect(desktopScroll.overflows).toBe(true);
  expect(desktopScroll.scrollTop).toBeGreaterThan(0);
  await expect(
    page.getByRole("button", { name: "Buscar y filtrar" }),
  ).toBeVisible();
  await checkAxe(page);

  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await expect(listContainer).toBeVisible();
  await checkAxe(page);
  await page.emulateMedia({ colorScheme: "light" });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  const mobileScroll = await listContainer.evaluate((el) => {
    el.scrollTop = 180;
    return {
      overflows: el.scrollHeight > el.clientHeight,
      scrollTop: el.scrollTop,
    };
  });
  expect(mobileScroll.overflows).toBe(true);
  expect(mobileScroll.scrollTop).toBeGreaterThan(0);
  await checkAxe(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();

  // 6. Direct «Analizar» action works WITHOUT saving the destination first.
  const firstDest = scenario.destinations[0];
  expect(firstDest).toBeDefined();
  if (!firstDest) return;
  const bookmark = page.getByRole("button", {
    name: `Añadir ${firstDest.name} a destinos en estudio`,
  });
  await expect(bookmark).toHaveAttribute("aria-pressed", "false");
  await page
    .locator("a[data-destination-row]", { hasText: firstDest.name })
    .click();
  const detail = page.getByRole("region", { name: firstDest.name });
  await detail
    .getByRole("button", { name: `Analizar ${firstDest.name}` })
    .click();
  await expect(page).toHaveURL(/\/estudiante\/analisis\/[0-9a-f-]+$/);

  // Confirm the destination was still not implicitly added to «en estudio».
  const interestsRes = await page.request.get("/api/estudiante/destinos");
  expect(interestsRes.status()).toBe(200);
  const interestsPayload = (await interestsRes.json()) as {
    interests: unknown[];
  };
  expect(interestsPayload.interests).toHaveLength(0);
});
