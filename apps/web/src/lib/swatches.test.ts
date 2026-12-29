import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const SRC = join(import.meta.dirname, "..");

/** Forced colours and paper drop a background: `data-swatch` keeps it. */
test("a dot whose colour says a status keeps it without backgrounds", () => {
  const dots = readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .flatMap((file) =>
      [
        ...readFileSync(join(SRC, file), "utf8").matchAll(
          /<span\b(?:(?!<|\/>)[\s\S])*?(?:STATUS_DOT\[|background: SEGMENT_COLOR\[)/g,
        ),
      ].map(([tag]) => ({ file, marked: tag.includes("data-swatch") })),
    );
  expect(dots.length).toBeGreaterThanOrEqual(3);
  expect(dots.filter((dot) => !dot.marked)).toEqual([]);
});
