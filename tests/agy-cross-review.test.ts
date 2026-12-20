import { execFileSync, spawnSync } from "node:child_process";
import { randomInt } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

const cli = join(import.meta.dirname, "../scripts/agy-cross-review/index.mjs");
let root: string;
let folder: string;
let header: string;
let base: string;
let sha: string;
let number: string;
const read = (file: string) => readFileSync(join(root, file), "utf8");
const git = (...args: string[]) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: root },
  }).trim();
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
  git("init", "-q");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  git("commit", "--allow-empty", "-qm", "base");
  base = git("rev-parse", "HEAD");
  writeFileSync(join(root, "file"), "tracked");
  git("add", "file");
  git("commit", "-qm", "fixture");
  sha = git("rev-parse", "HEAD");
  writeFileSync(join(root, "file"), "dirty");
  writeFileSync(join(root, "untracked"), "private");
  number = String(randomInt(10000000, 99999999));
  folder = `/tmp/agy-review-${number}-${base}-${sha}`;
  header = `Revisión cruzada (Antigravity · gemini-4-neon · high) · opinión, no bloquea · SHA ${sha}`;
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
  path = `${root}:${process.env.PATH}`,
) {
  const pr = {
    headRefOid: sha,
    baseRefName: "main",
    baseRefOid: base,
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
      PATH: path,
      HOME: root,
      GH_TOKEN: "dummy",
      GITHUB_TOKEN: "dummy",
      OTHER: "dummy",
    },
  });
}
it("renders an advisory in Spanish, neutralizes markup and keeps the declared level", () => {
  const result = run();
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
    "Búsquedas web: 0",
    "fuera de la CI",
    "revisión independiente de D09",
    "visto bueno humano",
    base,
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
      "--no-server",
      "--disable-slash-commands",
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
  "search_web",
  "missingDiff",
  "missingPath",
  "settings.json",
  ".agents/hooks.json",
  ".agents/guard.mjs",
  "repo/../settings.json",
  "incomplete",
  "tamper",
  "added",
  "advanced",
  "retargeted",
  "baseAdvanced",
  "closed",
  "toolError",
  "active",
  "lineZero",
  "tooMany",
  "tooLong",
  "oversize",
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
  [{ baseRefName: "develop" }, "main"],
  [{ baseRefOid: "" }, "base"],
  [{ body: body("naranja") }, "inválido"],
  [{ body: body("rojo\n- Nivel de riesgo: amarillo") }, "ambiguo"],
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
it.each(["verde", "ver&#100;e", "verde <!-- comentario -->", "rojo"])(
  "never overrides a visible declaration outside the risk section (%s)",
  (level) => {
    const result = run("ok", ["--risk", "red", "--publish"], {
      body: `## Resumen\n- Nivel de riesgo: ${level}`,
    });
    expect(result.status).toBe(1);
    expect(read("calls")).not.toMatch(/agy|pr comment/);
  },
);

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
it("does not repeat a full-head review by another repository member", () => {
  const result = run("peer", ["--publish"]);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("ya existe");
  expect(read("calls")).not.toMatch(/agy|pr comment/);
});

it("does not confuse different full heads with identical abbreviated SHAs", () => {
  const result = run("otherHead", ["--publish"]);
  expect(result.status, result.stderr).toBe(0);
  expect(read("published")).toContain(sha);
});

it("checks subsequent pages for an existing opinion by the publisher", () => {
  const result = run("duplicate", ["--publish"]);
  expect(result.status, result.stderr).toBe(0);
  expect(read("calls")).not.toContain("pr comment");
  expect(result.stdout).toContain("ya existe");
  expect(read("calls").split("\n")).not.toContain("agy");
  expect(existsSync(folder)).toBe(false);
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

it("reads the exact patch from Git, ignoring the worktree and external diff settings", () => {
  const patch = git("diff", base, sha);
  git("config", "diff.noprefix", "true");
  git("config", "diff.external", "false");
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  expect(read("calls")).not.toContain("pr diff");
  const observed = JSON.parse(read("observed"));
  expect(observed.patch.trim()).toBe(patch);
  expect(observed.description).toContain(base);
  expect(observed.description).toContain(sha);
});

it.each(["base", "head", "shallow", "empty"])(
  "stops before spending quota on an invalid pair (%s)",
  (problem) => {
    if (problem === "shallow")
      writeFileSync(join(root, ".git/shallow"), `${base}\n`);
    const result = run("ok", ["--publish"], {
      headRefOid: problem === "head" ? "d".repeat(40) : sha,
      baseRefOid:
        problem === "base" ? "e".repeat(40) : problem === "empty" ? sha : base,
    });
    expect(result.status).toBe(1);
    expect(read("calls")).not.toMatch(/agy|pr comment/);
  },
);

it("fetches missing commits but never substitutes a moved reference", () => {
  const origin = join(root, "remote.git");
  git("update-ref", "refs/heads/main", base);
  git("update-ref", `refs/pull/${number}/head`, sha);
  renameSync(join(root, ".git"), origin);
  git("init", "-q");
  git("remote", "add", "origin", origin);
  // Neither commit is in the new checkout. The fixture remote has only
  // the advertised refs, not the obsolete SHA from the first request.
  expect(run("ok", ["--publish"], { headRefOid: "a".repeat(40) }).status).toBe(
    1,
  );
  expect(read("calls")).not.toMatch(/agy|pr comment/);
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(read("observed")).head).toBe("tracked");
});

it("uses the merge base for a diverged main without publishing twice per head", () => {
  const prior = base;
  base = git(
    "commit-tree",
    git("rev-parse", `${prior}^{tree}`),
    "-p",
    prior,
    "-m",
    "advance main",
  );
  folder = `/tmp/agy-review-${number}-${base}-${sha}`;
  const duplicate = run("duplicate", ["--publish"]);
  expect(duplicate.status, duplicate.stderr).toBe(0);
  expect(read("calls").split("\n")).not.toContain("agy");
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  const observed = JSON.parse(read("observed"));
  expect(observed.description).toContain(`Ancestro común ${prior}`);
  expect(observed.patch.trim()).toBe(git("diff", prior, sha));
  expect(readFileSync(join(folder, "comment.md"), "utf8")).toContain(base);
  expect(read("calls")).not.toContain("pr comment");
});

it("reads only visible risk declarations and preserves the green exclusion", () => {
  const fields = {
    body: body("rojo <!-- aclaración -->\n~~~\n- Nivel de riesgo: verde\n~~~"),
  };
  const result = run("ok", [], fields);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain("Riesgo declarado: rojo");
  expect(
    run("ok", ["--risk", "red"], { body: body("verde <!-- ejemplo -->") })
      .stderr,
  ).toContain("verde");
});

it("handles an absent body as an undeclared risk", () => {
  expect(run("ok", [], { body: null }).stderr).toContain("falta el nivel");
  expect(read("calls")).not.toMatch(/agy|pr comment/);
});

it("recognizes exhausted credits in stdout without retrying", () => {
  const result = run("credits", ["--publish"]);
  expect(result.stderr).toContain("cuota agotada");
  expect(
    read("calls")
      .split("\n")
      .filter((line) => line === "agy"),
  ).toHaveLength(1);
  expect(read("calls")).not.toContain("pr comment");
});

it("requests both base fields before and after the review", () => {
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  const views = read("calls")
    .split("\n")
    .filter((line) => line.startsWith("pr view "));
  expect(views).toHaveLength(2);
  for (const line of views) {
    expect(line).toContain("baseRefName");
    expect(line).toContain("baseRefOid");
  }
});
it("refuses an override of a declared risk", () => {
  const result = run("ok", ["--risk", "red"]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("ya tiene nivel declarado");
  expect(read("calls")).not.toContain("agy");
});
it("handles null authors and bodies during duplicate detection", () => {
  const result = run("nullFields", ["--publish"]);
  expect(result.status, result.stderr).toBe(0);
  expect(read("published")).toContain(header);
});
it("checks again for a duplicate that arrived during the review", () => {
  const result = run("lateDuplicate", ["--publish"]);
  expect(result.status, result.stderr).toBe(0);
  expect(read("calls").match(/issues\/\d+\/comments/g)).toHaveLength(2);
  expect(read("calls")).not.toContain("pr comment");
  expect(result.stdout).toContain("ya existe");
});

it.each(["symlink", "submodule", "export-ignore", "export-subst"])(
  "rejects unsafe archives (%s) before launching the reviewer",
  (kind) => {
    if (kind === "symlink") {
      symlinkSync("../untracked", join(root, "link"));
      git("add", "link");
    } else if (kind === "submodule") {
      git("update-index", "--add", "--cacheinfo", `160000,${sha},module`);
    } else {
      writeFileSync(join(root, ".gitattributes"), `extra ${kind}\n`);
      writeFileSync(join(root, "extra"), "$Format:%H$");
      git("add", "extra", ".gitattributes");
    }
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "archive",
    );
    sha = git("rev-parse", "HEAD");
    folder = `/tmp/agy-review-${number}-${base}-${sha}`;
    const result = run("ok", ["--publish"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("revisión cruzada pendiente:");
    expect(read("calls")).not.toMatch(/agy|pr comment/);
  },
);
it("disables replace objects for every local Git lookup", () => {
  writeFileSync(
    join(root, "git"),
    '#!/bin/sh\n[ "$1" = "--no-replace-objects" ] || exit 1\nexec /usr/bin/git "$@"\n',
    { mode: 0o700 },
  );
  const result = run();
  expect(result.status, result.stderr).toBe(0);
});
it.each(["directory", "nonExecutable"])(
  "ignores an invalid binary (%s) earlier in PATH",
  (kind) => {
    const dir = join(root, "bad");
    mkdirSync(dir);
    if (kind === "directory") mkdirSync(join(dir, "agy"));
    else writeFileSync(join(dir, "agy"), "invalid", { mode: 0o600 });
    const result = run("ok", [], {}, `${dir}:${root}:${process.env.PATH}`);
    expect(result.status, result.stderr).toBe(0);
    expect(read("calls").split("\n")).toContain("agy");
  },
);
it("never resolves an executable from an empty PATH component", () => {
  const safe = join(root, "safe");
  mkdirSync(safe);
  for (const name of ["gh", "agy"])
    symlinkSync(join(root, name), join(safe, name));
  const result = run("ok", [], {}, `:${safe}:/usr/bin:/bin`);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(read("observed")).executable).toBe(join(safe, "agy"));
});
it("rejects an absent PATH without invoking any CLI", async () => {
  const { findReviewer } = await import(
    "../scripts/agy-cross-review/review.mjs"
  );
  expect(() => findReviewer(undefined)).toThrow(/PATH/);
});
it("restricts outside reads and guards tool calls before execution", () => {
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  const { settings } = JSON.parse(read("observed"));
  expect(settings.allowNonWorkspaceAccess).toBe(false);
  expect(settings.permissions.allow.sort()).toEqual(
    ["criteria.md", "diff.patch", "pr-description.md", "repo"]
      .map((name) => `read_file(${join(folder, name)})`)
      .sort(),
  );
  expect(settings.permissions.deny).toEqual(
    expect.arrayContaining([
      "read_file(/etc)",
      "read_file(/proc)",
      "read_file(/var)",
    ]),
  );
  const hooks = JSON.parse(
    readFileSync(join(folder, ".agents/hooks.json"), "utf8"),
  );
  const [
    {
      matcher,
      hooks: [{ command }],
    },
  ] = hooks.review.PreToolUse;
  const check = (name: string, Path: string) => {
    expect(name).toMatch(new RegExp(matcher));
    const response = execFileSync("/bin/sh", ["-c", command], {
      cwd: folder,
      input: JSON.stringify({ toolCall: { name, args: { Path } } }),
      encoding: "utf8",
    });
    return JSON.parse(response).decision;
  };
  expect(check("read_file", "diff.patch")).toBe("allow");
  for (const path of ["criteria.md", "pr-description.md", "repo/file"])
    expect(check("read_file", path)).toBe("allow");
  symlinkSync(join(root, "untracked"), join(folder, "link"));
  for (const path of [
    "/",
    "/tmp",
    "/etc/hostname",
    "/proc",
    "/var",
    join(root, "untracked"),
    "../other",
    "settings.json",
    ".agents/hooks.json",
    ".agents/guard.mjs",
    "repo/../settings.json",
    "prompt.txt",
    "schema.json",
    "link",
  ]) {
    expect(check("read_file", path)).toBe("deny");
  }
  for (const name of [
    "edit_file",
    "search_web",
    "invoke_subagent",
    "manage_subagents",
    "define_subagent",
    "run_workflow",
    "read_url",
    "execute_url",
    "unknown",
  ]) {
    expect(check(name, "diff.patch")).toBe("deny");
  }
});

it("retains the web search count when rendering an advisory independently of validation", async () => {
  const { render } = await import("../scripts/agy-cross-review/review.mjs");
  const comment = render(
    {
      searches: 1,
      review: {
        risk_level: "red",
        risk_rationale: "Cambios",
        verdict: "reject",
        findings: [],
        injection_attempts_detected: [],
        not_verified: [],
      },
    },
    { risk: "rojo", origin: "declarado" },
    sha,
    base,
  );
  expect(comment).toContain("Búsquedas web: 1");
});
