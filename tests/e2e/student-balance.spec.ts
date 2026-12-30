import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { associatePlanCourse } from "@ea/catalog";
import { closeDb } from "@ea/db";
import { loadUserActorByEmail } from "@ea/identity";
import { closeJobs } from "@ea/jobs";
import {
  listProposalDrafts,
  type ProposalBlockItem,
  saveProposalDraft,
  saveStudentContext,
} from "@ea/mobility";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { newEmail, signUpAndVerify, test } from "./helpers.ts";
import {
  ACTOR_TEAM,
  REGISTRY_URL,
  saveRecord,
  seedPublishedCourse,
} from "./student-catalog-seed.ts";

// «Que los créditos cuadren» (M6-36): what is asked of the totals comes from
// a public regulation; the universities, courses and guides are fictional.

const PATH = "/estudiante/plan";
const EPS = {
  erasmusCode: "E MADRID04",
  centre: "Escuela Politécnica Superior",
};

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

const SYSTEMS = {
  title: "Operating Systems",
  contents: "Memory management, virtual memory and file systems.",
};
/** It names operating systems, among many other things. */
const LABORATORY = {
  title: "Operating Systems, Robotics and Cryptography",
  contents:
    "Virtual memory, file systems, compilers, relational databases, computer graphics, robotics and cryptography.",
};

/** 18 ECTS at home for 15 at the destination, and one own course to join. */
async function openSemester(
  page: Page,
  school?: { erasmusCode: string; centre: string },
  systems = SYSTEMS,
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
  const home = await institution("CB-O", "Universidad del Sur", {
    country: "España",
    ...(school ? { erasmusCode: school.erasmusCode } : {}),
  });
  const centreId = school
    ? await saveRecord("centre", { institutionId: home, name: school.centre })
    : null;
  const away = await institution("CB-D", "Universidad del Fiordo", {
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
    code: `CB-${tag}`,
    validFrom: "2026-09-01",
  });
  const sql = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  const add = async (
    institutionId: string,
    code: string,
    title: string,
    credits: string,
    contents: string,
    language?: string,
  ): Promise<ProposalBlockItem> => {
    const course = await seedPublishedCourse(sql, {
      institutionId,
      code: `${code}-${tag}`,
      title,
      credits: `${credits} ECTS`,
      contents,
      ...(language ? { language } : {}),
    });
    const { rows } = await sql.query<{ id: string }>(
      "SELECT id FROM catalog.course_edition WHERE course_id = $1",
      [course.id],
    );
    return {
      editionId: rows[0]?.id ?? null,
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
  const own = (...course: [string, string, string]) =>
    add(home, course[0], course[1], "6", course[2]);
  const o = {
    learning: await own(
      "O1",
      "Aprendizaje automático",
      "Árboles de decisión, redes neuronales y validación cruzada.",
    ),
    systems: await own(
      "O2",
      "Sistemas operativos",
      "Gestión de memoria, memoria virtual y sistemas de ficheros.",
    ),
    networks: await own(
      "O3",
      "Redes de ordenadores",
      "Encaminamiento, congestión y sockets.",
    ),
    statistics: await own(
      "O4",
      "Estadística",
      "Inferencia estadística, contraste de hipótesis e intervalos de confianza.",
    ),
  };
  const there = (...course: [string, string, string, string]) =>
    add(away, ...course, "English");
  const d = {
    learning: await there(
      "D1",
      "Machine Learning",
      "5",
      "Decision trees, neural networks and cross-validation.",
    ),
    systems: await there("D2", systems.title, "5", systems.contents),
    networks: await there(
      "D3",
      "Computer Networks",
      "5",
      "Routing, congestion, sockets and ethernet.",
    ),
  };
  await there(
    "X1",
    "Statistics",
    "9",
    "Statistical inference, hypothesis testing and confidence intervals.",
  );
  // The credits fit, the subject does not.
  await there("X2", "Medieval History", "3", "Monasteries, plague, crusades.");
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
  ) => ({
    id: randomUUID(),
    status: "sin_evaluar" as const,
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
      block([o.learning, o.systems], [d.learning, d.systems]),
      block([o.networks], [d.networks]),
    ],
  });
  if (!saved.ok) throw new Error(saved.error);
  const matches = async () => {
    const stored = await listProposalDrafts(actor);
    if (!stored.ok) throw new Error(stored.error);
    return (stored.drafts[0]?.blocks ?? [])
      .map((b) =>
        [b.originItems, b.destinationItems]
          .map((items) => items.map((i) => i.title).join(" + "))
          .join(" = "),
      )
      .toSorted();
  };
  return { matches };
}

