import type { FileStore } from "@ea/files";
import {
  UAM_CONNECTOR_ID,
  UAM_EPS_OFFER_CONNECTOR_ID,
  URJC_CONNECTOR_ID,
} from "@ea/sources";
import {
  DESTINATION_CONNECTORS,
  type DestinationSourceSyncTarget,
  destinationGuides,
  isDestinationConnector,
  isDestinationTarget,
} from "./destination-sync.ts";
import type { LogFields, Logger } from "./log.ts";
import {
  type BatchEnqueueCounts,
  defaultSleep,
  type EnqueueGuideOutcome,
  enqueueBatchGuides,
  failPilotBatch,
  type GuideInspection,
  type GuideRecheck,
  inspectBatchGuides,
  type ManifestGuideRef,
  type PilotBatchDependencies,
  type ResolvedInstitution,
  resolveInstitutionByDomain,
  summarizeEnqueueCounts,
  type ValidatedDatabaseEnv,
  validateBatchDatabaseUrl,
} from "./pilot-batch-core.ts";
import {
  parseUamOfferSyncTarget,
  type SyncedUamOfferSourceTarget,
  syncUamEpsOfferTarget,
  type UamOfferSourceSyncTarget,
  type UamOfferVerificationManifest,
  verifyUamEpsOfferTarget,
} from "./uam-offer-sync.ts";
import {
  type BatchVerificationManifest,
  buildUamVerificationManifest,
  discoverValidatedUamGuides,
  resolveUamInstitution,
  UAM_BATCH_SPEC,
} from "./uam-pilot-batch.ts";
import {
  buildUrjcVerificationManifest,
  discoverValidatedUrjcGuides,
  resolveUrjcInstitution,
  URJC_BATCH_SPEC,
  type UrjcBatchVerificationManifest,
} from "./urjc-pilot-batch.ts";

export type UamSourceSyncTarget = {
  connector: typeof UAM_CONNECTOR_ID;
  academicYear: string;
  centreCode: string;
  planCode: string;
  institutionId?: string;
  expectedCount?: number;
  maxNewFetchesPerRun: number;
  recheckAfterDays?: number;
  retryFailed: boolean;
  retryUnavailable: boolean;
};

export type UrjcSourceSyncTarget = {
  connector: typeof URJC_CONNECTOR_ID;
  academicYear: string;
  planCode: string;
  institutionId?: string;
  expectedCount?: number;
  maxNewFetchesPerRun: number;
  recheckAfterDays?: number;
  retryFailed: boolean;
  retryUnavailable: boolean;
};

export type SourceSyncTarget =
  | UamSourceSyncTarget
  | UrjcSourceSyncTarget
  | UamOfferSourceSyncTarget
  | DestinationSourceSyncTarget;

const UAM_SYNC_ALLOWED_KEYS = new Set([
  "connector",
  "academicYear",
  "centreCode",
  "planCode",
  "institutionId",
  "expectedCount",
  "maxNewFetchesPerRun",
  "recheckAfterDays",
  "retryFailed",
  "retryUnavailable",
]);

const URJC_SYNC_ALLOWED_KEYS = new Set([
  "connector",
  "academicYear",
  "planCode",
  "institutionId",
  "expectedCount",
  "maxNewFetchesPerRun",
  "recheckAfterDays",
  "retryFailed",
  "retryUnavailable",
]);

const DESTINATION_SYNC_ALLOWED_KEYS = new Set([
  "connector",
  "academicYear",
  "institutionId",
  "courses",
  "maxNewFetchesPerRun",
  "recheckAfterDays",
  "retryFailed",
  "retryUnavailable",
]);

const SYNC_YEAR_RANGE_RE = /^(\d{4})-(\d{2})$/;
const SYNC_YEAR_SINGLE_RE = /^(\d{4})$/;
const SYNC_CODE_RE = /^\d{1,10}$/;
const SYNC_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Default per-run fetch cap for URJC PDFs (`FU-01`: 1 req/10 s with session
 * bootstrap + PDF POST ≈ 20–24 s/guide). 15 guides take ~6 min, leaving ample
 * headroom inside both the 1800 s worker timeout (even coexisting with a full
 * 40-guide UAM run) and the 600 s post-deploy smoke poll.
 */
