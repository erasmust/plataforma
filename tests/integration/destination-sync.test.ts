import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { closeDb } from "@ea/db";
import { localFileStore } from "@ea/files";
import {
  closeJobs,
  drain,
  enqueue,
  handleJob,
  systemFilesCheck,
  systemPing,
} from "@ea/jobs";
import {
  AGH_CONNECTOR_ID,
  BERGEN_CONNECTOR_ID,
  HostRateLimiter,
  RobotsCache,
  registerSource,
  sourceExtractJob,
  sourceFetchJob,
  UAM_CONNECTOR_ID,
} from "@ea/sources";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { drainWithDestinationLimit } from "../../apps/worker/src/destination-drain.ts";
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

type Behavior = "ok" | "changed" | "unavailable" | "broken" | "maintenance";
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
const owners = { [BERGEN_CONNECTOR_ID]: "", [AGH_CONNECTOR_ID]: "" };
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
    if (behavior === "maintenance")
      return send(200, "text/html", "<main><h1>Back soon</h1></main>");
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
  institutionId: owners[connector],
  courses,
  ...options,
});

/** One night of the worker: every target on its own, one queue, one summary. */
async function night(
  targets: object[],
  { fetchFn, before }: { fetchFn?: typeof fetch; before?: () => unknown } = {},
) {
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
    ...(fetchFn ? { fetchFn } : {}),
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
  await before?.();
  const drained = await drainWithDestinationLimit(
    createHandlers({
      sourceFetch: { ...deps, files },
      sourceExtract: { files },
    }).filter(({ job }) =>
      [sourceFetchJob.name, sourceExtractJob.name].includes(job.name),
    ),
    { latestAt: startedAt + 20 * 60_000, now },
  );
  const manifests = (await verifyConfiguredSourceTargets(synced, {
    now,
    log,
  })) as DestinationVerificationManifest[];
  return {
    manifests,
    cut: drained.destinationsCut,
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
  owners[BERGEN_CONNECTOR_ID] = await addInstitution("https://www.uib.no/en");
  owners[AGH_CONNECTOR_ID] = await addInstitution("https://www.agh.edu.pl");
});

