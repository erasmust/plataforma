import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import {
  createCourseDraft,
  type FieldFragmentRefs,
  publishCourseEdition,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import {
  containsForbiddenAcademicStatusTerm,
  PROPOSAL_RECOMMENDATION_NOTICE,
  PROPOSAL_UNOFFICIAL_MARK,
} from "@ea/mobility";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  recordCaptureReview,
  registerSource,
} from "@ea/sources";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { captureJourneyEvidence } from "./evidence.ts";
import {
  newEmail,
  signUpAndVerify,
  test,
  waitForAnimations,
} from "./helpers.ts";

const VERSIONS_API = "/api/estudiante/propuestas/versiones";
const TEAM = "synthetic-e2e-brief-team";
const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-e2e-brief",
  version: "1",
  format: "html",
  fields: {
    code: [{ labelPattern: /^Code$/ }],
    title: [{ selector: "h1" }],
    credits: [{ labelPattern: /^Credits$/ }],
    period: [{ labelPattern: /^Period$/ }],
    languages: [{ labelPattern: /^Language$/ }],
    contents: [{ selector: "#contents" }],
  },
};

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

async function checkAxe(page: Page) {
  await waitForAnimations(page);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    violations.filter(
      ({ impact }) => impact === "serious" || impact === "critical",
    ),
  ).toEqual([]);
}

/** A corrected guide of the same year: same code and name, 4 ECTS. */
async function publishCorrectedGuide(
  sql: pg.Pool,
  course: { id: string; institutionId: string; code: string; title: string },
) {
  const source = await registerSource({
    institutionId: course.institutionId,
    url: `https://example.test/m6-34/${randomUUID()}`,
    kind: "html",
    connector: profile.profileId,
  });
  const captureId = randomUUID();
  await sql.query(
    `INSERT INTO sources.capture (id, source_id, source_url, status, content_type, file_key, captured_at)
     VALUES ($1, $2, $3, 'downloaded', 'text/html', $4, $5)`,
    [
      captureId,
      source.id,
      `https://example.test/m6-34/${course.code}`,
      `captures/${randomUUID()}`,
      new Date(),
    ],
  );
  const { extraction, fragments } = await extractCapture({
    captureId,
    profile,
    files: {
      get: async () =>
        Buffer.from(
          `<h1>${course.title}</h1><p>Code: ${course.code}</p>
          <p>Credits: 4 ECTS</p><p>Period: S2</p><p>Language: Español</p>
          <p id="contents">Inferencia y regresión.</p>`,
        ),
      put: async () => {
        throw new Error("Unexpected file write");
      },
      exists: async () => true,
    },
  });
  const fieldFragmentRefs: FieldFragmentRefs = {};
  for (const { field, id } of fragments)
    if (field !== "section")
      fieldFragmentRefs[field] = [...(fieldFragmentRefs[field] ?? []), id];
  const draft = await createCourseDraft(
    {
      courseId: course.id,
      academicYear: "2026-27",
      extractionId: extraction.id,
      fieldFragmentRefs,
      periodNormalized: "S2",
    },
    TEAM,
  );
  await recordCaptureReview({
    captureId,
    decision: "published",
    decidedBy: TEAM,
    notes: "Revisión ficticia M6-34.",
  });
  await publishCourseEdition(draft.id, TEAM);
}

/** Bologna with its three equivalences in the second version. */
async function openProposal(page: Page) {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email);
  const {
    versions: [first],
  } = await (await page.request.get(VERSIONS_API)).json();
  const analysisId = first.snapshot.blocks[0].analysisId;
  const sql = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  try {
    const { rows } = await sql.query(
      "SELECT id FROM engine.analysis_block WHERE analysis_id = $1",
      [analysisId],
    );
    for (const { id } of rows) {
      const { drafts } = await (
        await page.request.get("/api/estudiante/propuestas/borradores")
      ).json();
      const draft = drafts.find((d: { id: string }) => d.id === first.draftId);
      const added = await page.request.post(
        "/api/estudiante/propuestas/bloques",
        {
          data: {
            analysisId,
            blockId: id,
            expectedDraftId: draft.id,
            expectedRevision: draft.revision,
          },
        },
      );
      expect(added.ok()).toBe(true);
    }
    return { email, first, sql };
  } catch (error) {
    await sql.end();
    throw error;
  }
}

async function saveVersion(page: Page, draftId: string) {
  await page.goto(`/estudiante/propuestas/${draftId}`);
  await page.getByRole("button", { name: "Guardar como versión" }).click();
  await expect(page.getByText("Guardada la versión 2.")).toBeVisible();
}

