import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import {
  associatePlanCourse,
  createCourseDraft,
  type FieldFragmentRefs,
  publishCourseEdition,
  resolveCourse,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import { type EntryKind, saveEntry } from "@ea/institutions";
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
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import pg from "pg";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { readText } from "../../packages/core/mobility/src/proposal-pdf-reader-fixture.ts";
import { fillDraft } from "../fixtures/large-draft.ts";
import { captureJourneyEvidence } from "./evidence.ts";
import {
  attachRandomAuthIp,
  expectPath,
  expectRecommendationNotice,
  newEmail,
  signUpAndVerify,
  test,
  waitForAnimations,
} from "./helpers.ts";

const PROPOSALS_PATH = "/estudiante/propuestas";
const VERSIONS_API = "/api/estudiante/propuestas/versiones";
const REGISTRY_URL = "https://example.test/i2-10-registro";
const ACTOR_TEAM = "synthetic-e2e-proposals-team";

const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-e2e-proposals",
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
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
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
      sourceQuote: "Cita institucional ficticia para pruebas I2-10.",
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
    sourceUrl: string;
  },
) {
  const source = await registerSource({
    institutionId: input.institutionId,
    url: `https://example.test/i2-10-fuente/${randomUUID()}`,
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
          <p>Credits: 6 ECTS</p><p>Period: S1</p><p>Language: Inglés</p>
          <p id="contents">Contenido ficticio de la asignatura.</p>
          <p id="outcomes">Resultados ficticios de aprendizaje.</p>`,
        ),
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
      periodNormalized: "S1",
    },
    ACTOR_TEAM,
  );
  await recordCaptureReview({
    captureId,
    decision: "published",
    decidedBy: ACTOR_TEAM,
    notes: "Revisión ficticia I2-10.",
  });
  const published = await publishCourseEdition(draft.id, ACTOR_TEAM);
  return { courseId: course.id, editionId: published.edition.id };
}

async function seedProposalScenario() {
  const tag = randomUUID().slice(0, 8);
  const originInstitutionId = await save("institution", {
    code: `E2E-PORIG-${tag}`,
    name: `Universidad Origen Propuestas ${tag}`,
    country: "España",
    website: REGISTRY_URL,
  });
  const destinationName = `Universidad Destino Propuestas ${tag}`;
  const destinationInstitutionId = await save("institution", {
    code: `E2E-PDEST-${tag}`,
    name: destinationName,
    country: "Alemania",
    website: REGISTRY_URL,
  });
  const degreeId = await save("degree", {
    institutionId: originInstitutionId,
    name: `Grado Ficticio Propuestas ${tag}`,
    level: "Grado",
  });
  const studyPlanId = await save("studyPlan", {
    degreeId,
    code: `PLAN-P-${tag}`,
    validFrom: "2026-09-01",
  });

  const sql = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  try {
    const originGuide = await seedPublishedGuide(sql, {
      institutionId: originInstitutionId,
      studyPlanId,
      code: `RED-${tag}`,
      title: "Redes Ficticia",
      sourceUrl: `https://example.test/guias/p-origen-${tag}`,
    });
    const destGuide = await seedPublishedGuide(sql, {
      institutionId: destinationInstitutionId,
      code: `NET-${tag}`,
      title: "Computer Networks E2E",
      sourceUrl: `https://example.test/guias/p-destino-${tag}`,
    });
    return {
      tag,
      originInstitutionId,
      destinationInstitutionId,
      destinationName,
      degreeId,
      studyPlanId,
      originGuide,
      destGuide,
    };
  } finally {
    await sql.end();
  }
}

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

/** The editor is folded under the document once there is something in it. */
async function openEditor(page: Page) {
  await page.getByText("Editar la propuesta", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Guardar borrador" }),
  ).toBeVisible();
}

