import type { ProposalBlock, ProposalDoubt } from "@ea/mobility";
import { describe, expect, it } from "vitest";
import { planAddBlock, planAddBlocks } from "./add-block";

const item = (courseId: string) => ({
  editionId: `e-${courseId}`,
  courseId,
  code: courseId.toUpperCase(),
  title: courseId,
  creditsValue: "6",
  creditsSystem: "ECTS",
  period: "S2" as const,
  academicYear: "2026-27",
  sourceUrl: null,
  sourceDate: null,
  extractionId: null,
});

const block = (
  id: string,
  origin: string[],
  destination: string[],
  analysisId: string | null = "a1",
): ProposalBlock => ({
  id,
  status: "recomendada",
  originItems: origin.map(item),
  destinationItems: destination.map(item),
  analysisId,
  ruleIds: [],
  citations: [],
  notes: null,
});

const doubt = (id: string, blockId: string | null): ProposalDoubt => ({
  id,
  text: `Duda ${id}`,
  resolved: false,
  blockId,
  sourceUrl: null,
});

describe("planAddBlock", () => {
  const redes = block("b-red", ["red"], ["reti"]);

  it("adds the block and its doubts to an empty or missing draft", () => {
    const plan = planAddBlock(null, {
      block: redes,
      doubts: [doubt("d1", "b-red")],
    });
    expect(plan).toEqual({
      kind: "apply",
      blocks: [redes],
      doubts: [doubt("d1", "b-red")],
      replaced: [],
    });
  });

  it("keeps what the draft already has", () => {
    const so = block("b-so", ["so"], ["sist"]);
    const plan = planAddBlock(
      { blocks: [so], doubts: [doubt("d0", null), doubt("d-so", "b-so")] },
      { block: redes, doubts: [doubt("d1", "b-red")] },
    );
    expect(plan).toMatchObject({
      kind: "apply",
      blocks: [so, redes],
      replaced: [],
    });
    if (plan.kind === "apply")
      expect(plan.doubts.map((d) => d.id)).toEqual(["d0", "d-so", "d1"]);
  });

  it("never adds the same block twice", () => {
    expect(
      planAddBlock(
        { blocks: [redes], doubts: [] },
        { block: redes, doubts: [] },
      ),
    ).toEqual({ kind: "already_included", blockId: "b-red" });
    // Same analysis and courses under another id (an older copy).
    const copy = block("copy", ["red"], ["reti"]);
    expect(
      planAddBlock(
        { blocks: [copy], doubts: [] },
        { block: redes, doubts: [] },
      ),
    ).toEqual({ kind: "already_included", blockId: "copy" });
  });

  it("asks before replacing a block that shares a course on either side", () => {
    const manual = block("manual", ["red"], ["other"], null);
    const sameDestination = block("dest", ["est"], ["reti"], "a0");
    const draft = { blocks: [manual, sameDestination], doubts: [] };
    expect(planAddBlock(draft, { block: redes, doubts: [] })).toEqual({
      kind: "overlap",
      overlaps: [manual, sameDestination],
    });
    // Agreeing to only one of them is not enough.
    expect(
      planAddBlock(draft, { block: redes, doubts: [] }, ["manual"]),
    ).toMatchObject({ kind: "overlap" });
  });

  it("replaces the agreed blocks and drops their doubts", () => {
    const old = block("old", ["red", "so"], ["reti"], "a0");
    const est = block("b-est", ["est"], ["sl"]);
    const plan = planAddBlock(
      {
        blocks: [old, est],
        doubts: [doubt("d-old", "old"), doubt("d-free", null)],
      },
      { block: redes, doubts: [doubt("d-red", "b-red")] },
      ["old"],
    );
    expect(plan).toEqual({
      kind: "apply",
      blocks: [est, redes],
      doubts: [doubt("d-free", null), doubt("d-red", "b-red")],
      replaced: ["old"],
    });
  });

  it("does not duplicate a doubt the draft already has", () => {
    const plan = planAddBlock(
      { blocks: [], doubts: [doubt("d1", "b-red")] },
      { block: redes, doubts: [doubt("d1", "b-red")] },
    );
    if (plan.kind !== "apply") throw new Error(plan.kind);
    expect(plan.doubts).toHaveLength(1);
  });

  it("matches courses without id by their code", () => {
    const noId = {
      ...block("x", [], ["zz"], null),
      originItems: [{ ...item("red"), courseId: null }],
    };
    const redesNoId = {
      ...redes,
      originItems: [{ ...item("red"), courseId: null }],
    };
    expect(
      planAddBlock(
        { blocks: [noId], doubts: [] },
        {
          block: redesNoId,
          doubts: [],
        },
      ).kind,
    ).toBe("overlap");
  });

  it("finds the same course by edition when the item has no course id", () => {
    const handMade = {
      ...block("hand", [], ["other"], null),
      originItems: [{ ...item("red"), courseId: null, code: "OLD-CODE" }],
    };
    expect(
      planAddBlock(
        { blocks: [handMade], doubts: [] },
        {
          block: redes,
          doubts: [],
        },
      ),
    ).toEqual({ kind: "overlap", overlaps: [handMade] });
  });
});

describe("planAddBlocks", () => {
  const redes = block("b-red", ["red"], ["reti"]);
  const so = block("b-so", ["so"], ["sist"]);

  it("adds them all, each with its own doubts", () => {
    const doubts = [doubt("d1", "b-red"), doubt("d2", "b-so")];
    expect(planAddBlocks(null, { blocks: [redes, so], doubts })).toEqual({
      kind: "apply",
      blocks: [redes, so],
      doubts,
      replaced: [],
    });
  });

  it("skips the ones already there and adds the rest", () => {
    const plan = planAddBlocks(
      { blocks: [redes], doubts: [] },
      { blocks: [redes, so], doubts: [] },
    );
    expect(plan).toMatchObject({ kind: "apply", blocks: [redes, so] });
    expect(
      planAddBlocks(
        { blocks: [redes], doubts: [] },
        { blocks: [redes], doubts: [] },
      ),
    ).toEqual({ kind: "already_included", blockId: "b-red" });
  });

  it("changes nothing and names every block in the way", () => {
    const mine = block("m-red", ["red"], ["otra"], null);
    const other = block("m-so", ["so"], ["otra2"], null);
    const draft = {
      blocks: [mine, other],
      doubts: [doubt("d-m", "m-red"), doubt("d-g", null)],
    };
    const added = { blocks: [redes, so], doubts: [] };
    expect(planAddBlocks(draft, added)).toEqual({
      kind: "overlap",
      overlaps: [mine, other],
    });
    expect(planAddBlocks(draft, added, ["m-red"])).toEqual({
      kind: "overlap",
      overlaps: [other],
    });
    expect(planAddBlocks(draft, added, ["m-red", "m-so"])).toEqual({
      kind: "apply",
      blocks: [redes, so],
      doubts: [doubt("d-g", null)],
      replaced: ["m-red", "m-so"],
    });
  });
});