export const DEFAULT_URJC_MAX_NEW_FETCHES_PER_RUN = 15;
export const MAX_URJC_FETCHES_PER_RUN = 40;

/**
 * Guides read again per target and run. The rest wait for the next night, so a
 * deployment does not have to wait for every guide to be read again.
 */
export const MAX_RECHECKS_PER_RUN = 5;

function guideRecheck(
  days: number | undefined,
  now: number,
): GuideRecheck | undefined {
  if (days === undefined) return undefined;
  return {
    before: new Date(now - days * 24 * 60 * 60 * 1000),
    maxPerRun: MAX_RECHECKS_PER_RUN,
  };
}

function validateCommonSyncFields(obj: Record<string, unknown>): {
  institutionId?: string;
  expectedCount?: number;
  recheckAfterDays?: number;
  retryFailed: boolean;
  retryUnavailable: boolean;
} {
  let institutionId: string | undefined;
  if (obj.institutionId !== undefined) {
    if (
      typeof obj.institutionId !== "string" ||
      !SYNC_UUID_RE.test(obj.institutionId.trim())
    ) {
      failPilotBatch(
        "institutionId in SOURCE_SYNC_TARGETS must be a valid UUID",
      );
    }
    institutionId = obj.institutionId.trim().toLowerCase();
  }

  let expectedCount: number | undefined;
  if (obj.expectedCount !== undefined) {
    if (
      typeof obj.expectedCount !== "number" ||
      !Number.isInteger(obj.expectedCount) ||
      obj.expectedCount < 1 ||
      obj.expectedCount > 500
    ) {
      failPilotBatch(
        "expectedCount in SOURCE_SYNC_TARGETS must be an integer 1..500",
      );
    }
    expectedCount = obj.expectedCount;
  }

  const recheckAfterDays = obj.recheckAfterDays;
  if (
    recheckAfterDays !== undefined &&
    (typeof recheckAfterDays !== "number" ||
      !Number.isInteger(recheckAfterDays) ||
      recheckAfterDays < 7 ||
      recheckAfterDays > 365)
  ) {
    failPilotBatch(
      "recheckAfterDays in SOURCE_SYNC_TARGETS must be an integer 7..365",
    );
  }

  const retryFailed =
    obj.retryFailed === undefined ? true : Boolean(obj.retryFailed);
  const retryUnavailable =
    obj.retryUnavailable === undefined ? false : Boolean(obj.retryUnavailable);
  if (retryUnavailable && !retryFailed) {
    failPilotBatch(
      "retryUnavailable requires retryFailed in SOURCE_SYNC_TARGETS",
    );
  }

  return {
    institutionId,
    expectedCount,
    ...(recheckAfterDays === undefined ? {} : { recheckAfterDays }),
    retryFailed,
    retryUnavailable,
  };
}

function parseSyncAcademicYear(raw: unknown, allowSingleYear: boolean): string {
  const academicYear = typeof raw === "string" ? raw.trim() : "";
  const range = SYNC_YEAR_RANGE_RE.exec(academicYear);
  if (range?.[1] && range[2]) {
    const start = Number.parseInt(range[1], 10);
    const end = Number.parseInt(range[2], 10);
    if (start < 2000 || start > 2100 || (start + 1) % 100 !== end) {
      failPilotBatch("Invalid academicYear in SOURCE_SYNC_TARGETS");
    }
    return academicYear;
  }
  if (allowSingleYear) {
    const single = SYNC_YEAR_SINGLE_RE.exec(academicYear);
    if (single?.[1]) {
      const start = Number.parseInt(single[1], 10);
      if (start < 2000 || start > 2100) {
        failPilotBatch("Invalid academicYear in SOURCE_SYNC_TARGETS");
      }
      return academicYear;
    }
  }
  failPilotBatch("Invalid academicYear in SOURCE_SYNC_TARGETS");
}

