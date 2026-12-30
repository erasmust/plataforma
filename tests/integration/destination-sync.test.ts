import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "@ea/db";
import { localFileStore } from "@ea/files";
import { closeJobs, drain } from "@ea/jobs";
import {
  AGH_CONNECTOR_ID,
  BERGEN_CONNECTOR_ID,
  HostRateLimiter,
  RobotsCache,
  sourceExtractJob,
  sourceFetchJob,
} from "@ea/sources";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type DestinationSourceSyncTarget,
  isDestinationTarget,
} from "../../apps/worker/src/destination-sync.ts";
import { createHandlers } from "../../apps/worker/src/handlers.ts";
import type { LogFields } from "../../apps/worker/src/log.ts";
import {
  type DestinationVerificationManifest,
  parseSourceSyncTargets,
  syncConfiguredSourceTargets,
  verifyConfiguredSourceTargets,
} from "../../apps/worker/src/source-sync.ts";
import { closeSql, sql } from "./helpers.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Time that a fictitious server takes to answer. */
const RESPONSE_MS = 1_000;

type Behavior = "ok" | "changed" | "unavailable" | "broken";
type Portal = {
  connector: DestinationSourceSyncTarget["connector"];
  url: string;
  robots: "missing" | "disallowed" | "broken";
  behaviors: Map<string, Behavior>;
  requests: { path: string; atMs: number }[];
  close: () => Promise<void>;
};

let clockMs = Date.now();
let tempDir = "";
let bergen: Portal;
let agh: Portal;
const institutionIds: string[] = [];
const logs: { message: string; fields?: LogFields }[] = [];

/** AGH addresses carry a document identifier, so the page needs its code. */
const aghCodes = new Map<string, string>();

function guideHtml(portal: Portal, id: string): string {
  const extra =
    portal.behaviors.get(id) === "changed"
      ? " New topic: directed graphs."
      : "";
  return portal.connector === BERGEN_CONNECTOR_ID
    ? `<main><h1>Synthetic guide ${id}</h1>
        <dl><dt>Course code</dt><dd>${id}</dd><dt>ECTS credits</dt><dd>10</dd>
        <dt>Teaching semester</dt><dd>Autumn</dd>
        <dt>Teaching language</dt><dd>English</dd></dl>
        <h2>Objectives and Content</h2><p>Search algorithms.${extra}</p>
        <h2>Learning Outcomes</h2><p>Compare algorithms.</p>
        <h2>Course Coordinator</h2><p>Persona Ficticia</p></main>`
    : `<html><body><main><h1>Synthetic guide ${id}</h1>
        <p>Course code: ${aghCodes.get(id)}</p>
        <p>Lecture languages: English</p><p>Period: Winter semester</p><table><tr><td>
        <div class="row_header">Number of ECTS credits</div><div>5</div></td></tr></table>
        <h2>Program content</h2><p>Graph traversal.${extra}</p>
        <h2>Course's learning outcomes</h2><p>Compare algorithms.</p>
        <h2>Course coordinator</h2><p>Persona Ficticia</p></main></body></html>`;
}

async function startPortal(connector: Portal["connector"]): Promise<Portal> {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
    portal.requests.push({ path: pathname, atMs: clockMs });
    clockMs += RESPONSE_MS;
    const send = (status: number, type: string, body: string) => {
      response.writeHead(status, { "content-type": type });
      response.end(body);
    };
    if (pathname === "/robots.txt") {
      if (portal.robots === "disallowed")
        return send(200, "text/plain", "User-agent: *\nDisallow: /");
      return send(portal.robots === "broken" ? 500 : 404, "text/plain", "");
    }
    const last = pathname.split("/").at(-1) ?? "";
    const id =
      connector === BERGEN_CONNECTOR_ID
        ? last.toUpperCase()
        : last.replace(/\.html$/, "");
    const behavior = portal.behaviors.get(id);
    if (behavior === "unavailable") return send(404, "text/plain", "");
    if (behavior === "broken") return send(503, "text/plain", "");
    return send(200, "text/html; charset=utf-8", guideHtml(portal, id));
  });
  const portal: Portal = {
    connector,
    url: "",
    robots: "missing",
    behaviors: new Map(),
    requests: [],
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  portal.url = `http://127.0.0.1:${port}`;
  return portal;
}

/** Like the one in production, it waits the whole interval before each request. */
class VirtualRateLimiter extends HostRateLimiter {
  override async request<T>(
    _host: string,
    minIntervalMs: number,
    send: () => Promise<T>,
  ): Promise<T> {
    clockMs += minIntervalMs;
    return send();
  }
}

const target = (
  connector: Portal["connector"],
  courses: Record<string, string>,
  options: object = {},
) => ({
  connector,
  academicYear: "2026-27",
  erasmusCode:
    connector === BERGEN_CONNECTOR_ID ? "N FICTICIA01" : "PL FICTICIA02",
  courses,
  ...options,
});

