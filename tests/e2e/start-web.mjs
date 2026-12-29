// Builds and starts the web app for the e2e tests (cross-platform).
//
// The build is a normal production build. The server runs with NODE_ENV=test
// because the email "file" transport is refused in production on purpose
// (see @ea/notifications): it is a development and test adapter.
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const webDir = join(import.meta.dirname, "..", "..", "apps", "web");
const next = createRequire(join(webDir, "package.json")).resolve(
  "next/dist/bin/next",
);
const port = process.env.PORT ?? "3100";
const webEnv = { ...process.env };
delete webEnv.DATABASE_ADMIN_URL;

// scripts/e2e-parallel.mjs builds once and starts one server per slot.
if (process.env.E2E_SKIP_BUILD !== "1") {
  const build = spawnSync(process.execPath, [next, "build"], {
    cwd: webDir,
    stdio: "inherit",
    env: { ...webEnv, NODE_ENV: "production" },
  });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const clock = pathToFileURL(join(import.meta.dirname, "request-clock.mjs"));
const server = spawn(
  process.execPath,
  ["--import", clock.href, next, "start", "--port", port],
  {
    cwd: webDir,
    stdio: "inherit",
    env: { ...webEnv, NODE_ENV: "test" },
  },
);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.kill(signal));
}
server.on("exit", (code) => process.exit(code ?? 0));
