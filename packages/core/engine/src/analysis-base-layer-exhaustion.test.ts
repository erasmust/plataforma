import { scanForPii } from "@ea/ai-port";
import { describe, expect, it } from "vitest";
import {
  allocatePartialMode,
  buildOriginExhaustionDoubts,
  buildPartialModeProposals,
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
const destinations = [
  edition(
    "destination",
    1,
    "D-GRAPH",
    "Graph Algorithms",
    "graph algorithms shortest paths spanning trees graph search dynamic programming",
  ),
  edition(
    "destination",
    2,
    "D-SORT",
    "Sorting and Complexity",
    "sorting algorithms complexity analysis",
  ),
  edition("destination", 3, "D-ART", "Art History", "renaissance sculpture"),
];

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

function explain(
  origins: readonly AnalysisEditionInput[],
  topK: number,
  destinationEditions: readonly AnalysisEditionInput[] = destinations,
) {
  const base = baseFor(origins, topK, destinationEditions);
  const allocation = allocatePartialMode(origins, base.topCandidates);
  return {
    allocation,
    doubts: buildOriginExhaustionDoubts({
      originsWithoutCandidate: allocation.originsWithoutCandidate,
      originCount: origins.length,
      consideredCount: base.topCandidates.length,
      eligibleCount: base.allCandidates.length,
      excludedByRuleCount: base.excludedByRule.length,
    }),
  };
}

describe("analysis-base-layer · origin courses left without a candidate (I2-05, #29)", () => {
  it("explains the course that loses out after the top-K cut (K=1 of #331)", () => {
    const { allocation, doubts } = explain([algorithms, graphTheory], 1);

    expect(allocation.proposals).toHaveLength(1);
    expect(allocation.originsWithoutCandidate.map((o) => o.code)).toEqual([
      "B-GRAPH",
    ]);
    expect(doubts).toHaveLength(1);
    const [doubt] = doubts;
    expect(doubt?.code).toBe(ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE);
    expect(doubt?.blockIndex).toBeNull();
    expect(doubt?.sourceUrl).toBeNull();
    // Names the course, the reason and the way to widen the search.
    expect(doubt?.message).toContain("«Graph Theory and Graph Algorithms»");
    expect(doubt?.message).toContain("las 1 candidatas consideradas");
    expect(doubt?.message).toContain("Quedan 2 guías elegibles");
    expect(doubt?.message).toContain("al menos 2 candidatas");
    expect(doubt?.message).toContain(
      "No se propone ningún bloque para esta asignatura.",
    );
  });

  it("gives one doubt per course, in the order the courses were tried", () => {
    const { allocation, doubts } = explain(
      [sculpture, graphTheory, algorithms],
      1,
    );

    expect(allocation.originsWithoutCandidate.map((o) => o.code)).toEqual([
      "B-GRAPH",
      "C-ART",
    ]);
    expect(doubts.map((d) => d.message.match(/«([^»]+)»/)?.[1])).toEqual([
      "Graph Theory and Graph Algorithms",
      "Sculpture Studio",
    ]);
    // Asking for as many candidates as origin courses is enough here.
    for (const doubt of doubts) {
      expect(doubt.message).toContain("al menos 3 candidatas");
    }
  });

  it("says nothing when every origin course got a candidate", () => {
    for (const topK of [2, 3, 10]) {
      expect(explain([algorithms, graphTheory], topK).doubts).toEqual([]);
    }
  });

  it("separates exhaustion of the whole catalogue from the top-K cut", () => {
    // Four origin courses, only three eligible guides: widening K does not help.
    const extra = edition("origin", 4, "D-EXTRA", "Extra", "quartz");
    const { doubts } = explain([algorithms, graphTheory, sculpture, extra], 10);

    expect(doubts).toHaveLength(1);
    const [doubt] = doubts;
    expect(doubt?.code).toBe(ORIGIN_WITHOUT_CANDIDATE_EXHAUSTED_CODE);
    expect(doubt?.message).toContain("«Extra»");
    expect(doubt?.message).toContain(
      "solo hay 3 guías elegibles para 4 asignaturas de origen",
    );
    expect(doubt?.message).toContain(
      "Considerar más candidatas no cambia este resultado.",
    );
    expect(doubt?.message).toContain("que se publiquen más guías del destino");
    expect(doubt?.message).not.toContain("excluida");
  });

  it("warns when the cut and a short catalogue add up", () => {
    const extra = edition("origin", 4, "D-EXTRA", "Extra", "quartz");
    const { doubts } = explain([algorithms, graphTheory, sculpture, extra], 1);

    const last = doubts.at(-1);
    expect(last?.code).toBe(ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE);
    expect(last?.message).toContain("al menos 3 candidatas");
    expect(last?.message).toContain(
      "Aun considerándolas todas, solo hay 3 guías elegibles para 4 asignaturas de origen",
    );
  });

  it("mentions guides excluded by cited rules as another way to widen the search", () => {
    const [doubt] = buildOriginExhaustionDoubts({
      originsWithoutCandidate: [graphTheory],
      originCount: 2,
      consideredCount: 1,
      eligibleCount: 1,
      excludedByRuleCount: 2,
    });
    expect(doubt?.code).toBe(ORIGIN_WITHOUT_CANDIDATE_EXHAUSTED_CODE);
    expect(doubt?.message).toContain(
      "o revisar 2 guías excluidas por normas citadas de periodo o idioma",
    );
    const [single] = buildOriginExhaustionDoubts({
      originsWithoutCandidate: [graphTheory],
      originCount: 2,
      consideredCount: 1,
      eligibleCount: 1,
      excludedByRuleCount: 1,
    });
    expect(single?.message).toContain("solo hay 1 guía elegible");
    expect(single?.message).toContain("revisar 1 guía excluida");
  });

  it("leaves the case without any eligible guide to its own global doubt", () => {
    expect(
      buildOriginExhaustionDoubts({
        originsWithoutCandidate: [algorithms, graphTheory],
        originCount: 2,
        consideredCount: 0,
        eligibleCount: 0,
        excludedByRuleCount: 3,
      }),
    ).toEqual([]);
    const empty = allocatePartialMode([algorithms], []);
    expect(empty.proposals).toEqual([]);
    expect(empty.originsWithoutCandidate).toEqual([algorithms]);
  });

  it("names the course by its title, then by its code, and never trips the personal-data scan", () => {
    const untitled = { ...graphTheory, code: "00123456", title: " " };
    const input = {
      originCount: 2,
      consideredCount: 1,
      eligibleCount: 3,
      excludedByRuleCount: 0,
    };
    // A numeric code starting with "00" is a false positive of the phone scan
    // when it is the only name available, so it is only a fallback.
    const [byCode] = buildOriginExhaustionDoubts({
      ...input,
      originsWithoutCandidate: [untitled],
    });
    expect(byCode?.message).toContain("«00123456»");
    const [byTitle] = buildOriginExhaustionDoubts({
      ...input,
      originsWithoutCandidate: [{ ...untitled, title: "Graph Theory" }],
    });
    expect(byTitle?.message).toContain("«Graph Theory»");
    expect(byTitle?.message).not.toContain("00123456");
    expect(scanForPii(byTitle?.message ?? "", "doubt")).toEqual([]);

    const anonymous = { ...graphTheory, code: " ", title: "" };
    const [doubt] = buildOriginExhaustionDoubts({
      originsWithoutCandidate: [anonymous],
      originCount: 2,
      consideredCount: 1,
      eligibleCount: 3,
      excludedByRuleCount: 0,
    });
    expect(doubt?.message).toContain("«sin título»");
  });

  it("never states an academic outcome and carries no personal data", () => {
    const messages = [
      ...explain([algorithms, graphTheory, sculpture], 1).doubts,
      ...explain(
        [
          algorithms,
          graphTheory,
          sculpture,
          edition("origin", 4, "D-EXTRA", "Extra", "quartz"),
        ],
        10,
      ).doubts,
    ].map((d) => d.message);
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) {
      expect(containsForbiddenAcademicTerm(message)).toBe(false);
      expect(message).not.toMatch(/aprob|convalid|reconoc/i);
      expect(scanForPii(message, "doubt")).toEqual([]);
    }
  });

  it("keeps the allocation rule as it was: same blocks as before", () => {
    const origins = [algorithms, graphTheory, sculpture];
    for (const topK of [1, 2, 3, 10]) {
      const base = baseFor(origins, topK);
      const blocks = buildPartialModeProposals(origins, base.topCandidates);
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
      [algorithms.editionId, destinations[0]?.editionId],
      [graphTheory.editionId, destinations[1]?.editionId],
    ]);
  });
});
