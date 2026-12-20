import {
  createAiPort,
  createInMemoryAiPortStore,
  FakeAiAdapter,
} from "@ea/ai-port";
import { describe, expect, it } from "vitest";
import {
  buildPartialModeProposals,
  selectBaseLayerCandidates,
} from "./analysis-base-layer.ts";
import { computeDestinationAnalysis } from "./analysis-llm.ts";
import type { AnalysisEditionInput } from "./analysis-types.ts";
import {
  computePairHybridScore,
  createCandidateRankingCorpus,
} from "./candidate-ranking.ts";

// Synthetic stability regressions for I2-05a (D30, #338):
// Preserving initial pair scores computed against the full eligible destination
// catalogue prevents surviving candidates from inverting their relative order
// after top-K truncation, without changing competition assignment or tie-breaks.

const INST_ORIG = "10000000-0000-4000-8000-000000000001";
const INST_DEST = "20000000-0000-4000-8000-000000000002";
const DEGREE_ORIG = "30000000-0000-4000-8000-000000000003";

const BASE_SCOPE = {
  institutionId: INST_ORIG,
  centreId: null,
  degreeId: DEGREE_ORIG,
  studyPlanId: null,
} as const;

function edition(
  overrides: Partial<AnalysisEditionInput> & {
    editionId: string;
    code: string;
  },
): AnalysisEditionInput {
  return {
    courseId: `course-${overrides.code}`,
    institutionId: INST_DEST,
    title: "",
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
    sourceUrl: `https://example.test/course/${overrides.code}`,
    ...overrides,
  };
}

// Minimal inversion fixture from #338:
// O-A and O-B do not compete for the same candidate, yet recalculating corpus
// statistics over the truncated K=3 joint cut [D-C, D-B, D-A] flips D-A above D-B.
const originA = edition({
  editionId: "11111111-1111-4111-8111-111111111101",
  institutionId: INST_ORIG,
  code: "O-A",
  contents: "quartz marble",
});
const originB = edition({
  editionId: "11111111-1111-4111-8111-111111111102",
  institutionId: INST_ORIG,
  code: "O-B",
  contents: "neptune uranus",
});

const destA = edition({
  editionId: "22222222-2222-4222-8222-222222222201",
  code: "D-A",
  contents: "quartz",
});
const destB = edition({
  editionId: "22222222-2222-4222-8222-222222222202",
  code: "D-B",
  contents: "marble zodiac",
});
const destC = edition({
  editionId: "22222222-2222-4222-8222-222222222203",
  code: "D-C",
  contents: "neptune uranus",
});
const destF = edition({
  editionId: "22222222-2222-4222-8222-222222222204",
  code: "D-F",
  contents: "quartz flamingo crow violet",
});
const destY = edition({
  editionId: "22222222-2222-4222-8222-222222222205",
  code: "D-Y",
  contents: "quartz crow violet orange dragon",
});

const FULL_CATALOGUE = [destA, destB, destC, destF, destY] as const;

const compAlgorithms = edition({
  editionId: "11111111-1111-4111-8111-111111111121",
  institutionId: INST_ORIG,
  code: "A-ALG",
  title: "Algorithms",
  contents: "sorting algorithms complexity graph search dynamic programming",
});
const compGraphTheory = edition({
  editionId: "11111111-1111-4111-8111-111111111122",
  institutionId: INST_ORIG,
  code: "B-GRAPH",
  title: "Graph Theory and Graph Algorithms",
  contents:
    "graph algorithms shortest paths spanning trees network flows graph search",
});
const compSharedCandidate = edition({
  editionId: "22222222-2222-4222-8222-222222222221",
  code: "D-GRAPH",
  title: "Graph Algorithms",
  contents:
    "graph algorithms shortest paths spanning trees graph search dynamic programming",
});
const compSortingCandidate = edition({
  editionId: "22222222-2222-4222-8222-222222222222",
  code: "D-SORT",
  title: "Sorting and Complexity",
  contents: "sorting algorithms complexity analysis",
});
const compUnrelatedCandidate = edition({
  editionId: "22222222-2222-4222-8222-222222222223",
  code: "D-ART",
  title: "Art History",
  contents: "renaissance sculpture",
});
const COMPETITION_CATALOGUE = [
  compUnrelatedCandidate,
  compSortingCandidate,
  compSharedCandidate,
] as const;