async function openVersionableDraft(page: Page) {
  const email = newEmail();
  await signUpAndVerify(page, email);
  const { destinations } = await seedDemo(email);
  const {
    versions: [first],
  } = await (await page.request.get(VERSIONS_API)).json();
  await page.goto(`${PROPOSALS_PATH}/${first.draftId}`);
  await openEditor(page);
  await page.getByText("Datos de la propuesta", { exact: true }).click();
  const save = page
    .getByRole("region", { name: /Balance de la propuesta/ })
    .getByRole("button", {
      name: /^(Guardar como versión|Guardando…)$/,
    });
  const title = page.getByLabel("Título de la propuesta");
  async function retitle(value: string) {
    await title.fill(value);
    await expect(save).toBeDisabled();
    await page.getByRole("button", { name: "Guardar borrador" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(value);
  }
  await retitle("Antes del corte");
  await expect(save).toBeEnabled();
  return { save, title, retitle, first, destinations };
}

// Commit a real version, leaving delivery of its response under test control.
async function holdVersionResponse(page: Page, save: Locator) {
  const intercepted = Promise.withResolvers<Route>();
  await page.route(`**${VERSIONS_API}`, (route) => intercepted.resolve(route), {
    times: 1,
  });
  await save.click();
  const route = await intercepted.promise;
  const response = await route.fetch();
  expect(response.status()).toBe(201);
  await expect(page.getByRole("button", { name: "Guardando…" })).toBeDisabled();
  return { route, response, version: (await response.json()).version };
}

for (const edit of [false, true]) {
  test(`retry after a lost 201 ${edit ? "freezes the edited draft" : "recovers the same version"} (#499)`, async ({
    page,
  }) => {
    const { save, title, first } = await openVersionableDraft(page);
    const { route, version: second } = await holdVersionResponse(page, save);
    expect(second.versionNumber).toBe(2);
    expect(second.snapshot.title).toBe("Antes del corte");
    await route.abort("failed");
    const error = page.getByText(
      "No se pudo confirmar el guardado de la versión. Inténtalo de nuevo.",
    );
    await expect(error).toBeVisible();
    if (edit) {
      const path = new URL(page.url()).pathname;
      const refresh = Promise.withResolvers<Route>();
      await page.route(
        (url) => url.pathname === path,
        (route) => refresh.resolve(route),
        { times: 1 },
      );
      await title.fill("Tras el corte");
      await expect(save).toBeDisabled();
      await page.getByRole("button", { name: "Guardar borrador" }).click();
      const updated = await refresh.promise;
      await expect(page.getByTestId("draft-revision")).toHaveText("Revisión 4");
      await expect(save).toBeDisabled();
      await updated.continue();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Tras el corte",
      );
      await expect(error).toHaveCount(0);
    }

    const retry = page.waitForResponse(
      (res) =>
        res.url().endsWith(VERSIONS_API) && res.request().method() === "POST",
    );
    await save.click();
    const response = await retry;
    expect(response.status()).toBe(edit ? 201 : 200);
    const { version } = await response.json();
    const number = edit ? 3 : 2;
    expect(version.versionNumber).toBe(number);
    expect(version.snapshot.title).toBe(
      edit ? "Tras el corte" : "Antes del corte",
    );
    if (edit) expect(version.idempotencyKey).not.toBe(second.idempotencyKey);
    else expect(version).toEqual(second);
    const status = page.getByText(/Guardada la versión/);
    await expect(status).toHaveText(
      `Guardada la versión ${number}. Ya no cambiará.`,
    );
    await expect(save).toBeDisabled();
    const open = page.getByRole("link", { name: "Abrir en Documentos" });
    await expect(open).toHaveAttribute("href", new RegExp(`${version.id}$`));
    await title.fill("Cambios aún sin guardar");
    await expect(status).toHaveCount(0);
    await expect(open).toHaveCount(0);
    await expect(save).toBeDisabled();

    await page.reload();
    await expect(
      page.getByText(`Sin cambios desde la v${number}.`),
    ).toBeVisible();
    const { versions } = await (await page.request.get(VERSIONS_API)).json();
    expect(versions).toEqual(edit ? [version, second, first] : [second, first]);
    for (const saved of edit ? [second, version] : [second]) {
      const pdf = await page.request.post(
        `${VERSIONS_API}/${saved.id}/exportar`,
      );
      expect(pdf.ok()).toBe(true);
      const content = readText(await pdf.body());
      expect(content).toContain("NO OFICIAL");
      expect(content).toContain(saved.snapshot.title);
    }
  });
}

test("an old draft with a forbidden word says what to change before saving a version", async ({
  page,
}) => {
  const { save, retitle, first } = await openVersionableDraft(page);
  // Drafts saved before this check can still have the word.
  const sql = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  try {
    await sql.query(
      "UPDATE mobility.proposal_draft SET title = $1 WHERE id = $2",
      ["Materia conval\u0131dada", first.draftId],
    );
  } finally {
    await sql.end();
  }
  await save.click();
  const refusal = page.getByText(/^No se ha guardado la versión porque/);
  await expect(refusal).toContainText("eso lo decide tu universidad");
  await expect(refusal).toContainText("aparece «conval\u0131dada»");
  await expect(page.getByText(/Inténtalo de nuevo/)).toHaveCount(0);
  await retitle("Materia por revisar");
  await expect(refusal).toHaveCount(0);
  await save.click();
  await expect(
    page.getByText("Guardada la versión 2. Ya no cambiará."),
  ).toBeVisible();
});

test("a late version response cannot confirm a newer revision or another draft (#499)", async ({
  page,
}) => {
  const { save, retitle, destinations, first } =
    await openVersionableDraft(page);
  // Even an unchanged draft advances to a new revision on PUT.
  const put = Promise.withResolvers<Route>();
  await page.route(
    `**/borradores/${first.draftId}`,
    (route) => put.resolve(route),
    { times: 1 },
  );
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  const updating = await put.promise;
  await expect(save).toBeDisabled();
  await updating.continue();
  await expect(page.getByTestId("draft-revision")).toHaveText("Revisión 4");
  await expect(save).toBeEnabled();
  const delayed = await holdVersionResponse(page, save);
  await retitle("Otra revisión");
  await delayed.route.fulfill({ response: delayed.response });
  await expect(save).toBeEnabled();
  await expect(page.getByText(/Guardada la versión/)).toHaveCount(0);

  const other = await page.request.put(
    "/api/estudiante/propuestas/borradores",
    {
      data: {
        destinationInstitutionId: destinations[1],
        period: "desconocido",
        title: "Otra propuesta",
      },
    },
  );
  expect(other.status()).toBe(201);
  await page.reload();
  const pending = await holdVersionResponse(page, save);
  await page
    .getByRole("navigation", { name: "Propuestas por destino" })
    .getByRole("link", { name: /^Brno/ })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Otra propuesta",
  );
  await pending.route.fulfill({ response: pending.response });
  await expect(save).toBeEnabled();
  await expect(page.getByText(/Guardada la versión/)).toHaveCount(0);
  await save.click();
  await expect(
    page.getByText("Guardada la versión 1. Ya no cambiará."),
  ).toBeVisible();
});

type StoredDraft = {
  title: string;
  academicYear: string | null;
  period: string;
  revision: number;
  blocks: { notes: string | null }[];
  doubts: unknown[];
};

/** What another tab does: reads the stored draft and saves a change on it. */
async function saveFromAnotherTab(
  page: Page,
  draftId: string,
  change: (draft: StoredDraft) => Partial<StoredDraft>,
) {
  const api = `/api/estudiante/propuestas/borradores/${draftId}`;
  const { draft } = (await (await page.request.get(api)).json()) as {
    draft: StoredDraft;
  };
  const { title, academicYear, period, blocks, doubts } = draft;
  const saved = await page.request.put(api, {
    data: {
      title,
      academicYear,
      period,
      blocks,
      doubts,
      ...change(draft),
      expectedRevision: draft.revision,
    },
  });
  expect(saved.status()).toBe(200);
}

