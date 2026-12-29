import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "@ea/db";
import { localFileStore } from "@ea/files";
import { closeJobs, drain, enqueue } from "@ea/jobs";
import {
  fetchRegisteredSourceWithConnector,
  HostRateLimiter,
  listCapturesForSource,
  listReviewQueue,
  RobotsCache,
  recordCaptureReview,
  registerSource,
  sourceExtractJob,
  sourceFetchJob,
  UAM_CONNECTOR_ID,
  UAM_LEGAL_NOTICE_URL,
  UAM_MIN_INTERVAL_SECONDS,
} from "@ea/sources";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseUamPilotBatchArgs } from "../../apps/worker/src/commands/uam-pilot-batch-args.ts";
import { createHandlers } from "../../apps/worker/src/handlers.ts";
import type { LogFields } from "../../apps/worker/src/log.ts";
import { PilotBatchError } from "../../apps/worker/src/pilot-batch-core.ts";
import {
  parseSourceSyncTargets,
  syncConfiguredSourceTargets,
  verifyConfiguredSourceTargets,
} from "../../apps/worker/src/source-sync.ts";
import {
  type BatchEnqueueManifest,
  type BatchRunResult,
  type BatchVerificationManifest,
  executeUamPilotBatch,
} from "../../apps/worker/src/uam-pilot-batch.ts";
import { closeSql, sql } from "./helpers.ts";

