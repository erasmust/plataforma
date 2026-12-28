import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { associatePlanCourse, resolveCourse } from "@ea/catalog";
import { closeDb } from "@ea/db";
import { getFileStore } from "@ea/files";
import { grantTeamRole } from "@ea/identity";
import { type EntryKind, saveEntry } from "@ea/institutions";
import {
  AGH_CONNECTOR_ID,
  buildUrjcGuideUrl,
  extractCapture,
  recordCaptureReview,
  registerSource,
  URJC_CONNECTOR_ID,
} from "@ea/sources";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { activateMfa, newEmail, signUpAndVerify, test } from "./helpers.ts";

/** Only the shape of the address matters: nothing is downloaded. */
const originUrl = (subjectCode: string) =>
  buildUrjcGuideUrl({ academicYear: "2026-27", planCode: "2099", subjectCode });
const website = new URL(originUrl("X")).origin;
const sourceUrl = "https://example.test/registro";
const curator = "synthetic-team-editing";
const registry = "/equipo/instituciones";

async function save(kind: EntryKind, values: object, id: string | null = null) {
  const result = await saveEntry(
    kind,
    id,
    { sourceUrl, sourceQuote: "Cita ficticia del registro.", ...values },
    curator,
    // Only study plans are edited here, and their versions need no marker.
    { expectedRevision: undefined },
  );
  if (!result.ok) throw new Error(`${kind}: ${result.error}`);
  return result.id;
}

async function asAdmin<T>(work: (admin: pg.Client) => Promise<T>) {
  const admin = new pg.Client({
    connectionString: process.env.DATABASE_ADMIN_URL,
  });
  await admin.connect();
  try {
    return await work(admin);
  } finally {
    await admin.end();
  }
}

function countRows(from: string, value: string) {
  return asAdmin(async (admin) => {
    const { rows } = await admin.query(
      `select count(*)::int as total from ${from} = $1`,
      [value],
    );
    return rows[0].total as number;
  });
}

/** The server handles the next submission, but its answer never arrives. */
async function loseNextAnswer(page: Page) {
  let lost = false;
  await page.route("**/equipo/**", async (route) => {
    if (lost || route.request().method() !== "POST") return route.fallback();
    lost = true;
    await route.fetch({ maxRedirects: 0 });
    await route.abort();
  });
}

/** Blocks or restores the logins of the app to this isolated database. */
function limitConnections(limit: 0 | -1) {
  return asAdmin(async (admin) => {
    const { rows } = await admin.query("SELECT current_database() AS name");
    await admin.query(
      `ALTER DATABASE ${admin.escapeIdentifier(rows[0].name)} CONNECTION LIMIT ${limit}`,
    );
    if (limit === 0)
      await admin.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
         WHERE usename = 'ea_app' AND datname = current_database()`,
      );
  });
}

async function seedDegree() {
  const suffix = randomUUID().slice(0, 8);
  const institutionName = `Universidad ficticia ${suffix}`;
  const institutionId = await save("institution", {
    code: `EDIT-${suffix}`,
    name: institutionName,
    country: "País ficticio",
    website,
  });
  const degreeName = `Grado ficticio ${suffix}`;
  const degreeId = await save("degree", {
    institutionId,
    name: degreeName,
    level: "Grado",
  });
  return { institutionId, institutionName, degreeId, degreeName };
}

/** A guide with only the given labelled fields, extracted and pending. */
async function seedGuide(
  institutionId: string,
  {
    origin = false,
    credits = true,
    period = true,
  }: { origin?: boolean; credits?: boolean; period?: boolean } = {},
) {
  const code = `G${randomUUID().slice(0, 6).toUpperCase()}`;
  const title = `Guía ficticia ${code}`;
  const files = getFileStore();
  const source = await registerSource({
    institutionId,
    url: origin ? originUrl(code) : `https://example.test/guias/${code}`,
    kind: "html",
    connector: origin ? URJC_CONNECTOR_ID : AGH_CONNECTOR_ID,
  });
  const captureId = randomUUID();
  const fileKey = await files.put(
    Buffer.from(
      `<h1>${title}</h1><p>Code: ${code}</p>${credits ? "<p>Credits: 6 ECTS</p>" : ""}${period ? "<p>Period: Primer semestre</p>" : ""}<p id="contents">Temario ficticio</p>`,
    ),
    { space: "captures" },
  );
  await asAdmin((admin) =>
    admin.query(
      `insert into sources.capture (id, source_id, source_url, status, content_type, file_key)
       values ($1, $2, $3, 'downloaded', 'text/html', $4)`,
      [captureId, source.id, source.url, fileKey],
    ),
  );
  await extract(captureId);
  return {
    code,
    title,
    captureId,
    path: `/equipo/revision?captura=${captureId}`,
  };
}