function runBase(
  origins: readonly AnalysisEditionInput[],
  destinations: readonly AnalysisEditionInput[],
  topK: number,
  vectorsByEditionId?: ReadonlyMap<string, readonly number[]>,
) {
  return selectBaseLayerCandidates({
    originEditions: origins,
    destinationEditions: destinations,
    rules: [],
    asOf: "2026-10-01",
    scope: BASE_SCOPE,
    mobilityPeriod: "S1",
    studentLanguages: ["Inglés"],
    topK,
    vectorsByEditionId,
  });
}

function partialAssignment(
  origins: readonly AnalysisEditionInput[],
  destinations: readonly AnalysisEditionInput[],
  topK: number,
  vectorsByEditionId?: ReadonlyMap<string, readonly number[]>,
): {
  pairs: Array<[string, string]>;
  proposals: ReturnType<typeof buildPartialModeProposals>;
  base: ReturnType<typeof runBase>;
} {
  const base = runBase(origins, destinations, topK, vectorsByEditionId);
  const proposals = buildPartialModeProposals(origins, base.topCandidates, {
    vectorsByEditionId,
  });
  const pairs = proposals.map((block): [string, string] => {
    const origin = origins.find(
      (o) => o.editionId === block.originCourseEditionIds[0],
    );
    const dest = base.topCandidates.find(
      (c) => c.edition.editionId === block.destinationCourseEditionIds[0],
    );
    return [origin?.code ?? "?", dest?.edition.code ?? "?"];
  });
  return { pairs, proposals, base };
}

