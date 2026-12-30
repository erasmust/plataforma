import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import {
  newEmail,
  signUpAndVerify,
  test,
  waitForAnimations,
} from "./helpers.ts";
import { analyseFit, seedFitScenario } from "./student-fit-seed.ts";

const SPRING = "Se da en el segundo semestre y tú vas en el primero";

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

test("an unread analysis says what clashes and leads to the other courses", async ({
  page,
}) => {
  const scenario = await seedFitScenario();
  await signUpAndVerify(page, newEmail());
  await page.goto(await analyseFit(page, scenario, { reading: false }));

  const answer = page.locator("section[aria-labelledby=detalle]");
  // The suggestion stays first, with its fact and the quote behind it.
  await expect(answer.getByRole("heading", { level: 2 })).toContainText(
    scenario.destination.spring.title,
  );
  const line = answer.locator("summary", { hasText: SPRING });
  await expect(line).toContainText("No encaja con lo que nos dijiste");
  const quotes = line.locator("xpath=..").locator("q");
  await expect(quotes.first()).toBeHidden();
  await line.click();
  await expect(quotes).toHaveText(["Spring", "English"]);

  // The rule is still unknown, and there is no false «no doubts».
  await expect(
    page.getByRole("region", { name: "Normas que se aplican" }),
  ).toContainText("PeriodoNo se puede comprobar");
  await expect(answer).toContainText("Falta leer y comparar los dos temarios");
  await expect(answer).not.toContainText("no dejó dudas");
  await expect(answer).not.toContainText("%");
  await checkAxe(page);

  await answer.getByRole("link", { name: "Ver otras asignaturas" }).click();
  await expect(page).toHaveURL(/\/estudiante\/plan\?.*#unir-con-otra$/);
  const aside = page.getByRole("complementary", {
    name: "Asignatura elegida",
  });
  await expect(
    aside.getByRole("region", { name: "Lo más parecido, sin evaluar" }),
  ).toContainText(SPRING);
  const byHand = aside.locator("details", { hasText: "Unir con otra" });
  await expect(byHand.getByRole("searchbox")).toBeFocused();
  // Its fact is the same one, a tap away, before joining it.
  const fits = byHand.locator("li", {
    hasText: scenario.destination.autumn.title,
  });
  await fits.locator("summary").click();
  await expect(fits.locator("q")).toHaveText([
    "Autumn",
    "English",
    "Basic programming in Python.",
  ]);
  await checkAxe(page);
  await fits
    .getByRole("button", { name: scenario.destination.autumn.title })
    .click();
  await expect(aside).toContainText("Añadida por ti. Sin evaluar.");
  // Stored, and not only shown: the draft refuses any field it does not know.
  await page.reload();
  await expect(aside).toContainText("Añadida por ti. Sin evaluar.");
  await expect(aside).toContainText("Se da en el primer semestre. En inglés");

  // The proposal keeps its stay when the profile changes: each one names its own.
  const analysis = await analyseFit(page, scenario, {
    reading: false,
    period: "S2",
  });
  await page.goto(analysis);
  await expect(answer).toContainText(
    "Se da en el segundo semestre. En inglés. Comparado con tu perfil: segundo semestre.",
  );
  await page.goto(`/estudiante/plan?destino=${scenario.destinationId}`);
  await expect(aside).toContainText(
    "Se da en el primer semestre. En inglés. Comparado con tu propuesta: primer semestre.",
  );
});

test("what clashes is joined one by one, never as something that fits", async ({
  page,
}) => {
  const scenario = await seedFitScenario();
  await signUpAndVerify(page, newEmail());
  const analysis = await analyseFit(page, scenario, { reading: true });
  await page.goto(
    `/estudiante/plan?destino=${scenario.destinationId}&asignatura=${scenario.origin.networks.courseId}`,
  );
  const aside = page.getByRole("complementary", {
    name: "Asignatura elegida",
  });
  // Its topics may fit and its stay does not: said together, not one by one.
  const syllabus =
    "El temario puede encajar, pero ni el semestre ni el idioma lo hacen.";
  await expect(aside).toContainText(syllabus);
  await expect(aside).not.toContainText("Puede encajar, pero queda algo");
  await expect(aside).toContainText(
    `${SPRING}. En noruego, que no está en tu perfil. Pide conocimientos previos.`,
  );
  await expect(
    aside.getByRole("button", { name: "Unir con Computer Networks" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Completar con lo que no choca" }),
  ).toHaveCount(0);

  // The rows keep their own height, however much the panel beside them grows.
  await page.setViewportSize({ width: 1440, height: 900 });
  const cards = page.locator("[data-origin], [data-destination]");
  await expect(cards).toHaveCount(4);
  await expect(cards.first()).toBeVisible();
  const heights = () =>
    cards.evaluateAll((all) =>
      all.map((c) => c.getBoundingClientRect().height),
    );
  const closed = await heights();
  expect(Math.max(...closed)).toBeLessThan(120);

  // The button is gone, and the screen says what it left out and why.
  await expect(
    page.getByText(
      "«Completar con lo que no choca» no tiene nada que añadir: no encajan Databases (no cabe en el primer semestre) y Computer Networks (no cabe en el primer semestre, otro idioma).",
    ),
  ).toBeVisible();

  // By hand: what fits, what is not known and what clashes, in that order.
  await aside.getByText("Unir con otra", { exact: true }).click();
  const byHand = aside.locator("details", { hasText: "Unir con otra" });
  await expect(byHand.locator("li button")).toContainText([
    "Databases in Practice",
    "Medieval History",
    "Academic Writing",
    "Computer Networks",
    "Databases",
  ]);
  expect(await heights()).toEqual(closed);
  // Each one with its state in view.
  await expect(byHand.locator("li summary")).toContainText([
    "Encaja.",
    "Encaja.",
    "Falta un dato. No consta en qué semestre se da. No consta el idioma.",
    "No encaja.",
    "No encaja.",
  ]);
  await checkAxe(page);

  await page.goto(analysis);
  const answer = page.locator("section[aria-labelledby=detalle]");
  await expect(answer).toContainText(
    "El temario puede encajar, pero el semestre no.",
  );

  // The same facts follow the profile: a whole year holds both semesters.
  const saved = await page.request.put("/api/estudiante/contexto", {
    data: {
      ...scenario.profile,
      period: "anual",
      languages: [],
      originCourseIds: [
        scenario.origin.databases.courseId,
        scenario.origin.networks.courseId,
      ],
    },
  });
  expect(saved.ok()).toBe(true);
  await page.goto(analysis);
  await expect(answer).toContainText(
    "Se da en el segundo semestre, dentro de tu curso. En inglés; no nos has dicho qué idiomas hablas.",
  );
  await expect(answer).not.toContainText("No encaja con lo que nos dijiste");
  await expect(answer).not.toContainText("El temario puede encajar");
});
