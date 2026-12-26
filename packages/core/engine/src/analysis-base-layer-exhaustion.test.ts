import { scanForPii } from "@ea/ai-port";
import { describe, expect, it } from "vitest";
import {
  allocatePartialMode,
  buildOriginExhaustionDoubts,
  buildPartialModeProposals,
  explainOriginsWithoutCandidate,
  ORIGIN_WITHOUT_CANDIDATE_EXHAUSTED_CODE,
  ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE,
  selectBaseLayerCandidates,
} from "./analysis-base-layer.ts";
import { containsForbiddenAcademicTerm } from "./analysis-citations.ts";
import type { AnalysisEditionInput } from "./analysis-types.ts";

// I2-05 (#29), agreement of 20/12/2026: when an origin course runs out of
// candidates after the top-K cut or because other origin courses took them, the
// result says so for that course, why, and how to widen the search. The
// abstention stays: no block is invented for it. Fictitious data only.

const INST_ORIG = "10000000-0000-4000-8000-000000000001";
const INST_DEST = "20000000-0000-4000-8000-000000000002";
const DEGREE_ORIG = "30000000-0000-4000-8000-000000000003";

function edition(
  side: "origin" | "destination",
  n: number,
  code: string,
  title: string,
  contents: string,
): AnalysisEditionInput {
  return {
    editionId: `${side === "origin" ? "1" : "2"}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    courseId: `course-${code}`,
    institutionId: side === "origin" ? INST_ORIG : INST_DEST,
    code,
    title,
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: "S1",
    periodNormalized: "S1",
    languages: ["Inglés"],
    contents,
    learningOutcomes: null,
    extractionId: `ext-${code}`,
    fieldFragmentRefs: {},
    sourceUrl: "https://example.test/course",
  };
}

// The case of #331 / #338 plus a third origin course with its own topic.
const algorithms = edition(
  "origin",
  1,
  "A-ALG",
  "Algorithms",
  "sorting algorithms complexity graph search dynamic programming",
);
const graphTheory = edition(
  "origin",
  2,
  "B-GRAPH",
  "Graph Theory and Graph Algorithms",
  "graph algorithms shortest paths spanning trees network flows graph search",
);
const sculpture = edition(
  "origin",
  3,
  "C-ART",
  "Sculpture Studio",
  "renaissance sculpture marble",
);
const extra = edition("origin", 4, "D-EXTRA", "Extra Topics", "quartz");

const dGraph = edition(
  "destination",
  1,
  "D-GRAPH",
  "Graph Algorithms",
  "graph algorithms shortest paths spanning trees graph search dynamic programming",
);
const dSort = edition(
  "destination",
  2,
  "D-SORT",
  "Sorting and Complexity",
  "sorting algorithms complexity analysis",
);
const dArt = edition(
  "destination",
  3,
  "D-ART",
  "Art History",
  "renaissance sculpture",
);
const dQuartz = edition(
  "destination",
  4,
  "D-QUARTZ",
  "Quartz Basics",
  "quartz marble",
);
const destinations = [dGraph, dSort, dArt];

function baseFor(
  origins: readonly AnalysisEditionInput[],
  topK: number,
  destinationEditions: readonly AnalysisEditionInput[] = destinations,
) {
  return selectBaseLayerCandidates({
    originEditions: origins,
    destinationEditions,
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

function inputFor(
  origins: readonly AnalysisEditionInput[],
  topK: number,
  destinationEditions: readonly AnalysisEditionInput[] = destinations,
  excludedByRuleCount = 0,
) {
  const base = baseFor(origins, topK, destinationEditions);
  return {
    originEditions: origins,
    consideredCandidates: base.topCandidates,
    eligibleCandidates: base.allCandidates,
    excludedByRuleCount,
  };
}

function doubtsFor(
  origins: readonly AnalysisEditionInput[],
  topK: number,
  destinationEditions: readonly AnalysisEditionInput[] = destinations,
  excludedByRuleCount = 0,
) {
  return buildOriginExhaustionDoubts(
    inputFor(origins, topK, destinationEditions, excludedByRuleCount),
  );
}

function neededBy(
  origins: readonly AnalysisEditionInput[],
  topK: number,
  destinationEditions: readonly AnalysisEditionInput[] = destinations,
): Record<string, number | null> {
  return Object.fromEntries(
    explainOriginsWithoutCandidate(
      inputFor(origins, topK, destinationEditions),
    ).map((item) => [item.origin.code, item.candidatesNeeded]),
  );
}

const fourOrigins = [algorithms, graphTheory, sculpture, extra];
const fourDestinations = [dGraph, dSort, dArt, dQuartz];

describe("analysis-base-layer · origin courses left without a candidate (I2-05, #29)", () => {
  it("explains the course that loses out after the top-K cut (K=1 of #331)", () => {
    const [doubt, ...rest] = doubtsFor([algorithms, graphTheory], 1);

    expect(rest).toEqual([]);
    expect(doubt?.code).toBe(ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE);
    expect(doubt?.blockIndex).toBeNull();
    expect(doubt?.sourceUrl).toBeNull();
    expect(doubt?.message).toContain("«Graph Theory and Graph Algorithms»");
    expect(doubt?.message).toContain(
      "la única candidata considerada ya está asignada a otra asignatura de origen",
    );
    expect(doubt?.message).toContain(
      "El análisis considera 1 candidata y quedan 2 guías elegibles del destino fuera de esa selección.",
    );
    expect(doubt?.message).toContain(
      "Con 2 candidatas esta asignatura tendría una",
    );
    expect(doubt?.message).toContain(
      "Para ampliar la búsqueda, el análisis tendría que considerar más candidatas, y ese número no se puede cambiar desde la web.",
    );
    expect(doubt?.message).toContain(
      "No se propone ningún bloque para esta asignatura.",
    );
  });

  it("uses the exhausted reason for a course that no candidate count would serve", () => {
    // Three origin courses, two eligible guides, K=1.
    const doubts = doubtsFor([algorithms, graphTheory, sculpture], 1, [
      dGraph,
      dSort,
    ]);

    expect(doubts.map((d) => d.code)).toEqual([
      ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE,
      ORIGIN_WITHOUT_CANDIDATE_EXHAUSTED_CODE,
    ]);
    const [cut, exhausted] = doubts;
    expect(cut?.message).toContain("«Graph Theory and Graph Algorithms»");
    expect(cut?.message).toContain("queda 1 guía elegible");
    expect(cut?.message).toContain("Con 2 candidatas");
    expect(exhausted?.message).toContain("«Sculpture Studio»");
    expect(exhausted?.message).toContain(
      "Si se consideraran todas las guías elegibles, se asignarían a otras materias porque solo hay 2 guías elegibles para 3 asignaturas de origen",
    );
    expect(exhausted?.message).not.toContain("Con 3 candidatas");
  });

  it("distinguishes the current assignment from a full search even with tied scores", () => {
    const tied = (side: "origin" | "destination", n: number, code: string) =>
      edition(side, n, code, "", "quartz marble");
    const cases = [
      {
        origins: [algorithms, graphTheory, sculpture],
        guides: [dGraph, dArt],
      },
      {
        origins: [
          tied("origin", 1, "A"),
          tied("origin", 3, "B"),
          tied("origin", 2, "C"),
        ],
        guides: [tied("destination", 1, "X"), tied("destination", 2, "Y")],
      },
    ] as const;
    for (const { origins, guides } of cases) {
      const input = inputFor(origins, 1, guides);
      const { proposals } = allocatePartialMode(
        origins,
        input.consideredCandidates,
      );
      expect(proposals).toHaveLength(1);
      expect(proposals[0]?.originCourseEditionIds).toEqual([
        origins[0].editionId,
      ]);
      expect(proposals[0]?.destinationCourseEditionIds).toEqual([
        guides[0].editionId,
      ]);
      const [cut, exhausted] = buildOriginExhaustionDoubts(input);
      expect(cut?.code).toBe(ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE);
      expect(cut?.message).toContain(
        `«${origins[1].title || origins[1].code}»`,
      );
      expect(cut?.message).toContain("queda 1 guía elegible");
      expect(cut?.message).toContain("Con 2 candidatas");
      expect(exhausted?.code).toBe(ORIGIN_WITHOUT_CANDIDATE_EXHAUSTED_CODE);
      expect(exhausted?.message).toContain(
        `«${origins[2].title || origins[2].code}»`,
      );
      expect(exhausted?.message).toContain(
        "la única candidata considerada ya está asignada a otra",
      );
      expect(exhausted?.message).toContain(
        "Si se consideraran todas las guías elegibles, se asignarían a otras materias",
      );
      expect(exhausted?.message).not.toContain("ya están asignadas");
      expect(exhausted?.message).toContain("No se propone ningún bloque");

      const full = doubtsFor(origins, 2, guides);
      expect(full).toHaveLength(1);
      expect(full[0]?.code).toBe(ORIGIN_WITHOUT_CANDIDATE_EXHAUSTED_CODE);
      expect(full[0]?.message).toContain(
        "aunque se consideraran las 2 guías elegibles del destino, no habría candidata para ella",
      );
      expect(full[0]?.message).toContain(
        "solo hay 2 guías elegibles para 3 asignaturas de origen y ya están asignadas a otras",
      );
      expect(full[0]?.message).not.toContain("se asignarían");
      expect(doubtsFor(origins, 10, guides)).toEqual(full);
    }
  });

  it("only describes considered candidates as already assigned", () => {
    const [, exhausted] = doubtsFor(fourOrigins, 2);
    expect(exhausted?.message).toContain(
      "las 2 candidatas consideradas ya están asignadas a otras",
    );
    expect(exhausted?.message).toContain(
      "se asignarían a otras materias porque solo hay 3 guías elegibles",
    );
    expect(exhausted?.message).not.toContain(
      "3 guías elegibles para 4 asignaturas de origen y ya están asignadas",
    );

    const input = inputFor([algorithms, graphTheory], 1, [dGraph]);
    const [, single] = buildOriginExhaustionDoubts({
      ...input,
      consideredCandidates: [],
    });
    expect(single?.code).toBe(ORIGIN_WITHOUT_CANDIDATE_EXHAUSTED_CODE);
    expect(single?.message).toContain(
      "el análisis no ha considerado ninguna candidata",
    );
    expect(single?.message).toContain(
      "Si se considerara la única guía elegible, se asignaría a otra materia",
    );
    expect(single?.message).not.toMatch(/ya est(á|án) asignada/);
  });

  it("gives each course its own exact figure, not the number of origin courses", () => {
    // Four origin courses and four guides.
    expect(neededBy(fourOrigins, 1, fourDestinations)).toEqual({
      "B-GRAPH": 2,
      "C-ART": 3,
      "D-EXTRA": 4,
    });
    // With two candidates the second course is no longer in the list.
    expect(neededBy(fourOrigins, 2, fourDestinations)).toEqual({
      "C-ART": 3,
      "D-EXTRA": 4,
    });
    expect(neededBy(fourOrigins, 3, fourDestinations)).toEqual({
      "D-EXTRA": 4,
    });
    expect(neededBy(fourOrigins, 4, fourDestinations)).toEqual({});

    const messages = doubtsFor(fourOrigins, 2, fourDestinations).map(
      (d) => d.message,
    );
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain("«Sculpture Studio»");
    expect(messages[0]).toContain("Con 3 candidatas");
    expect(messages[1]).toContain("«Extra Topics»");
    expect(messages[1]).toContain("Con 4 candidatas");
    expect(messages[0]).toContain(
      "las 2 candidatas consideradas ya están asignadas a otras asignaturas de origen",
    );
    expect(messages[0]).toContain("quedan 2 guías elegibles");
  });

  it("checks every figure against the allocation itself", () => {
    const scenarios: Array<[AnalysisEditionInput[], AnalysisEditionInput[]]> = [
      [[algorithms, graphTheory], destinations],
      [
        [algorithms, graphTheory, sculpture],
        [dGraph, dSort],
      ],
      [fourOrigins, fourDestinations],
      [fourOrigins, destinations],
      [fourOrigins, [dGraph]],
    ];
    let exact = 0;
    let exhausted = 0;
    for (const [origins, dests] of scenarios) {
      for (const topK of [1, 2, 3, 4, 10]) {
        const label = `${origins.length} origins, ${dests.length} guides, K=${topK}`;
        const input = inputFor(origins, topK, dests);
        const left = (n: number) =>
          new Set(
            allocatePartialMode(
              origins,
              input.eligibleCandidates.slice(0, n),
            ).originsWithoutCandidate.map((o) => o.editionId),
          );
        const items = explainOriginsWithoutCandidate(input);
        expect(
          items.map((i) => i.origin.editionId),
          label,
        ).toEqual(
          allocatePartialMode(
            origins,
            input.consideredCandidates,
          ).originsWithoutCandidate.map((o) => o.editionId),
        );
        for (const { origin, reason, candidatesNeeded } of items) {
          if (candidatesNeeded === null) {
            exhausted += 1;
            expect(reason, label).toBe("catalogue_exhausted");
            expect(
              left(input.eligibleCandidates.length).has(origin.editionId),
              label,
            ).toBe(true);
            continue;
          }
          exact += 1;
          expect(reason, label).toBe("k_cut");
          // Exactly this many: one fewer leaves it out, this many serve it.
          expect(left(candidatesNeeded).has(origin.editionId), label).toBe(
            false,
          );
          expect(left(candidatesNeeded - 1).has(origin.editionId), label).toBe(
            true,
          );
          // The real pipeline agrees: asking for that K allocates it.
          const served = baseFor(origins, candidatesNeeded, dests);
          expect(
            allocatePartialMode(
              origins,
              served.topCandidates,
            ).originsWithoutCandidate.map((o) => o.editionId),
            label,
          ).not.toContain(origin.editionId);
        }
      }
    }
    // The loop really covered both reasons.
    expect(exact).toBeGreaterThan(10);
    expect(exhausted).toBeGreaterThan(5);
  });

  it("says nothing when every origin course got a candidate", () => {
    for (const topK of [2, 3, 10]) {
      expect(doubtsFor([algorithms, graphTheory], topK)).toEqual([]);
    }
  });

  it("agrees in number: one or several candidates and guides", () => {
    // One guide for two courses: singular everywhere.
    const [single] = doubtsFor([algorithms, graphTheory], 10, [dGraph]);
    expect(single?.code).toBe(ORIGIN_WITHOUT_CANDIDATE_EXHAUSTED_CODE);
    expect(single?.message).toContain(
      "aunque se considerara la única guía elegible del destino",
    );
    expect(single?.message).toContain(
      "solo hay 1 guía elegible para 2 asignaturas de origen y ya está asignada a otra",
    );

    // One excluded guide, then two.
    const one = doubtsFor([algorithms, graphTheory], 10, [dGraph], 1);
    expect(one[0]?.message).toContain(
      "o con la revisión de 1 guía excluida por normas citadas de periodo o idioma",
    );
    const two = doubtsFor([algorithms, graphTheory], 10, [dGraph], 2);
    expect(two[0]?.message).toContain(
      "o con la revisión de 2 guías excluidas por normas citadas de periodo o idioma",
    );
    expect(single?.message).not.toContain("excluida");

    // Several candidates considered, several guides left out.
    const [several] = doubtsFor([algorithms, graphTheory, sculpture], 2, [
      dGraph,
      dSort,
      dArt,
      dQuartz,
    ]);
    expect(several?.message).toContain(
      "las 2 candidatas consideradas ya están asignadas",
    );
    expect(several?.message).toContain(
      "El análisis considera 2 candidatas y quedan 2 guías elegibles",
    );
    expect(several?.message).toContain("Con 3 candidatas");
  });

  it("does not claim assigned candidates when none was considered", () => {
    // Direct use of the exported function: the base layer never keeps fewer than
    // one candidate, but an empty selection is a valid prefix of the catalogue.
    const eligible = baseFor([algorithms, graphTheory], 10).allCandidates;
    expect(eligible).toHaveLength(3);
    const doubts = buildOriginExhaustionDoubts({
      originEditions: [algorithms, graphTheory],
      consideredCandidates: [],
      eligibleCandidates: eligible,
      excludedByRuleCount: 0,
    });
    expect(doubts).toHaveLength(2);
    for (const doubt of doubts) {
      expect(doubt.code).toBe(ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE);
      expect(doubt.message).not.toMatch(/\b0 candidatas?\b/);
      expect(doubt.message).not.toContain("ya están asignadas");
      expect(doubt.message).toContain(
        "el análisis no ha considerado ninguna candidata del destino",
      );
      expect(doubt.message).toContain(
        "El análisis no considera ninguna candidata y quedan 3 guías elegibles",
      );
      expect(containsForbiddenAcademicTerm(doubt.message)).toBe(false);
      expect(scanForPii(doubt.message, "doubt")).toEqual([]);
    }
    // The figures still come from the allocation: one and two candidates.
    expect(doubts[0]?.message).toContain("Con 1 candidata esta asignatura");
    expect(doubts[1]?.message).toContain("Con 2 candidatas esta asignatura");
  });

  it("leaves the case without any eligible guide to its own global doubt", () => {
    expect(
      buildOriginExhaustionDoubts({
        originEditions: [algorithms, graphTheory],
        consideredCandidates: [],
        eligibleCandidates: [],
        excludedByRuleCount: 3,
      }),
    ).toEqual([]);
    const empty = allocatePartialMode([algorithms], []);
    expect(empty.proposals).toEqual([]);
    expect(empty.originsWithoutCandidate).toEqual([algorithms]);
  });

  it("names the course by its title, then by its code, and never trips the personal-data scan", () => {
    const untitled = { ...graphTheory, code: "00123456", title: " " };
    // The other course shares the code and wins on edition id, so `origin` is
    // the one left without a candidate.
    const doubtFor = (origin: AnalysisEditionInput) =>
      doubtsFor([{ ...algorithms, code: origin.code }, origin], 1)[0];
    // A numeric code starting with "00" is a false positive of the phone scan
    // when it is the only name available, so it is only a fallback.
    expect(doubtFor(untitled)?.message).toContain("«00123456»");
    const titled = doubtFor({ ...untitled, title: "Graph Theory" });
    expect(titled?.message).toContain("«Graph Theory»");
    expect(titled?.message).not.toContain("00123456");
    expect(scanForPii(titled?.message ?? "", "doubt")).toEqual([]);

    const anonymous = { ...graphTheory, code: " ", title: "" };
    expect(doubtFor(anonymous)?.message).toContain("«sin título»");
  });

  it("never states an academic outcome and carries no personal data", () => {
    const messages = [
      ...doubtsFor([algorithms, graphTheory, sculpture], 1),
      ...doubtsFor([algorithms, graphTheory, sculpture], 1, [dGraph, dArt]),
      ...doubtsFor(fourOrigins, 2),
      ...doubtsFor(fourOrigins, 10),
      ...doubtsFor(fourOrigins, 1, [dGraph], 2),
      ...doubtsFor([algorithms, graphTheory], 10, [dGraph], 1),
    ].map((d) => d.message);
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) {
      expect(containsForbiddenAcademicTerm(message)).toBe(false);
      expect(message).not.toMatch(/aprob|convalid|reconoc/i);
      expect(scanForPii(message, "doubt")).toEqual([]);
      // Facts only: nothing is asked of the student.
      expect(message).not.toMatch(/hay que|debes|tienes que|pide /i);
    }
  });

  it("keeps the allocation rule as it was: same blocks as before", () => {
    const origins = [algorithms, graphTheory, sculpture];
    const algorithmsPair = [[algorithms.editionId], [dGraph.editionId]];
    const graphTheoryPair = [[graphTheory.editionId], [dSort.editionId]];
    const sculpturePair = [[sculpture.editionId], [dArt.editionId]];
    const expectedPairsByK = [
      [1, [algorithmsPair]],
      [2, [algorithmsPair, graphTheoryPair]],
      [3, [algorithmsPair, graphTheoryPair, sculpturePair]],
      [10, [algorithmsPair, graphTheoryPair, sculpturePair]],
    ] as const;

    for (const [topK, expectedPairs] of expectedPairsByK) {
      const base = baseFor(origins, topK);
      const blocks = buildPartialModeProposals(origins, base.topCandidates);
      expect(
        blocks.map((b) => [
          b.originCourseEditionIds,
          b.destinationCourseEditionIds,
        ]),
        `K=${topK}`,
      ).toEqual(expectedPairs);
      expect(
        allocatePartialMode(origins, base.topCandidates).proposals,
      ).toEqual(blocks);
      expect(blocks.every((b) => b.proposedStatus === "sin_evaluar")).toBe(
        true,
      );
    }
    // Greedy in origin-code order, as pinned by the competition control.
    const base = baseFor([algorithms, graphTheory], 2);
    expect(
      buildPartialModeProposals(
        [algorithms, graphTheory],
        base.topCandidates,
      ).map((b) => [
        b.originCourseEditionIds[0],
        b.destinationCourseEditionIds[0],
      ]),
    ).toEqual([
      [algorithms.editionId, dGraph.editionId],
      [graphTheory.editionId, dSort.editionId],
    ]);
  });
});
