import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildPartialModeProposals,
  selectBaseLayerCandidates,
} from "./analysis-base-layer.ts";
import type {
  AnalysisEditionInput,
  BaseLayerCandidate,
} from "./analysis-types.ts";

// Rehearsal for I2-05 (#29), agreement of 20/12/2026: compare the allocation
// that partial mode applies today (greedy, in origin-code order) with a joint
// allocation that maximises the total similarity of the whole set.
//
// This file only MEASURES. The joint allocator below lives in the test, it is
// not exported and no production path calls it: the allocation rule of the
// engine is unchanged. Choosing a rule is a separate decision (D09).
//
// Everything is fictitious (invented words, no institution, no vectors, no
// provider). Similarity is syllabus resemblance only and says nothing about an
// academic outcome: a higher total does NOT mean a better academic proposal.
// Every block stays `sin_evaluar`.
//
// To print the numbers quoted in the report, run:
//   ALLOCATION_REPORT=1 pnpm --filter @ea/engine exec vitest run \
//     src/analysis-base-layer-joint-allocation.test.ts

const SCALE = 1_000_000;

type Side = "origin" | "destination";

function edition(
  side: Side,
  code: string,
  contents: string,
  title = "",
): AnalysisEditionInput {
  const hex = [...code]
    .map((char) => char.charCodeAt(0).toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 12)
    .padStart(12, "0");
  return {
    editionId: `${side === "origin" ? "10000000" : "20000000"}-0000-4000-8000-${hex}`,
    courseId: `course-${side}-${code}`,
    institutionId:
      side === "origin"
        ? "10000000-0000-4000-8000-000000000001"
        : "20000000-0000-4000-8000-000000000002",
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
    extractionId: `ext-${side}-${code}`,
    fieldFragmentRefs: {},
    sourceUrl: "https://example.test/course",
  };
}

type Scenario = {
  name: string;
  origins: AnalysisEditionInput[];
  destinations: AnalysisEditionInput[];
};

// 1 · The case of #331 / #338: two origins compete for one destination.
const sharedCompetition: Scenario = {
  name: "331-competition",
  origins: [
    edition(
      "origin",
      "A-ALG",
      "sorting algorithms complexity graph search dynamic programming",
      "Algorithms",
    ),
    edition(
      "origin",
      "B-GRAPH",
      "graph algorithms shortest paths spanning trees network flows graph search",
      "Graph Theory and Graph Algorithms",
    ),
  ],
  destinations: [
    edition("destination", "D-ART", "renaissance sculpture", "Art History"),
    edition(
      "destination",
      "D-SORT",
      "sorting algorithms complexity analysis",
      "Sorting and Complexity",
    ),
    edition(
      "destination",
      "D-GRAPH",
      "graph algorithms shortest paths spanning trees graph search dynamic programming",
      "Graph Algorithms",
    ),
  ],
};

// 2 · Two origins want the same destination. The origin that is first by code
// has a decent alternative; the second one has none.
const asymmetricCompetition: Scenario = {
  name: "asymmetric-competition",
  origins: [
    edition("origin", "O-1", "quartz marble neptune"),
    edition("origin", "O-2", "quartz marble"),
  ],
  destinations: [
    edition("destination", "D-1", "quartz marble"),
    edition("destination", "D-2", "neptune zodiac crow"),
    edition("destination", "D-3", "flamingo violet"),
  ],
};

// 3 · Four origins in two competing pairs, with more destinations than origins.
const twoPairs: Scenario = {
  name: "two-competing-pairs",
  origins: [
    edition("origin", "P-1", "quartz marble neptune"),
    edition("origin", "P-2", "quartz marble"),
    edition("origin", "P-3", "orange dragon violet"),
    edition("origin", "P-4", "orange dragon"),
  ],
  destinations: [
    edition("destination", "E-1", "quartz marble"),
    edition("destination", "E-2", "neptune zodiac crow"),
    edition("destination", "E-3", "orange dragon"),
    edition("destination", "E-4", "violet flamingo"),
    edition("destination", "E-5", "uranus"),
    edition("destination", "E-6", "quartz flamingo"),
  ],
};

