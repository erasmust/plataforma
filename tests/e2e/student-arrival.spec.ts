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
import pg from "pg";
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
/**
 * The day of every page here (request-clock.mjs): the cited dates of the data
 * expire, and arrival-expiry.test.ts is the one that watches it.
 */
const NOW = new Date("2026-12-29T11:00:00Z");
const at = (instant: Date) => ({ "x-e2e-now": instant.toISOString() });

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
  // The account must already exist on the days that the pages are asked for.
  const db = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL });
  try {
    const { rowCount } = await db.query(
      `UPDATE identity.membership SET valid_from = '2026-01-01'
       WHERE user_id = (SELECT id FROM identity."user" WHERE email = $1)`,
      [email],
    );
    expect(rowCount).toBe(1);
  } finally {
    await db.end();
  }
  await page.setExtraHTTPHeaders(at(NOW));
  // Written with the real clock, like the database does with the rest.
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

  // What decides something today is in sight; the rest waits, with its line.
  const main = page.getByRole("main");
  await expect(main).toContainText("Llega entre el 1 de enero y el 5 de enero");
  await expect(page.getByRole("region", { name: "Lo próximo" })).toContainText(
    "1 de febrero de 2027. Faltan 34 días",
  );
  const pay = page.getByRole("region", { name: /sin jugármela/ });
  await expect(pay).toContainText("No nos consta que Universidad de Bergen");
  await expect(pay).toContainText("Acepta el contrato en el plazo que marca");
  // Who is not admitted has to cancel in time as well.
  await expect(pay).toContainText("Si la UiB no te admite, también tienes que");
  // Every line of the same page names it once.
  await expect(pay.getByText(/^Fuente: /)).toHaveCount(1);
  const housing = page.getByRole("region", { name: "Alojamiento" });
  await expect(housing).toContainText(
    "Sammen: se pide del 1 de octubre al 1 de noviembre. Cerrado.",
  );
  await expect(housing.getByText("Señales de estafa")).toBeHidden();

  // A link opens its section and takes the focus there, also the second time.
  const go = page
    .getByRole("navigation", { name: "Apartados" })
    .getByRole("link", { name: "Alojamiento" });
  for (let i = 0; i < 2; i++) {
    await go.press("Enter");
    await expect(housing.getByText("Señales de estafa")).toBeVisible();
    await expect(page.locator("summary#alojamiento")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(housing.getByText("Señales de estafa")).toBeHidden();
  }

  // Three dates that are not the same one, and nobody calls the first mandatory.
  await page.goto(`${path}?destino=${bergen}#fechas`);
  const dates = page.getByRole("region", { name: "Fechas del semestre" });
  await expect(dates.getByText("Empieza el semestre")).toBeVisible();
  await expect(dates).toContainText("Primera actividad obligatoria");
  // The whole quote is one tap away, with its scope and its review day.
  await dates.getByText("Fuente: Universidad de Bergen").first().click();
  await expect(dates.locator("blockquote").first()).toBeVisible();
  await expect(dates).toContainText("Hay que volver a leerlo antes del");

  // One's own stay first; the other cases apart, without asking for any.
  const paperwork = page.getByRole("region", { name: "Trámites" });
  await paperwork.locator("summary").first().click();
  await expect(paperwork.getByRole("heading", { level: 3 })).toHaveText([
    "Con nacionalidad de la UE, un semestre",
    "Si te quedas más tiempo",
    "Si no tienes nacionalidad de la UE",
  ]);
  await expect(paperwork.getByText("El número noruego no se pide")).toHaveCount(
    1,
  );
  await expect(page.locator("main select, main input[type=radio]")).toHaveCount(
    0,
  );
  const text = (await main.textContent()) ?? "";
  expect(containsForbiddenAcademicTerm(text)).toBe(false);

  // Another day, other answers: the room can still be asked for.
  await page.setExtraHTTPHeaders(at(new Date("2026-10-15T11:00:00Z")));
  await page.reload();
  await expect(housing).toContainText("Abierto ahora");
  await expect(page.getByRole("region", { name: "Lo próximo" })).toContainText(
    "Último día para pedir residencia en Sammen",
  );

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

test("everything can be read on paper and without scripts", async ({
  page,
  browser,
}, info) => {
  const { bergen } = await seedArrival(page);
  const inside = [
    "Primera actividad obligatoria",
    "Señales de estafa",
    "Si no tienes nacionalidad de la UE",
    "Consejo nuestro",
    "Abrir ESN Bergen",
  ];
  const address = `${path}?destino=${bergen}`;
  await page.goto(address);
  await expect(page.getByText("Señales de estafa")).toBeHidden();
  await page.emulateMedia({ media: "print" });
  for (const text of inside)
    await expect(page.getByText(text).last()).toBeVisible();
  await expect(page.locator("blockquote").first()).toBeVisible();
  await expect(page.locator("blockquote").last()).toBeVisible();

  const context = await browser.newContext({
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
    extraHTTPHeaders: at(NOW),
    viewport: { width: 390, height: 844 },
  });
  try {
    const plain = await context.newPage();
    await plain.goto(address);
    for (const text of inside)
      await expect(plain.getByText(text).last()).toBeVisible();
    await plain.screenshot({
      path: info.outputPath("sin-javascript-390.png"),
      fullPage: true,
    });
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
      // The eve of the lectures is a Sunday, and no keys are given on Sundays.
      if (key === "krakow")
        await expect(main).toContainText(
          "horario publicado es el viernes 26 de febrero de 2027",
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
      if (key !== "other")
        // Folded, it is read in one go. It was 5300 and 8100 before.
        expect(
          await page.evaluate(() => document.documentElement.scrollHeight),
        ).toBeLessThan(width === 390 ? 2700 : 1600);
    }
    if (key === "other") return;
    // The folded sections meet the same bar once they are open.
    await page.emulateMedia({ colorScheme: "light" });
    for (const id of ["fechas", "alojamiento", "tramites", "salud", "gente"])
      await page.locator(`summary#${id}`).click();
    await accessible(page);
    await page.screenshot({
      path: info.outputPath(`${key}-390-abierta.png`),
      fullPage: true,
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await accessible(page);
    await page.screenshot({
      path: info.outputPath(`${key}-1440-abierta.png`),
      fullPage: true,
    });
  });

test("while the residence can be cancelled, its terms fit in the same page", async ({
  page,
}) => {
  const { bergen } = await seedArrival(page);
  await page.setExtraHTTPHeaders(at(new Date("2026-10-10T11:00:00Z")));
  await page.goto(`${path}?destino=${bergen}`);
  const main = page.getByRole("main");
  await expect(main).toContainText("Puedes anular hasta el 30 de noviembre");
  await expect(main).toContainText("la UiB tiene que confirmarlo");
  for (const [width, cap] of [
    [1440, 1600],
    [390, 2700],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight),
    ).toBeLessThan(cap);
  }
  await page.locator("summary#alojamiento").click();
  await expect(main).toContainText("por su formulario de contacto");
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
  await trip.getByLabel("Hora").fill("23:30");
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
  // The hours that are published today do not reach February.
  await expect(result).toContainText("No te falta ninguna noche");
  await expect(result).toContainText("No nos consta a qué hora dan las llaves");
  // The desk closes earlier on New Year's Day.
  await trip.getByLabel("Día en que llegas").fill("2027-01-01");
  await trip.getByLabel("Hora").fill("19:45");
  await trip.getByLabel("Desde cuándo tienes habitación").fill("2027-01-01");
  await expect(result).toContainText(
    "El horario publicado de llaves ese día es de 9:00 a 19:30 y llegas fuera",
  );
  await expect(result).toContainText("puede que nadie te dé las llaves");
  await expect(result).not.toContainText("No te falta ninguna noche");
});

test("what is written before the page is ready is kept", async ({ page }) => {
  const { bergen } = await seedArrival(page);
  let release = () => {};
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await ready;
    await route.continue();
  });
  await page.goto(`${path}?destino=${bergen}`, { waitUntil: "commit" });
  const trip = page.getByRole("region", { name: "Prueba con tu viaje" });
  await trip.getByLabel("Día en que llegas").fill("2027-02-05");
  await trip.getByLabel("Desde cuándo tienes habitación").fill("2027-02-09");
  await expect(trip.getByRole("status")).toContainText("Pon el día de llegada");
  release();
  await expect(trip.getByRole("status")).toContainText("Te faltan 4 noches");
  await expect(trip.getByLabel("Día en que llegas")).toHaveValue("2027-02-05");
});
