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

/**
 * A pool that survives the database dropping an idle connection (a restart,
 * a failover): node-postgres emits `error` on the pool and, without a
 * listener, Node treats it as an uncaught exception. The pool has already
 * discarded the broken client; the next query opens a new one.
 */
export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString });
  pool.on("error", logPoolError);
  return pool;
}

function openDb(connectionString: string) {
  hideQueryDetails();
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