// 4 · Control: each origin has its own best destination, nobody competes.
const noCompetition: Scenario = {
  name: "no-competition",
  origins: [
    edition("origin", "C-1", "quartz marble"),
    edition("origin", "C-2", "orange dragon"),
    edition("origin", "C-3", "neptune uranus"),
  ],
  destinations: [
    edition("destination", "F-1", "quartz marble"),
    edition("destination", "F-2", "orange dragon"),
    edition("destination", "F-3", "neptune uranus"),
    edition("destination", "F-4", "flamingo crow"),
  ],
};

// 5 · Scarcity: three origins and only two destinations.
const scarcity: Scenario = {
  name: "scarcity",
  origins: [
    edition("origin", "S-1", "quartz marble neptune"),
    edition("origin", "S-2", "quartz marble"),
    edition("origin", "S-3", "neptune uranus"),
  ],
  destinations: [
    edition("destination", "G-1", "quartz marble"),
    edition("destination", "G-2", "neptune uranus"),
  ],
};

const scenarios = [
  sharedCompetition,
  asymmetricCompetition,
  twoPairs,
  noCompetition,
  scarcity,
];

function search(
  origins: readonly AnalysisEditionInput[],
  destinations: readonly AnalysisEditionInput[],
  topK: number,
) {
  return selectBaseLayerCandidates({
    originEditions: origins,
    destinationEditions: destinations,
    rules: [],
    asOf: "2026-10-01",
    scope: {
      institutionId: "10000000-0000-4000-8000-000000000001",
      centreId: null,
      degreeId: "30000000-0000-4000-8000-000000000003",
      studyPlanId: null,
    },
    mobilityPeriod: "S1",
    studentLanguages: ["Inglés"],
    topK,
  });
}

/** Pairs are keyed by edition ids so they do not depend on any code. */
type Allocation = Map<string, string | null>;

type ScoreFn = (originId: string, candidate: BaseLayerCandidate) => number;

const preservedScore: ScoreFn = (originId, candidate) =>
  candidate.pairScoresByOriginEditionId?.get(originId) ?? 0;

function currentAllocation(
  origins: readonly AnalysisEditionInput[],
  top: readonly BaseLayerCandidate[],
): Allocation {
  const result: Allocation = new Map(origins.map((o) => [o.editionId, null]));
  for (const block of buildPartialModeProposals(origins, top)) {
    result.set(
      block.originCourseEditionIds[0] as string,
      block.destinationCourseEditionIds[0] as string,
    );
  }
  return result;
}

type Plan = { total: number; assigned: number; picks: number[] };

/** Orders two picks of the same origin; -1 (unassigned) sorts last. */
function pickPrecedes(left: number, right: number): boolean {
  if (left === -1) return false;
  if (right === -1) return true;
  return left < right;
}

function planIsBetter(left: Plan, right: Plan): boolean {
  if (left.total !== right.total) return left.total > right.total;
  if (left.assigned !== right.assigned) return left.assigned > right.assigned;
  const firstDifference = left.picks.findIndex(
    (pick, i) => pick !== right.picks[i],
  );
  if (firstDifference === -1) return false;
  return pickPrecedes(
    left.picks[firstDifference] as number,
    right.picks[firstDifference] as number,
  );
}

/**
 * Exact maximum-weight assignment of origins to disjoint candidates (test-only).
 * Scores are integer micro-units, so sums are exact. Ties are broken only by
 * data: more assigned origins first, then the smaller destination code and
 * edition id for each origin in edition-id order. Origin codes never matter.
 */
