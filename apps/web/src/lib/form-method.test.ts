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
 * Their `action` is a function, which React sends itself, also before the page
 * is ready. Before adding one here, check that it is not an address.
 */
const FUNCTION_ACTIONS = [
  "app/equipo/instituciones/entry-form.tsx",
  "app/equipo/normas/rule-form.tsx",
  "app/equipo/revision/review-forms.tsx",
  "app/equipo/revision/review-forms.tsx",
];

/** The opening tag of every form, up to the `>` that is not inside a value. */
function openings(source: string): string[] {
  return [...source.matchAll(/<[fF]orm(?=[\s>])/g)].map(({ index }) => {
    let depth = 0;
    for (let at = index; at < source.length; at++) {
      // A quoted value of the tag itself: its braces are only text.
      if (depth === 0 && /["']/.test(source.charAt(at))) {
        at = source.indexOf(source.charAt(at), at + 1);
        if (at < 0) break;
      } else if (source[at] === "{") depth++;
      else if (source[at] === "}") depth--;
      else if (source[at] === ">" && depth === 0)
        return source.slice(index, at + 1);
    }
    throw new Error("Unclosed form");
  });
}

/** Written as `method="post"`, once, and with nothing that could replace it. */
function posts(opening: string): boolean {
  const methods = opening.match(/\smethod\s*=\s*\S+/gi) ?? [];
  return (
    methods.length === 1 &&
    /^\smethod="post">?$/.test(methods[0]) &&
    !/\{\s*\.\.\./.test(opening)
  );
}

/**
 * A form pressed before its page is ready is sent by the browser itself. By
 * default that is a GET, and every field ends up in the address: also the
 * password, which then stays in the history and in the server logs.
 */
describe("forms", () => {
  it("are sent by POST unless they search or their action is a function", () => {
    const forms = files.flatMap((file) =>
      openings(readFileSync(join(root, file), "utf8")).map((opening) => ({
        file,
        opening,
      })),
    );
    expect(forms.length).toBeGreaterThan(10);
    expect(
      forms
        .filter(({ opening }) => !posts(opening))
        .map(({ file }) => file)
        .sort(),
    ).toEqual([...SEARCHES, ...FUNCTION_ACTIONS].sort());
    // Still a value of the code, not an address written there or nothing.
    for (const { file, opening } of forms)
      if (FUNCTION_ACTIONS.includes(file) && !posts(opening))
        expect(opening).toMatch(/\saction=\{(?:submit|send)\}/);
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
    ['<form method="post" onSubmit={send}>', true],
    ['<form onSubmit={(event) => send(event)} method="post">', true],
    ['<form method="post" title="{">', true],
    [`<form method="post" title='say "hello'>`, true],
    ["<form onSubmit={send}>", false],
    ["<form action={send}>", false],
    ['<form method="get">', false],
    ['<form method="post" {...props}>', false],
    ['<form method="post" { ...{ method: "get" } }>', false],
    ['<form method="post" method="get">', false],
  ])("reads %s", (source, expected) => {
    expect(openings(`${source}<p>text</p></form>`).map(posts)).toEqual([
      expected,
    ]);
  });
});
