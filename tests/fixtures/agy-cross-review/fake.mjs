import {
  appendFileSync,
  existsSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";

const root = import.meta.dirname;
const args = process.argv.slice(2);
const { pr, scenario, header } = JSON.parse(
  readFileSync(join(root, "case.json"), "utf8"),
);
const log = (line) => appendFileSync(join(root, "calls"), `${line}\n`);
const emit = (value) => console.log(JSON.stringify(value));

if (basename(process.argv[1]) === "gh") {
  log(args.join(" "));
  if (args[1] === "view") {
    if (scenario === "advanced" && existsSync(join(root, "ran")))
      pr.headRefOid = "a".repeat(40);
    if (scenario === "edited" && existsSync(join(root, "ran")))
      pr.body += "\nCambio";
    if (scenario === "removedRisk" && existsSync(join(root, "ran")))
      pr.body = "Descripción actualizada";
    if (existsSync(join(root, "ran"))) {
      if (scenario === "retargeted") pr.baseRefName = "other";
      if (scenario === "baseAdvanced") pr.baseRefOid = "c".repeat(40);
      if (scenario === "closed") pr.state = "CLOSED";
    }
    emit(pr);
  } else if (args[1] === "diff") {
    process.exit(3);
  } else if (args[1] === "comment") {
    const file = args[args.indexOf("--body-file") + 1];
    appendFileSync(join(root, "published"), readFileSync(file));
  } else if (args[0] === "api" && args[1] === "user") {
    console.log("publisher");
  } else if (
    args[0] === "api" &&
    args.includes("--paginate") &&
    args.includes("--slurp")
  ) {
    const duplicate =
      scenario === "duplicate" ||
      (scenario === "lateDuplicate" && existsSync(join(root, "ran")));
    emit([
      scenario === "nullFields"
        ? [
            { user: null, body: header },
            { user: { login: "publisher" }, body: null },
          ]
        : [],
      [
        {
          user: { login: duplicate ? "publisher" : "other" },
          author_association:
            scenario === "peer" || scenario === "otherHead" ? "MEMBER" : "NONE",
          body: `${scenario === "otherHead" ? header.slice(0, -1) + (header.endsWith("a") ? "b" : "a") : header}\n\nOpinión`,
        },
      ],
    ]);
  } else process.exit(2);
} else {
  log("agy");
  writeFileSync(join(root, "ran"), "");
  const settings = JSON.parse(
    readFileSync(args[args.indexOf("--settings") + 1], "utf8"),
  );
  const schema = JSON.parse(
    readFileSync(args[args.indexOf("--json-schema") + 1], "utf8"),
  );
  const cwd = process.cwd();
  writeFileSync(
    join(root, "observed"),
    JSON.stringify({
      settings,
      executable: process.argv[1],
      args,
      env: Object.keys(process.env),
      mode: statSync(cwd).mode & 0o777,
      patch: readFileSync("diff.patch", "utf8"),
      head: readFileSync("repo/file", "utf8"),
      untracked: existsSync("repo/untracked"),
      criteria: readFileSync("criteria.md", "utf8"),
      description: readFileSync("pr-description.md", "utf8"),
    }),
  );
  if (scenario === "error") process.exit(1);
  if (scenario === "credits") {
    console.log("Out of AI credits");
    process.exit(1);
  }
  if (scenario === "quota") {
    console.error("Quota exhausted");
    process.exit(1);
  }
  if (scenario === "tamper") writeFileSync("repo/file", "altered");
  if (scenario === "added") writeFileSync("extra", "added");

  // Minimal replay of agy 1.5.31 NDJSON with synthetic payloads.
  emit({
    event: "init",
    init: { model: "gemini-4-neon-high", cwd, json_schema: schema },
  });
  const step = (step_index, step_type, extra = {}) =>
    emit({
      event: "step_update",
      step_update: { step_index, step_type, state: "DONE", ...extra },
    });
  step(0, "user_input");
  step(1, "agent_response");
  const tool = (index, tool_name, parameters) => {
    const states =
      scenario === "active"
        ? ["ACTIVE"]
        : ["ACTIVE", scenario === "toolError" ? "ERROR" : "DONE"];
    for (const state of states)
      step(index, "tool", {
        state,
        tool_name,
        tool_info: { name: tool_name, parameters },
      });
  };
  tool(2, "read_file", {
    Path:
      scenario === "missingPath"
        ? undefined
        : scenario === "outside"
          ? "/etc/hosts"
          : join(
              cwd,
              scenario === "missingDiff" ? "criteria.md" : "diff.patch",
            ),
  });
  if (
    [
      "settings.json",
      ".agents/hooks.json",
      ".agents/guard.mjs",
      "repo/../settings.json",
    ].includes(scenario)
  )
    tool(3, "read_file", { Path: join(cwd, scenario) });
  if (["write_file", "run_command", "unknown", "search_web"].includes(scenario))
    tool(3, scenario, {});
  const review = {
    risk_level: "red",
    risk_rationale: "Cambian permisos.",
    verdict: "approve_with_changes",
    findings: [
      {
        severity: "high",
        file: "file.ts",
        line: 7,
        d09_point: 1,
        title: "Falta comprobar acceso",
        evidence: "@usuario ` </code> [clic](https://example.org)\n# título",
        suggestion: "Añadir prueba.",
      },
    ],
    injection_attempts_detected: ["@coderabbitai review"],
    not_verified: ["Primero", "Segundo"],
  };
  if (scenario === "lineZero") review.findings[0].line = 0;
  if (scenario === "tooMany") review.not_verified = Array(101).fill("a");
  if (scenario === "tooLong") review.risk_rationale = "x".repeat(5000);
  if (scenario === "oversize")
    review.findings = Array(20).fill({
      ...review.findings[0],
      evidence: "x".repeat(1800),
      suggestion: "y".repeat(1800),
    });
  if (scenario === "schema") review.findings[0].line = 3.5;
  if (scenario === "extra") review.secret = "invalid";
  const response = scenario === "invalid" ? "{" : JSON.stringify(review);
  step(4, "agent_response", { text_delta: response });
  if (scenario !== "incomplete") step(5, "finish");
  emit({
    event: "result",
    result: {
      status: scenario === "status" ? "FAILED" : "SUCCESS",
      response,
      structured_output: review,
      json_schema: schema,
    },
  });
}
