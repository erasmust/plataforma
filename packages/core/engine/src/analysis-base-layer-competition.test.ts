import { describe, expect, it } from "vitest";
import {
  buildPartialModeProposals,
  selectBaseLayerCandidates,
} from "./analysis-base-layer.ts";
import type { AnalysisEditionInput } from "./analysis-types.ts";

// Synthetic control for I2-05 (#29): two origin courses compete for the same
// destination candidate. It records separately the full catalogue order, the
// order after the top-K cut and the final partial-mode block assignment, so a
// change in any of the three stages is visible on its own.
//
// The assignment assertions pin the CURRENT behaviour, which is greedy in
// origin-code order. They are a control, not a statement that this is the
// right assignment: changing it is an engine change (D09) and needs its own
// decision.

const INST_ORIG = "10000000-0000-4000-8000-000000000001";
const INST_DEST = "20000000-0000-4000-8000-000000000002";
const DEGREE_ORIG = "30000000-0000-4000-8000-000000000003";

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

const algorithms = edition({
  editionId: "11111111-1111-4111-8111-111111111111",
  institutionId: INST_ORIG,
  code: "A-ALG",
  title: "Algorithms",
  contents: "sorting algorithms complexity graph search dynamic programming",
});
const graphTheory = edition({
  editionId: "11111111-1111-4111-8111-111111111112",
  institutionId: INST_ORIG,
  code: "B-GRAPH",
  title: "Graph Theory and Graph Algorithms",
  contents:
    "graph algorithms shortest paths spanning trees network flows graph search",
});

const sharedCandidate = edition({
  editionId: "22222222-2222-4222-8222-222222222221",
  code: "D-GRAPH",
  title: "Graph Algorithms",
  contents:
    "graph algorithms shortest paths spanning trees graph search dynamic programming",
});
const sortingCandidate = edition({
  editionId: "22222222-2222-4222-8222-222222222222",
  code: "D-SORT",
  title: "Sorting and Complexity",
  contents: "sorting algorithms complexity analysis",
});
const unrelatedCandidate = edition({
  editionId: "22222222-2222-4222-8222-222222222223",
  code: "D-ART",
  title: "Art History",
  contents: "renaissance sculpture",
});

function search(origins: readonly AnalysisEditionInput[], topK: number) {
  return selectBaseLayerCandidates({
    originEditions: origins,
    destinationEditions: [
      unrelatedCandidate,
      sortingCandidate,
      sharedCandidate,
    ],
    rules: [],
    asOf: "2026-10-01",
    scope: {
      institutionId: INST_ORIG,
      centreId: null,
      degreeId: DEGREE_ORIG,
      studyPlanId: null,
    },
    mobilityPeriod: "S1",
    studentLanguages: ["Inglés"],
    topK,
  });
}

function scoreOf(
  result: ReturnType<typeof search>,
  candidate: AnalysisEditionInput,
): number {
  const found = result.allCandidates.find(
    (c) => c.edition.editionId === candidate.editionId,
  );
  if (!found) throw new Error(`missing candidate ${candidate.code}`);
  return found.similarityScore;
}

function assignment(
  origins: readonly AnalysisEditionInput[],
  topK: number,
): Array<[string, string]> {
  const base = search(origins, topK);
  return buildPartialModeProposals(origins, base.topCandidates).map((block) => {
    const origin = origins.find(
      (o) => o.editionId === block.originCourseEditionIds[0],
    );
    const destination = base.topCandidates.find(
      (c) => c.edition.editionId === block.destinationCourseEditionIds[0],
    );
    return [origin?.code ?? "?", destination?.edition.code ?? "?"];
  });
}

describe("analysis-base-layer · origins competing for one candidate (I2-05, #29)", () => {
  it("stage 1 · individual searches both rank the shared candidate first", () => {
    for (const origin of [algorithms, graphTheory]) {
      const individual = search([origin], 3);
      expect(individual.allCandidates[0]?.edition.code).toBe("D-GRAPH");
      expect(individual.allCandidates.at(-1)?.edition.code).toBe("D-ART");
    }

    // Only the first origin has a real alternative.
    const graphOnly = search([graphTheory], 3);
    expect(scoreOf(graphOnly, sortingCandidate)).toBeLessThan(
      scoreOf(graphOnly, sharedCandidate) / 5,
    );
    const algorithmsOnly = search([algorithms], 3);
    expect(scoreOf(algorithmsOnly, sortingCandidate)).toBeGreaterThan(
      scoreOf(graphOnly, sharedCandidate) / 2,
    );
  });

  it("stage 1 · the joint catalogue order keeps each candidate's best origin", () => {
    const joint = search([algorithms, graphTheory], 3);

    expect(joint.allCandidates.map((c) => c.edition.code)).toEqual([
      "D-GRAPH",
      "D-SORT",
      "D-ART",
    ]);
    expect(joint.allCandidates[0]?.bestOriginEditionId).toBe(
      algorithms.editionId,
    );
    expect(joint.allCandidates[1]?.bestOriginEditionId).toBe(
      algorithms.editionId,
    );
  });

  it("stage 2 · the top-K cut is taken from the joint order, not per origin", () => {
    expect(
      search([algorithms, graphTheory], 1).topCandidates.map(
        (c) => c.edition.code,
      ),
    ).toEqual(["D-GRAPH"]);
    expect(
      search([algorithms, graphTheory], 2).topCandidates.map(
        (c) => c.edition.code,
      ),
    ).toEqual(["D-GRAPH", "D-SORT"]);
  });

  it("stage 3 · partial mode assigns greedily in origin-code order (current behaviour)", () => {
    // The first origin by code takes the shared candidate. The second gets the
    // remaining one even though its own similarity to it is near zero.
    expect(assignment([algorithms, graphTheory], 2)).toEqual([
      ["A-ALG", "D-GRAPH"],
      ["B-GRAPH", "D-SORT"],
    ]);

    // Renaming the first origin so it sorts last flips the outcome: the
    // assignment depends on course codes, not only on similarity.
    const renamedAlgorithms = { ...algorithms, code: "Z-ALG" };
    expect(assignment([renamedAlgorithms, graphTheory], 2)).toEqual([
      ["B-GRAPH", "D-GRAPH"],
      ["Z-ALG", "D-SORT"],
    ]);

    // Input order alone does not change it.
    expect(assignment([graphTheory, algorithms], 2)).toEqual(
      assignment([algorithms, graphTheory], 2),
    );
  });

  it("stage 3 · with K=1 the second origin is left without a block", () => {
    const blocks = assignment([algorithms, graphTheory], 1);
    expect(blocks).toEqual([["A-ALG", "D-GRAPH"]]);
  });

  it("keeps destinations disjoint across blocks at every K", () => {
    for (const topK of [1, 2, 3]) {
      const destinations = assignment([algorithms, graphTheory], topK).map(
        ([, destination]) => destination,
      );
      expect(new Set(destinations).size).toBe(destinations.length);
    }
  });
});