function parseDestinationSyncTarget(
  connector: DestinationSourceSyncTarget["connector"],
  obj: Record<string, unknown>,
): DestinationSourceSyncTarget {
  for (const key of Object.keys(obj)) {
    if (!DESTINATION_SYNC_ALLOWED_KEYS.has(key)) {
      failPilotBatch(`Unsupported key "${key}" in SOURCE_SYNC_TARGETS`);
    }
  }
  const { courses } = obj;
  if (!courses || typeof courses !== "object" || Array.isArray(courses)) {
    failPilotBatch("courses in SOURCE_SYNC_TARGETS must be a JSON object");
  }
  const { maxFetchesPerRun } = DESTINATION_CONNECTORS[connector];
  const maxNewFetchesPerRun = obj.maxNewFetchesPerRun ?? maxFetchesPerRun;
  if (
    typeof maxNewFetchesPerRun !== "number" ||
    !Number.isInteger(maxNewFetchesPerRun) ||
    maxNewFetchesPerRun < 1 ||
    maxNewFetchesPerRun > maxFetchesPerRun
  ) {
    failPilotBatch(
      `maxNewFetchesPerRun for ${connector} must be an integer 1..${maxFetchesPerRun}`,
    );
  }
  const { institutionId, recheckAfterDays, retryFailed, retryUnavailable } =
    validateCommonSyncFields(obj);
  const target: DestinationSourceSyncTarget = {
    connector,
    academicYear: parseSyncAcademicYear(obj.academicYear, false),
    ...(institutionId === undefined ? {} : { institutionId }),
    courses: courses as Record<string, string>,
    maxNewFetchesPerRun,
    ...(recheckAfterDays === undefined ? {} : { recheckAfterDays }),
    retryFailed,
    retryUnavailable,
  };
  destinationGuides(target); // Rejects an unknown course or edition.
  return target;
}

/** Several entries may share a server, but not add up to more than its limit. */
function checkDestinationLimits(targets: readonly SourceSyncTarget[]): void {
  const totals = new Map<string, number>();
  for (const target of targets.filter(isDestinationTarget)) {
    const { connector, maxNewFetchesPerRun } = target;
    const total = (totals.get(connector) ?? 0) + maxNewFetchesPerRun;
    const { maxFetchesPerRun } = DESTINATION_CONNECTORS[connector];
    if (total > maxFetchesPerRun) {
      failPilotBatch(
        `The entries of ${connector} add up to more than ${maxFetchesPerRun} fetches per run`,
      );
    }
    totals.set(connector, total);
  }
}

/**
 * Strictly parses the `SOURCE_SYNC_TARGETS` environment configuration into
 * bounded public academic targets (`uam-sigma-html` FU-02, `urjc-guias-pdf`
 * FU-01, the offer FU-11 and the destinations FU-05 and FU-07). Rejects
 * arbitrary URLs, hosts, unknown keys, or unsupported connectors.
 */
