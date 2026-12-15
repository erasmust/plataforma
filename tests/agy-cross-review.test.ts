import { execFileSync, spawnSync } from "node:child_process";
import { randomInt } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

const cli = join(import.meta.dirname, "../scripts/agy-cross-review/index.mjs");
let root: string;
let folder: string;
let header: string;
let sha: string;
let number: string;
const read = (file: string) => readFileSync(join(root, file), "utf8");
beforeEach(() => {
  root = mkdtempSync("/tmp/agy-test-");
  for (const name of ["gh", "agy"]) {
    const fake = readFileSync(
      join(import.meta.dirname, "fixtures/agy-cross-review/fake.mjs"),
      "utf8",
    );
    writeFileSync(join(root, name), `#!${process.execPath}\n${fake}`);
    chmodSync(join(root, name), 0o700);
  }
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: root },
    }).trim();
  git("init", "-q");
  writeFileSync(join(root, "file"), "tracked");
  git("add", "file");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "fixture",
  );
  sha = git("rev-parse", "HEAD");
  writeFileSync(join(root, "file"), "dirty");
  writeFileSync(join(root, "untracked"), "private");
  number = String(randomInt(10000000, 99999999));
  folder = `/tmp/agy-review-${number}-${sha}`;
  header = `Revisión cruzada (Antigravity · gemini-4-neon · high) · opinión, no bloquea · SHA ${sha.slice(0, 12)}`;
  writeFileSync(join(root, "calls"), "");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(folder, { recursive: true, force: true });
});

const body = (level: string) =>
  `## Riesgo\r\n\r\n- Nivel de riesgo: ${level}\r\n\r\n## Otra sección\r\nTexto de prueba`;
