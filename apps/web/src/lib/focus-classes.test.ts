import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const SRC = join(import.meta.dirname, "..");

/**
 * In Tailwind `outline-none` also fixes the outline style, so the ring that
 * `focus-visible:outline-2` asks for on the same element is never drawn.
 */
const CANCELLED =
  /(?<![\w-])focus:outline-none\b[^"`]*focus-visible:outline-\d|focus-visible:outline-\d[^"`]*(?<![\w-])focus:outline-none\b/;

describe("focus ring", () => {
  test("no element asks for a ring and cancels it at once", () => {
    const wrong = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx"))
      .filter((file) => CANCELLED.test(readFileSync(join(SRC, file), "utf8")));
    expect(wrong).toEqual([]);
  });
});
