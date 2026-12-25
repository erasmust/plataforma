import { describe, expect, it } from "vitest";
import { aggregateValueIndicators } from "./value-indicators-aggregator.ts";
import {
  InvalidValueIndicatorsOptionsError,
  MIN_VALUE_INDICATORS_GROUP_SIZE,
  type ValueIndicatorContextRow,
  type ValueIndicatorDraftRow,
  type ValueIndicatorVersionRow,
} from "./value-indicators-types.ts";

const INST_PUBLIC = "11111111-1111-4111-8111-111111111111";
const INST_SUPPRESSED = "99999999-9999-4999-8999-999999999999";
const DEGREE_PUBLIC = "dddd1111-1111-4111-8111-111111111111";
const DEGREE_SUPPRESSED = "dddd9999-9999-4999-8999-999999999999";
const DEST_1 = "aaaa1111-1111-4111-8111-111111111111";
const DEST_2 = "bbbb2222-2222-4222-8222-222222222222";
const FIXED_NOW = new Date("2027-03-15T10:00:00.000Z");

function cohort(size: number, contributors = size, destinations = [DEST_1]) {
  const contexts: ValueIndicatorContextRow[] = [];
  const drafts: ValueIndicatorDraftRow[] = [];
  const versions: ValueIndicatorVersionRow[] = [];
  for (let i = 0; i < size; i++) {
    const userId = `student-${i}`;
    const academicYear = "2026-27";
    contexts.push({
      userId,
      institutionId: INST_PUBLIC,
      degreeId: DEGREE_PUBLIC,
      academicYear,
    });
    for (const destinationInstitutionId of destinations) {
      const draftId = `draft-${i}-${destinationInstitutionId}`;
      const common = {
        userId,
        academicYear,
        originInstitutionId: INST_PUBLIC,
        destinationInstitutionId,
      };
      const contributes = i < contributors;
      if (contributes) {
        drafts.push({ ...common, id: draftId, createdAt: FIXED_NOW });
      }
      const doubts = contributes ? [{ id: "open", resolved: false }] : [];
      versions.push(
        {
          ...common,
          draftId,
          versionNumber: 1,
          createdAt: FIXED_NOW,
          doubts: contributes
            ? [...doubts, { id: "closed", resolved: false }]
            : [],
        },
        { ...common, draftId, versionNumber: 2, createdAt: FIXED_NOW, doubts },
      );
    }
  }
  return { contexts, drafts, versions };
}

const fixed = { generatedAt: FIXED_NOW };

