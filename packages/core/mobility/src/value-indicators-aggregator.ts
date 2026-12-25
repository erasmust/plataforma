import {
  resolveValueIndicatorsOptions,
  valueIndicatorsAcademicYearSchema,
} from "./value-indicators-options.ts";
import {
  computeMedian,
  roundTwoDecimals,
  summarizeDraftToFirstVersionHours,
  summarizeVersionsPerProposal,
} from "./value-indicators-stats.ts";
import {
  MIN_VALUE_INDICATORS_CONTRIBUTORS,
  MIN_VALUE_INDICATORS_GROUP_SIZE,
  type ReturnedWithChangesIndicator,
  type ValueIndicatorContextRow,
  type ValueIndicatorDoubtState,
  type ValueIndicatorDraftRow,
  type ValueIndicatorsAggregationInput,
  type ValueIndicatorsGroup,
  type ValueIndicatorsReport,
  type ValueIndicatorsReportOptions,
  type ValueIndicatorVersionRow,
} from "./value-indicators-types.ts";

const MS_PER_HOUR = 3_600_000;

const UNAVAILABLE_RETURNED_WITH_CHANGES: ReturnedWithChangesIndicator = {
  status: "unavailable_until_external_fact_or_i5",
  count: null,
};

type GroupAccumulator = {
  institutionId: string;
  degreeId: string;
  academicYear: string | null;
  studentIds: Set<string>;
  durationStudents: Set<string>;
  firstOpenStudents: Set<string>;
  finalOpenStudents: Set<string>;
  anyOpenStudents: Set<string>;
  closingStudents: Set<string>;
  proposalCount: number;
  draftToFirstVersionHours: number[];
  omittedWithoutDraftCount: number;
  versionCounts: number[];
  totalVersions: number;
  openDoubtsFirstVersionTotal: number;
  openDoubtsFinalVersionTotal: number;
  openDoubtsAllVersionsTotal: number;
  doubtsClosedBeforeFinalTotal: number;
};

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function collectOpenDoubtIds(
  doubts: readonly ValueIndicatorDoubtState[],
): Set<string> {
  const openIds = new Set<string>();
  for (const doubt of doubts) {
    if (
      !doubt.resolved &&
      typeof doubt.id === "string" &&
      doubt.id.length > 0
    ) {
      openIds.add(doubt.id);
    }
  }
  return openIds;
}

// Keep each year's history independent even for the same destination.
// A later snapshot in a suppressed year cannot move earlier contributions.
function proposalScope(row: ValueIndicatorDraftRow | ValueIndicatorVersionRow) {
  return JSON.stringify([
    row.userId,
    row.originInstitutionId,
    row.destinationInstitutionId,
    row.academicYear,
  ]);
}

function resolveMatchingDraft(
  firstVersion: ValueIndicatorVersionRow,
  draftById: ReadonlyMap<string, ValueIndicatorDraftRow>,
  firstByDraft: ReadonlyMap<string, ValueIndicatorVersionRow>,
): ValueIndicatorDraftRow | null {
  // The draft's year can change. Its creation time only belongs to the
  // earliest snapshot referencing that same draft, never to a later year.
  const { draftId } = firstVersion;
  if (!draftId || firstByDraft.get(draftId) !== firstVersion) return null;
  const draft = draftById.get(draftId);
  return draft &&
    draft.userId === firstVersion.userId &&
    draft.originInstitutionId === firstVersion.originInstitutionId &&
    draft.destinationInstitutionId === firstVersion.destinationInstitutionId
    ? draft
    : null;
}

