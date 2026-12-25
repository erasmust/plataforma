import type { AnalysisEditionInput } from "@ea/engine";
import { describe, expect, it } from "vitest";
import type { SemesterInput } from "./semester";
import { edition, input, simulate } from "./semester-fixtures";
import { rankSemesters, type SemesterAssessment } from "./semester-ranking";

type RankResult = ReturnType<typeof rankSemesters>;

const origin = edition(1);
const dest2 = edition(2);
const dest3 = edition(3);
const extra: AnalysisEditionInput = {
  ...edition(4),
  institutionId: "home",
  title: "Optics",
  contents: "Wave interference and SQL joins overview.",
};
const one: SemesterInput = {
  ...input,
  destinationEditions: [dest2],
  links: input.links.slice(0, 1),
};
const two: SemesterInput = {
  ...one,
  originEditions: [origin, extra],
  selectedOriginCourseIds: [origin.courseId, extra.courseId],
};
const s2Base: SemesterInput = {
  ...input,
  rules: input.rules.map((r) =>
    r.id === "period"
      ? { ...r, params: { compatible: { S1: ["S1"], S2: ["S2"] } } }
      : r,
  ),
};
const s2Ed: Partial<AnalysisEditionInput> = {
  periodNormalized: "S2",
  periodRaw: "S2",
};

const patch = <T extends object>(
  xs: readonly T[],
  p: Partial<NoInfer<T>>,
): T[] => xs.map((x) => ({ ...x, ...p }));
const rankedKeys = (res: RankResult) => res.groups.flat().map((e) => e.key);
const scopeInput = (
  p: Partial<SemesterInput["placement"]>,
  both?: Partial<AnalysisEditionInput>,
  dest?: Partial<AnalysisEditionInput>,
): SemesterInput => ({
  ...input,
  placement: { ...input.placement, ...p },
  originEditions: both
    ? patch(input.originEditions, both)
    : input.originEditions,
  destinationEditions:
    both || dest
      ? patch(input.destinationEditions, { ...both, ...dest })
      : input.destinationEditions,
  links: patch(input.links, p),
});

function expectOutside(
  res: RankResult,
  keys: readonly string[],
  reason: string,
) {
  expect(res.groups).toEqual([]);
  expect(res.outside.map((e) => e.key).sort()).toEqual([...keys].sort());
  expect(res.outside.map((e) => e.reason)).toEqual(keys.map(() => reason));
}

function assertRebind(
  base: SemesterInput,
  changed: SemesterInput,
  opts?: { staleEvidence?: boolean; totals?: [string, string] },
) {
  const count = base.destinationEditions.length;
  const checkRanked = (res: RankResult) => {
    const ranked = res.groups.flat();
    expect(res.outside).toEqual([]);
    expect(ranked).toHaveLength(count);
    expect(
      ranked.every(
        (e) => e.key.trim().length > 0 && e.evaluation.blocks.length > 0,
      ),
    ).toBe(true);
  };
  const oldSim = simulate(base);
  const baseRes = rankSemesters(base, oldSim.fragments, oldSim.assessments);
  checkRanked(baseRes);
  if (opts?.totals) {
    expect(baseRes.selectedTotal).toEqual({
      system: "ECTS",
      total: opts.totals[0],
    });
  }
  const freshSim = simulate(changed);
  const oldKeys = new Set(oldSim.assessments.map((a) => a.key));
  const stale = rankSemesters(changed, freshSim.fragments, oldSim.assessments);
  expect(stale.groups).toEqual([]);
  expect(stale.outside).toHaveLength(count);
  expect(
    stale.outside.every(
      (e) => !oldKeys.has(e.key) && e.reason === "sin_evaluar",
    ),
  ).toBe(true);
  if (opts?.totals) {
    expect(stale.selectedTotal).toEqual({
      system: "ECTS",
      total: opts.totals[1],
    });
  }
  if (opts?.staleEvidence) {
    expect(
      rankSemesters(changed, oldSim.fragments, freshSim.assessments),
    ).toMatchObject({ groups: [], outside: [{ reason: "sin_evaluar" }] });
  }
  checkRanked(rankSemesters(changed, freshSim.fragments, freshSim.assessments));
}