describe("value indicators disclosure policy (D40)", () => {
  it("fixes minGroupSize at 5 and rejects invalid options without echoing input", () => {
    expect(MIN_VALUE_INDICATORS_GROUP_SIZE).toBe(5);

    for (const invalidSize of [
      -1,
      0,
      1,
      2,
      3,
      4,
      4.5,
      6,
      10,
      10_000,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(() =>
        aggregateValueIndicators(
          { contexts: [], drafts: [], versions: [] },
          { minGroupSize: invalidSize, generatedAt: FIXED_NOW },
        ),
      ).toThrow(InvalidValueIndicatorsOptionsError);
    }

    let caughtError: Error | null = null;
    try {
      aggregateValueIndicators(
        { contexts: [], drafts: [], versions: [] },
        { academicYear: "secret-student@example.test", generatedAt: FIXED_NOW },
      );
    } catch (error) {
      caughtError = error instanceof Error ? error : null;
    }
    expect(caughtError).toBeInstanceOf(InvalidValueIndicatorsOptionsError);
    expect(caughtError?.message).not.toContain("secret-student@example.test");
  });

  it("suppresses groups with fewer than 5 distinct students even if they have many proposals", () => {
    const base = new Date("2027-02-01T08:00:00.000Z");
    const contexts: ValueIndicatorContextRow[] = [];
    const drafts: ValueIndicatorDraftRow[] = [];
    const versions: ValueIndicatorVersionRow[] = [];

    // Only 4 distinct students, each creating 2 destinations (8 proposals total):
    // MUST still be suppressed because distinct students = 4 < 5.
    for (let i = 1; i <= 4; i += 1) {
      const userId = `small-group-student-${i}`;
      contexts.push({
        userId,
        institutionId: INST_SUPPRESSED,
        degreeId: DEGREE_SUPPRESSED,
        academicYear: "2026-27",
      });
      for (const dest of [DEST_1, DEST_2]) {
        const draftId = `draft-${userId}-${dest}`;
        drafts.push({
          id: draftId,
          userId,
          originInstitutionId: INST_SUPPRESSED,
          destinationInstitutionId: dest,
          academicYear: "2026-27",
          createdAt: base,
        });
        versions.push({
          userId,
          draftId,
          originInstitutionId: INST_SUPPRESSED,
          destinationInstitutionId: dest,
          versionNumber: 1,
          academicYear: "2026-27",
          doubts: [{ id: "d1", resolved: false }],
          createdAt: new Date(base.getTime() + 3_600_000),
        });
      }
    }

    const report = aggregateValueIndicators(
      { contexts, drafts, versions },
      { generatedAt: FIXED_NOW },
    );

    expect(report.publishedGroupsCount).toBe(0);
    expect(report.groups).toEqual([]);
    expect(report).toStrictEqual(aggregateValueIndicators(cohort(0), fixed));

    const serialized = JSON.stringify(report);
    // Must not reveal which institution or degree was suppressed.
    expect(serialized).not.toContain(INST_SUPPRESSED);
    expect(serialized).not.toContain(DEGREE_SUPPRESSED);
  });

  it("reveals only the group band at 4 to 5 and nothing more at 5 to 6", () => {
    const empty = aggregateValueIndicators(cohort(0), fixed);
    expect(aggregateValueIndicators(cohort(4), fixed)).toStrictEqual(empty);
    const five = aggregateValueIndicators(cohort(5), {
      ...fixed,
      minGroupSize: 5,
    });
    expect(five).toStrictEqual({
      ...empty,
      publishedGroupsCount: 1,
      groups: [
        {
          institutionId: INST_PUBLIC,
          degreeId: DEGREE_PUBLIC,
          academicYear: "2026-27",
          studentCountBand: "5-9",
          draftToFirstVersionHours: null,
          versionsPerProposal: null,
          openDoubtsFirstVersion: null,
          openDoubtsFinalVersion: null,
          openDoubtsAcrossAllVersions: null,
          doubtsClosedBeforeFinal: null,
          returnedWithChanges: {
            status: "unavailable_until_external_fact_or_i5",
            count: null,
          },
        },
      ],
    });
    expect(aggregateValueIndicators(cohort(6, 5), fixed)).toStrictEqual(five);
    expect(aggregateValueIndicators(cohort(6), fixed)).toStrictEqual(five);
    expect(
      aggregateValueIndicators(cohort(9, 9, [DEST_1, DEST_2]), fixed),
    ).toStrictEqual(five);
  });

  it("counts distinct contributors per metric even with multiple proposals per student", () => {
    const sparse = aggregateValueIndicators(cohort(10, 0), fixed);
    expect(sparse.groups[0]).toMatchObject({
      studentCountBand: "10+",
      versionsPerProposal: { medianBand: "<3" },
      draftToFirstVersionHours: null,
      openDoubtsFirstVersion: null,
      openDoubtsFinalVersion: null,
      openDoubtsAcrossAllVersions: null,
      doubtsClosedBeforeFinal: null,
    });
    for (const n of [1, 4, 5, 6, 9]) {
      expect(
        aggregateValueIndicators(cohort(10, n, [DEST_1, DEST_2]), fixed),
      ).toStrictEqual(sparse);
    }
  });

  it("exposes bands only at ten, without exact means, counts, maxima or tail quantiles", () => {
    const ten = aggregateValueIndicators(cohort(10), fixed);
    expect(ten.groups[0]).toStrictEqual({
      institutionId: INST_PUBLIC,
      degreeId: DEGREE_PUBLIC,
      academicYear: "2026-27",
      studentCountBand: "10+",
      draftToFirstVersionHours: { medianHoursBand: "<24" },
      versionsPerProposal: { medianBand: "<3" },
      openDoubtsFirstVersion: { meanPerProposalBand: "<3" },
      openDoubtsFinalVersion: { meanPerProposalBand: "<3" },
      openDoubtsAcrossAllVersions: { meanPerVersionBand: "<3" },
      doubtsClosedBeforeFinal: { closureRateBand: "50-<80%" },
      returnedWithChanges: {
        status: "unavailable_until_external_fact_or_i5",
        count: null,
      },
    });
    const input = cohort(11);
    const outlier = input.drafts.at(-1);
    if (!outlier) throw new Error("Missing draft");
    outlier.createdAt = new Date("2020-01-01");
    expect(aggregateValueIndicators(input, fixed)).toStrictEqual(ten);
  });

  it("uses coarse bands even when all ten proposals have identical values", () => {
    const input = cohort(10);
    for (const draft of input.drafts) {
      draft.createdAt = new Date(FIXED_NOW.getTime() - 24 * 3_600_000);
    }
    for (const row of input.versions) {
      row.doubts = Array.from(
        { length: row.versionNumber === 1 ? 6 : 1 },
        (_, i) => ({
          id: `doubt-${i}`,
          resolved: false,
        }),
      );
    }
    expect(aggregateValueIndicators(input, fixed).groups[0]).toMatchObject({
      draftToFirstVersionHours: { medianHoursBand: "24-<168" },
      openDoubtsFirstVersion: { meanPerProposalBand: "6+" },
      openDoubtsAcrossAllVersions: { meanPerVersionBand: "3-<6" },
      doubtsClosedBeforeFinal: { closureRateBand: "80%+" },
    });
  });

  it("keeps a smaller later year from changing the first year's report", () => {
    const input = cohort(10);
    const before = aggregateValueIndicators(input, fixed);
    for (const version of input.versions.slice(0, 8)) {
      input.versions.push({
        ...version,
        academicYear: "2027-28",
        versionNumber: version.versionNumber + 2,
      });
    }
    expect(aggregateValueIndicators(input, fixed)).toStrictEqual(before);
    for (const academicYear of ["2026-27", "2027-28"]) {
      expect(
        aggregateValueIndicators(input, { ...fixed, academicYear }).groups,
      ).toStrictEqual(
        before.groups.filter((group) => group.academicYear === academicYear),
      );
    }
  });

  it("does not migrate the original draft time to a different snapshot year", () => {
    const input = cohort(10);
    const before = aggregateValueIndicators(input, fixed);
    for (const draft of input.drafts) draft.academicYear = "2027-28";
    for (const version of input.versions.slice()) {
      input.versions.push({
        ...version,
        academicYear: "2027-28",
        versionNumber: version.versionNumber + 2,
      });
    }
    const after = aggregateValueIndicators(input, fixed);
    expect(after.groups[0]).toStrictEqual(before.groups[0]);
    expect(after.groups[1]?.draftToFirstVersionHours).toBeNull();
  });

  it("chooses bands from elapsed times before rounding", () => {
    const input = cohort(10);
    for (const version of input.versions) {
      version.createdAt = new Date(FIXED_NOW.getTime() + 86_399_000);
    }
    expect(
      aggregateValueIndicators(input, fixed).groups[0]
        ?.draftToFirstVersionHours,
    ).toEqual({ medianHoursBand: "<24" });
  });

  it.each([null, "secret@example.test"])(
    "excludes malformed snapshot year %s even without a filter",
    (year) => {
      const input = cohort(10);
      for (const version of input.versions) {
        version.academicYear = year;
      }
      expect(aggregateValueIndicators(input, fixed)).toStrictEqual(
        aggregateValueIndicators(cohort(0), fixed),
      );
    },
  );

  it("protects the first, final, all-version and closure samples independently", () => {
    const input = cohort(10);
    for (const row of input.versions) {
      if (row.userId === "student-0" && row.versionNumber === 1)
        row.doubts = [];
    }
    expect(aggregateValueIndicators(input, fixed).groups[0]).toMatchObject({
      openDoubtsFirstVersion: null,
      openDoubtsFinalVersion: { meanPerProposalBand: "<3" },
      openDoubtsAcrossAllVersions: { meanPerVersionBand: "<3" },
      doubtsClosedBeforeFinal: null,
    });
    for (const row of input.versions) {
      if (row.versionNumber === 1)
        row.doubts = [{ id: "open", resolved: false }];
      if (row.userId === "student-0" && row.versionNumber === 2)
        row.doubts = [];
    }
    expect(aggregateValueIndicators(input, fixed).groups[0]).toMatchObject({
      openDoubtsFirstVersion: { meanPerProposalBand: "<3" },
      openDoubtsFinalVersion: null,
      openDoubtsAcrossAllVersions: { meanPerVersionBand: "<3" },
      doubtsClosedBeforeFinal: null,
    });
  });

  it("never leaks emails, userIds, draftIds, destinationIds, titles, notes or doubt texts into serialized JSON", () => {
    const base = new Date("2027-02-01T08:00:00.000Z");
    const contexts: ValueIndicatorContextRow[] = [];
    const drafts: ValueIndicatorDraftRow[] = [];
    const versions: ValueIndicatorVersionRow[] = [];

    const forbiddenStrings: string[] = [
      DEST_1,
      INST_SUPPRESSED,
      DEGREE_SUPPRESSED,
    ];

    for (let i = 1; i <= 5; i += 1) {
      const userId = `usr-private-person-${i}`;
      const email = `fictitious.student.${i}@example.test`;
      const draftId = `draft-secret-${i}`;
      const title = `Mi propuesta privada secreta ${i}`;
      const note = `Nota privada confidencial ${i}`;
      const doubtText = `Duda personal con nombre ficticio ${i}`;
      const doubtId = `doubt-secret-id-${i}`;

      forbiddenStrings.push(
        userId,
        email,
        draftId,
        title,
        note,
        doubtText,
        doubtId,
      );

      // Simulate extra unexpected properties attached to raw objects to ensure
      // the aggregator copies only explicit aggregate metrics.
      contexts.push({
        userId,
        institutionId: INST_PUBLIC,
        degreeId: DEGREE_PUBLIC,
        academicYear: "2026-27",
        email,
      } as ValueIndicatorContextRow);

      drafts.push({
        id: draftId,
        userId,
        originInstitutionId: INST_PUBLIC,
        destinationInstitutionId: DEST_1,
        academicYear: "2026-27",
        createdAt: base,
        title,
        notes: note,
      } as ValueIndicatorDraftRow);

      versions.push({
        userId,
        draftId,
        originInstitutionId: INST_PUBLIC,
        destinationInstitutionId: DEST_1,
        versionNumber: 1,
        academicYear: "2026-27",
        doubts: [
          {
            id: doubtId,
            resolved: false,
            text: doubtText,
          } as ValueIndicatorVersionRow["doubts"][number],
        ],
        createdAt: new Date(base.getTime() + i * 3_600_000),
      });
    }

    // Add 2 students in a suppressed group whose identifiers must also stay hidden.
    for (let i = 1; i <= 2; i += 1) {
      const userId = `suppressed-user-${i}`;
      forbiddenStrings.push(userId);
      contexts.push({
        userId,
        institutionId: INST_SUPPRESSED,
        degreeId: DEGREE_SUPPRESSED,
        academicYear: "2027-28",
      });
      versions.push({
        userId,
        draftId: null,
        originInstitutionId: INST_SUPPRESSED,
        destinationInstitutionId: DEST_1,
        versionNumber: 1,
        academicYear: "2027-28",
        doubts: [],
        createdAt: new Date(base.getTime() + 7_200_000),
      });
    }

    const report = aggregateValueIndicators(
      { contexts, drafts, versions },
      { generatedAt: FIXED_NOW },
    );

    expect(report.publishedGroupsCount).toBe(1);
    const visibleOnly = {
      contexts: contexts.slice(0, 5),
      drafts,
      versions: versions.slice(0, 5),
    };
    for (const academicYear of [null, "2026-27", "2027-28"]) {
      const options = { ...fixed, academicYear };
      expect(
        aggregateValueIndicators({ contexts, drafts, versions }, options),
      ).toStrictEqual(aggregateValueIndicators(visibleOnly, options));
    }

    const serialized = JSON.stringify(report);
    for (const secret of forbiddenStrings) {
      expect(serialized).not.toContain(secret);
    }
    expect(serialized).not.toMatch(/@/);
    expect(serialized).not.toContain("2027-28");
  });
});
