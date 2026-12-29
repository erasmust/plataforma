import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import glossary from "./academic-glossary.json" with { type: "json" };
import type { AnalysisEditionInput } from "./analysis-types.ts";
import {
  computeCosineSimilarity,
  computeMultilingualLexicalSimilarity,
  computePairHybridScore,
  computeRawCosineSimilarity,
  computeVectorSimilarity,
  createCandidateRankingCorpus,
  DEFAULT_HYBRID_LEXICAL_WEIGHT,
  DEFAULT_HYBRID_VECTOR_WEIGHT,
  type RankedCandidateScore,
  rankCandidateEditions,
  rankCandidateEditionsWithPairScores,
} from "./candidate-ranking.ts";

const INST_ORIG = "10000000-0000-4000-8000-000000000001";
const INST_DEST = "20000000-0000-4000-8000-000000000002";

function edition(
  overrides: Partial<AnalysisEditionInput> & {
    editionId: string;
    code: string;
    title: string;
  },
): AnalysisEditionInput {
  return {
    courseId: `course-${overrides.code}`,
    institutionId: INST_DEST,
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: "S1",
    periodNormalized: "S1",
    languages: ["Inglés"],
    contents: null,
    learningOutcomes: null,
    extractionId: `ext-${overrides.code}`,
    fieldFragmentRefs: {},
    sourceUrl: "https://example.test/course",
    ...overrides,
  };
}

function origin(
  overrides: Partial<AnalysisEditionInput> & {
    editionId: string;
    code: string;
    title: string;
  },
): AnalysisEditionInput {
  return edition({
    institutionId: INST_ORIG,
    languages: ["Español"],
    ...overrides,
  });
}

function expectUnitScore(value: number): void {
  expect(Number.isFinite(value)).toBe(true);
  expect(value).toBeGreaterThanOrEqual(0);
  expect(value).toBeLessThanOrEqual(1);
  expect(Math.round(value * 1_000_000) / 1_000_000).toBe(value);
}

function expectValidRanking(ranking: readonly RankedCandidateScore[]): void {
  for (const entry of ranking) {
    expectUnitScore(entry.lexicalScore);
    expectUnitScore(entry.hybridScore);
    if (entry.vectorScore !== null) expectUnitScore(entry.vectorScore);
  }
}

const ORIGIN_OS = origin({
  editionId: "o-os",
  code: "ORG-SO",
  title: "Sistemas Operativos",
  contents:
    "Procesos e hilos, planificación de la CPU, gestión de memoria virtual, sistemas de ficheros y sincronización.",
});
const ORIGIN_AED = origin({
  editionId: "o-aed",
  code: "ORG-AED",
  title: "Algoritmos y Estructuras de Datos",
  contents:
    "Análisis de algoritmos, listas, pilas, colas, árboles, grafos, tablas hash y algoritmos de ordenación.",
});
const ORIGIN_BD = origin({
  editionId: "o-bd",
  code: "ORG-BD",
  title: "Bases de Datos",
  contents:
    "Modelo relacional, álgebra relacional, lenguaje SQL, normalización, transacciones e índices.",
});

const DEST_OS = edition({
  editionId: "d-os",
  code: "DST-OS",
  title: "Operating Systems",
  contents:
    "Processes and threads, CPU scheduling, virtual memory management, file systems and synchronization.",
});
const DEST_ALGO = edition({
  editionId: "d-algo",
  code: "DST-ALGO",
  title: "Algorithms and Data Structures",
  contents:
    "Algorithm analysis, lists, stacks, queues, trees, graphs, hash tables and sorting algorithms.",
});
const DEST_DB = edition({
  editionId: "d-db",
  code: "DST-DB",
  title: "Database Systems",
  contents:
    "Relational model, relational algebra, SQL language, normalization, transactions and indexes.",
});
const DEST_MKT = edition({
  editionId: "d-mkt",
  code: "DST-MKT",
  title: "Marketing Strategy",
  contents:
    "Brand positioning, consumer behaviour, advertising campaigns and pricing decisions.",
});
const DEST_ART = edition({
  editionId: "d-art",
  code: "DST-ART",
  title: "Renaissance Art History",
  contents: "Painting, sculpture and patronage in fifteenth-century Florence.",
});

