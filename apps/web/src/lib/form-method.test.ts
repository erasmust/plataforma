import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
  (file) => file.endsWith(".tsx"),
);

/** Their fields are filters, which belong in the address. */
const SEARCHES = [
  "app/equipo/normas/page.tsx",
  "app/estudiante/comparar/_explorer/explorer-search.tsx",
];

/**
 * POST, or a function of the same file: React sends it itself, also before the
 * page is ready. A spread could change either of them.
 */
function safe(attributes: string, source: string): boolean {
  if (attributes.includes("{...")) return false;
  const methods = attributes.match(/\smethod=\S+/g) ?? [];
  if (methods.length > 0)
    return methods.every((method) => method.trim() === 'method="post"');
  const action = attributes.match(/\saction=\{(\w+)\}/)?.[1];
  return (
    action !== undefined &&
    new RegExp(
      `function ${action}\\(|const \\{[^}]*\\b${action}\\b[^}]*\\} = useKeptForm\\(`,
    ).test(source)
  );
}

/**
 * A form pressed before its page is ready is sent by the browser itself. By
 * default that is a GET, and every field ends up in the address: also the
 * password, which then stays in the history and in the server logs.
 */
describe("forms", () => {
  it("only put their fields in the address to search", () => {
    const forms = files.flatMap((file) => {
      const source = readFileSync(join(root, file), "utf8");
      return [...source.matchAll(/<[fF]orm\b((?:[^>]|=>)*)>/g)].map(
        ([, attributes = ""]) => ({ file, safe: safe(attributes, source) }),
      );
    });
    expect(forms.length).toBeGreaterThan(10);
    expect(
      forms
        .filter((form) => !form.safe)
        .map(({ file }) => file)
        .sort(),
    ).toEqual(SEARCHES);
  });

  it("never let a button change how its form is sent", () => {
    expect(
      files.filter((file) =>
        /\bform(?:Method|Action)\b/i.test(
          readFileSync(join(root, file), "utf8"),
        ),
      ),
    ).toEqual([]);
  });

  it.each([
    ['method="post" onSubmit={send}', true],
    ["action={send}", true],
    ["onSubmit={send}", false],
    ['method="get" action={send}', false],
    ['method="post" {...props}', false],
    ["action={path}", false],
    ['action={"/entrar"}', false],
  ])("reads %s", (attributes, expected) => {
    const source = "async function send() {}\nconst path = '/entrar';";
    expect(safe(` ${attributes}`, source)).toBe(expected);
  });
});
