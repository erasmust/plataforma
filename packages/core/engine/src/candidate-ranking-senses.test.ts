import { describe, expect, it } from "vitest";
import type { AnalysisEditionInput } from "./analysis-types.ts";
import {
  createCandidateRankingCorpus,
  rankCandidateEditions,
} from "./candidate-ranking.ts";
import cases from "./candidate-ranking-cases.json" with { type: "json" };

// Every guide in these cases is fictitious. The ranking reads only these fields.
function guide(title = "", contents = ""): AnalysisEditionInput {
  return {
    editionId: title,
    code: title,
    title,
    contents,
    learningOutcomes: null,
  } as AnalysisEditionInput;
}

function rank(origin: AnalysisEditionInput, others: AnalysisEditionInput[]) {
  return rankCandidateEditions({
    originEditions: [origin],
    destinationEditions: others,
  });
}

function conceptsOf(title: string, contents = ""): string[] {
  const corpus = createCandidateRankingCorpus([guide(title, contents)]);
  return [...corpus.conceptDocumentFrequency.keys()].sort();
}

/** Origin, right destination and a decoy, each with its contents. */
function rankCase(row: readonly string[]) {
  const [title, contents, match, matchContents, decoy, decoyContents] = row;
  return rank(guide(title, contents), [
    guide(match, matchContents),
    guide(decoy, decoyContents),
    ...cases.others.map(([other, text]) => guide(other, text)),
  ]);
}

const named = (rows: readonly string[][]) =>
  rows.map((row) => [row[0], row[2], row] as const);

describe("one word with several senses", () => {
  it.each(named(cases.otherSense.solved))(
    "puts %s next to %s, not to the subject that shares a word",
    (_origin, match, row) => {
      expect(rankCase(row)[0]?.editionId).toBe(match);
    },
  );

  // The guides share too few letters and the glossary lacks the subject. Move
  // a case above when it improves.
  it.each(named(cases.otherSense.behind))(
    "still leaves %s behind the decoy of %s",
    (_origin, match, row) => {
      const position = rankCase(row).findIndex((r) => r.editionId === match);
      expect(position).toBeGreaterThan(0);
    },
  );

  // "in" also introduces the field of application ("statistics in medicine").
  const unread = ["Recursividad en la narrativa"];
  it.each(
    named(
      cases.otherSense.behind.filter(([title = ""]) => !unread.includes(title)),
    ),
  )("gives the decoy of %s no credit for the concept", (_origin, _m, row) => {
    const decoy = rankCase(row).find((r) => r.editionId === row[4]);
    expect(decoy?.lexicalScore).toBeLessThan(0.35);
  });

  it.each(named(cases.plainSubject))(
    "still matches %s with %s",
    (_origin, match, row) => {
      expect(rankCase(row)[0]?.editionId).toBe(match);
    },
  );
});

describe("pairs of subjects between languages", () => {
  const behind = {
    full: ["Resistencia de materiales"],
    title: [
      "Psicología del desarrollo",
      "Cálculo",
      "Resistencia de materiales",
      "Teoría de control",
    ],
  };
  const rows = Object.entries(cases.pairs).flatMap(
    ([language, { pairs, distractors }]) =>
      pairs.flatMap((pair) =>
        (["full", "title"] as const).map((mode) => ({
          language,
          mode,
          origin: pair[0] ?? "",
          match: pair[2] ?? "",
          contents: pair[1],
          destinations: [
            ...pairs.map(([, , title, text]) => [title, text]),
            ...distractors,
          ],
        })),
      ),
  );

  it.each(rows)(
    "ranks $origin → $match ($language, $mode)",
    ({ mode, origin, match, contents, destinations }) => {
      const text = (value?: string) => (mode === "full" ? value : "");
      const ranking = rank(
        guide(origin, text(contents)),
        destinations.map(([title, body]) => guide(title, text(body))),
      );
      const position = ranking.findIndex((r) => r.editionId === match);
      if (behind[mode].includes(origin)) expect(position).toBeGreaterThan(0);
      else expect(position).toBe(0);
    },
  );
});

describe("reading concepts in context", () => {
  it.each([
    "Desde la óptica del autor. Uso de la hoja de cálculo.",
    "La persona física y su actividad física. Firma electrónica.",
    "Hacemos un análisis real de la situación.",
    "Análisis funcional del lenguaje",
    "Le courrier électronique et la chimie physique",
    "Attività fisica, posta elettronica e microscopia elettronica",
    "Pessoa física, atividade física e correio eletrônico",
    "Traffic signals and a real analysis of the junction",
  ])("finds no subject in: %s", (contents) => {
    expect(conceptsOf("", contents)).toEqual([]);
  });

  it.each([
    ["el cálculo, la óptica y la estadística", "calculus optics statistics"],
    ["Termodinámica\nÓptica\nEstadística", "optics statistics thermodynamics"],
    ["Distribución\nnormal", "normal-distribution"],
    ["Fondamenti dell'informatica", "computer-science"],
    ["apprentissage automatique", "machine-learning"],
  ])("finds the subjects in %j", (contents, concepts) => {
    expect(conceptsOf("", contents).join(" ")).toBe(concepts);
  });

  it("does not bring back in the body a word misused in the title", () => {
    expect(conceptsOf("Educación física", "Historia de la física")).toEqual([]);
    expect(conceptsOf("Deporte", "Historia de la física")).toEqual(["physics"]);
  });

  it("does not let a general concept outrank a guide on the specific one", () => {
    const [first] = rank(
      guide("Psicología del desarrollo", "Etapas de la infancia y apego."),
      [
        guide("Educational Psychology", "Motivation in the classroom."),
        guide("Psychology", "Perception, memory and personality."),
        guide("Child Development", "Stages of infancy and attachment."),
      ],
    );
    expect(first?.editionId).toBe("Child Development");
  });
});
