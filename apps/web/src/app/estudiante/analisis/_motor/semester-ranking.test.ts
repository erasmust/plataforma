import { describe, expect, it } from "vitest";
import { edition, input, simulate } from "./semester-fixtures";
import { rankSemesters } from "./semester-ranking";

describe("M7-02 semester ranking", () => {
  it.each([
    { campusId: "north " },
    { campusId: "\u200b" },
    { campusId: "nor\u200bth" },
    { campusId: "\u2800" },
    { offerId: "\ufff9" },
    { offerId: "\u3164" },
    { offerId: " offer" },
  ])("rejects an invalid scope even with matching links %j", (change) => {
    const selection = {
      ...input,
      placement: { ...input.placement, ...change },
      links: input.links.map((link) => ({ ...link, ...change })),
    };
    const { fragments, assessments } = simulate(selection);
    const result = rankSemesters(selection, fragments, assessments);
    expect(result.groups).toEqual([]);
    expect(result.rehearsal.candidates).toEqual([]);
    expect(result.rehearsal.unverifiedEditionIds).toEqual(
      input.destinationEditions.map((e) => e.editionId),
    );
  });

  it.each(["draft", "published"] as const)(
    "rejects ambiguous rule IDs before ranking or excluding courses (%s)",
    (status) => {
      const { fragments, assessments } = simulate();
      const language = input.rules.find((rule) => rule.type === "language");
      if (!language) throw new Error("Missing language rule");
      const duplicate = { ...language, status };
      for (const rules of [
        [...input.rules, duplicate],
        [duplicate, ...input.rules],
      ]) {
        const result = rankSemesters(
          {
            ...input,
            rules,
            destinationEditions: [
              edition(2),
              { ...edition(3), languages: ["fr"] },
            ],
          },
          fragments,
          assessments,
        );
        expect(result).toMatchObject({
          groups: [],
          outside: [],
          rehearsal: {
            ambiguousRules: true,
            excludedByRule: [],
            candidates: [],
            initial: null,
            alternatives: [],
          },
        });
      }
    },
  );

  it("counts a semester-wide question once and checks its source against that option", () => {
    const { fragments, assessments } = simulate();
    const [first, second] = assessments;
    if (!first || !second) throw new Error("Expected two options");
    const question = {
      code: "depth",
      message: "Falta precisar la profundidad del temario.",
      sourceUrl: edition(1).sourceUrl,
    };
    const result = rankSemesters(input, fragments, [
      { ...first, doubts: [question] },
      second,
    ]);
    expect(result.groups).toMatchObject([
      [{ key: second.key, doubts: 1 }],
      [{ key: first.key, doubts: 2 }],
    ]);
    expect(result.groups[1]?.[0]?.evaluation.analysisDoubts).toContainEqual({
      ...question,
      blockIndex: null,
    });
    const invalid = rankSemesters(input, fragments, [
      {
        ...first,
        doubts: [{ ...question, sourceUrl: "https://example.org/unrelated" }],
      },
      second,
    ]);
    expect(invalid.outside).toMatchObject([
      { key: first.key, reason: "sin_evaluar" },
    ]);
  });
  it("keeps a judgment scoped to the origin plan even for identical guides", () => {
    const { fragments, assessments } = simulate();
    const another = {
      ...input,
      scope: { ...input.scope, studyPlanId: "plan-b" },
    };
    const result = rankSemesters(another, fragments, assessments);
    expect(result.groups).toEqual([]);
    expect(result.outside.map((option) => option.reason)).toEqual([
      "sin_evaluar",
      "sin_evaluar",
    ]);
  });

  it("does not retain an orphan claim alongside a valid pair", () => {
    const { fragments, assessments } = simulate();
    const origin = fragments[0];
    const first = assessments[0]?.blocks[0];
    if (!first || !origin) throw new Error("Missing synthetic evidence");
    const orphan = { ...origin, id: "40000000-0000-4000-8000-000000000001" };
    first.claims = [
      ...first.claims,
      {
        fragmentId: orphan.id,
        quotedText: "SQL joins",
        rationale: "Esta cita carece de vínculo con la edición.",
      },
    ];
    const result = rankSemesters(input, [...fragments, orphan], assessments);
    expect(result.groups.flat().map((entry) => entry.key)).toEqual([
      assessments[1]?.key,
    ]);
    expect(result.outside.map((option) => option.reason)).toEqual([
      "sin_evaluar",
    ]);
  });

  it("returns all joint winners with assignment differences, citations and scope", () => {
    const { fragments, assessments } = simulate();
    const ranked = rankSemesters(input, fragments, assessments);
    expect(ranked.qualityMetric).toBeNull();
    expect(ranked.selectedTotal).toEqual({ system: "ECTS", total: "6" });
    expect(ranked.groups.map((g) => g.map((x) => x.recommended))).toEqual([
      ["6", "6"],
    ]);
    expect(ranked.differingOriginEditionIds).toEqual([[edition(1).editionId]]);
    expect(ranked.outside).toEqual([]);
    for (const result of ranked.groups.flat()) {
      const { combination, evaluation } = result;
      expect(combination.links[0]).toMatchObject({
        ...input.placement,
        editionId: combination.destinations[0]?.editionId,
      });
      expect(evaluation.blocks[0]?.claims.map((c) => c.sourceUrl)).toEqual([
        edition(1).sourceUrl,
        combination.destinations[0]?.sourceUrl,
      ]);
    }
  });
  it("orders by justified credits, then doubts, then exact additional load", () => {
    const selection = {
      ...input,
      destinationEditions: [
        { ...edition(2), creditsValue: "6.000000000000000001" },
        edition(3),
      ],
      rules: input.rules.map((r) =>
        r.type === "block_credits"
          ? { ...r, params: { system: "ECTS", tolerance: "1" } }
          : r,
      ),
    };
    const { fragments, assessments } = simulate(selection);
    const order = () =>
      rankSemesters(selection, fragments, assessments).groups.map((g) =>
        g.map((r) => r.extra),
      );
    expect(order()).toEqual([["0"], ["0.000000000000000001"]]);
    const block = assessments.find(
      (a) =>
        a.blocks[0]?.destinationCourseEditionIds[0] === edition(3).editionId,
    )?.blocks[0];
    if (!block) throw new Error("Missing alternative");
    block.doubts = [{ code: "check", message: "Revisar el programa." }];
    expect(order()).toEqual([["0.000000000000000001"], ["0"]]);
    const other = assessments.find((a) => a.blocks[0] !== block)?.blocks[0];
    if (!other) throw new Error("Missing other assessment");
    other.proposedStatus = "condicional";
    expect(order()).toEqual([["0"], ["0.000000000000000001"]]);
  });
  it("keeps unassessed options apart and never invents a winner", () => {
    const { fragments, assessments } = simulate();
    const evaluated = rankSemesters(input, fragments, assessments.slice(0, 1));
    expect(evaluated.groups.flat()).toHaveLength(1);
    expect(evaluated.outside.map((o) => o.reason)).toEqual(["sin_evaluar"]);
    expect(evaluated.outside[0]?.combination.blocks[0]?.status).toBe(
      "sin_evaluar",
    );
    expect(rankSemesters(input, fragments, []).groups).toEqual([]);
    expect(
      rankSemesters(
        { ...input, selectedOriginCourseIds: [] },
        fragments,
        assessments,
      ),
    ).toMatchObject({ groups: [], outside: [], selectedTotal: null });
  });
  it("proves the whole selection even when the candidate cut leaves an origin uncovered", () => {
    const second = { ...edition(4), institutionId: "home" };
    const partial = {
      ...input,
      topK: 1,
      originEditions: [edition(1), second],
      selectedOriginCourseIds: [edition(1).courseId, second.courseId],
    };
    const { fragments, assessments } = simulate(partial);
    const result = rankSemesters(partial, fragments, assessments);
    expect(result.selectedTotal?.total).toBe("12");
    expect(result.groups[0]?.[0]).toMatchObject({
      recommended: "6",
      combination: { uncoveredCourseIds: [second.courseId] },
    });
    for (const originEditions of [
      [edition(1)],
      [edition(1), { ...second, creditsSystem: "CP" }],
    ]) {
      const incomplete = { ...partial, originEditions };
      const next = simulate(incomplete);
      const unproven = rankSemesters(
        incomplete,
        next.fragments,
        next.assessments,
      );
      expect(unproven.groups).toEqual([]);
      expect(unproven.selectedTotal).toBeNull();
      expect(unproven.outside.map((o) => o.reason)).toEqual([
        "unverified_total",
      ]);
    }
  });
});
