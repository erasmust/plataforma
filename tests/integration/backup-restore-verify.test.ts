import pg from "pg";
import { describe, expect, it } from "vitest";
import {
  REQUIRED_SCHEMAS,
  REQUIRED_TRIGGERS,
  verifyRestoredDatabase,
} from "../../infra/verify-restored-db.mjs";

const adminUrl = process.env.DATABASE_ADMIN_URL;
const appUrl = process.env.DATABASE_URL;

describe("restored database verification (S-10)", () => {
  it.each(["reservation", "settlement", "reconciliation"])(
    "checks the restored AI budget %s guard",
    (name) => {
      const table = `ai_budget_${name}`;
      expect(REQUIRED_TRIGGERS).toContainEqual({
        schema: "ai_port",
        table,
        trigger: `${table}_append_only`,
      });
    },
  );

  it("verifies schemas, migrations, immutability triggers, ea_app login, and audit delete denial", async () => {
    if (!adminUrl || !appUrl) {
      throw new Error("DATABASE_ADMIN_URL and DATABASE_URL are required");
    }
    const summary = await verifyRestoredDatabase({
      adminUrl,
      appUrl,
      expectedDatabase: "ea_test",
      requireSsl: false,
    });

    expect(summary).toMatchObject({
      database: "ea_test",
      schemasChecked: REQUIRED_SCHEMAS.length,
      triggersVerified: REQUIRED_TRIGGERS.length,
      appRoleVerified: true,
      auditDeleteDenied: true,
    });
    expect(summary.appliedMigrations).toBeGreaterThanOrEqual(17);
  });

  it("rejects mismatched database names and non-ea_app runtime URLs", async () => {
    if (!adminUrl || !appUrl) {
      throw new Error("DATABASE_ADMIN_URL and DATABASE_URL are required");
    }

    await expect(
      verifyRestoredDatabase({
        adminUrl,
        appUrl,
        expectedDatabase: "wrong_database",
      }),
    ).rejects.toThrow("Expected database wrong_database");

    await expect(
      verifyRestoredDatabase({
        adminUrl,
        appUrl: adminUrl,
        expectedDatabase: "ea_test",
      }),
    ).rejects.toThrow("DATABASE_URL must connect as the ea_app login");
  });

  it("fails if a critical append-only trigger is disabled on the restored database", async () => {
    if (!adminUrl || !appUrl) {
      throw new Error("DATABASE_ADMIN_URL and DATABASE_URL are required");
    }

    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    try {
      await admin.query(
        "ALTER TABLE audit.event DISABLE TRIGGER audit_event_append_only",
      );
      await expect(
        verifyRestoredDatabase({
          adminUrl,
          appUrl,
          expectedDatabase: "ea_test",
        }),
      ).rejects.toThrow("audit.event.audit_event_append_only");
    } finally {
      await admin.query(
        "ALTER TABLE audit.event ENABLE TRIGGER audit_event_append_only",
      );
      await admin.end();
    }
  });
});
