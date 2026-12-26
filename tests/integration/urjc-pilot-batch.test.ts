import { randomUUID } from "node:crypto";
import {
  chmod,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { closeDb } from "@ea/db";
import { localFileStore } from "@ea/files";
import { closeJobs, drain } from "@ea/jobs";
import {
  buildUrjcGuideUrl,
  fetchRegisteredSourceWithConnector,
  HostRateLimiter,
  listCapturesForSource,
  listReviewQueue,
  RobotsCache,
  recordCaptureReview,
  registerSource,
  sha256Hex,
  sourceExtractJob,
  sourceFetchJob,
  UAM_CONNECTOR_ID,
  URJC_CONNECTOR_ID,
  URJC_LEGAL_NOTICE_URL,
  URJC_MIN_INTERVAL_SECONDS,
  URJC_NORMALIZER_VERSION,
} from "@ea/sources";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseUamPilotBatchArgs } from "../../apps/worker/src/commands/uam-pilot-batch-args.ts";
import { parseUrjcPilotBatchArgs } from "../../apps/worker/src/commands/urjc-pilot-batch-args.ts";
import { createHandlers } from "../../apps/worker/src/handlers.ts";
import type { LogFields } from "../../apps/worker/src/log.ts";
import { PilotBatchError } from "../../apps/worker/src/pilot-batch-core.ts";
import {
  parseSourceSyncTargets,
  syncConfiguredSourceTargets,
  verifyConfiguredSourceTargets,
} from "../../apps/worker/src/source-sync.ts";
import {
  executeUamPilotBatch,
  renderEnqueueSummaryMarkdown,
} from "../../apps/worker/src/uam-pilot-batch.ts";
import {
  executeUrjcPilotBatch,
  renderUrjcEnqueueSummaryMarkdown,
  type UrjcBatchEnqueueManifest,
  type UrjcBatchRunResult,
  type UrjcBatchVerificationManifest,
} from "../../apps/worker/src/urjc-pilot-batch.ts";
import { buildSyntheticPdf } from "../../packages/core/sources/src/extraction/test-pdf.ts";
import { closeSql, sql } from "./helpers.ts";

type SyntheticUrjcGuideSpec = {
  code: string;
  title: string;
  period: string;
  credits: string;
  status?: "Finalizada" | "Pendiente";
  duplicateInXml?: boolean;
  behavior?:
    | "ok"
    | "transient_503_once"
    | "unavailable_404_once"
    | "missing_contents"
    | "tdm_reserved";
  contentsSuffix?: string;
};

type SyntheticUamGuideSpec = {
  code: string;
  title: string;
};

let urjcServerUrl = "";
let uamServerUrl = "";
let closeUrjcServer: () => Promise<void>;
let closeUamServer: () => Promise<void>;
let tempDir = "";
let urjcInstitutionId = "";
let uamInstitutionId = "";

const urjcRequestLog: {
  method: string;
  path: string;
  code: string | null;
  cookie: string | undefined;
  atMs: number;
}[] = [];

const uamRequestLog: {
  method: string;
  path: string;
  code: string | null;
  atMs: number;
}[] = [];

let currentClockMs = 9_000_000;
let activeUrjcSpecs: SyntheticUrjcGuideSpec[] = [];
let activeUamSpecs: SyntheticUamGuideSpec[] = [];
let pdfDownloadSeq = 0;
const urjcCallCountsByCode = new Map<string, number>();

const URJC_SESSION_COOKIE = "JSESSIONID=URJC_BATCH_TEST_SESSION";

function buildLiveShapedUrjcPdf(
  spec: SyntheticUrjcGuideSpec,
  seq: number,
): Uint8Array {
  const hashHex = `${seq.toString(16).padStart(16, "a")}1234567890abcdef`;
  const timestamp = `10/12/2026 12:${String(seq % 60).padStart(2, "0")}`;
  const contentLines =
    spec.behavior === "missing_contents"
      ? []
      : [
          "IV.-Contenidos",
          `Tema 1: Fundamentos de ${spec.title}.`,
          `Tema 2: Práctica guiada${spec.contentsSuffix ? ` (${spec.contentsSuffix})` : ""}.`,
        ];

  return buildSyntheticPdf({
    author: "Prof. Metadato URJC Ficticio",
    title: `Guía ${spec.code}`,
    pages: [
      [
        "GUÍA DOCENTE",
        spec.title,
        "GRADO EN INGENIERÍA DEL SOFTWARE",
        "CURSO 2026-27",
        `Q2803011B UNIVERSIDAD REY JUAN CARLOSFecha firma: ${timestamp} | Hash: ${hashHex}.`,
        "Fecha de publicación: 01-07-2026",
        "Vicerrectorado de Calidad, Titulaciones y Enseñanzas Propias Página 1",
      ],
      [
        spec.title,
        "I.-Identificación de la Asignatura",
        "Tipo OBLIGATORIA",
        `Período de impartición ${spec.period}`,
        `Nº de créditos ${spec.credits}`,
        "Idioma en el que se imparte Castellano",
        "III.-Resultados de Aprendizaje",
        `RA1: Aplicar competencias técnicas de ${spec.title}.`,
        ...contentLines,
        `Q2803011B UNIVERSIDAD REY JUAN CARLOSFecha firma: ${timestamp} | Hash: ${hashHex}.`,
        "Vicerrectorado de Calidad, Titulaciones y Enseñanzas Propias Página 2",
      ],
      [
        "IX.-Profesorado",
        `Nombre y apellidos: Prof. Docente Ficticio ${spec.code}`,
        `Correo electrónico: docente.${spec.code}@urjc.test`,
        "Departamento: Ciencias de la Computación Ficticio",
        "Campus: Móstoles",
        `Perfil: https://gestion2.urjc.es/pdi/ver/docente-${spec.code}`,
        "Teléfono: +34 91 555 00 42",
        "Evaluaciones Docentia: Excelente",
        `Q2803011B UNIVERSIDAD REY JUAN CARLOSFecha firma: ${timestamp} | Hash: ${hashHex}.`,
        "Vicerrectorado de Calidad, Titulaciones y Enseñanzas Propias Página 3",
      ],
    ],
  });
}