describe("M7-02 semester assessment binding", () => {
  it.each<[string, SemesterInput, SemesterInput, [string, string]?]>([
    ["offerId", input, scopeInput({ offerId: "offer-b" })],
    ["campusId", input, scopeInput({ campusId: "south" })],
    [
      "period",
      s2Base,
      {
        ...s2Base,
        mobilityPeriod: "S2",
        originEditions: patch(s2Base.originEditions, s2Ed),
        destinationEditions: patch(s2Base.destinationEditions, s2Ed),
        links: patch(s2Base.links, { period: "S2" }),
      },
    ],
    [
      "academicYear",
      input,
      scopeInput({ academicYear: "2027-28" }, { academicYear: "2027-28" }),
    ],
    [
      "destinationInstitutionId",
      input,
      scopeInput({ destinationInstitutionId: "away-2" }, undefined, {
        institutionId: "away-2",
      }),
    ],
    ["adding uncovered origin", one, two, ["6", "12"]],
    [
      "uncovered origin credits",
      two,
      { ...two, originEditions: [origin, { ...extra, creditsValue: "9" }] },
      ["12", "15"],
    ],
  ])(
    "isolates stale assessments when changing %s",
    (_, base, changed, totals) => {
      assertRebind(base, changed, totals ? { totals } : undefined);
    },
  );

  it.each<["origin" | "dest", "editionId" | "extractionId"]>([
    ["dest", "editionId"],
    ["origin", "editionId"],
    ["dest", "extractionId"],
    ["origin", "extractionId"],
  ])("isolates stale assessments when changing %s %s", (side, field) => {
    const id =
      field === "editionId"
        ? "10000000-0000-4000-8000-000000000022"
        : "20000000-0000-4000-8000-000000000022";
    const edPatch: Partial<AnalysisEditionInput> =
      field === "editionId" ? { editionId: id } : { extractionId: id };
    const changed: SemesterInput =
      side === "origin"
        ? { ...one, originEditions: patch(one.originEditions, edPatch) }
        : {
            ...one,
            destinationEditions: patch(one.destinationEditions, edPatch),
            links:
              field === "editionId"
                ? patch(one.links, { editionId: id })
                : one.links,
          };
    assertRebind(one, changed, { staleEvidence: field === "extractionId" });
  });

  it.each<Partial<SemesterInput["links"][number]>>([
    { offerId: "offer-other" },
    { campusId: "south" },
    { period: "S2" },
    { academicYear: "2027-28" },
  ])("excludes destination when link changes %o", (override) => {
    const sim = simulate(input);
    const changed: SemesterInput = {
      ...input,
      links: input.links.map((l) =>
        l.editionId === dest2.editionId ? { ...l, ...override } : l,
      ),
    };
    const res = rankSemesters(changed, sim.fragments, sim.assessments);
    expect(res).toMatchObject({
      outside: [],
      rehearsal: { unverifiedEditionIds: [dest2.editionId] },
    });
    expect(
      res.groups
        .flat()
        .map((e) => e.combination.destinations.map((d) => d.editionId)),
    ).toEqual([[dest3.editionId]]);
  });

  it.each<[string, SemesterInput]>([
    [
      "missing guide",
      { ...one, selectedOriginCourseIds: [origin.courseId, "course-missing"] },
    ],
    [
      "mixed credit systems",
      { ...two, originEditions: [origin, { ...extra, creditsSystem: "CP" }] },
    ],
  ])("keeps options outside when total is unproven (%s)", (_, unproven) => {
    const baseSim = simulate(one);
    const freshSim = simulate(unproven);
    const runs: [SemesterAssessment[], string][] = [
      [baseSim.assessments, "sin_evaluar"],
      [freshSim.assessments, "unverified_total"],
    ];
    for (const [assessments, reason] of runs) {
      expect(
        rankSemesters(unproven, freshSim.fragments, assessments),
      ).toMatchObject({
        selectedTotal: null,
        groups: [],
        outside: [{ reason }],
      });
    }
  });

  it("rejects swapping destination partners within one option", () => {
    const sql = "Relational calculus and SQL joins. Database indexing.";
    const graphs = "Shortest paths and graph search. SQL joins overview.";
    const twoPair: SemesterInput = {
      ...input,
      originEditions: [
        { ...origin, code: "A1", contents: sql },
        { ...extra, code: "B1", title: "Graphs", contents: graphs },
      ],
      selectedOriginCourseIds: [origin.courseId, extra.courseId],
      destinationEditions: [
        { ...dest2, code: "DA", contents: sql },
        { ...dest3, code: "DB", title: "Graphs", contents: graphs },
      ],
    };
    const sim = simulate(twoPair);
    const initial = sim.assessments.find((a) => a.blocks.length === 2);
    const [b0, b1] = initial?.blocks ?? [];
    const [c0o, c0d] = b0?.claims ?? [];
    const [c1o, c1d] = b1?.claims ?? [];
    if (!initial || !b0 || !b1 || !c0o || !c0d || !c1o || !c1d) {
      throw new Error("Expected two-block option with bilateral claims");
    }
    expect(
      rankedKeys(rankSemesters(twoPair, sim.fragments, [initial])),
    ).toEqual([initial.key]);
    const swapped: SemesterAssessment = {
      key: initial.key,
      blocks: [
        {
          ...b0,
          destinationCourseEditionIds: b1.destinationCourseEditionIds,
          claims: [c0o, c1d],
        },
        {
          ...b1,
          destinationCourseEditionIds: b0.destinationCourseEditionIds,
          claims: [c1o, c0d],
        },
      ],
    };
    const res = rankSemesters(twoPair, sim.fragments, [swapped]);
    expect(res.groups).toEqual([]);
    expect(res.outside.find((e) => e.key === initial.key)?.reason).toBe(
      "sin_evaluar",
    );
  });

  it("rejects swapped-across-options and duplicate assessments", () => {
    const { fragments, assessments } = simulate(input);
    const [first, second] = assessments;
    if (!first || !second) throw new Error("Expected two assessments");
    expectOutside(
      rankSemesters(input, fragments, [
        { key: first.key, blocks: second.blocks },
        { key: second.key, blocks: first.blocks },
      ]),
      [first.key, second.key],
      "sin_evaluar",
    );
    const conflicting: SemesterAssessment = {
      ...first,
      blocks: first.blocks.map((b) => ({
        ...b,
        proposedStatus: "condicional",
      })),
    };
    for (const list of [
      [first, { ...first }, second],
      [first, conflicting, second],
    ]) {
      const res = rankSemesters(input, fragments, list);
      expect(rankedKeys(res)).toEqual([second.key]);
      expect(res.outside).toMatchObject([
        { key: first.key, reason: "ambiguous_assessment" },
      ]);
    }
    expectOutside(
      rankSemesters(input, fragments, [
        first,
        { ...first },
        second,
        { ...second },
      ]),
      [first.key, second.key],
      "ambiguous_assessment",
    );
  });
});
