import { describe, expect, it } from "vitest";
import { edition, input, simulate } from "./semester-fixtures";
import { rankSemesters } from "./semester-ranking";

const question = {
  code: "depth",
  message: "Falta precisar la profundidad del temario.",
  sourceUrl: edition(1).sourceUrl,
};

describe("M7-02 semester doubt counts", () => {
  it.each(["analysis", "block"] as const)(
    "keeps a tie when an identical %s doubt is repeated",
    (scope) => {
      const { fragments, assessments } = simulate();
      const [first, second] = assessments;
      if (!first || !second) throw new Error("Expected two options");
      const judgments = [first, second].map((assessment, index) => {
        const doubts = index === 0 ? [question, { ...question }] : [question];
        return scope === "analysis"
          ? { ...assessment, doubts }
          : {
              ...assessment,
              blocks: assessment.blocks.map((block) => ({ ...block, doubts })),
            };
      });

      const { groups, differingOriginEditionIds, outside } = rankSemesters(
        input,
        fragments,
        judgments,
      );
      expect(groups.map((group) => group.map((entry) => entry.doubts))).toEqual(
        [[2, 2]],
      );
      expect(differingOriginEditionIds).toEqual([[edition(1).editionId]]);
      expect(outside).toEqual([]);
      const evaluation = groups[0]?.find(
        (entry) => entry.key === first.key,
      )?.evaluation;
      const blockIndex = scope === "analysis" ? null : 0;
      const stored = { ...question, blockIndex };
      if (scope === "analysis") {
        expect(evaluation?.analysisDoubts.slice(1)).toEqual([stored, stored]);
      } else {
        expect(evaluation?.blocks[0]?.doubts).toEqual([stored, stored]);
      }
      expect(evaluation?.blocks[0]?.claims).toHaveLength(2);
    },
  );

  it.each([
    ["code", { code: "Depth" }],
    ["message", { message: "Falta precisar la profundidad del temario!" }],
    ["source", { sourceUrl: null }],
  ])("counts doubts with a different %s separately", (_, change) => {
    const { fragments, assessments } = simulate();
    const [first, second] = assessments;
    if (!first || !second) throw new Error("Expected two options");
    const { groups } = rankSemesters(input, fragments, [
      { ...first, doubts: [question, { ...question, ...change }, question] },
      { ...second, doubts: [question] },
    ]);
    expect(groups).toMatchObject([
      [{ key: second.key, doubts: 2 }],
      [{ key: first.key, doubts: 3 }],
    ]);
  });

  it("counts the same doubt at semester level and separately in each block", () => {
    const anotherOrigin = { ...edition(4), institutionId: "home" };
    const selection = {
      ...input,
      originEditions: [...input.originEditions, anotherOrigin],
      selectedOriginCourseIds: [
        ...input.selectedOriginCourseIds,
        anotherOrigin.courseId,
      ],
    };
    const { fragments, assessments } = simulate(selection);
    const full = assessments.find(({ blocks }) => blocks.length === 2);
    if (!full) throw new Error("Expected two blocks");
    const withoutSource = { code: question.code, message: question.message };
    const doubts = [withoutSource, { ...withoutSource, sourceUrl: null }];
    const { groups } = rankSemesters(selection, fragments, [
      { ...full, doubts, blocks: full.blocks.map((b) => ({ ...b, doubts })) },
    ]);
    expect(groups).toMatchObject([
      [
        {
          key: full.key,
          recommended: "12",
          extra: "0",
          doubts: 4,
          evaluation: {
            blocks: [
              { blockIndex: 0, doubts: [{ blockIndex: 0 }, { blockIndex: 0 }] },
              { blockIndex: 1, doubts: [{ blockIndex: 1 }, { blockIndex: 1 }] },
            ],
          },
        },
      ],
    ]);
  });

  it("keeps a generated doubt alongside repeated model doubts", () => {
    const { fragments, assessments } = simulate();
    const [assessment] = assessments;
    if (!assessment) throw new Error("Expected an option");
    const baseline = rankSemesters(input, fragments, [assessment])
      .groups[0]?.[0];
    const generated = baseline?.evaluation.analysisDoubts[0];
    expect(generated?.code).toBe("minimum_load_not_verifiable");
    if (!generated) throw new Error("Expected an engine doubt");
    const { groups } = rankSemesters(input, fragments, [
      { ...assessment, doubts: [question, question] },
    ]);
    const stored = { ...question, blockIndex: null };
    expect(groups).toMatchObject([
      [
        {
          doubts: 2,
          evaluation: { analysisDoubts: [generated, stored, stored] },
        },
      ],
    ]);
  });
});
