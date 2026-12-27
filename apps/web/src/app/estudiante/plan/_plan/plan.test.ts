import type { ProposalBlock, ProposalBlockItem } from "@ea/mobility";
import { describe, expect, it } from "vitest";
import { joinByHand, withCourseIds } from "./join";
import { type PlanInput, planView } from "./plan";

const item = (
  id: string,
  over: Partial<ProposalBlockItem> = {},
): ProposalBlockItem => ({
  editionId: `e-${id}`,
  courseId: id,
  code: id.toUpperCase(),
  title: `Curso ${id}`,
  creditsValue: "6",
  creditsSystem: "ECTS",
  period: "S1",
  academicYear: null,
  sourceUrl: null,
  sourceDate: null,
  extractionId: null,
  ...over,
});
const block = (
  id: string,
  origin: ProposalBlockItem[],
  destination: ProposalBlockItem[],
  over: Partial<ProposalBlock> = {},
): ProposalBlock => ({
  id,
  status: "recomendada",
  originItems: origin,
  destinationItems: destination,
  analysisId: "an",
  ruleIds: [],
  citations: [],
  notes: null,
  ...over,
});
const edition = (id: string, credits = "6") => ({
  editionId: `e-${id}`,
  courseId: id,
  title: `Curso ${id}`,
  creditsValue: credits,
  creditsSystem: "ECTS",
  languages: ["Inglés"],
  periodNormalized: "S1" as const,
});
const analysisBlock = (
  id: string,
  origin: string[],
  destination: string[],
  status: "recomendada" | "condicional" | "sin_evaluar" = "recomendada",
) =>
  ({
    id,
    status,
    originCourseEditionIds: origin.map((o) => `e-${o}`),
    destinationCourseEditionIds: destination.map((d) => `e-${d}`),
  }) as NonNullable<PlanInput["analysis"]>["blocks"][number];

const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  courses: ["a", "b", "c"].map((courseId) => ({
    courseId,
    title: `Curso ${courseId}`,
    credits: "6",
    system: "ECTS",
  })),
  blocks: [],
  analysis: {
    id: "an",
    status: "completed",
    isPartial: false,
    blocks: [
      analysisBlock("1", ["a", "b"], ["x"]),
      analysisBlock("2", ["c"], ["y"], "condicional"),
    ],
  },
  editions: ["a", "b", "c", "x", "y", "z"].map((id) => edition(id)),
  selected: null,
  hrefOf: (key) => `?asignatura=${key}`,
  ...over,
});