/** Internal D17 calculations. Only the D40 projection is exported from @ea/mobility. */
export function* calculateIndicatorGroups(
  input: ValueIndicatorsAggregationInput,
  academicYearFilter: string | null,
) {
  const contextByUser = new Map<string, ValueIndicatorContextRow>();
  for (const context of input.contexts) {
    contextByUser.set(context.userId, context);
  }

  const draftById = new Map<string, ValueIndicatorDraftRow>();
  const firstByDraft = new Map<string, ValueIndicatorVersionRow>();
  for (const draft of input.drafts) {
    draftById.set(draft.id, draft);
  }

  const versionsByProposal = new Map<string, ValueIndicatorVersionRow[]>();
  for (const version of input.versions) {
    if (version.draftId) {
      const prior = firstByDraft.get(version.draftId);
      if (!prior || version.versionNumber < prior.versionNumber)
        firstByDraft.set(version.draftId, version);
    }
    const key = proposalScope(version);
    const existing = versionsByProposal.get(key);
    if (existing) {
      existing.push(version);
    } else {
      versionsByProposal.set(key, [version]);
    }
  }

  const groupsByKey = new Map<string, GroupAccumulator>();

  for (const proposalVersions of versionsByProposal.values()) {
    const sortedVersions = [...proposalVersions].sort(
      (a, b) =>
        a.versionNumber - b.versionNumber ||
        a.createdAt.getTime() - b.createdAt.getTime(),
    );
    const firstVersion = sortedVersions[0];
    const finalVersion = sortedVersions[sortedVersions.length - 1];
    if (!firstVersion || !finalVersion) continue;

    const context = contextByUser.get(firstVersion.userId);
    if (
      !context ||
      context.institutionId !== firstVersion.originInstitutionId
    ) {
      continue;
    }

    const matchingDraft = resolveMatchingDraft(
      firstVersion,
      draftById,
      firstByDraft,
    );

    const academicYear = firstVersion.academicYear;

    if (
      (academicYearFilter !== null && academicYear !== academicYearFilter) ||
      !academicYear ||
      valueIndicatorsAcademicYearSchema.safeParse(academicYear).data !==
        academicYear
    ) {
      continue;
    }

    const groupKey = `${context.institutionId}\0${context.degreeId}\0${academicYear ?? ""}`;
    let acc = groupsByKey.get(groupKey);
    if (!acc) {
      acc = {
        institutionId: context.institutionId,
        degreeId: context.degreeId,
        academicYear,
        studentIds: new Set<string>(),
        durationStudents: new Set<string>(),
        firstOpenStudents: new Set<string>(),
        finalOpenStudents: new Set<string>(),
        anyOpenStudents: new Set<string>(),
        closingStudents: new Set<string>(),
        proposalCount: 0,
        draftToFirstVersionHours: [],
        omittedWithoutDraftCount: 0,
        versionCounts: [],
        totalVersions: 0,
        openDoubtsFirstVersionTotal: 0,
        openDoubtsFinalVersionTotal: 0,
        openDoubtsAllVersionsTotal: 0,
        doubtsClosedBeforeFinalTotal: 0,
      };
      groupsByKey.set(groupKey, acc);
    }

    acc.studentIds.add(firstVersion.userId);
    acc.proposalCount += 1;
    acc.versionCounts.push(sortedVersions.length);
    acc.totalVersions += sortedVersions.length;

    if (
      matchingDraft &&
      firstVersion.createdAt.getTime() >= matchingDraft.createdAt.getTime()
    ) {
      const elapsedHours =
        (firstVersion.createdAt.getTime() - matchingDraft.createdAt.getTime()) /
        MS_PER_HOUR;
      acc.draftToFirstVersionHours.push(elapsedHours);
      acc.durationStudents.add(firstVersion.userId);
    } else {
      acc.omittedWithoutDraftCount += 1;
    }

    const firstOpenIds = collectOpenDoubtIds(firstVersion.doubts);
    const finalOpenIds = collectOpenDoubtIds(finalVersion.doubts);

    acc.openDoubtsFirstVersionTotal += firstOpenIds.size;
    acc.openDoubtsFinalVersionTotal += finalOpenIds.size;

    // A student with no open doubts cannot shield another student's contribution.
    if (firstOpenIds.size > 0) acc.firstOpenStudents.add(firstVersion.userId);
    if (finalOpenIds.size > 0) acc.finalOpenStudents.add(firstVersion.userId);
    for (const version of sortedVersions) {
      const openCount = collectOpenDoubtIds(version.doubts).size;
      acc.openDoubtsAllVersionsTotal += openCount;
      if (openCount > 0) acc.anyOpenStudents.add(firstVersion.userId);
    }

    let closedCount = 0;
    for (const openId of firstOpenIds) {
      if (!finalOpenIds.has(openId)) {
        closedCount += 1;
      }
    }
    acc.doubtsClosedBeforeFinalTotal += closedCount;
    if (closedCount > 0) acc.closingStudents.add(firstVersion.userId);
  }

  for (const acc of groupsByKey.values()) {
    if (acc.studentIds.size < MIN_VALUE_INDICATORS_GROUP_SIZE) continue;

    const closureRate =
      acc.openDoubtsFirstVersionTotal > 0
        ? roundTwoDecimals(
            acc.doubtsClosedBeforeFinalTotal / acc.openDoubtsFirstVersionTotal,
          )
        : null;

    yield {
      // D17 rounds for its internal summary. D40 must classify raw values.
      medianHours: acc.draftToFirstVersionHours.length
        ? computeMedian(acc.draftToFirstVersionHours.toSorted((a, b) => a - b))
        : null,
      contributors: {
        duration: acc.durationStudents.size,
        firstOpen: acc.firstOpenStudents.size,
        finalOpen: acc.finalOpenStudents.size,
        anyOpen: acc.anyOpenStudents.size,
        closed: acc.closingStudents.size,
      },
      institutionId: acc.institutionId,
      degreeId: acc.degreeId,
      academicYear: acc.academicYear,
      studentCount: acc.studentIds.size,
      proposalCount: acc.proposalCount,
      draftToFirstVersionHours: summarizeDraftToFirstVersionHours(
        acc.draftToFirstVersionHours,
        acc.omittedWithoutDraftCount,
      ),
      versionsPerProposal: summarizeVersionsPerProposal(acc.versionCounts),
      openDoubtsFirstVersion: {
        total: acc.openDoubtsFirstVersionTotal,
        meanPerProposal: roundTwoDecimals(
          acc.openDoubtsFirstVersionTotal / acc.proposalCount,
        ),
      },
      openDoubtsFinalVersion: {
        total: acc.openDoubtsFinalVersionTotal,
        meanPerProposal: roundTwoDecimals(
          acc.openDoubtsFinalVersionTotal / acc.proposalCount,
        ),
      },
      openDoubtsAcrossAllVersions: {
        total: acc.openDoubtsAllVersionsTotal,
        meanPerVersion: roundTwoDecimals(
          acc.openDoubtsAllVersionsTotal / acc.totalVersions,
        ),
      },
      doubtsClosedBeforeFinal: {
        total: acc.doubtsClosedBeforeFinalTotal,
        closureRate,
      },
    };
  }
}