function renderUrjcSubjectsXml(
  specs: readonly SyntheticUrjcGuideSpec[],
): string {
  const rows: string[] = ["<asignatura cod='Todas'>Todas</asignatura>"];
  for (const spec of specs) {
    rows.push(`<asignatura cod='${spec.code}'>${spec.title}</asignatura>`);
    if (spec.duplicateInXml) {
      rows.push(`<asignatura cod='${spec.code}'>${spec.title}</asignatura>`);
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?><asignaturas>${rows.join("")}</asignaturas>`;
}

function renderUrjcStatusesHtml(
  specs: readonly SyntheticUrjcGuideSpec[],
): string {
  const rows = specs
    .map((spec) => {
      const status = spec.status ?? "Finalizada";
      return `<tr>
        <td>${spec.code}<input type="hidden" name="txtAsignatura" value="${spec.code}" /></td>
        <td>${spec.title}</td>
        <td><span class="label label-sm label-success">${status}</span></td>
      </tr>`;
    })
    .join("\n");
  return `<!doctype html><html><body><table>
    <thead><tr><th>Código</th><th>Asignatura</th><th>Estado</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></body></html>`;
}

function renderMinimalUamListingHtml(
  specs: readonly SyntheticUamGuideSpec[],
): string {
  const rows = specs
    .map(
      (g) => `
      <tr data-toggle="collapse" data-target="#grupos_${g.code}">
        <td>1</td>
        <td><a href="javascript:lanzarUrl('MostrarPubGuiaDocAs','formu_Edi','${g.code}')">${g.code}</a></td>
        <td>${g.title}</td>
        <td>6.0</td>
        <td>Primer semestre</td>
        <td>Grupo 1</td>
      </tr>
      <tr id="grupos_${g.code}" class="tablesorter-childRow">
        <td colspan="6">
          <table>
            <tr><th>Grupo</th><th>Idioma</th><th>Docentes</th></tr>
            <tr><td>711</td><td>Español</td><td>Prof. Docente UAM Ficticio ${g.code}</td></tr>
          </table>
          <input type="hidden" id="_numGrupos${g.code}" name="_numGrupos${g.code}" value="711" />
          <input type="hidden" id="_centroDesc${g.code}" name="_centroDesc${g.code}" value="350" />
          <input type="hidden" id="_estudioDesc${g.code}" name="_estudioDesc${g.code}" value="2061" />
          <input type="hidden" id="_codigoPlan${g.code}" name="_codigoPlan${g.code}" value="771" />
          <input type="hidden" id="_codigoCurso${g.code}" name="_codigoCurso${g.code}" value="1" />
        </td>
      </tr>`,
    )
    .join("\n");

  return `<!doctype html><html lang="es"><head><meta charset="ISO-8859-1" /></head><body>
    <form name="formu_Edi" action="look[conpub]MostrarPubGuiaDocAs" method="post">
      <input type="hidden" name="entradaPublica" value="true" />
      <input type="hidden" name="idiomaPais" value="es.ES" />
      <input type="hidden" name="_anoAcademico" value="2026" />
      <input type="hidden" name="incomingStudent" value="N" />
      <table><tr><th>Curso</th><th>Código</th><th>Asignatura</th><th>Créditos</th><th>Semestre</th><th>Grupos</th></tr>${rows}</table>
    </form>
  </body></html>`;
}

function renderMinimalUamGuideHtml(spec: SyntheticUamGuideSpec): string {
  return `<!doctype html><html lang="es"><head><meta charset="ISO-8859-1" /></head><body>
    <div id="pilles">
      <h2>${spec.code} - ${spec.title}</h2>
      <h3>1.5. Semestre</h3><p>Primer semestre</p>
      <h3>1.6. Número de créditos ECTS</h3><p>6.0</p>
      <h3>1.7. Idioma</h3><p>Español</p>
      <h3>1.11. Coordinador/a de la asignatura</h3><p>Prof. Ficticio UAM coord.${spec.code}@uam.test</p>
      <h3>1.12.1. Resultados de aprendizaje</h3><p>Resultados de ${spec.title}.</p>
      <h3>1.13. Contenidos del programa</h3><p>Contenidos de ${spec.title}.</p>
    </div>
  </body></html>`;
}

function createVirtualDeps() {
  const waited: number[] = [];
  const now = () => currentClockMs;
  const sleep = async (ms: number) => {
    waited.push(ms);
    currentClockMs += ms;
  };
  return {
    now,
    sleep,
    waited,
    rateLimiter: new HostRateLimiter({ now, sleep }),
    robotsCache: new RobotsCache({ now }),
    files: localFileStore(join(tempDir, "files")),
    recoveryBackoffMs: 15_000,
    fetchMaxAttempts: 2,
    fetchBaseBackoffMs: 1_000,
    allowPrivateAddresses: true,
  };
}

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "ea-urjc-pilot-batch-it-"));
  urjcInstitutionId = randomUUID();
  uamInstitutionId = randomUUID();

  await sql().query(
    `INSERT INTO institutions.institution (id, code, name, country, website, source_url, source_quote)
     VALUES ($1, $2, $3, $4, $5, $6, $7), ($8, $9, $10, $11, $12, $13, $14)`,
    [
      urjcInstitutionId,
      `URJC-IT-${urjcInstitutionId.slice(0, 6)}`,
      "Universidad Rey Juan Carlos (Test)",
      "España",
      "https://www.urjc.es/",
      URJC_LEGAL_NOTICE_URL,
      "Universidad Rey Juan Carlos",
      uamInstitutionId,
      `UAM-IT-${uamInstitutionId.slice(0, 6)}`,
      "Universidad Autónoma de Madrid (Test)",
      "España",
      "https://www.uam.es/",
      "https://www.uam.es/uam/aviso-legal",
      "Universidad Autónoma de Madrid",
    ],
  );

  const urjcServer = createServer(
    (req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        const reqUrl = req.url ?? "/";
        const parsed = new URL(reqUrl, "http://127.0.0.1");
        const params = new URLSearchParams(body);
        const code = params.get("txtAsignatura");

        urjcRequestLog.push({
          method: req.method ?? "GET",
          path: parsed.pathname,
          code,
          cookie: req.headers.cookie,
          atMs: currentClockMs,
        });

        if (parsed.pathname === "/robots.txt") {
          res.writeHead(404, { "content-type": "text/plain" });
          res.end("Not Found");
          return;
        }

        if (parsed.pathname === "/guiasdocentes/") {
          res.writeHead(200, {
            "content-type": "text/html; charset=UTF-8",
            "set-cookie": `${URJC_SESSION_COOKIE}; Path=/guiasdocentes`,
          });
          res.end("<html><body>Portal URJC Ficticio</body></html>");
          return;
        }

        if (req.headers.cookie !== URJC_SESSION_COOKIE) {
          res.writeHead(403, { "content-type": "text/plain" });
          res.end("Missing technical session cookie");
          return;
        }

        if (parsed.pathname === "/guiasdocentes/getAsignaturasAlumnoAjax.jsp") {
          res.writeHead(200, { "content-type": "text/xml; charset=UTF-8" });
          res.end(renderUrjcSubjectsXml(activeUrjcSpecs));
          return;
        }

        if (parsed.pathname === "/guiasdocentes/mostrarGuias.jsp") {
          res.writeHead(200, { "content-type": "text/html; charset=UTF-8" });
          res.end(renderUrjcStatusesHtml(activeUrjcSpecs));
          return;
        }

        if (
          parsed.pathname === "/guiasdocentes/pdfGuia.jsp" &&
          req.method === "POST" &&
          code
        ) {
          const spec = activeUrjcSpecs.find((item) => item.code === code);
          if (!spec) {
            res.writeHead(404, { "content-type": "text/plain" });
            res.end("Not Found");
            return;
          }
          const seen = (urjcCallCountsByCode.get(code) ?? 0) + 1;
          urjcCallCountsByCode.set(code, seen);

          if (spec.behavior === "tdm_reserved") {
            pdfDownloadSeq += 1;
            res.writeHead(200, {
              "content-type": "application/pdf",
              "tdm-reservation": "1",
            });
            res.end(Buffer.from(buildLiveShapedUrjcPdf(spec, pdfDownloadSeq)));
            return;
          }
          if (spec.behavior === "transient_503_once" && seen <= 2) {
            res.writeHead(503, { "content-type": "text/plain" });
            res.end("Service Unavailable");
            return;
          }
          if (spec.behavior === "unavailable_404_once" && seen === 1) {
            res.writeHead(404, { "content-type": "text/plain" });
            res.end("Not Found");
            return;
          }

          pdfDownloadSeq += 1;
          const pdfBytes = buildLiveShapedUrjcPdf(spec, pdfDownloadSeq);
          res.writeHead(200, { "content-type": "application/pdf" });
          res.end(Buffer.from(pdfBytes));
          return;
        }

        res.writeHead(404, { "content-type": "text/plain" });
        res.end("Not Found");
      });
    },
  );

  const uamServer = createServer(
    (req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        const reqUrl = req.url ?? "/";
        const parsed = new URL(reqUrl, "http://127.0.0.1");
        const params = new URLSearchParams(body);
        const code = params.get("_codAsignatura");

        uamRequestLog.push({
          method: req.method ?? "GET",
          path: parsed.pathname,
          code,
          atMs: currentClockMs,
        });

        if (parsed.pathname === "/robots.txt") {
          res.writeHead(404, { "content-type": "text/plain" });
          res.end("Not Found");
          return;
        }
        if (parsed.pathname.includes("BuscarPubGuiaDocAs")) {
          res.writeHead(200, {
            "content-type": "text/html; charset=ISO-8859-1",
          });
          res.end(
            Buffer.from(renderMinimalUamListingHtml(activeUamSpecs), "latin1"),
          );
          return;
        }
        if (parsed.pathname.includes("MostrarPubGuiaDocAs") && code) {
          const spec = activeUamSpecs.find((item) => item.code === code);
          if (!spec) {
            res.writeHead(404, { "content-type": "text/plain" });
            res.end("Not Found");
            return;
          }
          res.writeHead(200, {
            "content-type": "text/html; charset=ISO-8859-1",
          });
          res.end(Buffer.from(renderMinimalUamGuideHtml(spec), "latin1"));
          return;
        }
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("Not Found");
      });
    },
  );

  await new Promise<void>((resolve) =>
    urjcServer.listen(0, "127.0.0.1", resolve),
  );
  await new Promise<void>((resolve) =>
    uamServer.listen(0, "127.0.0.1", resolve),
  );
  const urjcAddr = urjcServer.address() as AddressInfo;
  const uamAddr = uamServer.address() as AddressInfo;
  urjcServerUrl = `http://127.0.0.1:${urjcAddr.port}/guiasdocentes`;
  uamServerUrl = `http://127.0.0.1:${uamAddr.port}/doa/consultaPublica`;

  closeUrjcServer = () =>
    new Promise((resolve, reject) =>
      urjcServer.close((err) => (err ? reject(err) : resolve())),
    );
  closeUamServer = () =>
    new Promise((resolve, reject) =>
      uamServer.close((err) => (err ? reject(err) : resolve())),
    );
});

afterAll(async () => {
  await sql().query(
    `DELETE FROM institutions.institution WHERE id IN ($1, $2)`,
    [urjcInstitutionId, uamInstitutionId],
  );
  await closeUrjcServer();
  await closeUamServer();
  await rm(tempDir, { recursive: true, force: true });
  await closeJobs();
  await closeDb();
  await closeSql();
});

describe.each(["uam", "urjc"])("%s enqueue reports", (pilot) => {
  async function execute(mode: string, ...outputs: string[]) {
    const args = [mode, "--allow-local-test", "--institution-id"];
    const deps = createVirtualDeps();
    if (pilot === "uam") {
      activeUamSpecs = [{ code: "20981", title: "GUÍA FICTICIA" }];
      const options = parseUamPilotBatchArgs([
        ...args,
        uamInstitutionId,
        "--uam-base-url",
        uamServerUrl,
        ...outputs,
      ]);
      const { payload, exitCode } = await executeUamPilotBatch(options, deps);
      return {
        payload,
        exitCode,
        markdown:
          payload.command === "enqueue"
            ? renderEnqueueSummaryMarkdown(payload)
            : null,
      };
    }
    activeUrjcSpecs = [
      {
        code: "9999981",
        title: "GUÍA FICTICIA",
        period: "1 curso, 1Q semestre",
        credits: "6",
      },
    ];
    const options = parseUrjcPilotBatchArgs([
      ...args,
      urjcInstitutionId,
      "--plan",
      "9999",
      "--urjc-base-url",
      urjcServerUrl,
      ...outputs,
    ]);
    const { payload, exitCode } = await executeUrjcPilotBatch(options, deps);
    return {
      payload,
      exitCode,
      markdown:
        payload.command === "enqueue"
          ? renderUrjcEnqueueSummaryMarkdown(payload)
          : null,
    };
  }

  it("writes the current enqueue summary and keeps the JSON manifest separate", async () => {
    const reports = await mkdtemp(join(tempDir, `${pilot}-reports-`));
    const summary = join(reports, "summary.md");
    const manifest = join(reports, "manifest.json");
    const outputs = ["--manifest", manifest, "--summary-markdown", summary];
    const preflight = await execute("preflight", "--summary-markdown", summary);
    expect(preflight.exitCode).toBe(0);
    expect(await readFile(summary, "utf8")).toContain("### Lote");
    await rm(summary);

    const initial = await execute("enqueue", ...outputs);
    expect((await execute("run")).exitCode).toBe(0);
    expect(initial.exitCode).toBe(0);
    expect(initial.markdown).toContain("Encoladas fetch: **1**");
    await expect
      .soft(readFile(summary, "utf8"))
      .resolves.toBe(initial.markdown);
    const original = await readFile(manifest, "utf8");
    expect(JSON.parse(original)).toEqual(initial.payload);
    const requests = pilot === "uam" ? uamRequestLog : urjcRequestLog;
    const before = requests.length;
    const verified = await execute(
      "verify",
      "--offline",
      "--manifest",
      manifest,
    );
    expect(verified.exitCode).toBe(0);
    expect(verified.payload).toMatchObject({
      scope: { discoverySource: "manifest" },
      counts: { discovered: 1 },
    });
    expect(requests).toHaveLength(before);
    expect(await readFile(manifest, "utf8")).toBe(original);
    if (process.platform !== "win32") {
      await expect
        .soft(stat(summary).then((file) => file.mode & 0o777))
        .resolves.toBe(0o600);
    }

    await writeFile(summary, "recuento anterior");
    if (process.platform !== "win32") await chmod(summary, 0o644);
    const resumed = await execute(
      "enqueue",
      ...outputs,
      "--format",
      "markdown",
    );
    expect(resumed.markdown).toContain("Encoladas fetch: **0**");
    expect(resumed.markdown).not.toMatch(
      /GUÍA FICTICIA|Docente|JSESSIONID|URJC_BATCH_TEST_SESSION/,
    );
    expect(await readFile(summary, "utf8")).toBe(resumed.markdown);
    if (process.platform !== "win32") {
      expect((await stat(summary)).mode & 0o777).toBe(0o600);
    }
    expect(JSON.parse(await readFile(manifest, "utf8"))).toEqual(
      resumed.payload,
    );

    await writeFile(summary, "sin cambios");
    const jsonOnly = await execute("enqueue", "--manifest", manifest);
    expect(JSON.parse(await readFile(manifest, "utf8"))).toEqual(
      jsonOnly.payload,
    );
    expect(await readFile(summary, "utf8")).toBe("sin cambios");
    const markdownOnly = await execute(
      "enqueue",
      "--summary-markdown",
      summary,
    );
    expect(await readFile(summary, "utf8")).toBe(markdownOnly.markdown);
    expect(JSON.parse(await readFile(manifest, "utf8"))).toEqual(
      jsonOnly.payload,
    );
    expect((await readdir(reports)).sort()).toEqual([
      "manifest.json",
      "summary.md",
    ]);
  });

  it("rejects colliding enqueue reports before discovery and preserves the manifest", async () => {
    const manifest = join(tempDir, `${pilot}-existing.json`);
    const previous = '{"previous":true}\n';
    await writeFile(manifest, previous);
    const requests = pilot === "uam" ? uamRequestLog : urjcRequestLog;
    const before = requests.length;
    await expect
      .soft(
        execute(
          "enqueue",
          "--manifest",
          manifest,
          "--summary-markdown",
          relative(process.cwd(), manifest),
        ),
      )
      .rejects.toThrow(PilotBatchError);
    expect.soft(requests).toHaveLength(before);
    expect(await readFile(manifest, "utf8")).toBe(previous);
  });
});

describe("URJC plan 2034 pilot batch automation and UAM+URJC coexistence (I1-09, FU-01)", () => {
  it("runs finalized discovery with dedup, shared 10 s FU-01 cadence (incl. session bootstrap), AR-13 PDF normalization, offline verify, and refresh", async () => {
    activeUrjcSpecs = [
      {
        code: "2034014",
        title: "BASES DE DATOS",
        period: "2 curso, 1Q semestre",
        credits: "6",
        status: "Finalizada",
      },
      {
        code: "2034016",
        title: "ANALISIS E INGENIERIA DE REQUISITOS",
        period: "2 curso, 2Q semestre",
        credits: "6",
        status: "Finalizada",
        duplicateInXml: true,
      },
      {
        code: "2034030",
        title: "CALIDAD DEL SOFTWARE",
        period: "3 curso, 2Q semestre",
        credits: "6",
        status: "Finalizada",
      },
      {
        code: "2034099",
        title: "BORRADOR NO FINALIZADO",
        period: "4 curso, 1Q semestre",
        credits: "6",
        status: "Pendiente",
      },
    ];
    urjcRequestLog.length = 0;
    urjcCallCountsByCode.clear();

    const manifestFile = join(tempDir, "urjc-batch-initial.json");
    const summaryFile = join(tempDir, "urjc-batch-initial.md");
    const deps = createVirtualDeps();

    // 1. Initial end-to-end batch run (only the 3 Finalizada guides).
    const runOptions = parseUrjcPilotBatchArgs([
      "run",
      "--academic-year",
      "2026-27",
      "--plan",
      "2034",
      "--institution-id",
      urjcInstitutionId,
      "--expected-count",
      "3",
      "--manifest",
      manifestFile,
      "--summary-markdown",
      summaryFile,
      "--allow-local-test",
      "--urjc-base-url",
      urjcServerUrl,
    ]);
    const initial = await executeUrjcPilotBatch(runOptions, deps);
    expect(initial.exitCode).toBe(0);

    const runPayload = initial.payload as UrjcBatchRunResult;
    expect(runPayload.enqueue.scope.totalListed).toBe(4);
    expect(runPayload.enqueue.scope.finalizedCount).toBe(3);
    expect(runPayload.enqueue.counts.enqueuedFetch).toBe(3);
    expect(runPayload.verification.allCleanReady).toBe(true);
    expect(runPayload.verification.allPendingInReviewQueue).toBe(true);
    expect(runPayload.verification.counts).toMatchObject({
      discovered: 3,
      expectedCount: 3,
      expectedCountMatches: true,
      registered: 3,
      captured: 3,
      extracted: 3,
      readyForReview: 3,
      inReview: 0,
      reviewed: 0,
      extractionInvalid: 0,
      absent: 0,
      inReviewQueue: 3,
    });
    expect(runPayload.verification.duplicates.hasDuplicates).toBe(false);
    expect(runPayload.verification.qualitySummary.totalPiiLeaks).toBe(0);
    expect(
      runPayload.verification.qualitySummary.totalPiiRemoved,
    ).toBeGreaterThanOrEqual(6);

    // Every single HTTP request to the URJC host — robots.txt, discovery landing,
    // AJAX XML, mostrarGuias.jsp, per-guide session bootstrap GET /guiasdocentes/,
    // and POST pdfGuia.jsp — respected the shared 10 s FU-01 cadence.
    expect(urjcRequestLog.length).toBe(1 + 3 + 3 * 2); // robots + 3 discovery + 3*(bootstrap + pdf)
    for (let i = 1; i < urjcRequestLog.length; i++) {
      const prev = urjcRequestLog[i - 1];
      const curr = urjcRequestLog[i];
      if (!prev || !curr) continue;
      expect(curr.atMs - prev.atMs).toBeGreaterThanOrEqual(
        URJC_MIN_INTERVAL_SECONDS * 1_000,
      );
    }

    // Verify against real listReviewQueue() and confirm zero automatic decisions.
    const queue = await listReviewQueue();
    const queueIds = new Set(queue.map((row) => row.id));
    for (const guide of runPayload.verification.guides) {
      expect(guide.batchStatus).toBe("ready_for_review");
      expect(guide.review?.latestDecision).toBe("pending");
      expect(guide.review?.inReviewQueue).toBe(true);
      expect(guide.capture?.normalizerVersion).toBe(URJC_NORMALIZER_VERSION);
      expect(queueIds.has(guide.capture?.captureId ?? "")).toBe(true);
      expect(guide.extraction?.code).toBe(guide.code);
      expect(guide.extraction?.credits).toEqual({
        value: "6",
        system: "ECTS",
        raw: "6",
      });
      expect(guide.extraction?.languages).toEqual(["Castellano"]);
      expect(guide.evidence?.piiLeakCount).toBe(0);
    }

    // Markdown summary was written without PII, cookies, or secrets.
    const markdown = await readFile(summaryFile, "utf8");
    expect(markdown).toContain("2034014");
    expect(markdown).toContain("2034016");
    expect(markdown).toContain("2034030");
    expect(markdown).not.toContain("2034099");
    expect(markdown).not.toContain("Docente Ficticio");
    expect(markdown).not.toContain("URJC_BATCH_TEST_SESSION");
    expect(markdown).not.toContain("Docentia");

    // 2. Idempotent resume: re-running enqueue queues 0 jobs and issues 0 PDF POSTs.
    const pdfPostsBeforeResume = urjcRequestLog.filter(
      (r) => r.path === "/guiasdocentes/pdfGuia.jsp",
    ).length;
    const resume = await executeUrjcPilotBatch(
      parseUrjcPilotBatchArgs([
        "enqueue",
        "--academic-year",
        "2026-27",
        "--plan",
        "2034",
        "--institution-id",
        urjcInstitutionId,
        "--allow-local-test",
        "--urjc-base-url",
        urjcServerUrl,
      ]),
      createVirtualDeps(),
    );
    expect(resume.exitCode).toBe(0);
    const resumePayload = resume.payload as UrjcBatchEnqueueManifest;
    expect(resumePayload.counts).toMatchObject({
      discovered: 3,
      enqueuedFetch: 0,
      enqueuedExtract: 0,
      alreadyCapturedAndExtracted: 3,
    });
    expect(
      urjcRequestLog.filter((r) => r.path === "/guiasdocentes/pdfGuia.jsp")
        .length,
    ).toBe(pdfPostsBeforeResume);

    // 3. Offline verification using --manifest makes 0 HTTP requests.
    const totalReqBeforeOffline = urjcRequestLog.length;
    const verifyWithManifest = (path: string) =>
      executeUrjcPilotBatch(
        parseUrjcPilotBatchArgs([
          "verify",
          "--academic-year",
          "2026-27",
          "--plan",
          "2034",
          "--institution-id",
          urjcInstitutionId,
          "--expected-count",
          "3",
          "--manifest",
          path,
          "--offline",
          "--allow-local-test",
          "--urjc-base-url",
          urjcServerUrl,
        ]),
        createVirtualDeps(),
      );
    const offlineWithManifest = await verifyWithManifest(manifestFile);
    expect(offlineWithManifest.exitCode).toBe(0);
    expect(urjcRequestLog.length).toBe(totalReqBeforeOffline);
    expect(
      (offlineWithManifest.payload as UrjcBatchVerificationManifest).scope
        .discoverySource,
    ).toBe("manifest");

    const [guide, ...otherGuides] = runPayload.enqueue.guides;
    if (!guide) throw new Error("expected first guide in the pilot fixture");
    const withGuideUrlParam = (key: string, value: string) => {
      const url = new URL(guide.guideUrl);
      url.searchParams.set(key, value);
      return { ...guide, guideUrl: url.href };
    };
    const manifestCases = [
      {
        name: "wrong-academic-year",
        guides: [
          withGuideUrlParam("txtCursoAcademico", "2025-26"),
          ...otherGuides,
        ],
      },
      {
        name: "wrong-plan",
        guides: [withGuideUrlParam("txtTitulacion", "2035"), ...otherGuides],
      },
      {
        name: "mismatched-code",
        guides: [{ ...guide, code: "9999999" }, ...otherGuides],
      },
      {
        name: "duplicate-row",
        guides: [guide, guide, ...otherGuides.slice(1)],
      },
    ];
    for (const { name, guides } of manifestCases) {
      const path = join(tempDir, `urjc-batch-${name}.json`);
      await writeFile(
        path,
        JSON.stringify({
          ...runPayload,
          enqueue: { ...runPayload.enqueue, guides },
        }),
      );
      await expect(verifyWithManifest(path), name).rejects.toThrow(
        PilotBatchError,
      );
      expect(urjcRequestLog.length, name).toBe(totalReqBeforeOffline);
    }

    // 4. Offline verification WITHOUT --manifest (container-friendly operator verify)
    //    reads registered canonical URJC sources from PostgreSQL with 0 HTTP requests!
    const offlineFromDb = await executeUrjcPilotBatch(
      parseUrjcPilotBatchArgs([
        "verify",
        "--academic-year",
        "2026-27",
        "--plan",
        "2034",
        "--institution-id",
        urjcInstitutionId,
        "--expected-count",
        "3",
        "--offline",
        "--allow-local-test",
        "--urjc-base-url",
        urjcServerUrl,
      ]),
      createVirtualDeps(),
    );
    expect(offlineFromDb.exitCode).toBe(0);
    expect(urjcRequestLog.length).toBe(totalReqBeforeOffline);
    const offlineDbManifest =
      offlineFromDb.payload as UrjcBatchVerificationManifest;
    expect(offlineDbManifest.scope.discoverySource).toBe("registered_sources");
    expect(offlineDbManifest.allCleanReady).toBe(true);
    expect(offlineDbManifest.counts.readyForReview).toBe(3);

    // 5. Explicit refresh with AR-13 PDF signature-stripping normalization:
    //    every download gets a new timestamp/hash (different fileSha256),
    //    yet unchanged guides create 0 duplicate captures while a changed guide
    //    creates exactly 1 new capture version!
    const firstSpec = activeUrjcSpecs[0];
    if (!firstSpec) throw new Error("expected first URJC spec");
    activeUrjcSpecs[0] = {
      ...firstSpec,
      contentsSuffix: "actualización académica 2026-27",
    };

    const refreshRun = await executeUrjcPilotBatch(
      parseUrjcPilotBatchArgs([
        "run",
        "--academic-year",
        "2026-27",
        "--plan",
        "2034",
        "--institution-id",
        urjcInstitutionId,
        "--refresh",
        "--allow-local-test",
        "--urjc-base-url",
        urjcServerUrl,
      ]),
      createVirtualDeps(),
    );
    expect(refreshRun.exitCode).toBe(0);
    const refreshedGuides = (refreshRun.payload as UrjcBatchRunResult)
      .verification.guides;
    expect(
      refreshedGuides.find((g) => g.code === "2034014")?.captureCount,
    ).toBe(2); // Content changed -> new capture version
    expect(
      refreshedGuides.find((g) => g.code === "2034016")?.captureCount,
    ).toBe(1); // Only signing footer changed -> AR-13 dedup, 0 duplicate captures
    expect(
      refreshedGuides.find((g) => g.code === "2034030")?.captureCount,
    ).toBe(1);
  });

  it("handles interruption (extract-only resume), transient 503 recovery, 404 absence, in_review quality, TDM reservation, and reviewed preservation", async () => {
    urjcRequestLog.length = 0;
    urjcCallCountsByCode.clear();

    activeUrjcSpecs = [
      {
        code: "2034101",
        title: "INTERRUPCION SOLO EXTRACCION",
        period: "1 curso, 1Q semestre",
        credits: "6",
      },
      {
        code: "2034102",
        title: "FALLO TRANSITORIO 503",
        period: "1 curso, 2Q semestre",
        credits: "6",
        behavior: "transient_503_once",
      },
      {
        code: "2034103",
        title: "AUSENTE 404 INICIAL",
        period: "2 curso, 1Q semestre",
        credits: "6",
        behavior: "unavailable_404_once",
      },
      {
        code: "2034104",
        title: "SIN CONTENIDOS EN PDF",
        period: "2 curso, 2Q semestre",
        credits: "6",
        behavior: "missing_contents",
      },
      {
        code: "2034105",
        title: "RESERVADA TDM",
        period: "3 curso, 1Q semestre",
        credits: "6",
        behavior: "tdm_reserved",
      },
      {
        code: "2034106",
        title: "YA REVISADA POR EQUIPO",
        period: "4 curso, 1Q semestre",
        credits: "6",
      },
    ];

    const sharedFiles = localFileStore(join(tempDir, "files-urjc-edge"));
    const preFetchDeps = {
      ...createVirtualDeps(),
      files: sharedFiles,
    };

    // Pre-create a retained capture with the previous normalizer for 2034101
    // and pre-reviewed capture for 2034106 (rejected by human team).
    const preUrl101 = buildUrjcGuideUrl({
      baseUrl: urjcServerUrl,
      academicYear: "2026-27",
      planCode: "2034",
      subjectCode: "2034101",
    });
    const preSource101 = await registerSource({
      institutionId: urjcInstitutionId,
      url: preUrl101,
      kind: "pdf",
      connector: URJC_CONNECTOR_ID,
      minIntervalSeconds: URJC_MIN_INTERVAL_SECONDS,
      legalNoticeUrl: URJC_LEGAL_NOTICE_URL,
      allowPrivateAddresses: true,
    });
    const previousGuide = activeUrjcSpecs[0];
    if (!previousGuide) throw new Error("expected synthetic guide for 2034101");
    const previousBytes = buildLiveShapedUrjcPdf(previousGuide, 0);
    const previousKey = await sharedFiles.put(previousBytes, {
      space: "captures",
    });
    await sql().query(
      `INSERT INTO sources.capture
        (source_id, source_url, status, http_status, content_type, file_sha256,
         file_size_bytes, file_key, normalized_text_sha256, normalizer_version)
       VALUES ($1, $2, 'downloaded', 200, 'application/pdf', $3, $4, $5, $3, 'urjc-guias-pdf-norm@1.1.0')`,
      [
        preSource101.id,
        preUrl101,
        sha256Hex(previousBytes),
        previousBytes.byteLength,
        previousKey,
      ],
    );

    const preUrl106 = buildUrjcGuideUrl({
      baseUrl: urjcServerUrl,
      academicYear: "2026-27",
      planCode: "2034",
      subjectCode: "2034106",
    });
    const preSource106 = await registerSource({
      institutionId: urjcInstitutionId,
      url: preUrl106,
      kind: "pdf",
      connector: URJC_CONNECTOR_ID,
      minIntervalSeconds: URJC_MIN_INTERVAL_SECONDS,
      legalNoticeUrl: URJC_LEGAL_NOTICE_URL,
      allowPrivateAddresses: true,
    });
    const fetch106 = await fetchRegisteredSourceWithConnector(
      preSource106.id,
      preFetchDeps,
    );
    expect(fetch106.captureId).toBeTruthy();
    if (!fetch106.captureId) throw new Error("expected captureId for 2034106");
    await recordCaptureReview({
      captureId: fetch106.captureId,
      decision: "rejected",
      notes: "Rechazada manualmente en prueba URJC",
    });

    const pdf101Before = urjcRequestLog.filter(
      (r) => r.code === "2034101",
    ).length;
    const pdf106Before = urjcRequestLog.filter(
      (r) => r.code === "2034106",
    ).length;

    // Pass 1: run with recoveryPasses=0 so transient 503 stays failed first.
    const pass1 = await executeUrjcPilotBatch(
      parseUrjcPilotBatchArgs([
        "run",
        "--academic-year",
        "2026-27",
        "--plan",
        "2034",
        "--institution-id",
        urjcInstitutionId,
        "--recovery-passes",
        "0",
        "--allow-local-test",
        "--urjc-base-url",
        urjcServerUrl,
      ]),
      { ...createVirtualDeps(), files: sharedFiles },
    );
    expect(pass1.exitCode).toBe(2);
    const p1 = pass1.payload as UrjcBatchRunResult;

    // 2034101 resumed via extract-only with ZERO extra HTTP requests!
    expect(p1.enqueue.guides.find((g) => g.code === "2034101")?.outcome).toBe(
      "extract_enqueued",
    );
    expect(urjcRequestLog.filter((r) => r.code === "2034101").length).toBe(
      pdf101Before,
    );

    // 2034106 stayed reviewed with ZERO extra HTTP requests!
    expect(p1.enqueue.guides.find((g) => g.code === "2034106")?.outcome).toBe(
      "already_reviewed",
    );
    expect(urjcRequestLog.filter((r) => r.code === "2034106").length).toBe(
      pdf106Before,
    );

    const byCode = new Map(p1.verification.guides.map((g) => [g.code, g]));
    expect(byCode.get("2034101")?.batchStatus).toBe("ready_for_review");
    expect(byCode.get("2034102")?.batchStatus).toBe("absent"); // 503 failed
    expect(byCode.get("2034103")?.batchStatus).toBe("absent"); // 404 unavailable
    expect(byCode.get("2034104")?.batchStatus).toBe("in_review"); // missing contents
    expect(byCode.get("2034104")?.review?.inReviewQueue).toBe(true);
    expect(byCode.get("2034105")?.batchStatus).toBe("absent"); // TDM reserved
    expect(byCode.get("2034106")?.batchStatus).toBe("reviewed"); // rejected

    // Pass 2: --retry-failed recovers ONLY 2034102 (transient 503), does NOT
    // re-fetch 2034101/2034104/2034106, does NOT retry 404 (2034103), and blocks TDM (2034105).
    const pass2 = await executeUrjcPilotBatch(
      parseUrjcPilotBatchArgs([
        "run",
        "--academic-year",
        "2026-27",
        "--plan",
        "2034",
        "--institution-id",
        urjcInstitutionId,
        "--retry-failed",
        "--recovery-passes",
        "0",
        "--allow-local-test",
        "--urjc-base-url",
        urjcServerUrl,
      ]),
      { ...createVirtualDeps(), files: sharedFiles },
    );
    const p2 = pass2.payload as UrjcBatchRunResult;
    const p2Enq = new Map(p2.enqueue.guides.map((g) => [g.code, g]));
    expect(p2Enq.get("2034101")?.outcome).toBe(
      "already_captured_and_extracted",
    );
    expect(p2Enq.get("2034102")?.outcome).toBe("enqueued");
    expect(p2Enq.get("2034103")?.outcome).toBe("already_attempted");
    expect(p2Enq.get("2034105")?.outcome).toBe("blocked_by_policy");
    expect(p2Enq.get("2034106")?.outcome).toBe("already_reviewed");

    const p2Ver = new Map(p2.verification.guides.map((g) => [g.code, g]));
    expect(p2Ver.get("2034102")?.batchStatus).toBe("ready_for_review");
    expect(p2Ver.get("2034103")?.batchStatus).toBe("absent");

    // Pass 3: --retry-failed --retry-unavailable recovers 2034103 (404 -> 200),
    // while TDM-reserved 2034105 STILL stays blocked_by_policy!
    const pass3 = await executeUrjcPilotBatch(
      parseUrjcPilotBatchArgs([
        "run",
        "--academic-year",
        "2026-27",
        "--plan",
        "2034",
        "--institution-id",
        urjcInstitutionId,
        "--retry-failed",
        "--retry-unavailable",
        "--recovery-passes",
        "0",
        "--allow-local-test",
        "--urjc-base-url",
        urjcServerUrl,
      ]),
      { ...createVirtualDeps(), files: sharedFiles },
    );
    const p3 = pass3.payload as UrjcBatchRunResult;
    const p3Enq = new Map(p3.enqueue.guides.map((g) => [g.code, g]));
    expect(p3Enq.get("2034103")?.outcome).toBe("enqueued");
    expect(p3Enq.get("2034105")?.outcome).toBe("blocked_by_policy");
    const p3Ver = new Map(p3.verification.guides.map((g) => [g.code, g]));
    expect(p3Ver.get("2034103")?.batchStatus).toBe("ready_for_review");
    expect(
      (await listCapturesForSource(p3Ver.get("2034101")?.sourceId ?? ""))
        .length,
    ).toBe(1);
  });

  it("coexists cleanly with UAM in SOURCE_SYNC_TARGETS across bounded cycles respecting independent caps and per-host cadences (5 s vs 10 s)", async () => {
    urjcRequestLog.length = 0;
    uamRequestLog.length = 0;
    urjcCallCountsByCode.clear();

    activeUamSpecs = [
      { code: "20501", title: "UAM COEXISTENCIA I" },
      { code: "20502", title: "UAM COEXISTENCIA II" },
      { code: "20503", title: "UAM COEXISTENCIA III" },
    ];
    activeUrjcSpecs = [
      {
        code: "2034501",
        title: "URJC COEXISTENCIA I",
        period: "1 curso, 1Q semestre",
        credits: "6",
      },
      {
        code: "2034502",
        title: "URJC COEXISTENCIA II",
        period: "1 curso, 2Q semestre",
        credits: "6",
      },
      {
        code: "2034503",
        title: "URJC COEXISTENCIA III",
        period: "2 curso, 1Q semestre",
        credits: "6",
      },
    ];

    const files = localFileStore(join(tempDir, "files-coexistence"));
    const logs: { level: string; message: string; fields?: LogFields }[] = [];
    const captureLog = (
      level: "info" | "error",
      message: string,
      fields?: LogFields,
    ) => {
      logs.push({ level, message, fields });
    };

    const targets = parseSourceSyncTargets(
      JSON.stringify([
        {
          connector: UAM_CONNECTOR_ID,
          academicYear: "2026-27",
          centreCode: "350",
          planCode: "771",
          institutionId: uamInstitutionId,
          expectedCount: 3,
          maxNewFetchesPerRun: 2,
          retryFailed: true,
          retryUnavailable: false,
        },
        {
          connector: URJC_CONNECTOR_ID,
          academicYear: "2026-27",
          planCode: "2034",
          institutionId: urjcInstitutionId,
          expectedCount: 3,
          maxNewFetchesPerRun: 2,
          retryFailed: true,
          retryUnavailable: false,
        },
      ]),
    );

    const runOneCycle = async () => {
      const uamStartIdx = uamRequestLog.length;
      const urjcStartIdx = urjcRequestLog.length;
      const deps = { ...createVirtualDeps(), files };
      const synced = await syncConfiguredSourceTargets(targets, {
        ...deps,
        log: captureLog,
        allowLocalTest: true,
        uamBaseUrl: uamServerUrl,
        urjcBaseUrl: urjcServerUrl,
      });
      const handlers = createHandlers({
        sourceFetch: {
          rateLimiter: deps.rateLimiter,
          robotsCache: deps.robotsCache,
          now: deps.now,
          sleep: deps.sleep,
          files,
          allowPrivateAddresses: true,
        },
        sourceExtract: { files },
      }).filter(
        (h) =>
          h.job.name === sourceFetchJob.name ||
          h.job.name === sourceExtractJob.name,
      );
      await drain(handlers);
      const manifests = await verifyConfiguredSourceTargets(synced, {
        now: deps.now,
        log: captureLog,
        allowLocalTest: true,
        uamBaseUrl: uamServerUrl,
        urjcBaseUrl: urjcServerUrl,
      });

      // Independent per-host rate limits were honored on every consecutive
      // request within the worker run (5 s UAM / 10 s URJC incl. bootstrap).
      const cycleUam = uamRequestLog.slice(uamStartIdx);
      for (let i = 1; i < cycleUam.length; i++) {
        const prev = cycleUam[i - 1];
        const curr = cycleUam[i];
        if (!prev || !curr) continue;
        expect(curr.atMs - prev.atMs).toBeGreaterThanOrEqual(5_000);
      }
      const cycleUrjc = urjcRequestLog.slice(urjcStartIdx);
      for (let i = 1; i < cycleUrjc.length; i++) {
        const prev = cycleUrjc[i - 1];
        const curr = cycleUrjc[i];
        if (!prev || !curr) continue;
        expect(curr.atMs - prev.atMs).toBeGreaterThanOrEqual(10_000);
      }

      if (!manifests.every((manifest) => "counts" in manifest))
        throw new Error("Expected only guide verification reports");
      return manifests;
    };

    // Cycle 1: both UAM and URJC progress up to their independent cap (2/3 each).
    const [uamM1, urjcM1] = await runOneCycle();
    expect(uamM1?.scope.connector).toBe(UAM_CONNECTOR_ID);
    expect(uamM1?.counts).toMatchObject({
      discovered: 3,
      captured: 2,
      extracted: 2,
      readyForReview: 2,
      absent: 1,
    });
    expect(urjcM1?.scope.connector).toBe(URJC_CONNECTOR_ID);
    expect(urjcM1?.counts).toMatchObject({
      discovered: 3,
      captured: 2,
      extracted: 2,
      readyForReview: 2,
      absent: 1,
    });

    // Cycle 2: both complete the remaining 1 guide without re-downloading Cycle 1 guides!
    const [uamM2, urjcM2] = await runOneCycle();
    expect(uamM2?.allCleanReady).toBe(true);
    expect(uamM2?.counts).toMatchObject({
      discovered: 3,
      captured: 3,
      extracted: 3,
      readyForReview: 3,
      inReviewQueue: 3,
      absent: 0,
    });
    expect(urjcM2?.allCleanReady).toBe(true);
    expect(urjcM2?.counts).toMatchObject({
      discovered: 3,
      captured: 3,
      extracted: 3,
      readyForReview: 3,
      inReviewQueue: 3,
      absent: 0,
    });

    // Exactly 3 guide downloads for UAM and 3 PDF downloads for URJC across both cycles.
    expect(uamRequestLog.filter((r) => r.method === "POST")).toHaveLength(3);
    expect(
      urjcRequestLog.filter((r) => r.path === "/guiasdocentes/pdfGuia.jsp"),
    ).toHaveLength(3);

    // Structured logs include both connectors and ZERO PII / cookies.
    const serializedLogs = JSON.stringify(logs);
    expect(serializedLogs).toContain("sources.uam_batch.verified");
    expect(serializedLogs).toContain("sources.uam_batch.guide");
    expect(serializedLogs).toContain("sources.urjc_batch.verified");
    expect(serializedLogs).toContain("sources.urjc_batch.guide");
    expect(serializedLogs).not.toContain("Docente Ficticio");
    expect(serializedLogs).not.toContain("Docente UAM Ficticio");
    expect(serializedLogs).not.toContain("URJC_BATCH_TEST_SESSION");
    expect(serializedLogs).not.toContain("Docentia");
  });
});
