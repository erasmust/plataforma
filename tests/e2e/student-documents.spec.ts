import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { loadUserActorByEmail } from "@ea/identity";
import { saveEntry } from "@ea/institutions";
import { closeJobs } from "@ea/jobs";
import { saveStudentContext } from "@ea/mobility";
import { expect, type Locator, type Page } from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { readText } from "../../packages/core/mobility/src/proposal-pdf-reader-fixture.ts";
import { revisionOf } from "../fixtures/entry-revision.ts";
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

async function fitsWidths(page: Page, widths: number[]) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      )
      .toBeLessThanOrEqual(0);
  }
}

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
  await page.goto("/estudiante/propuestas");
  await page
    .getByRole("button", { name: /Buscar asignatura, destino o sección/ })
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

async function createDraft(
  page: Page,
  destinationInstitutionId: string | undefined,
  title: string,
  period = "desconocido",
) {
  const res = await page.request.put(`${api}/borradores`, {
    data: { destinationInstitutionId, period, title },
  });
  expect(res.status()).toBe(201);
  return (await res.json()).draft.id as string;
}

async function saveVersion(page: Page, draftId: string, expectedRevision = 1) {
  const res = await page.request.post(`${api}/versiones`, {
    data: { draftId, idempotencyKey: randomUUID(), expectedRevision },
  });
  expect(res.status()).toBe(201);
  return (await res.json()).version.id as string;
}

async function downloadExport(page: Page, button: Locator, id: string) {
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

async function fixture(page: Page) {
  const email = newEmail();
  await signUpAndVerify(page, email);
  const {
    destinations: [bo, br, , dr],
  } = await seedDemo(email);
  const req = page.request;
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
    return saveVersion(page, original.draftId, expectedRevision + 1);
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
  const dresden = await saveVersion(
    page,
    await createDraft(page, dr, "Propuesta para Dresde"),
  );
  const brno = await saveVersion(
    page,
    await createDraft(page, br, "Propuesta para Brno"),
  );
  const removed = await req.delete(
    `${endpoint}?expectedRevision=${draft.revision + 2}`,
  );
  expect(removed.ok()).toBe(true);
  await createDraft(page, bo, "Borrador nuevo sin versionar");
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
  // Each course keeps the credits it was saved with.
  await expect(
    detail
      .getByRole("listitem")
      .filter({ hasText: "Statistical Learning" })
      .getByText("12 ECTS", { exact: true }),
  ).toBeVisible();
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
  await fitsWidths(page, [1024, 320, 390]);
  await expect(detail).toContainText("¿Coinciden los horarios de prácticas?");
  await expect(detail.getByText("NO OFICIAL", { exact: true })).toBeVisible();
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
  const a = await downloadExport(
    page,
    list.getByRole("button", { name: /Descargar PDF · Bolonia.*v1/ }),
    first,
  );
  const b = await downloadExport(
    page,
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
  const v2 = await downloadExport(
    page,
    detail.getByRole("button", { name: /Reintentar descarga/ }),
    second,
  );
  const again = await downloadExport(
    page,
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
  await expect(bar).not.toContainText("Has cambiado el borrador");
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
      .getByRole("button", {
        name: "Descargar PDF de la versión v4 (NO OFICIAL)",
      })
      .click(),
  ]);
  const pdf = readText(readFileSync(await download.path()));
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
  await expect(detail).toContainText("Versión sin equivalencias");
  await expect(detail).not.toContainText(
    "¿Coinciden los horarios de prácticas?",
  );
});

