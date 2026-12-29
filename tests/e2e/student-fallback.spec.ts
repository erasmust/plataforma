import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { associatePlanCourse } from "@ea/catalog";
import { closeDb } from "@ea/db";
import { loadUserActorByEmail } from "@ea/identity";
import { saveRule } from "@ea/institutions";
import { closeJobs } from "@ea/jobs";
import {
  listProposalDrafts,
  type ProposalBlock,
  type ProposalBlockItem,
  saveProposalDraft,
  saveStudentContext,
} from "@ea/mobility";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { expectPath, newEmail, signUpAndVerify, test } from "./helpers.ts";
import {
  ACTOR_TEAM,
  REGISTRY_URL,
  saveRecord,
  seedPublishedCourse,
} from "./student-catalog-seed.ts";

// «¿Y si se cae una asignatura?» (M6-33): read only, computed on today's
// guides, with no AI. The universities, courses and rule are fictional.

const PATH = "/estudiante/plan/imprevistos";
const TITLE = "¿Y si se cae una asignatura?";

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

const LEARNING =
  "Regression, decision trees, neural networks, clustering and cross-validation.";
const SYSTEMS =
  "Processes, threads, memory management, virtual memory and file systems.";
const NETWORKS = "Routing, congestion, sockets, ethernet and multicast.";