type SyntheticGuideSpec = {
  code: string;
  title: string;
  courseYear: string;
  credits: string;
  period: string;
  groups: string;
  behavior?:
    | "ok"
    | "transient_503_once"
    | "unavailable_404_once"
    | "missing_contents"
    | "maintenance"
    | "wrong_code"
    | "tdm_reserved";
  contentsSuffix?: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

let serverUrl = "";
let closeServer: () => Promise<void>;
let tempDir = "";
let uamInstitutionId = "";

const requestLog: {
  method: string;
  path: string;
  code: string | null;
  atMs: number;
}[] = [];

let currentClockMs = 5_000_000;
let activeSpecs: SyntheticGuideSpec[] = [];
const callCountsByCode = new Map<string, number>();

function encodeLatin1(html: string): Buffer {
  return Buffer.from(html, "latin1");
}

function renderListingHtml(specs: readonly SyntheticGuideSpec[]): string {
  const rows = specs
    .map(
      (g) => `
      <tr data-toggle="collapse" data-target="#grupos_${g.code}">
        <td>${g.courseYear}</td>
        <td><a href="javascript:lanzarUrl('MostrarPubGuiaDocAs','formu_Edi','${g.code}')">${g.code}</a></td>
        <td>${g.title}</td>
        <td>${g.credits}</td>
        <td>${g.period}</td>
        <td>Grupo 1</td>
      </tr>
      <tr id="grupos_${g.code}" class="tablesorter-childRow">
        <td colspan="6">
          <table>
            <tr><th>Grupo</th><th>Idioma</th><th>Docentes</th></tr>
            <tr>
              <td>711</td>
              <td>Español</td>
              <td>Prof. Docente Ficticio ${g.code}</td>
            </tr>
          </table>
          <input type="hidden" id="_numGrupos${g.code}" name="_numGrupos${g.code}" value="${g.groups}" />
          <input type="hidden" id="_centroDesc${g.code}" name="_centroDesc${g.code}" value="350" />
          <input type="hidden" id="_estudioDesc${g.code}" name="_estudioDesc${g.code}" value="2061" />
          <input type="hidden" id="_codigoPlan${g.code}" name="_codigoPlan${g.code}" value="771" />
          <input type="hidden" id="_codigoCurso${g.code}" name="_codigoCurso${g.code}" value="${g.courseYear}" />
        </td>
      </tr>`,
    )
    .join("\n");

  return `<!doctype html>
<html lang="es">
<head><meta charset="ISO-8859-1" /><title>Listado SIGMA UAM Ficticio</title></head>
<body>
  <form name="formu_Edi" action="look[conpub]MostrarPubGuiaDocAs" method="post">
    <input type="hidden" name="entradaPublica" value="true" />
    <input type="hidden" name="idiomaPais" value="es.ES" />
    <input type="hidden" name="_anoAcademico" value="2026" />
    <input type="hidden" name="incomingStudent" value="N" />
    <table>
      <tr>
        <th>Curso</th>
        <th>Código</th>
        <th>Asignatura</th>
        <th>Créditos</th>
        <th>Semestre</th>
        <th>Grupos de la asignatura e Idioma</th>
      </tr>
      ${rows}
    </table>
  </form>
</body>
</html>`;
}

function renderGuideHtml(spec: SyntheticGuideSpec): string {
  const displayedCode = spec.behavior === "wrong_code" ? "99999" : spec.code;
  const contentsBlock =
    spec.behavior === "missing_contents"
      ? ""
      : `<h3>1.13. Contenidos del programa</h3>
         <p>Tema 1: Fundamentos de ${spec.title}. Tema 2: Aplicaciones prácticas${spec.contentsSuffix ? ` (${spec.contentsSuffix})` : ""}.</p>`;

  return `<!doctype html>
<html lang="es">
<head><meta charset="ISO-8859-1" /><title>${spec.title}</title></head>
<body>
  <div id="pilles">
    <h2>${displayedCode} - ${spec.title}</h2>
    <h3>1.5. Semestre</h3>
    <p>${spec.period}</p>
    <h3>1.6. Número de créditos ECTS</h3>
    <p>${spec.credits}</p>
    <h3>1.7. Idioma</h3>
    <p>Español</p>
    <h3>1.11. Coordinador/a de la asignatura</h3>
    <p>Prof. Coordinador Ficticio ${spec.code} (<a href="https://autoservicio.uam.es/paginas-blancas/ficticio-${spec.code}">directorio</a>) coord.${spec.code}@uam.test Tel: +34 91 555 00 11</p>
    <h3>1.12.1. Resultados de aprendizaje</h3>
    <p>Aplicar técnicas de ciencia e ingeniería de datos en ${spec.title}.</p>
    ${contentsBlock}
  </div>
  <div id="pillen">
    <p>This is a non-sworn machine translation and may contain errors.</p>
    <h2>${displayedCode} - ${spec.title} EN</h2>
    <h3>1.7. Language of instruction</h3>
    <p>English</p>
  </div>
</body>
</html>`;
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
  tempDir = await mkdtemp(join(tmpdir(), "ea-uam-pilot-batch-it-"));
  uamInstitutionId = randomUUID();
  await sql().query(
    `INSERT INTO institutions.institution (id, code, name, country, website, source_url, source_quote)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      uamInstitutionId,
      `UAM-IT-${uamInstitutionId.slice(0, 6)}`,
      "Universidad Autónoma de Madrid (Test)",
      "España",
      "https://www.uam.es",
      "https://www.uam.es/uam/aviso-legal",
      "Universidad Autónoma de Madrid",
    ],
  );

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const reqUrl = req.url ?? "/";
      const parsed = new URL(reqUrl, "http://127.0.0.1");
      const params = new URLSearchParams(body);
      const code = params.get("_codAsignatura");

      requestLog.push({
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
        res.end(encodeLatin1(renderListingHtml(activeSpecs)));
        return;
      }

      if (parsed.pathname.includes("MostrarPubGuiaDocAs") && code) {
        const spec = activeSpecs.find((item) => item.code === code);
        if (!spec) {
          res.writeHead(404, { "content-type": "text/plain" });
          res.end("Not Found");
          return;
        }
        const seen = (callCountsByCode.get(code) ?? 0) + 1;
        callCountsByCode.set(code, seen);

        if (spec.behavior === "tdm_reserved") {
          res.writeHead(200, {
            "content-type": "text/html; charset=ISO-8859-1",
            "tdm-reservation": "1",
          });
          res.end(encodeLatin1(renderGuideHtml(spec)));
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

        if (spec.behavior === "maintenance") {
          res.writeHead(200, { "content-type": "text/html" });
          res.end("<html><body><p>Portal en mantenimiento</p></body></html>");
          return;
        }

        res.writeHead(200, {
          "content-type": "text/html; charset=ISO-8859-1",
        });
        res.end(encodeLatin1(renderGuideHtml(spec)));
        return;
      }

      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not Found");
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  serverUrl = `http://127.0.0.1:${address.port}/doa/consultaPublica`;
  closeServer = () =>
    new Promise((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
});

afterAll(async () => {
  await sql().query(`DELETE FROM institutions.institution WHERE id = $1`, [
    uamInstitutionId,
  ]);
  await closeServer();
  await rm(tempDir, { recursive: true, force: true });
  await closeJobs();
  await closeDb();
  await closeSql();
});

describe("UAM pilot batch automation (I1-09, FU-02)", () => {
  it("runs initial discovery, polite 5 s capture/extract, /equipo/revision verification, idempotent resume, offline verify, and explicit refresh", async () => {
    activeSpecs = [
      {
        code: "20054",
        title: "ÁLGEBRA LINEAL",
        courseYear: "1",
        credits: "6.0",
        period: "Primer semestre",
        groups: "711,7110",
      },
      {
        code: "20055",
        title: "CÁLCULO I",
        courseYear: "1",
        credits: "6.0",
        period: "Primer semestre",
        groups: "711,7110",
      },
      {
        code: "20074",
        title: "MÉTODOS ESTADÍSTICOS AVANZADOS",
        courseYear: "3",
        credits: "6.0",
        period: "Primer semestre",
        groups: "731,7310",
      },
    ];
    requestLog.length = 0;
    callCountsByCode.clear();

    const manifestFile = join(tempDir, "batch-initial.json");
    const summaryFile = join(tempDir, "batch-initial.md");
    const deps = createVirtualDeps();

    // 1. Initial end-to-end batch run
    const runOptions = parseUamPilotBatchArgs([
      "run",
      "--academic-year",
      "2026-27",
      "--centre",
      "350",
      "--plan",
      "771",
      "--institution-id",
      uamInstitutionId,
      "--expected-count",
      "3",
      "--manifest",
      manifestFile,
      "--summary-markdown",
      summaryFile,
      "--allow-local-test",
      "--uam-base-url",
      serverUrl,
    ]);
    const initial = await executeUamPilotBatch(runOptions, deps);
    expect(initial.exitCode).toBe(0);
    const runPayload = initial.payload as BatchRunResult;
    expect(runPayload.enqueue.scope.droppedTeacherCells).toBe(3);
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
    ).toBeGreaterThanOrEqual(3);

    // Every request to the mock host respected the global 5 s cadence.
    for (let i = 1; i < requestLog.length; i++) {
      const prev = requestLog[i - 1];
      const curr = requestLog[i];
      if (!prev || !curr) continue;
      expect(curr.atMs - prev.atMs).toBeGreaterThanOrEqual(5_000);
    }

    // Verify against real listReviewQueue() and confirm zero automatic decisions.
    const queue = await listReviewQueue();
    const queueIds = new Set(queue.map((row) => row.id));
    for (const guide of runPayload.verification.guides) {
      expect(guide.batchStatus).toBe("ready_for_review");
      expect(guide.review?.latestDecision).toBe("pending");
      expect(guide.review?.inReviewQueue).toBe(true);
      expect(guide.capture?.captureId).toBeTruthy();
      expect(queueIds.has(guide.capture?.captureId ?? "")).toBe(true);
      expect(guide.extraction?.code).toBe(guide.code);
      expect(guide.extraction?.languages).toEqual(["Español"]);
      expect(guide.evidence?.piiLeakCount).toBe(0);
    }

    // Markdown summary was written without PII or secrets.
    const markdown = await readFile(summaryFile, "utf8");
    expect(markdown).toContain("20054");
    expect(markdown).toContain("20074");
    expect(markdown).not.toContain("Prof. Docente Ficticio");
    expect(markdown).not.toContain("paginas-blancas");

    // 2. Idempotent resume: re-running enqueues 0 jobs and issues 0 guide POSTs.
    const postCountBeforeResume = requestLog.filter(
      (r) => r.method === "POST",
    ).length;
    const resumeDeps = createVirtualDeps();
    const resume = await executeUamPilotBatch(
      parseUamPilotBatchArgs([
        "enqueue",
        "--academic-year",
        "2026-27",
        "--centre",
        "350",
        "--plan",
        "771",
        "--institution-id",
        uamInstitutionId,
        "--allow-local-test",
        "--uam-base-url",
        serverUrl,
      ]),
      resumeDeps,
    );
    expect(resume.exitCode).toBe(0);
    const resumePayload = resume.payload as BatchEnqueueManifest;
    expect(resumePayload.counts).toMatchObject({
      discovered: 3,
      enqueuedFetch: 0,
      enqueuedExtract: 0,
      alreadyCapturedAndExtracted: 3,
    });
    expect(requestLog.filter((r) => r.method === "POST").length).toBe(
      postCountBeforeResume,
    );

    // 3. Offline verification using manifest makes 0 HTTP requests.
    const totalReqBeforeOffline = requestLog.length;
    const verifyWithManifest = (path: string) =>
      executeUamPilotBatch(
        parseUamPilotBatchArgs([
          "verify",
          "--academic-year",
          "2026-27",
          "--centre",
          "350",
          "--plan",
          "771",
          "--institution-id",
          uamInstitutionId,
          "--expected-count",
          "3",
          "--manifest",
          path,
          "--offline",
          "--allow-local-test",
          "--uam-base-url",
          serverUrl,
        ]),
        createVirtualDeps(),
      );
    const offlineVerify = await verifyWithManifest(manifestFile);
    expect(offlineVerify.exitCode).toBe(0);
    expect(requestLog.length).toBe(totalReqBeforeOffline);
    expect(
      (offlineVerify.payload as BatchVerificationManifest).allCleanReady,
    ).toBe(true);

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
        guides: [withGuideUrlParam("_anoAcademico", "2025"), ...otherGuides],
      },
      {
        name: "wrong-plan",
        guides: [withGuideUrlParam("_codigoPlan", "772"), ...otherGuides],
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
      const path = join(tempDir, `batch-${name}.json`);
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
      expect(requestLog.length, name).toBe(totalReqBeforeOffline);
    }

    // 4. Explicit refresh: unchanged guides create 0 duplicate captures; changed
    //    Spanish tab creates exactly 1 new capture version.
    const firstSpec = activeSpecs[0];
    if (!firstSpec) throw new Error("expected first spec");
    activeSpecs[0] = { ...firstSpec, contentsSuffix: "edición revisada" };
    const refreshRun = await executeUamPilotBatch(
      parseUamPilotBatchArgs([
        "run",
        "--academic-year",
        "2026-27",
        "--centre",
        "350",
        "--plan",
        "771",
        "--institution-id",
        uamInstitutionId,
        "--refresh",
        "--allow-local-test",
        "--uam-base-url",
        serverUrl,
      ]),
      createVirtualDeps(),
    );
    expect(refreshRun.exitCode).toBe(0);
    const refreshedGuides = (refreshRun.payload as BatchRunResult).verification
      .guides;
    const g20054 = refreshedGuides.find((g) => g.code === "20054");
    const g20055 = refreshedGuides.find((g) => g.code === "20055");
    expect(g20054?.captureCount).toBe(2); // Changed Spanish tab -> new capture version
    expect(g20055?.captureCount).toBe(1); // Unchanged Spanish tab -> AR-13 dedup, 0 duplicate captures
  });

  it("handles interruption (extract-only resume), transient 503 recovery, 404 absence, in_review quality, invalid mixed code, TDM reservation, and reviewed preservation", async () => {
    requestLog.length = 0;
    callCountsByCode.clear();

    activeSpecs = [
      {
        code: "20101",
        title: "INTERRUPCIÓN SOLO EXTRACCIÓN",
        courseYear: "1",
        credits: "6.0",
        period: "Primer semestre",
        groups: "711",
      },
      {
        code: "20102",
        title: "FALLO TRANSITORIO 503",
        courseYear: "1",
        credits: "6.0",
        period: "Primer semestre",
        groups: "711",
        behavior: "transient_503_once",
      },
      {
        code: "20103",
        title: "AUSENTE 404 INICIAL",
        courseYear: "2",
        credits: "6.0",
        period: "Segundo semestre",
        groups: "721",
        behavior: "unavailable_404_once",
      },
      {
        code: "20104",
        title: "SIN CONTENIDOS EN ORIGEN",
        courseYear: "2",
        credits: "6.0",
        period: "Segundo semestre",
        groups: "721",
        behavior: "missing_contents",
      },
      {
        code: "20105",
        title: "FICHA MEZCLADA CODIGO ERRONEO",
        courseYear: "3",
        credits: "6.0",
        period: "Primer semestre",
        groups: "731",
        behavior: "wrong_code",
      },
      {
        code: "20106",
        title: "RESERVADA TDM",
        courseYear: "3",
        credits: "6.0",
        period: "Primer semestre",
        groups: "731",
        behavior: "tdm_reserved",
      },
      {
        code: "20107",
        title: "YA REVISADA POR EQUIPO",
        courseYear: "4",
        credits: "6.0",
        period: "Primer semestre",
        groups: "741",
      },
    ];

    const sharedFiles = localFileStore(join(tempDir, "files-edge"));

    // Pre-create interrupted capture for 20101 (downloaded, NOT extracted yet)
    // and pre-reviewed capture for 20107 (rejected by team).
    const preUrl20101 = `${serverUrl}/look[conpub]MostrarPubGuiaDocAs?_anoAcademico=2026&_centroDesc=350&_codAsignatura=20101&_codigoCurso=1&_codigoPlan=771&_estudioDesc=2061&_numGrupos=711&entradaPublica=true&idiomaPais=es.ES&incomingStudent=N`;
    const preSource20101 = await registerSource({
      institutionId: uamInstitutionId,
      url: preUrl20101,
      kind: "html",
      connector: UAM_CONNECTOR_ID,
      minIntervalSeconds: UAM_MIN_INTERVAL_SECONDS,
      legalNoticeUrl: UAM_LEGAL_NOTICE_URL,
      allowPrivateAddresses: true,
    });
    const preFetchDeps = {
      ...createVirtualDeps(),
      files: sharedFiles,
    };
    const fetch20101 = await fetchRegisteredSourceWithConnector(
      preSource20101.id,
      preFetchDeps,
    );
    expect(fetch20101.outcome).toBe("downloaded");

    const preUrl20107 = `${serverUrl}/look[conpub]MostrarPubGuiaDocAs?_anoAcademico=2026&_centroDesc=350&_codAsignatura=20107&_codigoCurso=4&_codigoPlan=771&_estudioDesc=2061&_numGrupos=741&entradaPublica=true&idiomaPais=es.ES&incomingStudent=N`;
    const preSource20107 = await registerSource({
      institutionId: uamInstitutionId,
      url: preUrl20107,
      kind: "html",
      connector: UAM_CONNECTOR_ID,
      minIntervalSeconds: UAM_MIN_INTERVAL_SECONDS,
      legalNoticeUrl: UAM_LEGAL_NOTICE_URL,
      allowPrivateAddresses: true,
    });
    const fetch20107 = await fetchRegisteredSourceWithConnector(
      preSource20107.id,
      preFetchDeps,
    );
    const capture20107Id = fetch20107.captureId;
    expect(capture20107Id).toBeTruthy();
    if (!capture20107Id) throw new Error("expected captureId for 20107");
    const earlyReview = await recordCaptureReview({
      captureId: capture20107Id,
      decision: "rejected",
      notes: "Rechazada manualmente en prueba",
    });

    const post20101Before = requestLog.filter((r) => r.code === "20101").length;
    const post20107Before = requestLog.filter((r) => r.code === "20107").length;

    // Pass 1: run with recoveryPasses=0 so transient 503 stays failed first.
    const pass1 = await executeUamPilotBatch(
      parseUamPilotBatchArgs([
        "run",
        "--academic-year",
        "2026-27",
        "--centre",
        "350",
        "--plan",
        "771",
        "--institution-id",
        uamInstitutionId,
        "--recovery-passes",
        "0",
        "--allow-local-test",
        "--uam-base-url",
        serverUrl,
      ]),
      { ...createVirtualDeps(), files: sharedFiles },
    );

    expect(pass1.exitCode).toBe(2);
    const p1 = pass1.payload as BatchRunResult;

    // 20101 was resumed via extract-only with ZERO extra HTTP requests!
    const enq20101 = p1.enqueue.guides.find((g) => g.code === "20101");
    expect(enq20101?.outcome).toBe("extract_enqueued");
    expect(requestLog.filter((r) => r.code === "20101").length).toBe(
      post20101Before,
    );

    // 20107 remained reviewed and untouched with ZERO extra HTTP requests!
    const enq20107 = p1.enqueue.guides.find((g) => g.code === "20107");
    expect(enq20107?.outcome).toBe("already_reviewed");
    expect(requestLog.filter((r) => r.code === "20107").length).toBe(
      post20107Before,
    );

    // Inspect all 5 distinct batch statuses!
    const byCode = new Map(p1.verification.guides.map((g) => [g.code, g]));
    expect(byCode.get("20101")?.batchStatus).toBe("ready_for_review");
    expect(byCode.get("20102")?.batchStatus).toBe("absent"); // 503 failed
    expect(byCode.get("20103")?.batchStatus).toBe("absent"); // 404 unavailable
    expect(byCode.get("20104")?.batchStatus).toBe("in_review"); // needsReview=true, still in /equipo/revision
    expect(byCode.get("20104")?.review?.inReviewQueue).toBe(true);
    expect(byCode.get("20105")?.batchStatus).toBe("extraction_invalid"); // mixed subject code
    expect(p1.verification.duplicates.mismatchedExtractedCodes).toContain(
      "20105",
    );
    expect(byCode.get("20106")?.batchStatus).toBe("absent"); // TDM reserved
    expect(byCode.get("20107")?.batchStatus).toBe("reviewed"); // rejected by team

    // Pass 2: --retry-failed recovers ONLY 20102 (transient 503), does NOT
    // re-fetch 20101/20104/20107, does NOT retry 404 (20103), and blocks TDM (20106).
    const pass2 = await executeUamPilotBatch(
      parseUamPilotBatchArgs([
        "run",
        "--academic-year",
        "2026-27",
        "--centre",
        "350",
        "--plan",
        "771",
        "--institution-id",
        uamInstitutionId,
        "--retry-failed",
        "--recovery-passes",
        "0",
        "--allow-local-test",
        "--uam-base-url",
        serverUrl,
      ]),
      { ...createVirtualDeps(), files: sharedFiles },
    );
    const p2 = pass2.payload as BatchRunResult;
    const p2Enq = new Map(p2.enqueue.guides.map((g) => [g.code, g]));
    expect(p2Enq.get("20101")?.outcome).toBe("already_captured_and_extracted");
    expect(p2Enq.get("20102")?.outcome).toBe("enqueued");
    expect(p2Enq.get("20103")?.outcome).toBe("already_attempted");
    expect(p2Enq.get("20106")?.outcome).toBe("blocked_by_policy");
    expect(p2Enq.get("20107")?.outcome).toBe("already_reviewed");

    const p2Ver = new Map(p2.verification.guides.map((g) => [g.code, g]));
    expect(p2Ver.get("20102")?.batchStatus).toBe("ready_for_review");
    expect(p2Ver.get("20103")?.batchStatus).toBe("absent");

    // Pass 3: --retry-failed --retry-unavailable recovers 20103 (404 -> 200),
    // while TDM-reserved 20106 STILL stays blocked_by_policy!
    const manifestFile = join(tempDir, "batch-edge.json");
    const pass3 = await executeUamPilotBatch(
      parseUamPilotBatchArgs([
        "run",
        "--academic-year",
        "2026-27",
        "--centre",
        "350",
        "--plan",
        "771",
        "--institution-id",
        uamInstitutionId,
        "--retry-failed",
        "--retry-unavailable",
        "--recovery-passes",
        "0",
        "--manifest",
        manifestFile,
        "--allow-local-test",
        "--uam-base-url",
        serverUrl,
      ]),
      { ...createVirtualDeps(), files: sharedFiles },
    );
    const p3 = pass3.payload as BatchRunResult;
    const p3Enq = new Map(p3.enqueue.guides.map((g) => [g.code, g]));
    expect(p3Enq.get("20103")?.outcome).toBe("enqueued");
    expect(p3Enq.get("20106")?.outcome).toBe("blocked_by_policy");
    const p3Ver = new Map(p3.verification.guides.map((g) => [g.code, g]));
    expect(p3Ver.get("20103")?.batchStatus).toBe("ready_for_review");
    expect(
      (await listCapturesForSource(p3Ver.get("20101")?.sourceId ?? "")).length,
    ).toBe(1);

    expect(p3Ver.get("20107")).toMatchObject({
      batchStatus: "reviewed",
      extraction: null,
    });
    const controlCaptureId = p3Ver.get("20101")?.capture?.captureId;
    if (!controlCaptureId) throw new Error("expected captureId for 20101");
    await recordCaptureReview({
      captureId: controlCaptureId,
      decision: "rejected",
    });

    const requestsBeforeLateExtraction = requestLog.length;
    await enqueue(sourceExtractJob, { captureId: capture20107Id });
    await drain(
      createHandlers({ sourceExtract: { files: sharedFiles } }).filter(
        (handler) => handler.job.name === sourceExtractJob.name,
      ),
    );

    const lateSummary = join(tempDir, "batch-edge.md");
    const verified = await executeUamPilotBatch(
      parseUamPilotBatchArgs([
        "verify",
        "--institution-id",
        uamInstitutionId,
        "--manifest",
        manifestFile,
        "--summary-markdown",
        lateSummary,
        "--offline",
        "--allow-local-test",
        "--uam-base-url",
        serverUrl,
      ]),
      createVirtualDeps(),
    );
    const report = verified.payload as BatchVerificationManifest;
    expect(report.guides.find((g) => g.code === "20101")?.batchStatus).toBe(
      "reviewed",
    );
    const stale = report.guides.find((g) => g.code === "20107");
    expect(stale).toMatchObject({
      capture: { captureId: capture20107Id },
      review: {
        latestDecision: earlyReview.decision,
        decidedAt: earlyReview.decidedAt.toISOString(),
        inReviewQueue: false,
      },
    });
    expect(Date.parse(stale?.extraction?.extractedAt ?? "")).toBeGreaterThan(
      earlyReview.decidedAt.getTime(),
    );
    expect(
      (await listReviewQueue()).some((row) => row.id === capture20107Id),
    ).toBe(false);
    expect(requestLog).toHaveLength(requestsBeforeLateExtraction);
    expect(stale?.batchStatus).toBe("extraction_invalid");
    expect(stale?.blockingReasons).toContain("review_before_extraction");
    expect(report.counts.reviewed).toBe(1);
    const markdown = await readFile(lateSummary, "utf8");
    expect(markdown).toContain("review_before_extraction");
    expect(markdown).toContain("**1** revisadas");
  });

  it("reconciles configured SOURCE_SYNC_TARGETS across runs respecting maxNewFetchesPerRun and emitting PII-free verification logs", async () => {
    requestLog.length = 0;
    callCountsByCode.clear();

    activeSpecs = [
      {
        code: "20201",
        title: "PROGRAMACIÓN I",
        courseYear: "1",
        credits: "6.0",
        period: "Primer semestre",
        groups: "711",
      },
      {
        code: "20202",
        title: "ESTRUCTURAS DE DATOS",
        courseYear: "1",
        credits: "6.0",
        period: "Segundo semestre",
        groups: "712",
      },
      {
        code: "20203",
        title: "OPTIMIZACIÓN",
        courseYear: "2",
        credits: "6.0",
        period: "Primer semestre",
        groups: "721",
      },
    ];

    const files = localFileStore(join(tempDir, "files-sync-config"));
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
          recheckAfterDays: 30,
          retryFailed: true,
          retryUnavailable: false,
        },
      ]),
    );

    const runOneCycle = async () => {
      const deps = { ...createVirtualDeps(), files };
      const synced = await syncConfiguredSourceTargets(targets, {
        ...deps,
        log: captureLog,
        allowLocalTest: true,
        uamBaseUrl: serverUrl,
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
        uamBaseUrl: serverUrl,
      });
      if (!manifests.every((manifest) => "counts" in manifest))
        throw new Error("Expected only guide verification reports");
      return manifests;
    };

    // Cycle 1: capped at 2 new fetches, 1 deferred.
    const [m1] = await runOneCycle();
    expect(m1?.counts).toMatchObject({
      discovered: 3,
      captured: 2,
      extracted: 2,
      readyForReview: 2,
      absent: 1,
    });

    // Cycle 2: completes the remaining 1 guide without re-downloading the first 2.
    const [m2] = await runOneCycle();
    expect(m2?.allCleanReady).toBe(true);
    expect(m2?.counts).toMatchObject({
      discovered: 3,
      captured: 3,
      extracted: 3,
      readyForReview: 3,
      inReviewQueue: 3,
      absent: 0,
    });
    expect(requestLog.filter((r) => r.method === "POST")).toHaveLength(3);

    // Before 30 days nothing is asked for again.
    currentClockMs = Date.now() + 29 * DAY_MS;
    await runOneCycle();
    expect(requestLog.filter((r) => r.method === "POST")).toHaveLength(3);

    // Later the guides visited first go first, within the cap of the run. The
    // one that changed gets another capture and the reviewed one is kept.
    const visited = requestLog
      .filter((r) => r.method === "POST")
      .map((r) => r.code);
    const captures = async (code: string | null | undefined) => {
      const queue = await listReviewQueue();
      const sourceId = m2?.guides.find((g) => g.code === code)?.sourceId;
      if (!sourceId) throw new Error("source");
      const rows = await listCapturesForSource(sourceId);
      return rows.map(({ id }) => ({
        id,
        waiting: queue.some((row) => row.id === id),
      }));
    };
    const [reviewed] = await captures(visited[0]);
    if (!reviewed) throw new Error("capture");
    await recordCaptureReview({
      captureId: reviewed.id,
      decision: "rejected",
    });
    activeSpecs = activeSpecs.map((spec) =>
      spec.code === visited[0]
        ? { ...spec, contentsSuffix: "Tema nuevo: grafos dirigidos." }
        : { ...spec, behavior: "maintenance" as const },
    );
    currentClockMs = Date.now() + 31 * DAY_MS;
    const [m3] = await runOneCycle();
    expect(
      requestLog
        .filter((r) => r.method === "POST")
        .slice(3)
        .map((r) => r.code),
    ).toEqual(visited.slice(0, 2));
    expect(await captures(visited[0])).toEqual([
      { id: expect.any(String), waiting: true },
      { id: reviewed.id, waiting: false },
    ]);
    // A notice in place of the guide leaves the good reading as it was, and the
    // guide is asked for again when its turn comes.
    expect(await captures(visited[1])).toHaveLength(1);
    expect(m3?.counts).toMatchObject({ extracted: 3, readyForReview: 3 });
    expect(JSON.stringify(logs)).toContain('"lastVisitFailed":1');
    expect(JSON.stringify(logs)).toContain("GUIDE_TEXT_MISSING");
    const asked = () =>
      requestLog.filter((r) => r.method === "POST").map((r) => r.code);
    expect(asked()).toHaveLength(5);
    currentClockMs = Date.now() + 62 * DAY_MS;
    await runOneCycle();
    expect(asked().slice(5)).toEqual([visited[2], visited[0]]);
    // Visits are dated by the database, so here all of them are still due.
    await runOneCycle();
    expect(asked().slice(7)).toEqual([visited[1], visited[2]]);

    // Structured logs contain verification summary and zero PII.
    const serializedLogs = JSON.stringify(logs);
    expect(serializedLogs).toContain("sources.uam_batch.verified");
    expect(serializedLogs).toContain("sources.uam_batch.guide");
    expect(serializedLogs).not.toContain("Prof. Docente Ficticio");
    expect(serializedLogs).not.toContain("paginas-blancas");
  });
});