test("the student takes one sheet to coordination and copies the questions already written (M6-34)", async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.setTimeout(90_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { first, sql } = await openProposal(page);
  try {
    await saveVersion(page, first.draftId);
    const origin = first.snapshot.blocks[0].originItems.find(
      (i: { title: string }) => i.title === "Estadística II",
    );
    await publishCorrectedGuide(sql, {
      id: origin.courseId,
      institutionId: first.snapshot.originInstitution.id,
      code: origin.code,
      title: origin.title,
    });
  } finally {
    await sql.end();
  }

  await page.reload();
  await page
    .getByRole("link", { name: "Resumen para coordinación de la v2" })
    .first()
    .click();
  await expect(page).toHaveTitle(/Resumen para coordinación/);
  const sheet = page.getByRole("article", {
    name: "Resumen para coordinación",
  });
  await expect(sheet).toContainText(PROPOSAL_UNOFFICIAL_MARK);
  await expect(sheet).toContainText(PROPOSAL_RECOMMENDATION_NOTICE);
  // What waits for a decision goes before what waits for nothing.
  await expect(sheet.getByRole("heading", { level: 2 }).first()).toHaveText(
    /^Para decidir/,
  );
  await expect(
    sheet.getByRole("heading", { level: 3, name: "Equivalencia 1" }),
  ).toBeVisible();
  // Read the same day, the two guides are told apart by their role.
  await expect(
    sheet.getByRole("link", { name: /^La otra guía publicada de ese curso/ }),
  ).toBeVisible();
  // The quote of the destination alone does not hold the match.
  await expect(sheet).toContainText(
    "No hay una cita de la guía de Sistemas Operativos que la sostenga.",
  );
  await expect(sheet).not.toContainText("Con cita y sin dudas abiertas");
  await expect(sheet).toContainText(
    "La guía de Reti di Calcolatori no indica el idioma.",
  );

  const questions = page.getByRole("region", {
    name: "Tus preguntas, ya escritas",
  });
  await expect(questions).toContainText(
    "Pregunta primero por Estadística II e Inteligencia Artificial: de ellas dependen 12 ECTS.",
  );
  await expect(questions).toContainText(
    /Próxima fecha con fuente: Learning Agreement/,
  );
  const home = questions.getByRole("article", { name: /Coordinación/ });
  await expect(home.locator("[data-message-body]")).toContainText(
    /^Hola:\s+1\. ¿Qué créditos cuentan para Estadística II \(18492\) en 2026\/27: 6 ECTS, como en la guía que usa mi propuesta, o 4 ECTS, como en la otra guía publicada de ese curso\?/,
  );
  const office = questions.getByRole("article", {
    name: /Oficina internacional/,
  });
  await expect(office.locator("[data-message-body]")).toContainText(
    "In which language will Reti di Calcolatori",
  );
  await office.getByText("Español", { exact: true }).click();
  await expect(office.locator("[data-message-body]")).toContainText(
    "¿En qué idioma se imparte Reti di Calcolatori",
  );

  await home.getByRole("button", { name: "Copiar el mensaje" }).click();
  await expect(home.getByText("Copiado.")).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("[tu nombre]");
  expect(copied).not.toMatch(/@/);
  await page.getByRole("button", { name: "Copiar el resumen" }).click();
  // The message copied before also says «Copiado.»: wait for the clipboard.
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toMatch(/^NO OFICIAL · /);
  expect(containsForbiddenAcademicStatusTerm(copied)).toBe(false);

  // The student decides who gets a question, also with the keyboard.
  const target = questions.getByLabel(/^A quién va: ¿En qué idioma/);
  await target.focus();
  await target.selectOption("nadie");
  await expect(office).toHaveCount(0);
  await expect(target).toBeFocused();
  await target.selectOption("oficina");
  await expect(office).toHaveCount(1);

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await checkAxe(page);
    await captureJourneyEvidence(page, testInfo, `brief-desktop-${scheme}`);
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  await checkAxe(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await captureJourneyEvidence(page, testInfo, "brief-mobile");

  // On paper there is only the sheet.
  await page.emulateMedia({ media: "print" });
  await expect(sheet).toBeVisible();
  await expect(questions).toBeHidden();
  await expect(page.getByRole("button", { name: /Imprimir/ })).toBeHidden();
  const pdf = await page.pdf({
    path: testInfo.outputPath("brief-print.pdf"),
    format: "A4",
    margin: { top: "14mm", bottom: "14mm", left: "14mm", right: "14mm" },
  });
  expect(
    pdf.toString("latin1").match(/\/Type \/Page\b/g)?.length,
  ).toBeLessThanOrEqual(2);

  // Another student cannot open it, and cannot tell that it exists.
  const url = page.url();
  const other = await browser.newContext();
  try {
    const stranger = await other.newPage();
    await signUpAndVerify(stranger, newEmail());
    const answers = [];
    for (const path of [
      url,
      url.replace(/[^/]+$/, randomUUID()),
      url.replace(/[^/]+$/, "no-es-un-id"),
    ])
      answers.push((await stranger.goto(path))?.status());
    expect(answers).toEqual([404, 404, 404]);
  } finally {
    await other.close();
  }
});

test("a visitor has to sign in to open a brief (M6-34)", async ({ page }) => {
  await page.goto(`/estudiante/propuestas/versiones/${randomUUID()}`);
  await expect(page).toHaveURL(/\/entrar/);
});
