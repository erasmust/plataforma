import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { z } from "zod";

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
type DatabaseWaits = {
  /** To get a connection, including one that the pool has in use. */
  connect: number;
  /** For each statement. Without it, a statement may take as long as needed. */
  statement?: number;
};

/** Migrations, the worker and the commands: a statement may be a long one. */
const TASK_WAITS: DatabaseWaits = { connect: 60_000 };
/** Somebody is looking at the screen: better an error than an endless wait. */
const REQUEST_WAITS: DatabaseWaits = {
  connect: 10_000,
  statement: 20_000,
};
/** What the database has to cancel a statement before the socket is cut. */
const CANCEL_GRACE = 5_000;

/**
 * PostgreSQL cancels a slow statement by itself. When it does not even answer
 * (a dead network), only this side can stop waiting: it closes the connection,
 * which rejects the statement, and frees its place in the pool.
 */
function closeSilentConnections(pool: pg.Pool, limit: number): void {
  const inUse = new Set<pg.PoolClient>();
  pool.on("acquire", (client) => inUse.add(client));
  pool.on("release", (_error, client) => inUse.delete(client));
  pool.on("connect", (client) => {
    let timer: NodeJS.Timeout | undefined;
    const send = client.query.bind(client) as (...args: unknown[]) => unknown;
    client.query = ((...args: unknown[]) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // With a statement running, `end` cuts the socket without waiting.
        void (client as unknown as pg.Client).end().catch(() => {});
      }, limit);
      return send(...args);
    }) as typeof client.query;
    client.on("drain", () => clearTimeout(timer));
    client.on("end", () => {
      clearTimeout(timer);
      if (!inUse.has(client)) return;
      // A transaction that could not even begin never gives its client back.
      client.release(true);
      client.release = () => {};
    });
  });
}

/**
 * A pool that survives the database dropping a connection (a restart, a
 * failover): node-postgres emits `error` on the pool and, without a
 * listener, Node treats it as an uncaught exception. The pool has already
 * discarded the broken client; the next query opens a new one.
 */
export function createPool(connectionString: string): pg.Pool {
  // Next.js sets NEXT_RUNTIME in the web server and nobody else does.
  const { connect, statement } = process.env.NEXT_RUNTIME
    ? REQUEST_WAITS
    : TASK_WAITS;
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: connect,
    statement_timeout: statement,
  });
  pool.on("error", logPoolError);
  // The pool only listens to idle clients. One in use, between two statements
  // of a transaction, can lose its connection too: the next statement fails.
  pool.on("acquire", (client) => client.on("error", logPoolError));
  pool.on("release", (_error, client) => client.off("error", logPoolError));
  if (statement) closeSilentConnections(pool, statement + CANCEL_GRACE);
  return pool;
}

function openDb(connectionString: string) {
  const pool = createPool(connectionString);
  return { pool, db: drizzle(pool) };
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