describe("cosine similarity", () => {
  it("returns 1 for identical vectors", () => {
    expect(computeRawCosineSimilarity([1, 2, 3], [1, 2, 3])).toBe(1);
    expect(computeVectorSimilarity([1, 2, 3], [1, 2, 3])).toBe(1);
    expect(computeCosineSimilarity([1, 2, 3], [2, 4, 6])).toBe(1);
  });

  it("returns 0 raw / 0.5 normalised for orthogonal vectors", () => {
    expect(computeRawCosineSimilarity([1, 0], [0, 1])).toBe(0);
    expect(computeVectorSimilarity([1, 0], [0, 1])).toBe(0.5);
    expect(computeCosineSimilarity([1, 0], [0, 1])).toBe(0.5);
  });

  it("returns -1 raw / 0 normalised for opposite vectors", () => {
    expect(computeRawCosineSimilarity([1, -2], [-1, 2])).toBe(-1);
    expect(computeVectorSimilarity([1, -2], [-1, 2])).toBe(0);
    expect(computeCosineSimilarity([1, -2], [-1, 2])).toBe(0);
  });

  it("rounds to six decimals and stays in range", () => {
    const raw = computeRawCosineSimilarity([1, 2, 3], [3, 1, 2]);
    const normalised = computeVectorSimilarity([1, 2, 3], [3, 1, 2]);
    expect(raw).toBe(Math.round((11 / 14) * 1_000_000) / 1_000_000);
    expect(normalised).not.toBeNull();
    expectUnitScore(normalised ?? -1);
  });

  it("returns null for empty, mismatched, zero-norm or non-finite vectors", () => {
    const invalid: [number[], number[]][] = [
      [[], []],
      [[], [1]],
      [
        [1, 2],
        [1, 2, 3],
      ],
      [
        [0, 0],
        [1, 1],
      ],
      [
        [1, 1],
        [0, 0],
      ],
      [
        [Number.NaN, 1],
        [1, 1],
      ],
      [
        [1, 1],
        [1, Number.POSITIVE_INFINITY],
      ],
      [
        [Number.NEGATIVE_INFINITY, 1],
        [1, 1],
      ],
    ];
    for (const [left, right] of invalid) {
      expect(computeRawCosineSimilarity(left, right)).toBeNull();
      expect(computeVectorSimilarity(left, right)).toBeNull();
      expect(computeCosineSimilarity(left, right)).toBeNull();
    }
  });

  it("returns null instead of a non-finite result when values overflow", () => {
    expect(computeRawCosineSimilarity([1e200, 1e200], [1e200, 1e200])).toBe(
      null,
    );
  });
});

describe("computeMultilingualLexicalSimilarity", () => {
  it("returns 0 when either text has no alphanumeric content", () => {
    expect(computeMultilingualLexicalSimilarity("", "Operating Systems")).toBe(
      0,
    );
    expect(
      computeMultilingualLexicalSimilarity("Bases de Datos", "  ¿—!  "),
    ).toBe(0);
    expect(computeMultilingualLexicalSimilarity("", "")).toBe(0);
  });

  it("is 1 for identical text, symmetric and in [0, 1]", () => {
    expect(
      computeMultilingualLexicalSimilarity("Bases de Datos", "Bases de Datos"),
    ).toBe(1);
    const forward = computeMultilingualLexicalSimilarity(
      "Sistemas Operativos",
      "Operating Systems",
    );
    const backward = computeMultilingualLexicalSimilarity(
      "Operating Systems",
      "Sistemas Operativos",
    );
    expect(forward).toBe(backward);
    expectUnitScore(forward);
  });

  it("ignores diacritics and case", () => {
    expect(
      computeMultilingualLexicalSimilarity(
        "PROGRAMACIÓN AVANZADA",
        "programacion avanzada",
      ),
    ).toBe(1);
  });

  it.each([
    ["Sistemas Operativos", "Operating Systems", "Marketing Strategy"],
    ["Sistemas Operativos", "Sistemi Operativi", "Organic Chemistry"],
    ["Sistemas Operativos", "Betriebssysteme", "Corporate Finance"],
    [
      "Algoritmos y Estructuras de Datos",
      "Algorithms and Data Structures",
      "Renaissance Art History",
    ],
    ["Bases de Datos", "Database Systems", "Corporate Finance"],
    ["Bases de Datos", "Datenbanken", "Marketing Strategy"],
    ["Bases de Datos", "Basi di Dati", "Organic Chemistry"],
    ["Compiladores", "Compilers", "Labour Law"],
    ["Compiladores", "Compilerbau", "Labour Law"],
  ])(
    "ranks %s ↔ %s above an unrelated course (%s)",
    (source, match, unrelated) => {
      const matchScore = computeMultilingualLexicalSimilarity(source, match);
      const unrelatedScore = computeMultilingualLexicalSimilarity(
        source,
        unrelated,
      );
      expect(matchScore).toBeGreaterThan(0);
      expect(matchScore).toBeGreaterThan(unrelatedScore);
    },
  );

  it("scores strong cognate titles meaningfully high", () => {
    expect(
      computeMultilingualLexicalSimilarity(
        "Sistemas Operativos",
        "Operating Systems",
      ),
    ).toBeGreaterThan(0.5);
    expect(
      computeMultilingualLexicalSimilarity(
        "Algoritmos y Estructuras de Datos",
        "Algorithms and Data Structures",
      ),
    ).toBeGreaterThan(0.3);
  });
});

