import { mkdtemp, rm } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "@ea/db";
import { getCaptureFileStore } from "@ea/files";
import {
  listAgreements,
  listCalls,
  listOffers,
  listProgrammes,
} from "@ea/institutions";
import { closeJobs, drain } from "@ea/jobs";
import {
  HostRateLimiter,
  listCapturesForSource,
  listReviewQueue,
  RobotsCache,
  sourceExtractJob,
  sourceFetchJob,
  UAM_CONNECTOR_ID,
  UAM_EPS_OFFER_CONNECTOR_ID,
  URJC_CONNECTOR_ID,
} from "@ea/sources";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHandlers } from "../../apps/worker/src/handlers.ts";
import type { LogFields } from "../../apps/worker/src/log.ts";
import {
  parseSourceSyncTargets,
  syncConfiguredSourceTargets,
  verifyConfiguredSourceTargets,
} from "../../apps/worker/src/source-sync.ts";
import {
  parseUamOfferSyncTarget,
  syncUamEpsOfferTarget,
  type UamOfferVerificationManifest,
  verifyUamEpsOfferTarget,
} from "../../apps/worker/src/uam-offer-sync.ts";
import { buildSyntheticPdf } from "../../packages/core/sources/src/extraction/test-pdf.ts";
import { buildSyntheticXlsx } from "../../packages/core/sources/src/extraction/test-xlsx.ts";
import { closeSql, sql } from "./helpers.ts";

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

let serverUrl = "";
let closeServer: () => Promise<void>;
let tempDir = "";
let uamInstitutionId = "";
let urjcInstitutionId = "";
let bergenInstitutionId = "";
let originalDatabaseUrl: string | undefined;

type RouteHandler = (req: IncomingMessage, res: ServerResponse) => void;
const routes = new Map<string, RouteHandler>();
const seenRequests: {
  method: string | undefined;
  url: string;
  ifModifiedSince: string | undefined;
}[] = [];

