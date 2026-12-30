import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { APP_COLORS } from "./app-colors";

const read = (path: string) =>
  readFileSync(join(import.meta.dirname, "../../../..", path), "utf8");

it("uses the colours of brand/tokens.json", () => {
  const { light, dark } = JSON.parse(read("brand/tokens.json")).color;
  for (const [name, values] of Object.entries(APP_COLORS)) {
    const token = (mode: typeof light) =>
      (mode.neutral[name] ?? mode.brand[name]).$value;
    expect(values, name).toEqual([token(light), token(dark)]);
  }
});

it("draws the symbol of brand/logo", () => {
  expect(read("apps/web/src/app/icon.svg").trim()).toBe(
    read("brand/logo/isotipo.svg").trim(),
  );
});
