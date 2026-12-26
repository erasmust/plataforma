// Runs the end-to-end suite locally in parallel: one build, then one server,
// database and Playwright shard per slot. The CI keeps its single run.
//
//   pnpm test:e2e:parallel [--shards 4] [--slot 10] [playwright arguments]
//
// Give each worktree its own first slot (10, 20, 30...) to run them together.
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const root = join(import.meta.dirname, "..");
const { values, positionals } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    shards: { type: "string" },
    slot: { type: "string", default: "10" },
    grep: { type: "string", short: "g" },
  },
  allowPositionals: true,
});
const shards = Number(
  values.shards ?? Math.max(1, Math.min(6, availableParallelism() - 2)),
);
const first = Number(values.slot);
if (
  ![shards, first].every(Number.isInteger) ||
  shards < 1 ||
  first < 1 ||
  first + shards > 100
) {
  console.error("Use --shards >= 1 and --slot between 1 and 99.");
  process.exit(2);
}

const build = spawnSync("pnpm", ["--filter", "@ea/web", "run", "build"], {
  cwd: root,
  stdio: ["ignore", "ignore", "inherit"],
  env: { ...process.env, NODE_ENV: "production" },
});
if (build.status !== 0) process.exit(build.status ?? 1);

const logs = join(root, ".tmp", "e2e-parallel");
mkdirSync(logs, { recursive: true });
const args = [...positionals, ...(values.grep ? ["--grep", values.grep] : [])];

const children = new Set();
/** Playwright closes its web server on SIGINT, not on SIGTERM. */
function stopChildren(signal = "SIGINT") {
  for (const child of children) {
    try {
      process.kill(-child.pid, signal);
    } catch {
      // Already gone.
    }
  }
}
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopping = true;
    stopChildren();
    // The run ends when every shard has closed; do not wait forever.
    setTimeout(() => {
      stopChildren("SIGKILL");
      process.exit(1);
    }, 15_000).unref();
  });
}

function runShard(index) {
  const slot = first + index;
  const log = join(logs, `shard-${index + 1}.log`);
  return new Promise((resolve) => {
    let output = "";
    const file = createWriteStream(log);
    const child = spawn(
      "pnpm",
      [
        "exec",
        "playwright",
        "test",
        ...args,
        `--shard=${index + 1}/${shards}`,
        "--pass-with-no-tests",
      ],
      {
        cwd: root,
        detached: true,
        env: { ...process.env, E2E_SLOT: String(slot), E2E_SKIP_BUILD: "1" },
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
      resolve({ index, code, log, output });
    });
  });
}

const started = Date.now();
const results = await Promise.all(
  Array.from({ length: shards }, (_, index) => runShard(index)),
);
for (const { index, code, log, output } of results) {
  const summary = output.match(/^\s+\d+ (passed|failed|skipped|flaky).*$/gm);
  console.log(
    `shard ${index + 1}/${shards}: ${code === 0 ? "ok" : `exit ${code}`} ${(summary ?? []).map((line) => line.trim()).join(", ")}`,
  );
  if (code !== 0) {
    for (const line of new Set(output.match(/^\s+\[chromium\].*$/gm) ?? [])) {
      console.log(line);
    }
    console.log(`  log: ${log}`);
  }
}
console.log(`${Math.round((Date.now() - started) / 1000)} s after the build`);
const ran = results.some(({ output }) => /\bpassed\b/.test(output));
if (!ran) console.error("No test ran: check the filters.");
process.exit(
  !stopping && ran && results.every(({ code }) => code === 0) ? 0 : 1,
);