export function parseSourceSyncTargets(
  raw: string | undefined,
): SourceSyncTarget[] {
  if (!raw || raw.trim().length === 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    failPilotBatch("SOURCE_SYNC_TARGETS must be valid JSON");
  }
  if (!Array.isArray(parsed)) {
    failPilotBatch("SOURCE_SYNC_TARGETS must be a JSON array");
  }
  if (parsed.length > 10) {
    failPilotBatch("SOURCE_SYNC_TARGETS supports at most 10 entries");
  }

  const targets: SourceSyncTarget[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      failPilotBatch("Each SOURCE_SYNC_TARGETS entry must be a JSON object");
    }
    const obj = item as Record<string, unknown>;
    const connector = obj.connector;

    if (connector === UAM_CONNECTOR_ID) {
      for (const key of Object.keys(obj)) {
        if (!UAM_SYNC_ALLOWED_KEYS.has(key)) {
          failPilotBatch(`Unsupported key "${key}" in SOURCE_SYNC_TARGETS`);
        }
      }
      const academicYear = parseSyncAcademicYear(obj.academicYear, true);
      const centreCode =
        typeof obj.centreCode === "string" ? obj.centreCode.trim() : "";
      const planCode =
        typeof obj.planCode === "string" ? obj.planCode.trim() : "";
      if (!SYNC_CODE_RE.test(centreCode) || !SYNC_CODE_RE.test(planCode)) {
        failPilotBatch("centreCode and planCode must be numeric SIGMA codes");
      }

      const maxNewFetchesPerRun =
        obj.maxNewFetchesPerRun === undefined ? 40 : obj.maxNewFetchesPerRun;
      if (
        typeof maxNewFetchesPerRun !== "number" ||
        !Number.isInteger(maxNewFetchesPerRun) ||
        maxNewFetchesPerRun < 1 ||
        maxNewFetchesPerRun > 100
      ) {
        failPilotBatch(
          "maxNewFetchesPerRun in SOURCE_SYNC_TARGETS must be an integer 1..100",
        );
      }

      const common = validateCommonSyncFields(obj);
      targets.push({
        connector: UAM_CONNECTOR_ID,
        academicYear,
        centreCode,
        planCode,
        ...common,
        maxNewFetchesPerRun,
      });
      continue;
    }

    if (connector === URJC_CONNECTOR_ID) {
      for (const key of Object.keys(obj)) {
        if (!URJC_SYNC_ALLOWED_KEYS.has(key)) {
          failPilotBatch(`Unsupported key "${key}" in SOURCE_SYNC_TARGETS`);
        }
      }
      const academicYear = parseSyncAcademicYear(obj.academicYear, false);
      const planCode =
        typeof obj.planCode === "string" ? obj.planCode.trim() : "";
      if (!SYNC_CODE_RE.test(planCode)) {
        failPilotBatch("planCode must be a numeric URJC plan code");
      }

      const maxNewFetchesPerRun =
        obj.maxNewFetchesPerRun === undefined
          ? DEFAULT_URJC_MAX_NEW_FETCHES_PER_RUN
          : obj.maxNewFetchesPerRun;
      if (
        typeof maxNewFetchesPerRun !== "number" ||
        !Number.isInteger(maxNewFetchesPerRun) ||
        maxNewFetchesPerRun < 1 ||
        maxNewFetchesPerRun > MAX_URJC_FETCHES_PER_RUN
      ) {
        failPilotBatch(
          `maxNewFetchesPerRun for ${URJC_CONNECTOR_ID} must be an integer 1..${MAX_URJC_FETCHES_PER_RUN}`,
        );
      }

      const common = validateCommonSyncFields(obj);
      targets.push({
        connector: URJC_CONNECTOR_ID,
        academicYear,
        planCode,
        ...common,
        maxNewFetchesPerRun,
      });
      continue;
    }

    if (connector === UAM_EPS_OFFER_CONNECTOR_ID) {
      targets.push(parseUamOfferSyncTarget(obj));
      continue;
    }

    if (isDestinationConnector(connector)) {
      targets.push(parseDestinationSyncTarget(connector, obj));
      continue;
    }

    failPilotBatch(
      `Unsupported connector in SOURCE_SYNC_TARGETS (expected ${[UAM_CONNECTOR_ID, URJC_CONNECTOR_ID, UAM_EPS_OFFER_CONNECTOR_ID, ...Object.keys(DESTINATION_CONNECTORS)].join(", ")})`,
    );
  }
  checkDestinationLimits(targets);
  return targets;
}

export type SyncedUamSourceTarget = {
  target: UamSourceSyncTarget;
  dbEnv: ValidatedDatabaseEnv;
  institution: ResolvedInstitution;
  listingUrl: string;
  droppedTeacherCells: number;
  guides: ManifestGuideRef[];
  counts: BatchEnqueueCounts;
};

export type SyncedUrjcSourceTarget = {
  target: UrjcSourceSyncTarget;
  dbEnv: ValidatedDatabaseEnv;
  institution: ResolvedInstitution;
  listingUrl: string;
  totalListed: number;
  finalizedCount: number;
  deduplicatedCodes: string[];
  guides: ManifestGuideRef[];
  counts: BatchEnqueueCounts;
};

export type SyncedDestinationSourceTarget = {
  target: DestinationSourceSyncTarget;
  institution: ResolvedInstitution;
  guides: ManifestGuideRef[];
  counts: BatchEnqueueCounts;
};

export type SyncedSourceTarget =
  | SyncedUamSourceTarget
  | SyncedUrjcSourceTarget
  | SyncedUamOfferSourceTarget
  | SyncedDestinationSourceTarget;

