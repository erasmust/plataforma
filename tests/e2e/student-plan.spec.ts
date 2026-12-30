import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { listDestinationAnalyses } from "@ea/engine";
import { loadUserActorByEmail } from "@ea/identity";
import { closeJobs } from "@ea/jobs";
import {
  deleteProposalDraft,
  getStudentContext,
  listProposalDrafts,
  listProposalVersions,
  type ProposalBlock,
  saveProposalDraft,
  saveStudentContext,
} from "@ea/mobility";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { expectPath, newEmail, signUpAndVerify, test } from "./helpers.ts";

// «Tu semestre en …» (M6-25): the draft as a table of two columns. Every
// change is stored at once, can be undone and never saves a version.

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

async function expectNoAxeViolations(page: Page) {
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

async function openPlan(page: Page) {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email, new Date());
  await page.goto("/estudiante/plan");
  await expect(
    page.getByRole("heading", { level: 1, name: /^Tu semestre en Bolonia/ }),
  ).toBeVisible();
  return email;
}

async function bolognaDraft(email: string) {
  const actor = await loadUserActorByEmail(email);
  const drafts = await listProposalDrafts(actor);
  const draft = drafts.ok ? drafts.drafts[0] : undefined;
  if (!draft) throw new Error("draft");
  return { actor, draft };
}

/** Another tab deletes the draft and makes a new one, saved twice. */
async function replaceDraft(email: string, blocks: ProposalBlock[]) {
  const { actor, draft } = await bolognaDraft(email);
  await deleteProposalDraft(actor, draft.id, {
    expectedRevision: draft.revision,
  });
  const fields = {
    academicYear: draft.academicYear,
    period: draft.period,
    title: draft.title,
  };
  const created = await saveProposalDraft(actor, {
    ...fields,
    destinationInstitutionId: draft.destinationInstitutionId,
    blocks: [],
  });
  if (!created.ok) throw new Error(created.error);
  const second = await saveProposalDraft(
    actor,
    { ...fields, expectedRevision: 1, blocks },
    { draftId: created.draft.id },
  );
  if (!second.ok) throw new Error(second.error);
  return second.draft;
}

const REPLACED =
  "Esta propuesta ya no está disponible y no hemos guardado el cambio. Ya ves la situación actual.";

const total = (page: Page) =>
  page.getByRole("main").getByText(/^\d+(,\d+)? de 30 ECTS$/);
const status = (page: Page) => page.getByRole("main").getByRole("status");
const aside = (page: Page) =>
  page.getByRole("complementary", { name: "Asignatura elegida" });