/** One night of the worker: every target on its own, one queue, one summary. */
async function night(targets: object[]) {
  const startedAt = clockMs;
  const seen = [bergen.requests.length, agh.requests.length];
  const now = () => clockMs;
  const sleep = async (ms: number) => {
    clockMs += ms;
  };
  const files = localFileStore(join(tempDir, "files"));
  const deps = {
    now,
    sleep,
    rateLimiter: new VirtualRateLimiter({ now, sleep }),
    robotsCache: new RobotsCache({ now }),
    allowPrivateAddresses: true,
  };
  const log = (_level: string, message: string, fields?: LogFields) => {
    logs.push({ message, fields });
  };
  const synced = await syncConfiguredSourceTargets(
    parseSourceSyncTargets(JSON.stringify(targets)),
    {
      ...deps,
      log,
      allowLocalTest: true,
      destinationBaseUrls: {
        [BERGEN_CONNECTOR_ID]: `${bergen.url}/en/studies/courses`,
        [AGH_CONNECTOR_ID]: agh.url,
      },
    },
  );
  await drain(
    createHandlers({
      sourceFetch: { ...deps, files },
      sourceExtract: { files },
    }).filter(({ job }) =>
      [sourceFetchJob.name, sourceExtractJob.name].includes(job.name),
    ),
  );
  const manifests = (await verifyConfiguredSourceTargets(synced, {
    now,
    log,
  })) as DestinationVerificationManifest[];
  return {
    manifests,
    planned: synced.map(({ counts }: { counts?: unknown }) => counts),
    seconds: (clockMs - startedAt) / 1000,
    asked: [bergen, agh].map((portal, index) =>
      portal.requests
        .slice(seen[index])
        .map(({ path }) => path)
        .filter((path) => path !== "/robots.txt"),
    ),
  };
}

function expectCadence(portal: Portal, minMs: number) {
  for (const [index, { atMs }] of portal.requests.entries()) {
    const previous = portal.requests[index - 1];
    if (previous) expect(atMs - previous.atMs).toBeGreaterThanOrEqual(minMs);
  }
}

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "ea-destination-sync-it-"));
  bergen = await startPortal(BERGEN_CONNECTOR_ID);
  agh = await startPortal(AGH_CONNECTOR_ID);
  for (const [erasmusCode, website] of [
    ["N FICTICIA01", "https://www.uib.no/en"],
    ["PL FICTICIA02", "https://www.agh.edu.pl"],
    ["ES FICTICIA03", "https://www.example.test"],
  ]) {
    const id = randomUUID();
    institutionIds.push(id);
    await sql().query(
      `INSERT INTO institutions.institution (id, code, erasmus_code, name, country, website, source_url, source_quote)
       VALUES ($1, $2, $3, $4, 'País ficticio', $5, $5, $4)`,
      [id, `IT-${id}`, erasmusCode, `Universidad ficticia ${id}`, website],
    );
  }
});

beforeEach(async () => {
  await sql().query("DELETE FROM jobs.job WHERE name LIKE 'sources.%'");
  clockMs = Date.now();
  logs.length = 0;
  for (const portal of [bergen, agh]) {
    portal.robots = "missing";
    portal.behaviors.clear();
    portal.requests.length = 0;
  }
});

afterAll(async () => {
  await bergen.close();
  await agh.close();
  await rm(tempDir, { recursive: true, force: true });
  await closeJobs();
  await closeDb();
  await closeSql();
});

