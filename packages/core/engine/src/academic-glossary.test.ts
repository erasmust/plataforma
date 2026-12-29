import { describe, expect, it } from "vitest";
import glossary from "./academic-glossary.json" with { type: "json" };
import { normalizeAcademicText } from "./candidate-ranking.ts";

describe("academic glossary", () => {
  it("has stable keys and unambiguous whole forms after normalization", () => {
    const owners = new Map<string, string>();
    expect(Object.keys(glossary).length).toBeGreaterThanOrEqual(500);
    for (const [id, translations] of Object.entries(glossary)) {
      expect(id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
      expect(translations.es).toBeTruthy();
      expect(translations.en).toBeTruthy();
      for (const [language, variants] of Object.entries(translations)) {
        expect(["es", "en", "it", "fr", "de", "pt"]).toContain(language);
        for (const form of [variants].flat()) {
          const key = normalizeAcademicText(form)
            .replace(/ß/g, "ss")
            .split(/[^a-z0-9]+/)
            .join(" ");
          expect(key).toMatch(/^[a-z]+(?: [a-z]+)*$/);
          expect(key.length).toBeGreaterThan(4);
          expect(owners.get(key) ?? id, key).toBe(id);
          owners.set(key, id);
        }
      }
    }
  });
});
