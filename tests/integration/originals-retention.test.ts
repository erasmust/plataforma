import { randomUUID } from "node:crypto";
import { mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb } from "@ea/db";
import { type CaptureFileStore, getCaptureFileStore } from "@ea/files";
import {
  type CaptureReviewDecision,
  type FetchSourceInput,
  type FetchSourceResult,
  fetchSource,
  getCapturePurge,
  HostRateLimiter,
  LODZ_NORMALIZER_VERSION,
  listFetchAttemptsForSource,
  lodzConnector,
  type NormalizeInput,
  purgeOriginals,
  RobotsCache,
  recoverCaptureOriginal,
  registerSource,
  sha256Hex,
  URJC_NORMALIZER_VERSION,
  urjcPdfNormalizer,
} from "@ea/sources";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { buildSyntheticPdf } from "../../packages/core/sources/src/extraction/test-pdf.ts";
import { closeSql, sql } from "./helpers.ts";

const DAY = 86_400_000;
const now = new Date();
const atAge = (days: number, newerByMs = 0) =>
  new Date(now.getTime() - days * DAY + newerByMs);
const originalBytes = (text: string) => new TextEncoder().encode(text);
let directory: string;
let files: CaptureFileStore;

function storedPath(key: string) {
  const [space, hash] = key.split("/");
  if (!space || !hash) throw new Error("expected a namespaced key");
  return join(directory, space, hash.slice(0, 2), hash.slice(2, 4), hash);
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "ea-retention-"));
  files = getCaptureFileStore({
    FILES_DRIVER: "local",
    FILES_LOCAL_DIR: directory,
  });
});

afterAll(async () => {
  await closeDb();
  await closeSql();
  await rm(directory, { recursive: true, force: true });
});

function sourceFixture() {
  return registerSource({
    institutionId: randomUUID(),
    url: `https://example.test/${randomUUID()}`,
    kind: "html",
    connector: "retention-test",
  });
}

async function seedOriginal(text: string, capturedAt: Date) {
  const src = await sourceFixture();
  const key = await files.put(originalBytes(text), { space: "captures" });
  const id = randomUUID();
  await sql().query(
    `INSERT INTO sources.capture (id, source_id, source_url, status, captured_at, file_key)
     VALUES ($1, $2, $3, 'downloaded', $4, $5)`,
    [id, src.id, src.url, capturedAt, key],
  );
  return { id, key };
}

async function addReview(
  id: string,
  decision: CaptureReviewDecision,
  at: Date,
) {
  await sql().query(
    "INSERT INTO sources.capture_review (capture_id, decision, decided_at) VALUES ($1, $2, $3)",
    [id, decision, at],
  );
}

function captureRows(ids: string[]) {
  return sql()
    .query("SELECT * FROM sources.capture WHERE id = ANY($1) ORDER BY id", [
      ids,
    ])
    .then(({ rows }) => rows);
}

function purgeAudit(ids: string[]) {
  return sql()
    .query(
      `SELECT actor_user_id, subject_id, subject_type, metadata FROM audit.event
     WHERE action = 'source.capture_original_purged' AND subject_id = ANY($1) ORDER BY subject_id`,
      [ids],
    )
    .then(({ rows }) => rows);
}

function fetchOptions(
  text: string,
  store = files,
): Omit<FetchSourceInput, "sourceId"> {
  return {
    files: store,
    lookupAddresses: async () => ["93.184.216.34"],
    robotsCache: new RobotsCache(),
    rateLimiter: new HostRateLimiter({ sleep: async () => {} }),
    fetchFn: async (target) =>
      new URL(String(target)).pathname === "/robots.txt"
        ? new Response("User-agent: *\nAllow: /\n", {
            headers: { "content-type": "text/plain" },
          })
        : new Response(text, {
            headers: {
              "content-type": "text/html",
              etag: '"original"',
              "last-modified": "Mon, 01 Jan 2024 00:00:00 GMT",
            },
          }),
  };
}