describe("analysis-base-layer · score stability on top-K truncation (I2-05a, D30, #338)", () => {
  it("documents the exact #338 inversion mechanism when recomputing on the truncated K=3 subset", () => {
    const fullCorpus = createCandidateRankingCorpus(FULL_CATALOGUE);
    const fullScoreA = computePairHybridScore({
      origin: originA,
      destination: destA,
      corpus: fullCorpus,
    }).hybridScore;
    const fullScoreB = computePairHybridScore({
      origin: originA,
      destination: destB,
      corpus: fullCorpus,
    }).hybridScore;
    expect(fullScoreA).toBe(0.473418);
    expect(fullScoreB).toBe(0.639436);
    expect(fullScoreB).toBeGreaterThan(fullScoreA);

    const truncatedJointCorpus = createCandidateRankingCorpus([
      destC,
      destB,
      destA,
    ]);
    const truncatedScoreA = computePairHybridScore({
      origin: originA,
      destination: destA,
      corpus: truncatedJointCorpus,
    }).hybridScore;
    const truncatedScoreB = computePairHybridScore({
      origin: originA,
      destination: destB,
      corpus: truncatedJointCorpus,
    }).hybridScore;
    expect(truncatedScoreA).toBe(0.709138);
    expect(truncatedScoreB).toBe(0.484874);
    expect(truncatedScoreA).toBeGreaterThan(truncatedScoreB);
  });

  it("preserves full-catalogue scores in joint K=3 partial mode and avoids D-A / D-B inversion", () => {
    const individual = partialAssignment([originA], FULL_CATALOGUE, 3);
    expect(individual.base.topCandidates.map((c) => c.edition.code)).toEqual([
      "D-B",
      "D-A",
      "D-F",
    ]);
    expect(individual.pairs).toEqual([["O-A", "D-B"]]);

    const joint = partialAssignment([originA, originB], FULL_CATALOGUE, 3);
    expect(joint.base.topCandidates.map((c) => c.edition.code)).toEqual([
      "D-C",
      "D-B",
      "D-A",
    ]);
    expect(joint.pairs).toEqual([
      ["O-A", "D-B"],
      ["O-B", "D-C"],
    ]);

    // Evaluating O-A alone over the joint K=3 surviving candidates must still
    // preserve D-B ahead of D-A using the full-catalogue initial scores.
    const soloOnJointCut = buildPartialModeProposals(
      [originA],
      joint.base.topCandidates,
    );
    expect(soloOnJointCut).toHaveLength(1);
    expect(soloOnJointCut[0]?.destinationCourseEditionIds).toEqual([
      destB.editionId,
    ]);

    for (const proposal of [
      ...individual.proposals,
      ...joint.proposals,
      ...soloOnJointCut,
    ]) {
      expect(proposal.proposedStatus).toBe("sin_evaluar");
      expect(proposal.claims).toEqual([]);
    }
  });

  it("matches individual and joint results across K=3, K=5 and K=10 and under origin code permutations", () => {
    for (const topK of [3, 5, 10]) {
      const individualA = partialAssignment([originA], FULL_CATALOGUE, topK);
      const individualB = partialAssignment([originB], FULL_CATALOGUE, topK);
      const joint = partialAssignment([originA, originB], FULL_CATALOGUE, topK);

      expect(individualA.pairs).toEqual([["O-A", "D-B"]]);
      expect(individualB.pairs).toEqual([["O-B", "D-C"]]);
      expect(joint.pairs).toEqual([
        ["O-A", "D-B"],
        ["O-B", "D-C"],
      ]);
    }

    // Permuting origin codes or input order keeps the same pairing for this
    // non-competing scenario.
    const permutedA = { ...originA, code: "Z-A" };
    const permutedB = { ...originB, code: "A-B" };
    expect(
      partialAssignment([permutedA, permutedB], FULL_CATALOGUE, 3).pairs,
    ).toEqual([
      ["A-B", "D-C"],
      ["Z-A", "D-B"],
    ]);
    expect(
      partialAssignment([originB, originA], [...FULL_CATALOGUE].reverse(), 3)
        .pairs,
    ).toEqual([
      ["O-A", "D-B"],
      ["O-B", "D-C"],
    ]);
  });

  it("with K=1 does not recover candidates excluded by the cut", () => {
    const joint = partialAssignment([originA, originB], FULL_CATALOGUE, 1);
    expect(joint.base.topCandidates.map((c) => c.edition.code)).toEqual([
      "D-C",
    ]);
    expect(joint.pairs).toEqual([["O-A", "D-C"]]);
    expect(joint.proposals).toHaveLength(1);
    expect(joint.proposals[0]?.proposedStatus).toBe("sin_evaluar");
  });

  it("preserves deterministic first-code tie-breaking between identical copies of D-A regardless of input order", () => {
    const copyFirst = edition({
      editionId: "22222222-2222-4222-8222-222222222211",
      code: "D-A1",
      contents: "quartz",
    });
    const copySecond = edition({
      editionId: "22222222-2222-4222-8222-222222222212",
      code: "D-A2",
      contents: "quartz",
    });
    const tieOrigin = edition({
      editionId: "11111111-1111-4111-8111-111111111119",
      institutionId: INST_ORIG,
      code: "O-TIE",
      contents: "quartz",
    });

    const forward = partialAssignment(
      [tieOrigin],
      [copyFirst, copySecond, destC, destF],
      2,
    );
    const reversed = partialAssignment(
      [tieOrigin],
      [copySecond, copyFirst, destC, destF],
      2,
    );

    expect(forward.pairs).toEqual([["O-TIE", "D-A1"]]);
    expect(reversed.pairs).toEqual([["O-TIE", "D-A1"]]);
  });

  it("preserves full-catalogue hybrid scores when vectors are supplied", () => {
    // Give D-A and D-B identical vectors to O-A so only the lexical component
    // distinguishes them: without preserving initial catalogue scores, the
    // truncated K=3 lexical recomputation would still flip D-A over D-B.
    const vectors = new Map<string, readonly number[]>([
      [originA.editionId, [1, 0, 0]],
      [originB.editionId, [0, 1, 0]],
      [destA.editionId, [0.8, 0.2, 0]],
      [destB.editionId, [0.8, 0.2, 0]],
      [destC.editionId, [0, 1, 0]],
      [destF.editionId, [0.1, 0, 0.9]],
      [destY.editionId, [0.1, 0, 0.9]],
    ]);

    const joint = partialAssignment(
      [originA, originB],
      FULL_CATALOGUE,
      3,
      vectors,
    );
    expect(joint.base.topCandidates.map((c) => c.edition.code)).toEqual([
      "D-C",
      "D-B",
      "D-A",
    ]);
    expect(joint.pairs).toEqual([
      ["O-A", "D-B"],
      ["O-B", "D-C"],
    ]);
  });

  it("keeps computeDestinationAnalysis in partial mode aligned with full-catalogue scores and sin_evaluar abstention", async () => {
    const aiPort = createAiPort({
      adapter: new FakeAiAdapter(),
      config: {
        aiEnabled: false,
        monthlyBudgetMicroEur: 0,
        budgetWarningRatio: 0.8,
      },
      store: createInMemoryAiPortStore(),
    });

    const outcome = await computeDestinationAnalysis({
      aiPort,
      originEditions: [originA, originB],
      destinationEditions: [...FULL_CATALOGUE],
      fragments: [],
      rules: [],
      asOf: "2026-10-01",
      scope: BASE_SCOPE,
      mobilityPeriod: "S1",
      studentLanguages: ["Inglés"],
      topK: 3,
    });

    expect(outcome.isPartial).toBe(true);
    expect(outcome.partialReason).toBe("ai_disabled");
    expect(outcome.blocks).toHaveLength(2);
    expect(
      outcome.blocks.map((block) => [
        block.originCourseEditionIds[0],
        block.destinationCourseEditionIds[0],
      ]),
    ).toEqual([
      [originA.editionId, destB.editionId],
      [originB.editionId, destC.editionId],
    ]);
    for (const block of outcome.blocks) {
      expect(block.status).toBe("sin_evaluar");
      expect(block.claims).toEqual([]);
    }
  });

  it("falls back cleanly to subset scoring when candidates omit preserved pair scores", () => {
    const manualCandidates = [destC, destB, destA].map((dest) => ({
      edition: dest,
      screeningStatus: "candidata" as const,
      similarityScore: 0.5,
      periodVerdicts: [],
      languageVerdicts: [],
    }));

    const proposals = buildPartialModeProposals([originA], manualCandidates);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]?.proposedStatus).toBe("sin_evaluar");
    expect(proposals[0]?.destinationCourseEditionIds).toEqual([
      destA.editionId,
    ]);
  });

  it("leaves the #29 / #331 competing-candidates assignment unchanged across K, input orders and code permutations", () => {
    const renamedAlgorithms = { ...compAlgorithms, code: "Z-ALG" };
    const reversedCatalogue = [...COMPETITION_CATALOGUE].reverse();

    for (const topK of [2, 3, 5, 10]) {
      expect(
        partialAssignment(
          [compAlgorithms, compGraphTheory],
          COMPETITION_CATALOGUE,
          topK,
        ).pairs,
      ).toEqual([
        ["A-ALG", "D-GRAPH"],
        ["B-GRAPH", "D-SORT"],
      ]);
      expect(
        partialAssignment(
          [compGraphTheory, compAlgorithms],
          reversedCatalogue,
          topK,
        ).pairs,
      ).toEqual([
        ["A-ALG", "D-GRAPH"],
        ["B-GRAPH", "D-SORT"],
      ]);
      expect(
        partialAssignment(
          [renamedAlgorithms, compGraphTheory],
          COMPETITION_CATALOGUE,
          topK,
        ).pairs,
      ).toEqual([
        ["B-GRAPH", "D-GRAPH"],
        ["Z-ALG", "D-SORT"],
      ]);
      expect(
        partialAssignment(
          [compGraphTheory, renamedAlgorithms],
          reversedCatalogue,
          topK,
        ).pairs,
      ).toEqual([
        ["B-GRAPH", "D-GRAPH"],
        ["Z-ALG", "D-SORT"],
      ]);
    }
  });
});