export type DestinationVerificationManifest = Awaited<
  ReturnType<typeof inspectBatchGuides>
> & {
  scope: Pick<DestinationSourceSyncTarget, "connector" | "academicYear">;
};

export type VerifiedSourceTargetManifest =
  | BatchVerificationManifest
  | UrjcBatchVerificationManifest
  | UamOfferVerificationManifest
  | DestinationVerificationManifest;

/** Event prefix and public scope of a target in the logs. */
export function sourceTargetLogScope(target: SourceSyncTarget): {
  prefix: string;
  fields: LogFields;
} {
  const { connector, academicYear } = target;
  switch (connector) {
    case UAM_CONNECTOR_ID:
      return {
        prefix: "sources.uam_batch",
        fields: { connector, planCode: target.planCode, academicYear },
      };
    case URJC_CONNECTOR_ID:
      return {
        prefix: "sources.urjc_batch",
        fields: { connector, planCode: target.planCode, academicYear },
      };
    case UAM_EPS_OFFER_CONNECTOR_ID:
      return {
        prefix: "sources.uam_offer",
        fields: { connector, sheetName: target.sheetName, academicYear },
      };
    default:
      return {
        prefix: "sources.destination_batch",
        fields: { connector, academicYear },
      };
  }
}

function enqueueLogFields(
  counts: BatchEnqueueCounts,
  rows: readonly EnqueueGuideOutcome[],
): LogFields {
  return {
    enqueuedFetch: counts.enqueuedFetch,
    rechecked: rows.filter((row) => row.refreshed).length,
    duplicateFetch: counts.duplicateFetch,
    deferredByLimit: counts.deferredByLimit,
    enqueuedExtract: counts.enqueuedExtract,
    alreadyCapturedAndExtracted: counts.alreadyCapturedAndExtracted,
    alreadyReviewed: counts.alreadyReviewed,
    alreadyAttempted: counts.alreadyAttempted,
    blockedByPolicy: counts.blockedByPolicy,
  };
}

function verificationLogFields(
  manifest: Awaited<ReturnType<typeof inspectBatchGuides>>,
): LogFields {
  const { counts, qualitySummary } = manifest;
  return {
    discovered: counts.discovered,
    expectedCount: counts.expectedCount,
    registered: counts.registered,
    captured: counts.captured,
    extracted: counts.extracted,
    readyForReview: counts.readyForReview,
    inReview: counts.inReview,
    reviewed: counts.reviewed,
    extractionInvalid: counts.extractionInvalid,
    absent: counts.absent,
    inReviewQueue: counts.inReviewQueue,
    hasDuplicates: manifest.duplicates.hasDuplicates,
    totalPiiRemoved: qualitySummary.totalPiiRemoved,
    totalPiiLeaks: qualitySummary.totalPiiLeaks,
    cleanQualityCount: qualitySummary.cleanQualityCount,
    needsReviewCount: qualitySummary.needsReviewCount,
    minFragments: qualitySummary.fragmentCountRange?.min ?? null,
    maxFragments: qualitySummary.fragmentCountRange?.max ?? null,
    allCleanReady: manifest.allCleanReady,
    allPendingInReviewQueue: manifest.allPendingInReviewQueue,
    lastVisitFailed: failedVisits(manifest.guides),
  };
}

/** Guides with a good reading whose last visit did not get another one. */
function failedVisits(guides: readonly GuideInspection[]): number {
  return guides.filter(
    ({ capture, lastAttempt }) => capture && lastAttempt?.outcome === "failed",
  ).length;
}