// Hold the first transaction at storage I/O and verify that the second
// PostgreSQL connection is actually waiting on its advisory lock.
async function whileLockHeld<First, Second>(
  first: (pause: () => Promise<void>) => Promise<First>,
  second: () => Promise<Second>,
  whileWaiting: () => void = () => {},
): Promise<[First, Second]> {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const holding = first(async () => {
    entered.resolve();
    await release.promise;
  });
  let waiting: Promise<Second> | undefined;
  try {
    await Promise.race([
      entered.promise,
      holding.then(() => {
        throw new Error("first operation skipped the barrier");
      }),
    ]);
    waiting = second();
    await Promise.race([
      waiting.then(() => {
        throw new Error("second operation skipped the lock");
      }),
      expect
        .poll(
          async () => {
            const { rows } = await sql().query<{ blockers: number[] }>(`
          SELECT pg_blocking_pids(pid) AS blockers
          FROM pg_stat_activity
          WHERE datname = current_database()
            AND wait_event_type = 'Lock' AND wait_event = 'advisory'
            AND query LIKE 'select pg_advisory_xact_lock(hashtextextended(%'
        `);
            return rows.map(({ blockers }) => blockers.length);
          },
          { timeout: 5000 },
        )
        .toEqual([1]),
    ]);
    whileWaiting();
    release.resolve();
    return await Promise.all([holding, waiting]);
  } finally {
    release.resolve();
    await Promise.allSettled([holding, waiting]);
  }
}

it.each([
  ["published", 60, 30, true],
  ["published", 60, 30, false],
  ["rejected", 60, 30, true],
  ["rejected", 60, 30, false],
  ["in_review", 90, 40, true],
  ["in_review", 90, 40, false],
  [null, 90, null, true],
  [null, 90, null, false],
  ["published", 90, 1, true],
] as const)(
  "applies retention for %s at capture age %s and review age %s (expired: %s)",
  async (decision, captureAge, reviewAge, expired) => {
    const ref = await seedOriginal(
      `${decision}-${captureAge}-${reviewAge}-${expired}`,
      atAge(captureAge, expired ? 0 : 1),
    );
    if (decision && reviewAge !== null) {
      await addReview(ref.id, decision, atAge(reviewAge, expired ? 0 : 1));
    }
    await purgeOriginals({ files, now });
    expect(await files.exists(ref.key)).toBe(!expired);
    expect(Boolean(await getCapturePurge(ref.id))).toBe(expired);
    if (!expired) await purgeOriginals({ files, now: atAge(0, 1) });
  },
);

it("keeps a shared original until all references expire, then marks each without changing captures", async () => {
  const older = await seedOriginal("shared reference", atAge(95));
  const newer = await seedOriginal("shared reference", atAge(80));
  const ids = [older.id, newer.id];
  const before = await captureRows(ids);
  const remove = vi.fn(files.delete);

  await purgeOriginals({ files: { delete: remove }, now });
  expect(await files.exists(older.key)).toBe(true);
  expect(remove).not.toHaveBeenCalled();
  expect(await getCapturePurge(older.id)).toBeNull();

  await purgeOriginals({ files: { delete: remove }, now: atAge(-10) });
  expect(remove).toHaveBeenCalledExactlyOnceWith(older.key);
  expect(await files.exists(older.key)).toBe(false);
  expect(await getCapturePurge(older.id)).toMatchObject({
    reason: "retention_expired",
  });
  expect(await getCapturePurge(newer.id)).toMatchObject({
    reason: "retention_expired",
  });
  expect(await captureRows(ids)).toEqual(before);
});

it("re-reads the latest review after waiting for the key lock", async () => {
  const ref = await seedOriginal("review reopened while purging", atAge(60));
  await addReview(ref.id, "published", atAge(31));
  const client = await sql().connect();
  const remove = vi.fn(files.delete);
  try {
    await whileLockHeld(
      async (pause) => {
        await client.query("BEGIN");
        try {
          await client.query(
            "select pg_advisory_xact_lock(hashtextextended($1, 0))",
            [ref.key],
          );
          await client.query(
            "INSERT INTO sources.capture_review (capture_id, decision, decided_at) VALUES ($1, 'in_review', $2)",
            [ref.id, atAge(1)],
          );
          await pause();
          await client.query("COMMIT");
        } finally {
          await client.query("ROLLBACK");
        }
      },
      () => purgeOriginals({ files: { delete: remove }, now }),
    );
  } finally {
    client.release();
  }
  expect(remove).not.toHaveBeenCalled();
  expect(await files.exists(ref.key)).toBe(true);
  expect(await getCapturePurge(ref.id)).toBeNull();
});