function buildSyntheticGcid16Workbook(options: {
  creator: string;
  lastModifiedBy: string;
  academicYearHeader?: string;
}): Uint8Array {
  const yearLabel = options.academicYearHeader ?? "2027/28";
  const rows = [
    {
      rowNumber: 5,
      cells: {
        A: `OFERTA DE PLAZAS - CONVOCATORIA ERASMUS+ ESTUDIOS  ${yearLabel} CIENCIA E INGENIERÍA DE DATOS`,
      },
    },
    {
      rowNumber: 6,
      cells: {
        A: "Código",
        B: "Universidad",
        C: "Centro que figura en los acuerdos",
        D: "Área ISCED",
        E: "Meses (de cada plaza)",
        F: "Grado",
        G: "Máster",
        H: "Idioma docencia",
        I: "Certificado de idioma",
        J: "Solo año completo",
        K: "Observaciones específicas de la universidad",
      },
    },
    { rowNumber: 7, cells: { A: "AUSTRIA" } },
    {
      rowNumber: 8,
      cells: {
        A: "A SALZBUR01",
        B: "PARIS LODRON UNIVERSITY OF SALZBURG",
        C: "Faculty of Digital and Analytical Science",
        D: "610",
        E: 10,
        F: 3,
        G: { emptyTag: true },
        H: "Alemán/Inglés",
        I: "Alemán B2 y/o Inglés B2**",
      },
    },
    { rowNumber: 9, cells: { A: "BÉLGICA" } },
    {
      rowNumber: 10,
      cells: {
        A: "B ANTWERP01",
        B: "UNIVERSITEIT ANTWERPEN",
        C: { emptyTag: true },
        D: "610",
        E: 10,
        F: 2,
        G: { emptyTag: true },
        H: "Inglés",
        I: "Inglés B2**",
      },
    },
    {
      rowNumber: 11,
      cells: {
        A: "B KORTRIJK01",
        B: "KATHOLIEKE HOGESCHOOL (VIVES)",
        C: "Campus de Kortrijk",
        D: "610",
        E: 5,
        F: 1,
        G: 0,
        H: "Inglés",
        I: "Inglés B1**",
      },
    },
    {
      rowNumber: 12,
      cells: {
        A: "B LIEGE01",
        B: "UNIVERSITÉ DE LIÈGE",
        C: "Faculté des Sciences Appliquées",
        D: "610",
        E: 10,
        F: 1,
        G: { emptyTag: true },
        H: "Francés / Inglés",
        I: "Francés B1 y/o Inglés B1**",
      },
    },
    { rowNumber: 13, cells: { A: "FINLANDIA" } },
    {
      rowNumber: 14,
      cells: {
        A: "SF HELSINK01",
        B: "UNIVERSITY OF HELSINKI",
        C: "Department of Computer Science",
        D: "610",
        E: 5,
        F: 1,
        G: { emptyTag: true },
        H: "Inglés",
        I: "Inglés B2**",
      },
    },
    { rowNumber: 15, cells: { A: "FRANCIA" } },
    {
      rowNumber: 16,
      cells: {
        A: "F NANCY43",
        B: "UNIVERSITÉ DE LORRAINE",
        C: "TELECOM NANCY",
        D: "610",
        E: 10,
        F: 3,
        G: 0,
        H: "Francés/Inglés",
        I: "Francés B2 y/o Inglés B2**",
      },
    },
    { rowNumber: 17, cells: { A: "HUNGRÍA" } },
    {
      rowNumber: 18,
      cells: {
        A: "HU BUDAPES12",
        B: "PÁZMÁNY PÉTER CATHOLIC UNIVERSITY",
        C: "Faculty of Information Technology and Bionics",
        D: "610",
        E: 5,
        F: 4,
        G: { emptyTag: true },
        H: "Inglés/Húngaro",
        I: "Inglés B2",
        K: "BSc courses in English just in the autumn semester. Contacto: correo.ficticio@uam.test",
      },
    },
    { rowNumber: 19, cells: { A: "ITALIA" } },
    {
      rowNumber: 20,
      cells: {
        A: "I CAGLIAR01",
        B: "Università Degli Studi Di Cagliari",
        C: { emptyTag: true },
        D: "610",
        E: 10,
        F: 1,
        G: { emptyTag: true },
        H: "Italiano/Inglés",
        I: "Italiano B1 Recomendado y/o Inglés B2**",
      },
    },
    {
      rowNumber: 21,
      cells: {
        A: "I ROMA01",
        B: "UNIVERSITÀ DEGLI STUDI DI ROMA LA SAPIENZA",
        C: "Ingegneria dell'Informazione, Informatica e Statistica",
        D: "610",
        E: 10,
        F: 4,
        G: { emptyTag: true },
        H: "Italiano",
        I: "Italiano B1 Recomendado",
      },
    },
    {
      rowNumber: 22,
      cells: {
        A: "I ROMA16",
        B: "UNIVERSITÀ DEGLI STUDI 'ROMA TRE'",
        C: { emptyTag: true },
        D: "610",
        E: 10,
        F: 2,
        G: { emptyTag: true },
        H: "Italiano",
        I: "Italiano B1 Recomendado",
        J: "X",
      },
    },
    { rowNumber: 23, cells: { A: "LITUANIA" } },
    {
      rowNumber: 24,
      cells: {
        A: "LT KAUNAS02",
        B: "KAUNAS UNIVERISTY OF TECHNOLOGY",
        C: "Faculty of Informatics",
        D: "610",
        E: 5,
        F: 2,
        G: { emptyTag: true },
        H: "Inglés",
        I: "Inglés B2**",
      },
    },
    { rowNumber: 25, cells: { A: "NORUEGA" } },
    {
      rowNumber: 26,
      cells: {
        A: "N BERGEN01",
        B: "UNIVERSITY OF BERGEN",
        C: "Department of Informatics",
        D: "610",
        E: 10,
        F: 2,
        G: 0,
        H: "Inglés",
        I: "Inglés B2**",
      },
    },
    { rowNumber: 27, cells: { A: "PAÍSES BAJOS" } },
    {
      rowNumber: 28,
      cells: {
        A: "NL EINDHOV03",
        B: "FONTYS UNIVERSITY OF APPLIED SCIENCES",
        C: "Cluster Technology",
        D: "610",
        E: 5,
        F: 1,
        G: 0,
        H: "Inglés",
        I: "Inglés B2",
      },
    },
    {
      rowNumber: 29,
      cells: {
        A: "NL EINDHOV17",
        B: "EINDHOVEN UNIVERSITY OF TECHNOLOGY",
        C: "Department of Mathematics and Computer Science",
        D: "610",
        E: 10,
        F: 1,
        G: { emptyTag: true },
        H: "Inglés",
        I: "C1*",
        K: "Certificados aceptados en web de destino",
      },
    },
    { rowNumber: 30, cells: { A: "POLONIA" } },
    {
      rowNumber: 31,
      cells: {
        A: "PL KRAKOW02",
        B: "THE AGH UNIVERSITY OF SCIENCE AND TECHNOLOGY",
        C: "AGH Faculty of Computer Science",
        D: "610",
        E: 10,
        F: 2,
        G: 2,
        H: "Inglés",
        I: "Inglés B2**",
      },
    },
    { rowNumber: 32, cells: { A: "REPÚBLICA CHECA" } },
    {
      rowNumber: 33,
      cells: {
        A: "CZ BRNO01",
        B: "UNIVERSIDAD TECNOLÓGICA DE BRNO",
        C: { emptyTag: true },
        D: "610",
        E: 5,
        F: 2,
        G: { emptyTag: true },
        H: "Inglés",
        I: "Inglés B2**",
      },
    },
    {
      rowNumber: 34,
      cells: {
        A: "** Es imprescindible revisar la Oferta Académica de la Universidad de Destino para comprobar si es viable establecer un acuerdo de estudios.",
      },
    },
  ];

  return buildSyntheticXlsx({
    coreProperties: {
      creator: options.creator,
      lastModifiedBy: options.lastModifiedBy,
      title: "Oferta ficticia UAM EPS GCID 2027/28",
    },
    extraEntries: {
      "customXml/item1.xml":
        "<custom><secret>interno.ficticio@uam.test</secret></custom>",
      "xl/drawings/drawing1.xml": "<drawing>logo-ficticio</drawing>",
    },
    sheets: [{ name: "GCID", rows }],
  });
}