/** 24 ECTS at home; 30 at the destination, with courses of 10 and of 5. */
async function openFallback(
  page: Page,
  school?: { erasmusCode: string; centre: string },
) {
  const email = newEmail();
  await signUpAndVerify(page, email);
  const tag = randomUUID().slice(0, 6);
  const institution = (code: string, name: string, extra: object) =>
    saveRecord("institution", {
      code: `${code}-${tag}`,
      name: `${name} ${tag}`,
      website: REGISTRY_URL,
      ...extra,
    });
  const home = await institution("FB-O", "Universidad del Sur", {
    country: "España",
    ...(school ? { erasmusCode: school.erasmusCode } : {}),
  });
  const centreId = school
    ? await saveRecord("centre", { institutionId: home, name: school.centre })
    : null;
  const away = await institution("FB-D", "Universidad del Fiordo", {
    country: "Noruega",
  });
  const degreeId = await saveRecord("degree", {
    institutionId: home,
    centreId,
    name: `Grado en Datos ${tag}`,
    level: "Grado",
  });
  const studyPlanId = await saveRecord("studyPlan", {
    degreeId,
    code: `FB-${tag}`,
    validFrom: "2026-09-01",
  });
  const rule = await saveRule(
    null,
    {
      institutionId: home,
      centreId: null,
      degreeId: null,
      studyPlanId: null,
      type: "minimum_load",
      status: "published",
      params: { mode: "credits", system: "ECTS", minimum: "20" },
      validFrom: "2026-01-01",
      validUntil: null,
      sourceUrl: `${REGISTRY_URL}/carga`,
      sourceQuote: "Para estancias semestrales, 20 ECTS.",
    },
    ACTOR_TEAM,
  );
  if (!rule.ok) throw new Error(rule.error);

  const sql = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  const add = async (
    institutionId: string,
    code: string,
    title: string,
    credits: string,
    more: Partial<Parameters<typeof seedPublishedCourse>[1]> = {},
  ): Promise<ProposalBlockItem> => {
    const course = await seedPublishedCourse(sql, {
      institutionId,
      code: `${code}-${tag}`,
      title,
      credits: `${credits} ECTS`,
      ...more,
    });
    return {
      editionId: null,
      courseId: course.id,
      code: `${code}-${tag}`,
      title,
      creditsValue: credits,
      creditsSystem: "ECTS",
      period: "S1",
      academicYear: "2026-27",
      sourceUrl: null,
      sourceDate: null,
      extractionId: null,
    };
  };
  const english = (contents: string) => ({ language: "English", contents });
  const o = {
    learning: await add(home, "O1", "Aprendizaje automático", "6", {
      contents: "Árboles de decisión, redes neuronales y validación cruzada.",
    }),
    statistics: await add(home, "O2", "Estadística", "6", {
      contents:
        "Inferencia estadística, contraste de hipótesis e intervalos de confianza.",
    }),
    systems: await add(home, "O3", "Sistemas operativos", "6", {
      contents: "Gestión de memoria, memoria virtual y sistemas de ficheros.",
    }),
    networks: await add(home, "O4", "Redes de ordenadores", "6"),
  };
  const d = {
    learning: await add(
      away,
      "D1",
      "Machine Learning",
      "10",
      english(LEARNING),
    ),
    systems: await add(away, "D2", "Operating Systems", "10", english(SYSTEMS)),
    networks: await add(
      away,
      "D3",
      "Computer Networks",
      "5",
      english(NETWORKS),
    ),
    // The only guide about its subject.
    lab: await add(
      away,
      "D4",
      "Wireless Laboratory",
      "5",
      english("Antennas, spectrum, modulation, interference and beacons."),
    ),
  };
  await add(
    away,
    "X1",
    "Statistical Learning",
    "10",
    english(
      `${LEARNING} Statistical inference, hypothesis testing and confidence intervals.`,
    ),
  );
  // Only the usual words of a guide in common with the rest.
  await add(
    away,
    "X6",
    "Norwegian Culture",
    "10",
    english(
      "After the course the student can compare and explain the behaviour of groups.",
    ),
  );
  await add(away, "X2", "Distributed Systems", "7.5", english(SYSTEMS));
  await add(away, "X3", "Machine Learning for skoler", "10", {
    language: "Norwegian",
    contents: "Undervisning på norsk.",
  });
  await add(away, "X4", "Advanced Machine Learning", "10", {
    ...english(LEARNING),
    period: "S2",
  });
  await add(away, "X5", "Medieval History", "10", {
    ...english("Monasteries, feudalism, plague and crusades."),
  });
  await sql.end();
  for (const { courseId } of Object.values(o))
    await associatePlanCourse(
      { studyPlanId, courseId: courseId ?? "" },
      ACTOR_TEAM,
    );

  const actor = await loadUserActorByEmail(email);
  const context = await saveStudentContext(actor, {
    institutionId: home,
    degreeId,
    studyPlanId,
    academicYear: "2026-27",
    period: "S1",
    languages: ["Inglés B2"],
    originCourseIds: Object.values(o).map((c) => c.courseId ?? ""),
  });
  if (!context.ok) throw new Error(context.error);
  const block = (
    originItems: ProposalBlockItem[],
    destinationItems: ProposalBlockItem[],
  ): ProposalBlock => ({
    id: randomUUID(),
    status: "sin_evaluar",
    originItems,
    destinationItems,
    analysisId: null,
    ruleIds: [],
    citations: [],
    notes: null,
  });
  const saved = await saveProposalDraft(actor, {
    destinationInstitutionId: away,
    title: "Mi semestre en el fiordo",
    academicYear: "2026-27",
    period: "S1",
    blocks: [
      block([o.learning, o.statistics], [d.learning]),
      block([o.systems], [d.systems]),
      block([o.networks], [d.networks, d.lab]),
    ],
  });
  if (!saved.ok) throw new Error(saved.error);
  return { actor, away, draft: saved.draft };
}

const list = (page: Page) =>
  page.getByRole("navigation", {
    name: "Asignaturas de destino de tu semestre",
  });
const detail = (page: Page, course: string) =>
  page.getByRole("region", { name: `Si se cae ${course}` });

