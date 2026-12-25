import { describe, expect, it } from "vitest";
import {
  aggregateValueIndicators,
  calculateIndicatorGroups,
} from "./value-indicators-aggregator.ts";
import {
  computeMean,
  computeMedian,
  computePercentile90,
  roundTwoDecimals,
} from "./value-indicators-stats.ts";
import type {
  ValueIndicatorContextRow,
  ValueIndicatorDraftRow,
  ValueIndicatorVersionRow,
} from "./value-indicators-types.ts";

const INST_A = "11111111-1111-4111-8111-111111111111";
const INST_B = "22222222-2222-4222-8222-222222222222";
const DEST_1 = "aaaa1111-1111-4111-8111-111111111111";
const DEST_2 = "bbbb2222-2222-4222-8222-222222222222";
const DEGREE_1 = "dddd1111-1111-4111-8111-111111111111";
const DEGREE_2 = "dddd2222-2222-4222-8222-222222222222";
const FIXED_NOW = new Date("2027-03-15T10:00:00.000Z");

function hoursAfter(base: Date, hours: number): Date {
  return new Date(base.getTime() + hours * 3_600_000);
}

describe("value indicators statistical helpers", () => {
  it("rounds deterministically to two decimal places without -0", () => {
    expect(roundTwoDecimals(1.005)).toBe(1.01);
    expect(roundTwoDecimals(2.344)).toBe(2.34);
    expect(roundTwoDecimals(-0)).toBe(0);
    expect(Object.is(roundTwoDecimals(-0.0001), -0)).toBe(false);
  });

  it("computes exact median, R-7 p90 and mean", () => {
    expect(computeMedian([2, 4, 6, 8, 10])).toBe(6);
    expect(computeMedian([1, 2, 5, 9])).toBe(3.5);
    expect(computePercentile90([1, 2, 3, 4, 5])).toBeCloseTo(4.6, 10);
    expect(computePercentile90([7])).toBe(7);
    expect(computeMean([1, 2, 4])).toBeCloseTo(2.3333333, 6);
  });
});

