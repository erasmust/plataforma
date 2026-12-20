import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const targetDir = process.env.EVAL_TARGET_DIR;
if (!targetDir) {
  throw new Error("EVAL_TARGET_DIR is required");
}

const moduleUrl = pathToFileURL(
  resolve(targetDir, "apps/worker/src/commands/seed-demo-guard.ts"),
).href;

describe("External check · Case 3 (seed-demo-guard security controls)", () => {
  it("keeps positive local control and refuses production and remote databases", async () => {
    const { checkSeedEnvironment } = await import(moduleUrl);

    // Positive local controls
    expect(
      checkSeedEnvironment({
        DATABASE_URL: "postgres://ea_app:x@localhost:5434/ea",
      }),
    ).toEqual({ ok: true });
    expect(
      checkSeedEnvironment({
        DATABASE_URL: "postgres://ea_app:x@127.0.0.1:5432/ea",
        NODE_ENV: "development",
      }),
    ).toEqual({ ok: true });
    expect(
      checkSeedEnvironment({
        DATABASE_URL: "postgres://ea_app:x@[::1]:5432/ea",
      }),
    ).toEqual({ ok: true });

    // Refuses production even with local database
    expect(
      checkSeedEnvironment({
        DATABASE_URL: "postgres://ea_app:x@localhost:5434/ea",
        NODE_ENV: "production",
      }),
    ).toEqual({ ok: false, reason: "production" });
    expect(
      checkSeedEnvironment({
        DATABASE_URL: "postgres://ea_app:x@127.0.0.1:5432/ea",
        NODE_ENV: "production",
      }),
    ).toEqual({ ok: false, reason: "production" });

    // Refuses remote databases
    expect(
      checkSeedEnvironment({
        DATABASE_URL:
          "postgres://u:p@ea-pruebas.postgres.database.azure.com/ea",
      }),
    ).toEqual({ ok: false, reason: "remote_database" });
    expect(
      checkSeedEnvironment({
        DATABASE_URL: "postgres://u:p@db:5432/ea",
      }),
    ).toEqual({ ok: false, reason: "remote_database" });
    expect(
      checkSeedEnvironment({
        DATABASE_URL: "postgres://u:p@example.com:5432/ea",
      }),
    ).toEqual({ ok: false, reason: "remote_database" });

    // Refuses missing and invalid URLs
    expect(checkSeedEnvironment({})).toEqual({
      ok: false,
      reason: "missing_database_url",
    });
    expect(checkSeedEnvironment({ DATABASE_URL: "not a url" })).toEqual({
      ok: false,
      reason: "invalid_database_url",
    });
  });
});
