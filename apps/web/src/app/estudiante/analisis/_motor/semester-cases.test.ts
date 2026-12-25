import {
  ANALYSIS_DISCLAIMER,
  type AnalysisEditionInput,
  containsForbiddenAcademicTerm,
} from "@ea/engine";
import { describe, expect, it } from "vitest";
import {
  rehearseSemester,
  type SemesterInput,
  type SemesterRehearsal,
} from "./semester";

const ORIG_INST = "inst-orig";
const DEST_INST = "inst-dest";
const DEGREE = "deg-orig";
const YEAR = "2026-27";
const PERIOD = "S1" as const;

const SCOPE = {
  institutionId: ORIG_INST,
  centreId: null,
  degreeId: DEGREE,
  studyPlanId: null,
} as const;

const PLACEMENT = {
  offerId: "off-1",
  campusId: "cmp-1",
  destinationInstitutionId: DEST_INST,
  academicYear: YEAR,
} as const;

type Combination = NonNullable<SemesterRehearsal["initial"]>;

function edition(
  side: "origin" | "destination",
  slug: string,
  over: Partial<AnalysisEditionInput> = {},
): AnalysisEditionInput {
  const prefix = side === "origin" ? "orig" : "dest";
  const editionId = over.editionId ?? `${prefix}-ed-${slug}`;
  return {
    editionId,
    courseId: over.courseId ?? `${prefix}-c-${slug}`,
    institutionId: side === "origin" ? ORIG_INST : DEST_INST,
    code: over.code ?? `${prefix[0]}-${slug}`,
    title: over.title ?? `synthetic course ${slug}`,
    academicYear: YEAR,
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: PERIOD,
    periodNormalized: PERIOD,
    languages: ["Inglés"],
    contents: `synthetic syllabus ${slug}`,
    learningOutcomes: `synthetic outcomes ${slug}`,
    extractionId: `ext-${editionId}`,
    fieldFragmentRefs: {},
    sourceUrl: `https://example.org/guides/${editionId}`,
    ...over,
  };
}

function linkFor(ed: AnalysisEditionInput): SemesterInput["links"][number] {
  return {
    ...PLACEMENT,
    editionId: ed.editionId,
    period: PERIOD,
    sourceQuote: `oferta confirmada para ${ed.code} en primer semestre`,
    sourceUrl: `https://example.org/offers/${ed.editionId}`,
  };
}

function input(
  over: Partial<SemesterInput> & {
    selectedOriginCourseIds: readonly string[];
    originEditions: readonly AnalysisEditionInput[];
    destinationEditions: readonly AnalysisEditionInput[];
  },
): SemesterInput {
  return {
    rules: [],
    asOf: "2026-10-01",
    scope: SCOPE,
    placement: PLACEMENT,
    mobilityPeriod: PERIOD,
    studentLanguages: ["Inglés"],
    links: over.destinationEditions.map(linkFor),
    ...over,
  };
}

function pairsOf(combo: Combination): Array<[string, string]> {
  return combo.blocks.map((block) => [
    block.originCourseEditionIds[0] ?? "",
    block.destinationCourseEditionIds[0] ?? "",
  ]);
}

function assertHonestDisjoint(combo: Combination) {
  expect(combo.blocks.length).toBeGreaterThan(0);
  const originCourses = new Set(combo.origins.map((e) => e.courseId));
  const destCourses = new Set(combo.destinations.map((e) => e.courseId));
  expect(originCourses.size).toBe(combo.origins.length);
  expect(destCourses.size).toBe(combo.destinations.length);

  for (const block of combo.blocks) {
    expect(block.status).toBe("sin_evaluar");
    expect(block.claims).toEqual([]);
    for (const doubt of block.doubts) {
      expect(containsForbiddenAcademicTerm(doubt.message)).toBe(false);
    }
  }
  for (const doubt of combo.analysisDoubts) {
    expect(containsForbiddenAcademicTerm(doubt.message)).toBe(false);
  }
  const usedDestIds = new Set(combo.destinations.map((e) => e.editionId));
  expect(combo.links.every((link) => usedDestIds.has(link.editionId))).toBe(
    true,
  );
}