async function extract(captureId: string, version = "1") {
  await extractCapture({
    captureId,
    files: getFileStore(),
    profile: {
      profileId: "synthetic-team-editing",
      version,
      format: "html",
      fields: {
        code: [{ labelPattern: /^Code$/ }],
        title: [{ selector: "h1" }],
        credits: [{ labelPattern: /^Credits$/ }],
        period: [{ labelPattern: /^Period$/ }],
        contents: [{ selector: version === "1" ? "#contents" : "h1" }],
      },
    },
  });
}

async function enterAsTeam(page: Page) {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await grantTeamRole({ email });
  await page.goto("/cuenta/seguridad");
  await activateMfa(page);
}

test.afterAll(closeDb);

test("the second person to save is warned and overwrites nothing", async ({
  page,
}) => {
  const { institutionId, institutionName } = await seedDegree();
  await enterAsTeam(page);
  await page.goto(`${registry}?editar=${institutionId}`);
  const other = await page.context().newPage();
  await other.goto(`${registry}?editar=${institutionId}`);
  await other.getByLabel("País").fill("País corregido");
  await other.getByRole("button", { name: "Guardar" }).click();
  await expect(other.getByRole("status")).toHaveText("Registro guardado.");

  const erasmusCode = page.getByLabel("Código Erasmus (opcional)");
  await erasmusCode.fill("E TEST01");
  await page.getByRole("button", { name: "Guardar" }).click();
  const alert = page.locator("#institution-form-error");
  await expect(alert).toContainText("alguien guardó una versión más reciente");
  await expect(erasmusCode).toHaveValue("E TEST01");

  await page.reload();
  await expect(page.getByLabel("País")).toHaveValue("País corregido");
  await erasmusCode.fill("E TEST01");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("status")).toHaveText("Registro guardado.");
  await expect(
    page.getByRole("listitem").filter({ hasText: institutionName }),
  ).toContainText("País corregido");
});

test("going back after saving shows the saved values", async ({ page }) => {
  const { institutionId, institutionName } = await seedDegree();
  await enterAsTeam(page);
  await page.goto(registry);
  await page
    .getByRole("link", { name: `Editar ${institutionName}`, exact: true })
    .click();
  await page.getByLabel("Código Erasmus (opcional)").fill("E TEST02");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("status")).toHaveText("Registro guardado.");
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`editar=${institutionId}`));
  await expect(page.getByLabel("Código Erasmus (opcional)")).toHaveValue(
    "E TEST02",
  );
});

test("an error or a lost connection keeps the registry form as written", async ({
  page,
}) => {
  const { degreeId, degreeName, institutionName } = await seedDegree();
  await enterAsTeam(page);
  await page.goto(`${registry}/planes?crear=1`);
  const degree = page.getByLabel("Titulación", { exact: true });
  await degree.selectOption({ label: `${degreeName} · ${institutionName}` });
  await page.getByLabel("Código", { exact: true }).fill("2099");
  await page.getByLabel("Vigente desde").fill("2026-09-01");
  await page.getByLabel("URL de la fuente").fill(sourceUrl);
  const quote = page.getByLabel("Cita literal");
  await quote.fill("   ");
  const saveButton = page.getByRole("button", { name: "Guardar" });
  const alert = page.locator("#institution-form-error");
  await saveButton.click();
  await expect(alert).toBeFocused();
  await expect(degree).toHaveValue(degreeId);

  // Typing after an error must not send the focus back to the summary.
  await quote.fill("");
  await quote.pressSequentially("Plan 2099.");
  await expect(quote).toHaveValue("Plan 2099.");

  await page.context().setOffline(true);
  await saveButton.click();
  await expect(alert).toContainText("No sabemos si se ha guardado");
  await expect(degree).toHaveValue(degreeId);
  await expect(quote).toHaveValue("Plan 2099.");
  await page.context().setOffline(false);
  await saveButton.click();
  await expect(page.getByRole("status")).toHaveText("Registro guardado.");
});