describe("rankCandidateEditions — multilingual lexical ranking", () => {
  it("matches each Spanish origin course to its English equivalent first", () => {
    const destinations = [DEST_MKT, DEST_ART, DEST_DB, DEST_ALGO, DEST_OS];
    for (const [source, expected] of [
      [ORIGIN_OS, DEST_OS],
      [ORIGIN_AED, DEST_ALGO],
      [ORIGIN_BD, DEST_DB],
    ] as const) {
      const ranking = rankCandidateEditions({
        originEditions: [source],
        destinationEditions: destinations,
      });
      expectValidRanking(ranking);
      expect(ranking[0]?.editionId).toBe(expected.editionId);
      expect(ranking[0]?.bestOriginEditionId).toBe(source.editionId);
    }
  });

  it("reports the best-matching origin edition for every destination", () => {
    const ranking = rankCandidateEditions({
      originEditions: [ORIGIN_BD, ORIGIN_OS, ORIGIN_AED],
      destinationEditions: [DEST_MKT, DEST_OS, DEST_DB, DEST_ALGO],
    });
    expectValidRanking(ranking);
    const byId = new Map(ranking.map((entry) => [entry.editionId, entry]));
    expect(byId.get("d-os")?.bestOriginEditionId).toBe("o-os");
    expect(byId.get("d-db")?.bestOriginEditionId).toBe("o-bd");
    expect(byId.get("d-algo")?.bestOriginEditionId).toBe("o-aed");
    expect(ranking.at(-1)?.editionId).toBe("d-mkt");
    for (const entry of ranking) {
      expect(entry.mode).toBe("lexical_only");
      expect(entry.vectorScore).toBeNull();
      expect(entry.hybridScore).toBe(entry.lexicalScore);
    }
  });

  it("ranks German and Italian equivalents above unrelated courses", () => {
    const ranking = rankCandidateEditions({
      originEditions: [ORIGIN_OS, ORIGIN_BD],
      destinationEditions: [
        edition({
          editionId: "d-mkt-it",
          code: "IT-MKT",
          title: "Strategia di Marketing",
        }),
        edition({
          editionId: "d-so-it",
          code: "IT-SO",
          title: "Sistemi Operativi",
        }),
        edition({ editionId: "d-bd-de", code: "DE-DB", title: "Datenbanken" }),
        edition({
          editionId: "d-law-de",
          code: "DE-LAW",
          title: "Arbeitsrecht",
        }),
      ],
    });
    expect(
      ranking
        .slice(0, 2)
        .map((entry) => entry.editionId)
        .sort(),
    ).toEqual(["d-bd-de", "d-so-it"]);
  });

  it("returns zero scores with no origin editions and empty output with no destinations", () => {
    expect(
      rankCandidateEditions({
        originEditions: [ORIGIN_OS],
        destinationEditions: [],
      }),
    ).toEqual([]);
    const ranking = rankCandidateEditions({
      originEditions: [],
      destinationEditions: [DEST_OS, DEST_DB],
    });
    expect(ranking).toEqual([
      {
        editionId: "d-db",
        bestOriginEditionId: null,
        lexicalScore: 0,
        vectorScore: null,
        hybridScore: 0,
        mode: "lexical_only",
      },
      {
        editionId: "d-os",
        bestOriginEditionId: null,
        lexicalScore: 0,
        vectorScore: null,
        hybridScore: 0,
        mode: "lexical_only",
      },
    ]);
  });

  it("is deterministic and does not mutate its input", () => {
    const destinations = [DEST_MKT, DEST_OS, DEST_DB, DEST_ALGO, DEST_ART];
    const snapshot = structuredClone(destinations);
    const first = rankCandidateEditions({
      originEditions: [ORIGIN_OS, ORIGIN_BD],
      destinationEditions: destinations,
    });
    const second = rankCandidateEditions({
      originEditions: [ORIGIN_BD, ORIGIN_OS],
      destinationEditions: [...destinations].reverse(),
    });
    expect(second).toEqual(first);
    expect(destinations).toEqual(snapshot);
  });
});