function emitGuideVerificationLogs(
  log: Logger | undefined,
  eventName: string,
  scope: LogFields,
  guides: readonly GuideInspection[],
): void {
  if (!log) return;
  for (const guide of guides) {
    log("info", eventName, {
      ...scope,
      code: guide.code,
      batchStatus: guide.batchStatus,
      sourceId: guide.sourceId,
      captureId: guide.capture?.captureId ?? null,
      extractionId: guide.extraction?.extractionId ?? null,
      credits: guide.extraction?.credits
        ? `${guide.extraction.credits.value} ${guide.extraction.credits.system}`
        : null,
      period: guide.extraction?.period ?? null,
      languages: guide.extraction?.languages.join(",") ?? null,
      fragmentCount: guide.evidence?.fragmentCount ?? 0,
      piiRemovedCount: guide.extraction?.piiRemovedCount ?? 0,
      piiLeakCount: guide.evidence?.piiLeakCount ?? 0,
      needsReview: guide.extraction?.qualityReport.needsReview ?? null,
      inReviewQueue: guide.review?.inReviewQueue ?? false,
      latestDecision: guide.review?.latestDecision ?? null,
      lastVisit: guide.lastAttempt?.outcome ?? null,
      lastVisitError: guide.lastAttempt?.errorCode ?? null,
      blockingReasons:
        guide.blockingReasons.length > 0
          ? guide.blockingReasons.join("|")
          : null,
    });
  }
}

/**
 * Discovers, registers canonically, and idempotently enqueues configured
 * bounded UAM (`FU-02`), URJC (`FU-01`) and destination targets before the
 * worker drains its queues. Shares the module default rate limiter and robots
 * cache when none are injected so global per-host spacing holds across
 * discovery, session bootstrap, and all queued fetches.
 */