function jointAllocation(
  origins: readonly AnalysisEditionInput[],
  top: readonly BaseLayerCandidate[],
  score: ScoreFn = preservedScore,
): Allocation {
  const orderedOrigins = [...origins].sort((a, b) =>
    a.editionId < b.editionId ? -1 : a.editionId > b.editionId ? 1 : 0,
  );
  const orderedCandidates = [...top].sort((a, b) =>
    a.edition.code !== b.edition.code
      ? a.edition.code < b.edition.code
        ? -1
        : 1
      : a.edition.editionId < b.edition.editionId
        ? -1
        : 1,
  );
  const micro = orderedOrigins.map((origin) =>
    orderedCandidates.map((candidate) =>
      Math.round(score(origin.editionId, candidate) * SCALE),
    ),
  );

  const search = (index: number, used: ReadonlySet<number>): Plan => {
    if (index === orderedOrigins.length) {
      return { total: 0, assigned: 0, picks: [] };
    }
    let best: Plan | null = null;
    const consider = (pick: number, gain: number, usedNext: Set<number>) => {
      const rest = search(index + 1, usedNext);
      const plan: Plan = {
        total: rest.total + gain,
        assigned: rest.assigned + (pick === -1 ? 0 : 1),
        picks: [pick, ...rest.picks],
      };
      if (best === null || planIsBetter(plan, best)) best = plan;
    };
    for (let j = 0; j < orderedCandidates.length; j++) {
      if (used.has(j)) continue;
      consider(j, micro[index]?.[j] ?? 0, new Set(used).add(j));
    }
    consider(-1, 0, new Set(used));
    return best as unknown as Plan;
  };

  const plan = search(0, new Set());
  const result: Allocation = new Map();
  orderedOrigins.forEach((origin, index) => {
    const pick = plan.picks[index] as number;
    result.set(
      origin.editionId,
      pick === -1
        ? null
        : (orderedCandidates[pick]?.edition.editionId as string),
    );
  });
  return result;
}

type Measure = {
  pairs: string;
  total: number;
  assigned: number;
  unassigned: number;
  zeroSimilarityPairs: number;
  minRatio: number | null;
  meanRatio: number | null;
};

/**
 * Measures an allocation against the preserved full-catalogue pair scores.
 * `ratio` is the score of the assigned pair divided by the best score that
 * origin has against any eligible destination, so 1 means "got its best".
 */
function measure(
  allocation: Allocation,
  origins: readonly AnalysisEditionInput[],
  all: readonly BaseLayerCandidate[],
): Measure {
  const byDestination = new Map(all.map((c) => [c.edition.editionId, c]));
  let micro = 0;
  let assigned = 0;
  let zeroSimilarityPairs = 0;
  const ratios: number[] = [];
  const pairs: string[] = [];
  for (const origin of [...origins].sort((a, b) =>
    a.code < b.code ? -1 : a.code > b.code ? 1 : 0,
  )) {
    const destinationId = allocation.get(origin.editionId) ?? null;
    if (destinationId === null) {
      pairs.push(`${origin.code}→∅`);
      continue;
    }
    const candidate = byDestination.get(destinationId) as BaseLayerCandidate;
    const value = preservedScore(origin.editionId, candidate);
    const best = Math.max(
      ...all.map((c) => preservedScore(origin.editionId, c)),
    );
    micro += Math.round(value * SCALE);
    assigned += 1;
    if (value === 0) zeroSimilarityPairs += 1;
    if (best > 0) ratios.push(value / best);
    pairs.push(`${origin.code}→${candidate.edition.code}`);
  }
  return {
    pairs: pairs.join(" "),
    total: micro / SCALE,
    assigned,
    unassigned: origins.length - assigned,
    zeroSimilarityPairs,
    minRatio: ratios.length ? Math.min(...ratios) : null,
    meanRatio: ratios.length
      ? ratios.reduce((sum, r) => sum + r, 0) / ratios.length
      : null,
  };
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map(
      (rest) => [item, ...rest],
    ),
  );
}

