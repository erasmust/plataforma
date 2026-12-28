import net from "node:net";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPool } from "./client.ts";

/** Just enough PostgreSQL to accept a session and then answer, or not. */
function message(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(5);
  head.write(type);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}
const READY = message("Z", Buffer.from("I"));
const EMPTY = message("C", Buffer.from("SELECT 0\0"));

const server = { accepts: true, answers: true, startups: [] as string[] };
const sockets = new Set<net.Socket>();
const listener = net.createServer((socket) => {
  sockets.add(socket);
  socket.on("error", () => {});
  socket.on("close", () => sockets.delete(socket));
  let started = false;
  socket.on("data", (data) => {
    if (!started) {
      started = true;
      server.startups.push(data.toString("latin1"));
      if (server.accepts)
        socket.write(Buffer.concat([message("R", Buffer.alloc(4)), READY]));
    } else if (
      server.answers &&
      ["Q", "P"].includes(String.fromCharCode(Number(data[0])))
    ) {
      socket.write(Buffer.concat([EMPTY, READY]));
    }
  });
});

let url = "";
beforeEach(async () => {
  Object.assign(server, { accepts: true, answers: true, startups: [] });
  await new Promise<void>((done) => listener.listen(0, "127.0.0.1", done));
  url = `postgres://app@127.0.0.1:${(listener.address() as net.AddressInfo).port}/none`;
  // Only the long waits are faked: sockets keep their real time.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  for (const socket of sockets) socket.destroy();
  await new Promise((done) => listener.close(done));
});

/** Lets the sockets deliver what they carry. */
const settle = async () => {
  for (let i = 0; i < 50; i++) await new Promise((done) => setImmediate(done));
};
const outcomeOf = (work: Promise<unknown>) => {
  const outcome = { state: "waiting" };
  work.then(
    () => {
      outcome.state = "done";
    },
    () => {
      outcome.state = "failed";
    },
  );
  return outcome;
};

describe("waits of the web", () => {
  beforeEach(() => vi.stubEnv("NEXT_RUNTIME", "nodejs"));

  it("gives up on a database that accepts the connection and says nothing", async () => {
    server.accepts = false;
    const pool = createPool(url);
    const outcome = outcomeOf(pool.query("select 1"));
    await settle();
    await vi.advanceTimersByTimeAsync(9_000);
    await settle();
    expect(outcome.state).toBe("waiting");
    await vi.advanceTimersByTimeAsync(2_000);
    await settle();
    expect(outcome.state).toBe("failed");
    await pool.end();
  });

  it.each([
    [
      "a query",
      (pool: ReturnType<typeof createPool>) => pool.query("select 1"),
    ],
    [
      "a transaction that cannot begin",
      (pool: ReturnType<typeof createPool>) =>
        drizzle(pool).transaction(async (tx) => tx.execute("select 1")),
    ],
  ])(
    "cuts %s left without an answer, keeps no broken connection and recovers",
    async (_name, work) => {
      const pool = createPool(url);
      await pool.query("select 1");
      server.answers = false;
      // More than the ten places of the pool.
      for (let round = 0; round < 3; round++) {
        const outcomes = Array.from({ length: 5 }, () => outcomeOf(work(pool)));
        await settle();
        await vi.advanceTimersByTimeAsync(24_000);
        await settle();
        expect(outcomes.map((o) => o.state)).toEqual(Array(5).fill("waiting"));
        await vi.advanceTimersByTimeAsync(2_000);
        await settle();
        expect(outcomes.map((o) => o.state)).toEqual(Array(5).fill("failed"));
        expect(pool.totalCount).toBe(0);
      }
      server.answers = true;
      await expect(pool.query("select 1")).resolves.toBeDefined();
      await pool.end();
    },
  );

  it("asks PostgreSQL to cancel first, and leaves a connection at rest alone", async () => {
    const pool = createPool(url);
    const client = await pool.connect();
    await client.query("select 1");
    expect(server.startups[0]).toContain("statement_timeout\u000020000\u0000");
    // Work of our own between two statements is not the database being silent.
    await vi.advanceTimersByTimeAsync(120_000);
    await settle();
    await expect(client.query("select 1")).resolves.toBeDefined();
    client.release();
    await pool.end();
  });
});

describe("waits of migrations, the worker and commands", () => {
  it("lets a statement take as long as it needs", async () => {
    vi.stubEnv("NEXT_RUNTIME", undefined);
    const pool = createPool(url);
    await pool.query("select 1");
    server.answers = false;
    const outcome = outcomeOf(pool.query("select 1"));
    await settle();
    await vi.advanceTimersByTimeAsync(3 * 3_600_000);
    await settle();
    expect(outcome.state).toBe("waiting");
    expect(server.startups[0]).not.toContain("statement_timeout");
    for (const socket of sockets) socket.destroy();
    await settle();
    expect(outcome.state).toBe("failed");
    await pool.end();
  });
});
