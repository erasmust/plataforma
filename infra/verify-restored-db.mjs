import { setTimeout } from "node:timers/promises";
import pg from "pg";

export const REQUIRED_SCHEMAS = [
  "identity",
  "audit",
  "institutions",
  "sources",
  "catalog",
  "mobility",
  "memory",
  "ai_port",
  "engine",
  "jobs",
];

export const REQUIRED_TRIGGERS = [
  { schema: "audit", table: "event", trigger: "audit_event_append_only" },
  { schema: "institutions", table: "rule", trigger: "rule_append_only" },
  {
    schema: "catalog",
    table: "course_edition",
    trigger: "course_edition_guard",
  },
  {
    schema: "catalog",
    table: "course_edition_embedding",
    trigger: "course_edition_embedding_append_only",
  },
  {
    schema: "mobility",
    table: "proposal_version",
    trigger: "proposal_version_immutable",
  },
  {
    schema: "memory",
    table: "analysis_memory",
    trigger: "analysis_memory_guard",
  },
  { schema: "ai_port", table: "ai_run", trigger: "ai_run_append_only" },
  {
    schema: "ai_port",
    table: "ai_budget_reservation",
    trigger: "ai_budget_reservation_append_only",
  },
  {
    schema: "ai_port",
    table: "ai_budget_settlement",
    trigger: "ai_budget_settlement_append_only",
  },
  {
    schema: "ai_port",
    table: "ai_budget_reconciliation",
    trigger: "ai_budget_reconciliation_append_only",
  },
];

const APP_READ_PROBES = [
  'SELECT id FROM identity."user" LIMIT 0',
  "SELECT version FROM jobs.version LIMIT 0",
  "SELECT id FROM institutions.institution LIMIT 0",
  "SELECT id FROM engine.analysis LIMIT 0",
];

function validateUrls(adminUrl, appUrl) {
  if (!adminUrl || !appUrl) {
    throw new Error("Both DATABASE_ADMIN_URL and DATABASE_URL are required");
  }
  const parsedAdmin = new URL(adminUrl);
  const parsedApp = new URL(appUrl);
  if (parsedApp.username !== "ea_app") {
    throw new Error("DATABASE_URL must connect as the ea_app login");
  }
  if (
    parsedAdmin.host !== parsedApp.host ||
    parsedAdmin.pathname !== parsedApp.pathname
  ) {
    throw new Error(
      "DATABASE_ADMIN_URL and DATABASE_URL must target the same restored database",
    );
  }
}