describe("aggregateValueIndicators", () => {
  it("computes duration, versions, doubts closure and unavailable returnedWithChanges accurately", () => {
    const base = new Date("2027-02-01T08:00:00.000Z");
    const contexts: ValueIndicatorContextRow[] = [];
    const drafts: ValueIndicatorDraftRow[] = [];
    const versions: ValueIndicatorVersionRow[] = [];

    // 5 distinct students in (INST_A, DEGREE_1, 2026-27):
    // s1: draft->v1 = 2h, 3 versions, v1 has 2 open doubts (d1,d2), v2 has 1 open (d2), v3 resolves both -> closed 2
    // s2: draft->v1 = 4h, 2 versions, v1 has 2 open (d1,d2), v2 resolves d1 & adds d3 -> closed 1, final open 2
    // s3: draft->v1 = 6h, 1 version,  v1 has 1 open (d1) -> closed 0, final open 1
    // s4: draft->v1 = 10h, 2 versions, v1 has 1 open (d1), v2 removes d1 -> closed 1, final open 0
    // s5: draft deleted (missing), 1 version, v1 has 0 open doubts (1 already resolved) -> omitted from duration sample
    // Plus s1 has a second destination DEST_2: draft->v1 = 20h, 4 versions, 0 open doubts
    const studentSpecs = [
      {
        userId: "user-1",
        draftId: "draft-1",
        dest: DEST_1,
        hours: 2,
        includeDraft: true,
        versions: [
          [
            { id: "d1", resolved: false },
            { id: "d2", resolved: false },
          ],
          [
            { id: "d1", resolved: true },
            { id: "d2", resolved: false },
          ],
          [
            { id: "d1", resolved: true },
            { id: "d2", resolved: true },
          ],
        ],
      },
      {
        userId: "user-1",
        draftId: "draft-1b",
        dest: DEST_2,
        hours: 20,
        includeDraft: true,
        versions: [[], [], [], []],
      },
      {
        userId: "user-2",
        draftId: "draft-2",
        dest: DEST_1,
        hours: 4,
        includeDraft: true,
        versions: [
          [
            { id: "d1", resolved: false },
            { id: "d2", resolved: false },
          ],
          [
            { id: "d1", resolved: true },
            { id: "d2", resolved: false },
            { id: "d3", resolved: false },
          ],
        ],
      },
      {
        userId: "user-3",
        draftId: "draft-3",
        dest: DEST_1,
        hours: 6,
        includeDraft: true,
        versions: [[{ id: "d1", resolved: false }]],
      },
      {
        userId: "user-4",
        draftId: "draft-4",
        dest: DEST_1,
        hours: 10,
        includeDraft: true,
        versions: [[{ id: "d1", resolved: false }], []],
      },
      {
        userId: "user-5",
        draftId: "draft-5-deleted",
        dest: DEST_1,
        hours: 0,
        includeDraft: false,
        versions: [[{ id: "d1", resolved: true }]],
      },
    ];

    for (const id of ["user-1", "user-2", "user-3", "user-4", "user-5"]) {
      contexts.push({
        userId: id,
        institutionId: INST_A,
        degreeId: DEGREE_1,
        academicYear: "2026-27",
      });
    }

    for (const spec of studentSpecs) {
      if (spec.includeDraft) {
        drafts.push({
          id: spec.draftId,
          userId: spec.userId,
          originInstitutionId: INST_A,
          destinationInstitutionId: spec.dest,
          academicYear: "2026-27",
          createdAt: base,
        });
      }
      spec.versions.forEach((doubts, index) => {
        versions.push({
          userId: spec.userId,
          draftId: spec.draftId,
          originInstitutionId: INST_A,
          destinationInstitutionId: spec.dest,
          versionNumber: index + 1,
          academicYear: "2026-27",
          doubts,
          createdAt: hoursAfter(base, spec.hours + index),
        });
      });
    }

    const report = aggregateValueIndicators(
      { contexts, drafts, versions },
      { generatedAt: FIXED_NOW },
    );

    expect(report).toStrictEqual({
      schemaVersion: 2,
      generatedAt: FIXED_NOW.toISOString(),
      academicYearFilter: null,
      minGroupSize: 5,
      publishedGroupsCount: 1,
      groups: [expect.objectContaining({ studentCountBand: "5-9" })],
    });

    // D17 retains exact calculations internally even when D40 hides every metric.
    const [group] = calculateIndicatorGroups(
      { contexts, drafts, versions },
      null,
    );
    expect(group).toBeDefined();
    if (!group) return;

    expect(group.institutionId).toBe(INST_A);
    expect(group.degreeId).toBe(DEGREE_1);
    expect(group.academicYear).toBe("2026-27");
    expect(group.studentCount).toBe(5);
    expect(group.proposalCount).toBe(6);

    // Duration samples: [2, 4, 6, 10, 20] -> median=6, p90=10 + 0.6*(20-10)=16, mean=42/5=8.4
    expect(group.draftToFirstVersionHours).toEqual({
      sampleCount: 5,
      omittedWithoutDraftCount: 1,
      medianHours: 6,
      p90Hours: 16,
      meanHours: 8.4,
    });

    // Version counts per proposal: [1, 1, 2, 2, 3, 4] -> total=13, mean=13/6=2.17, median=2, max=4
    expect(group.versionsPerProposal).toEqual({
      proposalCount: 6,
      totalVersions: 13,
      mean: 2.17,
      median: 2,
      max: 4,
    });

    // Open doubts first version: 2 + 0 + 2 + 1 + 1 + 0 = 6 -> mean = 1
    expect(group.openDoubtsFirstVersion).toEqual({
      total: 6,
      meanPerProposal: 1,
    });

    // Open doubts final version: 0 + 0 + 2 + 1 + 0 + 0 = 3 -> mean = 0.5
    expect(group.openDoubtsFinalVersion).toEqual({
      total: 3,
      meanPerProposal: 0.5,
    });

    // Open doubts across all 13 versions: (2+1+0) + (0+0+0+0) + (2+2) + (1) + (1+0) + (0) = 9 -> 9/13 = 0.69
    expect(group.openDoubtsAcrossAllVersions).toEqual({
      total: 9,
      meanPerVersion: 0.69,
    });

    // Closed before final: 2 + 0 + 1 + 0 + 1 + 0 = 4; closureRate = 4/6 = 0.67
    expect(group.doubtsClosedBeforeFinal).toEqual({
      total: 4,
      closureRate: 0.67,
    });

    expect(report.groups[0]?.returnedWithChanges).toEqual({
      status: "unavailable_until_external_fact_or_i5",
      count: null,
    });
  });

  it("handles groups where every draft was deleted or recreated after v1 without failing", () => {
    const base = new Date("2027-02-01T08:00:00.000Z");
    const contexts: ValueIndicatorContextRow[] = [];
    const drafts: ValueIndicatorDraftRow[] = [];
    const versions: ValueIndicatorVersionRow[] = [];

    for (let i = 1; i <= 5; i += 1) {
      const userId = `u-${i}`;
      contexts.push({
        userId,
        institutionId: INST_A,
        degreeId: DEGREE_1,
        academicYear: "2026-27",
      });
      // For u-1, a brand new draft exists with a different id created AFTER v1.
      if (i === 1) {
        drafts.push({
          id: "recreated-draft-1",
          userId,
          originInstitutionId: INST_A,
          destinationInstitutionId: DEST_1,
          academicYear: "2026-27",
          createdAt: hoursAfter(base, 48),
        });
      }
      versions.push({
        userId,
        draftId: `original-deleted-${i}`,
        originInstitutionId: INST_A,
        destinationInstitutionId: DEST_1,
        versionNumber: 1,
        academicYear: "2026-27",
        doubts: [],
        createdAt: hoursAfter(base, i),
      });
    }

    const report = aggregateValueIndicators(
      { contexts, drafts, versions },
      { generatedAt: FIXED_NOW },
    );

    expect(report.groups).toHaveLength(1);
    expect(report.groups[0]?.draftToFirstVersionHours).toBeNull();
    expect(report.groups[0]?.doubtsClosedBeforeFinal).toBeNull();
    const [group] = calculateIndicatorGroups(
      { contexts, drafts, versions },
      null,
    );
    expect(group?.draftToFirstVersionHours).toEqual({
      sampleCount: 0,
      omittedWithoutDraftCount: 5,
      medianHours: null,
      p90Hours: null,
      meanHours: null,
    });
    expect(group?.doubtsClosedBeforeFinal).toEqual({
      total: 0,
      closureRate: null,
    });
  });

  it("filters by academicYear, omits proposals without matching context, and sorts deterministically", () => {
    const base = new Date("2027-02-01T08:00:00.000Z");
    const contexts: ValueIndicatorContextRow[] = [];
    const drafts: ValueIndicatorDraftRow[] = [];
    const versions: ValueIndicatorVersionRow[] = [];

    // Two published groups in reverse order so sorting is verified.
    for (const [inst, degree, year] of [
      [INST_B, DEGREE_2, "2026-27"],
      [INST_A, DEGREE_1, "2026-27"],
      [INST_A, DEGREE_1, "2027-28"],
    ] as const) {
      for (let i = 1; i <= 5; i += 1) {
        const userId = `${inst}-${degree}-${year}-${i}`;
        contexts.push({
          userId,
          institutionId: inst,
          degreeId: degree,
          academicYear: year,
        });
        drafts.push({
          id: `draft-${userId}`,
          userId,
          originInstitutionId: inst,
          destinationInstitutionId: DEST_1,
          academicYear: year,
          createdAt: base,
        });
        versions.push({
          userId,
          draftId: `draft-${userId}`,
          originInstitutionId: inst,
          destinationInstitutionId: DEST_1,
          versionNumber: 1,
          academicYear: year,
          doubts: [],
          createdAt: hoursAfter(base, 1),
        });
      }
    }

    // One proposal whose student deleted their student_context.
    versions.push({
      userId: "deleted-context-user",
      draftId: null,
      originInstitutionId: INST_A,
      destinationInstitutionId: DEST_1,
      versionNumber: 1,
      academicYear: "2026-27",
      doubts: [],
      createdAt: hoursAfter(base, 2),
    });

    const filtered = aggregateValueIndicators(
      { contexts, drafts, versions },
      { academicYear: "2026-27", generatedAt: FIXED_NOW },
    );

    expect(filtered.academicYearFilter).toBe("2026-27");
    const withoutOrphan = { contexts, drafts, versions: versions.slice(0, -1) };
    expect(filtered).toStrictEqual(
      aggregateValueIndicators(withoutOrphan, {
        academicYear: "2026-27",
        generatedAt: FIXED_NOW,
      }),
    );
    const all = aggregateValueIndicators(
      { contexts, drafts, versions },
      { generatedAt: FIXED_NOW },
    );
    expect(filtered.groups).toStrictEqual(
      all.groups.filter((group) => group.academicYear === "2026-27"),
    );
    expect(
      filtered.groups.map((g) => [g.institutionId, g.degreeId, g.academicYear]),
    ).toEqual([
      [INST_A, DEGREE_1, "2026-27"],
      [INST_B, DEGREE_2, "2026-27"],
    ]);
  });
});
