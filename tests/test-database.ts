import { rmSync } from "node:fs";
import { closeDb, grantRuntimeAccess, runMigrations } from "@ea/db";
import { installJobsSchema } from "@ea/jobs";
import pg from "pg";

/** `ea_e2e_<n>` belongs to slot n of a parallel local run (scripts/e2e-parallel.mjs). */
type TestDatabase = "ea_test" | "ea_e2e" | `ea_e2e_${number}`;

const TEST_DATABASE = /^ea_(test|e2e(_\d+)?)$/;

// Migrations provision the cluster-wide ea_app login, so slots take turns.
const SETUP_LOCK = 7_310_001;

/**
 * Slot of this end-to-end run. Each slot has its own port, database, outbox
 * and files, so several runs (or worktrees) can share one PostgreSQL.
 */
export function e2eSlot(value = process.env.E2E_SLOT): {
  id: number;
  port: number;
  database: TestDatabase;
  suffix: string;
} {
  const id = value === undefined || value === "" ? 0 : Number(value);
  if (!Number.isInteger(id) || id < 0 || id > 99) {
    throw new Error("E2E_SLOT must be an integer between 0 and 99");
  }
  return id === 0
    ? { id, port: 3100, database: "ea_e2e", suffix: "" }
    : { id, port: 3100 + id, database: `ea_e2e_${id}`, suffix: `-${id}` };
}

export function testDatabaseEnv(database: TestDatabase) {
  for (const file of [".env", ".env.admin"]) {
    try {
      process.loadEnvFile(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  function testUrl(key: "DATABASE_URL" | "DATABASE_ADMIN_URL") {
    const value = process.env[key];
    if (!value)
      throw new Error(`${key} is required for ${database} (see README)`);
    const url = new URL(value);
    url.pathname = `/${database}`;
    return url.toString();
  }
  return {
    DATABASE_URL: testUrl("DATABASE_URL"),
    DATABASE_ADMIN_URL: testUrl("DATABASE_ADMIN_URL"),
  };
}

/** Recreates only the dedicated test database, then provisions both logins. */
export async function recreateTestDatabase(
  database: TestDatabase,
): Promise<void> {
  if (!TEST_DATABASE.test(database)) {
    throw new Error("only dedicated test databases can be recreated");
  }
  const adminUrl = new URL(process.env.DATABASE_ADMIN_URL ?? "");
  const appUrl = new URL(process.env.DATABASE_URL ?? "");
  if ([adminUrl, appUrl].some((url) => url.pathname !== `/${database}`)) {
    throw new Error(`tests must run against ${database}`);
  }
  const maintenanceUrl = new URL(adminUrl);
  maintenanceUrl.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: maintenanceUrl.toString() });
  try {
    await admin.connect();
    // Session lock: released when this connection ends.
    await admin.query("SELECT pg_advisory_lock($1)", [SETUP_LOCK]);
    await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${database}`);
    rmSync(process.env.EMAIL_OUTBOX_FILE ?? "", { force: true });
    try {
      await runMigrations();
    } finally {
      await closeDb();
    }
    await installJobsSchema(adminUrl.toString());
    await grantRuntimeAccess();
  } finally {
    await admin.end();
  }
}
