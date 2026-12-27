import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(join(import.meta.dirname, path), "utf8");
const css = read("globals.css");
const { color } = JSON.parse(read("../../../../brand/tokens.json"));

/** Names that shadcn/ui also uses carry a prefix in globals.css. */
const CSS_NAME: Record<string, string> = {
  background: "brand-background",
  border: "brand-border",
  foreground: "brand-foreground",
};

type Token = { $value: string };
type Group = Record<string, Token | Record<string, Token>>;

function flatten(group: Group, prefix = ""): [string, string][] {
  return Object.entries(group).flatMap(([name, value]) =>
    "$value" in value
      ? [
          [
            `${prefix}${CSS_NAME[name] ?? name}`,
            (value as Token).$value.toLowerCase(),
          ] as [string, string],
        ]
      : flatten(value as Group, `${prefix}${name}-`),
  );
}

function tokens(mode: "light" | "dark"): [string, string][] {
  const { neutral, brand, status, feedback } = color[mode];
  return [
    ...flatten(neutral),
    ...flatten(brand),
    ...flatten(status, "status-"),
    ...flatten(feedback),
  ];
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [
    number,
    number,
  ];
  return (x + 0.05) / (y + 0.05);
}

describe("brand tokens (MA-06)", () => {
  it("globals.css uses the values in brand/tokens.json", () => {
    const dark = new Map(tokens("dark"));
    for (const [name, light] of tokens("light")) {
      expect(css).toContain(
        `--${name}: light-dark(${light}, ${dark.get(name)});`,
      );
    }
  });

  it.each(["light", "dark"] as const)("text reaches AA in %s mode", (mode) => {
    const t = Object.fromEntries(tokens(mode)) as Record<string, string>;
    const pairs = [
      ["on-action", "action"],
      ["on-action", "action-hover"],
      ["on-action", "action-active"],
      ["on-action", "accent-text"],
      ["on-sun", "sun"],
      ["error", "error-bg"],
      ...["brand-foreground", "ink-muted", "accent-text", "error"].flatMap(
        (text) =>
          [
            "brand-background",
            "surface",
            "soft",
            "stone",
            "accent-soft",
            "tint",
          ].map((background) => [text, background]),
      ),
      ...[
        "recommended",
        "conditional",
        "not-evaluated",
        "needs-review",
        "unconfirmed",
      ].map((s) => [`status-${s}-text`, `status-${s}-bg`]),
    ] as [string, string][];
    for (const [text, background] of pairs) {
      expect(
        contrast(t[text] as string, t[background] as string),
        `${text} on ${background}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
  it.each(["light", "dark"] as const)(
    "form fields reach 3:1 in %s mode",
    (mode) => {
      const t = Object.fromEntries(tokens(mode)) as Record<string, string>;
      for (const background of ["brand-background", "surface", "soft"])
        expect(
          contrast(t["border-control"] as string, t[background] as string),
          background,
        ).toBeGreaterThanOrEqual(3);
    },
  );
});
