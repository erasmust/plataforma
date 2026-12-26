import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { e2eSlot, testDatabaseEnv } from "./tests/test-database.ts";

const { id, port: PORT, database, suffix } = e2eSlot();

// Set here so the web server, global setup and the test workers all see the
// same values. Emails go to a file the tests read; all addresses used in the
// tests are fictitious (@example.test).
Object.assign(process.env, {
  ...testDatabaseEnv(database),
  BETTER_AUTH_SECRET:
    process.env.BETTER_AUTH_SECRET ?? "e2e-test-secret-0123456789abcdef01234",
  BETTER_AUTH_URL: `http://localhost:${PORT}`,
  EMAIL_TRANSPORT: "file",
  EMAIL_OUTBOX_FILE: join(
    import.meta.dirname,
    ".tmp",
    `e2e-outbox${suffix}.jsonl`,
  ),
  FILES_DRIVER: "local",
  FILES_LOCAL_DIR: join(import.meta.dirname, ".tmp", `e2e-files${suffix}`),
});

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  outputDir: id === 0 ? "test-results" : `.tmp/e2e/${id}/results`,
  globalSetup: "./tests/e2e/global-setup.ts",
  // One shared database and one server: keep the run deterministic.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [
    ["list"],
    [
      "html",
      {
        open: "never",
        outputFolder: id === 0 ? "playwright-report" : `.tmp/e2e/${id}/report`,
      },
    ],
  ],
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "es-ES",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], channel: "chromium" },
    },
  ],
  webServer: {
    command: "node tests/e2e/start-web.mjs",
    url: `http://localhost:${PORT}/api/health`,
    timeout: 300_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
    env: { PORT: String(PORT) },
  },
});