const credits = (page: Page) =>
  page.getByRole("region", { name: "Créditos del acuerdo" });
const OPTIONS = "Ver qué puedes cambiar";
const BEFORE = [
  "Aprendizaje automático + Sistemas operativos = Machine Learning + Operating Systems",
  "Redes de ordenadores = Computer Networks",
];

test.describe("credits that match (M6-36)", () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });

  test("the totals, what the school asks and a change that makes them equal, with undo", async ({
    page,
  }) => {
    const { matches } = await openSemester(page, EPS);
    await page.goto(PATH);
    const strip = credits(page);
    await expect(strip).toContainText(
      "15 ECTS en destino y 18 ECTS en tu universidad",
    );
    await expect(strip).toContainText("3 ECTS de diferencia");
    await expect(strip).toContainText("como excepción, hasta 1 ECTS");
    await strip.getByText("Leer la norma").click();
    await expect(strip.getByRole("link")).toHaveAttribute(
      "href",
      /^https:\/\/www\.uam\.es\//,
    );
    await strip.getByText("Leer la norma").click();

    // Folded: the table is still what is seen first.
    await expect(strip.getByRole("listitem")).toHaveCount(0);
    // Nor looked for: every guide would be read each time the page is seen.
    expect(await (await page.request.get(PATH)).text()).not.toContain(
      "Une Estadística con Statistics.",
    );
    await strip.getByText(OPTIONS).click();
    await expect(strip).toContainText(/formas? de (cuadr|acerc)arlos/);
    const option = strip.getByRole("listitem").filter({
      has: page.getByRole("heading", {
        name: "Une Estadística con Statistics.",
      }),
    });
    await expect(option).toContainText(
      "24 en destino y 24 ECTS en tu universidad: suman lo mismo.",
    );
    await expect(option).toContainText("Nadie ha evaluado lo nuevo.");
    await expect(strip).not.toContainText("Medieval History");
    await expectNoAxeViolations(page);
    // Nothing is stored until it is asked for.
    expect(await matches()).toEqual(BEFORE);

    await option
      .getByRole("button", {
        name: "Hacer este cambio Une Estadística con Statistics.",
      })
      .click();
    await expect(strip).toContainText("Suman lo mismo");
    await expect(strip).toContainText("Es lo que pide tu centro.");
    await expect(strip.getByText(OPTIONS)).toHaveCount(0);
    expect(await matches()).toEqual(
      [...BEFORE, "Estadística = Statistics"].toSorted(),
    );
    await page.getByRole("button", { name: "Deshacer" }).click();
    await expect(strip).toContainText("3 ECTS de diferencia");
    expect(await matches()).toEqual(BEFORE);
  });

  test("a change is stored once, and not over what another tab changed", async ({
    page,
    context,
  }) => {
    const { matches } = await openSemester(page, EPS);
    const other = await context.newPage();
    const apply = (tab: Page) =>
      credits(tab).getByRole("button", {
        name: "Hacer este cambio Une Estadística con Statistics.",
      });
    for (const tab of [page, other]) {
      await tab.goto(PATH);
      await credits(tab).getByText(OPTIONS).click();
      await expect(apply(tab)).toBeVisible();
    }
    let writes = 0;
    page.on("request", (request) => {
      if (request.method() === "PUT") writes++;
    });
    await apply(page).dblclick();
    await expect(credits(page)).toContainText("Suman lo mismo");
    expect(writes).toBe(1);
    const after = [...BEFORE, "Estadística = Statistics"].toSorted();
    expect(await matches()).toEqual(after);

    await apply(other).click();
    await expect(
      other
        .getByRole("status")
        .getByText(/^Tu propuesta había cambiado en otra pestaña/),
    ).toBeVisible();
    await expect(credits(other)).toContainText("Suman lo mismo");
    expect(await matches()).toEqual(after);
  });

  test("opened before the page is ready, it still looks for the changes", async ({
    page,
  }) => {
    await openSemester(page, EPS);
    let release = () => {};
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/_next/static/**/*.js*", async (route) => {
      await ready;
      await route.continue();
    });
    await page.goto(PATH, { waitUntil: "commit" });
    const strip = credits(page);
    await strip.getByText(OPTIONS).click();
    await expect(strip.locator("details[open]")).toContainText(
      "Buscando qué puedes cambiar",
    );
    release();
    await expect(
      strip.getByRole("heading", { name: "Une Estadística con Statistics." }),
    ).toBeVisible();
  });

  test("what arrives is announced", async ({ page }) => {
    await openSemester(page, EPS);
    await page.goto(PATH);
    const strip = credits(page);
    const live = strip.locator("[aria-live=polite]");
    await expect(live).toHaveText("");
    await strip.getByText(OPTIONS).click();
    await expect(live).toHaveText(/^(Una|\d) formas? de [a-z ]+$/);
  });

  test("a search that fails is said and can be repeated, and the semester stays", async ({
    page,
  }) => {
    await openSemester(page, EPS);
    // What the server sends when it fails halfway: an error for that part.
    let broken = 0;
    await page.route(/cuadrar=1/, async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      const part = /^([0-9a-f]+):.*formas? de (?:cuadr|acerc)arlos.*$/m;
      if (broken > 0 || !part.test(body)) return route.fulfill({ response });
      broken++;
      await route.fulfill({
        response,
        body: body.replace(part, '$1:E{"digest":"1"}'),
      });
    });
    await page.goto(PATH);
    const strip = credits(page);
    await strip.getByText(OPTIONS).click();
    await expect(
      strip.getByText("No hemos podido buscarlo.").first(),
    ).toBeVisible();
    expect(broken).toBe(1);
    await expect(strip.locator("[aria-live=polite]")).toHaveText(
      "No hemos podido buscarlo.",
    );
    await expect(strip).toContainText("3 ECTS de diferencia");
    await expect(
      page.getByRole("link", { name: /Aprendizaje automático/ }).first(),
    ).toBeVisible();
    await strip.getByRole("button", { name: "Volver a intentarlo" }).click();
    await expect(
      strip.getByRole("heading", { name: "Une Estadística con Statistics." }),
    ).toBeVisible();
    await expect(strip.getByText("No hemos podido buscarlo.")).toHaveCount(0);
  });

  test("without a connection the semester stays, and it can be repeated", async ({
    page,
    context,
  }) => {
    await openSemester(page, EPS);
    await page.goto(PATH);
    const strip = credits(page);
    await page.waitForLoadState("networkidle");
    await context.setOffline(true);
    await strip.getByText(OPTIONS).click();
    const again = strip.getByRole("button", { name: "Volver a intentarlo" });
    await expect(again).toBeVisible();
    await expect(strip).toContainText("3 ECTS de diferencia");
    await context.setOffline(false);
    await again.click();
    await expect(
      strip.locator("summary").filter({ hasText: OPTIONS }),
    ).toBeFocused();
    await expect(
      strip.getByRole("heading", { name: "Une Estadística con Statistics." }),
    ).toBeVisible();
  });

  test("a match of several counts whole, and can be split into the smallest ones", async ({
    page,
  }) => {
    const { matches } = await openSemester(page, EPS, LABORATORY);
    const joined = BEFORE.map((b) =>
      b.replace(SYSTEMS.title, LABORATORY.title),
    );
    await page.goto(PATH);
    await page
      .getByRole("link", { name: /Aprendizaje automático/ })
      .first()
      .click();
    const whole = page.getByRole("region", { name: "Esta unión va entera" });
    await expect(whole).toContainText(
      "Tienes que aprobar Machine Learning y Operating Systems, Robotics and Cryptography para que cuenten Aprendizaje automático y Sistemas operativos.",
    );
    await whole.getByText("Leer la norma").click();
    await expect(whole).toContainText(
      "El estudiante deberá aprobar todo el bloque en destino",
    );
    await expect(whole).toContainText(
      "Aprendizaje automático con Machine Learning (5 por 6 ECTS)",
    );
    // Only the pair that is not about the same is said to match partly.
    await expect(whole).toContainText(
      "Coincide solo en parte con Sistemas operativos. Mira en la guía cuánto le dedica.",
    );
    await expectNoAxeViolations(page);
    await whole.getByRole("button", { name: "Separarla así" }).click();
    await expect(whole).toHaveCount(0);
    expect(await matches()).toEqual([
      "Aprendizaje automático = Machine Learning",
      "Redes de ordenadores = Computer Networks",
      "Sistemas operativos = Operating Systems, Robotics and Cryptography",
    ]);
    await page.getByRole("button", { name: "Deshacer" }).click();
    await expect(whole).toBeVisible();
    expect(await matches()).toEqual(joined);

    // By hand it is said before joining and at the moment of doing it.
    await page
      .getByRole("link", { name: /Redes de ordenadores/ })
      .first()
      .click();
    await expect(whole).toHaveCount(0);
    await page.getByText("Añadir otra asignatura").click();
    await expect(page.getByRole("main")).toContainText("Irá entera");
    await page.getByRole("button", { name: /^Statistics/ }).click();
    await expect(
      page.getByRole("status").getByText("Va entera: tendrás que aprobar"),
    ).toBeVisible();
    await expect(whole).toContainText("para que cuente Redes de ordenadores");
  });

  test("without a sourced rule there are totals, and no rule is made up", async ({
    page,
  }) => {
    await openSemester(page);
    await page.goto(PATH);
    const strip = credits(page);
    await expect(strip).toContainText("3 ECTS de diferencia");
    await expect(strip).toContainText(
      "No consta qué diferencia admite tu universidad.",
    );
    await expect(strip.locator("details")).toHaveCount(0);
    await page
      .getByRole("link", { name: /Aprendizaje automático/ })
      .first()
      .click();
    await expect(page.getByRole("main")).toContainText(
      "No consta si tu universidad cuenta esta unión entera o por partes.",
    );
  });
});

test.describe("credits that match, on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });

  test("reads and changes with the keyboard, in light and dark, without scrolling sideways", async ({
    page,
  }) => {
    const { matches } = await openSemester(page, EPS);
    await page.goto(PATH);
    const strip = credits(page);
    const summary = strip.locator("summary").filter({ hasText: OPTIONS });
    await expect(summary).toBeVisible();
    await summary.focus();
    await page.keyboard.press("Enter");
    const apply = strip.getByRole("button", {
      name: "Hacer este cambio Une Estadística con Statistics.",
    });
    await expect(apply).toBeVisible();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expectNoAxeViolations(page);
    }
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBe(0);
    const box = await apply.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await apply.focus();
    await page.keyboard.press("Enter");
    await expect(strip).toContainText("Suman lo mismo");
    // The message, where undoing is, takes the focus instead of losing it.
    await expect(page.getByRole("button", { name: "Deshacer" })).toBeVisible();
    expect(await matches()).toContain("Estadística = Statistics");
  });
});