function virtualClock() {
  let clock = 9_000_000;
  const now = () => clock;
  const sleep = async (ms: number) => {
    clock += ms;
  };
  return {
    now,
    sleep,
    rateLimiter: new HostRateLimiter({ now, sleep }),
    robotsCache: new RobotsCache({ now }),
  };
}

beforeAll(async () => {
  originalDatabaseUrl = process.env.DATABASE_URL;
  tempDir = await mkdtemp(join(tmpdir(), "ea-uam-offer-sync-it-"));

  const uam = await sql().query<{ id: string }>(
    `INSERT INTO institutions.institution (code, name, country, website, erasmus_code, source_url, source_quote)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [
      "uam-offer-it",
      "Universidad Autónoma de Madrid (Prueba Oferta)",
      "España",
      "https://www.uam.es",
      "E MADRID04",
      "https://www.uam.es/uam/inicio",
      "Registro sintético de prueba UAM",
    ],
  );
  uamInstitutionId = uam.rows[0]?.id ?? "";

  const bergen = await sql().query<{ id: string }>(
    `INSERT INTO institutions.institution (code, name, country, website, erasmus_code, source_url, source_quote)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [
      "uib-offer-it",
      "University of Bergen (Prueba Oferta)",
      "Noruega",
      "https://www.uib.no",
      "N BERGEN01",
      "https://www.uib.no/en",
      "Registro sintético de prueba Bergen",
    ],
  );
  bergenInstitutionId = bergen.rows[0]?.id ?? "";

  const urjc = await sql().query<{ id: string }>(
    `INSERT INTO institutions.institution (code, name, country, website, erasmus_code, source_url, source_quote)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [
      "urjc-offer-it",
      "Universidad Rey Juan Carlos (Prueba Oferta)",
      "España",
      "https://www.urjc.es",
      "E MADRID26",
      "https://www.urjc.es/",
      "Registro sintético de prueba URJC",
    ],
  );
  urjcInstitutionId = urjc.rows[0]?.id ?? "";

  const server = createServer((req, res) => {
    const reqUrl = req.url ?? "/";
    seenRequests.push({
      method: req.method,
      url: reqUrl,
      ifModifiedSince: req.headers["if-modified-since"],
    });
    const pathname = reqUrl.split("?", 1)[0] ?? "/";
    const handler = routes.get(reqUrl) ?? routes.get(pathname);
    if (handler) {
      handler(req, res);
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not Found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  serverUrl = `http://127.0.0.1:${address.port}`;
  closeServer = () =>
    new Promise((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
});

afterAll(async () => {
  await closeServer();
  await rm(tempDir, { recursive: true, force: true });
  await sql()
    .query(
      `DELETE FROM sources.source WHERE institution_id = ANY($1::uuid[])`,
      [[uamInstitutionId, urjcInstitutionId]],
    )
    .catch(() => {});
  await sql()
    .query(`DELETE FROM institutions.institution WHERE id = ANY($1::uuid[])`, [
      [uamInstitutionId, urjcInstitutionId, bergenInstitutionId],
    ])
    .catch(() => {});
  if (originalDatabaseUrl === undefined) {
    delete process.env.DATABASE_URL;
  } else {
    process.env.DATABASE_URL = originalDatabaseUrl;
  }
  await closeJobs();
  await closeDb();
  await closeSql();
});

describe("UAM EPS FU-11 offer sync and curation preparation (I3-02, #38)", () => {
  it("syncs, captures, extracts, revalidates with HTTP 304 and AR-13, prepares 16 GCID rows without mutating offer tables, and flags Brno/Eindhoven", async () => {
    routes.clear();
    seenRequests.length = 0;

    const landingPath = "/eps/internacional/salientes-erasmus";
    const xlsxPath =
      "/eps/media/doc/1607058729836/eps-listado-destinos-y-plazas-convocatoria-erasmus-convocatoria-2027-28.xlsx";
    let currentLastModified = "Wed, 02 Dec 2026 08:53:52 GMT";
    let currentBytes = buildSyntheticGcid16Workbook({
      creator: "Autor Ficticio Uno",
      lastModifiedBy: "Editora Ficticia Uno",
    });

    routes.set("/robots.txt", (_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("User-agent: *\nAllow: /\n");
    });

    routes.set(landingPath, (_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="es"><body>
        <h1>Movilidad Erasmus+ EPS</h1>
        <a href="${xlsxPath}">Plazas ofertadas Convocatoria 2027/28</a>
        <a href="/eps/media/doc/999/oferta-master-2027-28.xlsx">Extraordinaria máster</a>
      </body></html>`);
    });

    routes.set(xlsxPath, (req, res) => {
      if (req.headers["if-modified-since"] === currentLastModified) {
        res.writeHead(304, { "last-modified": currentLastModified });
        res.end();
        return;
      }
      res.writeHead(200, {
        "content-type": XLSX_MIME,
        "last-modified": currentLastModified,
      });
      res.end(Buffer.from(currentBytes));
    });

    const files = getCaptureFileStore({
      FILES_DRIVER: "local",
      FILES_LOCAL_DIR: tempDir,
    });
    const clock = virtualClock();
    const logs: { level: string; message: string; fields?: LogFields }[] = [];
    const logger = (
      level: "info" | "error",
      message: string,
      fields?: LogFields,
    ) => {
      logs.push({ level, message, fields });
    };

    const target = parseUamOfferSyncTarget({
      connector: UAM_EPS_OFFER_CONNECTOR_ID,
      academicYear: "2027-28",
      sheetName: "GCID",
      institutionId: uamInstitutionId,
      expectedRowCount: 16,
      retryFailed: true,
      retryUnavailable: false,
      revalidateConditional: true,
    });

    const handlers = createHandlers({
      sourceFetch: {
        files,
        allowPrivateAddresses: true,
        rateLimiter: clock.rateLimiter,
        robotsCache: clock.robotsCache,
        now: clock.now,
        sleep: clock.sleep,
      },
      sourceExtract: { files },
    }).filter(
      (h) =>
        h.job.name === sourceFetchJob.name ||
        h.job.name === sourceExtractJob.name,
    );

    const programmesBefore = await listProgrammes();
    const callsBefore = await listCalls({ institutionId: uamInstitutionId });
    const agreementsBefore = await listAgreements({
      originInstitutionId: uamInstitutionId,
    });
    const offersBefore = await listOffers({
      originInstitutionId: uamInstitutionId,
    });

    // Run 1: discover -> register -> fetch (200) -> extract -> verify
    const synced1 = await syncUamEpsOfferTarget(target, {
      allowLocalTest: true,
      allowPrivateAddresses: true,
      landingUrl: `${serverUrl}${landingPath}`,
      rateLimiter: clock.rateLimiter,
      robotsCache: clock.robotsCache,
      now: clock.now,
      sleep: clock.sleep,
      log: logger,
    });
    expect(synced1.action).toBe("enqueue_fetch");
    expect(synced1.outcome).toBe("enqueued");
    expect(synced1.sourceId).toBeTruthy();

    await drain(handlers, { pollIntervalMs: 25 });

    const verified1 = await verifyUamEpsOfferTarget(synced1, {
      now: clock.now,
      log: logger,
      files,
    });
    expect(verified1.readyForTeamCuration).toBe(true);
    expect(verified1.blockingReasons).toEqual([]);
    expect(verified1.source.captureCount).toBe(1);
    expect(verified1.capture?.lastModified).toBe(
      "Wed, 02 Dec 2026 08:53:52 GMT",
    );
    expect(verified1.extraction?.piiLeakCount).toBe(0);
    expect(verified1.extraction?.piiBreakdown.metadata).toBe(3);
    expect(verified1.extraction?.piiBreakdown.emails).toBe(1);
    expect(verified1.review.inReviewQueue).toBe(true);
    expect(verified1.review.latestDecision).toBe("pending");
    expect(verified1.curation.totalRows).toBe(16);
    expect(verified1.workbook?.expectedRowCountMatches).toBe(true);
    expect(verified1.curation.rowsMatchedToRegisteredInstitution).toEqual([
      "N BERGEN01",
    ]);

    const bergen = verified1.curation.rows.find(
      (r) => r.erasmusCode === "N BERGEN01",
    );
    expect(bergen?.undergraduateSlots).toBe(2);
    expect(bergen?.masterSlots).toBe(0);
    expect(bergen?.monthsExact).toBe("10");
    expect(bergen?.partnerCentre).toBe("Department of Informatics");
    expect(bergen?.registryMatch.destinationInstitutionId).toBe(
      bergenInstitutionId,
    );
    expect(bergen?.curationReadiness).toBe("ready_for_human_curation");

    const brno = verified1.curation.rows.find(
      (r) => r.erasmusCode === "CZ BRNO01",
    );
    expect(brno?.partnerCentre).toBeNull();
    expect(brno?.openExceptions).toContain("missing_partner_centre");

    const eindhoven = verified1.curation.rows.find(
      (r) => r.erasmusCode === "NL EINDHOV17",
    );
    expect(eindhoven?.unresolvedFootnoteRefs).toEqual(["*"]);
    expect(eindhoven?.openExceptions).toContain("unresolved_footnote_ref");

    // Verify ZERO mutations to institutions offer/agreement/call/programme tables.
    expect(await listProgrammes()).toHaveLength(programmesBefore.length);
    expect(await listCalls({ institutionId: uamInstitutionId })).toHaveLength(
      callsBefore.length,
    );
    expect(
      await listAgreements({ originInstitutionId: uamInstitutionId }),
    ).toHaveLength(agreementsBefore.length);
    expect(
      await listOffers({ originInstitutionId: uamInstitutionId }),
    ).toHaveLength(offersBefore.length);

    // Review queue contains our capture without any auto-decision.
    const queue = await listReviewQueue();
    expect(queue.some((q) => q.id === verified1.capture?.captureId)).toBe(true);

    // Run 2: conditional revalidation -> HTTP 304, single capture retained.
    const synced2 = await syncUamEpsOfferTarget(target, {
      allowLocalTest: true,
      allowPrivateAddresses: true,
      landingUrl: `${serverUrl}${landingPath}`,
      rateLimiter: clock.rateLimiter,
      robotsCache: clock.robotsCache,
      now: clock.now,
      sleep: clock.sleep,
      log: logger,
    });
    expect(synced2.action).toBe("enqueue_fetch");
    await drain(handlers, { pollIntervalMs: 25 });

    const verified2 = await verifyUamEpsOfferTarget(synced2, {
      now: clock.now,
      log: logger,
      files,
    });
    expect(verified2.source.captureCount).toBe(1);
    expect(verified2.source.observedHttp304Count).toBe(1);
    expect(verified2.readyForTeamCuration).toBe(true);
    expect(
      seenRequests.some(
        (r) =>
          r.url === xlsxPath &&
          r.ifModifiedSince === "Wed, 02 Dec 2026 08:53:52 GMT",
      ),
    ).toBe(true);

    // Run 3: metadata-only change in docProps/core.xml + new Last-Modified -> AR-13 unchanged, still 1 capture.
    currentLastModified = "Thu, 03 Dec 2026 09:00:00 GMT";
    currentBytes = buildSyntheticGcid16Workbook({
      creator: "Autor Ficticio Dos",
      lastModifiedBy: "Editora Ficticia Dos",
    });

    const synced3 = await syncUamEpsOfferTarget(target, {
      allowLocalTest: true,
      allowPrivateAddresses: true,
      landingUrl: `${serverUrl}${landingPath}`,
      rateLimiter: clock.rateLimiter,
      robotsCache: clock.robotsCache,
      now: clock.now,
      sleep: clock.sleep,
      log: logger,
    });
    await drain(handlers, { pollIntervalMs: 25 });

    const verified3 = await verifyUamEpsOfferTarget(synced3, {
      now: clock.now,
      log: logger,
      files,
    });
    expect(verified3.source.captureCount).toBe(1);
    expect(verified3.source.observedAr13UnchangedCount).toBe(1);
    expect(await listCapturesForSource(synced3.sourceId ?? "")).toHaveLength(1);

    // Run 4: extract-only resume when capture exists without extraction -> 0 HTTP fetches to XLSX!
    const captureId = verified3.capture?.captureId ?? "";
    const extractionId = verified3.extraction?.extractionId ?? "";
    await sql().query(`DELETE FROM sources.fragment WHERE extraction_id = $1`, [
      extractionId,
    ]);
    await sql().query(`DELETE FROM sources.extraction WHERE id = $1`, [
      extractionId,
    ]);

    const xlsxFetchesBeforeResume = seenRequests.filter(
      (r) => r.url === xlsxPath,
    ).length;
    const synced4 = await syncUamEpsOfferTarget(target, {
      allowLocalTest: true,
      allowPrivateAddresses: true,
      landingUrl: `${serverUrl}${landingPath}`,
      rateLimiter: clock.rateLimiter,
      robotsCache: clock.robotsCache,
      now: clock.now,
      sleep: clock.sleep,
      log: logger,
    });
    expect(synced4.action).toBe("enqueue_extract");
    expect(synced4.outcome).toBe("extract_enqueued");
    expect(synced4.captureId).toBe(captureId);
    await drain(handlers, { pollIntervalMs: 25 });

    expect(seenRequests.filter((r) => r.url === xlsxPath).length).toBe(
      xlsxFetchesBeforeResume,
    );

    const verified4 = await verifyUamEpsOfferTarget(synced4, {
      now: clock.now,
      log: logger,
      files,
    });
    expect(verified4.readyForTeamCuration).toBe(true);
    expect(verified4.extraction?.extractionId).toBeTruthy();
    expect(verified4.extraction?.extractionId).not.toBe(extractionId);

    // Run 5: a workbook that cannot be read is a change somebody has to see.
    currentLastModified = "Fri, 04 Dec 2026 09:00:00 GMT";
    currentBytes = new Uint8Array(Buffer.from("PK otro formato ficticio"));
    const synced5 = await syncUamEpsOfferTarget(target, {
      allowLocalTest: true,
      allowPrivateAddresses: true,
      landingUrl: `${serverUrl}${landingPath}`,
      rateLimiter: clock.rateLimiter,
      robotsCache: clock.robotsCache,
      now: clock.now,
      sleep: clock.sleep,
      log: logger,
    });
    await drain(handlers, { pollIntervalMs: 25 });
    const verified5 = await verifyUamEpsOfferTarget(synced5, {
      now: clock.now,
      log: logger,
      files,
    });
    expect(verified5.readyForTeamCuration).toBe(false);
    expect(verified5.capture?.captureId).not.toBe(captureId);

    // Structured logs never leak PII or raw emails.
    const serializedLogs = JSON.stringify(logs);
    expect(serializedLogs).not.toContain("Autor Ficticio");
    expect(serializedLogs).not.toContain("Editora Ficticia");
    expect(serializedLogs).not.toContain("correo.ficticio@uam.test");
    expect(serializedLogs).not.toContain("interno.ficticio@uam.test");
  });

  it("fails closed when the landing page only publishes a stale academic year", async () => {
    routes.clear();
    const landingPath = "/eps/internacional/salientes-erasmus-stale";
    routes.set("/robots.txt", (_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("User-agent: *\nAllow: /\n");
    });
    routes.set(landingPath, (_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="es"><body>
        <a href="/eps/media/doc/123/oferta-2026-27.xlsx">Plazas ofertadas Convocatoria 2026/27</a>
      </body></html>`);
    });

    const clock = virtualClock();
    const target = parseUamOfferSyncTarget({
      connector: UAM_EPS_OFFER_CONNECTOR_ID,
      academicYear: "2027-28",
      sheetName: "GCID",
      institutionId: uamInstitutionId,
    });

    await expect(
      syncUamEpsOfferTarget(target, {
        allowLocalTest: true,
        allowPrivateAddresses: true,
        landingUrl: `${serverUrl}${landingPath}`,
        rateLimiter: clock.rateLimiter,
        robotsCache: clock.robotsCache,
        now: clock.now,
        sleep: clock.sleep,
      }),
    ).rejects.toThrow(/2027-28/);
  });

  it("coexists with UAM (FU-02) and URJC (FU-01) in SOURCE_SYNC_TARGETS within one worker cycle", async () => {
    routes.clear();
    seenRequests.length = 0;

    const offerLandingPath = "/eps/internacional/salientes-erasmus-coexist";
    const offerXlsxPath =
      "/eps/media/doc/coexist/eps-listado-destinos-y-plazas-convocatoria-erasmus-convocatoria-2027-28.xlsx";
    const offerBytes = buildSyntheticGcid16Workbook({
      creator: "Autor Coexistencia",
      lastModifiedBy: "Editora Coexistencia",
    });

    routes.set("/robots.txt", (_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("User-agent: *\nAllow: /\n");
    });

    routes.set(offerLandingPath, (_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="es"><body>
        <a href="${offerXlsxPath}">Plazas ofertadas Convocatoria 2027/28</a>
      </body></html>`);
    });

    routes.set(offerXlsxPath, (_req, res) => {
      res.writeHead(200, {
        "content-type": XLSX_MIME,
        "last-modified": "Wed, 02 Dec 2026 08:53:52 GMT",
      });
      res.end(Buffer.from(offerBytes));
    });

    routes.set("/look[conpub]BuscarPubGuiaDocAs", (_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=ISO-8859-1" });
      res.end(
        Buffer.from(
          `<!doctype html><html lang="es"><head><meta charset="ISO-8859-1" /></head><body>
            <form name="formu_Edi" action="look[conpub]MostrarPubGuiaDocAs" method="post">
              <input type="hidden" name="entradaPublica" value="true" />
              <input type="hidden" name="idiomaPais" value="es.ES" />
              <input type="hidden" name="_anoAcademico" value="2026" />
              <input type="hidden" name="incomingStudent" value="N" />
              <table>
                <tr><th>Curso</th><th>Código</th><th>Asignatura</th><th>Créditos</th><th>Semestre</th><th>Grupos</th></tr>
                <tr data-toggle="collapse" data-target="#grupos_20901">
                  <td>1</td>
                  <td><a href="javascript:lanzarUrl('MostrarPubGuiaDocAs','formu_Edi','20901')">20901</a></td>
                  <td>DATOS COEXISTENCIA</td><td>6.0</td><td>Primer semestre</td><td>Grupo 1</td>
                </tr>
                <tr id="grupos_20901" class="tablesorter-childRow">
                  <td colspan="6">
                    <table><tr><th>Grupo</th><th>Idioma</th><th>Docentes</th></tr><tr><td>711</td><td>Español</td><td>Prof. Coexistencia</td></tr></table>
                    <input type="hidden" name="_numGrupos20901" value="711" />
                    <input type="hidden" name="_centroDesc20901" value="350" />
                    <input type="hidden" name="_estudioDesc20901" value="2061" />
                    <input type="hidden" name="_codigoPlan20901" value="771" />
                    <input type="hidden" name="_codigoCurso20901" value="1" />
                  </td>
                </tr>
              </table>
            </form>
          </body></html>`,
          "latin1",
        ),
      );
    });

    routes.set("/look[conpub]MostrarPubGuiaDocAs", (_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=ISO-8859-1" });
      res.end(
        Buffer.from(
          `<!doctype html><html lang="es"><head><meta charset="ISO-8859-1" /></head><body>
            <div id="pilles">
              <h2>20901 - DATOS COEXISTENCIA</h2>
              <h3>1.5. Semestre</h3><p>Primer semestre</p>
              <h3>1.6. Número de créditos ECTS</h3><p>6.0</p>
              <h3>1.7. Idioma</h3><p>Español</p>
              <h3>1.11. Coordinador/a de la asignatura</h3><p>Prof. Ficticio coord@uam.test</p>
              <h3>1.12.1. Resultados de aprendizaje</h3><p>Resultados de prueba.</p>
              <h3>1.13. Contenidos del programa</h3><p>Contenidos de prueba.</p>
            </div>
          </body></html>`,
          "latin1",
        ),
      );
    });

    routes.set("/guiasdocentes/", (_req, res) => {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": "JSESSIONID=COEXIST_SESSION; Path=/",
      });
      res.end("<!doctype html><html><body>Guías URJC</body></html>");
    });

    routes.set("/guiasdocentes/getAsignaturasAlumnoAjax.jsp", (_req, res) => {
      res.writeHead(200, { "content-type": "application/xml; charset=utf-8" });
      res.end(
        `<?xml version="1.0" encoding="UTF-8"?><asignaturas><asignatura cod='Todas'>Todas</asignatura><asignatura cod='2034901'>SOFTWARE COEXISTENCIA</asignatura></asignaturas>`,
      );
    });

    routes.set("/guiasdocentes/mostrarGuias.jsp", (_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body><table><tbody>
        <tr><td>2034901<input type="hidden" name="txtAsignatura" value="2034901" /></td><td>SOFTWARE COEXISTENCIA</td><td><span class="label">Finalizada</span></td></tr>
      </tbody></table></body></html>`);
    });

    const urjcPdf = buildSyntheticPdf({
      author: "Prof. URJC Coexistencia",
      title: "Guía 2034901",
      pages: [
        [
          "GUÍA DOCENTE",
          "SOFTWARE COEXISTENCIA",
          "GRADO EN INGENIERÍA DEL SOFTWARE",
          "CURSO 2026-27",
          "Q2803011B UNIVERSIDAD REY JUAN CARLOSFecha firma: 10/12/2026 12:00 | Hash: aaaa1234.",
        ],
        [
          "I.-Identificación de la Asignatura",
          "Período de impartición 1 curso, 1Q semestre",
          "Nº de créditos 6",
          "Idioma en el que se imparte Castellano",
          "III.-Resultados de Aprendizaje",
          "RA1: Coexistencia.",
          "IV.-Contenidos",
          "Tema 1: Coexistencia.",
        ],
      ],
    });

    routes.set("/guiasdocentes/pdfGuia.jsp", (_req, res) => {
      res.writeHead(200, { "content-type": "application/pdf" });
      res.end(Buffer.from(urjcPdf));
    });

    const files = getCaptureFileStore({
      FILES_DRIVER: "local",
      FILES_LOCAL_DIR: join(tempDir, "coexist"),
    });
    const clock = virtualClock();
    const targets = parseSourceSyncTargets(
      JSON.stringify([
        {
          connector: UAM_CONNECTOR_ID,
          academicYear: "2026-27",
          centreCode: "350",
          planCode: "771",
          institutionId: uamInstitutionId,
          expectedCount: 1,
          maxNewFetchesPerRun: 5,
          retryFailed: true,
          retryUnavailable: false,
        },
        {
          connector: URJC_CONNECTOR_ID,
          academicYear: "2026-27",
          planCode: "2034",
          institutionId: urjcInstitutionId,
          expectedCount: 1,
          maxNewFetchesPerRun: 5,
          retryFailed: true,
          retryUnavailable: false,
        },
        {
          connector: UAM_EPS_OFFER_CONNECTOR_ID,
          academicYear: "2027-28",
          sheetName: "GCID",
          institutionId: uamInstitutionId,
          expectedRowCount: 16,
          retryFailed: true,
          retryUnavailable: false,
          revalidateConditional: true,
        },
      ]),
    );
    expect(targets).toHaveLength(3);

    const synced = await syncConfiguredSourceTargets(targets, {
      allowLocalTest: true,
      allowPrivateAddresses: true,
      uamBaseUrl: serverUrl,
      urjcBaseUrl: `${serverUrl}/guiasdocentes`,
      uamOfferLandingUrl: `${serverUrl}${offerLandingPath}`,
      rateLimiter: clock.rateLimiter,
      robotsCache: clock.robotsCache,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(synced).toHaveLength(3);

    const handlers = createHandlers({
      sourceFetch: {
        files,
        allowPrivateAddresses: true,
        rateLimiter: clock.rateLimiter,
        robotsCache: clock.robotsCache,
        now: clock.now,
        sleep: clock.sleep,
      },
      sourceExtract: { files },
    }).filter(
      (h) =>
        h.job.name === sourceFetchJob.name ||
        h.job.name === sourceExtractJob.name,
    );
    await drain(handlers, { pollIntervalMs: 25 });

    const manifests = await verifyConfiguredSourceTargets(synced, {
      now: clock.now,
      allowLocalTest: true,
      uamBaseUrl: serverUrl,
      urjcBaseUrl: `${serverUrl}/guiasdocentes`,
      files,
    });
    expect(manifests).toHaveLength(3);
    expect(manifests[0]?.scope.connector).toBe(UAM_CONNECTOR_ID);
    expect(manifests[1]?.scope.connector).toBe(URJC_CONNECTOR_ID);
    expect(manifests[2]?.scope.connector).toBe(UAM_EPS_OFFER_CONNECTOR_ID);

    const offerManifest = manifests[2] as UamOfferVerificationManifest;
    expect(offerManifest.readyForTeamCuration).toBe(true);
    expect(offerManifest.curation.totalRows).toBe(16);
    expect(offerManifest.review.inReviewQueue).toBe(true);
  });
});
