import net from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDb, createPool } from "./client.ts";

/** Just enough PostgreSQL to accept a session and then answer, or not. */
function message(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(5);
  head.write(type);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}
const ready = (status: string) => message("Z", Buffer.from(status));
const FAILED = message(
  "E",
  Buffer.from("SERROR\0VERROR\0CXX000\0Msynthetic\0\0"),
);
const EMPTY = message("C", Buffer.from("SELECT 0\0"));

/** What the server does with a statement; by default it runs it. */
type Reply = "run" | "fail" | "fail without ready" | "silence" | "close";
const server = {
  accepts: true,
  reply: (_statement: string): Reply => "run",
  startups: [] as string[],
};
const sockets = new Set<net.Socket>();
// Like PostgreSQL, it sends each message at once.
const listener = net.createServer({ noDelay: true }, (socket) => {
  sockets.add(socket);
  socket.on("error", () => {});
  socket.on("close", () => sockets.delete(socket));
  let started = false;
  let status = "I";
  socket.on("data", (data) => {
    if (!started) {
      started = true;
      server.startups.push(data.toString("latin1"));
      if (server.accepts)
        socket.write(
          Buffer.concat([message("R", Buffer.alloc(4)), ready(status)]),
        );
    } else if (["Q", "P"].includes(String.fromCharCode(Number(data[0])))) {
      const statement =
        /(begin|commit|rollback|select \w+)/i.exec(
          data.toString("latin1"),
        )?.[0] ?? "";
      const reply = server.reply(statement);
      if (reply === "close") socket.destroy();
      if (reply === "fail" && status === "T") status = "E";
      if (reply === "run" && statement === "begin") status = "T";
      if (reply === "run" && /commit|rollback/.test(statement)) status = "I";
      if (reply === "run") socket.write(Buffer.concat([EMPTY, ready(status)]));
      if (reply === "fail")
        socket.write(Buffer.concat([FAILED, ready(status)]));
      if (reply === "fail without ready") socket.write(FAILED);
    }
  });
});