async function adminQuery(text: string, values: unknown[]) {
  const sql = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  try {
    const { rowCount } = await sql.query(text, values);
    expect(rowCount).toBe(1);
  } finally {
    await sql.end();
  }
}

test("deleting a draft another tab has changed stops, keeps what was typed and shows the change first (I2-10)", async ({
  page,
}) => {
  const { title, first } = await openVersionableDraft(page);
  await title.fill("Texto sin guardar");
  await page.getByRole("button", { name: "Eliminar borrador" }).click();
  await saveFromAnotherTab(page, first.draftId, () => ({
    title: "Guardada en la otra pestaña",
  }));
  await page.getByRole("button", { name: "Sí, eliminar borrador" }).click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "No hemos eliminado el borrador" }),
  ).toBeVisible();
  await expect(title).toHaveValue("Texto sin guardar");
  await checkAxe(page);

  await page.getByRole("button", { name: "Recargar el borrador" }).click();
  await expect(title).toHaveValue("Guardada en la otra pestaña");
  await page.getByRole("button", { name: "Eliminar borrador" }).click();
  await page.getByRole("button", { name: "Sí, eliminar borrador" }).click();
  await expectPath(page, PROPOSALS_PATH);
});

const CHANGED =
  "El borrador ha cambiado desde que lo pediste, así que no hemos hecho nada. Revísalo antes de volver a intentarlo.";

test("a confirmation to delete is dropped when the draft changes under it (I2-10)", async ({
  page,
}) => {
  const { save, first } = await openVersionableDraft(page);
  const pending = await holdVersionResponse(page, save);
  await saveFromAnotherTab(page, first.draftId, ({ blocks }) => ({
    blocks: blocks.map((b, i) => (i ? b : { ...b, notes: "Otra pestaña" })),
  }));
  await page.getByRole("button", { name: "Eliminar borrador" }).click();
  const confirm = page.getByRole("button", { name: "Sí, eliminar borrador" });
  await expect(confirm).toBeVisible();
  // The page follows the draft by itself once the version is saved.
  await pending.route.fulfill({ response: pending.response });
  await expect(page.getByTestId("draft-revision")).toHaveText("Revisión 4");
  await expect(confirm).toHaveCount(0);
  await expect(page.getByText(CHANGED)).toBeVisible();
  // What the other tab wrote is in view, not folded.
  await expect(
    page.getByRole("textbox", { name: "Nota de la equivalencia 1" }),
  ).toHaveValue("Otra pestaña");
  await expect(
    page.getByRole("textbox", { name: "Nota de la equivalencia 1" }),
  ).toBeVisible();
  await checkAxe(page);

  await page.getByRole("button", { name: "Eliminar borrador" }).click();
  await expect(page.getByText(CHANGED)).toHaveCount(0);
  await confirm.click();
  await expectPath(page, PROPOSALS_PATH);
});

const GONE =
  "No hemos hecho el cambio: este borrador ya no está disponible o ahora no tienes permiso para cambiarlo. Lo que has escrito sigue en pantalla: copia lo que quieras conservar antes de salir de esta página.";

// The student cannot tell one from the other: the page says the same.
for (const [name, statement] of [
  ["deleted", "DELETE FROM mobility.proposal_draft WHERE id = $1"],
  [
    "of another student",
    "UPDATE mobility.proposal_draft SET user_id = gen_random_uuid()::text WHERE id = $1",
  ],
  [
    "of a student without permission",
    "DELETE FROM identity.membership WHERE user_id = (SELECT user_id FROM mobility.proposal_draft WHERE id = $1)",
  ],
] as const)
  test(`a draft that is now ${name} cannot be changed, and what was typed stays (I2-10)`, async ({
    page,
  }) => {
    const { save, title, first } = await openVersionableDraft(page);
    const doubt = page.getByLabel("Nueva duda");
    await doubt.fill("Una duda a medio escribir");
    await adminQuery(statement, [first.draftId]);

    await save.click();
    await expect(page.getByText(GONE)).toHaveCount(1);
    await expect(page.getByText(/ya está guardado/)).toHaveCount(0);

    await title.fill("Texto sin guardar");
    await page.getByRole("button", { name: "Guardar borrador" }).click();
    const refused = page.getByRole("alert").filter({ hasText: GONE });
    await expect(refused).toHaveCount(1);
    await expect(page.getByText(/No tienes permiso/)).toHaveCount(0);

    await page.getByRole("button", { name: "Eliminar borrador" }).click();
    await page.getByRole("button", { name: "Sí, eliminar borrador" }).click();
    await expect(refused).toHaveCount(2);
    await expect(
      page.getByText(/No hemos podido eliminar el borrador/),
    ).toHaveCount(0);
    // Nothing is left to confirm.
    await expect(
      page.getByRole("button", { name: "Eliminar borrador", exact: true }),
    ).toBeFocused();
    await expect(title).toHaveValue("Texto sin guardar");
    await expect(doubt).toHaveValue("Una duda a medio escribir");
    await checkAxe(page);
  });

test("a confirmation gives the focus back to the button that opened it, and never takes it from elsewhere (I2-10)", async ({
  page,
}) => {
  const { save, title, first } = await openVersionableDraft(page);
  const remove = page.getByRole("button", {
    name: "Eliminar borrador",
    exact: true,
  });
  const recover = page.getByRole("button", {
    name: "Recuperar esta versión, la 1",
  });

  // Closed by the student.
  for (const opener of [remove, recover]) {
    await opener.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Cancelar" }).focus();
    await page.keyboard.press("Enter");
    await expect(opener).toBeFocused();
  }

  // Refused, because the draft changed.
  await recover.click();
  await saveFromAnotherTab(page, first.draftId, () => ({ title: "Otra" }));
  await page.getByRole("button", { name: "Sí, recuperarla" }).click();
  await expect(page.getByText(CHANGED)).toBeVisible();
  await expect(recover).toBeFocused();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Otra");

  // Dropped when the page follows the draft, with the focus in the question.
  let pending = await holdVersionResponse(page, save);
  await saveFromAnotherTab(page, first.draftId, () => ({ title: "Y otra" }));
  await remove.click();
  const confirm = page.getByRole("button", { name: "Sí, eliminar borrador" });
  await confirm.focus();
  await pending.route.fulfill({ response: pending.response });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Y otra");
  await expect(confirm).toHaveCount(0);
  await expect(remove).toBeFocused();

  // With the focus elsewhere, it stays there.
  pending = await holdVersionResponse(page, save);
  await saveFromAnotherTab(page, first.draftId, () => ({ title: "La última" }));
  await remove.click();
  await title.focus();
  await pending.route.fulfill({ response: pending.response });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("La última");
  await expect(confirm).toHaveCount(0);
  await expect(title).toBeFocused();
});