function countBand(value: number) {
  if (value < 3) return "<3";
  if (value < 6) return "3-<6";
  return "6+";
}

/**
 * D40, internal use only. Filtering selects whole groups, never a new denominator.
 * Bands limit differencing but threshold crossings remain observable on live data.
 */
export function aggregateValueIndicators(
  input: ValueIndicatorsAggregationInput,
  options: ValueIndicatorsReportOptions = {},
): ValueIndicatorsReport {
  const resolved = resolveValueIndicatorsOptions(options);
  const publishedGroups: ValueIndicatorsGroup[] = [];
  const minimum = MIN_VALUE_INDICATORS_CONTRIBUTORS;
  for (const group of calculateIndicatorGroups(input, resolved.academicYear)) {
    const { contributors, studentCount } = group;
    const hours = group.medianHours;
    const rate =
      group.openDoubtsFirstVersion.total > 0
        ? group.doubtsClosedBeforeFinal.total /
          group.openDoubtsFirstVersion.total
        : null;
    publishedGroups.push({
      institutionId: group.institutionId,
      degreeId: group.degreeId,
      academicYear: group.academicYear,
      studentCountBand: studentCount < minimum ? "5-9" : "10+",
      draftToFirstVersionHours:
        contributors.duration >= minimum && hours !== null
          ? {
              medianHoursBand:
                hours < 24 ? "<24" : hours < 168 ? "24-<168" : "168+",
            }
          : null,
      versionsPerProposal:
        studentCount >= minimum
          ? { medianBand: countBand(group.versionsPerProposal.median) }
          : null,
      openDoubtsFirstVersion:
        contributors.firstOpen >= minimum
          ? {
              meanPerProposalBand: countBand(
                group.openDoubtsFirstVersion.total / group.proposalCount,
              ),
            }
          : null,
      openDoubtsFinalVersion:
        contributors.finalOpen >= minimum
          ? {
              meanPerProposalBand: countBand(
                group.openDoubtsFinalVersion.total / group.proposalCount,
              ),
            }
          : null,
      openDoubtsAcrossAllVersions:
        contributors.anyOpen >= minimum
          ? {
              meanPerVersionBand: countBand(
                group.openDoubtsAcrossAllVersions.total /
                  group.versionsPerProposal.totalVersions,
              ),
            }
          : null,
      doubtsClosedBeforeFinal:
        contributors.closed >= minimum && rate !== null
          ? {
              closureRateBand:
                rate < 0.5 ? "<50%" : rate < 0.8 ? "50-<80%" : "80%+",
            }
          : null,
      returnedWithChanges: { ...UNAVAILABLE_RETURNED_WITH_CHANGES },
    });
  }

  publishedGroups.sort(
    (a, b) =>
      compareAscii(a.institutionId, b.institutionId) ||
      compareAscii(a.degreeId, b.degreeId) ||
      compareAscii(a.academicYear ?? "", b.academicYear ?? ""),
  );

  return {
    schemaVersion: 2,
    generatedAt: resolved.generatedAt.toISOString(),
    academicYearFilter: resolved.academicYear,
    minGroupSize: resolved.minGroupSize,
    publishedGroupsCount: publishedGroups.length,
    groups: publishedGroups,
  };
}
