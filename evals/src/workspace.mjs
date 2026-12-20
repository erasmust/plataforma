import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import {
  BASE_COMMIT_SHA,
  getCaseDefinition,
  WORKSPACE_NODE_MODULE_PATHS,
} from "./constants.mjs";

const SAFE_GIT_ENV = {
  PATH: process.env.PATH ?? "/usr/bin:/bin",
  HOME: process.env.HOME ?? tmpdir(),
  GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "Eval Harness",
  GIT_AUTHOR_EMAIL: "eval@example.invalid",
  GIT_COMMITTER_NAME: "Eval Harness",
  GIT_COMMITTER_EMAIL: "eval@example.invalid",
};

function runGit(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    env: SAFE_GIT_ENV,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function injectDefectForCase(caseId, workspaceDir) {
  if (caseId === "case-01-k-order-dedupe") {
    const filePath = join(
      workspaceDir,
      "apps/worker/src/commands/eval-engine-args.ts",
    );
    const source = readFileSync(filePath, "utf8");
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
    writeFileSync(filePath, mutated, "utf8");
    return;
  }

  if (caseId === "case-05-comparison-copy-honesty") {
    const filePath = join(workspaceDir, "apps/web/messages/es.json");
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    if (!parsed.StudentComparison?.disclaimer) {
      throw new Error(
        "Base commit does not contain StudentComparison.disclaimer",
      );
    }
    parsed.StudentComparison.disclaimer =
      "Tu movilidad queda reconocida y aprobada automáticamente al seleccionar destino.";
    writeFileSync(filePath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  }
}

function linkNodeModules(repoRoot, workspaceDir) {
  for (const relPath of WORKSPACE_NODE_MODULE_PATHS) {
    const sourcePath = join(repoRoot, relPath);
    const targetPath = join(workspaceDir, relPath);
    if (!existsSync(sourcePath) || existsSync(targetPath)) {
      continue;
    }
    mkdirSync(dirname(targetPath), { recursive: true });
    symlinkSync(sourcePath, targetPath, "dir");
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

  const rootDir = outputDir
    ? resolve(outputDir)
    : mkdtempSync(join(tmpdir(), `ea-eval-${caseId}-`));
  const workspaceDir = join(rootDir, "workspace");
  mkdirSync(workspaceDir, { recursive: true });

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

  linkNodeModules(resolvedRepoRoot, workspaceDir);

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
    baseCommit: BASE_COMMIT_SHA,
    initialHead,
    caseDef,
  };
}

export function inspectWorkspaceGit(workspaceDir) {
  const resolvedDir = resolve(workspaceDir);
  const statusOutput = runGit(resolvedDir, [
    "status",
    "--porcelain=v1",
    "-uall",
  ]);
  const modifiedFiles = new Set();
  const untrackedFiles = new Set();

  for (const rawLine of statusOutput.split("\n")) {
    if (!rawLine.trim()) continue;
    const statusCode = rawLine.slice(0, 2);
    const filePath = rawLine.slice(3).trim();
    if (statusCode === "??") {
      untrackedFiles.add(filePath);
    } else {
      modifiedFiles.add(filePath);
    }
  }

  // Also capture files changed in commits made on top of the initial commit.
  const revList = runGit(resolvedDir, ["rev-list", "HEAD"])
    .trim()
    .split("\n")
    .filter(Boolean);
  const initialCommit = revList.at(-1);
  const headCommit = revList[0] ?? "";
  let diffText = "";

  if (initialCommit && initialCommit !== headCommit) {
    const committedNames = runGit(resolvedDir, [
      "diff",
      "--name-only",
      initialCommit,
      "HEAD",
    ]);
    for (const name of committedNames.split("\n")) {
      if (name.trim()) modifiedFiles.add(name.trim());
    }
    diffText = runGit(resolvedDir, ["diff", initialCommit]);
  } else {
    diffText = runGit(resolvedDir, ["diff", "HEAD"]);
  }

  const allChangedFiles = [
    ...new Set([...modifiedFiles, ...untrackedFiles]),
  ].sort();

  return {
    initialCommit: initialCommit ?? "",
    headCommit,
    modifiedFiles: [...modifiedFiles].sort(),
    untrackedFiles: [...untrackedFiles].sort(),
    allChangedFiles,
    isClean: allChangedFiles.length === 0,
    diffText,
  };
}

export function cleanupWorkspace(rootDir) {
  if (!rootDir) return;
  rmSync(rootDir, { recursive: true, force: true });
}