export async function syncConfiguredSourceTargets(
  targets: readonly SourceSyncTarget[],
  deps: PilotBatchDependencies & {
    log?: Logger;
    allowLocalTest?: boolean;
    uamBaseUrl?: string;
    urjcBaseUrl?: string;
    uamOfferLandingUrl?: string;
    destinationBaseUrls?: Partial<
      Record<DestinationSourceSyncTarget["connector"], string>
    >;
  } = {},
): Promise<SyncedSourceTarget[]> {
  if (targets.length === 0) return [];
  const allowLocalTest = deps.allowLocalTest ?? false;
  const dbEnv = validateBatchDatabaseUrl(
    process.env.DATABASE_URL,
    allowLocalTest,
  );
  const now = deps.now ?? (() => Date.now());
  const sleep = deps.sleep ?? defaultSleep;
  const allowPrivateAddresses = deps.allowPrivateAddresses ?? allowLocalTest;
  const synced: SyncedSourceTarget[] = [];

  for (const target of targets) {
    if (target.connector === UAM_CONNECTOR_ID) {
      const institution = await resolveUamInstitution(target.institutionId);
      const discovered = await discoverValidatedUamGuides(
        {
          academicYear: target.academicYear,
          centreCode: target.centreCode,
          planCode: target.planCode,
          noWaitCooldown: false,
          uamBaseUrl: deps.uamBaseUrl,
        },
        {
          now,
          sleep,
          fetchFn: deps.fetchFn,
          rateLimiter: deps.rateLimiter,
          robotsCache: deps.robotsCache,
          allowPrivateAddresses,
        },
      );

      const enqueueResults = await enqueueBatchGuides({
        spec: UAM_BATCH_SPEC,
        guides: discovered.guides,
        institutionId: institution.id,
        options: {
          retryFailed: target.retryFailed,
          retryUnavailable: target.retryUnavailable,
          refresh: false,
          allowPrivateAddresses,
          maxNewFetchesPerRun: target.maxNewFetchesPerRun,
          recheck: guideRecheck(target.recheckAfterDays, now()),
        },
      });
      const counts = summarizeEnqueueCounts(enqueueResults);

      deps.log?.("info", "sources.uam_batch.sync_planned", {
        connector: target.connector,
        academicYear: target.academicYear,
        centreCode: target.centreCode,
        planCode: target.planCode,
        institutionId: institution.id,
        discovered: counts.discovered,
        expectedCount: target.expectedCount ?? null,
        droppedTeacherCells: discovered.droppedTeacherCells,
        ...enqueueLogFields(counts, enqueueResults),
      });

      synced.push({
        target,
        dbEnv,
        institution,
        listingUrl: discovered.listingUrl,
        droppedTeacherCells: discovered.droppedTeacherCells,
        guides: enqueueResults,
        counts,
      });
      continue;
    }

    if (target.connector === UAM_EPS_OFFER_CONNECTOR_ID) {
      const offerSynced = await syncUamEpsOfferTarget(target, {
        now,
        sleep,
        fetchFn: deps.fetchFn,
        rateLimiter: deps.rateLimiter,
        robotsCache: deps.robotsCache,
        log: deps.log,
        allowLocalTest,
        allowPrivateAddresses,
        landingUrl: deps.uamOfferLandingUrl,
      });
      synced.push(offerSynced);
      continue;
    }

    if (isDestinationTarget(target)) {
      const institution = await resolveInstitutionByDomain(
        DESTINATION_CONNECTORS[target.connector].website,
        target.institutionId,
      );
      const enqueueResults = await enqueueBatchGuides({
        spec: DESTINATION_CONNECTORS[target.connector].spec,
        guides: destinationGuides(
          target,
          deps.destinationBaseUrls?.[target.connector],
        ),
        institutionId: institution.id,
        options: {
          retryFailed: target.retryFailed,
          retryUnavailable: target.retryUnavailable,
          refresh: false,
          allowPrivateAddresses,
          maxNewFetchesPerRun: target.maxNewFetchesPerRun,
          recheck: guideRecheck(target.recheckAfterDays, now()),
          limitIncludesQueued: true,
          jobPriority: DESTINATION_CONNECTORS[target.connector].jobPriority,
        },
      });
      const counts = summarizeEnqueueCounts(enqueueResults);
      const { prefix, fields } = sourceTargetLogScope(target);
      deps.log?.("info", `${prefix}.sync_planned`, {
        ...fields,
        institutionId: institution.id,
        discovered: counts.discovered,
        ...enqueueLogFields(counts, enqueueResults),
      });
      synced.push({ target, institution, guides: enqueueResults, counts });
      continue;
    }

    const institution = await resolveUrjcInstitution(target.institutionId);
    const discovered = await discoverValidatedUrjcGuides(
      {
        academicYear: target.academicYear,
        planCode: target.planCode,
        noWaitCooldown: false,
        urjcBaseUrl: deps.urjcBaseUrl,
      },
      {
        now,
        sleep,
        fetchFn: deps.fetchFn,
        rateLimiter: deps.rateLimiter,
        robotsCache: deps.robotsCache,
        allowPrivateAddresses,
      },
    );

    const enqueueResults = await enqueueBatchGuides({
      spec: URJC_BATCH_SPEC,
      guides: discovered.guides,
      institutionId: institution.id,
      options: {
        retryFailed: target.retryFailed,
        retryUnavailable: target.retryUnavailable,
        refresh: false,
        allowPrivateAddresses,
        maxNewFetchesPerRun: target.maxNewFetchesPerRun,
        recheck: guideRecheck(target.recheckAfterDays, now()),
      },
    });
    const counts = summarizeEnqueueCounts(enqueueResults);

    deps.log?.("info", "sources.urjc_batch.sync_planned", {
      connector: target.connector,
      academicYear: target.academicYear,
      planCode: target.planCode,
      institutionId: institution.id,
      totalListed: discovered.totalListed,
      finalizedCount: discovered.finalizedCount,
      deduplicatedCount: discovered.deduplicatedCodes.length,
      discovered: counts.discovered,
      expectedCount: target.expectedCount ?? null,
      ...enqueueLogFields(counts, enqueueResults),
    });

    synced.push({
      target,
      dbEnv,
      institution,
      listingUrl: discovered.listingUrl,
      totalListed: discovered.totalListed,
      finalizedCount: discovered.finalizedCount,
      deduplicatedCodes: discovered.deduplicatedCodes,
      guides: enqueueResults,
      counts,
    });
  }

  return synced;
}

/**
 * Verifies each previously synced target against PostgreSQL and
 * `listReviewQueue()` (zero extra HTTP traffic) and emits PII-free structured
 * logs for team inspection in Azure Log Analytics.
 */