test("keeps local download filenames stable across slug collisions, homonyms, renames and peer isolation (#363)", async ({
  page,
  browser,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  const actor = await loadUserActorByEmail(email);
  const run = randomUUID().slice(0, 6).toLowerCase();
  const tag = run.toUpperCase();
  const team = "e2e-documents-363";
  const source = (part: string) => ({
    sourceUrl: `https://doc-${run}.example.test/${part}`,
    sourceQuote: "Dato sintético controlado para M6-15 (#363).",
  });

  async function saveInstitution(
    id: string | null,
    code: string,
    name: string,
    country: string,
  ) {
    const key = encodeURIComponent(code.toLowerCase());
    const saved = await saveEntry(
      "institution",
      id,
      {
        code,
        name,
        country,
        website: `https://doc-${run}.example.test/${key}`,
        ...source(`inst-${key}`),
      },
      team,
      {
        expectedRevision:
          id === null ? undefined : await revisionOf("institution", id),
      },
    );
    if (!saved.ok) throw new Error(`institution ${code}: ${saved.error}`);
    return saved.id;
  }

  const originId = await saveInstitution(
    null,
    `ORIG-363-${tag}`,
    "Universidad de Origen Sintética",
    "ES",
  );
  const degree = await saveEntry(
    "degree",
    null,
    {
      institutionId: originId,
      name: "Grado Sintético de Prueba",
      level: "Grado",
      ...source("grado"),
    },
    team,
  );
  if (!degree.ok) throw new Error(`degree: ${degree.error}`);
  const context = await saveStudentContext(actor, {
    institutionId: originId,
    degreeId: degree.id,
    academicYear: "2026-27",
    period: "S2",
    languages: ["Inglés"],
    originCourseIds: [],
  });
  if (!context.ok) throw new Error(`context: ${context.error}`);

  // Use a shared per-run suffix so each collision pair collapses to the exact
  // same slug while remaining globally unique across repeated test runs.
  const northCode = `SUR-${tag}`;
  const collidingCode = `NORTE-SUR-${tag}`;
  const slashCode = `A/B-${tag}`;
  const spaceCode = `A B-${tag}`;
  const northId = await saveInstitution(
    null,
    northCode,
    "Universidad de Prueba Norte",
    "DE",
  );
  const collidingId = await saveInstitution(
    null,
    collidingCode,
    "Universidad de Prueba",
    "FR",
  );
  const homonymSlashId = await saveInstitution(
    null,
    slashCode,
    "U. Homónima",
    "IT",
  );
  const homonymSpaceId = await saveInstitution(
    null,
    spaceCode,
    "U. Homónima",
    "PL",
  );

  const main = page.getByRole("main");
  const list = main.locator("ol");
  const filter = main.getByRole("group", { name: "Filtrar por destino" });
  const downloadRow = (label: string, versionNumber: number, id: string) =>
    downloadExport(
      page,
      list.getByRole("button", {
        name: `Descargar PDF · ${label} v${versionNumber} · NO OFICIAL`,
        exact: true,
      }),
      id,
    );

  // 1. Freeze and download v1 for "Universidad de Prueba Norte" alone.
  const northDraftId = await createDraft(
    page,
    northId,
    "Título privado secreto norte",
    "S2",
  );
  const northV1Id = await saveVersion(page, northDraftId);
  await page.goto(path);
  const firstDownload = await downloadRow(
    "Universidad de Prueba Norte",
    1,
    northV1Id,
  );

  // 2. Add v1 for "Universidad de Prueba" (colliding slug) and re-download v1.
  const collidingV1Id = await saveVersion(
    page,
    await createDraft(
      page,
      collidingId,
      "Título privado secreto colisión",
      "S2",
    ),
  );
  await page.reload();
  for (const label of [
    "Universidad de Prueba Norte",
    "Universidad de Prueba",
  ]) {
    await expect(
      filter.getByRole("button", { name: label, exact: true }),
    ).toBeVisible();
  }
  const secondDownload = await downloadRow(
    "Universidad de Prueba Norte",
    1,
    northV1Id,
  );
  expect(secondDownload.bytes.equals(firstDownload.bytes)).toBe(true);
  expect(secondDownload.name).toBe(firstDownload.name);
  expect(secondDownload.name).toBe(
    `propuesta-universidad-de-prueba-norte-sur-${run}-${northId}-no-oficial-v1.pdf`,
  );

  const collidingDownload = await downloadRow(
    "Universidad de Prueba",
    1,
    collidingV1Id,
  );
  expect(collidingDownload.name).toBe(
    `propuesta-universidad-de-prueba-norte-sur-${run}-${collidingId}-no-oficial-v1.pdf`,
  );
  expect(collidingDownload.name).not.toBe(secondDownload.name);

  // 3. Add homonyms whose codes collapse on normalization.
  const homonymSlashV1Id = await saveVersion(
    page,
    await createDraft(
      page,
      homonymSlashId,
      "Título privado homónimo barra",
      "S2",
    ),
  );
  const homonymSpaceV1Id = await saveVersion(
    page,
    await createDraft(
      page,
      homonymSpaceId,
      "Título privado homónimo espacio",
      "S2",
    ),
  );
  await page.reload();
  const slashLabel = `U. Homónima · ${slashCode}`;
  const spaceLabel = `U. Homónima · ${spaceCode}`;
  for (const label of [slashLabel, spaceLabel]) {
    await expect(
      filter.getByRole("button", { name: label, exact: true }),
    ).toBeVisible();
  }
  const slashDownload = await downloadRow(slashLabel, 1, homonymSlashV1Id);
  const spaceDownload = await downloadRow(spaceLabel, 1, homonymSpaceV1Id);
  expect(slashDownload.name).toBe(
    `propuesta-u-homonima-a-b-${run}-${homonymSlashId}-no-oficial-v1.pdf`,
  );
  expect(spaceDownload.name).toBe(
    `propuesta-u-homonima-a-b-${run}-${homonymSpaceId}-no-oficial-v1.pdf`,
  );

  // 4. Rename the first institution and freeze v2: v1 keeps historical label,
  // filename and bytes while the filter reflects the latest snapshot name.
  await saveInstitution(northId, northCode, "Universidad Renovada", "DE");
  const northV2Id = await saveVersion(page, northDraftId);
  await page.reload();
  await expect(
    filter.getByRole("button", { name: "Universidad Renovada", exact: true }),
  ).toBeVisible();
  const historicalV1Download = await downloadRow(
    "Universidad de Prueba Norte",
    1,
    northV1Id,
  );
  expect(historicalV1Download.name).toBe(firstDownload.name);
  expect(historicalV1Download.bytes.equals(firstDownload.bytes)).toBe(true);
  const renamedV2Download = await downloadRow(
    "Universidad Renovada",
    2,
    northV2Id,
  );
  expect(renamedV2Download.name).toBe(
    `propuesta-universidad-renovada-sur-${run}-${northId}-no-oficial-v2.pdf`,
  );

  for (const suggested of [
    firstDownload.name,
    collidingDownload.name,
    slashDownload.name,
    spaceDownload.name,
    renamedV2Download.name,
  ]) {
    expect(suggested).not.toContain("privado");
    expect(suggested).not.toContain("secreto");
    expect(suggested).not.toContain(email.split("@")[0] ?? "");
  }

  // 5. Negative access: another student cannot view or export any of these versions.
  const other = await browser.newContext();
  try {
    await attachRandomAuthIp(other);
    const peer = await other.newPage();
    await signUpAndVerify(peer, newEmail());
    for (const versionId of [northV1Id, collidingV1Id, northV2Id]) {
      await peer.goto(`${path}?version=${versionId}`);
      await expect(
        peer.getByText("Esta versión no está disponible."),
      ).toBeVisible();
      await expect(peer.getByRole("main")).not.toContainText(
        "Universidad de Prueba",
      );
      await expect(peer.getByRole("main")).not.toContainText(
        "Universidad Renovada",
      );
      expect((await peer.request.get(file(versionId))).status()).toBe(403);
      expect((await peer.request.post(file(versionId))).status()).toBe(403);
    }
  } finally {
    await other.close();
  }
});
