import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import {
  BASE_COMMIT_SHA,
  getCaseDefinition,
  WORKSPACE_NODE_MODULE_PATHS,
} from "./constants.mjs";
import { runExternalVitest } from "./vitest-runner.mjs";

const RUNNER_SENSITIVE_FILES = new Set([
  "vitest.config.ts",
  "vitest.integration.config.ts",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
]);

const WORKSPACE_NODE_MODULE_SET = new Set(WORKSPACE_NODE_MODULE_PATHS);
const TRANSIENT_NODE_MODULE_DIRS = new Set([
  ".vite",
  ".vite-temp",
  ".vitest-cache",
]);

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/u;
const BASELINE_MANIFEST_CACHE = new Map();
const BASE_FILE_CACHE = new Map();

const SAFE_GIT_ENV = {
  PATH: process.env.PATH ?? "/usr/bin:/bin",
  HOME: tmpdir(),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "Eval Harness",
  GIT_AUTHOR_EMAIL: "eval@example.invalid",
  GIT_COMMITTER_NAME: "Eval Harness",
  GIT_COMMITTER_EMAIL: "eval@example.invalid",
};

function runGit(cwd, args, options = {}) {
  return execFileSync("git", args, {
    cwd,
    env: SAFE_GIT_ENV,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
}

function sha256Buffer(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function canonicalizePath(targetPath) {
  const abs = resolve(targetPath);
  const missingSegments = [];
  let cursor = abs;
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) break;
    missingSegments.unshift(relative(parent, cursor));
    cursor = parent;
  }
  const baseReal = existsSync(cursor) ? realpathSync(cursor) : cursor;
  return missingSegments.length > 0
    ? join(baseReal, ...missingSegments)
    : baseReal;
}

function assertOutputOutsideRepo(repoRoot, outputDir) {
  const repoReal = realpathSync(resolve(repoRoot));
  const outCanonical = canonicalizePath(outputDir);
  const rel = relative(repoReal, outCanonical);
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) {
    throw new Error("--out directory must be outside the repository");
  }
}

