import { describe, expect, it } from "vitest";
import { groupSemesterScores, type SemesterScore } from "./semester-order";

type TaggedScore = SemesterScore & { id: string };

const ids = (groups: readonly (readonly TaggedScore[])[]) =>
  groups.map((group) => group.map((entry) => entry.id));

describe("groupSemesterScores", () => {
  it("handles empty and single-entry inputs without mutating the input", () => {
    expect(groupSemesterScores([])).toEqual([]);

    const single: TaggedScore = {
      id: "only",
      recommended: "18",
      doubts: 1,
      extra: null,
    };
    const input = [single];
    const groups = groupSemesterScores(input);

    expect(groups).toEqual([[single]]);
    expect(groups[0]?.[0]).toBe(single);
    expect(input).toEqual([single]);
  });

  it("ranks higher exact recommended origin credits ahead of fewer doubts and lower extra", () => {
    const entries: TaggedScore[] = [
      { id: "low", recommended: "12", doubts: 0, extra: "0" },
      { id: "high-unknown", recommended: "24", doubts: 4, extra: null },
      { id: "mid", recommended: "18", doubts: 2, extra: "9" },
      { id: "zero", recommended: "0", doubts: 0, extra: "0" },
    ];
    const snapshot = [...entries];

    expect(ids(groupSemesterScores(entries))).toEqual([
      ["high-unknown"],
      ["mid"],
      ["low"],
      ["zero"],
    ]);
    expect(entries).toEqual(snapshot);
  });

  it("breaks recommended credit ties by fewer doubts regardless of extra", () => {
    const entries: TaggedScore[] = [
      { id: "two-doubts", recommended: "18.0", doubts: 2, extra: "0" },
      { id: "no-doubts", recommended: "18", doubts: 0, extra: null },
      { id: "one-doubt", recommended: "18.00", doubts: 1, extra: "6" },
    ];

    expect(ids(groupSemesterScores(entries))).toEqual([
      ["no-doubts"],
      ["one-doubt"],
      ["two-doubts"],
    ]);
  });

  it("uses exact decimal credit comparison beyond IEEE-754 precision", () => {
    const byRecommended: TaggedScore[] = [
      { id: "exact-6", recommended: "6", doubts: 0, extra: "0" },
      {
        id: "slightly-above-6",
        recommended: "6.000000000000000001",
        doubts: 3,
        extra: "12",
      },
    ];
    expect(ids(groupSemesterScores(byRecommended))).toEqual([
      ["slightly-above-6"],
      ["exact-6"],
    ]);

    const byExtra: TaggedScore[] = [
      {
        id: "extra-above-6",
        recommended: "18",
        doubts: 0,
        extra: "6.000000000000000001",
      },
      { id: "extra-6", recommended: "18", doubts: 0, extra: "6" },
    ];
    expect(ids(groupSemesterScores(byExtra))).toEqual([
      ["extra-6"],
      ["extra-above-6"],
    ]);
  });

  it("breaks ties by lower extra when every entry in the subgroup has known extra and preserves exact ties", () => {
    const entries: TaggedScore[] = [
      { id: "extra-6", recommended: "18", doubts: 1, extra: "6" },
      { id: "extra-1.5-a", recommended: "18.0", doubts: 1, extra: "1.50" },
      { id: "extra-0", recommended: "18", doubts: 1, extra: "0" },
      { id: "extra-1.5-b", recommended: "18", doubts: 1, extra: "1.5" },
    ];

    expect(ids(groupSemesterScores(entries))).toEqual([
      ["extra-0"],
      ["extra-1.5-a", "extra-1.5-b"],
      ["extra-6"],
    ]);
  });

  it("keeps the full tied subgroup together when any entry in it has unknown extra", () => {
    const mixed: TaggedScore[] = [
      { id: "extra-6", recommended: "18", doubts: 0, extra: "6" },
      { id: "extra-null", recommended: "18.0", doubts: 0, extra: null },
      { id: "extra-0", recommended: "18", doubts: 0, extra: "0" },
    ];
    expect(ids(groupSemesterScores(mixed))).toEqual([
      ["extra-6", "extra-null", "extra-0"],
    ]);

    const allNull: TaggedScore[] = [
      { id: "first", recommended: "12", doubts: 2, extra: null },
      { id: "second", recommended: "12.0", doubts: 2, extra: null },
    ];
    expect(ids(groupSemesterScores(allNull))).toEqual([["first", "second"]]);
  });

  it("applies the known-extra rule independently per tied subgroup", () => {
    const entries: TaggedScore[] = [
      { id: "low-heavy", recommended: "12", doubts: 0, extra: "4.5" },
      { id: "high-heavy", recommended: "18", doubts: 0, extra: "6" },
      { id: "high-unknown", recommended: "18", doubts: 0, extra: null },
      { id: "low-light", recommended: "12", doubts: 0, extra: "1.5" },
      { id: "high-zero", recommended: "18", doubts: 0, extra: "0" },
      { id: "mid-b", recommended: "18", doubts: 1, extra: "3" },
      { id: "mid-a", recommended: "18", doubts: 1, extra: "0.0" },
    ];

    expect(ids(groupSemesterScores(entries))).toEqual([
      ["high-heavy", "high-unknown", "high-zero"],
      ["mid-a"],
      ["mid-b"],
      ["low-light"],
      ["low-heavy"],
    ]);
  });

  it("preserves original object references and input order inside ties", () => {
    const first: TaggedScore = {
      id: "first",
      recommended: "15",
      doubts: 1,
      extra: "3.0",
    };
    const second: TaggedScore = {
      id: "second",
      recommended: "15.0",
      doubts: 1,
      extra: "3",
    };

    const forward = groupSemesterScores([first, second]);
    expect(forward).toEqual([[first, second]]);
    expect(forward[0]?.[0]).toBe(first);
    expect(forward[0]?.[1]).toBe(second);

    const reversed = groupSemesterScores([second, first]);
    expect(reversed).toEqual([[second, first]]);
    expect(reversed[0]?.[0]).toBe(second);
    expect(reversed[0]?.[1]).toBe(first);
  });
});
