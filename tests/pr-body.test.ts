import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

function check(text: string | null, type = "User", login = "contributor") {
  const event = { pull_request: { body: text, user: { type, login } } };
  return checkEvent(JSON.stringify(event));
}

function checkEvent(payload?: string) {
  const dir = mkdtempSync(join(tmpdir(), "pr-body-"));
  try {
    const path = join(dir, "event.json");
    if (payload !== undefined) writeFileSync(path, payload);
    return spawnSync(
      process.execPath,
      [join(root, "scripts/check-pr-body.mjs")],
      {
        encoding: "utf8",
        env: payload === undefined ? {} : { GITHUB_EVENT_PATH: path },
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("PR body validation (S-18)", () => {
  it.each([
    ["missing GITHUB_EVENT_PATH", undefined],
    [
      "invalid JSON",
      '{"pull_request":{"body":"private-description"},"event-marker":}',
    ],
    [
      "missing user",
      JSON.stringify({
        action: "event-marker",
        pull_request: { body: "private-description" },
      }),
    ],
  ] as const)("fails without disclosing event data for %s", (_, payload) => {
    const result = checkEvent(payload);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr.trim()).toBe(
      "No se pudo leer el evento de la PR desde GITHUB_EVENT_PATH.",
    );
  });

  it("keeps the PR body and author out of the workflow log", () => {
    const workflow = readFileSync(
      join(root, ".github/workflows/pr-body.yml"),
      "utf8",
    );
    expect(workflow).not.toMatch(
      /PR_BODY|PR_AUTHOR_LOGIN|github\.event\.pull_request\.(body|user)/,
    );
    for (const [text, status] of [
      [body, 0],
      ["", 1],
    ] as const) {
      const result = check(`${text}\nprivate-marker`, "User", "login-marker");
      expect(result.status).toBe(status);
      expect(result.stdout + result.stderr).not.toMatch(
        /private-marker|login-marker/,
      );
    }
  });

  it("reports missing fields for a null body", () => {
    expect(check(null).stderr).toContain("Nivel de riesgo");
  });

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

  it.each([
    ["empty", ""],
    ["whitespace", " \t "],
    ["U+200B", "\u200B"],
    ["U+200C", "\u200C"],
    ["U+200D", "\u200D"],
    ["U+FEFF", "\uFEFF"],
    ["U+2060", "\u2060"],
    ["U+00AD", "\u00AD"],
    ["U+034F", "\u034F"],
    ["U+FE0F", "\uFE0F"],
    ["U+2800", "\u2800"],
    ["HTML non-breaking space", "&nbsp;"],
    ["decimal non-breaking space", "&#160;"],
    ["hexadecimal non-breaking space", "&#xA0;"],
    ["ASCII spaces", "&#32;&#x20;"],
    ["figure spaces", "&#8199;&#x2007;"],
    ["zero-width spaces", "&#8203;&#X200B;"],
    ["blank Braille", "&#x2800;"],
    ["repeated blanks", " &nbsp;\u2800\u200B&nbsp; "],
    ["mixed", " \u200B\u200D\uFEFF\u2060\t<!-- example -->"],
  ])("reports all five fields when values are invisible (%s)", (_, value) => {
    const text = body.replace(/: .*/g, `: ${value}`);
    const result = check(text);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Nivel de riesgo");
    for (const [name] of fields) expect.soft(result.stderr).toContain(name);
  });

  it.each(fields)("rejects an invisible %s on its own", (name, value) => {
    const result = check(body.replace(value, "\u200B\u2060"));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(name);
  });

  it("accepts traceability with visible text alongside blanks", () => {
    expect(check(body.replace("runner", "&nbsp;runner\u2800")).status).toBe(0);
  });

  it("keeps visible values alongside numeric spaces", () => {
    const text = body
      .replace("runner", "&#160;runner")
      .replace("verde", "&#x20;verde&#160;");
    expect(check(text).status).toBe(0);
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

  it.each(["`<!--`", "``a ` <!-- b``"])(
    "preserves fields after inline code %s",
    (code) => {
      expect(check(`Literal ${code}\n${body}`).status).toBe(0);
      expect(check(`Literal ${code} <!--\n${body}\n-->`).status).toBe(1);
    },
  );

  it("does not close a multiline comment with Markdown inside it", () => {
    expect(check(`<!-- \`a\n${body}\n\` -->`).status).toBe(1);
    expect(check(`Unmatched \` <!--\n${body}\n-->`).status).toBe(1);
  });

  it.each(fields)("requires visible link text for %s", (name, value) => {
    for (const empty of [
      "[]()",
      "[](/url) []()",
      "[&#32;](https://example.test)",
      "[<!-- hidden -->]()",
    ]) {
      expect(check(body.replace(value, empty)).stderr).toContain(name);
    }
    expect(check(body.replace(value, `[${value}]()`)).status).toBe(0);
    expect(check(body.replace(value, "`[]()`")).status).toBe(0);
  });

  it("ignores declarations hidden in a multiline comment", () => {
    expect(check(`<!--\n${body}\n-->`).stderr).toContain("Nivel de riesgo");
  });

  it.each([
    ["U+2028", "\u2028"],
    ["U+2029", "\u2029"],
  ])(
    "keeps all declarations hidden after <!-- followed by %s",
    (_, separator) => {
      const result = check(`<!--${separator}\n${body}\n-->`);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Nivel de riesgo");
      for (const [name] of fields) expect(result.stderr).toContain(name);
      expect(check(`<!--${separator}\n${body}\n-->\n${body}`).status).toBe(0);
    },
  );

  describe.each(["```", "~~~"])("Markdown fence %s", (fence) => {
    it("only allows ASCII spaces and tabs after a closing fence", () => {
      for (const suffix of ["\u00A0", " \u2007\t"]) {
        const result = check(`${fence}\n${fence}${suffix}\n${body}`);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("Nivel de riesgo");
      }
      expect(check(`${fence}\n${fence} \t \n${body}`).status).toBe(0);
    });

    it("rejects a level that only appears in an example", () => {
      const text = body.replace(
        "- Nivel de riesgo: verde",
        `${fence}md\n- Nivel de riesgo: rojo\n${fence}`,
      );
      expect(check(text).stderr).toContain("Nivel de riesgo");
    });

    it("ignores a conflicting level inside an example", () => {
      const example = `  ${fence}markdown\r\n- Nivel de riesgo: rojo\r\n  ${fence}`;
      expect(check(`${example}\r\n${body}`).status).toBe(0);
    });

    it("ignores fields through a matching close of sufficient length", () => {
      const other = fence === "```" ? "~~~" : "```";
      const example = [
        fence + fence,
        fence,
        other,
        body,
        fence + fence + fence,
      ];
      expect(check([...example, body].join("\n")).status).toBe(0);
    });

    it("ignores unclosed fences through the end of the body", () => {
      expect(check(`${fence}\n${body}`).stderr).toContain("Harness");
    });

    it("does not interpret HTML comments in examples", () => {
      expect(check(`${fence}\n<!--\n${fence}\n${body}`).status).toBe(0);
    });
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
