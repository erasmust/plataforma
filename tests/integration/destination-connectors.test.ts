import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { closeDb } from "@ea/db";
import { getCaptureFileStore } from "@ea/files";
import { closeJobs, drain, enqueue } from "@ea/jobs";
import {
  AGH_CONNECTOR_ID,
  BERGEN_CONNECTOR_ID,
  BRNO_FIT_CONNECTOR_ID,
  discoverJonkopingGuides,
  fetchRegisteredSourceWithConnector,
  getLatestCaptureReview,
  getLatestExtractionForCapture,
  getReviewDetail,
  HostRateLimiter,
  JONKOPING_CONNECTOR_ID,
  JONKOPING_CREDIT_SYSTEM,
  LODZ_CONNECTOR_ID,
  listCapturesForSource,
  listFetchAttemptsForSource,
  listFragmentsForExtraction,
  listReviewQueue,
  PAZMANY_CONNECTOR_ID,
  POLIMI_CONNECTOR_ID,
  POLIMI_CREDIT_SYSTEM,
  POLIMI_NORMALIZER_VERSION,
  RobotsCache,
  registerSource,
  sourceExtractJob,
  sourceFetchJob,
  TU_DRESDEN_CONNECTOR_ID,
} from "@ea/sources";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHandlers } from "../../apps/worker/src/handlers.ts";
import { buildSyntheticPdf } from "../../packages/core/sources/src/extraction/test-pdf.ts";
import { buildPrivateCataloguePdf } from "../fixtures/private-course-cards.ts";
import { closeSql } from "./helpers.ts";

type RouteHandler = (req: IncomingMessage, res: ServerResponse) => void;

let serverUrl = "";
let closeServer: () => Promise<void>;
let filesDir = "";
const routes = new Map<string, RouteHandler>();
const seenRequests: {
  method: string | undefined;
  url: string;
  ifNoneMatch: string | undefined;
}[] = [];