it("re-reads references after a concurrent downloader commits", async () => {
  const text = "downloader wins";
  const older = await seedOriginal(text, atAge(91));
  await files.delete(older.key);
  const src = await sourceFixture();
  const remove = vi.fn(files.delete);
  const [download] = await whileLockHeld(
    (pause) =>
      fetchSource({
        sourceId: src.id,
        ...fetchOptions(text, {
          ...files,
          async put(bytes, options) {
            const key = await files.put(bytes, options);
            await pause();
            return key;
          },
        }),
      }),
    () => purgeOriginals({ files: { delete: remove }, now }),
  );
  expect(download).toMatchObject({ outcome: "downloaded", fileKey: older.key });
  expect(remove).not.toHaveBeenCalled();
  expect(await getCapturePurge(older.id)).toBeNull();
  expect(await files.get(older.key)).toEqual(originalBytes(text));
});

it("a downloader waiting for purging to commit restores the original for its new capture", async () => {
  const text = "purger wins";
  const older = await seedOriginal(text, atAge(91));
  const src = await sourceFixture();
  const put = vi.fn(files.put);
  const [, download] = await whileLockHeld(
    (pause) =>
      purgeOriginals({
        now,
        files: {
          async delete(key) {
            if (key === older.key) await pause();
            return files.delete(key);
          },
        },
      }),
    () =>
      fetchSource({
        sourceId: src.id,
        ...fetchOptions(text, { ...files, put }),
      }),
    () => expect(put).not.toHaveBeenCalled(),
  );
  expect(await getCapturePurge(older.id)).not.toBeNull();
  expect(download).toMatchObject({ outcome: "downloaded", fileKey: older.key });
  expect(await getCapturePurge(download.captureId as string)).toBeNull();
  expect(await files.get(older.key)).toEqual(originalBytes(text));
});

it("records an absent original and converges after interruption with simultaneous purges", async () => {
  const absent = await seedOriginal("already absent", atAge(91));
  const interrupted = await seedOriginal("interrupted", atAge(91));
  const ids = [absent.id, interrupted.id].sort();
  const before = await captureRows(ids);
  await files.delete(absent.key);
  const failure = new Error("interrupted after delete");
  await expect(
    purgeOriginals({
      now,
      files: {
        async delete(key) {
          const deleted = await files.delete(key);
          if (key === interrupted.key) throw failure;
          return deleted;
        },
      },
    }),
  ).rejects.toBe(failure);
  expect(await getCapturePurge(absent.id)).not.toBeNull();
  expect(await getCapturePurge(interrupted.id)).toBeNull();
  expect(await files.exists(interrupted.key)).toBe(false);
  expect(await purgeAudit([interrupted.id])).toEqual([]);

  const remove = vi.fn(files.delete);
  const [first, second] = await whileLockHeld(
    (pause) =>
      purgeOriginals({
        now,
        files: {
          async delete(key) {
            const deleted = await remove(key);
            await pause();
            return deleted;
          },
        },
      }),
    () => purgeOriginals({ now, files: { delete: remove } }),
  );
  expect(first).toEqual({ purgedCaptures: 1 });
  expect(second).toEqual({ purgedCaptures: 0 });
  expect(remove).toHaveBeenCalledExactlyOnceWith(interrupted.key);
  expect(await getCapturePurge(interrupted.id)).not.toBeNull();
  expect(await captureRows(ids)).toEqual(before);
  expect(await purgeAudit(ids)).toEqual(
    ids.map((id) => ({
      actor_user_id: null,
      subject_id: id,
      subject_type: "capture",
      metadata: { reason: "retention_expired" },
    })),
  );
});

