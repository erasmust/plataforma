import type { EventEmitter } from "node:events";
import type { Socket } from "node:net";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { z } from "zod";
import { hideQueryDetails } from "./query-errors.ts";

export function readDatabaseUrl(
  key: "DATABASE_URL" | "DATABASE_ADMIN_URL",
): string {
  const parsed = z
    .url({ protocol: /^postgres(ql)?$/ })
    .safeParse(process.env[key]);
  if (!parsed.success) throw new Error(`${key} must be a PostgreSQL URL`);
  return parsed.data;
}

function logPoolError(error: unknown): void {
  const code =
    error && typeof error === "object" && "code" in error
      ? error.code
      : undefined;
  // Error messages and query details may include personal data.
  console.error("database pool error", {
    code:
      typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : undefined,
    type: error instanceof Error ? "Error" : "UnknownError",
  });
}

/** How long to wait for the database before giving up, in milliseconds. */
export type DatabaseWaits = {
  /** To get a connection, including one that the pool has in use. */
  connect: number;
  /** For PostgreSQL to run each statement. Without it, as long as it needs. */
  statement?: number;
  /** Beyond that, for its answer to arrive before the socket is cut. */
  answer: number;
};

/** Migrations, the worker and the commands: a statement may be a long one. */
const TASK_WAITS: DatabaseWaits = { connect: 60_000, answer: 5_000 };
/** Somebody is looking at the screen: better an error than an endless wait. */
const REQUEST_WAITS: DatabaseWaits = {
  connect: 10_000,
  statement: 20_000,
  answer: 5_000,
};

/** What node-postgres has and its types leave out. */
type Wire = {
  /** PostgreSQL has answered everything it was sent. */
  readyForQuery: boolean;
  connection: EventEmitter & { stream: Socket };
};
const wireOf = (client: pg.PoolClient) => client as unknown as Wire;

/**
 * PostgreSQL cancels a slow statement by itself (`statement_timeout`). When it
 * does not even answer, only this side can stop waiting: it cuts the socket,
 * which rejects whatever was waiting on that connection.
 *
 * `query_timeout` of node-postgres does not serve here: it also counts the time
 * a statement waits behind another one, and it leaves the connection open.
 */
function cutWhenSilent(client: pg.PoolClient, waits: DatabaseWaits): void {
  const wire = wireOf(client);
  let timer: NodeJS.Timeout | undefined;
  let cut: NodeJS.Immediate | undefined;
  const stop = () => {
    clearTimeout(timer);
    clearImmediate(cut);
    timer = undefined;
  };
  const wait = (limit: number) => {
    stop();
    timer = setTimeout(() => {
      // If this process was busy, the answer may be there, still unread: Node
      // reads it before running this, and then `stop` cancels it.
      cut = setImmediate(() => wire.connection.stream.destroy());
    }, limit);
    timer.unref();
  };
  const { statement, answer } = waits;
  if (statement) {
    const send = client.query.bind(client) as (...args: unknown[]) => unknown;
    client.query = ((...args: unknown[]) => {
      const sent = send(...args);
      if (!timer && !wire.readyForQuery) wait(statement + answer);
      return sent;
    }) as typeof client.query;
  }
  // Every statement ends with this message, and the next one starts then.
  wire.connection.on("readyForQuery", () => {
    if (statement && !wire.readyForQuery) wait(statement + answer);
    else stop();
  });
  // An error is not the end of a statement until PostgreSQL is ready again.
  wire.connection.on("errorMessage", () => wait(answer));
  client.on("drain", stop);
  client.on("end", stop);
}

/**
 * A pool that survives the database dropping a connection (a restart, a
 * failover): node-postgres emits `error` on the pool and, without a
 * listener, Node treats it as an uncaught exception. The pool has already
 * discarded the broken client; the next query opens a new one.
 */
export function createPool(
  connectionString: string,
  // Next.js sets NEXT_RUNTIME in the web server and nobody else does.
  waits: DatabaseWaits = process.env.NEXT_RUNTIME ? REQUEST_WAITS : TASK_WAITS,
): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: waits.connect,
    statement_timeout: waits.statement,
    // The system notices a network that died during a long statement.
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    // With a hook, even an empty one, the pool lends a new client once it is
    // ready, not in the middle of connecting: `release` below relies on it.
    onConnect: async () => {},
  });
  pool.on("error", logPoolError);
  pool.on("connect", (client) => cutWhenSilent(client, waits));
  // The pool only listens to idle clients. One in use, between two statements
  // of a transaction, can lose its connection too: the next statement fails.
  pool.on("acquire", (client) => client.on("error", logPoolError));
  pool.on("release", (error, client) => {
    client.off("error", logPoolError);
    const wire = wireOf(client);
    if (error || (wire.readyForQuery && client.getTransactionStatus() === "I"))
      return;
    // Somebody else would get an unfinished statement or transaction. The pool
    // discards a client that is ending.
    void (client as unknown as pg.Client).end();
    wire.connection.stream.destroy();
  });
  return pool;
}

/**
 * Drizzle over a pool. Its own `transaction` never gives back a connection
 * whose BEGIN failed, so here the connection is taken, and always given back
 * once, outside of it.
 */
export function createDb<
  TSchema extends Record<string, unknown> = Record<string, never>,
>(pool: pg.Pool, schema?: TSchema) {
  const db = drizzle(pool, { schema });
  db.transaction = async (run, config) => {
    const client = await pool.connect();
    try {
      return await drizzle(client, { schema }).transaction(run, config);
    } finally {
      client.release();
    }
  };
  return db;
}

function openDb(connectionString: string) {
  hideQueryDetails();
  const pool = createPool(connectionString);
  return { pool, db: createDb(pool) };
}

export type Db = NodePgDatabase;
/** The argument received by `db.transaction(async (tx) => ...)`. */
export type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

let runtime: ReturnType<typeof openDb> | undefined;
let admin: ReturnType<typeof openDb> | undefined;

/** Lazy singleton. Validates DATABASE_URL on first use. */
export function getDb(): Db {
  runtime ??= openDb(readDatabaseUrl("DATABASE_URL"));
  return runtime.db;
}

/** Separate connection for migrations and administrative commands. */
export function getAdminDb(): Db {
  admin ??= openDb(readDatabaseUrl("DATABASE_ADMIN_URL"));
  return admin.db;
}

export async function closeDb(): Promise<void> {
  const pools = [runtime?.pool, admin?.pool];
  runtime = undefined;
  admin = undefined;
  await Promise.all(pools.map((pool) => pool?.end()));
}
