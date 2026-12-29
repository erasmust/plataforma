import { describe, expect, it } from "vitest";
import glossary from "./academic-glossary.json" with { type: "json" };
import type { AnalysisEditionInput } from "./analysis-types.ts";
import {
  createCandidateRankingCorpus,
  normalizeAcademicText,
} from "./candidate-ranking.ts";

function conceptsIn(title: string): string[] {
  const corpus = createCandidateRankingCorpus([
    { editionId: "a", code: "A", title } as AnalysisEditionInput,
  ]);
  return [...corpus.conceptDocumentFrequency.keys()].sort();
}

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

  it.each([
    ["Grundlagen der künstlichen Intelligenz", "artificial-intelligence"],
    ["Einführung in neuronale Netze", "neural-networks"],
    ["Datenbanksysteme", "databases"],
    ["Strömungslehre", "fluid-mechanics"],
    ["Stochastik", "probability"],
    ["Mikroökonomik", "microeconomics"],
    ["Redes neuronais", "neural-networks"],
    ["Investigação operacional", "operations-research"],
    ["Controlo automático", "automatic-control"],
    ["Elettrotecnica", "electrical-engineering"],
    ["Électrotechnique", "electrical-engineering"],
    ["Automatique", "automatic-control"],
  ])("knows the common form %s", (title, id) => {
    expect(conceptsIn(title)).toEqual([id]);
  });

  it("nests the same concepts in every language", () => {
    for (const [id, translations] of Object.entries(glossary)) {
      const [first, ...others] = Object.values(translations)
        .flat()
        .map((form) => conceptsIn(form).join(" "));
      expect(first, id).toContain(id);
      for (const other of others) expect(other, id).toBe(first);
    }
    expect(conceptsIn("Algorithmenanalyse")).toEqual(
      conceptsIn("Análisis de algoritmos"),
    );
  });
});