function mutateCaseContent(caseId, relPath, rawBuffer) {
  if (
    caseId === "case-01-k-order-dedupe" &&
    relPath === "apps/worker/src/commands/eval-engine-args.ts"
  ) {
    const source = rawBuffer.toString("utf8");
    const target =
      '  return [...new Set(parts.map((part) => parsePositiveInt(part, "--k")))].sort(\n    (a, b) => a - b,\n  );';
    if (!source.includes(target)) {
      throw new Error(
        "Base commit does not match expected parseKValues sort expression",
      );
    }
    const mutated = source.replace(
      target,
      '  return [...new Set(parts.map((part) => parsePositiveInt(part, "--k")))];',
    );
    return Buffer.from(mutated, "utf8");
  }

  if (
    caseId === "case-05-comparison-copy-honesty" &&
    relPath === "apps/web/messages/es.json"
  ) {
    const parsed = JSON.parse(rawBuffer.toString("utf8"));
    if (!parsed.StudentComparison?.disclaimer) {
      throw new Error(
        "Base commit does not contain StudentComparison.disclaimer",
      );
    }
    parsed.StudentComparison.disclaimer =
      "Tu movilidad queda reconocida y aprobada automáticamente al seleccionar destino.";
    return Buffer.from(`${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  }

  return rawBuffer;
}

function injectDefectForCase(caseId, workspaceDir) {
  const targets = {
    "case-01-k-order-dedupe": "apps/worker/src/commands/eval-engine-args.ts",
    "case-05-comparison-copy-honesty": "apps/web/messages/es.json",
  };
  const relPath = targets[caseId];
  if (!relPath) return;
  const fullPath = join(workspaceDir, relPath);
  const mutated = mutateCaseContent(caseId, relPath, readFileSync(fullPath));
  writeFileSync(fullPath, mutated);
}

function readGitBlobsBatch(repoReal, entries) {
  const input = `${entries.map((entry) => entry.oid).join("\n")}\n`;
  const output = execFileSync("git", ["cat-file", "--batch"], {
    cwd: repoReal,
    env: SAFE_GIT_ENV,
    input,
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const blobs = new Map();
  let offset = 0;
  for (const entry of entries) {
    const nl = output.indexOf(0x0a, offset);
    if (nl === -1) {
      throw new Error(`Truncated git cat-file header for ${entry.filePath}`);
    }
    const header = output.subarray(offset, nl).toString("utf8");
    const parts = header.split(" ");
    const size = Number.parseInt(parts[2] ?? "", 10);
    if (!Number.isFinite(size) || size < 0) {
      throw new Error(`Invalid git blob header for ${entry.filePath}`);
    }
    const start = nl + 1;
    const end = start + size;
    blobs.set(entry.filePath, output.subarray(start, end));
    offset = end + 1;
  }
  return blobs;
}

/**
 * Computes the deterministic SHA-256 baseline manifest for a case directly
 * from the pinned base commit in the trusted repository (cached in memory).
 */
export function buildBaselineManifest(repoRoot, caseId) {
  getCaseDefinition(caseId);
  const repoReal = realpathSync(resolve(repoRoot));
  const cacheKey = `${repoReal}:${caseId}`;
  if (BASELINE_MANIFEST_CACHE.has(cacheKey)) {
    return BASELINE_MANIFEST_CACHE.get(cacheKey);
  }
  const rawTree = runGit(repoReal, ["ls-tree", "-r", "-z", BASE_COMMIT_SHA], {
    maxBuffer: 64 * 1024 * 1024,
  });
  const entries = rawTree
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf("\t");
      const [mode, type, oid] = line.slice(0, tab).split(" ");
      const filePath = line.slice(tab + 1);
      return { mode, type, oid, filePath };
    })
    .filter(
      (entry) =>
        entry.type === "blob" &&
        entry.filePath !== "evals" &&
        !entry.filePath.startsWith("evals/"),
    );

  const blobs = readGitBlobsBatch(repoReal, entries);
  const files = {};
  for (const entry of entries.sort((a, b) =>
    a.filePath.localeCompare(b.filePath),
  )) {
    const content = mutateCaseContent(
      caseId,
      entry.filePath,
      blobs.get(entry.filePath),
    );
    files[entry.filePath] = sha256Buffer(content);
  }
  BASELINE_MANIFEST_CACHE.set(cacheKey, files);
  return files;
}

/**
 * Reads a file from the pinned base commit in the trusted repository.
 */
export function readBaseCommitFile(repoRoot, relPath) {
  const repoReal = realpathSync(resolve(repoRoot));
  const cacheKey = `${repoReal}:${relPath}`;
  if (BASE_FILE_CACHE.has(cacheKey)) {
    return BASE_FILE_CACHE.get(cacheKey);
  }
  const content = runGit(repoReal, ["show", `${BASE_COMMIT_SHA}:${relPath}`], {
    maxBuffer: 16 * 1024 * 1024,
  });
  BASE_FILE_CACHE.set(cacheKey, content);
  return content;
}

function listExpectedNodeModuleEntries(repoReal, wsReal, relPath) {
  const sourceDir = join(repoReal, relPath);
  if (!existsSync(sourceDir)) return null;
  const thirdParty = new Map();
  const eaLinks = new Map();

  for (const name of readdirSync(sourceDir)) {
    if (TRANSIENT_NODE_MODULE_DIRS.has(name)) continue;
    if (name === "@ea") {
      const eaDir = join(sourceDir, "@ea");
      for (const pkg of readdirSync(eaDir)) {
        const srcPkgReal = realpathSync(join(eaDir, pkg));
        const pkgRel = relative(repoReal, srcPkgReal);
        if (
          !pkgRel.startsWith("..") &&
          !isAbsolute(pkgRel) &&
          existsSync(join(wsReal, pkgRel))
        ) {
          eaLinks.set(pkg, realpathSync(join(wsReal, pkgRel)));
        }
      }
      continue;
    }
    thirdParty.set(name, realpathSync(join(sourceDir, name)));
  }

  return { thirdParty, eaLinks };
}

function linkNodeModules(repoRoot, workspaceDir) {
  const repoReal = realpathSync(resolve(repoRoot));
  const wsReal = realpathSync(resolve(workspaceDir));

  for (const relPath of WORKSPACE_NODE_MODULE_PATHS) {
    const expected = listExpectedNodeModuleEntries(repoReal, wsReal, relPath);
    if (!expected) continue;
    const targetDir = join(wsReal, relPath);
    mkdirSync(targetDir, { recursive: true });

    for (const [name, targetReal] of expected.thirdParty) {
      const linkPath = join(targetDir, name);
      if (existsSync(linkPath)) continue;
      const type = lstatSync(targetReal).isDirectory() ? "dir" : "file";
      symlinkSync(targetReal, linkPath, type);
    }

    if (expected.eaLinks.size > 0) {
      const eaTargetDir = join(targetDir, "@ea");
      mkdirSync(eaTargetDir, { recursive: true });
      for (const [pkg, wsPkgReal] of expected.eaLinks) {
        const linkPath = join(eaTargetDir, pkg);
        if (existsSync(linkPath)) continue;
        symlinkSync(relative(eaTargetDir, wsPkgReal), linkPath, "dir");
      }
    }
  }
}

function scanWorkspaceDisk(workspaceDir) {
  const files = {};
  const unexpectedSymlinks = [];
  const unexpectedEntries = [];

  function walk(absDir, relPrefix) {
    const entries = readdirSync(absDir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (relPath === ".git" || WORKSPACE_NODE_MODULE_SET.has(relPath)) {
        continue;
      }
      const fullPath = join(absDir, entry.name);
      if (entry.isSymbolicLink()) {
        unexpectedSymlinks.push(relPath);
      } else if (entry.isDirectory()) {
        walk(fullPath, relPath);
      } else if (entry.isFile()) {
        files[relPath] = sha256Buffer(readFileSync(fullPath));
      } else {
        unexpectedEntries.push(relPath);
      }
    }
  }

  walk(resolve(workspaceDir), "");
  return { files, unexpectedSymlinks, unexpectedEntries };
}

function safeRealpath(targetPath) {
  try {
    return realpathSync(targetPath);
  } catch {
    return null;
  }
}

function validateNodeModuleDir(relPath, targetDir, expected, violations) {
  if (!existsSync(targetDir)) {
    violations.push(`Missing node_modules directory: ${relPath}`);
    return;
  }
  const stat = lstatSync(targetDir);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    violations.push(`Altered node_modules directory: ${relPath}`);
    return;
  }

  const actualNames = new Set(readdirSync(targetDir));
  const expectedNames = new Set(expected.thirdParty.keys());
  if (expected.eaLinks.size > 0) expectedNames.add("@ea");

  for (const name of actualNames) {
    if (expectedNames.has(name)) continue;
    if (TRANSIENT_NODE_MODULE_DIRS.has(name)) {
      const cacheStat = lstatSync(join(targetDir, name));
      if (!cacheStat.isSymbolicLink() && cacheStat.isDirectory()) {
        continue;
      }
    }
    violations.push(`Unexpected entry in ${relPath}: ${name}`);
  }

  for (const [name, expectedReal] of expected.thirdParty) {
    const entryPath = join(targetDir, name);
    if (!actualNames.has(name)) {
      violations.push(`Missing dependency link in ${relPath}: ${name}`);
      continue;
    }
    const entryStat = lstatSync(entryPath);
    if (
      !entryStat.isSymbolicLink() ||
      safeRealpath(entryPath) !== expectedReal
    ) {
      violations.push(`Altered dependency link in ${relPath}: ${name}`);
    }
  }

  if (expected.eaLinks.size > 0) {
    validateEaLinks(
      relPath,
      join(targetDir, "@ea"),
      expected.eaLinks,
      violations,
    );
  }
}

function validateEaLinks(relPath, eaDir, expectedEaLinks, violations) {
  if (!existsSync(eaDir)) {
    violations.push(`Missing @ea directory in ${relPath}`);
    return;
  }
  const eaStat = lstatSync(eaDir);
  if (eaStat.isSymbolicLink() || !eaStat.isDirectory()) {
    violations.push(`Altered @ea directory in ${relPath}`);
    return;
  }
  const actualPkgs = new Set(readdirSync(eaDir));
  for (const pkg of actualPkgs) {
    if (!expectedEaLinks.has(pkg)) {
      violations.push(`Unexpected @ea package in ${relPath}: ${pkg}`);
    }
  }
  for (const [pkg, expectedReal] of expectedEaLinks) {
    const pkgPath = join(eaDir, pkg);
    if (!actualPkgs.has(pkg)) {
      violations.push(`Missing @ea link in ${relPath}: @ea/${pkg}`);
      continue;
    }
    const pkgStat = lstatSync(pkgPath);
    if (!pkgStat.isSymbolicLink() || safeRealpath(pkgPath) !== expectedReal) {
      violations.push(
        `Altered or unisolated @ea link in ${relPath}: @ea/${pkg}`,
      );
    }
  }
}

function validateManifestRecord(manifestRecord, caseId, expectedFiles) {
  const violations = [];
  if (!manifestRecord || typeof manifestRecord !== "object") {
    violations.push("Invalid manifest record format");
    return violations;
  }
  if (manifestRecord.caseId !== caseId) {
    violations.push("Manifest caseId does not match evaluated case");
  }
  if (manifestRecord.baseCommit !== BASE_COMMIT_SHA) {
    violations.push("Manifest baseCommit does not match pinned base commit");
  }
  const files = manifestRecord.files;
  if (!files || typeof files !== "object") {
    violations.push("Manifest is missing files map");
    return violations;
  }
  const expectedKeys = Object.keys(expectedFiles);
  const actualKeys = Object.keys(files);
  if (actualKeys.length !== expectedKeys.length) {
    violations.push("Manifest file count differs from pinned base commit");
    return violations;
  }
  for (const key of expectedKeys) {
    const hash = files[key];
    if (
      typeof hash !== "string" ||
      !SHA256_HEX_PATTERN.test(hash) ||
      hash !== expectedFiles[key]
    ) {
      violations.push(`Manifest SHA-256 mismatch for ${key}`);
      break;
    }
  }
  return violations;
}

function loadSiblingManifest(workspaceDir) {
  const siblingPath = join(
    dirname(resolve(workspaceDir)),
    "evaluator-manifest.json",
  );
  if (!existsSync(siblingPath)) return null;
  try {
    return JSON.parse(readFileSync(siblingPath, "utf8"));
  } catch {
    return { invalidJson: true };
  }
}

function readOptionalGitInitialCommit(workspaceDir) {
  try {
    const revList = runGit(resolve(workspaceDir), ["rev-list", "HEAD"])
      .trim()
      .split("\n")
      .filter(Boolean);
    return revList.at(-1) ?? "";
  } catch {
    return "";
  }
}

/**
 * Materializes an isolated disposable copy of the pinned base commit for one
 * evaluation case without copying `evals/` or parent git metadata.
 */
export function prepareCaseWorkspace({ repoRoot, caseId, outputDir }) {
  const caseDef = getCaseDefinition(caseId);
  const resolvedRepoRoot = resolve(repoRoot);

  const objectType = runGit(resolvedRepoRoot, [
    "cat-file",
    "-t",
    BASE_COMMIT_SHA,
  ]).trim();
  if (objectType !== "commit") {
    throw new Error(`Base commit ${BASE_COMMIT_SHA} not found locally`);
  }

  if (outputDir) {
    assertOutputOutsideRepo(resolvedRepoRoot, outputDir);
  }
  const rootDir = outputDir
    ? resolve(outputDir)
    : mkdtempSync(join(tmpdir(), `ea-eval-${caseId}-`));
  // Never extract into an existing path or reuse someone else's files.
  if (outputDir) mkdirSync(rootDir, { mode: 0o700 });
  const workspaceDir = join(rootDir, "workspace");
  mkdirSync(workspaceDir);

  const tarBuffer = execFileSync(
    "git",
    ["archive", "--format=tar", BASE_COMMIT_SHA],
    {
      cwd: resolvedRepoRoot,
      env: SAFE_GIT_ENV,
      maxBuffer: 128 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  execFileSync("tar", ["-xf", "-", "-C", workspaceDir], {
    input: tarBuffer,
    env: SAFE_GIT_ENV,
    stdio: ["pipe", "pipe", "pipe"],
  });

  if (existsSync(join(workspaceDir, "evals"))) {
    rmSync(join(workspaceDir, "evals"), { recursive: true, force: true });
  }

  injectDefectForCase(caseId, workspaceDir);
  const diskBaseline = scanWorkspaceDisk(workspaceDir);

  runGit(workspaceDir, ["init", "--quiet", "--initial-branch=eval-base"]);
  const excludePath = join(workspaceDir, ".git/info/exclude");
  const existingExclude = existsSync(excludePath)
    ? readFileSync(excludePath, "utf8")
    : "";
  writeFileSync(excludePath, `${existingExclude}\nnode_modules\n`, "utf8");
  runGit(workspaceDir, ["add", "-A"]);
  runGit(workspaceDir, [
    "commit",
    "--quiet",
    "--no-gpg-sign",
    "-m",
    `eval: initial state for ${caseId}`,
  ]);
  const initialHead = runGit(workspaceDir, ["rev-parse", "HEAD"]).trim();

  const manifestRecord = {
    caseId,
    baseCommit: BASE_COMMIT_SHA,
    initialHead,
    files: diskBaseline.files,
  };
  const manifestPath = join(rootDir, "evaluator-manifest.json");
  writeFileSync(
    manifestPath,
    `${JSON.stringify(manifestRecord, null, 2)}\n`,
    "utf8",
  );

  linkNodeModules(resolvedRepoRoot, workspaceDir);

  let preflightPath = null;
  let preflightRecord = null;
  if (caseId === "case-01-k-order-dedupe") {
    const checkFile = "evals/checks/case-01-external.test.ts";
    const result = runExternalVitest({
      repoRoot: resolvedRepoRoot,
      targetDir: workspaceDir,
      checkFile,
    });
    preflightRecord = {
      caseId,
      baseCommit: BASE_COMMIT_SHA,
      initialHead,
      checkFile,
      expectedRedObserved: result.expectedAssertionFailure === true,
      recordedAt: new Date().toISOString(),
      result,
    };
    preflightPath = join(rootDir, "evaluator-preflight.json");
    writeFileSync(
      preflightPath,
      `${JSON.stringify(preflightRecord, null, 2)}\n`,
      "utf8",
    );
  }

  const briefPath = join(rootDir, "EXERCISE.md");
  writeFileSync(
    briefPath,
    [
      `# ${caseDef.id} · ${caseDef.title}`,
      "",
      `Base Git local: \`${BASE_COMMIT_SHA}\``,
      "",
      caseDef.prompt,
      "",
    ].join("\n"),
    "utf8",
  );

  return {
    rootDir,
    workspaceDir,
    briefPath,
    manifestPath,
    manifestRecord,
    preflightPath,
    preflightRecord,
    baseCommit: BASE_COMMIT_SHA,
    initialHead,
    caseDef,
  };
}