it("expires an original left behind by a crash before its capture commits", async () => {
  const src = await sourceFixture();
  const text = "synthetic original with uncommitted metadata";
  const failure = new Error("storage write completed before interruption");
  let orphanKey: string | undefined;
  await expect(
    fetchSource({
      sourceId: src.id,
      ...fetchOptions(text, {
        ...files,
        async put(bytes, options) {
          orphanKey = await files.put(bytes, options);
          throw failure;
        },
      }),
    }),
  ).rejects.toBe(failure);
  if (!orphanKey) throw new Error("the synthetic original was not stored");
  expect(await files.exists(orphanKey)).toBe(true);
  const { rows } = await sql().query(
    "SELECT 1 FROM sources.capture WHERE file_key = $1",
    [orphanKey],
  );
  expect(rows).toEqual([]);

  const original = storedPath(orphanKey);
  const temporary = `${original}.${randomUUID()}.tmp`;
  const expiredAt = atAge(90);
  await writeFile(temporary, originalBytes(text));
  await Promise.all([
    utimes(original, expiredAt, expiredAt),
    utimes(temporary, expiredAt, expiredAt),
  ]);
  const retained = await seedOriginal("new reference to old bytes", now);
  await utimes(storedPath(retained.key), expiredAt, expiredAt);
  const exportKey = await files.put(originalBytes(text), { space: "exports" });
  await utimes(storedPath(exportKey), expiredAt, expiredAt);

  await purgeOriginals({ files, now: atAge(0, -1000) });
  expect(await files.exists(orphanKey)).toBe(true);
  expect((await stat(temporary)).isFile()).toBe(true);

  await purgeOriginals({ files, now });
  expect(await files.exists(orphanKey)).toBe(false);
  await expect(stat(temporary)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await files.exists(retained.key)).toBe(true);
  expect(await files.exists(exportKey)).toBe(true);
});

it("keeps an old unregistered file when an interrupted capture is retried concurrently", async () => {
  const text = "synthetic original retrieved again";
  const key = await files.put(originalBytes(text), { space: "captures" });
  const expiredAt = atAge(91);
  await utimes(storedPath(key), expiredAt, expiredAt);
  const src = await sourceFixture();

  const [download] = await whileLockHeld(
    (pause) =>
      fetchSource({
        sourceId: src.id,
        ...fetchOptions(text, {
          ...files,
          async put(bytes, options) {
            const result = await files.put(bytes, options);
            await pause();
            return result;
          },
        }),
      }),
    () => purgeOriginals({ files, now }),
  );
  expect(download).toMatchObject({ outcome: "downloaded", fileKey: key });
  expect(await files.exists(key)).toBe(true);
});

it("recovers a purged original with no validators and an independent capture, keeping normal deduplication", async () => {
  const text = "unchanged original";
  const src = await sourceFixture();
  const options = fetchOptions(text);
  const fetchFn = vi.fn(options.fetchFn);
  const download = await fetchSource({ sourceId: src.id, ...options, fetchFn });
  if (!download.captureId || !download.fileKey)
    throw new Error("capture not stored");
  const future = atAge(-91);
  await purgeOriginals({ files, now: future });
  const oldMark = await getCapturePurge(download.captureId);
  expect(oldMark).not.toBeNull();
  expect(await files.exists(download.fileKey)).toBe(false);

  fetchFn.mockClear();
  const incremental = await fetchSource({
    sourceId: src.id,
    ...options,
    fetchFn,
  });
  expect(incremental).toMatchObject({
    outcome: "unchanged",
    captureId: download.captureId,
  });
  const conditional = new Headers(fetchFn.mock.lastCall?.[1]?.headers);
  expect(conditional.get("if-none-match")).toBe('"original"');
  expect(conditional.has("if-modified-since")).toBe(true);

  fetchFn.mockClear();
  const recovered = await recoverCaptureOriginal(download.captureId, {
    ...options,
    fetchFn,
  });
  const request = new Headers(fetchFn.mock.lastCall?.[1]?.headers);
  expect(request.has("if-none-match")).toBe(false);
  expect(request.has("if-modified-since")).toBe(false);
  expect(recovered).toMatchObject({
    outcome: "downloaded",
    storedNewCapture: true,
    fileKey: download.fileKey,
    normalizedTextSha256: download.normalizedTextSha256,
  });
  expect(recovered.captureId).not.toBe(download.captureId);
  expect(await getCapturePurge(download.captureId)).toEqual(oldMark);
  expect(await getCapturePurge(recovered.captureId as string)).toBeNull();
  expect(await files.get(download.fileKey)).toEqual(originalBytes(text));
});

