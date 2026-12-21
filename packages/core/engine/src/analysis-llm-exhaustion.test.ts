import {
  createAiPort,
  createInMemoryAiPortStore,
  FakeAiAdapter,
} from "@ea/ai-port";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildOriginExhaustionDoubts,
  ORIGIN_WITHOUT_CANDIDATE_EXHAUSTED_CODE,
  ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE,
} from "./analysis-base-layer.ts";
import { containsForbiddenAcademicTerm } from "./analysis-citations.ts";
import { computeDestinationAnalysis } from "./analysis-llm.ts";
import type { AnalysisEditionInput } from "./analysis-types.ts";

// Passes through to the real module and records the calls, so a test can tell
// whether `computeDestinationAnalysis` replays the allocation to explain it.
vi.mock("./analysis-base-layer.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./analysis-base-layer.ts")>();
  return {
    ...actual,
    buildOriginExhaustionDoubts: vi.fn(actual.buildOriginExhaustionDoubts),
  };
});

// I2-05 (#29): in partial mode, an origin course that runs out of candidates
// carries its own doubt in the analysis result, not only the global notice.
// Fictitious data, no provider.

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

const origins = [
  edition(
    "origin",
    1,
    "A-ALG",
    "Algorithms",
    "sorting algorithms complexity graph search dynamic programming",
  ),
  edition(
    "origin",
    2,
    "B-GRAPH",
    "Graph Theory and Graph Algorithms",
    "graph algorithms shortest paths spanning trees network flows graph search",
  ),
];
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

type PortConfig = {
  aiEnabled: boolean;
  monthlyBudgetMicroEur: number;
  adapter?: FakeAiAdapter;
};

function portFor({ aiEnabled, monthlyBudgetMicroEur, adapter }: PortConfig) {
  return createAiPort({
    adapter: adapter ?? new FakeAiAdapter(),
    config: { aiEnabled, monthlyBudgetMicroEur, budgetWarningRatio: 0.8 },
    store: createInMemoryAiPortStore(),
  });
}