test("recovering a version never overwrites a draft that changed after asking (I2-10)", async ({
  page,
}) => {
  const { save, first } = await openVersionableDraft(page);
  const ask = page.getByRole("button", {
    name: "Recuperar esta versión, la 1",
  });
  const confirm = page.getByRole("button", { name: "Sí, recuperarla" });
  const stored = async () =>
    (
      await (
        await page.request.get(
          `/api/estudiante/propuestas/borradores/${first.draftId}`,
        )
      ).json()
    ).draft;

  // The page learns of the change while the question is open.
  const pending = await holdVersionResponse(page, save);
  await saveFromAnotherTab(page, first.draftId, () => ({ title: "Otra" }));
  await ask.click();
  await expect(confirm).toBeVisible();
  await pending.route.fulfill({ response: pending.response });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Otra");
  await expect(confirm).toHaveCount(0);
  await expect(page.getByText(CHANGED)).toBeVisible();

  // Or only when it is confirmed.
  await ask.click();
  await saveFromAnotherTab(page, first.draftId, () => ({ title: "Y otra" }));
  await confirm.click();
  await expect(page.getByText(CHANGED)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Y otra");
  expect(await stored()).toMatchObject({ revision: 5, title: "Y otra" });

  await ask.click();
  await confirm.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    first.snapshot.title,
  );
});

test("recovering a version says why it was refused (I2-10)", async ({
  page,
}) => {
  const { first } = await openVersionableDraft(page);
  const ask = page.getByRole("button", {
    name: "Recuperar esta versión, la 1",
  });
  const confirm = page.getByRole("button", { name: "Sí, recuperarla" });
  await page.route(
    `**/api/estudiante/propuestas/borradores/${first.draftId}`,
    (route) => route.fulfill({ status: 413, json: { error: "too_large" } }),
    { times: 1 },
  );
  await ask.click();
  await confirm.click();
  await expect(
    page.getByText(/^Esta versión ocupa demasiado para copiarla/),
  ).toBeVisible();
  await expect(ask).toBeFocused();

  await adminQuery("DELETE FROM mobility.proposal_draft WHERE id = $1", [
    first.draftId,
  ]);
  await ask.click();
  await confirm.click();
  await expect(page.getByText(/^No la hemos recuperado/)).toBeVisible();
  await expect(page.getByText(/^Esta versión ocupa/)).toHaveCount(0);
  await expect(page.getByText(/Recarga la página/)).toHaveCount(0);
  await expect(ask).toBeFocused();
  await checkAxe(page);
});

test("a version can be saved again when only an evaluation has expired (I2-10)", async ({
  page,
}) => {
  const { save, first } = await openVersionableDraft(page);
  await save.click();
  await expect(page.getByText("Sin cambios desde la v2.")).toBeAttached();
  await adminQuery(
    "UPDATE engine.analysis SET status = 'needs_review' WHERE id = $1",
    [first.snapshot.blocks[0].analysisId],
  );
  await page.reload();
  await expect(
    page.getByText("Ha cambiado el estado de alguna equivalencia desde la v2."),
  ).toBeVisible();
  await save.click();
  await expect(
    page.getByText("Guardada la versión 3. Ya no cambiará."),
  ).toBeVisible();
  await expect(save).toBeDisabled();
  const { versions } = await (await page.request.get(VERSIONS_API)).json();
  expect(versions[0].snapshot.blocks[0].status).toBe("sin_evaluar");
  expect(versions[1].snapshot.blocks[0].status).toBe(
    first.snapshot.blocks[0].status,
  );
});

test("a version never freezes a revision the student has not seen (I2-10)", async ({
  page,
}) => {
  const { save, title, first } = await openVersionableDraft(page);
  const doubt = page.getByLabel("Nueva duda");
  await doubt.fill("Una duda a medio escribir");
  await saveFromAnotherTab(page, first.draftId, () => ({
    title: "Guardada en la otra pestaña",
  }));
  await save.click();
  await expect(
    page.getByText(/^La propuesta ha cambiado en otra pestaña/),
  ).toBeVisible();
  const versions = async () =>
    (await (await page.request.get(VERSIONS_API)).json()).versions;
  expect(await versions()).toEqual([first]);
  await checkAxe(page);

  await page.getByRole("button", { name: "Recargar la propuesta" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Guardada en la otra pestaña",
  );
  // The editor follows the document, and what was being typed is still there.
  await expect(title).toHaveValue("Guardada en la otra pestaña");
  await expect(doubt).toHaveValue("Una duda a medio escribir");
  await save.click();
  await expect(
    page.getByText("Guardada la versión 2. Ya no cambiará."),
  ).toBeVisible();
  expect((await versions())[0].snapshot.title).toBe(
    "Guardada en la otra pestaña",
  );
});

test("the editor shows the status the server gave each block when saving (M6-11)", async ({
  page,
}) => {
  const { first, title } = await openVersionableDraft(page);
  const block = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: "Equivalencia 1" }) });
  await expect(block).not.toContainText("Sin evaluar");
  await adminQuery(
    `UPDATE engine.analysis
     SET is_partial = true, llm_model_version = NULL, prompt_version = NULL
     WHERE id = $1`,
    [first.snapshot.blocks[0].analysisId],
  );
  await title.fill("Guardada tras cambiar su análisis");
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(page.getByTestId("draft-revision")).toHaveText("Revisión 4");
  await expect(block).toContainText("Sin evaluar");
  await expect(page.getByText("Tienes cambios sin guardar.")).toHaveCount(0);
});

