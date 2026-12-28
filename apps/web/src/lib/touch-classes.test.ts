import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const SRC = join(import.meta.dirname, "..");

/**
 * A wide screen is not a mouse: a tablet with touch is over the breakpoint
 * too. A 44 px control only shrinks there for a fine pointer.
 */
const FULL =
  /(?<![\w:-])(?:max-(?:sm|md|lg):)?(?:min-h|h|size|max-w)-(?:11|12)\b/;
const SHRINKS =
  /(?<![\w-])(?:sm|md|lg):(?:min-h|h|size|min-w|w|max-w)-(?:6|7|8|9|10|\[(?:[1-3]?\d|4[0-3])px\])(?![\w.])/;

describe("touch targets", () => {
  test("no 44 px control shrinks by width alone", () => {
    const wrong = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !file.endsWith(".test.ts"))
      .flatMap((file) =>
        (
          readFileSync(join(SRC, file), "utf8").match(/"[^"\n]*"|`[^`]*`/g) ??
          []
        )
          .filter((text) => FULL.test(text) && SHRINKS.test(text))
          .map((text) => `${file}: ${text.slice(0, 120)}`),
      );
    expect(wrong).toEqual([]);
  });

  // The base of the buttons shrinks with `pointer-fine`: a height of the same
  // breakpoint without it no longer replaces that one.
  test("a button that asks for its own height says it for a mouse too", () => {
    const wrong = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx"))
      .filter((file) =>
        /<Button\b[^>]*?className="[^"]*(?<![\w-])(?:md|lg):h-/s.test(
          readFileSync(join(SRC, file), "utf8"),
        ),
      );
    expect(wrong).toEqual([]);
  });
});