beforeAll(async () => {
  filesDir = await mkdtemp(join(tmpdir(), "ea-dest-connectors-it-"));
  const server = createServer((req, res) => {
    const reqUrl = req.url ?? "/";
    seenRequests.push({
      method: req.method,
      url: reqUrl,
      ifNoneMatch: req.headers["if-none-match"],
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
  await rm(filesDir, { recursive: true, force: true });
  await closeJobs();
  await closeDb();
  await closeSql();
});

function virtualClock() {
  let clock = 5_000_000;
  const waited: number[] = [];
  const now = () => clock;
  const sleep = async (ms: number) => {
    waited.push(ms);
    clock += ms;
  };
  return {
    now,
    sleep,
    waited,
    rateLimiter: new HostRateLimiter({ now, sleep }),
    robotsCache: new RobotsCache({ now }),
  };
}

describe("Destination connectors FU-03..FU-10 and worker fetch/extract pipeline (I1-11)", () => {
  it("FU-09 PoliMi: blocks www4.ceda.polimi.it directly and on redirect, deduplicates daily footer dates (AR-13) and stores CFU exact", async () => {
    routes.clear();
    seenRequests.length = 0;

    routes.set("/robots.txt", (_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("User-agent: *\nCrawl-delay: 5\n");
    });

    routes.set("/polimi/legacy-redirect", (_req, res) => {
      res.writeHead(302, {
        location: "https://www4.ceda.polimi.it/schedaincarico/old.do",
      });
      res.end();
    });

    let schedaCalls = 0;
    let withCourseRow = true;
    routes.set("/polimi/scheda/054443", (_req, res) => {
      schedaCalls++;
      const footerDate = schedaCalls === 1 ? "30/11/2026" : "01/12/2026";
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body><main>
        <h1>SOFTWARE ENGINEERING 2</h1>
        <table>
          ${withCourseRow ? "<tr><th>Course</th><td>054443 - SOFTWARE<br>ENGINEERING 2</td></tr>" : "<tr><th>ID Code</th><td>054443</td></tr>"}
          <tr><th>Credits (CFU / ECTS)</th><td>5.0 / 5.00</td></tr>
          <tr><th>Period</th><td>1st semester</td></tr>
          <tr><th>Lecturers: Titolare (Co-titolari)</th><td><a href="/RicercaPerDocentiPublic.do?id=11">Prof. Hidden PoliMi</a></td></tr>
        </table>
        <h2>Expected learning outcomes</h2>
        <p>Design reliable distributed systems.</p>
        <h2>Topics</h2>
        <p>Architecture patterns, verification and automated testing.</p>
        <h2>Information in English to support internationalization</h2>
        <p>Course offered in English.</p>
        <p>Print date: ${footerDate}</p>
      </main><footer>${footerDate}</footer></body></html>`);
    });

    const files = getCaptureFileStore({
      FILES_DRIVER: "local",
      FILES_LOCAL_DIR: filesDir,
    });
    const clock = virtualClock();
    const sharedFetchOpts = {
      files,
      allowPrivateAddresses: true,
      rateLimiter: clock.rateLimiter,
      robotsCache: clock.robotsCache,
      now: clock.now,
      sleep: clock.sleep,
    };

    // 1. Direct blocked host -> fails closed with BLOCKED_HOST and zero outbound HTTP calls.
    const blockedDirectSrc = await registerSource({
      institutionId: randomUUID(),
      kind: "html",
      connector: POLIMI_CONNECTOR_ID,
      url: "https://www4.ceda.polimi.it/manifesti/legacy.do",
    });
    const directRes = await fetchRegisteredSourceWithConnector(
      blockedDirectSrc.id,
      sharedFetchOpts,
    );
    expect(directRes.outcome).toBe("failed");
    expect(directRes.attempts).toBe(0);
    const directAttempts = await listFetchAttemptsForSource(
      blockedDirectSrc.id,
    );
    expect(directAttempts[0]?.errorCode).toBe("BLOCKED_HOST");
    expect(seenRequests).toHaveLength(0);

    // 2. Redirect to www4.ceda.polimi.it -> aborts with BLOCKED_HOST before contacting it.
    const redirectSrc = await registerSource({
      institutionId: randomUUID(),
      kind: "html",
      connector: POLIMI_CONNECTOR_ID,
      url: `${serverUrl}/polimi/legacy-redirect`,
      allowPrivateAddresses: true,
    });
    const redirectRes = await fetchRegisteredSourceWithConnector(
      redirectSrc.id,
      sharedFetchOpts,
    );
    expect(redirectRes.outcome).toBe("failed");
    const redirectAttempts = await listFetchAttemptsForSource(redirectSrc.id);
    expect(redirectAttempts[0]?.errorCode).toBe("BLOCKED_HOST");

    // 3. Worker fetch + extract with daily footer date change -> 1 capture (AR-13), CFU exact, 0 PII.
    const schedaSrc = await registerSource({
      institutionId: randomUUID(),
      kind: "html",
      connector: POLIMI_CONNECTOR_ID,
      url: `${serverUrl}/polimi/scheda/054443`,
      allowPrivateAddresses: true,
    });

    const handlers = createHandlers({
      sourceFetch: sharedFetchOpts,
      sourceExtract: { files },
    });

    await enqueue(sourceFetchJob, { sourceId: schedaSrc.id });
    await drain(handlers, { pollIntervalMs: 25 });

    const firstCaptures = await listCapturesForSource(schedaSrc.id);
    expect(firstCaptures).toHaveLength(1);
    const firstCapture = firstCaptures[0];
    expect(firstCapture?.normalizerVersion).toBe(POLIMI_NORMALIZER_VERSION);

    // Second fetch on next day (different footer date) -> deduplicated by normalizedTextSha256!
    const secondFetch = await fetchRegisteredSourceWithConnector(
      schedaSrc.id,
      sharedFetchOpts,
    );
    expect(secondFetch.outcome).toBe("unchanged");
    expect(secondFetch.storedNewCapture).toBe(false);
    expect(secondFetch.captureId).toBe(firstCapture?.id);
    expect(schedaCalls).toBe(2);

    const extraction = await getLatestExtractionForCapture(
      firstCapture?.id ?? "",
    );
    expect(extraction).not.toBeNull();
    expect(extraction?.extractedFields.credits).toEqual({
      value: "5.0",
      system: POLIMI_CREDIT_SYSTEM,
      raw: "5.0 / 5.00",
    });
    expect(extraction?.extractedFields.languages).toEqual(["English"]);
    expect(extraction?.extractedFields.title).toBe("SOFTWARE ENGINEERING 2");
    expect(extraction?.qualityReport.needsReview).toBe(false);

    const fragments = await listFragmentsForExtraction(extraction?.id ?? "");
    expect(fragments.find((f) => f.field === "title")?.text).toBe(
      "SOFTWARE\nENGINEERING 2",
    );
    const joined = fragments.map((f) => f.text).join("\n");
    expect(joined).not.toContain("Hidden PoliMi");
    expect(joined).not.toContain("RicercaPerDocentiPublic.do");

    // The same H1 without a labelled title cannot supply evidence for a new version.
    withCourseRow = false;
    await enqueue(sourceFetchJob, { sourceId: schedaSrc.id });
    await drain(handlers, { pollIntervalMs: 25 });
    const captures = await listCapturesForSource(schedaSrc.id);
    expect(captures).toHaveLength(2);
    const headingOnly = captures.find((c) => c.id !== firstCapture?.id);
    const pending = await getLatestExtractionForCapture(headingOnly?.id ?? "");
    expect(pending?.extractedFields.code).toBe("054443");
    expect(pending?.extractedFields.credits).toEqual(
      extraction?.extractedFields.credits,
    );
    expect(pending?.extractedFields.languages).toEqual(["English"]);
    expect(pending?.extractedFields.title).toBeNull();
    expect(pending?.qualityReport.needsReview).toBe(true);
    expect(pending?.qualityReport.reasons).toContain("missing:title");
    const pendingFragments = await listFragmentsForExtraction(
      pending?.id ?? "",
    );
    expect(pendingFragments.some((f) => f.field === "title")).toBe(false);
    expect(pendingFragments.map((f) => f.text).join("\n")).not.toMatch(
      /Hidden PoliMi|RicercaPerDocentiPublic\.do/,
    );
  });

  it("FU-05 Bergen: enforces 10s interval floor and leverages ETag/304 Not Modified without duplicating captures", async () => {
    routes.clear();
    seenRequests.length = 0;

    routes.set("/robots.txt", (_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("User-agent: *\nAllow: /\n");
    });

    const etag = 'W/"uib-inf214-v1"';
    routes.set("/en/studies/courses/inf214", (req, res) => {
      if (req.headers["if-none-match"] === etag) {
        res.writeHead(304, { etag });
        res.end();
        return;
      }
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        etag,
      });
      res.end(`<html><body><main>
        <h1>Concurrent Programming</h1>
        <dl>
          <dt>Course code</dt><dd>INF214</dd>
          <dt>ECTS credits</dt><dd>10</dd>
          <dt>Teaching language</dt><dd>English</dd>
        </dl>
        <h2>Objectives and Content</h2>
        <p>Synchronization primitives, memory models and message passing.</p>
        <h2>Course Coordinator</h2>
        <p>Prof. Hidden Bergen</p>
      </main></body></html>`);
    });

    const files = getCaptureFileStore({
      FILES_DRIVER: "local",
      FILES_LOCAL_DIR: filesDir,
    });
    const clock = virtualClock();
    const src = await registerSource({
      institutionId: randomUUID(),
      kind: "html",
      connector: BERGEN_CONNECTOR_ID,
      url: `${serverUrl}/en/studies/courses/inf214`,
      minIntervalSeconds: 5, // Lower than FU-05 floor -> connector must enforce 10s.
      allowPrivateAddresses: true,
    });

    const fetchOpts = {
      files,
      allowPrivateAddresses: true,
      rateLimiter: clock.rateLimiter,
      robotsCache: clock.robotsCache,
      now: clock.now,
      sleep: clock.sleep,
    };

    const first = await fetchRegisteredSourceWithConnector(src.id, fetchOpts);
    expect(first.outcome).toBe("downloaded");
    expect(first.storedNewCapture).toBe(true);

    const second = await fetchRegisteredSourceWithConnector(src.id, fetchOpts);
    expect(second.outcome).toBe("not_modified");
    expect(second.httpStatus).toBe(304);
    expect(second.storedNewCapture).toBe(false);
    expect(clock.waited.some((ms) => ms >= 10_000)).toBe(true);
    expect(seenRequests.some((r) => r.ifNoneMatch === etag)).toBe(true);
  });

  it("FU-05 Bergen: runs pinned-semester captures through worker handlers, routes conditional language and unavailable 2027H stubs to in_review, and strips PII", async () => {
    routes.clear();
    seenRequests.length = 0;

    routes.set("/robots.txt", (_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("User-agent: *\nAllow: /\n");
    });

    routes.set("/en/studies/courses/syn214", (req, res) => {
      const reqUrl = new URL(req.url ?? "/", serverUrl);
      const sem = reqUrl.searchParams.get("start_semester");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      if (sem === "2027H") {
        res.end(`<html><body><main>
          <h1>Concurrent Programming (Synthetic)</h1>
          <div role="status">No course description available for this semester.</div>
          <dl class="course-summary">
            <div><dt>Course code</dt><dd>SYN214</dd></div>
            <div><dt>ECTS credits</dt><dd>10</dd></div>
            <div><dt>Teaching semesters</dt><dd>Autumn</dd></div>
            <div><dt>Teaching language</dt><dd>English</dd></div>
          </dl>
        </main></body></html>`);
        return;
      }
      res.end(`<html><body><main>
        <h1>Concurrent Programming (Synthetic)</h1>
        <dl class="course-summary">
          <div><dt>Course code</dt><dd>SYN214</dd></div>
          <div><dt>ECTS credits</dt><dd>10</dd></div>
          <div><dt>Teaching semesters</dt><dd>Autumn</dd></div>
          <div><dt>Teaching language</dt><dd>English</dd></div>
        </dl>
        <h2>Objectives and Content</h2>
        <p>Processes, threads, locks, actors and memory models.</p>
        <h2>Learning Outcomes</h2>
        <p>Analyze safety and liveness in concurrent software.</p>
        <h2>Course Coordinator</h2>
        <p>Prof. Hidden Bergen Synthetic</p>
        <h2>Course Administrator</h2>
        <p>https://www.uib.no/nb/personer/hidden.bergen</p>
      </main></body></html>`);
    });

    routes.set("/en/studies/courses/syn113", (_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<html><body><main>
        <h1>Operating Systems (Synthetic)</h1>
        <dl class="course-summary">
          <div><dt>Course code</dt><dd>SYN113</dd></div>
          <div><dt>ECTS credits</dt><dd>10</dd></div>
          <div><dt>Teaching semesters</dt><dd>Autumn</dd></div>
          <div><dt>Teaching language</dt><dd>Norwegian,except autumn semester 2026 English will be teaching language</dd></div>
        </dl>
        <h2>Objectives and Content</h2>
        <p>Processes, scheduling, virtual memory and file systems.</p>
        <h2>Learning Outcomes</h2>
        <p>Explain kernel abstractions and isolation guarantees.</p>
      </main></body></html>`);
    });

    const files = getCaptureFileStore({
      FILES_DRIVER: "local",
      FILES_LOCAL_DIR: filesDir,
    });
    const clock = virtualClock();
    const institutionId = randomUUID();

    const okSrc = await registerSource({
      institutionId,
      kind: "html",
      connector: BERGEN_CONNECTOR_ID,
      url: `${serverUrl}/en/studies/courses/syn214?start_semester=2026H`,
      minIntervalSeconds: 10,
      allowPrivateAddresses: true,
    });
    const condLangSrc = await registerSource({
      institutionId,
      kind: "html",
      connector: BERGEN_CONNECTOR_ID,
      url: `${serverUrl}/en/studies/courses/syn113?start_semester=2026H`,
      minIntervalSeconds: 10,
      allowPrivateAddresses: true,
    });
    const futureStubSrc = await registerSource({
      institutionId,
      kind: "html",
      connector: BERGEN_CONNECTOR_ID,
      url: `${serverUrl}/en/studies/courses/syn214?start_semester=2027H`,
      minIntervalSeconds: 10,
      allowPrivateAddresses: true,
    });

    await enqueue(sourceFetchJob, { sourceId: okSrc.id });
    await enqueue(sourceFetchJob, { sourceId: condLangSrc.id });
    await enqueue(sourceFetchJob, { sourceId: futureStubSrc.id });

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
    });
    const drained = await drain(handlers);
    expect(drained.failed).toBe(0);
    expect(drained.completed).toBeGreaterThanOrEqual(6);

    const [okCap] = await listCapturesForSource(okSrc.id);
    const [condCap] = await listCapturesForSource(condLangSrc.id);
    const [stubCap] = await listCapturesForSource(futureStubSrc.id);
    if (!okCap || !condCap || !stubCap) {
      throw new Error("Expected all three synthetic Bergen captures to exist");
    }

    const okExt = await getLatestExtractionForCapture(okCap.id);
    if (!okExt) throw new Error("Expected extraction for okCap");
    const okFrags = await listFragmentsForExtraction(okExt.id);
    expect(okExt.extractedFields.code).toBe("SYN214");
    expect(okExt.extractedFields.credits).toEqual({
      value: "10",
      system: "ECTS",
      raw: "10",
    });
    expect(okExt.extractedFields.languages).toEqual(["English"]);
    expect(okExt.qualityReport.needsReview).toBe(false);
    expect(okFrags.map((f) => f.text).join("\n")).not.toContain(
      "Hidden Bergen Synthetic",
    );
    expect(okFrags.map((f) => f.text).join("\n")).not.toContain(
      "hidden.bergen",
    );

    const condExt = await getLatestExtractionForCapture(condCap.id);
    if (!condExt) throw new Error("Expected extraction for condCap");
    const condFrags = await listFragmentsForExtraction(condExt.id);
    const condReview = await getLatestCaptureReview(condCap.id);
    expect(condExt.extractedFields.languages).toEqual([]);
    expect(condExt.qualityReport.needsReview).toBe(true);
    expect(condExt.qualityReport.reasons).toContain(
      "doubtful:languages:conditional_language",
    );
    expect(condFrags.find((f) => f.field === "languages")?.text).toBe(
      "Norwegian,except autumn semester 2026 English will be teaching language",
    );
    expect(condReview?.decision).toBe("in_review");

    const stubExt = await getLatestExtractionForCapture(stubCap.id);
    if (!stubExt) throw new Error("Expected extraction for stubCap");
    const stubReview = await getLatestCaptureReview(stubCap.id);
    expect(stubExt.qualityReport.needsReview).toBe(true);
    expect(stubExt.qualityReport.missingFields).toContain("contents");
    expect(stubReview?.decision).toBe("in_review");

    const queue = await listReviewQueue();
    const queueIds = new Set(queue.map((q) => q.id));
    expect(queueIds.has(okCap.id)).toBe(true);
    expect(queueIds.has(condCap.id)).toBe(true);
    expect(queueIds.has(stubCap.id)).toBe(true);
  });

  it("FU-04 Jonkoping (soft-404 robots + hp) and FU-06 Pazmany (1-4 & NA. -> in_review) run cleanly through worker handlers", async () => {
    routes.clear();
    seenRequests.length = 0;

    // Soft-404 robots.txt (302 -> /NotFound returning HTTP 200 HTML, like syllabus.ju.se).
    routes.set("/robots.txt", (_req, res) => {
      res.writeHead(302, { location: "/NotFound" });
      res.end();
    });
    routes.set("/NotFound", (_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<html><body><h1>Page not found</h1></body></html>");
    });

    const sitemapGz = gzipSync(
      Buffer.from(
        `<urlset><url><loc>${serverUrl}/en/education/programme-courses/ds-2026</loc></url></urlset>`,
        "utf8",
      ),
    );
    routes.set("/sitemap1.xml.gz", (_req, res) => {
      res.writeHead(200, { "content-type": "application/gzip" });
      res.end(sitemapGz);
    });
    routes.set("/en/education/programme-courses/ds-2026", (_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<html><body>
        <dl><dt>School</dt><dd>School of Engineering</dd><dt>Period</dt><dd>Autumn 2026</dd></dl>
        <a href="${serverUrl}/Syllabus/CourseOccasion/11111111-2222-3333-4444-555555555555?lang=en">Syllabus</a>
        <div class="course-responsible"><h3>Course responsible</h3><p>Prof. Hidden JU</p></div>
      </body></html>`);
    });
    routes.set(
      "/Syllabus/CourseOccasion/11111111-2222-3333-4444-555555555555",
      (_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(`<html><body><main>
          <h1>Data Science</h1>
          <dl>
            <dt>Course Code</dt><dd>TDSR22</dd>
            <dt>Credits</dt><dd>7.5 credits</dd>
          </dl>
          <h2>Content</h2>
          <p>Statistical inference and reproducible pipelines.</p>
          <h2>Type of instruction</h2>
          <p>Language of instruction is in English.</p>
        </main></body></html>`);
      },
    );

    const pazmanyDoubtfulPdf = buildSyntheticPdf({
      author: "Hidden Pazmany Author",
      pages: [
        [
          "SUBJECT NAME: Elective Project",
          "SUBJECT CODE: P-ITSZT-0042",
          "SEMESTER: SPRING",
          "ECTS CREDIT VALUE: 1-4 CREDITS",
          "LECTURER: Dr. Hidden Pazmany",
          "COURSE DESCRIPTION: NA.",
        ],
      ],
    });
    routes.set("/pazmany/catalogue.pdf", (_req, res) => {
      res.writeHead(200, { "content-type": "application/pdf" });
      res.end(Buffer.from(pazmanyDoubtfulPdf));
    });

    const files = getCaptureFileStore({
      FILES_DRIVER: "local",
      FILES_LOCAL_DIR: filesDir,
    });
    const clock = virtualClock();
    const fetchOpts = {
      files,
      allowPrivateAddresses: true,
      rateLimiter: clock.rateLimiter,
      robotsCache: clock.robotsCache,
      now: clock.now,
      sleep: clock.sleep,
    };

    const discovery = await discoverJonkopingGuides({
      sitemapUrl: `${serverUrl}/sitemap1.xml.gz`,
      schoolFilter: "School of Engineering",
      allowPrivateAddresses: true,
      rateLimiter: clock.rateLimiter,
      robotsCache: clock.robotsCache,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(discovery.outcome).toBe("ok");
    if (discovery.outcome !== "ok")
      throw new Error("unexpected discovery fail");
    expect(discovery.editions).toHaveLength(1);
    expect(discovery.droppedPiiBlocks).toBeGreaterThanOrEqual(1);

    const juSrc = await registerSource({
      institutionId: randomUUID(),
      kind: "html",
      connector: JONKOPING_CONNECTOR_ID,
      url: discovery.editions[0]?.syllabusUrl ?? "",
      allowPrivateAddresses: true,
    });
    const pazmanySrc = await registerSource({
      institutionId: randomUUID(),
      kind: "pdf",
      connector: PAZMANY_CONNECTOR_ID,
      url: `${serverUrl}/pazmany/catalogue.pdf`,
      allowPrivateAddresses: true,
    });

    const handlers = createHandlers({
      sourceFetch: fetchOpts,
      sourceExtract: { files },
    });

    await enqueue(sourceFetchJob, { sourceId: juSrc.id });
    await enqueue(sourceFetchJob, { sourceId: pazmanySrc.id });
    await drain(handlers, { pollIntervalMs: 25 });

    const juCaps = await listCapturesForSource(juSrc.id);
    const juExt = await getLatestExtractionForCapture(juCaps[0]?.id ?? "");
    expect(juExt?.extractedFields.credits).toEqual({
      value: "7.5",
      system: JONKOPING_CREDIT_SYSTEM,
      raw: "7.5 credits",
    });
    expect(juExt?.qualityReport.needsReview).toBe(false);

    const pazCaps = await listCapturesForSource(pazmanySrc.id);
    const pazCapId = pazCaps[0]?.id ?? "";
    const pazExt = await getLatestExtractionForCapture(pazCapId);
    expect(pazExt?.qualityReport.needsReview).toBe(true);
    expect(pazExt?.extractedFields.credits).toBeNull();
    expect(pazExt?.extractedFields.contents).toBeNull();
    expect(pazExt?.piiRemovedCount).toBeGreaterThanOrEqual(2);
    const pazReview = await getLatestCaptureReview(pazCapId);
    expect(pazReview?.decision).toBe("in_review");
  });

  it("FU-06 chains a single local PDF download to independently readable private evidence", async () => {
    routes.clear();
    routes.set("/robots.txt", (_req, res) =>
      res.end("User-agent: *\nAllow: /"),
    );
    routes.set("/annual.pdf", (_req, res) => {
      res.writeHead(200, { "content-type": "application/pdf" });
      res.end(Buffer.from(buildPrivateCataloguePdf()));
    });
    const files = getCaptureFileStore({
      FILES_DRIVER: "local",
      FILES_LOCAL_DIR: filesDir,
    });
    const source = await registerSource({
      institutionId: randomUUID(),
      connector: PAZMANY_CONNECTOR_ID,
      url: `${serverUrl}/annual.pdf`,
      kind: "pdf",
      allowPrivateAddresses: true,
    });
    const handlers = createHandlers({
      sourceFetch: { files, allowPrivateAddresses: true, ...virtualClock() },
      sourceExtract: { files },
    });
    await enqueue(sourceFetchJob, { sourceId: source.id });
    await drain(handlers, { pollIntervalMs: 25 });
    const captures = await listCapturesForSource(source.id);
    expect(captures).toHaveLength(1);
    const id = captures[0]?.id ?? "";
    expect((await getReviewDetail(id))?.cards.map((c) => c.code)).toEqual([
      "X-SYN-A",
      "X-SYN-B",
    ]);
    expect((await getReviewDetail(id, "X-SYN-A"))?.card?.quotes).toContainEqual(
      { field: "contents", page: 14, text: "Contenido exclusivo alfa." },
    );
    expect((await getLatestCaptureReview(id))?.decision).toBe("in_review");
  });

  it("FU-03 Brno, FU-07 AGH, FU-08 TU Dresden and FU-10 Lodz execute cleanly through worker fetch + extract", async () => {
    routes.clear();

    routes.set("/robots.txt", (_req, res) => {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not Found");
    });

    routes.set("/brno/268338/.en", (_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<html><body><main>
        <h1>Algorithms</h1>
        <table>
          <tr><th>Abbreviation</th><td>IALe</td></tr>
          <tr><th>Credits</th><td>5 credits</td></tr>
          <tr><th>Language of instruction</th><td>English</td></tr>
          <tr><th>Course Guarantor</th><td>Prof. Hidden Brno</td></tr>
        </table>
        <h2>Syllabus</h2><p>Sorting and graph algorithms.</p>
        <h2>Schedule</h2><table><tr><th>Info</th></tr><tr><td>HiddenScheduleSurname</td></tr></table>
      </main></body></html>`);
    });

    routes.set("/agh/doc.html", (_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<html><body><main>
        <h1>Distributed Systems</h1>
        <table>
          <tr><td>Course code</td><td>ECSCS.Ii1.07037.22</td></tr>
          <tr><td>Number of ECTS credits</td><td>5</td></tr>
          <tr><td>Lecture languages</td><td>English</td></tr>
          <tr><td>Course coordinator</td><td>Dr. Hidden Agh</td></tr>
        </table>
        <h2>Program content</h2><p>Consensus and distributed transactions.</p>
      </main></body></html>`);
    });

    routes.set("/lodz/doc.html", (_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<html><body><main>
        <h1>Software Engineering</h1>
        <table>
          <tr><td>Course code</td><td>S02-CSC-1SO-00036-00</td></tr>
          <tr><td>Total ECTS points</td><td>6</td></tr>
          <tr><td>Language of instruction</td><td>English</td></tr>
          <tr><td>Course instructor(s)</td><td>Mgr. Hidden Lodz</td></tr>
        </table>
        <h2>Course contents</h2><p>Architecture, verification and testing.</p>
      </main></body></html>`);
    });

    const tudPdf = buildSyntheticPdf({
      author: "Hidden TUD Author",
      pages: [
        [
          "Only the german version of the module description as part of the study regulations is legally binding.",
          "Module number: INF-25-Ba-ST",
          "Module name: Software Technology",
          "Responsible lecturer: Prof. Hidden TUD, hidden@tu-dresden.test",
          "Language: GER / ENG",
          "Credit points and grades: 6 credit points",
          "Content",
          "Object-oriented design, patterns and modular testing.",
        ],
      ],
    });
    routes.set("/tud/INF-25-Ba-ST.pdf", (_req, res) => {
      res.writeHead(200, { "content-type": "application/pdf" });
      res.end(Buffer.from(tudPdf));
    });

    const files = getCaptureFileStore({
      FILES_DRIVER: "local",
      FILES_LOCAL_DIR: filesDir,
    });
    const clock = virtualClock();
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
    });

    const sources = await Promise.all([
      registerSource({
        institutionId: randomUUID(),
        kind: "html",
        connector: BRNO_FIT_CONNECTOR_ID,
        url: `${serverUrl}/brno/268338/.en`,
        allowPrivateAddresses: true,
      }),
      registerSource({
        institutionId: randomUUID(),
        kind: "html",
        connector: AGH_CONNECTOR_ID,
        url: `${serverUrl}/agh/doc.html`,
        allowPrivateAddresses: true,
      }),
      registerSource({
        institutionId: randomUUID(),
        kind: "html",
        connector: LODZ_CONNECTOR_ID,
        url: `${serverUrl}/lodz/doc.html`,
        allowPrivateAddresses: true,
      }),
      registerSource({
        institutionId: randomUUID(),
        kind: "pdf",
        connector: TU_DRESDEN_CONNECTOR_ID,
        url: `${serverUrl}/tud/INF-25-Ba-ST.pdf`,
        allowPrivateAddresses: true,
      }),
    ]);

    for (const s of sources) {
      await enqueue(sourceFetchJob, { sourceId: s.id });
    }
    await drain(handlers, { pollIntervalMs: 25 });

    // Re-running sourceExtractJob on one capture is idempotent (reused).
    const tudCaps = await listCapturesForSource(sources[3]?.id ?? "");
    await enqueue(sourceExtractJob, { captureId: tudCaps[0]?.id ?? "" });
    await drain(handlers, { pollIntervalMs: 25 });

    for (const s of sources) {
      const caps = await listCapturesForSource(s.id);
      expect(caps).toHaveLength(1);
      const ext = await getLatestExtractionForCapture(caps[0]?.id ?? "");
      expect(ext).not.toBeNull();
      expect(ext?.qualityReport.needsReview).toBe(false);
      const frags = await listFragmentsForExtraction(ext?.id ?? "");
      const joined = frags.map((f) => f.text).join("\n");
      expect(joined).not.toContain("Hidden");
    }

    const tudExt = await getLatestExtractionForCapture(tudCaps[0]?.id ?? "");
    expect(tudExt?.extractedFields.languages).toEqual(["GER", "ENG"]);
    expect(tudExt?.extractedFields.credits).toEqual({
      value: "6",
      system: "CP",
      raw: "6 credit points",
    });
  });
});