describe("planView", () => {
  it("offers what the analysis found without counting it as joined", () => {
    const view = planView(input());
    expect(view.credits).toMatchObject({ joined: "0", total: "18" });
    expect(view.loose).toBe(3);
    expect(view.completion).toEqual(["1", "2"]);
    expect(view.origins[0]?.suggestion).toMatchObject({
      analysisBlockId: "1",
      origin: ["Curso a", "Curso b"],
    });
    expect(view.ribbons).toEqual([]);
    expect(view.destinations.map((d) => d.blockId)).toEqual([null, null]);
  });

  it("keeps conditional credits apart from recommended ones", () => {
    const view = planView(
      input({
        blocks: [
          block("1", [item("a"), item("b")], [item("x")]),
          block("2", [item("c")], [item("y")], { status: "condicional" }),
        ],
      }),
    );
    expect(view.credits).toMatchObject({
      joined: "18",
      recomendada: "12",
      condicional: "6",
      sin_evaluar: "0",
    });
    expect(view.completion).toEqual([]);
    expect(view.ribbons).toHaveLength(3);
  });

  it("does not offer a block that shares a course with the draft", () => {
    const view = planView(
      input({ blocks: [block("h", [item("a")], [item("z")])] }),
    );
    expect(view.completion).toEqual(["2"]);
    expect(view.origins.find((o) => o.key === "b")?.suggestion).toBeNull();
  });

  it.each([
    ["needs_review", false],
    ["completed", true],
    ["running", false],
  ] as const)(
    "offers nothing from a %s analysis (partial: %s)",
    (status, isPartial) => {
      const base = input();
      const view = planView(
        input({
          analysis: base.analysis && { ...base.analysis, status, isPartial },
        }),
      );
      expect(view.completion).toEqual([]);
      expect(view.destinations).toEqual([]);
    },
  );

  it("never completes with two blocks that share a course", () => {
    const base = input();
    const view = planView(
      input({
        analysis: base.analysis && {
          ...base.analysis,
          blocks: [
            analysisBlock("1", ["a"], ["x"]),
            analysisBlock("2", ["b"], ["x"]),
          ],
        },
        selected: "b",
      }),
    );
    expect(view.completion).toEqual(["1"]);
    // Both keep the evaluation of the analysis when joined to it.
    expect(view.destinations).toMatchObject([
      {
        key: "x",
        suggestedBy: ["1", "2"],
        selected: true,
        href: "?asignatura=b",
      },
    ]);
  });

  it("does not add up credits without a guide or in two systems", () => {
    const [first, ...rest] = input().courses;
    if (!first) throw new Error("course");
    for (const course of [
      { ...first, credits: null, system: null },
      { ...first, system: "CATS" },
    ])
      expect(
        planView(input({ courses: [course, ...rest] })).credits,
      ).toBeNull();
  });

  it("marks what is in the draft but no longer chosen, outside the total", () => {
    const view = planView(
      input({ blocks: [block("1", [item("old")], [item("x")])] }),
    );
    expect(view.origins.at(-1)).toMatchObject({ key: "old", outside: true });
    expect(view.credits?.total).toBe("18");
    expect(view.loose).toBe(3);
  });
});

describe("joinByHand", () => {
  const id = () => "nuevo";

  it("creates an unevaluated block without an analysis", () => {
    const { blocks, moved } = joinByHand([], item("a"), item("z"), id);
    expect(blocks).toMatchObject([
      { id: "nuevo", status: "sin_evaluar", analysisId: null },
    ]);
    expect(moved).toBeNull();
  });

  it("stops being a block of the analysis when it changes", () => {
    const { blocks, moved } = joinByHand(
      [block("1", [item("a")], [item("x")], { notes: "Preguntar" })],
      item("a"),
      item("z"),
      id,
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      status: "sin_evaluar",
      analysisId: null,
      notes: "Preguntar",
    });
    expect(blocks[0]?.destinationItems.map((i) => i.courseId)).toEqual([
      "x",
      "z",
    ]);
    expect(moved).toEqual({ from: ["1"], to: "nuevo" });
  });

  it("merges two blocks and changes nothing when they are already joined", () => {
    const both = [
      block("1", [item("a")], [item("x")]),
      block("2", [item("b")], [item("y")]),
    ];
    expect(joinByHand(both, item("a"), item("y"), id).blocks).toHaveLength(1);
    expect(joinByHand(both, item("a"), item("x"), id)).toEqual({
      blocks: both,
      moved: null,
    });
  });
});

describe("withCourseIds", () => {
  const known = (id: string) => ({
    editionId: `e-${id}`,
    courseId: id,
    code: id.toUpperCase(),
  });

  it("finds the course by its edition, then by its code", () => {
    const [filled] = withCourseIds(
      [
        block(
          "1",
          [item("a", { courseId: null })],
          [item("x", { courseId: null, editionId: null, code: " x " })],
        ),
      ],
      { editions: [known("a")], origin: [], destination: [known("x")] },
    );
    expect(filled?.originItems[0]?.courseId).toBe("a");
    expect(filled?.destinationItems[0]?.courseId).toBe("x");
  });

  it("leaves unknown what nothing proves", () => {
    const [filled] = withCourseIds(
      [block("1", [item("a", { courseId: null })], [item("x")])],
      { editions: [], origin: [], destination: [known("a")] },
    );
    expect(filled?.originItems[0]?.courseId).toBeNull();
  });
});