test("an error or a lost connection keeps the rule form as written", async ({
  page,
}) => {
  const { institutionId } = await seedDegree();
  await enterAsTeam(page);
  await page.goto("/equipo/normas?crear=1");
  const institution = page.getByLabel("Institución", { exact: true });
  const type = page.getByLabel("Tipo de norma");
  const status = page.getByLabel("Estado");
  await institution.selectOption(institutionId);
  await type.selectOption("minimum_load");
  await status.selectOption("published");
  await page.getByLabel("Vigente desde").fill("2030-09-01");
  await page.getByLabel("URL de la fuente").fill(sourceUrl);
  await page.getByLabel("Cita literal").fill("Cita ficticia de la norma.");
  await page.getByLabel("Parámetros (JSON)").fill("{}");
  const alert = page.locator("#rule-form-error");
  for (const [offline, message] of [
    [false, "los parámetros del tipo seleccionado"],
    [true, "No sabemos si se ha guardado"],
  ] as const) {
    await page.context().setOffline(offline);
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(alert).toContainText(message);
    await expect(institution).toHaveValue(institutionId);
    await expect(type).toHaveValue("minimum_load");
    await expect(status).toHaveValue("published");
  }
  await page.context().setOffline(false);
});

test("the review says what a guide requires and confirms before publishing", async ({
  page,
}) => {
  const { institutionId, degreeId, degreeName } = await seedDegree();
  const plan = {
    degreeId,
    code: "2099",
    validAcademicYear: "2026-27",
    sourceUrl: `${website}/planes/2099`,
  };
  const old = await save("studyPlan", {
    ...plan,
    sourceQuote: "Plan 2099, en vigor. Curso 2026-27.",
  });
  await save(
    "studyPlan",
    { ...plan, sourceQuote: "Plan 2099, vigente. Curso 2026-27." },
    old,
  );
  const guide = await seedGuide(institutionId, { origin: true });
  await enterAsTeam(page);
  await page.goto(guide.path);

  // Superseded versions can never be published, so they are not offered.
  const option = page.getByRole("checkbox", { name: new RegExp(degreeName) });
  await expect(option).toHaveCount(1);
  await expect(option).not.toHaveValue(old);
  await expect(
    page.getByText("Puedes publicar sin marcar ninguno"),
  ).toHaveCount(0);

  const year = page.getByLabel("Curso académico");
  const period = page.getByLabel("Periodo normalizado");
  await year.fill("2026-27");
  await period.selectOption("S2");
  const publish = page.getByRole("button", { name: "Publicar", exact: true });
  const alert = page.locator("#review-publication-error");
  await publish.click();
  await expect(alert).toContainText("Marca al menos un plan");
  await expect(year).toHaveValue("2026-27");
  await expect(period).toHaveValue("S2");

  await option.check();
  await publish.click();
  const summary = page.getByRole("group", { name: "Revisa antes de publicar" });
  await expect(summary).toBeFocused();
  await expect(summary).toContainText(`${guide.code} · ${guide.title}`);
  await expect(summary).toContainText("2026-27");
  await expect(summary).toContainText("Segundo semestre");
  await expect(summary).toContainText("Primer semestre");
  await expect(summary).toContainText(degreeName);
  await summary.getByRole("button", { name: "Volver a editar" }).click();
  await expect(publish).toBeFocused();
  await expect(option).toBeChecked();

  await publish.click();
  await page.context().setOffline(true);
  await summary.getByRole("button", { name: "Confirmar publicación" }).click();
  await expect(alert).toContainText("No sabemos si se ha guardado");
  await expect(option).toBeChecked();
  await page.context().setOffline(false);
  await publish.click();
  await summary.getByRole("button", { name: "Confirmar publicación" }).click();
  await expect(alert).toContainText("La cita de algún plan marcado");
  await expect(year).toHaveValue("2026-27");
  await expect(option).toBeChecked();
});

