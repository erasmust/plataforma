/** Fixed D40 thresholds. A caller-selected threshold would reveal group sizes. */
export const MIN_VALUE_INDICATORS_GROUP_SIZE = 5 as const;
export const MAX_VALUE_INDICATORS_GROUP_SIZE = MIN_VALUE_INDICATORS_GROUP_SIZE;
export const MIN_VALUE_INDICATORS_CONTRIBUTORS = 10 as const;

export class InvalidValueIndicatorsOptionsError extends Error {
  override name = "InvalidValueIndicatorsOptionsError";
}

export type ValueIndicatorsReportOptions = {
  /** Optional filter for one academic year (`AAAA-AA` with consecutive years). */
  academicYear?: string | null;
  /** Only the fixed threshold (5) or the default is accepted. */
  minGroupSize?: number | null;
  /** Optional fixed timestamp for deterministic tests. */
  generatedAt?: Date;
};

export type ResolvedValueIndicatorsOptions = {
  academicYear: string | null;
  minGroupSize: typeof MIN_VALUE_INDICATORS_GROUP_SIZE;
  generatedAt: Date;
};

/** Minimal, PII-free projection of a student's academic context row. */
export type ValueIndicatorContextRow = {
  userId: string;
  institutionId: string;
  degreeId: string;
  academicYear: string | null;
};

/** Minimal projection of a proposal draft row (never includes title, blocks or doubt text). */
export type ValueIndicatorDraftRow = {
  id: string;
  userId: string;
  originInstitutionId: string;
  destinationInstitutionId: string;
  academicYear: string | null;
  createdAt: Date;
};

/** Minimal state of one doubt inside a proposal version snapshot (never includes free text). */
export type ValueIndicatorDoubtState = {
  id: string;
  resolved: boolean;
};

/** Minimal projection of a saved proposal version row (never includes titles, blocks or quotes). */
export type ValueIndicatorVersionRow = {
  userId: string;
  draftId: string | null;
  originInstitutionId: string;
  destinationInstitutionId: string;
  versionNumber: number;
  academicYear: string | null;
  doubts: readonly ValueIndicatorDoubtState[];
  createdAt: Date;
};

export type ValueIndicatorsAggregationInput = {
  contexts: readonly ValueIndicatorContextRow[];
  drafts: readonly ValueIndicatorDraftRow[];
  versions: readonly ValueIndicatorVersionRow[];
};

/**
 * Aggregated elapsed time (in hours, deterministically rounded to 2 decimals)
 * from the original draft creation to the first saved proposal version.
 *
 * Proposals whose original draft was deleted (so only immutable versions remain)
 * are counted in `omittedWithoutDraftCount` and omitted from the duration sample
 * without failing.
 */
export type DraftToFirstVersionHoursStats = {
  sampleCount: number;
  omittedWithoutDraftCount: number;
  medianHours: number | null;
  p90Hours: number | null;
  meanHours: number | null;
};

export type VersionsPerProposalStats = {
  proposalCount: number;
  totalVersions: number;
  mean: number;
  median: number;
  max: number;
};

type CountBand = "<3" | "3-<6" | "6+";

/**
 * Per PLAN.md (I2-13), returned proposals with changes are only measured once
 * declared as an external fact or when coordination review exists in I5.
 */
export type ReturnedWithChangesIndicator = {
  status: "unavailable_until_external_fact_or_i5";
  count: null;
};

export type ValueIndicatorsGroup = {
  institutionId: string;
  degreeId: string;
  academicYear: string | null;
  studentCountBand: "5-9" | "10+";
  draftToFirstVersionHours: {
    medianHoursBand: "<24" | "24-<168" | "168+";
  } | null;
  versionsPerProposal: { medianBand: CountBand } | null;
  openDoubtsFirstVersion: { meanPerProposalBand: CountBand } | null;
  openDoubtsFinalVersion: { meanPerProposalBand: CountBand } | null;
  openDoubtsAcrossAllVersions: { meanPerVersionBand: CountBand } | null;
  doubtsClosedBeforeFinal: {
    closureRateBand: "<50%" | "50-<80%" | "80%+";
  } | null;
  returnedWithChanges: ReturnedWithChangesIndicator;
};

export type ValueIndicatorsReport = {
  schemaVersion: 2;
  generatedAt: string;
  academicYearFilter: string | null;
  minGroupSize: typeof MIN_VALUE_INDICATORS_GROUP_SIZE;
  publishedGroupsCount: number;
  groups: ValueIndicatorsGroup[];
};
