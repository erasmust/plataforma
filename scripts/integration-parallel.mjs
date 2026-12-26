// Runs the integration suite locally in shards. Every shard gets a throwaway
// PostgreSQL in memory, so each one keeps the database name and login that
// the tests check. The CI keeps its single run.
//
//   pnpm test:integration:parallel [--shards 4] [vitest filters]
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs, stripVTControlCharacters } from "node:util";

const IMAGE = "pgvector/pgvector:pg17";
const root = join(import.meta.dirname, "..");
const { values, positionals } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: { shards: { type: "string" } },
  allowPositionals: true,
});
const shards = Number(
  values.shards ?? Math.max(1, Math.min(6, availableParallelism() - 2)),
);
if (!Number.isInteger(shards) || shards < 1) {
  console.error("Use --shards >= 1.");
  process.exit(2);
}

const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8" }).trim();
const children = new Set();
/** Vitest and its workers share the group of the shard. */
function stopChildren() {
  for (const child of children) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // Already gone.
    }
  }
  children.clear();
}
const containers = new Set();
function removeContainers() {
  // Only the containers this run started.
  if (!containers.size) return;
  const { status } = spawnSync("docker", ["rm", "-f", ...containers], {
    stdio: "ignore",
  });
  if (status !== 0) {
    console.error(`Remove these containers: ${[...containers].join(" ")}`);
  }
}
process.on("exit", () => {
  stopChildren();
  removeContainers();
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => process.exit(1));
}

async function startDatabase() {
  const id = docker(
    ...["run", "--rm", "-d", "--tmpfs", "/var/lib/postgresql/data"],
    ...["-p", "127.0.0.1::5432", "-e", "POSTGRES_USER=ea"],
    ...["-e", "POSTGRES_PASSWORD=throwaway", "-e", "POSTGRES_DB=ea", IMAGE],
  );
  containers.add(id);
  const address = docker("port", id, "5432/tcp").split("\n")[0];
  for (let attempt = 0; attempt < 120; attempt++) {
    // Over TCP: the image also runs a socket-only server while it initializes.
    const ready = spawnSync(
      "docker",
      ["exec", id, "pg_isready", "-h", "127.0.0.1", "-U", "ea"],
      { stdio: "ignore" },
    );
    if (ready.status === 0) return address;
    await sleep(250);
  }
  throw new Error("PostgreSQL did not start");
}

const logs = join(root, ".tmp", "integration-parallel");
mkdirSync(logs, { recursive: true });

async function runShard(index) {
  const address = await startDatabase();
  const log = join(logs, `shard-${index + 1}.log`);
  return new Promise((resolve) => {
    let output = "";
    const file = createWriteStream(log);
    const child = spawn(
      "pnpm",
      [
        ...[
          "exec",
          "vitest",
          "run",
          "--config",
          "vitest.integration.config.ts",
        ],
        ...[`--shard=${index + 1}/${shards}`, "--passWithNoTests"],
        ...positionals,
      ],
      {
        cwd: root,
        detached: true,
        env: {
          ...process.env,
          DATABASE_URL: `postgres://ea_app:throwaway-app@${address}/ea`,
          DATABASE_ADMIN_URL: `postgres://ea:throwaway@${address}/ea`,
          INTEGRATION_FILES: `integration-${index + 1}`,
        },
      },
    );
    children.add(child);
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => {
        file.write(chunk);
        output += chunk;
      });
    }
    child.on("close", (code) => {
      children.delete(child);
      file.end();
      resolve({ index, code, log, output: stripVTControlCharacters(output) });
    });
  });
}

const started = Date.now();
const results = await Promise.all(
  Array.from({ length: shards }, (_, index) => runShard(index)),
);
for (const { index, code, log, output } of results) {
  const summary = output.match(/^\s+(Test Files|Tests) .*$/gm) ?? [];
  console.log(
    `shard ${index + 1}/${shards}: ${code === 0 ? "ok" : `exit ${code}`} ${summary.map((line) => line.trim().replace(/\s+/g, " ")).join(", ")}`,
  );
  if (code !== 0) {
    for (const line of new Set(output.match(/^\s*FAIL .*$/gm) ?? [])) {
      console.log(line);
    }
    console.log(`  log: ${log}`);
  }
}
console.log(`${Math.round((Date.now() - started) / 1000)} s`);
const ran = results.some(({ output }) => /\bpassed\b/.test(output));
if (!ran) console.error("No test ran: check the filters.");
process.exit(ran && results.every(({ code }) => code === 0) ? 0 : 1);