describe("rankCandidateEditions — corpus BM25 IDF", () => {
  const compilersOrigin = origin({
    editionId: "o-comp",
    code: "ORG-COMP",
    title: "Introducción a los Compiladores",
  });
  const catalogue = [
    edition({
      editionId: "d-i1",
      code: "D-I1",
      title: "Introduction to Marketing",
    }),
    edition({
      editionId: "d-i2",
      code: "D-I2",
      title: "Introduction to Economics",
    }),
    edition({
      editionId: "d-i3",
      code: "D-I3",
      title: "Introduction to Sociology",
    }),
    edition({
      editionId: "d-i4",
      code: "D-I4",
      title: "Introduction to Statistics",
    }),
    edition({
      editionId: "d-comp",
      code: "D-COMP",
      title: "Compiler Construction",
    }),
  ];

  it("lets a rare domain term (compiladores/compilers) outweigh a generic word", () => {
    const ranking = rankCandidateEditions({
      originEditions: [compilersOrigin],
      destinationEditions: catalogue,
    });
    expectValidRanking(ranking);
    expect(ranking[0]?.editionId).toBe("d-comp");
    const generic = ranking.find((entry) => entry.editionId === "d-i1");
    expect(ranking[0]?.lexicalScore).toBeGreaterThan(
      2 * (generic?.lexicalScore ?? 1),
    );
  });

  it("down-weights terms shared across the destination catalogue", () => {
    const corpus = createCandidateRankingCorpus(catalogue);
    const genericDestination = catalogue[0];
    if (!genericDestination) throw new Error("fixture");
    const withCorpus = computePairHybridScore({
      origin: compilersOrigin,
      destination: genericDestination,
      corpus,
    });
    const withoutCorpus = computePairHybridScore({
      origin: compilersOrigin,
      destination: genericDestination,
    });
    expect(withCorpus.lexicalScore).toBeLessThan(withoutCorpus.lexicalScore);
  });

  it("reproduces ranking scores with computePairHybridScore and the same corpus", () => {
    const corpus = createCandidateRankingCorpus(catalogue);
    const ranking = rankCandidateEditions({
      originEditions: [compilersOrigin],
      destinationEditions: catalogue,
    });
    for (const destination of catalogue) {
      const pair = computePairHybridScore({
        origin: compilersOrigin,
        destination,
        corpus,
      });
      const ranked = ranking.find(
        (entry) => entry.editionId === destination.editionId,
      );
      expect(pair.lexicalScore).toBe(ranked?.lexicalScore);
      expect(pair.hybridScore).toBe(ranked?.hybridScore);
      expect(pair.mode).toBe("lexical_only");
    }
  });

  it("retains exact per-origin full-catalogue pair scores in rankCandidateEditionsWithPairScores", () => {
    const origins = [ORIGIN_OS, compilersOrigin];
    const corpus = createCandidateRankingCorpus(catalogue);
    const rankedWithPairs = rankCandidateEditionsWithPairScores({
      originEditions: origins,
      destinationEditions: catalogue,
    });
    const ranked = rankCandidateEditions({
      originEditions: origins,
      destinationEditions: catalogue,
    });

    expect(rankedWithPairs.map(({ editionId }) => editionId)).toEqual(
      ranked.map(({ editionId }) => editionId),
    );
    for (const destination of catalogue) {
      const entry = rankedWithPairs.find(
        (candidate) => candidate.editionId === destination.editionId,
      );
      expect(entry?.pairScoresByOriginEditionId.size).toBe(origins.length);
      for (const originEdition of origins) {
        const expected = computePairHybridScore({
          origin: originEdition,
          destination,
          corpus,
        });
        expect(
          entry?.pairScoresByOriginEditionId.get(originEdition.editionId),
        ).toEqual(expected);
      }
    }
  });
});

