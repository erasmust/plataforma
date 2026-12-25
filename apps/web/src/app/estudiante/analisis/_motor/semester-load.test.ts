import type { AnalysisEditionInput } from "@ea/engine";
import { describe, expect, it } from "vitest";
import { edition as baseEdition } from "./semester-fixtures";
import { type SemesterLoad, semesterLoad } from "./semester-load";

type Side = "origin" | "destination";
type Over = Partial<AnalysisEditionInput>;
type NullCase = {
  origins?: AnalysisEditionInput[];
  destinations?: AnalysisEditionInput[];
  rec?: string[];
};

function ed(side: Side, slug: string, over: Over = {}): AnalysisEditionInput {
  const p = side === "origin" ? "orig" : "dest";
  return {
    ...baseEdition(side === "origin" ? 1 : 2),
    editionId: `${p}-ed-${slug}`,
    courseId: `${p}-c-${slug}`,
    code: `${p.slice(0, 1)}-${slug}`,
    ...over,
  };
}

const orig = (slug: string, over?: Over) => ed("origin", slug, over);
const dest = (slug: string, over?: Over) => ed("destination", slug, over);
const list = (side: Side, values: readonly string[], creditsSystem = "ECTS") =>
  values.map((creditsValue, i) =>
    ed(side, `${i + 1}`, { creditsValue, creditsSystem }),
  );

const o1 = orig("1");
const d1 = dest("1");
const rec1 = new Set([o1.editionId]);
const extraNull = { recommended: "6", system: "ECTS", extra: null };
const withOrig = (over: Over): NullCase => ({ origins: [o1, orig("2", over)] });
const withDest = (over: Over): NullCase => ({
  destinations: [d1, dest("2", over)],
});
const onlyOrig = (over: Over): NullCase => ({
  origins: [orig("b", over)],
  rec: [],
});
const onlyDest = (over: Over): NullCase => ({
  destinations: [dest("b", over)],
});

describe("semesterLoad", () => {
  it.each(["\u200b", "EC\u200bTS", "\u3164"])(
    "rejects a matching but malformed unit %j",
    (creditsSystem) => {
      const origin = orig("a", { creditsSystem });
      expect(
        semesterLoad(
          [origin],
          [dest("a", { creditsSystem })],
          new Set([origin.editionId]),
        ),
      ).toBeNull();
    },
  );

  it.each<[string, string[], string[], number[], SemesterLoad]>([
    [
      "recommended credits and extra against all assigned origins",
      ["6", "4.5"],
      ["6", "7.5"],
      [0],
      { recommended: "6", system: "ECTS", extra: "3" },
    ],
    [
      "non-ECTS credit systems without hardcoded units",
      ["7.5"],
      ["5", "5"],
      [0],
      { recommended: "7.5", system: "hp", extra: "2.5" },
    ],
    [
      "0 recommended credits and equal destination load",
      ["6", "6"],
      ["6", "6"],
      [],
      { recommended: "0", system: "ECTS", extra: "0" },
    ],
    [
      "extra load clamped at 0 when destination total is lower",
      ["6", "6"],
      ["9"],
      [0, 1],
      { recommended: "12", system: "ECTS", extra: "0" },
    ],
    [
      "exact decimal normalization without float drift",
      ["1.100", "4.350"],
      ["5.55"],
      [0, 1],
      { recommended: "5.45", system: "ECTS", extra: "0.1" },
    ],
    [
      "18-decimal precision beyond IEEE-754",
      ["4.350000000000000001", "1.649999999999999999"],
      ["6.000000000000000001"],
      [0, 1],
      { recommended: "6", system: "ECTS", extra: "0.000000000000000001" },
    ],
  ])("computes %s", (_label, oVals, dVals, recIdx, expected) => {
    const origins = list("origin", oVals, expected.system);
    const destinations = list("destination", dVals, expected.system);
    const rec = new Set(
      origins.filter((_, i) => recIdx.includes(i)).map((e) => e.editionId),
    );
    expect(semesterLoad(origins, destinations, rec)).toEqual(expected);
  });

  it("keeps distinct catalog courses separate despite matching code and title", () => {
    const sameO = { code: "SAME-101", title: "Same Title", creditsValue: "3" };
    const sameD = { code: "SAME-201", title: "Same Dest", creditsValue: "4" };
    const origins = [orig("a", sameO), orig("b", sameO)];
    const rec = new Set(origins.map((e) => e.editionId));
    expect(
      semesterLoad(origins, [dest("a", sameD), dest("b", sameD)], rec),
    ).toEqual({
      recommended: "6",
      system: "ECTS",
      extra: "2",
    });
  });

  it.each<[string, AnalysisEditionInput[]]>([
    ["missing destinations", []],
    ["incompatible system", [dest("cp", { creditsSystem: "CP" })]],
    [
      "mixed systems",
      [dest("ects"), dest("cp", { creditsValue: "3", creditsSystem: "CP" })],
    ],
  ])("returns extra: null for %s", (_label, destinations) => {
    expect(semesterLoad([o1], destinations, rec1)).toMatchObject(extraNull);
  });

  it.each<Over>([
    { creditsValue: "0" },
    { creditsValue: "0.0" },
    { creditsValue: "" },
    { creditsValue: "-3" },
    { creditsValue: "3,5" },
    { creditsValue: "NaN" },
    { creditsValue: "1.0000000000000000001" },
    { creditsSystem: "" },
    { creditsSystem: "   " },
    { sourceUrl: "https://example.org/guide?email=student%40example.org" },
    { sourceUrl: "http://127.0.0.1/guide" },
  ])("rejects invalid credits %j on destination and origin", (invalid) => {
    expect(semesterLoad([o1], [d1, dest("bad", invalid)], rec1)).toMatchObject(
      extraNull,
    );
    expect(semesterLoad([o1, orig("bad", invalid)], [d1], rec1)).toBeNull();
  });

  it.each<[string, NullCase]>([
    ["empty origins", { origins: [], rec: [] }],
    ["mixed origin systems", withOrig({ creditsSystem: "CP" })],
    ["recommended destination id", { rec: [d1.editionId] }],
    [
      "recommended unassigned id",
      { rec: [o1.editionId, "orig-ed-unassigned"] },
    ],
    ["recommended blank id", { rec: [""] }],
    ["duplicate origin editionId", { origins: [o1, o1] }],
    ["duplicate origin courseId", withOrig({ courseId: o1.courseId })],
    [
      "case-insensitive origin courseId",
      withOrig({ courseId: o1.courseId.toUpperCase() }),
    ],
    ["duplicate destination editionId", { destinations: [d1, d1] }],
    [
      "duplicate destination courseId across systems",
      withDest({ courseId: d1.courseId, creditsSystem: "CP" }),
    ],
    [
      "trimmed case-insensitive destination courseId",
      withDest({ courseId: ` ${d1.courseId.toUpperCase()} ` }),
    ],
    ["shared editionId across sides", onlyDest({ editionId: o1.editionId })],
    ["blank origin editionId", onlyOrig({ editionId: " " })],
    ["blank origin courseId", onlyOrig({ courseId: "" })],
    ["blank destination courseId", onlyDest({ courseId: "  " })],
  ])(
    "returns null for %s",
    (_label, { origins = [o1], destinations = [d1], rec = [o1.editionId] }) => {
      expect(semesterLoad(origins, destinations, new Set(rec))).toBeNull();
    },
  );
});
