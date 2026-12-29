import { describe, expect, it } from "vitest";
import glossary from "./academic-glossary.json" with { type: "json" };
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

  it.each(named(cases.otherSense.behind))(
    "gives the decoy of %s little credit for the concept",
    (_origin, _match, row) => {
      const decoy = rankCase(row).find((r) => r.editionId === row[4]);
      expect(decoy?.lexicalScore).toBeLessThan(0.35);
    },
  );

  // The words that change the sense are new, whatever joins them to it.
  it.each([
    ["Cálculo y pago de herencias", "Calculus"],
    ["Cálculo y reparto hereditario", "Calculus"],
    ["Optimización de motores de búsqueda", "Optimisation"],
    ["Optimización en motores de búsqueda", "Optimisation"],
    ["Programación y evaluación didáctica", "Programming"],
    ["Montaje y programación en museos", "Programming"],
  ])("does not take %s for %s", (title, decoy) => {
    const [first] = rank(guide(title), [guide(decoy)]);
    expect(first?.lexicalScore).toBeLessThan(0.35);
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

describe("evidence behind the concepts", () => {
  it.each(named(cases.inPassing))(
    "puts %s next to %s, not to a guide that cites the same concept",
    (_origin, match, row) => {
      expect(rankCase(row)[0]?.editionId).toBe(match);
    },
  );

  // One mention must never beat a clear likeness in words, for any concept.
  it("does not move two unrelated guides ahead when both cite one concept", () => {
    const origin = ["Fonética y fonología", "Sonidos, sílaba y entonación."];
    const match = guide(
      "Phonetics and Phonology",
      "Sounds, syllable and intonation.",
    );
    const unrelated = [
      ["Roman Pottery", "Kilns, glazes and trade routes."],
      ["Wound Care", "Dressings, hygiene and home visits."],
    ];
    for (const { es, en } of Object.values(glossary)) {
      const [spanish, english] = [[es].flat()[0], [en].flat()[0]];
      const [first, ...others] = rank(
        guide(origin[0], `${origin[1]} Ejemplos de ${spanish}.`),
        [
          ...unrelated.map(([title, text]) =>
            guide(title, `${text} Examples of ${english}.`),
          ),
          match,
        ],
      );
      expect(first?.editionId, english).toBe(match.editionId);
      for (const { lexicalScore } of others) {
        expect(lexicalScore, english).toBeLessThan(0.1);
      }
    }
  });

  it.each([
    ["Desde la óptica del autor. Uso de la hoja de cálculo.", "Optics"],
    ["La persona física y su actividad física.", "Physics"],
    ["Hacemos un análisis real de la situación.", "Real Analysis"],
    ["Attività fisica e posta elettronica", "Electronics"],
    ["Traffic signals at the junction", "Signals"],
  ])("gives little credit to a stray word in: %s", (contents, subject) => {
    const [first] = rank(guide("Taller", contents), [guide(subject)]);
    expect(first?.lexicalScore).toBeLessThan(0.35);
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

describe("finding concepts in a text", () => {
  it.each([
    ["el cálculo, la óptica y la estadística", "calculus optics statistics"],
    ["Distribución\nnormal", "normal-distribution"],
    ["Fondamenti dell'informatica", "computer-science"],
    ["apprentissage automatique", "machine-learning"],
    ["Ingeniería Informática", "computer-science"],
    ["Didáctica Matemáticas", "mathematics"],
  ])("finds the subjects in %j", (contents, concepts) => {
    expect(conceptsOf("", contents).join(" ")).toBe(concepts);
  });

  const list = "Termodinámica\nÓptica\nEstadística\nAcústica";
  it.each([
    ["as written", list],
    ["in capitals", list.toUpperCase()],
    ["in lowercase", list.toLowerCase()],
    ["with decomposed accents", list.normalize("NFD")],
    ["with bullets", list.replace(/^/gm, "• ")],
    ["with numbers", list.replace(/^/gm, "1. ")],
  ])("reads a list with one subject per line %s", (_name, contents) => {
    expect(conceptsOf("", contents)).toEqual([
      "acoustics",
      "optics",
      "statistics",
      "thermodynamics",
    ]);
  });

  it("reads a long text without punctuation in linear time", () => {
    const start = performance.now();
    const text = "cálculo y ".repeat(20_000);
    expect(conceptsOf(text, text)).toEqual(["calculus"]);
    rank(guide(text, text), [guide(text, text)]);
    expect(performance.now() - start).toBeLessThan(5000);
  }, 10_000);
});