describe("rankCandidateEditions — hybrid fusion and fallback", () => {
  const vectors = new Map<string, readonly number[]>([
    ["o-os", [1, 0, 0]],
    ["d-os", [0.9, 0.1, 0]],
    ["d-mkt", [0, 0, 1]],
    ["d-db", [0, 1, 0]],
  ]);

  it("exposes the default weights", () => {
    expect(DEFAULT_HYBRID_VECTOR_WEIGHT).toBe(0.7);
    expect(DEFAULT_HYBRID_LEXICAL_WEIGHT).toBe(0.3);
  });

  it("blends vector and lexical scores when both editions have vectors", () => {
    const ranking = rankCandidateEditions({
      originEditions: [ORIGIN_OS],
      destinationEditions: [DEST_MKT, DEST_OS],
      vectorsByEditionId: vectors,
    });
    expectValidRanking(ranking);
    const top = ranking[0];
    expect(top?.editionId).toBe("d-os");
    expect(top?.mode).toBe("hybrid");
    const expectedVector = computeVectorSimilarity([1, 0, 0], [0.9, 0.1, 0]);
    expect(top?.vectorScore).toBe(expectedVector);
    expect(top?.hybridScore).toBe(
      Math.round(
        (0.7 * (expectedVector ?? 0) + 0.3 * (top?.lexicalScore ?? 0)) *
          1_000_000,
      ) / 1_000_000,
    );
    const marketing = ranking.find((entry) => entry.editionId === "d-mkt");
    expect(marketing?.mode).toBe("hybrid");
    expect(marketing?.vectorScore).toBe(0.5);
  });

  it("lets vectors reorder candidates the lexical layer cannot separate", () => {
    const destinations = [
      edition({ editionId: "d-a", code: "D-A", title: "Seminar A" }),
      edition({ editionId: "d-b", code: "D-B", title: "Seminar B" }),
    ];
    const source = origin({ editionId: "o-x", code: "O-X", title: "Proyecto" });
    const lexical = rankCandidateEditions({
      originEditions: [source],
      destinationEditions: destinations,
    });
    expect(lexical.map((entry) => entry.editionId)).toEqual(["d-a", "d-b"]);
    const hybrid = rankCandidateEditions({
      originEditions: [source],
      destinationEditions: destinations,
      vectorsByEditionId: new Map([
        ["o-x", [0, 1]],
        ["d-a", [1, 0]],
        ["d-b", [0, 1]],
      ]),
    });
    expect(hybrid.map((entry) => entry.editionId)).toEqual(["d-b", "d-a"]);
    expect(hybrid[0]).toMatchObject({ mode: "hybrid", vectorScore: 1 });
  });

  it("normalises custom weights that do not sum to 1", () => {
    const ranking = rankCandidateEditions({
      originEditions: [ORIGIN_OS],
      destinationEditions: [DEST_OS],
      vectorsByEditionId: vectors,
      vectorWeight: 2,
      lexicalWeight: 2,
    });
    const top = ranking[0];
    expect(top?.hybridScore).toBe(
      Math.round(
        (0.5 * (top?.vectorScore ?? 0) + 0.5 * (top?.lexicalScore ?? 0)) *
          1_000_000,
      ) / 1_000_000,
    );
  });

  it("falls back to default weights when custom weights are invalid", () => {
    const base = rankCandidateEditions({
      originEditions: [ORIGIN_OS],
      destinationEditions: [DEST_OS],
      vectorsByEditionId: vectors,
    });
    for (const [vectorWeight, lexicalWeight] of [
      [0, 0],
      [-1, 2],
      [Number.NaN, 1],
      [1, Number.POSITIVE_INFINITY],
    ]) {
      expect(
        rankCandidateEditions({
          originEditions: [ORIGIN_OS],
          destinationEditions: [DEST_OS],
          vectorsByEditionId: vectors,
          vectorWeight,
          lexicalWeight,
        }),
      ).toEqual(base);
    }
  });

  it("falls back to lexical_only when no vectors are provided", () => {
    const ranking = rankCandidateEditions({
      originEditions: [ORIGIN_OS],
      destinationEditions: [DEST_OS, DEST_MKT],
    });
    for (const entry of ranking) {
      expect(entry.mode).toBe("lexical_only");
      expect(entry.vectorScore).toBeNull();
      expect(entry.hybridScore).toBe(entry.lexicalScore);
    }
  });

  it("falls back per pair when vectors are partial, invalid or mismatched", () => {
    const ranking = rankCandidateEditions({
      originEditions: [ORIGIN_OS],
      destinationEditions: [DEST_OS, DEST_DB, DEST_ALGO, DEST_MKT, DEST_ART],
      vectorsByEditionId: new Map<string, readonly number[]>([
        ["o-os", [1, 0, 0]],
        ["d-os", [1, 0, 0]],
        // d-db: dimension mismatch
        ["d-db", [1, 0]],
        // d-algo: missing vector
        // d-mkt: non-finite
        ["d-mkt", [Number.NaN, 0, 1]],
        // d-art: zero norm
        ["d-art", [0, 0, 0]],
      ]),
    });
    const byId = new Map(ranking.map((entry) => [entry.editionId, entry]));
    expect(byId.get("d-os")).toMatchObject({ mode: "hybrid", vectorScore: 1 });
    for (const id of ["d-db", "d-algo", "d-mkt", "d-art"]) {
      const entry = byId.get(id);
      expect(entry?.mode).toBe("lexical_only");
      expect(entry?.vectorScore).toBeNull();
      expect(entry?.hybridScore).toBe(entry?.lexicalScore);
    }
  });

  it("falls back when only the destination has a vector", () => {
    const pair = computePairHybridScore({
      origin: ORIGIN_BD,
      destination: DEST_DB,
      vectorsByEditionId: vectors,
    });
    expect(pair).toMatchObject({ mode: "lexical_only", vectorScore: null });
    expect(pair.hybridScore).toBe(pair.lexicalScore);
    expectUnitScore(pair.lexicalScore);
  });

  it("computePairHybridScore blends with vectors for both editions", () => {
    const pair = computePairHybridScore({
      origin: ORIGIN_OS,
      destination: DEST_OS,
      vectorsByEditionId: vectors,
      vectorWeight: 1,
      lexicalWeight: 0,
    });
    expect(pair.mode).toBe("hybrid");
    expect(pair.hybridScore).toBe(pair.vectorScore);
  });
});