async function addInstitution(website: string): Promise<string> {
  const id = randomUUID();
  institutionIds.push(id);
  await sql().query(
    `INSERT INTO institutions.institution (id, code, name, country, website, source_url, source_quote)
     VALUES ($1, $2, $3, 'País ficticio', $4, $4, $3)`,
    [id, `IT-${id}`, `Universidad ficticia ${id}`, website],
  );
  return id;
}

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
    expect(priorities.rows).toEqual([{ priority: -20 }]);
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

  it("rejects a university that does not own the guides", async () => {
    const wrong = target(BERGEN_CONNECTOR_ID, { AJENA1: "2026H" });
    for (const website of ["https://no", "https://notuib.no"]) {
      const institutionId = await addInstitution(website);
      await expect(night([{ ...wrong, institutionId }])).rejects.toThrow(
        "does not match uib.no",
      );
    }
    await expect(
      night([{ ...wrong, institutionId: randomUUID() }]),
    ).rejects.toThrow("does not exist");
    expect(bergen.requests).toEqual([]);
  });

  it.each([
    ["the guides do not answer", 30_000, 200, undefined],
    ["the server asks to wait", RESPONSE_MS, 200, 503],
    ["the server is down", 30_000, undefined, undefined],
  ])("ends in time when %s", async (_case, answerMs, robots, status) => {
    const slug = randomUUID().slice(0, 6).toUpperCase();
    const targets = [
      target(
        BERGEN_CONNECTOR_ID,
        Object.fromEntries(
          Array.from({ length: 12 }, (_, i) => [`T${slug}${i}`, "2026H"]),
        ),
      ),
      target(
        AGH_CONNECTOR_ID,
        Object.fromEntries(
          Array.from({ length: 20 }, (_, i) => [
            `T${slug}.${i}.26`,
            randomUUID(),
          ]),
        ),
      ),
    ];
    const asked: string[] = [];
    const fetchFn = (async (input: string | URL) => {
      const url = new URL(input);
      if (url.hostname === "secretaria-virtual.uam.es") {
        clockMs += RESPONSE_MS;
        if (url.pathname !== "/robots.txt") asked.push("origin");
        return new Response("", { status: 404 });
      }
      if (url.pathname === "/robots.txt") {
        clockMs += robots ? RESPONSE_MS : 15_000;
        if (robots) return new Response("", { status: 404 });
        throw new TypeError("fetch failed");
      }
      asked.push(url.href);
      clockMs += answerMs;
      if (!status) throw new TypeError("fetch failed");
      return new Response("", { status, headers: { "retry-after": "60" } });
    }) as typeof fetch;

    // An origin guide goes first even if it arrives last.
    const origin = await registerSource({
      institutionId: owners[BERGEN_CONNECTOR_ID],
      url: `https://secretaria-virtual.uam.es/ficticia/${slug}`,
      kind: "html",
      connector: UAM_CONNECTOR_ID,
      minIntervalSeconds: 5,
    });
    const first = await night(targets, {
      fetchFn,
      before: () => enqueue(sourceFetchJob, { sourceId: origin.id }),
    });
    expect(asked[0]).toBe("origin");
    // Five minutes and the guide in progress: below the 10 minutes that a
    // deployment waits and the 30 of the worker.
    expect(first.cut).toBe(true);
    expect(first.seconds).toBeLessThan(8 * 60);
    expect(first.manifests).toHaveLength(2);
    expect(
      logs.filter(({ message }) => message.endsWith("_batch.verified")),
    ).toHaveLength(2);

    // What was left in the queue is part of the limit of the next night.
    const waiting = async () =>
      (
        await sql().query(
          "SELECT 1 FROM jobs.job WHERE name = $1 AND state = 'created'",
          [sourceFetchJob.name],
        )
      ).rowCount ?? 0;
    expect(await waiting()).toBeGreaterThan(0);
    let queued = 0;
    const second = await night(targets, {
      fetchFn,
      before: async () => {
        queued = await waiting();
      },
    });
    expect(queued).toBeLessThanOrEqual(25);
    expect(second.seconds).toBeLessThan(8 * 60);

    // The limit does not need the targets: both were withdrawn.
    const withdrawn = await night([], { fetchFn });
    expect(withdrawn.seconds).toBeLessThan(8 * 60);
  });

  it("reads one server in full while the other does not answer", async () => {
    const slug = randomUUID().slice(0, 6).toUpperCase();
    const courses = (count: number, entry: (i: number) => [string, string]) =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => entry(i)));
    const asked = { bergen: 0, agh: 0 };
    const { cut, seconds } = await night(
      [
        target(
          BERGEN_CONNECTOR_ID,
          courses(10, (i) => [`M${slug}${i}`, "2026H"]),
        ),
        target(
          AGH_CONNECTOR_ID,
          courses(15, (i) => [`M${slug}.${i}.26`, randomUUID()]),
        ),
      ],
      {
        fetchFn: (async (input: string | URL) => {
          const url = String(input);
          const isGuide = !url.endsWith("/robots.txt");
          if (isGuide && url.startsWith(bergen.url)) {
            asked.bergen += 1;
            clockMs += 30_000;
            throw new TypeError("fetch failed");
          }
          if (isGuide) asked.agh += 1;
          clockMs += RESPONSE_MS;
          return new Response("", { status: 404 });
        }) as typeof fetch,
      },
    );
    expect(asked.agh).toBe(15);
    expect(asked.bergen).toBeGreaterThan(0);
    expect(cut).toBe(true);
    expect(seconds).toBeLessThan(8 * 60);
  });

  it("only reports a cut when guides are left", async () => {
    const code = `C${randomUUID().slice(0, 6).toUpperCase()}`;
    const only = await night(
      [target(BERGEN_CONNECTOR_ID, { [code]: "2026H" })],
      {
        fetchFn: (async (input: string | URL) => {
          if (!String(input).endsWith("/robots.txt")) clockMs += 6 * 60_000;
          return new Response("", { status: 404 });
        }) as typeof fetch,
      },
    );
    expect(only.seconds).toBeGreaterThan(5 * 60);
    expect(only.cut).toBe(false);
  });

  it("drains as always when no destination job is in the queue", async () => {
    const run = async (drainQueues: typeof drain, stopAfter: number) => {
      await sql().query("DELETE FROM jobs.job");
      for (const [index, priority] of [0, -10, 5, -10, 0].entries()) {
        await enqueue(systemPing, { token: `p${index}` }, { priority });
        await enqueue(systemFilesCheck, { token: `f${index}` }, { priority });
      }
      const order: string[] = [];
      const stop = new AbortController();
      const handlers = [
        handleJob(systemPing, async ({ token }) => {
          order.push(token);
          if (token === "p1") throw new Error("fictitious");
        }),
        handleJob(systemFilesCheck, async ({ token }) => {
          order.push(token);
        }),
      ];
      const outcomes: string[] = [];
      const result = await drainQueues(handlers, {
        signal: stop.signal,
        onJobDone: ({ outcome }) => {
          outcomes.push(outcome);
          if (outcomes.length === stopAfter) stop.abort();
        },
      });
      return { result, order, outcomes };
    };
    for (const jobs of [10, 3]) {
      const before = await run(drain, jobs);
      const after = await run(
        (handlers, options) =>
          drainWithDestinationLimit(handlers, { ...options, latestAt: 0 }),
        jobs,
      );
      expect(before.order).toHaveLength(jobs);
      expect(after).toEqual(before);
    }
  });

  it.each([
    ["no targets", ""],
    ["a list that cannot be read", "[{"],
  ])(
    "keeps the limit in the scheduled worker with %s",
    async (_case, targets) => {
      // The source does not exist, so nothing is asked for.
      await enqueue(
        sourceFetchJob,
        { sourceId: randomUUID() },
        { priority: -20 },
      );
      const worker = join(import.meta.dirname, "../../apps/worker");
      const { stdout } = await promisify(execFile)(
        join(worker, "node_modules/.bin/tsx"),
        [join(worker, "src/main.ts")],
        {
          env: { ...process.env, SENTRY_DSN: "", SOURCE_SYNC_TARGETS: targets },
          timeout: 60_000,
        },
      );
      const drained = stdout
        .split("\n")
        .find((line) => line.includes('"queues drained"'));
      expect(JSON.parse(drained ?? "{}")).toMatchObject({
        destinationsCut: false,
      });
    },
    70_000,
  );

  it("reads again a guide whose first page was a maintenance notice", async () => {
    const code = `R${randomUUID().slice(0, 6).toUpperCase()}`;
    const usual = target(BERGEN_CONNECTOR_ID, { [code]: "2026H" });
    bergen.behaviors.set(code, "maintenance");
    const first = await night([usual]);
    expect(first.manifests[0]?.counts.extractionInvalid).toBe(1);

    // The usual target never asks for it again.
    bergen.behaviors.delete(code);
    clockMs = Date.now() + 8 * DAY_MS;
    expect((await night([usual])).asked[0]).toEqual([]);

    const again = await night([{ ...usual, recheckAfterDays: 7 }]);
    expect(again.asked[0]).toHaveLength(1);
    expect(again.manifests[0]?.counts).toMatchObject({
      extractionInvalid: 0,
      readyForReview: 1,
    });
  });

  it("reads the prepared lists in four nights, within the time of a deployment", async () => {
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
      .map((item) => ({ ...item, institutionId: owners[item.connector] }));
    for (const [code, id] of Object.entries(targets[1]?.courses ?? {}))
      aghCodes.set(id, code);

    const nights = [];
    for (let i = 0; i < 5; i++) nights.push(await night(targets));
    expect(
      nights.map(({ asked }) => asked.map((paths) => paths.length)),
    ).toEqual([
      [10, 15],
      [10, 15],
      [10, 15],
      [10, 14],
      [0, 0],
    ]);
    expect(nights.some(({ cut }) => cut)).toBe(false);
    expect(
      nights[3]?.manifests.map((manifest) => manifest.allCleanReady),
    ).toEqual([true, true]);
    // Answers of one second: 11 and 16 requests, counting robots.txt.
    expect(nights[0]?.seconds).toBe(11 * 11 + 16 * 6);
    expectCadence(bergen, 10_000);
    expectCadence(agh, 5_000);
  }, 90_000);
});
