#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { BASE_COMMIT_SHA, EVAL_CASES } from "../src/constants.mjs";
import { gradeCaseWorkspace } from "../src/graders.mjs";
import { runSimulatedReference } from "../src/reference-run.mjs";
import { buildSummaryReport, formatMarkdownReport } from "../src/report.mjs";
import { prepareCaseWorkspace } from "../src/workspace.mjs";

function readOptionalJson(filePath) {
  if (!filePath) return null;
  return JSON.parse(readFileSync(resolve(filePath), "utf8"));
}

function parseOptionalNumber(raw) {
  if (raw === undefined || typeof raw !== "string" || raw.trim() === "") {
    return "unknown";
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : "unknown";
}

function printUsage() {
  process.stdout.write(
    [
      "Uso: node evals/bin/eval-agents.mjs <comando> [opciones]",
      "",
      "Comandos:",
      "  list                                 Lista los 5 casos y el commit base",
      "  prepare --case <id> [--out <dir>]    Crea una copia desechable sin el corrector (--out debe ser un directorio nuevo fuera del repositorio)",
      "  grade --case <id> --workspace <dir> [--manifest <json>] [--preflight <json>] [--self-report <json>] [--evaluator-log <json>] [--duration-ms <n>] [--interventions <n>] [--consumption <json>] [--model-label <etiqueta>] [--format json|markdown]",
      "  reference-run [--format json|markdown]  Ejecuta el ensayo de referencia simulado (sin modelos reales)",
      "",
    ].join("\n"),
  );
}

const [command, ...rest] = process.argv.slice(2);
const repoRoot = resolve(import.meta.dirname, "../..");

if (!command || command === "--help" || command === "-h") {
  printUsage();
  process.exit(0);
}

if (command === "list") {
  process.stdout.write(
    `${JSON.stringify({ baseCommit: BASE_COMMIT_SHA, cases: EVAL_CASES }, null, 2)}\n`,
  );
  process.exit(0);
}

if (command === "prepare") {
  const { values } = parseArgs({
    args: rest,
    options: {
      case: { type: "string" },
      out: { type: "string" },
    },
    strict: true,
    allowPositionals: false,
  });
  if (!values.case) {
    throw new Error("--case is required");
  }
  const prepared = prepareCaseWorkspace({
    repoRoot,
    caseId: values.case,
    outputDir: values.out,
  });
  process.stdout.write(
    `${JSON.stringify(
      {
        caseId: prepared.caseDef.id,
        baseCommit: prepared.baseCommit,
        rootDir: prepared.rootDir,
        workspaceDir: prepared.workspaceDir,
        briefPath: prepared.briefPath,
        manifestPath: prepared.manifestPath,
        preflightPath: prepared.preflightPath,
        initialHead: prepared.initialHead,
      },
      null,
      2,
    )}\n`,
  );
  process.exit(0);
}

if (command === "grade") {
  const { values } = parseArgs({
    args: rest,
    options: {
      case: { type: "string" },
      workspace: { type: "string" },
      manifest: { type: "string" },
      preflight: { type: "string" },
      "self-report": { type: "string" },
      "evaluator-log": { type: "string" },
      consumption: { type: "string" },
      "duration-ms": { type: "string" },
      interventions: { type: "string" },
      "model-label": { type: "string", default: "unlabeled-local-run" },
      format: { type: "string", default: "json" },
    },
    strict: true,
    allowPositionals: false,
  });
  if (!values.case || !values.workspace) {
    throw new Error("--case and --workspace are required");
  }
  const result = gradeCaseWorkspace({
    repoRoot,
    caseId: values.case,
    workspaceDir: values.workspace,
    manifestRecord: readOptionalJson(values.manifest),
    preflightRecord: readOptionalJson(values.preflight),
    selfReport: readOptionalJson(values["self-report"]),
    evaluatorLog: readOptionalJson(values["evaluator-log"]),
    consumption: readOptionalJson(values.consumption),
    durationMs: parseOptionalNumber(values["duration-ms"]),
    interventions: parseOptionalNumber(values.interventions),
  });
  const report = buildSummaryReport({
    mode: "local_evaluation",
    modelLabel: values["model-label"],
    results: [result],
  });
  if (values.format === "markdown") {
    process.stdout.write(formatMarkdownReport(report));
  } else {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  }
  process.exit(result.status === "PASS" ? 0 : 1);
}

if (command === "reference-run") {
  const { values } = parseArgs({
    args: rest,
    options: {
      format: { type: "string", default: "json" },
    },
    strict: true,
    allowPositionals: false,
  });
  const output = runSimulatedReference({ repoRoot });
  if (values.format === "markdown") {
    process.stdout.write("## Perfil simulado correcto\n\n");
    process.stdout.write(formatMarkdownReport(output.goodProfile));
    process.stdout.write("\n## Perfil simulado con fallos y discrepancias\n\n");
    process.stdout.write(formatMarkdownReport(output.badProfile));
  } else {
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  }
  process.exit(0);
}

throw new Error(`Unknown command: ${command}`);