describe("rankCandidateEditions — deterministic tie-breaking", () => {
  it("breaks equal hybrid scores by lexical score", () => {
    const source = origin({ editionId: "o-x", code: "O-X", title: "Proyecto" });
    const lexicalMatch = edition({
      editionId: "d-1",
      code: "Z-LAST",
      title: "Proyecto",
    });
    const noMatch = edition({
      editionId: "d-2",
      code: "A-FIRST",
      title: "Seminar",
    });
    // Vector-only weights give both candidates the same hybrid score (1).
    const ranking = rankCandidateEditions({
      originEditions: [source],
      destinationEditions: [noMatch, lexicalMatch],
      vectorsByEditionId: new Map([
        ["o-x", [1, 0]],
        ["d-1", [1, 0]],
        ["d-2", [2, 0]],
      ]),
      vectorWeight: 1,
      lexicalWeight: 0,
    });
    expect(ranking.map((entry) => entry.hybridScore)).toEqual([1, 1]);
    expect(ranking.map((entry) => entry.editionId)).toEqual(["d-1", "d-2"]);
    expect(ranking[0]?.lexicalScore).toBeGreaterThan(
      ranking[1]?.lexicalScore ?? 1,
    );
  });

  it("breaks equal hybrid and lexical scores by code, then editionId", () => {
    const source = origin({ editionId: "o-x", code: "O-X", title: "Robótica" });
    const ranking = rankCandidateEditions({
      originEditions: [source],
      destinationEditions: [
        edition({ editionId: "id-c", code: "B-200", title: "Seminar" }),
        edition({ editionId: "id-b", code: "A-100", title: "Seminar" }),
        edition({ editionId: "id-a", code: "A-100", title: "Seminar" }),
        edition({ editionId: "id-d", code: "C-300", title: "Seminar" }),
      ],
    });
    expect(ranking.map((entry) => entry.editionId)).toEqual([
      "id-a",
      "id-b",
      "id-c",
      "id-d",
    ]);
  });

  it("picks the best origin by code, then editionId, on equal pair scores", () => {
    const ranking = rankCandidateEditions({
      originEditions: [
        origin({ editionId: "o-2", code: "ORG-B", title: "Robótica" }),
        origin({ editionId: "o-3", code: "ORG-A", title: "Robótica" }),
        origin({ editionId: "o-1", code: "ORG-A", title: "Robótica" }),
      ],
      destinationEditions: [
        edition({ editionId: "d-rob", code: "D-ROB", title: "Robotics" }),
      ],
    });
    expect(ranking[0]?.bestOriginEditionId).toBe("o-1");
  });
});

