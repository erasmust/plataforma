import { join } from "node:path";
import { defineConfig } from "vitest/config";
import { testDatabaseEnv } from "./tests/test-database.ts";

// scripts/integration-parallel.mjs gives each shard its own files.
const files = join(
  import.meta.dirname,
  ".tmp",
  process.env.INTEGRATION_FILES ?? "",
);

const testEnv = {
  ...testDatabaseEnv("ea_test"),
  BETTER_AUTH_SECRET:
    process.env.BETTER_AUTH_SECRET ??
    "integration-test-secret-0123456789abcdef",
  BETTER_AUTH_URL: "http://localhost:3000",
  NODE_ENV: "test",
  EMAIL_TRANSPORT: "file",
  EMAIL_OUTBOX_FILE: join(files, "test-outbox.jsonl"),
  FILES_DRIVER: "local",
  FILES_LOCAL_DIR: join(files, "test-files"),
};
// Set here so globalSetup and the test workers see the same values.
Object.assign(process.env, testEnv);

const alias = (layer: "base" | "core", name: string) => ({
  find: `@ea/${name}`,
  replacement: join(
    import.meta.dirname,
    "packages",
    layer,
    name,
    "src",
    "index.ts",
  ),
});

export default defineConfig({
  resolve: {
    alias: [
      ...(
        [
          "db",
          "audit",
          "notifications",
          "identity",
          "jobs",
          "files",
          "ai-port",
        ] as const
      ).map((name) => alias("base", name)),
      alias("core", "sources"),
      alias("core", "institutions"),
      alias("core", "catalog"),
      alias("core", "memory"),
      alias("core", "mobility"),
      alias("core", "engine"),
    ],
  },
  test: {
    name: "integration",
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    globalSetup: ["tests/integration/global-setup.ts"],
    // One shared database: run files one after another.
    fileParallelism: false,
    testTimeout: 30_000,
    env: testEnv,
  },
});