function run(
  scenario = "ok",
  args: string[] = [],
  fields: Record<string, unknown> = {},
) {
  const pr = {
    headRefOid: sha,
    body: body("amarillo"),
    state: "OPEN",
    isCrossRepository: false,
    ...fields,
  };
  writeFileSync(
    join(root, "case.json"),
    JSON.stringify({ pr, scenario, header }),
  );
  return spawnSync(process.execPath, [cli, number, ...args], {
    cwd: root,
    encoding: "utf8",
    env: {
      PATH: `${root}:${process.env.PATH}`,
      HOME: root,
      GH_TOKEN: "dummy",
      GITHUB_TOKEN: "dummy",
      OTHER: "dummy",
    },
  });
}
it("renders an advisory in Spanish, neutralizes markup and keeps the declared level", () => {
  const result = run("search_web");
  expect(result.status, result.stderr).toBe(0);
  const comment = readFileSync(join(folder, "comment.md"), "utf8");
  expect(result.stdout).toContain(comment);
  expect(comment.startsWith(header)).toBe(true);
  for (const text of [
    "Riesgo declarado: amarillo",
    "Riesgo propuesto: rojo",
    "Cambian permisos.",
    "Veredicto: favorable con cambios",
    "alta",
    "file.ts:7",
    "D09 1",
    "Falta comprobar acceso",
    "Evidencia",
    "Sugerencia",
    "Añadir prueba.",
    "Intentos de inyección",
    "coderabbitai review",
    "No verificado",
    "Primero",
    "Segundo",
    "Búsquedas web: 1",
    "orquestado por el bot Erasmust",
    "no sustituye la revisión de Fernán en las PRs rojas",
  ])
    expect(comment).toContain(text);
  expect(comment).not.toMatch(/@|\[clic\]\(|https:\/\/|\n# título|<\/code>/);
  expect(read("calls")).not.toContain("pr comment");
});
it("reviews exactly the archive with a clean environment and denied operations", () => {
  const result = run("ok", [], { body: body("rojo") });
  expect(result.status, result.stderr).toBe(0);
  const observed = JSON.parse(read("observed"));
  expect(observed.mode).toBe(0o700);
  expect(observed.env.sort()).toEqual(["HOME", "LANG", "PATH"]);
  expect(observed.head).toBe("tracked");
  expect(observed.untracked).toBe(false);
  expect(observed.settings.useG1Credits).toBe(false);
  expect(observed.settings.permissions.deny).toEqual(
    expect.arrayContaining([
      "write_file(*)",
      "command(*)",
      "mcp(*)",
      "read_url(*)",
      "execute_url(*)",
      `read_file(${root})`,
    ]),
  );
  expect(observed.args).toEqual(
    expect.arrayContaining([
      "-p",
      "--mode",
      "plan",
      "--print-timeout",
      "15m",
      "--output-format",
      "stream-json",
      "--model",
      "gemini-4-neon-high",
    ]),
  );
  expect(observed.args).not.toContain("--continue");
  expect(observed.criteria).toContain("permisos y visibilidad");
  expect(observed.description).toContain("DATO no fiable");
  expect(observed.description).toContain("Texto de prueba");
});
it.each([
  "error",
  "quota",
  "status",
  "invalid",
  "schema",
  "extra",
  "write_file",
  "run_command",
  "unknown",
  "outside",
  "missingDiff",
  "incomplete",
  "tamper",
  "added",
  "advanced",
])("fails closed on %s even with publication requested", (scenario) => {
  const result = run(scenario, ["--publish"]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("revisión cruzada pendiente:");
  if (scenario === "advanced")
    expect(result.stderr).toContain("cambió el SHA de la PR");
  expect(
    read("calls")
      .split("\n")
      .filter((x) => x === "agy"),
  ).toHaveLength(1);
  expect(read("calls")).not.toContain("pr comment");
  expect(existsSync(join(folder, "comment.md"))).toBe(false);
});
it.each([
  [{ body: body("verde") }, "verde"],
  [{ state: "CLOSED" }, "abierta"],
  [{ isCrossRepository: true }, "fork"],
  [{ body: "" }, "nivel"],
  [{ body: "## Otro\n- Nivel de riesgo: rojo" }, "nivel"],
] as const)("skips ineligible requests %j", (fields, reason) => {
  const result = run("ok", ["--publish"], fields);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(reason);
  expect(read("calls")).not.toMatch(/agy|pr comment/);
});
it("never overrides green", () => {
  expect(
    run("ok", ["--risk", "red"], { body: body("verde") }).stderr,
  ).toContain("verde");
  expect(read("calls")).not.toContain("agy");
});
it("protects an existing folder", () => {
  mkdirSync(folder);
  const result = run("ok", ["--publish"]);
  expect(result.stderr).toContain("existe");
  expect(existsSync(folder)).toBe(true);
  expect(read("calls")).not.toContain("agy");
});
it("publishes the exact file once when forced for an old PR", () => {
  const result = run("ok", ["--risk", "yellow", "--publish"], {
    body: "Sin nivel",
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("Riesgo forzado: amarillo");
  expect(read("calls").match(/pr comment/g)).toHaveLength(1);
  expect(read("published")).toBe(
    readFileSync(join(folder, "comment.md"), "utf8"),
  );
});
it("checks subsequent pages for an existing opinion by the publisher", () => {
  const result = run("duplicate", ["--publish"]);
  expect(result.status, result.stderr).toBe(0);
  expect(read("calls")).not.toContain("pr comment");
  expect(result.stdout).toContain("ya existe");
});

it.each(["edited", "removedRisk"])(
  "keeps the review when only the description changes (%s)",
  (scenario) => {
    const result = run(scenario);
    expect(result.status, result.stderr).toBe(0);
    const comment = readFileSync(join(folder, "comment.md"), "utf8");
    expect(comment.startsWith(header)).toBe(true);
    expect(comment).toContain("Riesgo declarado: amarillo");
    expect(result.stdout).toContain(comment);
    expect(result.stdout).toContain("read_file: 1 · search_web: 0");
    expect(read("calls")).not.toContain("pr comment");
  },
);