test.describe("a course that falls (M6-33)", () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });

  test("each course that falls says what is lost, what could take its place and what to redo, and changes nothing", async ({
    page,
  }) => {
    const { actor, draft } = await openFallback(page);
    await page.goto("/estudiante/plan");
    await page.getByRole("link", { name: "¿Y si se cae una?" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: TITLE }),
    ).toBeVisible();

    // A replacement kept for each course, prepared beforehand.
    await expect(
      list(page).getByRole("link", { name: /^Machine Learning/ }),
    ).toContainText("Con posible repuestoStatistical Learning");
    await expect(
      list(page).getByRole("link", { name: /^Wireless Laboratory/ }),
    ).toContainText("Sin repuesto");
    // 10 for 10; the one of 7,5 loses credits, and two have none.
    await expect(page.getByRole("main")).toContainText(
      "2 de 4 asignaturas de destino tienen un posible repuesto propio. Si se cae una sola, podrías conservar 30 ECTS de destino en 1 de 4 casos.",
    );

    await list(page)
      .getByRole("link", { name: /^Machine Learning/ })
      .click();
    const ml = detail(page, "Machine Learning");
    await expect(ml).toContainText("Aprendizaje automático y Estadística");
    await expect(ml).toContainText("De 30 a 20 ECTS");
    await expect(ml).toContainText("De 24 a 12 ECTS");
    // 20 abroad reach the minimum and 12 at home do not.
    await expect(ml).toContainText("Pregunta cuáles cuentan.");
    await expect(ml).toContainText("Las otras 2 uniones no cambian.");
    const option = ml
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { level: 4 }) })
      .first();
    await expect(option).toContainText("Statistical Learning");
    await expect(option).toContainText("Sin evaluar.");
    await expect(option).toContainText(
      "30 ECTS de destino, sin perder créditos",
    );
    // The words of both guides, each in its own language.
    await expect(option).toContainText(
      "«hypothesis testing» («contraste de hipótesis»), «cross-validation» («validación cruzada»), «decision trees» («Árboles de decisión»).",
    );
    await ml.getByText("2 con temas en común que no sirven").click();
    await expect(ml).toContainText("Se da en noruego");
    await expect(ml).toContainText("Se da en el segundo semestre");
    await expect(ml).toContainText(
      "Tabla A, en destino: sale Machine Learning y entra Statistical Learning.",
    );
    // Another university: none of the dates in the data is its own.
    await expect(ml).toContainText(
      "No sabemos hasta cuándo puedes cambiar el acuerdo en",
    );
    // Nor its rule on the totals.
    await expect(ml).not.toContainText("Total del acuerdo");
    await expect(ml).not.toContainText("Pregunta a tu coordinación por");
    await expectNoAxeViolations(page);

    await list(page)
      .getByRole("link", { name: /^Wireless Laboratory/ })
      .click();
    const lab = detail(page, "Wireless Laboratory");
    await expect(lab).toContainText(
      "Computer Networks sigue en tu semestre, pero sola no cubre lo mismo.",
    );
    await expect(lab).toContainText(
      "Esa unión se quedaría a 1 ECTS de cubrir lo mismo.",
    );
    await expect(lab).toContainText(
      /No hemos encontrado repuesto entre las 6 guías libres de/,
    );
    await lab.getByText("Ver por qué").click();
    await expect(lab).toContainText(
      "no hemos encontrado temas en común. Solo reconocemos algunas materias.",
    );
    await expectNoAxeViolations(page);
    // The list of guides already exists, in «Tu semestre».
    await lab.getByRole("link", { name: "Mira tú las guías libres" }).click();
    await expectPath(page, "/estudiante/plan");
    await expect(
      page.getByText(/^(Unir con otra|Añadir otra asignatura)$/).first(),
    ).toBeVisible();
    await page.goBack();

    // The edition is in «Tu semestre»: here nothing was written.
    const after = await listProposalDrafts(actor);
    expect(after.ok && after.drafts.map((d) => [d.id, d.revision])).toEqual([
      [draft.id, draft.revision],
    ]);
    await lab.getByRole("link", { name: "tu semestre", exact: true }).click();
    await expect(
      page.getByRole("complementary", { name: "Asignatura elegida" }),
    ).toContainText("Redes de ordenadores");
    await page
      .getByRole("link", { name: "Si se cae Wireless Laboratory" })
      .click();
    await expect(detail(page, "Wireless Laboratory")).toBeVisible();
  });

  test("a closed window is read first, and uneven totals are a question for the coordinator", async ({
    page,
  }) => {
    // The window of the first semester of 2026-27 closed on 30 October 2026.
    const { away } = await openFallback(page, {
      erasmusCode: "E MADRID04",
      centre: "Escuela Politécnica Superior",
    });
    await page.goto(`${PATH}?destino=${away}`);
    await expect(page.getByRole("main")).toContainText(
      /El plazo para cambiar el acuerdo terminó el 30 oct\.? 2026/,
    );
    await list(page)
      .getByRole("link", { name: /^Machine Learning/ })
      .click();
    const ml = detail(page, "Machine Learning");
    const option = ml
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { level: 4 }) })
      .first();
    // Still offered and still the one kept for this course.
    await expect(option).toContainText("Statistical Learning");
    await expect(option).toContainText(
      "Es la que proponemos para esta asignatura.",
    );
    await expect(option).toContainText(
      "Pregunta a tu coordinación por los totales: 30 ECTS en destino y 24 en tu universidad.",
    );
    await expect(ml).toContainText("8 ECTS de diferencia: 20 en destino y 12");
    const redo = page.getByRole("region", {
      name: "Qué tendrías que rehacer",
    });
    await expect(redo.getByRole("listitem").first()).toContainText(
      "Escribe a tu coordinación antes de cambiar nada.",
    );
    await expect(redo.locator("details")).toHaveCount(1);
    await redo.getByText("Leer las 3 fuentes de estos pasos").click();
    await expect(redo.locator("q").first()).toBeVisible();
    await expectNoAxeViolations(page);
  });

  for (const colorScheme of ["light", "dark"] as const)
    test(`works on a phone and with the keyboard (${colorScheme})`, async ({
      page,
    }) => {
      const { away } = await openFallback(page);
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${PATH}?destino=${away}`);
      const course = list(page).getByRole("link", {
        name: /^Operating Systems/,
      });
      await course.focus();
      await page.keyboard.press("Enter");
      const os = detail(page, "Operating Systems");
      await expect(os).toBeInViewport();
      await expect(os).toContainText("Tendrías 2,5 ECTS menos en destino.");
      const quote = os.getByText("Leer la fuente").first();
      await quote.focus();
      await page.keyboard.press("Enter");
      await expect(os).toContainText("Para estancias semestrales, 20 ECTS.");
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
      await expectNoAxeViolations(page);
    });

  test("shows nothing of another student's semester", async ({
    page,
    browser,
  }) => {
    const { away } = await openFallback(page);
    const address = `${PATH}?destino=${away}`;
    const other = await browser.newContext();
    const stranger = await other.newPage();
    await stranger.goto(address);
    await expectPath(stranger, "/entrar");
    await signUpAndVerify(stranger, newEmail());
    await stranger.goto(address);
    await expect(
      stranger.getByRole("heading", { name: "Primero, tu punto de partida" }),
    ).toBeVisible();
    await expect(stranger.getByText("Machine Learning")).toHaveCount(0);
    await other.close();
  });

  test("without anything joined it leads to the semester", async ({ page }) => {
    const { actor, away, draft } = await openFallback(page);
    const emptied = await saveProposalDraft(
      actor,
      {
        title: draft.title,
        academicYear: draft.academicYear,
        period: draft.period,
        expectedRevision: draft.revision,
        blocks: [],
      },
      { draftId: draft.id },
    );
    if (!emptied.ok) throw new Error(emptied.error);
    await page.goto(`${PATH}?destino=${away}`);
    await expect(
      page.getByRole("heading", { name: "Primero, une alguna asignatura" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Ir a tu semestre" }).click();
    await expectPath(page, "/estudiante/plan");
    await expect(
      page.getByRole("link", { name: "¿Y si se cae una?" }),
    ).toHaveCount(0);
  });
});
