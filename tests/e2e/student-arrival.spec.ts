import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { containsForbiddenAcademicTerm } from "@ea/engine";
import {
  entryRevision,
  listInstitutionsByIds,
  saveEntry,
} from "@ea/institutions";
import { closeJobs } from "@ea/jobs";
import { expect, type Page } from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import {
  attachRandomAuthIp,
  expectPath,
  newEmail,
  signUpAndVerify,
  test,
  waitForAnimations,
} from "./helpers.ts";

const path = "/estudiante/plazos/llegada";
test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

async function accessible(page: Page) {
  await waitForAnimations(page);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual(
    [],
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

/** The invented destinations of the demo become the two that have data. */
async function seedArrival(page: Page) {
  const email = newEmail();
  await signUpAndVerify(page, email);
  const { destinations } = await seedDemo(email, new Date());
  const [bergen, krakow, other] = destinations;
  if (!bergen || !krakow || !other) throw new Error("no destinations");
  for (const [id, name, country, website] of [
    [bergen, "Universidad de Bergen", "NO", "https://www.uib.no/en"],
    [krakow, "Universidad AGH de Cracovia", "PL", "https://www.agh.edu.pl/en"],
  ] as const) {
    const [current] = await listInstitutionsByIds([id]);
    if (!current) throw new Error("no institution");
    const saved = await saveEntry(
      "institution",
      id,
      {
        code: current.code,
        name,
        country,
        website,
        sourceUrl: current.sourceUrl,
        sourceQuote: current.sourceQuote,
      },
      "synthetic-arrival",
      { expectedRevision: entryRevision(current) },
    );
    expect(saved).toMatchObject({ ok: true });
  }
  return { bergen, krakow, other };
}

test("a visitor must sign in and a new student is told what is missing", async ({
  page,
}) => {
  await page.goto(`${path}?semestre=S2`);
  await expectPath(page, "/entrar");
  expect(new URL(page.url()).searchParams.get("siguiente")).toBe(
    `${path}?semestre=S2`,
  );
  await signUpAndVerify(page, newEmail());
  await page.goto(path);
  await expect(
    page.getByRole("link", { name: "Completar mi perfil" }),
  ).toHaveAttribute("href", "/estudiante/contexto");
  await accessible(page);
});

test("a destination in study leads from its deadlines to a cited arrival", async ({
  page,
  browser,
}) => {
  const { bergen } = await seedArrival(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/estudiante/plazos");
  await page
    .getByRole("region", { name: "Tu llegada a cada destino" })
    .getByRole("link", { name: "Universidad de Bergen" })
    .click();
  await expectPath(page, path);
  await expect(
    page.getByRole("heading", { level: 1, name: "Tu llegada a Bergen" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Principal" })
      .getByRole("link", { name: "Calendario" }),
  ).toHaveAttribute("aria-current", "page");

  // Three dates that are not the same one, and nobody calls the first mandatory.
  const when = page.getByRole("region", { name: "Cuándo llegar" });
  await expect(when).toContainText("Empieza el semestre");
  await expect(when).toContainText("Primera actividad obligatoria");
  // The whole quote is one tap away, with its scope and its review day.
  await when.locator("summary").first().click();
  await expect(when.locator("blockquote").first()).toBeVisible();
  await expect(when).toContainText("Hay que volver a leerlo antes del");

  // Both nationality cases are shown without asking for it.
  const paperwork = page.getByRole("region", { name: "Trámites" });
  for (const name of ["Con nacionalidad de la UE", "Sin nacionalidad de la UE"])
    await expect(paperwork.getByRole("heading", { name })).toBeVisible();
  await expect(paperwork).toContainText("Dos semestres o más");
  await expect(page.locator("main select, main input[type=radio]")).toHaveCount(
    0,
  );
  const pay = page.getByRole("region", { name: /sin jugármela/ });
  await expect(pay).toContainText("Lo que sigue sin decidir");
  await expect(pay).toContainText("No nos consta que Universidad de Bergen");
  await expect(pay).toContainText("Tienes que aceptar la habitación");
  const text = (await page.locator("main").textContent()) ?? "";
  expect(containsForbiddenAcademicTerm(text)).toBe(false);

  // The address only chooses among one's own destinations.
  const context = await browser.newContext();
  try {
    await attachRandomAuthIp(context);
    const second = await context.newPage();
    await signUpAndVerify(second, newEmail());
    await second.goto(`${path}?destino=${bergen}`);
    await expect(
      second.getByRole("link", { name: "Completar mi perfil" }),
    ).toBeVisible();
    await expect(second.getByRole("main")).not.toContainText("Bergen");
  } finally {
    await context.close();
  }
});

for (const [name, key] of [
  ["Bergen", "bergen"],
  ["Cracovia", "krakow"],
  ["una universidad sin datos", "other"],
] as const)
  test(`${name}: readable on desktop and phone, light and dark`, async ({
    page,
  }, info) => {
    const seeded = await seedArrival(page);
    await page.goto(`${path}?destino=${seeded[key]}`);
    const main = page.getByRole("main");
    if (key === "other") {
      // It says so, and keeps what holds anywhere in the Union.
      await expect(main).toContainText("Aún no tenemos los datos de llegada");
      await expect(main).toContainText("Señales de estafa");
      await expect(
        page.getByRole("heading", { name: "Prueba con tu viaje" }),
      ).toHaveCount(0);
    } else {
      await expect(
        page.getByRole("heading", { level: 1, name: `Tu llegada a ${name}` }),
      ).toBeVisible();
      if (key === "krakow")
        await expect(main).toContainText(
          "hasta que tu acuerdo de estudios esté firmado",
        );
    }
    expect(
      containsForbiddenAcademicTerm((await main.textContent()) ?? ""),
    ).toBe(false);
    for (const [width, height] of [
      [1440, 1000],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await accessible(page);
        await page.screenshot({
          path: info.outputPath(`${key}-${width}-${colorScheme}.png`),
          fullPage: true,
        });
      }
    }
  });

test("the journey is counted in the browser and goes to a calendar file", async ({
  page,
}, info) => {
  const { bergen } = await seedArrival(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${path}?destino=${bergen}`);
  const trip = page.getByRole("region", { name: "Prueba con tu viaje" });
  const result = trip.getByRole("status");
  await expect(result).toContainText("Pon el día de llegada");

  const requests: string[] = [];
  page.on("request", (r) => requests.push(`${r.url()} ${r.postData() ?? ""}`));
  // Friday flight at 23:30, room from Tuesday: four nights with no bed.
  await trip.getByLabel("Día en que llegas").fill("2027-02-05");
  await trip.getByLabel("Hora de llegada").fill("23:30");
  await trip.getByLabel("Desde cuándo tienes habitación").fill("2027-02-09");
  await expect(result).toContainText("Te faltan 4 noches de alojamiento");
  await expect(result).toContainText(
    "Las del viernes 5, sábado 6, domingo 7 y lunes 8.",
  );
  await expect(result).toContainText("hasta el 5 de mayo de 2027");
  await accessible(page);
  await page.screenshot({ path: info.outputPath("viaje-390.png") });

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    trip.getByRole("button", { name: /Añadir a mi calendario/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("llegada.ics");
  const file = (await readFile(await download.path(), "utf8")).replaceAll(
    "\r\n ",
    "",
  );
  expect(file).toContain("DTSTART;VALUE=DATE:20270505");
  expect(file).toContain("Fuente: Universidad de Bergen (UiB)");
  expect(requests.filter((r) => /2027-02-0[59]|23(:|%3A)30/.test(r))).toEqual(
    [],
  );
  expect(new URL(page.url()).search).toBe(`?destino=${bergen}`);

  await trip.getByLabel("Desde cuándo tienes habitación").fill("2027-02-05");
  await expect(result).toContainText("No te falta ninguna noche");
  await expect(result).toContainText("Llegas de noche");
});
