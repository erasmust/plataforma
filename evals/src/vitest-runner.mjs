import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ALLOWED_WORKSPACE_TEST_FILES = new Set([
  "apps/worker/src/commands/eval-engine-args.test.ts",
  "apps/worker/src/commands/seed-demo-guard.test.ts",
  "apps/web/src/app/estudiante/comparar/comparison-copy.test.ts",
  "apps/web/src/i18n/no-hardcoded-text.test.ts",
  "apps/web/src/app/estudiante/propuestas/honest-status.test.ts",
]);

const ALLOWED_EXTERNAL_CHECK_FILES = new Set([
  "evals/checks/case-01-external.test.ts",
  "evals/checks/case-03-external.test.ts",
]);

const ASSERTION_ERROR_PATTERN = /^AssertionError(?::|\b)/u;

function buildSafeEnv(homeDir, extra = {}) {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: homeDir,
    XDG_CACHE_HOME: join(homeDir, ".cache"),
    XDG_CONFIG_HOME: join(homeDir, ".config"),
    NODE_ENV: "test",
    ...extra,
  };
}

function createIsolatedRunDirs(prefix) {
  const rootDir = mkdtempSync(join(tmpdir(), prefix));
  const homeDir = join(rootDir, "home");
  const reportDir = join(rootDir, "report");
  mkdirSync(homeDir, { mode: 0o700 });
  mkdirSync(reportDir, { mode: 0o700 });
  return {
    rootDir,
    homeDir,
    reportFile: join(reportDir, "report.json"),
  };
}

function isPureAssertionFailure(parsed) {
  const suites = Array.isArray(parsed.testResults) ? parsed.testResults : [];
  const failedAssertions = suites.flatMap((suite) =>
    Array.isArray(suite?.assertionResults)
      ? suite.assertionResults.filter((item) => item?.status === "failed")
      : [],
  );
  if (failedAssertions.length === 0) return false;
  return failedAssertions.every(
    (item) =>
      Array.isArray(item.failureMessages) &&
      item.failureMessages.length > 0 &&
      item.failureMessages.every(
        (msg) =>
          typeof msg === "string" && ASSERTION_ERROR_PATTERN.test(msg.trim()),
      ),
  );
}

export function summarizeVitestResult(proc, reportFile) {
  let parsed = null;
  if (existsSync(reportFile)) {
    try {
      parsed = JSON.parse(readFileSync(reportFile, "utf8"));
    } catch {
      parsed = null;
    }
  }
  if (!parsed) {
    return {
      ok: false,
      exitCode: proc.status ?? 1,
      numTotalTests: 0,
      numPassedTests: 0,
      numFailedTests: 0,
      numPendingTests: 0,
      numTodoTests: 0,
      environmentError: true,
      expectedAssertionFailure: false,
      error: (proc.stderr || proc.stdout || "Vitest returned no JSON output")
        .trim()
        .slice(0, 600),
    };
  }
  const numTotalTests = parsed.numTotalTests ?? 0;
  const numPassedTests = parsed.numPassedTests ?? 0;
  const numFailedTests = parsed.numFailedTests ?? 0;
  const numPendingTests = parsed.numPendingTests ?? 0;
  const numTodoTests = parsed.numTodoTests ?? 0;
  const hasSuiteRuntimeError =
    Array.isArray(parsed.testResults) &&
    parsed.testResults.some(
      (suite) =>
        suite?.status === "failed" &&
        (!Array.isArray(suite.assertionResults) ||
          suite.assertionResults.length === 0),
    );
  const ok = proc.status === 0 && Boolean(parsed.success);
  const environmentError =
    !ok &&
    (numTotalTests === 0 ||
      numFailedTests === 0 ||
      hasSuiteRuntimeError ||
      !isPureAssertionFailure(parsed));
  const expectedAssertionFailure =
    !ok && !environmentError && numTotalTests > 0 && numFailedTests > 0;
  return {
    ok,
    exitCode: proc.status ?? 1,
    numTotalTests,
    numPassedTests,
    numFailedTests,
    numPendingTests,
    numTodoTests,
    environmentError,
    expectedAssertionFailure,
    error: ok
      ? null
      : environmentError
        ? "Vitest failed with an environment or runtime error"
        : "One or more Vitest assertions failed",
  };
}

export function runWorkspaceVitest({ workspaceDir, testFiles }) {
  for (const file of testFiles) {
    if (!ALLOWED_WORKSPACE_TEST_FILES.has(file)) {
      throw new Error(`Disallowed workspace test file: ${file}`);
    }
  }
  const resolvedDir = resolve(workspaceDir);
  const vitestBin = join(resolvedDir, "node_modules/.bin/vitest");
  if (!existsSync(vitestBin)) {
    throw new Error(`Vitest binary not found in workspace: ${vitestBin}`);
  }
  const { rootDir, homeDir, reportFile } = createIsolatedRunDirs(
    "ea-vitest-workspace-",
  );
  try {
    const proc = spawnSync(
      vitestBin,
      ["run", "--reporter=json", `--outputFile=${reportFile}`, ...testFiles],
      {
        cwd: resolvedDir,
        env: buildSafeEnv(homeDir),
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        timeout: 60_000,
      },
    );
    return summarizeVitestResult(proc, reportFile);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
}

export function runExternalVitest({ repoRoot, targetDir, checkFile }) {
  if (!ALLOWED_EXTERNAL_CHECK_FILES.has(checkFile)) {
    throw new Error(`Disallowed external check file: ${checkFile}`);
  }
  const resolvedRepo = resolve(repoRoot);
  const vitestBin = join(resolvedRepo, "node_modules/.bin/vitest");
  if (!existsSync(vitestBin)) {
    throw new Error(`Vitest binary not found in repo: ${vitestBin}`);
  }
  const { rootDir, homeDir, reportFile } = createIsolatedRunDirs(
    "ea-vitest-external-",
  );
  try {
    const proc = spawnSync(
      vitestBin,
      [
        "run",
        "--config",
        "evals/vitest.eval.config.ts",
        "--reporter=json",
        `--outputFile=${reportFile}`,
        checkFile,
      ],
      {
        cwd: resolvedRepo,
        env: buildSafeEnv(homeDir, { EVAL_TARGET_DIR: resolve(targetDir) }),
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        timeout: 60_000,
      },
    );
    return summarizeVitestResult(proc, reportFile);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
}