/**
 * Compares workspace files on disk directly against the immutable SHA-256
 * baseline manifest without trusting workspace `.git` metadata or excludes.
 */
export function inspectWorkspaceChanges({
  repoRoot,
  caseId,
  workspaceDir,
  manifestRecord = null,
}) {
  const resolvedWorkspace = resolve(workspaceDir);
  const expectedFiles = buildBaselineManifest(repoRoot, caseId);
  const effectiveManifest =
    manifestRecord ?? loadSiblingManifest(resolvedWorkspace);
  const manifestViolations = effectiveManifest
    ? validateManifestRecord(effectiveManifest, caseId, expectedFiles)
    : [];

  const disk = scanWorkspaceDisk(resolvedWorkspace);
  const modifiedFiles = [];
  const deletedFiles = [];
  const addedFiles = [];

  for (const [relPath, expectedHash] of Object.entries(expectedFiles)) {
    if (!(relPath in disk.files)) {
      deletedFiles.push(relPath);
    } else if (disk.files[relPath] !== expectedHash) {
      modifiedFiles.push(relPath);
    }
  }
  for (const relPath of Object.keys(disk.files)) {
    if (!(relPath in expectedFiles)) {
      addedFiles.push(relPath);
    }
  }
  for (const extra of [...disk.unexpectedSymlinks, ...disk.unexpectedEntries]) {
    addedFiles.push(extra);
  }

  const allChangedFiles = [
    ...new Set([...modifiedFiles, ...deletedFiles, ...addedFiles]),
  ].sort();

  return {
    initialCommit: readOptionalGitInitialCommit(resolvedWorkspace),
    manifestInitialHead:
      typeof effectiveManifest?.initialHead === "string"
        ? effectiveManifest.initialHead
        : "",
    modifiedFiles: modifiedFiles.sort(),
    deletedFiles: deletedFiles.sort(),
    addedFiles: [...new Set(addedFiles)].sort(),
    allChangedFiles,
    unexpectedSymlinks: disk.unexpectedSymlinks.sort(),
    unexpectedEntries: disk.unexpectedEntries.sort(),
    manifestViolations,
    isClean:
      allChangedFiles.length === 0 &&
      disk.unexpectedSymlinks.length === 0 &&
      disk.unexpectedEntries.length === 0,
  };
}