it.each([
  { ambiguous: true, outcome: "failed" },
  { ambiguous: false, outcome: "unchanged" },
])(
  "FU-01 checks coverage before deduplicating a redacted PDF ($outcome)",
  async ({ ambiguous, outcome }) => {
    const src = await registerSource({
      institutionId: randomUUID(),
      url: `https://example.test/${randomUUID()}.pdf`,
      kind: "pdf",
      connector: "retention-test",
    });
    const put = vi.fn(files.put);
    const download = (word: string) => {
      const bytes = buildSyntheticPdf({
        pages: [
          [
            "IV.-Contenidos",
            "Tema 1. Fundamentos.",
            ...(ambiguous
              ? [
                  word,
                  "contacto-sintético@example.invalid",
                  "Tema 2. Actividades.",
                ]
              : ["IX.-Profesorado", `Email: ${word}@example.invalid`]),
          ],
        ],
      });
      return fetchSource({
        sourceId: src.id,
        ...fetchOptions("", { ...files, put }),
        normalizer: urjcPdfNormalizer,
        requireGuidePdf: true,
        fetchFn: async (target) =>
          new URL(String(target)).pathname === "/robots.txt"
            ? new Response("User-agent: *\nAllow: /\n")
            : new Response(Buffer.from(bytes), {
                headers: { "content-type": "application/pdf" },
              }),
      });
    };
    const first = await download("algebra");
    const second = await download("analisis");
    expect(first).toMatchObject({
      outcome: "downloaded",
      normalizerVersion:
        URJC_NORMALIZER_VERSION + (ambiguous ? "+partial" : ""),
    });
    expect(second).toMatchObject({
      outcome,
      storedNewCapture: false,
      captureId: ambiguous ? null : first.captureId,
    });
    expect(put).toHaveBeenCalledOnce();
    if (ambiguous) {
      expect(await listFetchAttemptsForSource(src.id)).toContainEqual(
        expect.objectContaining({
          errorCode: "GUIDE_TEXT_INDETERMINATE",
          captureId: null,
        }),
      );
    }
  },
);

it.each([true, false])(
  "FU-10 checks ambiguous lists before deduplication (ambiguous %s)",
  async (ambiguous) => {
    const src = await sourceFixture();
    const put = vi.fn(files.put);
    const download = (staff: string) =>
      fetchSource({
        sourceId: src.id,
        ...fetchOptions(
          `<html><body><main>
      <h2>Course contents</h2><p>Graph theory and logic.</p>
      <p>Lecturer: ${staff}</p>
      <p>2. ${ambiguous ? "Synthetic unit of algebra and logic." : "Graph theory and logic."}</p>
      <p>Transactions and isolation.</p></main></body></html>`,
          { ...files, put },
        ),
        normalizer: lodzConnector.normalizer,
      });
    const first = await download("STAFFMARK");
    expect(first).toMatchObject({
      outcome: "downloaded",
      normalizerVersion:
        LODZ_NORMALIZER_VERSION + (ambiguous ? "+partial" : ""),
    });
    const second = await download("OTHERMARK");
    expect(second).toMatchObject({
      outcome: ambiguous ? "failed" : "unchanged",
      storedNewCapture: false,
      captureId: ambiguous ? null : first.captureId,
    });
    expect(put).toHaveBeenCalledOnce();
    if (ambiguous)
      expect(await listFetchAttemptsForSource(src.id)).toContainEqual(
        expect.objectContaining({
          errorCode: "GUIDE_TEXT_INDETERMINATE",
          captureId: null,
        }),
      );
  },
);

