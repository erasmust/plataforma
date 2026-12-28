import { closeDb, createDb, createPool, getDb } from "@ea/db";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { closeSql, sql } from "./helpers.ts";
import { startUnreliableDatabase } from "./unreliable-database.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("database pool error recovery", () => {
  it("survives an idle PostgreSQL backend termination, logs without personal data, and reconnects", async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error("DATABASE_URL is required");

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const pool = createPool(databaseUrl);

    try {
      const first = await pool.query<{ pid: number }>(
        "SELECT pg_backend_pid() AS pid",
      );
      const idlePid = first.rows[0]?.pid;
      expect(typeof idlePid).toBe("number");

      const poolError = new Promise<void>((resolve) => {
        pool.once("error", () => resolve());
      });

      const terminated = await sql().query<{ ok: boolean }>(
        "SELECT pg_terminate_backend($1) AS ok",
        [idlePid],
      );
      expect(terminated.rows[0]?.ok).toBe(true);

      await poolError;

      expect(log).toHaveBeenCalledWith("database pool error", {
        code: "57P01",
        type: "Error",
      });
      const serialized = JSON.stringify(log.mock.calls);
      expect(serialized).not.toContain("terminating connection");
      expect(serialized).not.toContain("administrator command");
      expect(serialized).not.toContain("ea_app");

      // The next query opens a fresh connection on a new PostgreSQL backend.
      const second = await pool.query<{ pid: number; ok: number }>(
        "SELECT pg_backend_pid() AS pid, 1 AS ok",
      );
      expect(second.rows[0]?.ok).toBe(1);
      expect(second.rows[0]?.pid).not.toBe(idlePid);
    } finally {
      await pool.end();
    }
  });

  it("rejects an interrupted in-flight query cleanly and serves the next query on a fresh backend", async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error("DATABASE_URL is required");

    vi.spyOn(console, "error").mockImplementation(() => {});
    const pool = createPool(databaseUrl);

    try {
      const client = await pool.connect();
      const {
        rows: [row],
      } = await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      const activePid = row?.pid;
      expect(typeof activePid).toBe("number");

      const inFlight = client.query("SELECT pg_sleep(5)");
      const rejection = expect(inFlight).rejects.toMatchObject({
        code: "57P01",
      });

      await sql().query("SELECT pg_terminate_backend($1)", [activePid]);
      await rejection;

      // Pass an error when releasing a broken client so pg discards it.
      client.release(true);

      const recovered = await pool.query<{ pid: number; ok: number }>(
        "SELECT pg_backend_pid() AS pid, 1 AS ok",
      );
      expect(recovered.rows[0]?.ok).toBe(1);
      expect(recovered.rows[0]?.pid).not.toBe(activePid);
    } finally {
      await pool.end();
    }
  });

  it("fails the transaction, not the process, when the backend ends between two of its statements", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const db = getDb();
    let pid: number | undefined;
    // Without a listener, the lost connection is an uncaught exception, which
    // ends the worker and makes this run fail.
    await expect(
      db.transaction(async (tx) => {
        const { rows } = await tx.execute<{ pid: number }>(
          "SELECT pg_backend_pid() AS pid",
        );
        pid = rows[0]?.pid;
        await sql().query("SELECT pg_terminate_backend($1)", [pid]);
        await vi.waitFor(() =>
          expect(log).toHaveBeenCalledWith("database pool error", {
            code: "57P01",
            type: "Error",
          }),
        );
        await tx.execute("SELECT 1");
      }),
    ).rejects.toThrow();
    expect(log).toHaveBeenCalledWith("database pool error", {
      code: "57P01",
      type: "Error",
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain("administrator");

    const { rows } = await db.$client.query<{ pid: number }>(
      "SELECT pg_backend_pid() AS pid",
    );
    expect(rows[0]?.pid).not.toBe(pid);
  });

  it("recovers the shared getDb() singleton after its idle backend is terminated", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const db = getDb();

    const first = await db.$client.query<{ pid: number }>(
      "SELECT pg_backend_pid() AS pid",
    );
    const idlePid = first.rows[0]?.pid;
    expect(typeof idlePid).toBe("number");

    const terminated = await sql().query<{ ok: boolean }>(
      "SELECT pg_terminate_backend($1) AS ok",
      [idlePid],
    );
    expect(terminated.rows[0]?.ok).toBe(true);

    // Wait briefly so the idle socket receives PostgreSQL's 57P01 notice.
    await vi.waitFor(() => {
      expect(log).toHaveBeenCalledWith("database pool error", {
        code: "57P01",
        type: "Error",
      });
    });

    const second = await db.$client.query<{ pid: number; ok: number }>(
      "SELECT pg_backend_pid() AS pid, 1 AS ok",
    );
    expect(second.rows[0]?.ok).toBe(1);
    expect(second.rows[0]?.pid).not.toBe(idlePid);
  });
});

describe("a database that stops answering", () => {
  const databaseUrl = process.env.DATABASE_URL ?? "";
  /** Those of the web, shorter. */
  const waits = { connect: 1_000, statement: 1_000, answer: 300 };
  const PLACES = 10;

  it("lets several statements sent together to a transaction take their time each", async () => {
    vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    const pool = createPool(databaseUrl, waits);
    try {
      // 1,500 ms in all, over the 1,300 that one statement may take.
      await expect(
        createDb(pool).transaction((tx) =>
          Promise.all([
            tx.execute("SELECT pg_sleep(0.5)"),
            tx.execute("SELECT pg_sleep(0.5)"),
            tx.execute("SELECT pg_sleep(0.5)"),
          ]),
        ),
      ).resolves.toHaveLength(3);
      // PostgreSQL itself cancels the one that takes too long.
      await expect(pool.query("SELECT pg_sleep(5)")).rejects.toMatchObject({
        code: "57014",
      });
    } finally {
      await pool.end();
    }
  });

  it.each([
    ["is cut at BEGIN", "begin", "cut", "SELECT 1"],
    ["goes silent at BEGIN", "begin", "silent", "SELECT 1"],
    ["is cut inside", "SELECT 1", "cut", "SELECT 1"],
    ["goes silent inside", "SELECT 1", "silent", "SELECT 1"],
    ["goes silent at COMMIT", "commit", "silent", "SELECT 1"],
    ["goes silent at ROLLBACK", "rollback", "silent", "SELECT 1/0"],
    ["is cut at ROLLBACK", "rollback", "cut", "SELECT 1/0"],
    ["never says it is ready", "SELECT 1/0", "never ready", "SELECT 1/0"],
  ] as const)(
    "recovers every place when a transaction %s",
    async (_name, text, becomes, statement) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const database = await startUnreliableDatabase(databaseUrl);
      const pool = createPool(database.url, waits);
      const db = createDb(pool);
      try {
        for (let round = 0; round <= PLACES; round++) {
          database.set("open");
          await pool.query("SELECT 2");
          database.when(text, becomes);
          const start = Date.now();
          await expect(
            db.transaction((tx) => tx.execute(statement)),
          ).rejects.toThrow();
          expect(Date.now() - start).toBeLessThan(3_000);
          expect([pool.totalCount, pool.idleCount]).toEqual([0, 0]);
        }
        database.set("open");
        const { rows } = await db.transaction((tx) =>
          tx.execute<{ ok: number }>("SELECT 1 AS ok"),
        );
        expect(rows).toEqual([{ ok: 1 }]);
        expect([pool.totalCount, pool.idleCount]).toEqual([1, 1]);
      } finally {
        await pool.end();
        await database.stop();
      }
    },
  );
});