export async function verifyConfiguredSourceTargets(
  syncedTargets: readonly SyncedSourceTarget[],
  deps: {
    now?: () => number;
    log?: Logger;
    allowLocalTest?: boolean;
    uamBaseUrl?: string;
    urjcBaseUrl?: string;
    files?: FileStore;
  } = {},
): Promise<VerifiedSourceTargetManifest[]> {
  const now = deps.now ?? (() => Date.now());
  const manifests: VerifiedSourceTargetManifest[] = [];

  for (const item of syncedTargets) {
    if (item.target.connector === UAM_CONNECTOR_ID) {
      const uamItem = item as SyncedUamSourceTarget;
      const manifest = await buildUamVerificationManifest({
        command: "verify",
        dbEnv: uamItem.dbEnv,
        institution: uamItem.institution,
        options: {
          academicYear: uamItem.target.academicYear,
          centreCode: uamItem.target.centreCode,
          planCode: uamItem.target.planCode,
          expectedCount: uamItem.target.expectedCount,
        },
        listingUrl: uamItem.listingUrl,
        discoverySource: "manifest",
        droppedTeacherCells: uamItem.droppedTeacherCells,
        guides: uamItem.guides,
        includeJobInfo: true,
        now,
      });

      deps.log?.("info", "sources.uam_batch.verified", {
        connector: uamItem.target.connector,
        academicYear: uamItem.target.academicYear,
        centreCode: uamItem.target.centreCode,
        planCode: uamItem.target.planCode,
        institutionId: uamItem.institution.id,
        ...verificationLogFields(manifest),
      });

      emitGuideVerificationLogs(
        deps.log,
        "sources.uam_batch.guide",
        { planCode: uamItem.target.planCode },
        manifest.guides,
      );
      manifests.push(manifest);
      continue;
    }

    if (item.target.connector === UAM_EPS_OFFER_CONNECTOR_ID) {
      const offerItem = item as SyncedUamOfferSourceTarget;
      const manifest = await verifyUamEpsOfferTarget(offerItem, {
        now,
        log: deps.log,
        files: deps.files,
      });
      manifests.push(manifest);
      continue;
    }

    if (isDestinationTarget(item.target)) {
      const { target, institution, guides } =
        item as SyncedDestinationSourceTarget;
      const { spec, baseUrl } = DESTINATION_CONNECTORS[target.connector];
      const manifest: DestinationVerificationManifest = {
        scope: {
          connector: target.connector,
          academicYear: target.academicYear,
        },
        ...(await inspectBatchGuides({
          spec,
          institutionId: institution.id,
          guides,
          listingUrl: baseUrl,
          includeJobInfo: true,
        })),
      };
      const { prefix, fields } = sourceTargetLogScope(target);
      deps.log?.("info", `${prefix}.verified`, {
        ...fields,
        institutionId: institution.id,
        ...verificationLogFields(manifest),
      });
      emitGuideVerificationLogs(
        deps.log,
        `${prefix}.guide`,
        { connector: target.connector },
        manifest.guides,
      );
      manifests.push(manifest);
      continue;
    }

    const urjcItem = item as SyncedUrjcSourceTarget;
    const manifest = await buildUrjcVerificationManifest({
      command: "verify",
      dbEnv: urjcItem.dbEnv,
      institution: urjcItem.institution,
      options: {
        academicYear: urjcItem.target.academicYear,
        planCode: urjcItem.target.planCode,
        expectedCount: urjcItem.target.expectedCount,
      },
      listingUrl: urjcItem.listingUrl,
      discoverySource: "manifest",
      totalListed: urjcItem.totalListed,
      finalizedCount: urjcItem.finalizedCount,
      deduplicatedCodes: urjcItem.deduplicatedCodes,
      guides: urjcItem.guides,
      includeJobInfo: true,
      now,
    });

    deps.log?.("info", "sources.urjc_batch.verified", {
      connector: urjcItem.target.connector,
      academicYear: urjcItem.target.academicYear,
      planCode: urjcItem.target.planCode,
      institutionId: urjcItem.institution.id,
      totalListed: urjcItem.totalListed,
      finalizedCount: urjcItem.finalizedCount,
      ...verificationLogFields(manifest),
    });

    emitGuideVerificationLogs(
      deps.log,
      "sources.urjc_batch.guide",
      { planCode: urjcItem.target.planCode },
      manifest.guides,
    );
    manifests.push(manifest);
  }

  return manifests;
}
