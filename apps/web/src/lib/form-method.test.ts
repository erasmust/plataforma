import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
  (file) => file.endsWith(".tsx"),
);

/**
 * A form pressed before its page is ready is sent by the browser itself. By
 * default that is a GET, and every field ends up in the address: also the
 * password, which then stays in the history and in the server logs.
 */
describe("forms that send with JavaScript", () => {
  it("never put their fields in the address", () => {
    const forms = files.flatMap((file) =>
      [
        ...readFileSync(join(root, file), "utf8").matchAll(
          /<form\b((?:[^>]|=>)*)>/g,
        ),
      ].map(([, attributes = ""]) => ({ file, attributes })),
    );
    const handled = forms.filter(({ attributes }) =>
      attributes.includes("onSubmit"),
    );
    expect(handled.length).toBeGreaterThan(10);
    expect(
      handled
        .filter(({ attributes }) => !/\b(?:method|action)=/.test(attributes))
        .map(({ file }) => file),
    ).toEqual([]);
  });
});