async function sharedHistoricalOriginal(capturedAt: Date) {
  const text = `historical projection ${randomUUID()}`;
  const bytes = originalBytes(text);
  const key = await files.put(bytes, { space: "captures" });
  const hash = sha256Hex(bytes);
  const seed = async (at: Date) => {
    const src = await sourceFixture();
    const id = randomUUID();
    await sql().query(
      `INSERT INTO sources.capture
       (id, source_id, source_url, status, captured_at, content_type, file_key,
        file_sha256, file_size_bytes, normalized_text_sha256, normalizer_version)
       VALUES ($1, $2, $3, 'downloaded', $4, 'text/html', $5, $6, $7, $6, 'retention-test@1')`,
      [id, src.id, src.url, at, key, hash, bytes.byteLength],
    );
    return { id, sourceId: src.id };
  };
  const historical = await seed(capturedAt);
  const eligible = await seed(atAge(89));
  await addReview(eligible.id, "published", atAge(29));

  // The new bytes differ only in trailing whitespace. A text tie across
  // versions must pass the retention check for this exact capture.
  const normalize = ({ bytes }: NormalizeInput) =>
    new TextDecoder().decode(bytes).trim();
  const get = vi.fn(files.get);
  const put = vi.fn(files.put);
  const recheck = (sourceId: string) =>
    fetchSource({
      sourceId,
      ...fetchOptions(`${text}\n`, { ...files, get, put }),
      normalizer: {
        version: "retention-test@2",
        normalize,
        normalizeForCapture: async (input) => ({
          text: normalize(input),
          partial: false,
        }),
      },
    });
  return { historical, eligible, key, get, put, recheck };
}

async function expectOnlyEligibleRead(
  fixture: Awaited<ReturnType<typeof sharedHistoricalOriginal>>,
  result: FetchSourceResult,
) {
  const { historical, eligible, key, get, put, recheck } = fixture;
  expect(result).toMatchObject({
    outcome: "failed",
    captureId: null,
    storedNewCapture: false,
  });
  expect(get).not.toHaveBeenCalled();
  expect(await listFetchAttemptsForSource(historical.sourceId)).toMatchObject([
    {
      outcome: "failed",
      errorCode: "GUIDE_TEXT_INDETERMINATE",
      httpStatus: 200,
      captureId: null,
    },
  ]);
  expect(await recheck(eligible.sourceId)).toMatchObject({
    outcome: "unchanged",
    captureId: eligible.id,
    storedNewCapture: false,
  });
  expect(get).toHaveBeenCalledExactlyOnceWith(key);
  expect(put).not.toHaveBeenCalled();
}

it.each([
  ["published", 60, 31],
  ["rejected", 60, 31],
  [null, 91, null],
  ["published", 91, 1],
] as const)(
  "does not read an expired shared original for %s at capture age %s and review age %s",
  async (decision, captureAge, reviewAge) => {
    const fixture = await sharedHistoricalOriginal(atAge(captureAge));
    const { historical, recheck } = fixture;
    if (decision && reviewAge !== null)
      await addReview(historical.id, decision, atAge(reviewAge));
    expect(await getCapturePurge(historical.id)).toBeNull();
    await expectOnlyEligibleRead(fixture, await recheck(historical.sourceId));
  },
);

async function checkConcurrentHistoricalPurge() {
  // Both references are still within their time limits. Only the purge
  // record can disqualify this capture, even if its key exists again.
  const fixture = await sharedHistoricalOriginal(atAge(60));
  const { historical, key, get, recheck } = fixture;
  const client = await sql().connect();
  try {
    const [, result] = await whileLockHeld(
      async (pause) => {
        await client.query("BEGIN");
        try {
          await client.query(
            "select pg_advisory_xact_lock(hashtextextended($1, 0))",
            [key],
          );
          await client.query(
            "INSERT INTO sources.capture_purge (capture_id, reason) VALUES ($1, 'retention_expired')",
            [historical.id],
          );
          await pause();
          await client.query("COMMIT");
        } finally {
          await client.query("ROLLBACK");
        }
      },
      () => recheck(historical.sourceId),
      () => expect(get).not.toHaveBeenCalled(),
    );
    await expectOnlyEligibleRead(fixture, result);
  } finally {
    client.release();
  }
}

it(
  "observes a purge mark committed while historical rechecking waits for the shared key",
  checkConcurrentHistoricalPurge,
);

it("also observes a purge when the session defaults to a fixed snapshot", async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.searchParams.set(
    "options",
    "-c default_transaction_isolation=repeatable\\ read",
  );
  await closeDb();
  vi.stubEnv("DATABASE_URL", url.href);
  try {
    await checkConcurrentHistoricalPurge();
  } finally {
    vi.unstubAllEnvs();
    await closeDb();
  }
});