test("reloading after a conflict drops the undo of a block that is back (M6-21)", async ({
  page,
}) => {
  const { first } = await openVersionableDraft(page);
  const blocks = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: /^Equivalencia \d/ }) });
  const count = await blocks.count();
  await page
    .getByRole("button", { name: "Quitar del borrador la equivalencia 1" })
    .click();
  await expect(blocks).toHaveCount(count - 1);
  await saveFromAnotherTab(page, first.draftId, ({ blocks }) => ({
    blocks: blocks.map((b, i) => (i ? b : { ...b, notes: "Otra pestaña" })),
  }));
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await page.getByRole("button", { name: "Recargar el borrador" }).click();
  await expect(blocks).toHaveCount(count);
  await expect(page.getByRole("button", { name: "Deshacer" })).toHaveCount(0);
});

test("a stored source date that is not a date does not break the proposal (M6-25)", async ({
  page,
}) => {
  const { first } = await openVersionableDraft(page);
  await adminQuery(
    `UPDATE mobility.proposal_draft
     SET blocks = jsonb_set(blocks, '{0,originItems,0,sourceDate}', '"s/f."')
     WHERE id = $1`,
    [first.draftId],
  );
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Antes del corte",
  );
  await expect(
    page.getByRole("heading", { name: "De dónde sale" }),
  ).toBeVisible();
});

test("the state says what is missing and saving is at hand on a phone, and nothing of the profile gets to the PDF", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { save, first } = await openVersionableDraft(page);
  const url = `${PROPOSALS_PATH}/${first.draftId}`;
  const api = `/api/estudiante/propuestas/borradores/${first.draftId}`;
  const { draft } = await (await page.request.get(api)).json();
  // One match by hand: 6 of the 30 credits chosen, and nobody has compared it.
  const kept = draft.blocks.at(-1);
  const written = await page.request.put(api, {
    data: {
      title: draft.title,
      academicYear: draft.academicYear,
      period: draft.period,
      doubts: [],
      expectedRevision: draft.revision,
      blocks: [
        { ...kept, id: "a-mano", analysisId: null, citations: [], ruleIds: [] },
      ],
    },
  });
  expect(written.ok()).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  const summary = page.getByRole("region", { name: /Balance de la propuesta/ });
  const says = "Queda por resolver: 1 equivalencia sin evaluar.";
  await expect(
    summary.getByRole("heading", { name: "Con dudas abiertas" }),
  ).toBeVisible();
  await expect(summary).toContainText(says);
  await expect(summary).toContainText(
    "Has unido 6 de los 30 ECTS que elegiste.",
  );
  // Without a rule with a source, the load is neither short nor too much.
  await expect(
    page.getByRole("region", { name: "Comprobaciones" }),
  ).toContainText("Carga mínima: no consta una norma con fuente");
  await expect(page.getByRole("main")).not.toContainText(/Casi lista/);

  /** Nothing is drawn over the middle of the button. */
  const uncovered = () =>
    save.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const top = document.elementFromPoint(
        box.left + box.width / 2,
        box.top + box.height / 2,
      );
      return button.contains(top);
    });
  // In the first screen, above the bar of the bottom.
  await expect(save).toBeEnabled();
  expect(await uncovered()).toBe(true);
  // The keyboard gets to it before the document.
  await summary.getByRole("link", { name: "Ver lo que queda fuera" }).focus();
  await page.keyboard.press("Tab");
  await expect(save).toBeFocused();
  await checkAxe(page);

  // With the letter of the browser twice as big nothing leaves the page.
  await page.addStyleTag({ content: "html { font-size: 200% }" });
  await save.scrollIntoViewIfNeeded();
  expect(await uncovered()).toBe(true);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  await page.reload();
  // With the keyboard, the focus stays where it was: when the network fails,
  // so that it can be tried again, and once the version is saved.
  await page.route(`**${VERSIONS_API}`, (route) => route.abort(), { times: 1 });
  await save.focus();
  await page.keyboard.press("Enter");
  await expect(summary).toContainText("No se pudo confirmar el guardado");
  await expect(save).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(summary).toContainText("Guardada la versión 2.");
  await expect(save).toBeFocused();
  await expect(save).toBeDisabled();
  await expect(save).toHaveAccessibleDescription("Sin cambios desde la v2.");
  // There is nothing new to save: pressing it again makes no other version.
  await page.keyboard.press("Enter");
  const {
    versions: [last],
  } = await (await page.request.get(VERSIONS_API)).json();
  expect(last.versionNumber).toBe(2);
  const pdf = await page.request.post(`${VERSIONS_API}/${last.id}/exportar`);
  const text = readText(await pdf.body());
  expect(text).toContain("Equivalencia 1 · Sin evaluar");
  // Nothing that only the profile knows: the degree and what is left out.
  expect(text).not.toMatch(
    /@example\.test|Grado en Ingeniería Informática|Estadística II|Redes I|Ingeniería del Software|Inteligencia Artificial/,
  );
  // The brief and the tables of the agreement say the same.
  await page.getByText("Tablas A y B para el acuerdo").click();
  await expect(
    page.getByText(`Estado: Con dudas abiertas. ${says}`),
  ).toBeVisible();
  await expect(
    page
      .getByRole("table", { name: /^Tabla A/ })
      .getByRole("row")
      .last(),
  ).toHaveText(/Total\s*6 ECTS/);
  await page.goto(`${PROPOSALS_PATH}/versiones/${last.id}`);
  await expect(
    page.getByRole("article", { name: "Resumen para coordinación" }),
  ).toContainText(`Con dudas abiertas. ${says}`);
});

