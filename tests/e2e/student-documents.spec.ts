import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import { expect, type Locator, type Page } from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import {
  attachRandomAuthIp,
  expectPath,
  newEmail,
  signUpAndVerify,
  test,
  waitForAnimations,
} from "./helpers.ts";

const path = "/estudiante/documentos";
const api = "/api/estudiante/propuestas";
const file = (id: string) => `${api}/versiones/${id}/exportar`;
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
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

test("a visitor must sign in and a new student can find the empty index through the palette", async ({
  page,
}) => {
  await page.goto(path);
  await expectPath(page, "/entrar");
  expect(new URL(page.url()).searchParams.get("siguiente")).toBe(path);
  await signUpAndVerify(page, newEmail());
  await page
    .getByRole("button", { name: /Busca asignatura, destino o sección/ })
    .click();
  const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
  await palette.getByRole("combobox").fill("documentos");
  await page.keyboard.press("Enter");
  await expectPath(page, path);
  await expect(
    page.getByRole("heading", { name: "Todavía no hay versiones" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Ir a Mis propuestas" }),
  ).toHaveAttribute("href", "/estudiante/propuestas");
  await accessible(page);
});

async function fixture(page: Page) {
  const email = newEmail();
  await signUpAndVerify(page, email);
  const {
    destinations: [bo, br, , dr],
  } = await seedDemo(email);
  const req = page.request;
  async function create(
    destinationInstitutionId: string | undefined,
    title: string,
  ) {
    const res = await req.put(`${api}/borradores`, {
      data: { destinationInstitutionId, period: "desconocido", title },
    });
    expect(res.status()).toBe(201);
    return (await res.json()).draft.id as string;
  }
  async function save(draftId: string) {
    const res = await req.post(`${api}/versiones`, {
      data: { draftId, idempotencyKey: randomUUID() },
    });
    expect(res.status()).toBe(201);
    return (await res.json()).version.id as string;
  }
  const list = await req.get(`${api}/versiones`);
  const [original] = (await list.json()).versions;
  // The demo adds a second block to the draft after freezing v1.
  const endpoint = `${api}/borradores/${original.draftId}`;
  const { draft } = await (await req.get(endpoint)).json();
  const question = {
    id: randomUUID(),
    text: "¿Coinciden los horarios de prácticas?",
    blockId: null,
    sourceUrl: null,
  };
  async function revise(
    title: string,
    resolved: boolean,
    expectedRevision: number,
  ) {
    const changed = await req.put(endpoint, {
      data: {
        title,
        period: draft.period,
        academicYear: draft.academicYear,
        blocks: draft.blocks,
        doubts: [{ ...question, resolved }],
        expectedRevision,
      },
    });
    expect(changed.status()).toBe(200);
    return save(original.draftId);
  }
  const second = await revise(
    "Sistemas y aprendizaje estadístico",
    false,
    draft.revision,
  );
  const third = await revise(
    "Segundo semestre · Horarios revisados",
    true,
    draft.revision + 1,
  );
  const dresden = await save(await create(dr, "Propuesta para Dresde"));
  const brno = await save(await create(br, "Propuesta para Brno"));
  expect((await req.delete(`${api}/borradores/${original.draftId}`)).ok()).toBe(
    true,
  );
  await create(bo, "Borrador nuevo sin versionar");
  return { first: original.id as string, second, third, dresden, brno };
}

test("versions from deleted drafts stay searchable and accessible across viewports without exports", async ({
  page,
}, info) => {
  const { first, second, third, dresden, brno } = await fixture(page);
  await page.goto(`${path}?version=${second}`);
  const nav = page.getByRole("navigation", { name: "Principal" });
  await expect(nav.getByRole("link", { name: "Documentos" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const main = page.getByRole("main");
  const detail = main.locator("#document-detail");
  await expect(main).not.toContainText("Borrador nuevo sin versionar");
  await expect(
    main.getByRole("heading", { name: "5 versiones" }),
  ).toBeVisible();
  await expect(
    detail.getByRole("heading", { name: /Bolonia.*v2/ }),
  ).toBeVisible();
  await expect(
    detail.getByRole("list", { name: "Asignaturas de origen" }),
  ).toHaveCount(2);
  for (const [width, height] of [
    [1440, 1000],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await accessible(page);
      await page.screenshot({
        path: info.outputPath(`documentos-${width}-${colorScheme}.png`),
        fullPage: true,
      });
    }
  }
  await expect(detail).toContainText("¿Coinciden los horarios de prácticas?");
  await main.getByRole("button", { name: /^Bolonia.*v3/ }).click();
  await expect(
    detail.getByRole("heading", { name: /Bolonia.*v3/ }),
  ).toBeVisible();
  await expect(detail).not.toContainText(
    "¿Coinciden los horarios de prácticas?",
  );
  const search = main.getByRole("searchbox");
  await search.fill("sistemi 18471");
  await expect(
    main.getByRole("heading", { name: "2 versiones" }),
  ).toBeVisible();
  await search.fill("bolonia");
  await expect(
    main.getByRole("heading", { name: "3 versiones" }),
  ).toBeVisible();
  await main
    .getByRole("combobox")
    .selectOption({ label: "Brno (demostración)" });
  await expect(main.getByText("Sin coincidencias")).toBeVisible();
  await main.getByRole("button", { name: "Quitar filtros" }).click();
  await expect(search).toBeFocused();
  const select = main.getByRole("button", { name: /^Bolonia.*v1/ });
  await select.focus();
  await page.keyboard.press("Enter");
  await expect(detail).toBeFocused();
  await expect(
    detail.getByRole("list", { name: "Asignaturas de origen" }),
  ).toHaveCount(1);
  await detail.getByRole("button", { name: /Volver a las versiones/ }).click();
  await expect(select).toBeFocused();
  for (const id of [first, second, third, dresden, brno])
    expect((await page.request.get(file(id))).status()).toBe(404);
});

test("quick exports, failure and retry stay on the correct version and other students cannot open it", async ({
  page,
  browser,
}) => {
  const { first, second, brno } = await fixture(page);
  await page.goto(`${path}?version=${second}`);
  const main = page.getByRole("main");
  const detail = main.locator("#document-detail");
  const list = main.getByRole("region", { name: "5 versiones" });
  async function download(button: Locator, id: string) {
    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      button.click(),
    ]);
    const bytes = readFileSync(await dl.path());
    const cached = await page.request.get(file(id));
    expect(cached.ok()).toBe(true);
    expect(bytes.equals(await cached.body())).toBe(true);
    expect(bytes.toString("latin1")).toContain("NO OFICIAL");
    return { name: dl.suggestedFilename(), bytes };
  }
  const a = await download(
    list.getByRole("button", { name: /Descargar PDF · Bolonia.*v1/ }),
    first,
  );
  const b = await download(
    list.getByRole("button", { name: /Descargar PDF · Brno.*v1/ }),
    brno,
  );
  expect(a.name).toMatch(/^propuesta-bolonia-.*-no-oficial-v1\.pdf$/);
  expect(b.name).toMatch(/^propuesta-brno-.*-no-oficial-v1\.pdf$/);
  await expect(
    detail.getByRole("heading", { name: /Bolonia.*v2/ }),
  ).toBeVisible();
  await page.route(
    `**${file(second)}`,
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await detail.getByRole("button", { name: /Descargar PDF/ }).click();
  await expect(detail.getByRole("status")).toContainText(
    "No se pudo descargar",
  );
  const v2 = await download(
    detail.getByRole("button", { name: /Reintentar descarga/ }),
    second,
  );
  const again = await download(
    detail.getByRole("button", { name: /Descargar PDF/ }),
    second,
  );
  expect(again.bytes.equals(v2.bytes)).toBe(true);
  expect(v2.name).toMatch(/-v2\.pdf$/);
  const other = await browser.newContext();
  try {
    await attachRandomAuthIp(other);
    const peer = await other.newPage();
    await signUpAndVerify(peer, newEmail());
    for (const id of [second, randomUUID()]) {
      await peer.goto(`${path}?version=${id}`);
      await expect(
        peer.getByText("Esta versión no está disponible."),
      ).toBeVisible();
      await expect(peer.getByRole("main")).not.toContainText("Bolonia");
      expect((await peer.request.get(file(id))).status()).toBe(403);
      expect((await peer.request.post(file(id))).status()).toBe(403);
    }
  } finally {
    await other.close();
  }
});

test("a replacement draft starts empty and keeps the deleted draft's versions separate (#355)", async ({
  page,
}) => {
  const { second, third } = await fixture(page);
  await page.goto("/estudiante/propuestas");
  const main = page.getByRole("main");
  const title = "Borrador nuevo sin versionar";
  await expect(main.getByRole("heading", { name: title })).toBeVisible();
  const bar = main.getByRole("region", {
    name: /Balance de la propuesta para Bolonia/,
  });
  const tab = main.getByRole("link", { name: /^Bolonia/ });
  const panel = main.getByRole("region", { name: "Versiones", exact: true });
  await expect(bar).toContainText("Borrador · sin versiones guardadas");
  await expect(bar).not.toContainText("Basado en");
  await expect(bar.getByRole("button", { name: /PDF/ })).toHaveCount(0);
  await expect(tab).toContainText("sin versiones");
  await expect(panel).toContainText("Todavía no has guardado ninguna versión");
  await expect(panel).not.toContainText("Cambios frente a");
  await expect(panel.getByRole("listitem")).toHaveCount(0);

  // Numbering continues per destination, even across different drafts.
  await bar.getByRole("button", { name: "Guardar como versión" }).click();
  await expect(bar).toContainText("Borrador · guardado como v4");
  await page.reload();
  await expect(tab).toContainText("v4");
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  await expect(panel).toContainText("Versión 4 ·");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    bar
      .getByRole("button", { name: "PDF NO OFICIAL de la versión v4" })
      .click(),
  ]);
  const pdf = readFileSync(await download.path()).toString("latin1");
  expect(pdf).toContain("NO OFICIAL");
  expect(pdf).toContain(title);
  expect((await page.request.get(file(third))).status()).toBe(404);

  // The tab names the latest version, but the palette counts saved versions.
  await main.getByRole("link", { name: /^Brno/ }).click();
  await expect(
    main.getByRole("heading", { name: "Propuesta para Brno" }),
  ).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
  await palette.getByRole("combobox").fill("propuesta para bolonia");
  const option = palette.getByRole("option", {
    name: /^Propuesta para Bolonia/,
  });
  await expect(option).toHaveAccessibleName(/ 1 versión$/);
  await option.click();
  await expect(bar).toContainText("Borrador · guardado como v4");

  await main
    .getByRole("link", { name: "Propuestas borradas · 3 versiones" })
    .click();
  await expect(page).toHaveURL(/\/estudiante\/propuestas\?borradas=1$/);
  const table = main.getByRole("table", {
    name: "Versiones de propuestas que borraste",
  });
  await expect(table.getByRole("rowheader")).toHaveCount(3);
  for (const number of [1, 2, 3]) {
    const row = table.getByRole("row").filter({
      has: page.getByRole("rowheader", { name: `v${number}`, exact: true }),
    });
    await expect(row).toContainText("Bolonia");
    await expect(
      row.getByRole("button", { name: /Descargar PDF/ }),
    ).toBeVisible();
  }

  await page.goto(`${path}?version=${second}`);
  const detail = main.locator("#document-detail");
  await expect(
    detail.getByRole("heading", { name: /Bolonia.*v2/ }),
  ).toBeVisible();
  await expect(detail).toContainText("¿Coinciden los horarios de prácticas?");
  await main.getByRole("button", { name: /^Bolonia.*v4/ }).click();
  await expect(
    detail.getByRole("heading", { name: /Bolonia.*v4/ }),
  ).toBeVisible();
  await expect(detail).toContainText("Versión sin bloques");
  await expect(detail).not.toContainText(
    "¿Coinciden los horarios de prácticas?",
  );
});