test("the review names the missing field and is honest about unlisted editions", async ({
  page,
}) => {
  const { institutionId, degreeId } = await seedDegree();
  const studyPlanId = await save("studyPlan", {
    degreeId,
    code: "PLAN-LISTA",
    validAcademicYear: "2026-27",
    sourceQuote: "Plan PLAN-LISTA. Curso 2026-27.",
  });
  const incomplete = await seedGuide(institutionId, { credits: false });
  const unlisted = await seedGuide(institutionId, { period: false });
  // This course already belongs to a plan before its guide is published.
  const listed = await seedGuide(institutionId, { period: false });
  const course = await resolveCourse(
    { institutionId, code: listed.code, title: listed.title },
    curator,
  );
  await associatePlanCourse({ studyPlanId, courseId: course.id }, curator);
  await enterAsTeam(page);
  await page.goto(incomplete.path);
  await expect(
    page.getByText("No se puede publicar: falta «Créditos»."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Publicar", exact: true }),
  ).toHaveCount(0);

  const catalogue = page.getByRole("main");
  const heading = ({ code, title }: typeof listed) =>
    catalogue.getByRole("heading", { name: `${code} · ${title}`, exact: true });
  for (const guide of [unlisted, listed]) {
    await page.goto(guide.path);
    await page.getByLabel("Curso académico").fill("2026-27");
    const period = page.getByLabel("Periodo normalizado");
    await expect(period.locator("option:not([disabled])")).toHaveText([
      "No consta",
    ]);
    await expect(
      page.getByText("No se puede comprobar el periodo con esta extracción."),
    ).toBeVisible();
    await period.selectOption("desconocido");
    await page.getByRole("button", { name: "Publicar", exact: true }).click();
    await page.getByRole("button", { name: "Confirmar publicación" }).click();
    await expect(page.getByRole("status")).toContainText(
      "No aparece en el catálogo público, que se ordena por planes, salvo que la asignatura ya estuviera asociada a uno.",
    );
    await page.goto(`/catalogo/${institutionId}/${degreeId}`);
    if (guide === unlisted)
      await expect(
        page.getByText("Todavía no hay asignaturas publicadas."),
      ).toBeVisible();
    else await expect(heading(listed)).toBeVisible();
    await expect(heading(unlisted)).toHaveCount(0);
  }
});

test("notes survive errors and rejecting asks for confirmation", async ({
  page,
}) => {
  const { institutionId } = await seedDegree();
  const guide = await seedGuide(institutionId);
  await enterAsTeam(page);
  await page.goto(guide.path);
  const other = await page.context().newPage();
  await other.goto(guide.path);

  const note = page.getByLabel("Nota de revisión");
  const annotate = page.getByRole("button", { name: "Anotar", exact: true });
  await note.fill("Primera nota ficticia");
  await annotate.click();
  const saved = page.getByText("Nota guardada.", { exact: true });
  await expect(saved).toBeVisible();
  await expect(note).toHaveValue("");

  await note.fill("   ");
  await annotate.click();
  const alert = page.locator("#review-note-error");
  await expect(alert).toContainText("Escribe la nota");
  await expect(saved).toBeHidden();

  await other.getByLabel("Nota de revisión").fill("Motivo ficticio");
  await other.getByRole("button", { name: "Rechazar", exact: true }).click();
  const summary = other.getByRole("group", {
    name: "Revisa antes de rechazar",
  });
  await expect(summary).toContainText(guide.title);
  await expect(summary).toContainText("Motivo ficticio");
  await summary.getByRole("button", { name: "Confirmar rechazo" }).click();
  await expect(other.getByText("Captura rechazada.")).toBeVisible();

  await note.fill("Nota escrita mientras otra persona cierra");
  await annotate.click();
  await expect(alert).toContainText("ha cambiado");
  await expect(note).toHaveValue("Nota escrita mientras otra persona cierra");
});

test("a repeated submission after losing the answer adds no copy", async ({
  page,
}) => {
  const { institutionId, institutionName } = await seedDegree();
  const guide = await seedGuide(institutionId);
  await enterAsTeam(page);
  const saveButton = page.getByRole("button", { name: "Guardar" });

  await page.goto(`${registry}/titulaciones?crear=1`);
  const name = `Grado repetido ${randomUUID()}`;
  await page
    .getByLabel("Institución", { exact: true })
    .selectOption({ label: institutionName });
  await page.getByLabel("Nombre", { exact: true }).fill(name);
  await page.getByLabel("Nivel académico").fill("Grado");
  await page.getByLabel("URL de la fuente").fill(sourceUrl);
  await page.getByLabel("Cita literal").fill("Cita ficticia.");
  const entryAlert = page.locator("#institution-form-error");
  await loseNextAnswer(page);
  await saveButton.click();
  await expect(entryAlert).toContainText("No sabemos si se ha guardado");
  await saveButton.click();
  await expect(entryAlert).toContainText("Ya existe un registro");
  expect(await countRows("institutions.degree where name", name)).toBe(1);

  await page.goto("/equipo/normas?crear=1");
  const quote = `Cita ficticia ${randomUUID()}`;
  await page
    .getByLabel("Institución", { exact: true })
    .selectOption(institutionId);
  await page.getByLabel("Vigente desde").fill("2030-09-01");
  await page.getByLabel("URL de la fuente").fill(sourceUrl);
  await page.getByLabel("Cita literal").fill(quote);
  await page
    .getByLabel("Parámetros (JSON)")
    .fill('{"system":"ECTS","tolerance":"0"}');
  const ruleAlert = page.locator("#rule-form-error");
  await loseNextAnswer(page);
  await saveButton.click();
  await expect(ruleAlert).toContainText("No sabemos si se ha guardado");
  await saveButton.click();
  await expect(ruleAlert).toContainText("Ya existe un registro");
  expect(await countRows("institutions.rule where source_quote", quote)).toBe(
    1,
  );

  await page.goto(guide.path);
  const text = `Nota ficticia ${randomUUID()}`;
  await page.getByLabel("Nota de revisión").fill(text);
  const annotate = page.getByRole("button", { name: "Anotar", exact: true });
  const noteAlert = page.locator("#review-note-error");
  await loseNextAnswer(page);
  await annotate.click();
  await expect(noteAlert).toContainText("No sabemos si se ha guardado");
  await annotate.click();
  await expect(noteAlert).toContainText("este intento no ha guardado nada");
  expect(await countRows("sources.capture_review where notes", text)).toBe(1);
});

test("a confirmation never applies to an extraction that arrived later", async ({
  page,
}) => {
  const { institutionId } = await seedDegree();
  const guide = await seedGuide(institutionId);
  await enterAsTeam(page);
  await page.goto(`${guide.path}&resultado=in_review`);
  await page.getByLabel("Curso académico").fill("2026-27");
  await page.getByLabel("Periodo normalizado").selectOption("S1");
  await page.getByRole("button", { name: "Publicar", exact: true }).click();
  const confirm = page.getByRole("button", { name: "Confirmar publicación" });
  await expect(confirm).toBeVisible();

  await extract(guide.captureId, "2");
  // Opening the same capture from the queue refreshes it around the form.
  await page.getByRole("link", { name: new RegExp(guide.title) }).click();
  await expect(page.getByText("Temario ficticio")).toHaveCount(0);
  await confirm.click();
  await expect(page.locator("#review-publication-error")).toContainText(
    "este intento no ha guardado nada",
  );
  expect(await countRows("catalog.course where code", guide.code)).toBe(0);
});

test("a second note can be written after going back", async ({ page }) => {
  const { institutionId } = await seedDegree();
  const guide = await seedGuide(institutionId);
  await enterAsTeam(page);
  await page.goto("/equipo/revision");
  await page.getByRole("link", { name: new RegExp(guide.title) }).click();
  const note = page.getByLabel("Nota de revisión");
  const annotate = page.getByRole("button", { name: "Anotar", exact: true });
  const saved = page.getByText("Nota guardada.", { exact: true });
  await note.fill("Primera nota ficticia");
  await annotate.click();
  await expect(saved).toBeFocused();
  await page.goBack();
  await expect(saved).toHaveCount(0);
  await expect(page.getByText("Primera nota ficticia")).toBeVisible();
  await note.fill("Segunda nota ficticia");
  await annotate.click();
  await expect(saved).toBeVisible();
  await expect(page.getByText("Segunda nota ficticia")).toBeVisible();
  await expect(note).toHaveValue("");
});

test("a note by someone else keeps the one being written", async ({ page }) => {
  const { institutionId } = await seedDegree();
  const guide = await seedGuide(institutionId);
  await enterAsTeam(page);
  await page.goto(`${guide.path}&resultado=in_review`);
  const note = page.getByLabel("Nota de revisión");
  await note.fill("Nota a medio escribir");
  await recordCaptureReview({
    captureId: guide.captureId,
    decision: "in_review",
    decidedBy: curator,
    notes: "Nota ficticia de otra persona",
  });
  // Opening the same capture from the queue refreshes it around the form.
  await page.getByRole("link", { name: new RegExp(guide.title) }).click();
  await expect(page.getByText("Nota ficticia de otra persona")).toBeVisible();
  await expect(note).toHaveValue("Nota a medio escribir");
  await page.getByRole("button", { name: "Anotar", exact: true }).click();
  await expect(page.getByText("Nota guardada.", { exact: true })).toBeVisible();
  await expect(note).toHaveValue("");
});

test("the focus follows a confirmed publication to its result", async ({
  page,
}) => {
  const { institutionId } = await seedDegree();
  const guide = await seedGuide(institutionId);
  await enterAsTeam(page);
  await page.goto(guide.path);
  await page.getByLabel("Curso académico").fill("2026-27");
  await page.getByLabel("Periodo normalizado").selectOption("S1");
  await page.getByRole("button", { name: "Publicar", exact: true }).click();
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/equipo/**", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.fallback();
  });
  await page.getByRole("button", { name: "Confirmar publicación" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Guardando…" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Publicación en el catálogo" }),
  ).toBeFocused();
  release();
  await expect(
    page.getByRole("status").filter({ hasText: "Edición publicada" }),
  ).toBeFocused();
});

test("an address cannot announce a result that did not happen", async ({
  page,
}) => {
  const { institutionId } = await seedDegree();
  const guide = await seedGuide(institutionId);
  await enterAsTeam(page);
  for (const result of [
    "in_review",
    "rejected",
    "published",
    "unlisted",
    "unchanged",
  ]) {
    await page.goto(`${guide.path}&resultado=${result}`);
    await expect(
      page.getByText("Todavía no hay decisiones de revisión."),
    ).toBeVisible();
    await expect(page.getByRole("main").getByRole("status")).toHaveCount(0);
  }
});

test("team lists fit a phone and keep links easy to press", async ({
  page,
}) => {
  const { institutionId } = await seedDegree();
  await save("institution", {
    code: `LARGO-${"X".repeat(60)}`,
    name: `Institución ${randomUUID()}`,
    country: "País ficticio",
    website,
  });
  await enterAsTeam(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(registry);
  expect(await page.locator("html").evaluate((node) => node.scrollWidth)).toBe(
    390,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/equipo/normas?crear=1");
  await page
    .getByLabel("Institución", { exact: true })
    .selectOption(institutionId);
  await page.getByLabel("Vigente desde").fill("2030-09-01");
  await page.getByLabel("URL de la fuente").fill(sourceUrl);
  await page.getByLabel("Cita literal").fill("Cita ficticia.");
  await page
    .getByLabel("Parámetros (JSON)")
    .fill('{"system":"ECTS","tolerance":"0"}');
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("status")).toHaveText("Norma guardada.");
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);
});

test("a team page that cannot be loaded explains it in Spanish and recovers", async ({
  page,
}) => {
  await enterAsTeam(page);
  await page.goto("/equipo");
  await closeDb();
  try {
    await limitConnections(0);
    await page.getByRole("link", { name: "Normas", exact: true }).click();
    const alert = page.getByRole("main").getByRole("alert");
    await expect(
      alert.getByRole("heading", {
        name: "No se ha podido cargar esta página",
      }),
    ).toBeVisible();
    await limitConnections(-1);
    await alert.getByRole("button", { name: "Reintentar" }).click();
    await expect(
      page.getByRole("heading", { name: "Normas", level: 1 }),
    ).toBeVisible();
  } finally {
    await limitConnections(-1);
  }
});