test("a visitor is redirected to sign in on /estudiante/propuestas and gets 401 on the API", async ({
  page,
  request,
}) => {
  await page.goto(PROPOSALS_PATH);
  await expectPath(page, "/entrar");
  expect(new URL(page.url()).searchParams.get("siguiente")).toBe(
    PROPOSALS_PATH,
  );

  const apiRes = await request.get("/api/estudiante/propuestas/borradores");
  expect(apiRes.status()).toBe(401);
  expect(apiRes.headers()["cache-control"]).toBe("private, no-store");
});

test("student creates, edits, saves with conflict handling, versions, exports and deletes a proposal draft with WCAG 2.1 AA, and another student is refused", async ({
  page,
  browser,
}, testInfo) => {
  const scenario = await seedProposalScenario();

  await signUpAndVerify(page, newEmail());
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

  // List screen: notice, «NO OFICIAL» and axe.
  await page.goto("/estudiante");
  await page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: "Plan de estudios" })
    .click();
  await page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: "Mis propuestas" })
    .click();
  await expectPath(page, PROPOSALS_PATH);
  await expect(
    page.getByRole("heading", { name: "Aún no tienes propuestas", level: 1 }),
  ).toBeVisible();
  await expectRecommendationNotice(page, PROPOSAL_RECOMMENDATION_NOTICE);
  await expect(
    page
      .getByRole("main")
      .getByText(PROPOSAL_UNOFFICIAL_MARK, { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await checkAxe(page);
  await captureJourneyEvidence(
    page,
    testInfo,
    "student-proposal-unofficial-notice",
  );

  // Create a draft.
  await page
    .getByLabel("Universidad de destino")
    .selectOption(scenario.destinationInstitutionId);
  await expect(page.getByLabel("Título de la propuesta")).toHaveValue(
    `Propuesta para ${scenario.destinationName}`,
  );
  await page.getByRole("button", { name: "Crear borrador" }).click();
  await expect(page).toHaveURL(/\/estudiante\/propuestas\/[0-9a-f-]{36}$/);
  const draftId = page.url().split("/").at(-1) ?? "";
  const draftApi = `/api/estudiante/propuestas/borradores/${draftId}`;

  await expect(page.getByTestId("draft-revision")).toHaveText("Revisión 1");
  await expectRecommendationNotice(page, PROPOSAL_RECOMMENDATION_NOTICE);

  // «Datos de la propuesta» is folded (block 4): open it to edit the title.
  await expect(page.getByLabel("Título de la propuesta")).toBeHidden();
  await page.getByText("Datos de la propuesta", { exact: true }).click();
  // Edit title, add a block from the catalogue and a doubt, then save.
  await page.getByLabel("Título de la propuesta").fill("Mi propuesta ficticia");
  await page
    .getByLabel("Asignatura de origen")
    .selectOption(scenario.originGuide.editionId);
  await page
    .getByLabel("Asignatura de destino")
    .selectOption(scenario.destGuide.editionId);
  await page.getByRole("button", { name: "Añadir equivalencia" }).click();
  await expect(
    page.getByRole("heading", { name: "Equivalencia 1", level: 3 }),
  ).toBeVisible();
  // A block added by hand is never evaluated by the engine (decision 4):
  // its status is fixed, with icon and word, and says who added it.
  const manualBlock = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: "Equivalencia 1" }) });
  await expect(manualBlock).toContainText("Sin evaluar");
  await expect(manualBlock).toContainText("añadida por ti");
  await expect(page.getByLabel("Estado de la equivalencia 1")).toHaveCount(0);

  await page
    .getByLabel("Nueva duda")
    .fill("Confirmar con coordinación el horario de prácticas.");
  await page.getByRole("button", { name: "Añadir duda" }).click();
  await expect(
    page.getByText("Confirmar con coordinación el horario de prácticas."),
  ).toBeVisible();
  await expect(page.getByText("Abierta", { exact: true })).toBeVisible();
  await expect(page.getByText("Tienes cambios sin guardar.")).toBeVisible();

  // «Quitar del borrador» can be undone before saving.
  await page
    .getByRole("button", { name: "Quitar del borrador la equivalencia 1" })
    .click();
  await expect(manualBlock).toHaveCount(0);
  await expect(
    page.getByText(/^Has quitado la equivalencia de /),
  ).toBeVisible();
  await page.getByRole("button", { name: "Deshacer" }).click();
  await expect(manualBlock).toBeVisible();

  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(page.getByText("Borrador guardado. Revisión 2.")).toBeVisible();
  // The state follows the saved draft: its only match has not been evaluated,
  // and that is as open as the doubt just added.
  const summary = page.getByRole("region", { name: /Balance de la propuesta/ });
  await expect(
    summary.getByRole("heading", { name: "Con dudas abiertas" }),
  ).toBeVisible();
  await expect(summary).toContainText(
    "Queda por resolver: 1 equivalencia sin evaluar y 1 duda apuntada.",
  );
  // «Comprobaciones» (block 3): one block, no course twice.
  const checksPanel = page.getByRole("region", { name: "Comprobaciones" });
  await expect(checksPanel).toContainText(
    "Sin doble conteo: ninguna asignatura de origen aparece en dos equivalencias.",
  );
  await expect(checksPanel).toContainText("Créditos por equivalencia:");
  await expect(page.getByTestId("draft-revision")).toHaveText("Revisión 2");
  await checkAxe(page);

  // Another tab saves first: the next save from this page must conflict.
  const current = await page.request.get(draftApi);
  expect(current.status()).toBe(200);
  const { draft } = (await current.json()) as {
    draft: {
      title: string;
      academicYear: string | null;
      period: string;
      blocks: unknown[];
      doubts: unknown[];
      revision: number;
    };
  };
  expect(draft.revision).toBe(2);
  const concurrent = await page.request.put(draftApi, {
    data: {
      title: "Título guardado desde otra pestaña",
      academicYear: draft.academicYear,
      period: draft.period,
      // A request cannot promote a block: the API keeps its honest status.
      blocks: (draft.blocks as { status: string }[]).map((block) => ({
        ...block,
        status: "recomendada",
      })),
      doubts: draft.doubts,
      expectedRevision: 2,
    },
  });
  expect(concurrent.status()).toBe(200);
  const saved = (await concurrent.json()) as {
    draft: { blocks: { status: string }[] };
  };
  expect(saved.draft.blocks.map((block) => block.status)).toEqual([
    "sin_evaluar",
  ]);

  await page.getByLabel("Título de la propuesta").fill("Cambio en conflicto");
  const conflictResponse = page.waitForResponse(
    (res) => res.url().endsWith(draftApi) && res.request().method() === "PUT",
  );
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  expect((await conflictResponse).status()).toBe(409);
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Hay una revisión más reciente" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Recargar el borrador" }).click();
  await expect(page.getByTestId("draft-revision")).toHaveText("Revisión 3");
  await expect(page.getByLabel("Título de la propuesta")).toHaveValue(
    "Título guardado desde otra pestaña",
  );

  // Toggle the doubt and save on top of the newest revision.
  await page.getByRole("button", { name: "Marcar como resuelta" }).click();
  await expect(page.getByText("Resuelta", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(page.getByText("Borrador guardado. Revisión 4.")).toBeVisible();

  // Save an immutable version v1 from the frame (M6-11): the bar then says
  // the draft is saved as v1 and has nothing new to freeze.
  await page.getByRole("button", { name: "Guardar como versión" }).click();
  await expect(
    page.getByText("Guardada la versión 1. Ya no cambiará."),
  ).toBeVisible();
  const bar = page.getByRole("region", {
    name: `Balance de la propuesta para ${scenario.destinationName}`,
  });
  await expect(bar).toContainText("Borrador · guardado como v1");
  await expect(
    bar.getByRole("button", { name: "Guardar como versión" }),
  ).toBeDisabled();
  await expect(bar).toContainText("Sin cambios desde la v1.");
  // The confirmation is announced and leads to that version in Documentos.
  await expect(
    bar
      .getByRole("status")
      .filter({ hasText: "Guardada la versión 1. Ya no cambiará." }),
  ).toBeVisible();
  await expect(bar.getByRole("button", { name: /^Descargar PDF/ })).toHaveCount(
    1,
  );
  const openSaved = bar.getByRole("link", { name: "Abrir en Documentos" });
  await expect(openSaved).toHaveAttribute(
    "href",
    /^\/estudiante\/documentos\?version=[0-9a-f-]{36}$/,
  );
  await checkAxe(page);
  // The version is listed beside the blocks, with the draft unchanged since.
  const versionsPanel = page.getByRole("region", { name: "Versiones" });
  const versionRow = versionsPanel
    .getByRole("listitem")
    .filter({ hasText: "Versión 1 ·" });
  await expect(versionRow).toBeVisible();
  await expect(versionsPanel).toContainText(
    "Mismas asignaturas en cada equivalencia que en la última versión.",
  );

  // It belongs to the moment of saving: it is not there on a later visit.
  await page.reload();
  await expect(versionRow).toHaveCount(1);
  await expect(openSaved).toHaveCount(0);
  await expect(versionRow).toBeVisible();
  await expectRecommendationNotice(page, PROPOSAL_RECOMMENDATION_NOTICE);

  // Export the «NO OFICIAL» PDF.
  const exportResponse = page.waitForResponse(
    (res) =>
      res.url().includes("/exportar") && res.request().method() === "POST",
  );
  const download = page.waitForEvent("download");
  await versionRow
    .getByRole("button", {
      name: "Descargar PDF de la versión v1 (NO OFICIAL)",
    })
    .click();
  const exported = await exportResponse;
  expect(exported.status()).toBe(200);
  expect(exported.headers()["content-type"]).toBe("application/pdf");
  const pdf = await exported.body();
  expect(pdf.subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
  const versionFile = (await download).suggestedFilename();
  const tag = scenario.destinationName.split(" ").at(-1);
  expect(versionFile).toBe(
    `propuesta-universidad-destino-propuestas-${tag}-e2e-pdest-${tag}-${scenario.destinationInstitutionId}-no-oficial-v1.pdf`,
  );
  const expectSamePdf = async (button: Locator) => {
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      button.click(),
    ]);
    expect(file.suggestedFilename()).toBe(versionFile);
    expect(readFileSync(await file.path()).equals(pdf)).toBe(true);
  };
  await expect(
    page.getByText("PDF de la versión v1 descargado."),
  ).toBeVisible();

  await expectSamePdf(
    bar.getByRole("button", {
      name: "Descargar PDF de la versión v1 (NO OFICIAL)",
    }),
  );

  // On a phone both PDF buttons are a full touch target (M6-21).
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const button of [
    bar.getByRole("button", {
      name: "Descargar PDF de la versión v1 (NO OFICIAL)",
    }),
    versionRow.getByRole("button", { name: /^Descargar PDF/ }),
  ]) {
    const box = await button.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  if (desktop) await page.setViewportSize(desktop);

  // The palette knows this proposal: it goes to its versions on this page.
  const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
  const paletteInput = palette.getByRole("combobox");
  await expect(async () => {
    if (!(await palette.isVisible()))
      await page.keyboard.press("ControlOrMeta+k");
    await expect(paletteInput).toBeFocused({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await paletteInput.fill("versiones de esta propuesta");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#versiones$/);

  const bodyText = (await page.locator("body").textContent()) ?? "";
  expect(containsForbiddenAcademicStatusTerm(bodyText)).toBe(false);
  await checkAxe(page);

  const versionsRes = await page.request.get(
    "/api/estudiante/propuestas/versiones",
  );
  const { versions } = (await versionsRes.json()) as {
    versions: { id: string; versionNumber: number }[];
  };
  const versionId = versions.find((v) => v.versionNumber === 1)?.id ?? "";
  expect(versionId).toMatch(/^[0-9a-f-]{36}$/);

  // Negative actor: another student gets 404 on the page and 403 on the APIs.
  const otherContext = await browser.newContext();
  await attachRandomAuthIp(otherContext);
  const otherPage = await otherContext.newPage();
  try {
    await signUpAndVerify(otherPage, newEmail());

    const foreignPage = await otherPage.goto(`${PROPOSALS_PATH}/${draftId}`);
    expect(foreignPage?.status()).toBe(404);
    const nonexistentPage = await otherPage.goto(
      `${PROPOSALS_PATH}/${randomUUID()}`,
    );
    expect(nonexistentPage?.status()).toBe(404);

    const foreignGet = await otherPage.request.get(draftApi);
    expect(foreignGet.status()).toBe(403);
    expect(foreignGet.headers()["cache-control"]).toBe("private, no-store");
    const foreignPut = await otherPage.request.put(draftApi, {
      data: {
        title: "Intento ajeno",
        period: "S1",
        blocks: [],
        doubts: [],
        expectedRevision: 4,
      },
    });
    expect(foreignPut.status()).toBe(403);
    const foreignDelete = await otherPage.request.delete(
      `${draftApi}?expectedRevision=4`,
    );
    expect(foreignDelete.status()).toBe(403);
    const foreignVersion = await otherPage.request.get(
      `/api/estudiante/propuestas/versiones/${versionId}`,
    );
    expect(foreignVersion.status()).toBe(403);
    const foreignExport = await otherPage.request.post(
      `/api/estudiante/propuestas/versiones/${versionId}/exportar`,
    );
    expect(foreignExport.status()).toBe(403);
  } finally {
    await otherContext.close();
  }

  // Delete the draft: the saved version stays visible and unchanged.
  if (
    !(await page.getByRole("button", { name: "Eliminar borrador" }).isVisible())
  )
    await openEditor(page);
  await page.getByRole("button", { name: "Eliminar borrador" }).click();
  await expect(
    page.getByText(
      "¿Seguro que quieres eliminar este borrador? Las versiones guardadas se conservan.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sí, eliminar borrador" }).click();
  await expectPath(page, PROPOSALS_PATH);
  await expect(
    page.getByRole("heading", { level: 1, name: "Aún no tienes propuestas" }),
  ).toBeVisible();
  const keptRow = page.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: "v1", exact: true }),
  });
  await expect(keptRow).toBeVisible();
  await expect(keptRow.getByText(scenario.destinationName)).toBeVisible();
  await expectSamePdf(keptRow.getByRole("button", { name: /Descargar PDF/ }));
  // The same versions have their own view, linked from any other draft.
  await page.goto(`${PROPOSALS_PATH}?borradas=1`);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Versiones de propuestas que borraste",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("rowheader", { name: "v1", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Universidad de destino")).toHaveCount(0);

  const deletedDraft = await page.request.get(draftApi);
  expect(deletedDraft.status()).toBe(403);
  const keptVersion = await page.request.get(
    `/api/estudiante/propuestas/versiones/${versionId}`,
  );
  expect(keptVersion.status()).toBe(200);
  const { version } = (await keptVersion.json()) as {
    version: { versionNumber: number; snapshot: { title: string } };
  };
  expect(version.versionNumber).toBe(1);
  expect(version.snapshot.title).toBe("Título guardado desde otra pestaña");
  await page.goto(`/estudiante/documentos?version=${versionId}`);
  await expectSamePdf(
    page
      .locator("#document-detail")
      .getByRole("button", { name: /Descargar PDF/ }),
  );
});