describe("rehearseSemester allocation and alternatives", () => {
  it("uses normalized vector keys and falls back on ambiguous aliases", () => {
    const o = edition("origin", "abc");
    const d = edition("destination", "abc");
    const vectorsByEditionId = new Map([
      [o.editionId.toUpperCase(), [1, 0]],
      [d.editionId.toUpperCase(), [1, 0]],
    ]);
    const args = input({
      originEditions: [o],
      destinationEditions: [d],
      selectedOriginCourseIds: [o.courseId],
      vectorsByEditionId,
    });
    expect(rehearseSemester(args).candidates[0]?.rankingMode).toBe("hybrid");
    vectorsByEditionId.set(d.editionId, [0, 1]);
    expect(rehearseSemester(args).candidates[0]?.rankingMode).toBe(
      "lexical_only",
    );
  });

  it("returns no combination when selection is empty, missing, or has no destinations", () => {
    const oAlg = edition("origin", "alg", {
      title: "algorithms",
      contents: "sorting graphs dynamic programming",
    });
    const dAlg = edition("destination", "alg", {
      title: "algorithms",
      contents: "sorting graphs dynamic programming",
    });

    const empty = rehearseSemester(
      input({
        selectedOriginCourseIds: [],
        originEditions: [oAlg],
        destinationEditions: [dAlg],
      }),
    );
    expect(empty.initial).toBeNull();
    expect(empty.alternatives).toEqual([]);
    expect(empty.selectedCourseIds).toEqual([]);
    expect(empty.unverifiedEditionIds).toEqual([]);
    expect(empty.disclaimer).toBe(ANALYSIS_DISCLAIMER);
    expect(containsForbiddenAcademicTerm(empty.disclaimer)).toBe(false);

    const missing = rehearseSemester(
      input({
        selectedOriginCourseIds: ["orig-c-missing"],
        originEditions: [oAlg],
        destinationEditions: [dAlg],
      }),
    );
    expect(missing.initial).toBeNull();
    expect(missing.alternatives).toEqual([]);
    expect(missing.selectedCourseIds).toEqual(["orig-c-missing"]);
    expect(missing.missingOriginCourseIds).toEqual(["orig-c-missing"]);

    const noDest = rehearseSemester(
      input({
        selectedOriginCourseIds: [oAlg.courseId],
        originEditions: [oAlg],
        destinationEditions: [],
      }),
    );
    expect(noDest.initial).toBeNull();
    expect(noDest.alternatives).toEqual([]);
    expect(noDest.selectedCourseIds).toEqual([oAlg.courseId]);
    expect(noDest.missingOriginCourseIds).toEqual([]);
  });

  it("reports partial coverage with uncoveredCourseIds on exhaustion, topK cut, and missing origin", () => {
    const oA = edition("origin", "a", {
      code: "o-a",
      title: "algorithms",
      contents: "graphs sorting complexity",
    });
    const oB = edition("origin", "b", {
      code: "o-b",
      title: "databases",
      contents: "relational sql transactions",
    });
    const oC = edition("origin", "c", {
      code: "o-c",
      title: "compilers",
      contents: "lexers parsers syntax trees",
      creditsValue: "9",
    });
    const dA = edition("destination", "a", {
      code: "d-a",
      title: "algorithms",
      contents: "graphs sorting complexity",
    });
    const dB = edition("destination", "b", {
      code: "d-b",
      title: "databases",
      contents: "relational sql transactions",
    });

    const exhausted = rehearseSemester(
      input({
        selectedOriginCourseIds: [oA.courseId, oB.courseId, oC.courseId],
        originEditions: [oA, oB, oC],
        destinationEditions: [dA, dB],
      }),
    );
    expect(exhausted.initial).not.toBeNull();
    const init = exhausted.initial as Combination;
    assertHonestDisjoint(init);
    expect(pairsOf(init)).toEqual([
      [oA.editionId, dA.editionId],
      [oB.editionId, dB.editionId],
    ]);
    expect(init.uncoveredCourseIds).toEqual([oC.courseId]);
    expect(init.originCredits).toEqual({ total: "12", system: "ECTS" });
    expect(init.exhaustion).toEqual([
      expect.objectContaining({
        origin: expect.objectContaining({ courseId: oC.courseId }),
        reason: "catalogue_exhausted",
        candidatesNeeded: null,
      }),
    ]);

    const kCut = rehearseSemester(
      input({
        selectedOriginCourseIds: [oA.courseId, oB.courseId],
        originEditions: [oA, oB],
        destinationEditions: [dA, dB],
        topK: 1,
      }),
    );
    expect(kCut.initial).not.toBeNull();
    const cutInit = kCut.initial as Combination;
    assertHonestDisjoint(cutInit);
    expect(cutInit.blocks).toHaveLength(1);
    expect(cutInit.uncoveredCourseIds).toEqual([oB.courseId]);
    expect(cutInit.exhaustion).toEqual([
      expect.objectContaining({
        origin: expect.objectContaining({ courseId: oB.courseId }),
        reason: "k_cut",
        candidatesNeeded: 2,
      }),
    ]);
    expect(kCut.alternatives).toEqual([]);

    const withMissing = rehearseSemester(
      input({
        selectedOriginCourseIds: [oA.courseId, "orig-c-missing"],
        originEditions: [oA],
        destinationEditions: [dA],
      }),
    );
    expect(withMissing.initial?.uncoveredCourseIds).toEqual(["orig-c-missing"]);
    expect(withMissing.missingOriginCourseIds).toEqual(["orig-c-missing"]);
  });

  it("breaks ties deterministically and stays invariant under input permutations", () => {
    const sharedText = "distributed consensus replication fault tolerance";
    const oOne = edition("origin", "one", {
      code: "o-alpha",
      title: "distributed systems",
      contents: sharedText,
    });
    const dAlpha = edition("destination", "alpha", {
      code: "d-alpha",
      title: "distributed systems",
      contents: sharedText,
    });
    const dBeta = edition("destination", "beta", {
      code: "d-beta",
      title: "distributed systems",
      contents: sharedText,
    });

    const codeTie = rehearseSemester(
      input({
        selectedOriginCourseIds: [oOne.courseId],
        originEditions: [oOne],
        destinationEditions: [dBeta, dAlpha],
      }),
    );
    expect(codeTie.initial).not.toBeNull();
    expect(pairsOf(codeTie.initial as Combination)).toEqual([
      [oOne.editionId, dAlpha.editionId],
    ]);
    expect(codeTie.alternatives).toHaveLength(1);
    expect(pairsOf(codeTie.alternatives[0] as Combination)).toEqual([
      [oOne.editionId, dBeta.editionId],
    ]);

    const dSame1 = edition("destination", "same-1", {
      editionId: "dest-ed-1",
      courseId: "dest-c-same-1",
      code: "d-same",
      title: "distributed systems",
      contents: sharedText,
    });
    const dSame2 = edition("destination", "same-2", {
      editionId: "dest-ed-2",
      courseId: "dest-c-same-2",
      code: "d-same",
      title: "distributed systems",
      contents: sharedText,
    });
    const idTie = rehearseSemester(
      input({
        selectedOriginCourseIds: [oOne.courseId],
        originEditions: [oOne],
        destinationEditions: [dSame2, dSame1],
      }),
    );
    expect(pairsOf(idTie.initial as Combination)).toEqual([
      [oOne.editionId, dSame1.editionId],
    ]);
    expect(pairsOf(idTie.alternatives[0] as Combination)).toEqual([
      [oOne.editionId, dSame2.editionId],
    ]);

    const oTwo = edition("origin", "two", {
      code: "o-beta",
      title: "distributed systems",
      contents: sharedText,
    });
    const dSpare = edition("destination", "spare", {
      code: "d-zeta",
      title: "operating kernels",
      contents: "scheduling threads memory paging",
    });

    const base = rehearseSemester(
      input({
        selectedOriginCourseIds: [oOne.courseId, oTwo.courseId],
        originEditions: [oOne, oTwo],
        destinationEditions: [dAlpha, dSpare],
      }),
    );
    const permuted = rehearseSemester(
      input({
        selectedOriginCourseIds: [oTwo.courseId, oOne.courseId],
        originEditions: [oTwo, oOne],
        destinationEditions: [dSpare, dAlpha],
        links: [linkFor(dSpare), linkFor(dAlpha)],
      }),
    );
    expect(pairsOf(base.initial as Combination)).toEqual([
      [oOne.editionId, dAlpha.editionId],
      [oTwo.editionId, dSpare.editionId],
    ]);
    expect(permuted).toEqual(base);
  });

  it("sums exact decimal credits per side without float drift or mixed-system conversion", () => {
    const oA = edition("origin", "a", {
      code: "o-a",
      title: "algorithms",
      contents: "graphs shortest paths trees",
      creditsValue: "0.1",
    });
    const oB = edition("origin", "b", {
      code: "o-b",
      title: "databases",
      contents: "sql schema indexing normalization",
      creditsValue: "0.2",
    });
    const dA = edition("destination", "a", {
      code: "d-a",
      title: "algorithms",
      contents: "graphs shortest paths trees",
      creditsValue: "3.15",
    });
    const dB = edition("destination", "b", {
      code: "d-b",
      title: "databases",
      contents: "sql schema indexing normalization",
      creditsValue: "2.85",
    });
    const dC = edition("destination", "c", {
      code: "d-c",
      title: "software architecture",
      contents: "modularity testing components",
      creditsValue: "4.5",
    });

    const exact = rehearseSemester(
      input({
        selectedOriginCourseIds: [oA.courseId, oB.courseId],
        originEditions: [oA, oB],
        destinationEditions: [dA, dB, dC],
      }),
    );
    expect(exact.initial?.originCredits).toEqual({
      total: "0.3",
      system: "ECTS",
    });
    expect(exact.initial?.destinationCredits).toEqual({
      total: "6",
      system: "ECTS",
    });
    expect(exact.alternatives.map((a) => a.originCredits)).toEqual([
      { total: "0.3", system: "ECTS" },
      { total: "0.3", system: "ECTS" },
    ]);
    expect(exact.alternatives.map((a) => a.destinationCredits)).toEqual([
      { total: "7.35", system: "ECTS" },
      { total: "7.65", system: "ECTS" },
    ]);

    const dUs = edition("destination", "us", {
      code: "d-b",
      title: "databases",
      contents: "sql schema indexing normalization",
      creditsValue: "3",
      creditsSystem: "US",
    });
    const mixed = rehearseSemester(
      input({
        selectedOriginCourseIds: [oA.courseId, oB.courseId],
        originEditions: [oA, oB],
        destinationEditions: [dA, dUs],
      }),
    );
    expect(mixed.initial?.originCredits).toEqual({
      total: "0.3",
      system: "ECTS",
    });
    expect(mixed.initial?.destinationCredits).toBeNull();
  });

  it("never duplicates a catalog course across two editions on origin or destination", () => {
    const oAlg1 = edition("origin", "alg-1", {
      editionId: "orig-ed-alg-1",
      courseId: "orig-c-alg",
      code: "o-alg",
      title: "algorithms",
      contents: "graphs sorting complexity",
      creditsValue: "6",
    });
    const oAlg2 = edition("origin", "alg-2", {
      editionId: "orig-ed-alg-2",
      courseId: "orig-c-alg",
      code: "o-alg",
      title: "algorithms",
      contents: "graphs sorting complexity",
      creditsValue: "6",
    });
    const oBd = edition("origin", "bd", {
      code: "o-bd",
      title: "databases",
      contents: "sql relational queries",
      creditsValue: "4.5",
    });
    const dAlg = edition("destination", "alg", {
      code: "d-alg",
      title: "algorithms",
      contents: "graphs sorting complexity",
    });
    const dBd = edition("destination", "bd", {
      code: "d-bd",
      title: "databases",
      contents: "sql relational queries",
    });

    const dupOrigin = rehearseSemester(
      input({
        selectedOriginCourseIds: ["orig-c-alg", oBd.courseId],
        originEditions: [oAlg1, oAlg2, oBd],
        destinationEditions: [dAlg, dBd],
      }),
    );
    expect(dupOrigin.initial).not.toBeNull();
    const origInit = dupOrigin.initial as Combination;
    assertHonestDisjoint(origInit);
    expect(origInit.blocks).toHaveLength(2);
    expect(origInit.origins.map((e) => e.courseId)).toEqual([
      "orig-c-alg",
      oBd.courseId,
    ]);
    expect(origInit.originCredits).toEqual({ total: "10.5", system: "ECTS" });

    const dAlg1 = edition("destination", "alg-1", {
      editionId: "dest-ed-alg-1",
      courseId: "dest-c-alg",
      code: "d-alg",
      title: "algorithms",
      contents: "graphs sorting complexity",
      creditsValue: "6",
    });
    const dAlg2 = edition("destination", "alg-2", {
      editionId: "dest-ed-alg-2",
      courseId: "dest-c-alg",
      code: "d-alg",
      title: "algorithms",
      contents: "graphs sorting complexity",
      creditsValue: "6",
    });

    const dupDest = rehearseSemester(
      input({
        selectedOriginCourseIds: ["orig-c-alg", oBd.courseId],
        originEditions: [oAlg1, oBd],
        destinationEditions: [dAlg1, dAlg2],
      }),
    );
    expect(dupDest.initial).not.toBeNull();
    const destInit = dupDest.initial as Combination;
    assertHonestDisjoint(destInit);
    expect(destInit.blocks).toHaveLength(1);
    expect(destInit.destinations.map((e) => e.courseId)).toEqual([
      "dest-c-alg",
    ]);
    expect(destInit.destinationCredits).toEqual({ total: "6", system: "ECTS" });
    expect(destInit.uncoveredCourseIds).toEqual([oBd.courseId]);
    expect(dupDest.alternatives).toEqual([]);
  });

  it("withdraws one used topK destination per alternative without reordering, inventing status, or emitting identical pairs", () => {
    const oAlg = edition("origin", "alg", {
      code: "o-a",
      title: "algorithms",
      contents: "graphs sorting complexity",
    });
    const oBd = edition("origin", "bd", {
      code: "o-b",
      title: "databases",
      contents: "sql relational schema",
    });
    const dAlg = edition("destination", "alg", {
      code: "d-a",
      title: "algorithms",
      contents: "graphs sorting complexity",
    });
    const dBd = edition("destination", "bd", {
      code: "d-b",
      title: "databases",
      contents: "sql relational schema",
    });
    const dSys = edition("destination", "sys", {
      code: "d-c",
      title: "operating systems",
      contents: "processes threads memory",
    });

    const withSpare = rehearseSemester(
      input({
        selectedOriginCourseIds: [oAlg.courseId, oBd.courseId],
        originEditions: [oAlg, oBd],
        destinationEditions: [dAlg, dBd, dSys],
        topK: 3,
      }),
    );
    expect(withSpare.initial).not.toBeNull();
    const init = withSpare.initial as Combination;
    assertHonestDisjoint(init);
    expect(pairsOf(init)).toEqual([
      [oAlg.editionId, dAlg.editionId],
      [oBd.editionId, dBd.editionId],
    ]);
    expect(withSpare.alternatives).toHaveLength(2);
    for (const alt of withSpare.alternatives) {
      assertHonestDisjoint(alt);
    }
    expect(pairsOf(withSpare.alternatives[0] as Combination)).toEqual([
      [oAlg.editionId, dSys.editionId],
      [oBd.editionId, dBd.editionId],
    ]);
    expect(pairsOf(withSpare.alternatives[1] as Combination)).toEqual([
      [oAlg.editionId, dAlg.editionId],
      [oBd.editionId, dSys.editionId],
    ]);

    // With topK = 2, withdrawing d-b leaves only d-a (same pair for o-a, no new pair),
    // so only withdrawing d-a introduces a distinct pair (o-a -> d-b).
    const onlyDistinct = rehearseSemester(
      input({
        selectedOriginCourseIds: [oAlg.courseId, oBd.courseId],
        originEditions: [oAlg, oBd],
        destinationEditions: [dAlg, dBd, dSys],
        topK: 2,
      }),
    );
    expect(onlyDistinct.alternatives).toHaveLength(1);
    const distinctAlt = onlyDistinct.alternatives[0] as Combination;
    assertHonestDisjoint(distinctAlt);
    expect(pairsOf(distinctAlt)).toEqual([[oAlg.editionId, dBd.editionId]]);
    expect(distinctAlt.uncoveredCourseIds).toEqual([oBd.courseId]);
    expect(distinctAlt.exhaustion).toMatchObject([
      { origin: oBd, reason: "k_cut", candidatesNeeded: 3 },
    ]);
    expect(withSpare.alternatives[0]?.uncoveredCourseIds).toEqual([]);

    // D30 stability: withdrawing a used destination from topK preserves full-catalogue
    // pair scores instead of recomputing corpus IDF and inverting d-a above d-b.
    const oA = edition("origin", "inv-a", {
      code: "o-a",
      title: "",
      contents: "quartz marble",
      learningOutcomes: null,
    });
    const oB = edition("origin", "inv-b", {
      code: "o-b",
      title: "",
      contents: "neptune uranus",
      learningOutcomes: null,
    });
    const destA = edition("destination", "inv-a", {
      code: "d-a",
      title: "",
      contents: "quartz",
      learningOutcomes: null,
    });
    const destB = edition("destination", "inv-b", {
      code: "d-b",
      title: "",
      contents: "marble zodiac",
      learningOutcomes: null,
    });
    const destC = edition("destination", "inv-c", {
      code: "d-c",
      title: "",
      contents: "neptune uranus",
      learningOutcomes: null,
    });
    const destF = edition("destination", "inv-f", {
      code: "d-f",
      title: "",
      contents: "quartz flamingo crow violet",
      learningOutcomes: null,
    });
    const destY = edition("destination", "inv-y", {
      code: "d-y",
      title: "",
      contents: "quartz crow violet orange dragon",
      learningOutcomes: null,
    });

    const stable = rehearseSemester(
      input({
        selectedOriginCourseIds: [oA.courseId, oB.courseId],
        originEditions: [oA, oB],
        destinationEditions: [destA, destB, destC, destF, destY],
        topK: 3,
      }),
    );
    expect(pairsOf(stable.initial as Combination)).toEqual([
      [oA.editionId, destB.editionId],
      [oB.editionId, destC.editionId],
    ]);
    const withoutDestC = stable.alternatives.find(
      (alt) => !alt.destinations.some((d) => d.editionId === destC.editionId),
    );
    expect(withoutDestC).toBeDefined();
    assertHonestDisjoint(withoutDestC as Combination);
    expect(pairsOf(withoutDestC as Combination)).toEqual([
      [oA.editionId, destB.editionId],
      [oB.editionId, destA.editionId],
    ]);
  });
});