export async function verifyRestoredDatabase({
  adminUrl,
  appUrl,
  expectedDatabase,
  requireSsl = false,
  minMigrations = 1,
}) {
  validateUrls(adminUrl, appUrl);

  const admin = new pg.Client({ connectionString: adminUrl });
  let database;
  let adminSsl = false;
  let appliedMigrations = 0;

  try {
    await admin.connect();
    const {
      rows: [context],
    } = await admin.query(
      `SELECT current_database() AS database,
              COALESCE((SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()), false) AS ssl,
              current_setting('ssl') AS server_ssl`,
    );
    database = context?.database;
    adminSsl = Boolean(context?.ssl);

    if (expectedDatabase && database !== expectedDatabase) {
      throw new Error(
        `Expected database ${expectedDatabase}, connected to ${String(database)}`,
      );
    }
    if (requireSsl && !adminSsl) {
      throw new Error("Expected TLS/SSL on the restored admin connection");
    }

    const { rows: schemaRows } = await admin.query(
      `SELECT schema_name
         FROM information_schema.schemata
        WHERE schema_name = ANY($1::text[])`,
      [REQUIRED_SCHEMAS],
    );
    const presentSchemas = new Set(schemaRows.map((row) => row.schema_name));
    const missingSchemas = REQUIRED_SCHEMAS.filter(
      (schema) => !presentSchemas.has(schema),
    );
    if (missingSchemas.length > 0) {
      throw new Error(
        `Restored database is missing required schemas: ${missingSchemas.join(", ")}`,
      );
    }

    const {
      rows: [migrationRow],
    } = await admin.query(
      "SELECT COUNT(*)::int AS count FROM drizzle.__drizzle_migrations",
    );
    appliedMigrations = migrationRow?.count ?? 0;
    if (appliedMigrations < minMigrations) {
      throw new Error(
        `Expected at least ${minMigrations} applied Drizzle migrations, found ${appliedMigrations}`,
      );
    }

    await admin.query("SELECT version FROM jobs.version LIMIT 1");

    const { rows: triggerRows } = await admin.query(
      `SELECT n.nspname AS schema_name,
              c.relname AS table_name,
              t.tgname AS trigger_name,
              t.tgenabled AS enabled
         FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE NOT t.tgisinternal`,
    );
    const enabledTriggers = new Set(
      triggerRows
        .filter((row) => row.enabled !== "D")
        .map(
          (row) => `${row.schema_name}.${row.table_name}.${row.trigger_name}`,
        ),
    );
    const missingTriggers = REQUIRED_TRIGGERS.filter(
      ({ schema, table, trigger }) =>
        !enabledTriggers.has(`${schema}.${table}.${trigger}`),
    );
    if (missingTriggers.length > 0) {
      throw new Error(
        `Restored database is missing enabled protection triggers: ${missingTriggers
          .map(({ schema, table, trigger }) => `${schema}.${table}.${trigger}`)
          .join(", ")}`,
      );
    }

    const {
      rows: [roleRow],
    } = await admin.query(
      `SELECT rolcanlogin AS can_login,
              NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) AS restricted
         FROM pg_roles
        WHERE rolname = 'ea_app'`,
    );
    if (!roleRow?.can_login || !roleRow?.restricted) {
      throw new Error("Expected restricted ea_app login role after restore");
    }
  } finally {
    await admin.end();
  }

  const app = new pg.Client({ connectionString: appUrl });
  let appSsl = false;
  let auditDeleteDenied = false;

  try {
    await app.connect();
    const {
      rows: [appContext],
    } = await app.query(
      `SELECT current_user AS login,
              COALESCE((SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()), false) AS ssl`,
    );
    if (appContext?.login !== "ea_app") {
      throw new Error(
        `Expected ea_app login on restored database, got ${String(appContext?.login)}`,
      );
    }
    appSsl = Boolean(appContext?.ssl);
    if (requireSsl && !appSsl) {
      throw new Error("Expected TLS/SSL on the restored ea_app connection");
    }

    for (const probe of APP_READ_PROBES) {
      await app.query(probe);
    }

    // Confirm least-privilege grants survived the restore: ea_app cannot delete audit rows.
    await app.query("BEGIN");
    try {
      await app.query("DELETE FROM audit.event WHERE false");
      await app.query("ROLLBACK");
      throw new Error("Expected ea_app DELETE on audit.event to be denied");
    } catch (error) {
      await app.query("ROLLBACK").catch(() => {});
      if (error?.code === "42501") {
        auditDeleteDenied = true;
      } else {
        throw error;
      }
    }
  } finally {
    await app.end();
  }

  return {
    database,
    sslActive: adminSsl && appSsl,
    schemasChecked: REQUIRED_SCHEMAS.length,
    appliedMigrations,
    triggersVerified: REQUIRED_TRIGGERS.length,
    appRoleVerified: true,
    auditDeleteDenied,
  };
}

function parseCliArgs(argv) {
  let expectedDatabase;
  let requireSsl = false;
  let maxAttempts = 1;
  let retryDelayMs = 20_000;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--database") {
      expectedDatabase = argv[index + 1];
      index += 1;
    } else if (token === "--require-ssl") {
      requireSsl = true;
    } else if (token === "--retries") {
      maxAttempts = Number.parseInt(argv[index + 1] ?? "1", 10);
      index += 1;
    } else if (token === "--retry-delay-ms") {
      retryDelayMs = Number.parseInt(argv[index + 1] ?? "20000", 10);
      index += 1;
    } else {
      throw new Error(`Unexpected argument: ${token}`);
    }
  }

  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error("--retries must be a positive integer");
  }
  if (!Number.isInteger(retryDelayMs) || retryDelayMs < 0) {
    throw new Error("--retry-delay-ms must be a non-negative integer");
  }
  return { expectedDatabase, requireSsl, maxAttempts, retryDelayMs };
}

if (import.meta.main) {
  const options = parseCliArgs(process.argv.slice(2));
  let lastError;
  for (let attempt = 1; attempt <= options.maxAttempts; attempt += 1) {
    try {
      const summary = await verifyRestoredDatabase({
        adminUrl: process.env.DATABASE_ADMIN_URL,
        appUrl: process.env.DATABASE_URL,
        expectedDatabase: options.expectedDatabase,
        requireSsl: options.requireSsl,
      });
      process.stdout.write(`${JSON.stringify(summary)}\n`);
      process.exit(0);
    } catch (error) {
      lastError = error;
      if (attempt < options.maxAttempts) {
        console.error(
          `Verification attempt ${attempt}/${options.maxAttempts} failed (${error instanceof Error ? error.message : String(error)}); retrying`,
        );
        await setTimeout(options.retryDelayMs);
      }
    }
  }
  throw lastError;
}