test("a draft too large to save says so and keeps the changes", async ({
  page,
}) => {
  const { title, first } = await openVersionableDraft(page);
  const path = `/api/estudiante/propuestas/borradores/${first.draftId}`;
  const { draft } = await (await page.request.get(path)).json();
  // The largest draft that is stored: a longer title no longer fits.
  const filled = await page.request.put(path, {
    data: {
      ...fillDraft({ ...draft, title: "Llena" }, 1.5 * 1024 * 1024),
      expectedRevision: draft.revision,
    },
  });
  expect(filled.status()).toBe(200);
  await page.reload();
  await openEditor(page);
  await page.getByText("Datos de la propuesta", { exact: true }).click();
  await title.fill("Cambios que se conservan");
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(
    page.getByText("La propuesta ocupa demasiado y no se ha guardado."),
  ).toBeVisible();
  await expect(title).toHaveValue("Cambios que se conservan");
  await checkAxe(page);
});

test("a draft from an analysis keeps each block's literal quote and its source, and the doubts for coordination (M6-21)", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email);
  const { versions } = await (await page.request.get(VERSIONS_API)).json();
  const [first] = versions;
  const { analysisId } = first.snapshot.blocks[0];
  const draftApi = `/api/estudiante/propuestas/borradores/${first.draftId}`;
  const { draft: stored } = await (await page.request.get(draftApi)).json();
  // One draft per destination: free Bologna before starting from its analysis.
  const removed = await page.request.delete(
    `${draftApi}?expectedRevision=${stored.revision}`,
  );
  expect(removed.ok()).toBe(true);
  await page.goto(`${PROPOSALS_PATH}?analysisId=${analysisId}`);
  await page.getByRole("button", { name: "Crear borrador" }).click();
  await openEditor(page);
  await expect(page.getByTestId("draft-revision")).toHaveText("Revisión 1");

  const block = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: "Equivalencia 2" }) });
  await expect(block).toContainText("Condicional");
  const quote = block.getByText("Architettura TCP/IP");
  await expect(quote).toBeHidden();
  await block.getByText("1 cita literal guardada").click();
  await expect(quote).toBeVisible();
  await expect(
    block.getByRole("link", { name: "Ver la fuente" }),
  ).toHaveAttribute("href", /^https:\/\//);
  await expect(
    page.getByRole("region", { name: "Dudas para coordinación" }),
  ).toContainText("Relacionada con la equivalencia 2");
  await checkAxe(page);
});