test.describe("study plan (M6-25)", () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });

  test("the semester joins what the analysis offers, undoes it and keeps what is joined by hand unevaluated", async ({
    page,
  }) => {
    await openPlan(page);
    await expect(total(page)).toHaveText("18 de 30 ECTS");
    await expect(
      page.getByText("Quedan 2 asignaturas sin unir."),
    ).toBeVisible();
    await expect(aside(page).getByRole("heading", { level: 2 })).toHaveText(
      "Redes I",
    );
    await expectNoAxeViolations(page);

    // Accept the offer of the selected course.
    await aside(page)
      .getByRole("button", { name: "Unir con Reti di Calcolatori" })
      .click();
    await expect(status(page).getByText("Unida: Redes I")).toBeVisible();
    await expect(total(page)).toHaveText("24 de 30 ECTS");
    await expect(
      page.getByText("18 recomendados · 6 por aclarar"),
    ).toBeVisible();

    // Undo with the keyboard; the server keeps it.
    await page.keyboard.press("ControlOrMeta+z");
    await expect(status(page).getByText("Cambio deshecho.")).toBeVisible();
    await expect(total(page)).toHaveText("18 de 30 ECTS");
    await page.reload();
    await expect(total(page)).toHaveText("18 de 30 ECTS");

    // All that fits at once.
    await page
      .getByRole("button", { name: "Completar con lo que no choca" })
      .click();
    await expect(total(page)).toHaveText("24 de 30 ECTS");
    await expect(
      page.getByRole("button", { name: "Completar con lo que no choca" }),
    ).toHaveCount(0);

    // By hand: the port of a course without an offer opens the search.
    await page
      .getByRole("button", {
        name: "Elegir con qué unir Ingeniería del Software",
      })
      .click();
    const search = aside(page).getByRole("searchbox", {
      name: "Buscar por nombre o código",
    });
    await expect(search).toBeFocused();
    // Every course of the demo is in a block: the list says so, and joining
    // one makes a single unevaluated block with what was there.
    await search.fill("reti");
    const course = aside(page).getByRole("button", {
      name: /^Reti di Calcolatori/,
    });
    await expect(course).toContainText("Ya está en otra unión");
    await course.click();
    await expect(total(page)).toHaveText("30 de 30 ECTS");
    await expect(
      page.getByText("18 recomendados · 12 sin evaluar"),
    ).toBeVisible();
    await expect(
      aside(page).getByText("Añadida por ti. Sin evaluar."),
    ).toBeVisible();
    await expect(page.getByText("Todas tienen pareja.")).toBeVisible();
    await expectNoAxeViolations(page);

    await aside(page)
      .getByRole("button", { name: "Quitar esta unión" })
      .click();
    await expect(total(page)).toHaveText("18 de 30 ECTS");
    await status(page).getByRole("button", { name: "Deshacer" }).click();
    await expect(total(page)).toHaveText("30 de 30 ECTS");

    await page.getByRole("link", { name: "Ver mi propuesta" }).click();
    await expect(page).toHaveURL(/\/estudiante\/propuestas\/[0-9a-f-]{36}$/);
  });

  test("a free course joined from the list is stored", async ({ page }) => {
    await openPlan(page);
    await aside(page).getByText("Unir con otra", { exact: true }).click();
    await aside(page)
      .getByRole("searchbox", { name: "Buscar por nombre o código" })
      .fill("reti");
    const course = aside(page)
      .getByRole("listitem")
      .getByRole("button", { name: /^Reti di Calcolatori/ });
    await expect(course).not.toContainText("Ya está en otra unión");
    await course.click();
    await expect(status(page).getByText("Unida: Redes I")).toBeVisible();
    await expect(total(page)).toHaveText("24 de 30 ECTS");
    await page.reload();
    await expect(total(page)).toHaveText("24 de 30 ECTS");
  });

  test("without seeing the ribbons nor using a mouse, a change says what it joined and keeps the place", async ({
    page,
  }) => {
    await openPlan(page);
    const course = page.getByRole("main").getByRole("link", {
      name: /^Redes I/,
    });
    await expect(course).toHaveAccessibleName(/Sin unir$/);
    const title = aside(page).getByRole("heading", { level: 2 });
    await aside(page)
      .getByRole("button", { name: "Unir con Reti di Calcolatori" })
      .focus();
    await page.keyboard.press("Enter");
    await expect(course).toHaveAccessibleName(/Unida con Reti di Calcolatori$/);
    await expect(
      page.getByRole("main").getByRole("link", { name: /^Reti di Calc/ }),
    ).toHaveAccessibleName(/Unida con Redes I$/);
    // The button is gone with the offer: the course takes the focus.
    await expect(title).toBeFocused();
    await status(page).getByRole("button", { name: "Deshacer" }).focus();
    await page.keyboard.press("Enter");
    await expect(course).toHaveAccessibleName(/Sin unir$/);
    await expect(page.locator("body")).not.toBeFocused();
  });

  test("a course is joined by dragging its port onto another one", async ({
    page,
  }) => {
    await openPlan(page);
    const port = page.getByRole("button", {
      name: "Unir Redes I con Reti di Calcolatori",
    });
    const from = await port.boundingBox();
    const to = await page
      .getByRole("listitem")
      .filter({ hasText: /^Reti di Calcolatori/ })
      .first()
      .boundingBox();
    if (!from || !to) throw new Error("boxes");
    await page.mouse.move(from.x + 15, from.y + 15);
    await page.mouse.down();
    await page.mouse.move(to.x - 40, to.y + 40, { steps: 5 });
    // Dropped on nothing, it changes nothing.
    await page.mouse.up();
    await expect(total(page)).toHaveText("18 de 30 ECTS");
    await page.mouse.move(from.x + 15, from.y + 15);
    await page.mouse.down();
    await page.mouse.move(to.x + 60, to.y + 40, { steps: 8 });
    await page.mouse.up();
    await expect(total(page)).toHaveText("24 de 30 ECTS");
    // The pair of the analysis keeps its evaluation.
    await expect(
      page.getByText("18 recomendados · 6 por aclarar"),
    ).toBeVisible();
  });

  test("a change made in another tab is not overwritten", async ({
    page,
    context,
  }) => {
    await openPlan(page);
    const other = await context.newPage();
    await other.goto("/estudiante/plan");
    await other
      .getByRole("button", { name: "Completar con lo que no choca" })
      .click();
    await expect(total(other)).toHaveText("24 de 30 ECTS");
    await other.close();

    await aside(page)
      .getByRole("button", { name: "Unir con Reti di Calcolatori" })
      .click();
    await expect(
      status(page).getByText(/^Tu propuesta había cambiado en otra pestaña/),
    ).toBeVisible();
    await expect(total(page)).toHaveText("24 de 30 ECTS");
  });

  test("a draft that replaced the one in view is not touched", async ({
    page,
  }) => {
    const email = await openPlan(page);
    const { draft } = await bolognaDraft(email);
    const second = await replaceDraft(email, draft.blocks.slice(1));
    expect(second.revision).toBe(draft.revision);

    await aside(page)
      .getByRole("button", { name: "Unir con Reti di Calcolatori" })
      .click();
    await expect(
      status(page).getByText(/^Tu propuesta había cambiado en otra pestaña/),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Deshacer" })).toHaveCount(0);
    expect((await bolognaDraft(email)).draft).toEqual(second);
  });

  test("undoing does not touch a draft that replaced the one it wrote", async ({
    page,
  }) => {
    const email = await openPlan(page);
    await aside(page)
      .getByRole("button", { name: "Unir con Reti di Calcolatori" })
      .click();
    const undo = status(page).getByRole("button", { name: "Deshacer" });
    await expect(undo).toBeEnabled();
    const { draft } = await bolognaDraft(email);
    const second = await replaceDraft(email, draft.blocks.slice(1));
    await undo.click();
    await expect(status(page).getByText(REPLACED)).toBeVisible();
    await expect(undo).toHaveCount(0);
    await expect(status(page).getByText("Cambio deshecho.")).toHaveCount(0);
    expect((await bolognaDraft(email)).draft).toEqual(second);
  });

  test("removing or joining by hand says that the draft is gone", async ({
    page,
  }) => {
    const email = await openPlan(page);
    const { draft } = await bolognaDraft(email);
    const refused = () =>
      page.waitForResponse(
        (r) => r.request().method() === "PUT" && r.status() === 403,
      );

    await page
      .getByRole("link", { name: /^Sistemas Operativos/ })
      .first()
      .click();
    const remove = aside(page).getByRole("button", {
      name: "Quitar esta unión",
    });
    await expect(remove).toBeVisible();
    const second = await replaceDraft(email, draft.blocks);
    let answer = refused();
    await remove.click();
    await answer;
    await expect(status(page).getByText(REPLACED)).toBeVisible();
    expect((await bolognaDraft(email)).draft).toEqual(second);

    await page.reload();
    await page
      .getByRole("button", {
        name: "Elegir con qué unir Ingeniería del Software",
      })
      .click();
    await aside(page)
      .getByRole("searchbox", { name: "Buscar por nombre o código" })
      .fill("reti");
    const third = await replaceDraft(email, draft.blocks);
    answer = refused();
    await aside(page)
      .getByRole("button", { name: /^Reti di Calcolatori/ })
      .click();
    await answer;
    await expect(status(page).getByText(REPLACED)).toBeVisible();
    expect((await bolognaDraft(email)).draft).toEqual(third);
  });

  test("each edition of a course opens the evidence of its own block", async ({
    page,
  }) => {
    const email = await openPlan(page);
    await aside(page)
      .getByRole("button", { name: "Unir con Reti di Calcolatori" })
      .click();
    await expect(total(page)).toHaveText("24 de 30 ECTS");
    const { draft } = await bolognaDraft(email);
    const net = draft.blocks.find((b) =>
      b.originItems.some((i) => i.title === "Redes I"),
    );
    const rest = draft.blocks.filter((b) => b !== net);
    const twice = rest.find((b) =>
      b.originItems.some((i) => i.title === "Sistemas Operativos"),
    );
    const [item] = twice?.originItems ?? [];
    if (!net || !item) throw new Error("blocks");
    // The block of Redes I now holds an older guide of the other course.
    const db = new pg.Client({
      connectionString: process.env.DATABASE_ADMIN_URL,
    });
    await db.connect();
    const older2025 = await db
      .query<{ id: string }>(
        `INSERT INTO catalog.course_edition
         SELECT (jsonb_populate_record(e, jsonb_build_object(
           'id', gen_random_uuid(), 'academic_year', '2025-26',
           'supersedes_edition_id', NULL))).*
         FROM catalog.course_edition e WHERE e.id = $1 RETURNING id`,
        [item.editionId],
      )
      .finally(() => db.end());
    const editionId = older2025.rows[0]?.id;
    if (!editionId) throw new Error("edition");
    await replaceDraft(email, [
      ...rest,
      {
        ...net,
        originItems: [{ ...item, editionId, academicYear: "2025-26" }],
      },
    ]);
    await page.reload();
    const older = page.getByRole("link", {
      name: /^Sistemas Operativos.+guía de 2025\/26.+unida con Reti di Calcolatori/,
    });
    await older.first().click();
    await expect(aside(page).getByRole("heading", { level: 2 })).toHaveText(
      "Sistemas Operativos con Reti di Calcolatori",
    );
    await expect(
      page.getByText(/^Los créditos de destino no se pueden sumar/),
    ).toHaveCount(0);
    await expectNoAxeViolations(page);
    const evidence = aside(page).getByRole("link", {
      name: "Ver las dos guías",
    });
    await expect(evidence).toHaveAttribute(
      "href",
      `/estudiante/analisis/${net.analysisId}?bloque=${net.id}`,
    );
    await evidence.click();
    await expect(
      page.getByRole("heading", { name: /Redes I.+Reti di Calcolatori/ }),
    ).toBeVisible();
  });

  test("a late answer does not bring the student back", async ({ page }) => {
    await openPlan(page);
    const join = aside(page).getByRole("button", {
      name: "Unir con Reti di Calcolatori",
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/estudiante/propuestas/bloques", async (route) => {
      await held;
      await route.continue();
    });
    const answered = page.waitForResponse(/propuestas\/bloques$/);
    await join.click();
    // Another course, while it is being saved.
    await page
      .getByRole("link", { name: /^Ingeniería del Software/ })
      .first()
      .click();
    const heading = aside(page).getByRole("heading", { level: 2 });
    await expect(heading).toHaveText("Ingeniería del Software");
    const url = page.url();
    release();
    await answered;
    await expect(total(page)).toHaveText("24 de 30 ECTS");
    await expect(heading).toHaveText("Ingeniería del Software");
    expect(page.url()).toBe(url);
  });

  test("a late answer does not leave the screen opened meanwhile", async ({
    page,
  }) => {
    await openPlan(page);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/estudiante/propuestas/bloques", async (route) => {
      await held;
      await route.continue();
    });
    const answered = page.waitForResponse(/propuestas\/bloques$/);
    await aside(page)
      .getByRole("button", { name: "Unir con Reti di Calcolatori" })
      .click();
    await page.getByRole("link", { name: "Cambiar asignaturas" }).click();
    await expectPath(page, "/estudiante/asignaturas");
    release();
    await answered;
    await page.waitForLoadState("networkidle");
    await expectPath(page, "/estudiante/asignaturas");
  });

  test("what was analysed before the last change is kept, but not as recommended", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const email = await openPlan(page);
    const { actor, draft } = await bolognaDraft(email);
    const current = await getStudentContext(actor);
    if (!current.ok || !current.context) throw new Error("context");
    const c = current.context;
    const saved = await saveStudentContext(actor, {
      institutionId: c.institutionId,
      degreeId: c.degreeId,
      studyPlanId: c.studyPlanId,
      academicYear: c.academicYear,
      period: "S2",
      languages: c.languages,
      originCourseIds: c.originCourseIds,
    });
    if (!saved.ok) throw new Error(saved.error);

    await page.reload();
    await expect(total(page)).toHaveText("18 de 30 ECTS");
    await expect(page.getByText("18 desactualizados")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Completar con lo que no choca" }),
    ).toHaveCount(0);
    await expect(
      aside(page).getByText(/^Has guardado tu selección después/),
    ).toBeVisible();
    await expect(
      aside(page).getByRole("button", { name: "Volver a analizar" }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: /^Sistemas Operativos/ })
      .first()
      .click();
    await expect(
      aside(page).getByText(
        /^Un análisis la dejó como «Recomendada», pero ya no está al día/,
      ),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    // Nor does the analysis offer its blocks any more.
    const analyses = await listDestinationAnalyses(actor);
    const old = analyses.ok
      ? analyses.analyses.find(
          (a) => a.destinationInstitutionId === draft.destinationInstitutionId,
        )
      : undefined;
    const block = old?.blocks.find((b) => b.status === "condicional");
    if (!old || !block) throw new Error("analysis");
    await page.goto(`/estudiante/analisis/${old.id}?bloque=${block.id}`);
    await expect(
      page.getByText(
        "Este análisis ya no está al día. Vuelve a analizar antes de añadir esta equivalencia.",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Añadir a mi propuesta" }),
    ).toHaveCount(0);
    await expectNoAxeViolations(page);

    await page.goto(`/estudiante/propuestas/${draft.id}`);
    const rows = page
      .getByRole("article", { name: "Tu propuesta" })
      .getByRole("table")
      .locator("tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText("Desactualizada");
    await expect(rows.nth(1)).toContainText(
      "Era «Recomendada» en un análisis que ya no está al día.",
    );
    await expectNoAxeViolations(page);
    await page
      .getByRole("button", {
        name: "Copiar la tabla",
        exact: true,
      })
      .click();
    await expect(page.getByText("Copiada.")).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("Desactualizada");
    expect(copied).not.toMatch(/Recomendada(?!»)/);
    // What is not closed also goes with the tables of the agreement.
    await page.getByText("Tablas A y B para el acuerdo").click();
    await expect(
      page.getByRole("heading", { name: /sin recomendación vigente$/ }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Copiar la tabla B" }).click();
    await expect(page.getByText("Copiada.")).toHaveCount(2);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
      /: Desactualizada\.$/,
    );
    // The editor and a new version say the same as the table.
    await page.getByText("Editar la propuesta", { exact: true }).click();
    const cards = page
      .getByRole("article")
      .filter({ has: page.getByRole("heading", { name: /^Equivalencia \d/ }) });
    await expect(cards).toHaveCount(2);
    for (const card of await cards.all()) {
      await expect(card).toContainText("Desactualizada");
      await expect(card).toContainText("en un análisis que ya no está al día.");
    }
    await page.getByRole("button", { name: "Guardar como versión" }).click();
    // The demo dates its draft a minute ahead, so look at the saved version.
    await expect(
      page.getByRole("listitem").filter({ hasText: "Versión 2 ·" }),
    ).toBeVisible();
    const versions = await listProposalVersions(actor);
    if (!versions.ok) throw new Error(versions.error);
    const [second, first] = versions.versions;
    expect(second?.snapshot.blocks.map((b) => b.status)).toEqual([
      "sin_evaluar",
      "sin_evaluar",
    ]);
    expect(first?.snapshot.blocks[0]?.status).toBe("recomendada");
  });

  test("an analysis that failed can be asked for again", async ({ page }) => {
    const email = await openPlan(page);
    const { actor, draft } = await bolognaDraft(email);
    if (actor.kind !== "user") throw new Error("actor");
    const db = new pg.Client({
      connectionString: process.env.DATABASE_ADMIN_URL,
    });
    await db.connect();
    await db
      .query(
        `UPDATE engine.analysis SET status = 'failed'
         WHERE user_id = $1 AND destination_institution_id = $2`,
        [actor.userId, draft.destinationInstitutionId],
      )
      .finally(() => db.end());
    // The browser already remembers which semester is open.
    await expect
      .poll(async () =>
        (await page.context().cookies())
          .find((c) => c.name === "destino-actual")
          ?.value.endsWith(draft.destinationInstitutionId),
      )
      .toBe(true);
    await page.reload();
    const again = aside(page).getByRole("button", {
      name: "Volver a analizar",
    });
    // The loose course, and one whose join needs a new analysis.
    await expect(
      aside(page).getByText(/^El último análisis de .+ no terminó\.$/),
    ).toBeVisible();
    await expect(again).toBeVisible();
    await page
      .getByRole("link", { name: /^Sistemas Operativos/ })
      .first()
      .click();
    await expect(
      aside(page).getByText(/Hace falta un análisis nuevo/),
    ).toBeVisible();
    await expect(again).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("the proposal is a document that can be copied and go back to a saved version", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openPlan(page);
    await page.getByRole("link", { name: "Ver mi propuesta" }).click();
    const sheet = page.getByRole("article", { name: "Tu propuesta" });
    await expect(sheet.getByText("NO OFICIAL")).toBeVisible();
    const rows = sheet.getByRole("table").locator("tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText("Sistemas Operativos");
    await expect(rows.nth(1)).toContainText("Recomendada");
    // Stacked on a phone, each course still says on which side it is.
    const side = rows.nth(1).getByText("Lo que cursaría en destino");
    await expect(side).toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(side).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(
      sheet.getByText(/^Guías docentes de Bolonia \(demostración\)/),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    await page
      .getByRole("button", {
        name: "Copiar la tabla",
        exact: true,
      })
      .click();
    await expect(page.getByText("Copiada.")).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toMatch(/^NO OFICIAL/);
    expect(copied).toContain("Sistemi Operativi");

    // The same in the order of the learning agreement (M6-31).
    await page.getByText("Tablas A y B para el acuerdo").click();
    const tableA = page.getByRole("table", {
      name: "Tabla A · Lo que cursaría en Bolonia (demostración)",
    });
    const tableB = page.getByRole("table", { name: /^Tabla B · Asignaturas/ });
    await expect(tableA).toContainText("Sistemi Operativi");
    await expect(tableB).toContainText("Sistemas Operativos");
    await expect(
      page.getByRole("heading", { name: /sin recomendación vigente$/ }),
    ).toHaveCount(0);
    await expectNoAxeViolations(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoAxeViolations(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Copiar la tabla A" }).click();
    await expect(page.getByText("Copiada.")).toHaveCount(2);
    const agreement = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      const read = async (type: string) =>
        (await item?.getType(type))?.text() ?? "";
      return [await read("text/plain"), await read("text/html")];
    });
    expect(agreement[0]).toMatch(/^NO OFICIAL/);
    expect(agreement[0]).toMatch(/\tSistemi Operativi\t/);
    expect(agreement[1]).toContain("<td>Sistemi Operativi</td>");

    // What is still out leads to that course in the plan.
    await expect(
      page.getByRole("link", { name: "Unir Redes I" }),
    ).toHaveAttribute("href", /^\/estudiante\/plan\?destino=.+&asignatura=/);

    // The version only had one block: the draft goes back to it.
    await page
      .getByRole("button", { name: "Recuperar esta versión, la 1" })
      .click();
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(rows).toHaveCount(2);
    await page
      .getByRole("button", { name: "Recuperar esta versión, la 1" })
      .click();
    await page.getByRole("button", { name: "Sí, recuperarla" }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Recomendada");

    // A link to something inside the editor opens it.
    await expect(
      page.getByRole("button", { name: "Guardar borrador" }),
    ).toBeHidden();
    await page.evaluate(() => {
      window.location.hash = "draft-doubts-heading";
    });
    await expect(
      page.getByRole("button", { name: "Guardar borrador" }),
    ).toBeVisible();
  });

  test("the agreement tables say what is missing", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const email = await openPlan(page);
    const { draft } = await bolognaDraft(email);
    const [first, second] = draft.blocks;
    if (!first || !second) throw new Error("draft");
    const byHand = (item: ProposalBlock["originItems"][number]) => ({
      ...item,
      editionId: null,
      courseId: null,
      extractionId: null,
      period: "desconocido" as const,
    });
    const other = await replaceDraft(email, [
      first,
      {
        ...second,
        status: "sin_evaluar",
        analysisId: null,
        ruleIds: [],
        citations: [],
        originItems: second.originItems.map(byHand),
        destinationItems: second.destinationItems.map(byHand),
      },
    ]);
    await page.goto(`/estudiante/propuestas/${other.id}`);
    // Opened with the keyboard.
    const summary = page
      .locator("summary")
      .filter({ hasText: "Tablas A y B para el acuerdo" });
    await expect(summary).toBeVisible();
    await summary.press("Enter");
    const tableA = page.getByRole("table", { name: /^Tabla A/ });
    await expect(tableA).toContainText("No consta");
    await expect(page.getByText(/: Sin evaluar\.$/)).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Copiar la tabla A" }).click();
    await expect(page.getByText("Copiada.")).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    for (const text of ["NO OFICIAL", "No consta", ": Sin evaluar."])
      expect(copied).toContain(text);
  });

  test("without an academic profile the plan asks for it", async ({ page }) => {
    await signUpAndVerify(page, newEmail());
    await page.goto("/estudiante/plan");
    await expect(
      page.getByRole("heading", { name: "Primero, tu punto de partida" }),
    ).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("link", { name: "Completar mi perfil" }).click();
    await expectPath(page, "/estudiante/contexto");
  });
});

test.describe("study plan on a phone (M6-25)", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    colorScheme: "dark",
    reducedMotion: "reduce",
  });

  test("the courses are a list that opens what explains each one", async ({
    page,
  }) => {
    await openPlan(page);
    await expect(total(page)).toHaveText("18 de 30 ECTS");
    await page.getByRole("link", { name: /^Estadística II/ }).tap();
    await expect(page).toHaveURL(/asignatura=.+#por-que$/);
    await expect(aside(page).getByRole("heading", { level: 2 })).toHaveText(
      "Estadística II e Inteligencia Artificial con Statistical Learning",
    );
    await expect(
      aside(page).getByRole("heading", { level: 2 }),
    ).toBeInViewport();
    const remove = aside(page).getByRole("button", {
      name: "Quitar esta unión",
    });
    expect((await remove.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await expectNoAxeViolations(page);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });
});