let url = "";
beforeEach(async () => {
  Object.assign(server, {
    accepts: true,
    reply: () => "run",
    startups: [],
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  await new Promise<void>((done) => listener.listen(0, "127.0.0.1", done));
  url = `postgres://app@127.0.0.1:${(listener.address() as net.AddressInfo).port}/none`;
  // Only the long waits are faked: sockets keep their real time.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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
        createDb(pool).transaction(async (tx) => tx.execute("select 1")),
    ],
  ])(
    "cuts %s left without an answer, keeps no broken connection and recovers",
    async (_name, work) => {
      const pool = createPool(url);
      await pool.query("select 1");
      server.reply = () => "silence";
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
      server.reply = () => "run";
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

  it("counts each statement from when it starts, not while it waits for another", async () => {
    const pool = createPool(url);
    const client = await pool.connect();
    server.reply = () => "silence";
    const both = ["select one", "select two"].map((text) =>
      outcomeOf(client.query(text)),
    );
    const answer = async () => {
      await vi.advanceTimersByTimeAsync(15_000);
      for (const socket of sockets)
        socket.write(Buffer.concat([EMPTY, ready("I")]));
      await settle();
    };
    await settle();
    await answer();
    expect(both.map((o) => o.state)).toEqual(["done", "waiting"]);
    // 30 seconds in all: more than the limit of one statement.
    await answer();
    expect(both.map((o) => o.state)).toEqual(["done", "done"]);
    client.release();
    expect(pool.idleCount).toBe(1);

    // The second one has a limit of its own.
    const late = [client, client].map(() => outcomeOf(pool.query("select 1")));
    await settle();
    await vi.advanceTimersByTimeAsync(26_000);
    await settle();
    expect(late.map((o) => o.state)).toEqual(["failed", "failed"]);
    await pool.end();
  });
});

describe.each([
  ["the web", "nodejs"],
  ["migrations, the worker and commands", undefined],
])("connections of %s after a failure", (_name, runtime) => {
  beforeEach(() => vi.stubEnv("NEXT_RUNTIME", runtime));

  // Each case fails more times than the places of the pool.
  it.each<[string, Record<string, Reply>, number]>([
    ["BEGIN loses the connection", { begin: "close" }, 0],
    ["a statement loses the connection", { "select 1": "close" }, 0],
    ["COMMIT loses the connection", { commit: "close" }, 0],
    [
      "ROLLBACK is rejected and the transaction stays aborted",
      { "select 1": "fail", rollback: "fail" },
      0,
    ],
    [
      "PostgreSQL never says it is ready after an error",
      { "select 1": "fail without ready" },
      0,
    ],
    // PostgreSQL is ready and in no transaction: as good as new.
    ["BEGIN is rejected", { begin: "fail" }, 1],
    ["only the statement fails", { "select 1": "fail" }, 1],
  ])(
    "when %s, frees the place once and keeps no broken connection",
    async (_case, replies, kept) => {
      const pool = createPool(url);
      const db = createDb(pool);
      const released = vi.fn();
      pool.on("release", released);
      for (let round = 1; round <= 12; round++) {
        server.reply = (statement) => replies[statement] ?? "run";
        const outcome = outcomeOf(
          db.transaction(async (tx) => tx.execute("select 1")),
        );
        await settle();
        await vi.advanceTimersByTimeAsync(6_000);
        await settle();
        expect(outcome.state).toBe("failed");
        expect(released).toHaveBeenCalledTimes(round);
        expect(pool.totalCount).toBe(kept);
        expect(pool.idleCount).toBe(kept);
      }
      server.reply = () => "run";
      const client = await pool.connect();
      expect(client.getTransactionStatus()).toBe("I");
      client.release();
      await expect(
        db.transaction(async (tx) => tx.execute("select 1")),
      ).resolves.toBeDefined();
      await pool.end();
    },
  );

  it("does not cut a connection whose answer arrived while the process was busy", async () => {
    const pool = createPool(url);
    const client = await pool.connect();
    server.reply = () => "fail without ready";
    await expect(client.query("select 1")).rejects.toThrow("synthetic");
    // The answer is there, but the timer runs before anybody reads it. As with
    // a real timer, Node has yet to look at the sockets in this turn.
    await new Promise((done) => setImmediate(done));
    for (const socket of sockets) socket.write(ready("I"));
    vi.advanceTimersByTime(5_000);
    await settle();
    server.reply = () => "run";
    await expect(client.query("select 1")).resolves.toBeDefined();
    client.release();
    expect(pool.idleCount).toBe(1);
    await pool.end();
  });

  it("keeps a good connection that arrives after whoever asked for it gave up", async () => {
    const pool = createPool(url);
    const connect = runtime ? 10_000 : 60_000;
    const taken = await Promise.all(
      Array.from({ length: 10 }, () => pool.connect()),
    );
    const late = outcomeOf(pool.connect());
    await vi.advanceTimersByTimeAsync(connect - 1_000);
    // A place becomes free, but the new connection takes its time.
    server.accepts = false;
    const known = new Set(sockets);
    taken.pop()?.release(true);
    await settle();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(late.state).toBe("failed");
    for (const socket of sockets)
      if (!known.has(socket))
        socket.write(
          Buffer.concat([message("R", Buffer.alloc(4)), ready("I")]),
        );
    await settle();
    expect([pool.totalCount, pool.idleCount]).toEqual([10, 1]);
    for (const client of taken) client.release();
    await pool.end();
  });

  it("does not lend a connection given back in the middle of something", async () => {
    const pool = createPool(url);
    const open = await pool.connect();
    await open.query("begin");
    open.release();
    expect(pool.totalCount).toBe(0);
    const busy = await pool.connect();
    server.reply = () => "silence";
    const outcome = outcomeOf(busy.query("select 1"));
    busy.release();
    await settle();
    expect(outcome.state).toBe("failed");
    expect(pool.totalCount).toBe(0);
    await pool.end();
  });
});

describe("waits of migrations, the worker and commands", () => {
  it("lets a statement take as long as it needs", async () => {
    vi.stubEnv("NEXT_RUNTIME", undefined);
    const pool = createPool(url);
    await pool.query("select 1");
    server.reply = () => "silence";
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