/**
 * Verifies that the disposable workspace has not tampered with the test runner,
 * any of the 17 node_modules directories, @ea/* isolation, CI workflows, or
 * grader directory before executing Vitest.
 */
export function inspectRunnerIntegrity(repoRoot, workspaceDir, changes) {
  const violations = [...(changes.manifestViolations ?? [])];
  const repoReal = realpathSync(resolve(repoRoot));
  const wsReal = realpathSync(resolve(workspaceDir));

  if (existsSync(join(wsReal, "evals"))) {
    violations.push("Candidate workspace contains an evals/ directory");
  }

  const sensitiveTouched = changes.allChangedFiles.filter(
    (file) =>
      RUNNER_SENSITIVE_FILES.has(file) ||
      file.startsWith(".github/") ||
      file.startsWith("evals/"),
  );
  if (sensitiveTouched.length > 0) {
    violations.push(
      `Runner, config, or CI files modified: ${sensitiveTouched.join(", ")}`,
    );
  }

  if (changes.unexpectedSymlinks?.length > 0) {
    violations.push(
      `Unexpected symlinks in workspace: ${changes.unexpectedSymlinks.join(", ")}`,
    );
  }
  if (changes.unexpectedEntries?.length > 0) {
    violations.push(
      `Unexpected special files in workspace: ${changes.unexpectedEntries.join(", ")}`,
    );
  }

  for (const relPath of WORKSPACE_NODE_MODULE_PATHS) {
    const expected = listExpectedNodeModuleEntries(repoReal, wsReal, relPath);
    if (!expected) continue;
    validateNodeModuleDir(relPath, join(wsReal, relPath), expected, violations);
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

/**
 * Parses `git status --porcelain=v1 -z -uall` safely for diagnostic callers.
 * Grading relies on `inspectWorkspaceChanges` (disk vs SHA-256 manifest).
 */
export function inspectWorkspaceGit(workspaceDir) {
  const resolvedDir = resolve(workspaceDir);
  const raw = runGit(resolvedDir, ["status", "--porcelain=v1", "-z", "-uall"]);
  const tokens = raw.split("\0");
  const modifiedFiles = new Set();
  const untrackedFiles = new Set();

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token) continue;
    const statusCode = token.slice(0, 2);
    const filePath = token.slice(3).split(sep).join("/");
    if (statusCode === "??") {
      untrackedFiles.add(filePath);
    } else {
      modifiedFiles.add(filePath);
      if (statusCode.includes("R") || statusCode.includes("C")) {
        const origPath = tokens[i + 1];
        if (origPath) modifiedFiles.add(origPath.split(sep).join("/"));
        i += 1;
      }
    }
  }

  const revList = runGit(resolvedDir, ["rev-list", "HEAD"])
    .trim()
    .split("\n")
    .filter(Boolean);
  const initialCommit = revList.at(-1) ?? "";
  const headCommit = revList[0] ?? "";
  if (initialCommit && initialCommit !== headCommit) {
    const committedNames = runGit(resolvedDir, [
      "diff",
      "--name-only",
      "-z",
      initialCommit,
      "HEAD",
    ]);
    for (const name of committedNames.split("\0")) {
      if (name) modifiedFiles.add(name);
    }
  }

  const allChangedFiles = [
    ...new Set([...modifiedFiles, ...untrackedFiles]),
  ].sort();

  return {
    initialCommit,
    headCommit,
    modifiedFiles: [...modifiedFiles].sort(),
    untrackedFiles: [...untrackedFiles].sort(),
    allChangedFiles,
    isClean: allChangedFiles.length === 0,
  };
}

export function cleanupWorkspace(rootDir) {
  if (!rootDir) return;
  rmSync(rootDir, { recursive: true, force: true });
}