function analyse(
  aiPort: ReturnType<typeof portFor>,
  topK: number,
  originEditions: readonly AnalysisEditionInput[] = origins,
  destinationEditions: readonly AnalysisEditionInput[] = destinations,
) {
  return computeDestinationAnalysis({
    aiPort,
    originEditions,
    destinationEditions,
    fragments: [],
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

function exhaustionDoubts(outcome: Awaited<ReturnType<typeof analyse>>) {
  return outcome.doubts.filter(
    (d) =>
      d.code === ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE ||
      d.code === ORIGIN_WITHOUT_CANDIDATE_EXHAUSTED_CODE,
  );
}

describe("analysis-llm · origin courses without candidate in partial mode (I2-05, #29)", () => {
  beforeEach(() => {
    vi.mocked(buildOriginExhaustionDoubts).mockClear();
  });

  it("adds a doubt for the course left out by the top-K cut, besides the global notice", async () => {
    const adapter = new FakeAiAdapter();
    const outcome = await analyse(
      portFor({ aiEnabled: false, monthlyBudgetMicroEur: 0, adapter }),
      1,
    );

    expect(adapter.callCount).toBe(0);
    expect(outcome.isPartial).toBe(true);
    expect(outcome.blocks).toHaveLength(1);
    expect(outcome.blocks[0]?.originCourseEditionIds).toEqual([
      origins[0]?.editionId,
    ]);
    expect(outcome.blocks[0]?.status).toBe("sin_evaluar");

    expect(outcome.doubts[0]?.code).toBe("ai_disabled_partial_mode");
    const own = exhaustionDoubts(outcome);
    expect(own).toHaveLength(1);
    expect(own[0]?.code).toBe(ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE);
    expect(own[0]?.blockIndex).toBeNull();
    expect(own[0]?.message).toContain("«Graph Theory and Graph Algorithms»");
    expect(own[0]?.message).toContain("Con 2 candidatas");
    // The course without a candidate is not in any block.
    expect(
      outcome.blocks.flatMap((b) => b.originCourseEditionIds),
    ).not.toContain(origins[1]?.editionId);
  });

  it("does the same when the budget is exceeded or the provider fails", async () => {
    const budget = await analyse(
      portFor({ aiEnabled: true, monthlyBudgetMicroEur: 0 }),
      1,
    );
    expect(budget.partialReason).toBe("budget_exceeded");
    expect(exhaustionDoubts(budget).map((d) => d.code)).toEqual([
      ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE,
    ]);

    const failing = await analyse(
      portFor({
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        adapter: new FakeAiAdapter({
          onGenerateStructured: () => {
            throw new Error("Simulated upstream outage");
          },
        }),
      }),
      1,
    );
    expect(failing.partialReason).toBe("provider_error");
    expect(exhaustionDoubts(failing).map((d) => d.code)).toEqual([
      ORIGIN_WITHOUT_CANDIDATE_K_CUT_CODE,
    ]);
  });

  it("explains an exhausted catalogue when there are fewer guides than origin courses", async () => {
    const outcome = await analyse(
      portFor({ aiEnabled: false, monthlyBudgetMicroEur: 0 }),
      10,
      [
        ...origins,
        edition("origin", 3, "C-ART", "Sculpture Studio", "renaissance marble"),
        edition("origin", 4, "E-EXTRA", "Extra Topics", "quartz"),
      ],
    );

    expect(outcome.blocks).toHaveLength(3);
    const own = exhaustionDoubts(outcome);
    expect(own.map((d) => d.code)).toEqual([
      ORIGIN_WITHOUT_CANDIDATE_EXHAUSTED_CODE,
    ]);
    expect(own[0]?.message).toContain(
      "solo hay 3 guías elegibles para 4 asignaturas de origen y ya están asignadas a otras",
    );
  });

  it("adds nothing when every course has a candidate", async () => {
    for (const topK of [2, 3, 10]) {
      const outcome = await analyse(
        portFor({ aiEnabled: false, monthlyBudgetMicroEur: 0 }),
        topK,
      );
      expect(outcome.blocks).toHaveLength(2);
      expect(exhaustionDoubts(outcome)).toEqual([]);
    }
  });

  it("does not replay the allocation to explain anything when every course has a candidate", async () => {
    const whole = await analyse(
      portFor({ aiEnabled: false, monthlyBudgetMicroEur: 0 }),
      10,
    );
    expect(whole.blocks).toHaveLength(2);
    expect(buildOriginExhaustionDoubts).not.toHaveBeenCalled();

    // With a course left out the explanation is built, once.
    const cut = await analyse(
      portFor({ aiEnabled: false, monthlyBudgetMicroEur: 0 }),
      1,
    );
    expect(exhaustionDoubts(cut)).toHaveLength(1);
    expect(buildOriginExhaustionDoubts).toHaveBeenCalledTimes(1);
  });

  it("does not touch the analysis made with AI: the model keeps deciding", async () => {
    const adapter = new FakeAiAdapter({
      onGenerateStructured: () => ({
        blocks: [
          {
            originCourseEditionIds: [origins[0]?.editionId],
            destinationCourseEditionIds: [destinations[0]?.editionId],
            proposedStatus: "sin_evaluar",
            claims: [],
          },
        ],
        doubts: [],
      }),
    });
    const outcome = await analyse(
      portFor({ aiEnabled: true, monthlyBudgetMicroEur: 1_000_000, adapter }),
      1,
    );
    expect(outcome.isPartial).toBe(false);
    expect(exhaustionDoubts(outcome)).toEqual([]);
  });

  it("keeps the wording free of academic outcomes", async () => {
    const outcome = await analyse(
      portFor({ aiEnabled: false, monthlyBudgetMicroEur: 0 }),
      1,
      [
        ...origins,
        edition("origin", 3, "C-ART", "Sculpture Studio", "renaissance marble"),
      ],
    );
    expect(exhaustionDoubts(outcome)).toHaveLength(2);
    for (const doubt of outcome.doubts) {
      expect(containsForbiddenAcademicTerm(doubt.message)).toBe(false);
      expect(doubt.message).not.toMatch(/aprob|convalid|reconoc/i);
    }
  });
});
