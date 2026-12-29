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
 * A form pressed before its page is ready is sent by the browser itself. By
 * default that is a GET, and every field ends up in the address: also the
 * password, which then stays in the history and in the server logs.
 */
describe("forms", () => {
  it("only put their fields in the address to search", () => {
    const forms = files.flatMap((file) =>
      [
        ...readFileSync(join(root, file), "utf8").matchAll(
          /<[fF]orm\b((?:[^>]|=>)*)>/g,
        ),
      ].map(([, attributes = ""]) => ({ file, attributes })),
    );
    expect(forms.length).toBeGreaterThan(10);
    // React sends `action={fn}` itself, also before the page is ready.
    const safe = (attributes: string) =>
      /\smethod="post"/.test(attributes) ||
      (/\saction=\{/.test(attributes) && !/\smethod=/.test(attributes));
    expect(
      forms
        .filter(({ attributes }) => !safe(attributes))
        .map(({ file }) => file)
        .sort(),
    ).toEqual(SEARCHES);
  });
});