/**
 * Re-labels the origin codes in every possible order and collects the distinct
 * allocations (keyed by edition ids). One result means the allocation does not
 * depend on how origin courses happen to be coded.
 */
function distinctAllocationsOverCodePermutations(
  scenario: Scenario,
  topK: number,
  allocate: (
    origins: readonly AnalysisEditionInput[],
    top: readonly BaseLayerCandidate[],
  ) => Allocation,
): { distinct: number; totals: number[] } {
  const codes = scenario.origins.map((_, i) => `K${i + 1}`);
  const seen = new Set<string>();
  const totals = new Set<number>();
  for (const order of permutations(codes)) {
    const origins = scenario.origins.map((origin, i) => ({
      ...origin,
      code: order[i] as string,
    }));
    const base = search(origins, scenario.destinations, topK);
    const allocation = allocate(origins, base.topCandidates);
    seen.add(
      [...allocation.entries()]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([o, d]) => `${o}>${d}`)
        .join("|"),
    );
    totals.add(measure(allocation, origins, base.allCandidates).total);
  }
  return { distinct: seen.size, totals: [...totals].sort((a, b) => a - b) };
}

type Row = {
  scenario: string;
  topK: number;
  current: Measure;
  joint: Measure;
  currentDistinct: number;
  jointDistinct: number;
};

function run(scenario: Scenario, topK: number): Row {
  const base = search(scenario.origins, scenario.destinations, topK);
  const current = currentAllocation(scenario.origins, base.topCandidates);
  const joint = jointAllocation(scenario.origins, base.topCandidates);
  return {
    scenario: scenario.name,
    topK,
    current: measure(current, scenario.origins, base.allCandidates),
    joint: measure(joint, scenario.origins, base.allCandidates),
    currentDistinct: distinctAllocationsOverCodePermutations(
      scenario,
      topK,
      currentAllocation,
    ).distinct,
    jointDistinct: distinctAllocationsOverCodePermutations(
      scenario,
      topK,
      (origins, top) => jointAllocation(origins, top),
    ).distinct,
  };
}

const topKs = [1, 2, 3, 5, 10];
const rows = scenarios.flatMap((scenario) =>
  topKs.map((topK) => run(scenario, topK)),
);

function rowOf(scenario: Scenario, topK: number): Row {
  const row = rows.find((r) => r.scenario === scenario.name && r.topK === topK);
  if (!row) throw new Error(`missing row ${scenario.name} K=${topK}`);
  return row;
}