describe("destinations in SOURCE_SYNC_TARGETS (FU-05, FU-07)", () => {
  it("adds, resumes and rechecks the guides without publishing any", async () => {
    const targets = [
      target(
        BERGEN_CONNECTOR_ID,
        { ALTA1: "2026H", ALTA2: "2027V", ALTA3: "2026H" },
        { maxNewFetchesPerRun: 2, recheckAfterDays: 30 },
      ),
    ];
    bergen.behaviors.set("ALTA3", "unavailable");

    const first = await night(targets);
    expect(first.asked[0]).toHaveLength(2);
    expect(first.planned).toMatchObject([
      { enqueuedFetch: 2, deferredByLimit: 1 },
    ]);
    expect(first.manifests[0]?.counts).toMatchObject({
      discovered: 3,
      readyForReview: 2,
      inReviewQueue: 2,
      absent: 1,
    });

    // The rest comes the next night. A withdrawn guide is not asked for again.
    const second = await night(targets);
    expect(second.asked[0]).toEqual(["/en/studies/courses/alta3"]);
    expect(second.manifests[0]?.guides[2]?.lastAttempt).toMatchObject({
      outcome: "unavailable",
      httpStatus: 404,
    });
    expect((await night(targets)).asked[0]).toEqual([]);

    // After the term, only a guide that changed leaves another capture.
    bergen.behaviors.set("ALTA1", "changed");
    clockMs = Date.now() + 31 * DAY_MS;
    const later = await night(targets);
    expect(later.asked[0]).toEqual([
      "/en/studies/courses/alta1",
      "/en/studies/courses/alta2",
    ]);
    expect(
      later.manifests[0]?.guides.map((guide) => [
        guide.captureCount,
        guide.lastAttempt?.outcome,
        guide.review?.latestDecision,
      ]),
    ).toEqual([
      [2, "downloaded", "pending"],
      [1, "unchanged", "pending"],
      [1, "unavailable", undefined],
    ]);

    const decisions = await sql().query(
      `SELECT 1 FROM sources.capture_review r
       JOIN sources.capture c ON c.id = r.capture_id
       JOIN sources.source s ON s.id = c.source_id
       WHERE s.institution_id = ANY($1)`,
      [institutionIds],
    );
    expect(decisions.rowCount).toBe(0);
    // Origin guides, with priority 0, go first in the same queue.
    const priorities = await sql().query(
      "SELECT DISTINCT priority FROM jobs.job WHERE name = $1",
      [sourceFetchJob.name],
    );
    expect(priorities.rows).toEqual([{ priority: -1 }]);
    const written = JSON.stringify(logs);
    expect(written).toContain("sources.destination_batch.sync_planned");
    expect(written).toContain("sources.destination_batch.verified");
    expect(written).toContain("sources.destination_batch.guide");
    expect(written).not.toContain("Persona Ficticia");
  });

  it("does not ask for a guide when robots.txt blocks it or cannot be read", async () => {
    bergen.robots = "disallowed";
    agh.robots = "broken";
    const id = randomUUID();
    aghCodes.set(id, "FIC.ROBOTS.26");
    const targets = [
      target(BERGEN_CONNECTOR_ID, { ROBOTS1: "2026H", ROBOTS2: "2026H" }),
      target(AGH_CONNECTOR_ID, { "FIC.ROBOTS.26": id }),
    ];
    const { asked, manifests } = await night(targets);
    expect(asked).toEqual([[], []]);
    expect(
      manifests.map(({ guides }) => guides[0]?.lastAttempt?.outcome),
    ).toEqual(["robots_disallowed", "failed"]);

    // A block is final. A robots.txt that failed is read again.
    agh.robots = "missing";
    const next = await night(targets);
    expect(next.asked).toEqual([[], [`/en/document/${id}.html`]]);
    expect(next.planned[0]).toMatchObject({ blockedByPolicy: 2 });
  });

  it("completes one destination while the server of the other fails", async () => {
    const id = randomUUID();
    aghCodes.set(id, "FIC.AISLADO.26");
    bergen.behaviors.set("FALLO1", "broken");
    const targets = [
      target(BERGEN_CONNECTOR_ID, { FALLO1: "2026H" }),
      target(AGH_CONNECTOR_ID, { "FIC.AISLADO.26": id }),
    ];
    const { manifests } = await night(targets);
    expect(manifests.map(({ counts }) => counts)).toMatchObject([
      { absent: 1, readyForReview: 0 },
      { absent: 0, readyForReview: 1 },
    ]);

    bergen.behaviors.clear();
    const next = await night(targets);
    expect(next.asked[1]).toEqual([]);
    expect(next.manifests[0]?.counts.readyForReview).toBe(1);
  });

  it("rejects a university that is missing or does not own the guides", async () => {
    const wrong = target(BERGEN_CONNECTOR_ID, { AJENA1: "2026H" });
    await expect(
      night([{ ...wrong, erasmusCode: "N FICTICIA99" }]),
    ).rejects.toThrow("found 0");
    await expect(
      night([{ ...wrong, erasmusCode: "ES FICTICIA03" }]),
    ).rejects.toThrow("does not match www.uib.no");
    expect(bergen.requests).toEqual([]);
  });

  it("reads the prepared lists in two nights, within the time of the worker", async () => {
    const readme = await readFile(
      join(import.meta.dirname, "../../infra/README.md"),
      "utf8",
    );
    const block =
      /<!-- destination-targets:[^\n]*-->\n```json\n([^`]+)```/.exec(
        readme,
      )?.[1];
    const targets = parseSourceSyncTargets(block)
      .filter(isDestinationTarget)
      .map((item) => ({
        ...item,
        erasmusCode: item.erasmusCode.startsWith("N ")
          ? "N FICTICIA01"
          : "PL FICTICIA02",
      }));
    for (const [code, id] of Object.entries(targets[1]?.courses ?? {}))
      aghCodes.set(id, code);

    const first = await night(targets);
    expect(first.asked.map((paths) => paths.length)).toEqual([20, 30]);
    const second = await night(targets);
    expect(second.asked.map((paths) => paths.length)).toEqual([20, 29]);
    expect(second.manifests.map((manifest) => manifest.allCleanReady)).toEqual([
      true,
      true,
    ]);
    expect((await night(targets)).asked).toEqual([[], []]);

    // With answers of one second: 21 + 31 requests and then 21 + 30, counting
    // robots.txt. The current targets need about 11 minutes and the retries of
    // student analyses stop at minute 20, so both must fit in the other 9.
    expect([first.seconds, second.seconds]).toEqual([
      21 * 11 + 31 * 6,
      21 * 11 + 30 * 6,
    ]);
    expect(first.seconds).toBeLessThan(9 * 60);
    expectCadence(bergen, 10_000);
    expectCadence(agh, 5_000);
  }, 90_000);
});
