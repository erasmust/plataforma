import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const fields = [
  ["Harness", "runner"],
  ["Modelo", "test-model"],
  ["Esfuerzo", "high"],
  ["Orquestador", "humano"],
] as const;
const body = [
  "- Nivel de riesgo: verde",
  ...fields.map(([name, value]) => `- ${name}: ${value}`),
].join("\n");

function check(text: string, type = "User", login = "contributor") {
  return spawnSync(
    process.execPath,
    [join(root, "scripts/check-pr-body.mjs")],
    {
      encoding: "utf8",
      env: { PR_BODY: text, PR_AUTHOR_TYPE: type, PR_AUTHOR_LOGIN: login },
    },
  );
}

describe("PR body validation (S-18)", () => {
  it.each(["verde", "amarillo", "rojo"])("accepts %s", (level) => {
    const text = body.replace("verde", level).replaceAll("\n", "\r\n");
    expect(check(text).status).toBe(0);
  });

  it.each(["", "azul", "verde o rojo", "<!-- verde -->"])(
    "rejects a missing or invalid risk level (%s)",
    (level) => {
      const text = body.replace(
        "- Nivel de riesgo: verde",
        level && `- Nivel de riesgo: ${level}`,
      );
      const result = check(text);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/Nivel de riesgo.*verde.*amarillo.*rojo/);
    },
  );

  it.each(fields)("requires a visible value for %s", (name, value) => {
    for (const replacement of [
      "",
      `- ${name}:   `,
      `- ${name}: <!-- ejemplo -->`,
    ]) {
      const result = check(body.replace(`- ${name}: ${value}`, replacement));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(name);
    }
  });

  it("reports all missing fields until the template is filled in", () => {
    const template = readFileSync(
      join(root, ".github/pull_request_template.md"),
      "utf8",
    );
    const result = check(template);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Nivel de riesgo");
    for (const [name] of fields) expect(result.stderr).toContain(name);
    let filled = template.replace("Nivel de riesgo:", "Nivel de riesgo: rojo");
    for (const [name, value] of fields) {
      filled = filled.replace(`${name}:`, `${name}: ${value}`);
    }
    expect(check(filled).status).toBe(0);
  });

  it("ignores declarations hidden in a multiline comment", () => {
    expect(check(`<!--\n${body}\n-->`).stderr).toContain("Nivel de riesgo");
  });

  it("rejects conflicting levels without logging the input", () => {
    const result = check(
      `${body}\n- Nivel de riesgo: rojo\n::warning::untrusted`,
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Nivel de riesgo");
    expect(result.stdout + result.stderr).not.toContain("untrusted");
  });

  it("exempts bot authors by type or login only", () => {
    expect(check("", "Bot").status).toBe(0);
    expect(check("", "User", "dependabot[bot]").status).toBe(0);
    expect(check("", "User", "helper-bot").status).toBe(1);
  });
});