describe("analysis-base-layer · joint allocation rehearsal (I2-05, #29)", () => {
  it("writes the comparison table to .tmp/ when ALLOCATION_REPORT is set", () => {
    if (!process.env.ALLOCATION_REPORT) return;
    const fmt = (n: number | null) => (n === null ? "-" : n.toFixed(6));
    const lines = [
      "scenario | K | current: pairs | total | unassigned | zeroPairs | minRatio | codeOrders | joint: pairs | total | unassigned | zeroPairs | minRatio | codeOrders",
      ...rows.map((r) =>
        [
          r.scenario,
          r.topK,
          r.current.pairs,
          fmt(r.current.total),
          r.current.unassigned,
          r.current.zeroSimilarityPairs,
          fmt(r.current.minRatio),
          r.currentDistinct,
          r.joint.pairs,
          fmt(r.joint.total),
          r.joint.unassigned,
          r.joint.zeroSimilarityPairs,
          fmt(r.joint.minRatio),
          r.jointDistinct,
        ].join(" | "),
      ),
    ];
    mkdirSync(".tmp", { recursive: true });
    writeFileSync(".tmp/joint-allocation-report.txt", `${lines.join("\n")}\n`);
  });

  it("tracks the two sums of #338 for the case of #331 with concept matching", () => {
    // The shared graph algorithms title now strengthens B-GRAPH → D-GRAPH.
    // The earlier joint total was 1.140576. Neither assignment changes.
    const row = rowOf(sharedCompetition, 3);
    expect(row.current.pairs).toBe("A-ALG→D-GRAPH B-GRAPH→D-SORT");
    expect(row.current.total).toBeCloseTo(0.699921, 6);
    expect(row.joint.pairs).toBe("A-ALG→D-SORT B-GRAPH→D-GRAPH");
    expect(row.joint.total).toBeCloseTo(1.218003, 6);
  });

  it("never gives the joint allocation a lower total than the current one", () => {
    for (const row of rows) {
      expect(
        Math.round(row.joint.total * SCALE),
        `${row.scenario} K=${row.topK}`,
      ).toBeGreaterThanOrEqual(Math.round(row.current.total * SCALE));
      expect(row.joint.assigned).toBeGreaterThanOrEqual(row.current.assigned);
    }
  });

  it("makes the joint allocation independent of origin codes at every K", () => {
    for (const row of rows) {
      expect(row.jointDistinct, `${row.scenario} K=${row.topK}`).toBe(1);
    }
  });

  it("shows the current allocation changing with origin codes where origins compete", () => {
    expect(rowOf(sharedCompetition, 2).currentDistinct).toBe(2);
    expect(rowOf(asymmetricCompetition, 3).currentDistinct).toBe(2);
    // Without competition, and with room for every origin, the code order is
    // irrelevant. With fewer candidates than origins it matters again.
    for (const topK of [3, 5, 10]) {
      expect(rowOf(noCompetition, topK).currentDistinct).toBe(1);
    }
    expect(rowOf(noCompetition, 2).currentDistinct).toBeGreaterThan(1);
  });

  it("agrees with the current allocation when nobody competes", () => {
    for (const topK of [3, 5, 10]) {
      const row = rowOf(noCompetition, topK);
      expect(row.joint.pairs).toBe(row.current.pairs);
      expect(row.joint.total).toBe(row.current.total);
    }
  });

  it("counts the pairs the current rule proposes with no similarity at all", () => {
    // The greedy rule fills every origin while candidates last, even with a
    // candidate that shares nothing with it. The joint total avoids that here.
    const row = rowOf(asymmetricCompetition, 3);
    expect(row.current.zeroSimilarityPairs).toBe(1);
    expect(row.current.minRatio).toBe(0);
    expect(row.joint.zeroSimilarityPairs).toBe(0);
    expect(row.joint.total).toBeCloseTo(1.359915, 6);
    expect(row.current.total).toBeCloseTo(0.786745, 6);
  });

  it("keeps destinations disjoint in both allocations", () => {
    for (const scenario of scenarios) {
      for (const topK of topKs) {
        const base = search(scenario.origins, scenario.destinations, topK);
        for (const allocation of [
          currentAllocation(scenario.origins, base.topCandidates),
          jointAllocation(scenario.origins, base.topCandidates),
        ]) {
          const used = [...allocation.values()].filter((d) => d !== null);
          expect(new Set(used).size).toBe(used.length);
        }
      }
    }
  });

  it("leaves the same number of origins without a block in both rules under scarcity", () => {
    for (const topK of [1, 2, 3]) {
      const row = rowOf(scarcity, topK);
      expect(row.joint.unassigned).toBe(row.current.unassigned);
    }
    expect(rowOf(scarcity, 10).current.unassigned).toBe(1);
  });

  it("does not change what production assigns for these scenarios", () => {
    // Control: the production rule is still the greedy one, in code order.
    const row = rowOf(sharedCompetition, 3);
    const base = search(
      sharedCompetition.origins,
      sharedCompetition.destinations,
      3,
    );
    const blocks = buildPartialModeProposals(
      sharedCompetition.origins,
      base.topCandidates,
    );
    expect(blocks.map((b) => b.proposedStatus)).toEqual([
      "sin_evaluar",
      "sin_evaluar",
    ]);
    expect(row.current.pairs).toBe("A-ALG→D-GRAPH B-GRAPH→D-SORT");
  });
});