describe("candidate ranking — safety invariants", () => {
  const source = readFileSync(
    new URL("./candidate-ranking.ts", import.meta.url),
    "utf8",
  );

  it("makes no network calls and imports only static data at runtime", () => {
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/XMLHttpRequest|WebSocket|node:http|node:net/);
    expect(source).not.toMatch(/Math\.random|Date\.now|new Date\(/);
    // The full list is closed, including the JSON import attribute. Reject
    // executable dependencies, dynamic imports and re-exports as well.
    expect(
      source.match(/^\s*import\b[^;]+;/gm)?.map((line) => line.trim()),
    ).toEqual([
      'import glossary from "./academic-glossary.json" with { type: "json" };',
      'import type { AnalysisEditionInput } from "./analysis-types.ts";',
    ]);
    expect(source).not.toMatch(
      /\b(?:import|require)\s*\(|export[^;]*\sfrom\s+["']/,
    );
  });

  it("returns only edition identifiers and scores (no personal data)", () => {
    const ranking = rankCandidateEditions({
      originEditions: [ORIGIN_OS],
      destinationEditions: [DEST_OS],
    });
    for (const entry of ranking) {
      expect(Object.keys(entry).sort()).toEqual([
        "bestOriginEditionId",
        "editionId",
        "hybridScore",
        "lexicalScore",
        "mode",
        "vectorScore",
      ]);
    }
    expect(source).not.toMatch(/userId|email|studentName|\bdni\b/i);
  });

  it("never uses forbidden academic-status wording", () => {
    expect(source).not.toMatch(/aprobad|convalidad|reconocid/i);
    const serialised = JSON.stringify(
      rankCandidateEditions({
        originEditions: [ORIGIN_OS, ORIGIN_BD],
        destinationEditions: [DEST_OS, DEST_DB, DEST_MKT],
      }),
    );
    expect(serialised).not.toMatch(/aprobad|convalidad|reconocid/i);
  });
});

describe("academic concepts across languages", () => {
  const cases = [
    [
      "Análisis de algoritmos",
      "Coste de ordenar secuencias con empates.",
      "Algorithms",
      "We count comparisons on shuffled cards.",
    ],
    [
      "Aprendizaje automático",
      "Ajustar árboles de decisión con muestras de flores.",
      "Machine Learning",
      "Decision trees predict petal colour.",
    ],
    [
      "Bases de datos",
      "Diseñar consultas sobre préstamos.",
      "Databases",
      "Build a library schema and join tables.",
    ],
    [
      "Álgebra lineal",
      "Autovalores de matrices triangulares.",
      "Linear Algebra",
      "Find eigenvalues from diagonal entries.",
    ],
    [
      "Intervalos de confianza",
      "Estimar el tamaño de una colonia.",
      "Confidence Intervals",
      "Bound an unknown population mean.",
    ],
    [
      "Transferencia de calor",
      "Medir la pérdida de energía en paredes.",
      "Heat Transfer",
      "A cooling plate warms the air.",
    ],
    [
      "Señales",
      "Calcular la respuesta en frecuencia de un sensor.",
      "Signals",
      "Plot frequency response curves for a microphone.",
    ],
    [
      "Resistencia de materiales",
      "Estudiar deformaciones en vigas.",
      "Strength of Materials",
      "Load a steel beam until it bends.",
    ],
    [
      "Teoría de juegos",
      "Estrategias para una subasta.",
      "Game Theory",
      "Bidders choose between sealed offers.",
    ],
    [
      "Contabilidad de costes",
      "Repartir gastos de fábrica.",
      "Cost Accounting",
      "Allocate overheads to workshops.",
    ],
    [
      "Derecho del trabajo",
      "Examinar despidos colectivos.",
      "Labour Law",
      "Assess protection against unfair dismissal.",
    ],
    [
      "Trabajo social",
      "Intervención en barrios urbanos.",
      "Social Work",
      "Design support for rural households.",
    ],
  ] as const;

  it.each(cases)(
    "puts %s first ahead of verbose decoys",
    (title, contents, match, body) => {
      const source = origin({ editionId: "o", code: "O", title, contents });
      const destinations = [
        edition({
          editionId: "a",
          code: "A",
          title: "Workshop",
          contents: (
            "Objetivos y evaluación. The course gives an introduction. " +
            contents +
            " Escritura y lectura crítica de informes. "
          ).repeat(12),
        }),
        edition({
          editionId: "b",
          code: "B",
          title: "Survey",
          contents: (
            match +
            " and a tour of astronomy, electronics, marketing and criminal law. "
          ).repeat(20),
        }),
        edition({ editionId: "c", code: "C", title: match, contents: body }),
      ];
      const rank = (destinationEditions: AnalysisEditionInput[]) =>
        rankCandidateEditions({
          originEditions: [source],
          destinationEditions,
        });
      const ranking = rank(destinations);
      expectValidRanking(ranking);
      expect(ranking[0]?.editionId).toBe("c");
      expect(rank(destinations.reverse())).toEqual(ranking);
    },
  );
});

describe("glossary scoring invariants", () => {
  function guide(title: string, contents = "", learningOutcomes = "") {
    return edition({
      editionId: title,
      code: title,
      title,
      contents,
      learningOutcomes,
    });
  }

  it("keeps a short subject title ahead of a survey citing the syllabus", () => {
    const source = guide(
      "Análisis de algoritmos",
      "Árboles de decisión y estructuras de datos. Estudiamos el coste de procedimientos para clasificar y ordenar listas. Programación dinámica y algoritmos de ordenación.",
    );
    const ranking = rankCandidateEditions({
      originEditions: [source],
      destinationEditions: [
        guide(
          "Seminar",
          "A tour of algorithms, data structures, dynamic programming and sorting algorithms.",
        ),
        guide(
          "Social Work",
          "Política económica y datos sobre el coste de ordenar listas de inscritos. ".repeat(
            20,
          ),
        ),
        guide("Algorithms", "Comparison based sorting"),
      ],
    });
    expect(ranking[0]?.editionId).toBe("Algorithms");
  });

  it.each([
    ["APRENDIZAJE AUTOMÁTICO", "Machine-learning"],
    ["bases de datos", "Basi di dati"],
    ["SEÑALES", "Signaux"],
    ["derecho del trabajo", "Arbeitsrecht"],
    ["transferencia de calor", "Transferência de calor"],
    ["sistemas operativos", "Systèmes d’exploitation"],
    ["ley de los grandes números", "Gesetz der großen Zahlen"],
  ])("matches %s to %s symmetrically", (es, translation) => {
    const score = computeMultilingualLexicalSimilarity(es, translation);
    expectUnitScore(score);
    expect(score).toBeGreaterThan(0.6);
    expect(computeMultilingualLexicalSimilarity(translation, es)).toBe(score);
  });

  it.each([
    "Objetivos de la asignatura. Contenidos, resultados de aprendizaje y evaluación.",
    "The course gives an introduction. Learning outcomes and assessment.",
    "Il corso fornisce un’introduzione. Obiettivi e valutazione.",
    "Le cours donne une introduction. Objectifs et évaluation.",
    "Der Kurs gibt eine Einführung. Lernziele und Bewertung.",
    "O curso oferece uma introdução. Objetivos e avaliação.",
    "",
    "   ",
    "?!",
  ])("does not score boilerplate or empty input: %s", (text) => {
    expect(computeMultilingualLexicalSimilarity(text, text)).toBe(0);
    expect(
      computeMultilingualLexicalSimilarity(
        `${text} Bases de datos`,
        "Databases",
      ),
    ).toBe(computeMultilingualLexicalSimilarity("Bases de datos", "Databases"));
  });

  it("never joins separated terms or translates ambiguous fragments", () => {
    const corpus = createCandidateRankingCorpus([
      guide(
        "red banco pie cola hilo ley derecho media actual sensible exit gift pan law net gas art",
      ),
      guide("subalgoritmos automatic learning", "machine", "learning"),
      guide("machine. Learning", "bases con datos", "base de; datos"),
      guide("regresión logística"),
    ]);
    expect([...corpus.conceptDocumentFrequency.keys()]).toEqual([
      "logistic-regression",
    ]);
    expect(
      computeMultilingualLexicalSimilarity(
        "redes de computadores",
        "computer networks",
      ),
    ).toBeGreaterThan(
      computeMultilingualLexicalSimilarity(
        "redes de computadores",
        "social networks",
      ),
    );
  });

  it("counts a concept once per edition across aliases and favors the rarer subject", () => {
    const source = guide("Señales y derecho del trabajo");
    const common = guide("Signals");
    const rare = guide("Labour law");
    const catalogue = [
      common,
      rare,
      guide("Signaux", "Señales, signals", "Signale"),
      guide("Sinais"),
      guide("Segnali"),
    ];
    const corpus = createCandidateRankingCorpus(catalogue);
    expect(corpus.conceptDocumentFrequency.get("signals")).toBe(4);
    expect(corpus.conceptDocumentFrequency.get("labor-law")).toBe(1);
    const score = (
      origin: AnalysisEditionInput,
      destination: AnalysisEditionInput,
    ) => computePairHybridScore({ origin, destination, corpus }).lexicalScore;
    expect(score(source, rare)).toBeGreaterThan(score(source, common));
    expect(score(source, rare)).toBe(score(rare, source));
    expect(
      rankCandidateEditions({
        originEditions: [source],
        destinationEditions: catalogue,
      })[0]?.lexicalScore,
    ).toBe(score(source, rare));
  });

  it("weights titles above incidental mentions in either body field and discounts padding", () => {
    const source = guide("Señales");
    const score = (destination: AnalysisEditionInput) =>
      computePairHybridScore({ origin: source, destination }).lexicalScore;
    expect(score(guide("Signals"))).toBeGreaterThan(
      score(guide("", "Signals")),
    );
    expect(score(guide("", "Signals"))).toBe(score(guide("", "", "Signals")));
    expect(score(guide("", "Signals"))).toBeGreaterThan(
      score(guide("", `Signals ${"orchard ".repeat(500)}`)),
    );
  });

  it("ranks 40 by 200 synthetic guides within five seconds", () => {
    const subjects = Object.values(glossary);
    const batch = (
      size: number,
      language: "es" | "en",
      title: string,
      body: string,
    ) =>
      Array.from({ length: size }, (_, i) => {
        // Vary the vocabulary as well as the text length for each guide.
        const topics = Array.from({ length: 60 }, (_, j) => {
          const forms =
            subjects[(i * 13 + j * 7) % subjects.length]?.[language];
          return Array.isArray(forms) ? forms[0] : forms;
        });
        return guide(`${title} ${i}`, `${body} `.repeat(12), topics.join(". "));
      });
    const originEditions = batch(
      40,
      "es",
      "Aprendizaje automático",
      "Árboles de decisión y regresión lineal. Clasificamos series temporales con redes neuronales y validación cruzada.",
    );
    const destinationEditions = batch(
      200,
      "en",
      "Machine learning",
      "Feature selection, decision trees, random forests and linear regression. Compare time series with convolutional neural networks and cross validation.",
    );
    const start = performance.now();
    const ranked = rankCandidateEditionsWithPairScores({
      originEditions,
      destinationEditions,
    });
    const elapsed = performance.now() - start;
    expect(ranked).toHaveLength(200);
    expect(
      ranked.every((row) => row.pairScoresByOriginEditionId.size === 40),
    ).toBe(true);
    expect(elapsed).toBeLessThan(5000);
  }, 10000);
});
