import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { DbTransaction } from "@ea/db";
import type { FileStore } from "@ea/files";
import {
  listInstitutionsByIds,
  listPublicInstitutions,
} from "@ea/institutions";
import { enqueue, getJobInfo } from "@ea/jobs";
import {
  type ConnectorId,
  captureReviewCoversExtraction,
  getCapturePurge,
  getLatestCaptureReview,
  getLatestContentCapture,
  getLatestExtractionForCapture,
  type HostRateLimiter,
  hasEmail,
  listCapturesForSource,
  listFetchAttemptsForSource,
  listFragmentsForExtraction,
  listReviewQueue,
  listSourceSummaries,
  RAW_BYTES_NORMALIZER_VERSION,
  type RobotsCache,
  registerSource,
  type SourceKind,
  sourceExtractJob,
  sourceFetchJob,
  toSigmaAcademicYear,
  URJC_CONNECTOR_ID,
} from "@ea/sources";
import { z } from "zod";
import {
  type BatchMode,
  parseAcademicYearArg,
} from "./commands/pilot-batch-args-common.ts";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const CAPTURE_FILE_KEY_PATTERN = /^captures\/[0-9a-f]{64}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
export const DEFAULT_RECOVERY_BACKOFF_MS = 15_000;

export const HUMAN_REVIEW_REMINDER =
  "Nunca revisa, publica ni rechaza automáticamente. Revisa campos, citas y ausencia de PII con cuenta de equipo y 2FA en /equipo/fuentes y /equipo/revision.";

export class PilotBatchError extends Error {
  override name = "PilotBatchError";
}

export function failPilotBatch(message: string): never {
  throw new PilotBatchError(message);
}

export type BatchGuideStatus =
  | "ready_for_review"
  | "in_review"
  | "reviewed"
  | "extraction_invalid"
  | "absent";

export type PiiLeakFinding = {
  fragmentId: string;
  field: string;
  rule: string;
};

export type PiiLeakRule = {
  name: string;
  pattern: RegExp | ((text: string, field: string) => boolean);
};

const PLAIN_EMAIL =
  /(?<![a-z0-9._%+-])(?:mailto:)?[a-z0-9._%+-]{1,64}(?:@|[ \t]{0,3}(?:\[(?:at|arroba)\]|\((?:at|arroba)\))[ \t]{0,3})[a-z0-9.-]{1,253}(?:\.|[ \t]{0,3}(?:\[dot\]|\(dot\))[ \t]{0,3})[a-z]{2,63}(?![a-z0-9-])/i;

export const COMMON_PII_LEAK_CHECKS: readonly PiiLeakRule[] = [
  {
    name: "email",
    // Also the disguised forms that the extraction removes.
    pattern: (text) => PLAIN_EMAIL.test(text) || hasEmail(text),
  },
  {
    name: "labeled_phone",
    pattern:
      /\b(?:tel(?:[eé]fono)?|tfno|tlf|phone|mobile|m[oó]vil|fax|ext)\.?[ \t]*[:#]?[ \t]*(?:\(\+?\d{1,3}\)|\+?\d)[\d \t().-]{5,23}\d(?!\d)/i,
  },
  {
    name: "international_phone",
    pattern:
      /(?<![\w/])(?:\+|00[ \t]{0,3})[1-9]\d{0,2}(?:[ \t().-]{0,4}\d){7,13}(?!\w)/,
  },
];

export type ValidatedDatabaseEnv = {
  mode: "pruebas_or_remote" | "local_test";
  host: string;
  port: string;
  database: string;
  sslmode: string;
};

export type ResolvedInstitution = {
  id: string;
  code: string;
  name: string;
  website: string;
};

export type ManifestGuideRef = {
  code: string;
  title: string;
  courseYear: string | null;
  credits: string | null;
  period: string | null;
  language: string | null;
  guideUrl: string;
  status?: string | null;
  sourceId?: string | null;
  fetchJobId?: string | null;
  extractJobId?: string | null;
};

export type GuideInspection = {
  code: string;
  discoveredTitle: string;
  courseYear: string | null;
  discoveredCredits: string | null;
  discoveredPeriod: string | null;
  discoveredStatus?: string | null;
  guideUrl: string;
  host: string;
  registered: boolean;
  sourceId: string | null;
  sourceStatus: {
    status: string;
    minIntervalSeconds: number;
    robotsStatus: string;
    robotsCheckedAt: string | null;
    tdmReservation: string;
    legalNoticeUrl: string | null;
  } | null;
  policy: {
    ok: boolean;
    issues: string[];
  };
  attemptCount: number;
  lastAttempt: {
    id: string;
    attemptedAt: string;
    outcome: string;
    httpStatus: number | null;
    attemptNumber: number;
    errorCode: string | null;
    durationMs: number;
    captureId: string | null;
    host: string;
  } | null;
  captureCount: number;
  latestCapture: {
    id: string;
    status: string;
    capturedAt: string;
    httpStatus: number | null;
  } | null;
  capture: {
    captureId: string;
    status: string;
    capturedAt: string;
    httpStatus: number | null;
    contentType: string | null;
    fileSizeBytes: number | null;
    fileKey: string | null;
    fileSha256: string | null;
    normalizedTextSha256: string | null;
    normalizerVersion: string | null;
    originalPurged: boolean;
  } | null;
  extraction: {
    extractionId: string;
    extractorVersion: string;
    profileId: string;
    extractedAt: string;
    code: string | null;
    title: string | null;
    credits: { value: string; system: string; raw: string } | null;
    period: string | null;
    languages: string[];
    contentsLength: number;
    learningOutcomesLength: number;
    piiRemovedCount: number;
    piiBreakdown: Record<string, number>;
    qualityReport: {
      missingFields: string[];
      doubtfulFields: { field: string; reason: string }[];
      needsReview: boolean;
      reasons: string[];
      privateCourseCatalogue?: true;
    };
  } | null;
  evidence: {
    fragmentCount: number;
    fragmentsByField: Record<string, number>;
    criticalFieldsCovered: boolean;
    piiLeakCount: number;
    piiLeaks: PiiLeakFinding[];
  } | null;
  review: {
    latestDecision: "pending" | "in_review" | "published" | "rejected";
    inReviewQueue: boolean;
    decidedAt: string | null;
    reviewUrlPath: string;
  } | null;
  jobs?: {
    fetchJob: {
      jobId: string;
      status: string;
      retryCount: number | null;
      completedOn: string | null;
    } | null;
    extractJob: {
      jobId: string;
      status: string;
      retryCount: number | null;
      completedOn: string | null;
    } | null;
  };
  checks: {
    policyOk: boolean;
    captureOk: boolean;
    extractionIntegrityOk: boolean;
    extractionCriticalOk: boolean;
    piiCleanOk: boolean;
    reviewQueueOk: boolean;
  };
  batchStatus: BatchGuideStatus;
  blockingReasons: string[];
};

export type PlannedGuideAction =
  | "enqueue_fetch"
  | "enqueue_extract"
  | "already_captured_and_extracted"
  | "already_reviewed"
  | "already_attempted"
  | "blocked_by_policy";

export type EnqueueGuideOutcome = {
  code: string;
  title: string;
  guideUrl: string;
  sourceId: string | null;
  preexisting: boolean;
  action: PlannedGuideAction;
  outcome:
    | "enqueued"
    | "duplicate"
    | "deferred_by_limit"
    | "extract_enqueued"
    | "extract_duplicate"
    | "already_captured_and_extracted"
    | "already_reviewed"
    | "already_attempted"
    | "blocked_by_policy";
  retried: boolean;
  refreshed: boolean;
  retryEligible: boolean;
  captureId: string | null;
  extractionId: string | null;
  fetchJobId: string | null;
  extractJobId: string | null;
  policyIssues: string[];
  lastAttemptOutcome: string | null;
  lastErrorCode: string | null;
};

export type HostCadenceEntry = {
  policyMinIntervalSeconds: number;
  attemptCount: number;
  minTransitionDeltaMs: number | null;
  crossGuideTransitions: number;
  transitions: {
    fromCode: string;
    toCode: string;
    crossGuide: boolean;
    attemptedAtDeltaMs: number;
  }[];
  note: string;
};

export type BatchVerificationCounts = {
  discovered: number;
  expectedCount: number | null;
  expectedCountMatches: boolean | null;
  registered: number;
  captured: number;
  extracted: number;
  readyForReview: number;
  inReview: number;
  reviewed: number;
  extractionInvalid: number;
  absent: number;
  inReviewQueue: number;
};

export type BatchDuplicatesAudit = {
  duplicateDiscoveredCodes: string[];
  duplicateGuideUrls: string[];
  duplicateSourceIds: string[];
  duplicateExtractedCodes: string[];
  mismatchedExtractedCodes: string[];
  hasDuplicates: boolean;
};

export type BatchQualitySummary = {
  cleanQualityCount: number;
  needsReviewCount: number;
  missingFieldCounts: Record<string, number>;
  doubtfulFieldCounts: Record<string, number>;
  fragmentCountRange: { min: number; max: number } | null;
  piiRemovedRange: { min: number; max: number } | null;
  totalPiiRemoved: number;
  totalPiiLeaks: number;
};

export type BatchEnqueueCounts = {
  discovered: number;
  enqueuedFetch: number;
  duplicateFetch: number;
  deferredByLimit: number;
  enqueuedExtract: number;
  duplicateExtract: number;
  alreadyCapturedAndExtracted: number;
  alreadyReviewed: number;
  alreadyAttempted: number;
  blockedByPolicy: number;
};

export type BatchDrainPass = {
  pass: number;
  reason: "initial" | "transient_recovery";
  retriedCodes: string[];
  completed: number;
  failed: number;
};

export type PilotBatchDependencies = {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  fetchFn?: typeof fetch;
  rateLimiter?: HostRateLimiter;
  robotsCache?: RobotsCache;
  files?: FileStore;
  recoveryBackoffMs?: number;
  fetchMaxAttempts?: number;
  fetchBaseBackoffMs?: number;
  fetchRequestTimeoutMs?: number;
  allowPrivateAddresses?: boolean;
};

export type PilotBatchConnectorSpec = {
  policyId: "FU-01" | "FU-02" | "FU-05" | "FU-07";
  connectorId: ConnectorId;
  sourceKind: SourceKind;
  extractorVersion: string;
  normalizerVersion: string;
  retainedCaptureNormalizerVersions?: readonly string[];
  minIntervalSeconds: number;
  legalNoticeUrl: string;
  criticalFields: readonly string[];
  piiLeakChecks: readonly PiiLeakRule[];
  cadenceAuditNote: string;
};

export function normalizeHost(rawUrl: string): string {
  return new URL(rawUrl).host.toLowerCase();
}

export function normalizeRegistrableDomain(rawUrl: string): string {
  return new URL(rawUrl).hostname.replace(/^www\./i, "").toLowerCase();
}

export function defaultSleep(ms: number): Promise<void> {
  return delay(ms);
}

/**
 * Validates DATABASE_URL strictly for least-privilege runtime access (`ea_app`)
 * and mandatory TLS (`sslmode=verify-full`) on non-loopback hosts (AR-14).
 */
export function validateBatchDatabaseUrl(
  rawUrl: string | undefined,
  allowLocalTest: boolean,
): ValidatedDatabaseEnv {
  if (!rawUrl) {
    failPilotBatch("DATABASE_URL is required");
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    failPilotBatch("DATABASE_URL is not a valid URL");
  }
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    failPilotBatch("DATABASE_URL must use postgresql:// or postgres://");
  }
  if (parsed.username !== "ea_app") {
    failPilotBatch(
      "DATABASE_URL must connect exclusively with the ea_app role",
    );
  }
  if (!parsed.password) {
    failPilotBatch("DATABASE_URL must include the ea_app password");
  }

  const host = parsed.hostname.toLowerCase();
  const database = parsed.pathname.replace(/^\/+/, "");
  const sslmode = parsed.searchParams.get("sslmode") ?? "none";
  if (!database) {
    failPilotBatch("DATABASE_URL must specify a database name");
  }

  const isLoopback = LOOPBACK_HOSTS.has(host);
  if (allowLocalTest) {
    if (!isLoopback) {
      failPilotBatch(
        "--allow-local-test is only permitted against a loopback database",
      );
    }
    return {
      mode: "local_test",
      host,
      port: parsed.port || "5432",
      database,
      sslmode,
    };
  }

  if (!isLoopback && sslmode !== "verify-full") {
    failPilotBatch(
      "Remote PostgreSQL connections require sslmode=verify-full (AR-14)",
    );
  }

  return {
    mode: isLoopback ? "local_test" : "pruebas_or_remote",
    host,
    port: parsed.port || "5432",
    database,
    sslmode,
  };
}

/**
 * Resolves an existing institution strictly from `institutions.institution` by
 * matching the registrable domain of its approved legal notice URL. Never
 * creates or mutates catalog or institutional records.
 */
export async function resolveInstitutionByDomain(
  legalNoticeUrl: string,
  explicitId?: string,
): Promise<ResolvedInstitution> {
  const expectedDomain = normalizeRegistrableDomain(legalNoticeUrl);
  if (explicitId) {
    const [found] = await listInstitutionsByIds([explicitId]);
    if (!found) {
      failPilotBatch(
        "Specified institutionId does not exist in this environment",
      );
    }
    if (
      !found.website ||
      normalizeRegistrableDomain(found.website) !== expectedDomain
    ) {
      failPilotBatch(
        `Specified institution website does not match ${expectedDomain}`,
      );
    }
    return {
      id: found.id,
      code: found.code,
      name: found.name,
      website: found.website,
    };
  }

  const publicInstitutions = await listPublicInstitutions();
  const all = await listInstitutionsByIds(
    publicInstitutions.map((inst) => inst.id),
  );
  const matches = all.filter((inst) => {
    if (!inst.website) return false;
    try {
      return normalizeRegistrableDomain(inst.website) === expectedDomain;
    } catch {
      return false;
    }
  });
  if (matches.length === 0) {
    failPilotBatch(
      `No institution matching ${expectedDomain} exists in this environment`,
    );
  }
  if (matches.length > 1) {
    failPilotBatch(
      `Multiple institutions match ${expectedDomain}; pass --institution-id explicitly`,
    );
  }
  const inst = matches[0] as (typeof matches)[number];
  return {
    id: inst.id,
    code: inst.code,
    name: inst.name,
    website: inst.website ?? "",
  };
}

export function detectPiiLeaks(
  fragments: readonly { id: string; field: string; text: string }[],
  rules: readonly PiiLeakRule[],
): PiiLeakFinding[] {
  const findings: PiiLeakFinding[] = [];
  for (const frag of fragments) {
    for (const check of rules) {
      const matches =
        typeof check.pattern === "function"
          ? check.pattern(frag.text, frag.field)
          : check.pattern.test(frag.text);
      if (matches) {
        findings.push({
          fragmentId: frag.id,
          field: frag.field,
          rule: check.name,
        });
      }
    }
  }
  return findings;
}

export function checkSourcePolicy(
  sourceRow: {
    institutionId: string;
    kind: string;
    connector: string;
    status: string;
    tdmReservation: string;
    robotsStatus: string;
    minIntervalSeconds: number;
    legalNoticeUrl: string | null;
  } | null,
  spec: Pick<
    PilotBatchConnectorSpec,
    "sourceKind" | "connectorId" | "minIntervalSeconds" | "legalNoticeUrl"
  >,
  institutionId: string,
): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  if (!sourceRow) {
    return { ok: false, issues: ["source_missing"] };
  }
  if (sourceRow.institutionId !== institutionId) {
    issues.push("institution_mismatch");
  }
  if (sourceRow.kind !== spec.sourceKind) {
    issues.push("kind_mismatch");
  }
  if (sourceRow.connector !== spec.connectorId) {
    issues.push("connector_mismatch");
  }
  if (sourceRow.status !== "active") {
    issues.push(`status_${sourceRow.status}`);
  }
  if (sourceRow.tdmReservation === "reserved") {
    issues.push("tdm_reserved");
  }
  if (sourceRow.robotsStatus === "disallowed") {
    issues.push("robots_disallowed");
  }
  if (sourceRow.minIntervalSeconds < spec.minIntervalSeconds) {
    issues.push(
      `min_interval_below_floor_${sourceRow.minIntervalSeconds}_lt_${spec.minIntervalSeconds}`,
    );
  }
  if (sourceRow.legalNoticeUrl !== spec.legalNoticeUrl) {
    issues.push("legal_notice_url_mismatch");
  }
  return { ok: issues.length === 0, issues };
}

export function computeHostCooldownRemainingMs(
  summaries: readonly {
    source: { url: string; minIntervalSeconds: number };
    lastAttempt: { attemptedAt: Date | null } | null;
  }[],
  targetHost: string,
  minIntervalSeconds: number,
  nowMs: number,
  extraLastRequestAtMs?: number | null,
): number {
  const normalizedHost = targetHost.toLowerCase();
  let effectiveMinSeconds = Math.max(5, minIntervalSeconds);
  let latestMs: number | null =
    extraLastRequestAtMs !== undefined && extraLastRequestAtMs !== null
      ? extraLastRequestAtMs
      : null;

  for (const row of summaries) {
    let rowHost: string;
    try {
      rowHost = normalizeHost(row.source.url);
    } catch {
      continue;
    }
    if (rowHost !== normalizedHost) continue;
    effectiveMinSeconds = Math.max(
      effectiveMinSeconds,
      row.source.minIntervalSeconds,
    );
    const attemptedAt = row.lastAttempt?.attemptedAt;
    if (attemptedAt) {
      const ts = new Date(attemptedAt).getTime();
      if (Number.isFinite(ts) && (latestMs === null || ts > latestMs)) {
        latestMs = ts;
      }
    }
  }

  if (latestMs === null) return 0;
  return Math.max(0, latestMs + effectiveMinSeconds * 1000 - nowMs);
}

export function isRetryableFetchFailure(
  attempt: GuideInspection["lastAttempt"],
): boolean {
  // An unusable response body needs investigation before another fetch.
  return (
    (attempt?.outcome === "failed" || attempt?.outcome === "retryable_error") &&
    attempt.errorCode !== "INVALID_GUIDE_PDF" &&
    attempt.errorCode !== "GUIDE_TEXT_INDETERMINATE" &&
    attempt.errorCode !== "GUIDE_TEXT_MISSING"
  );
}

/**
 * An operator may request one new fetch for a bad response. A different
 * attempt, a usable original or any review makes that request stale.
 */
export function canRecoverGuideAttempt(
  state: GuideInspection,
  connector: ConnectorId,
  attemptId: string,
): boolean {
  const { lastAttempt, capture, latestCapture, review } = state;
  if (
    !state.registered ||
    !state.sourceId ||
    !state.policy.ok ||
    state.extraction ||
    lastAttempt?.id !== attemptId.toLowerCase() ||
    lastAttempt.httpStatus === null ||
    lastAttempt.httpStatus < 200 ||
    lastAttempt.httpStatus >= 300
  )
    return false;
  const invalidPdf =
    connector === URJC_CONNECTOR_ID &&
    lastAttempt.outcome === "failed" &&
    lastAttempt.errorCode === "INVALID_GUIDE_PDF" &&
    lastAttempt.captureId === null;
  if (!capture) {
    return invalidPdf && !latestCapture && state.captureCount === 0 && !review;
  }
  return (
    state.captureCount === 1 &&
    latestCapture?.id === capture.captureId &&
    latestCapture.status === "downloaded" &&
    capture.status === "downloaded" &&
    capture.httpStatus !== null &&
    capture.httpStatus >= 200 &&
    capture.httpStatus < 300 &&
    !capture.originalPurged &&
    capture.normalizerVersion === RAW_BYTES_NORMALIZER_VERSION &&
    capture.fileSha256 !== null &&
    SHA256_HEX_PATTERN.test(capture.fileSha256) &&
    capture.fileKey === `captures/${capture.fileSha256}` &&
    capture.normalizedTextSha256 === capture.fileSha256 &&
    review?.latestDecision === "pending" &&
    review.decidedAt === null &&
    (invalidPdf ||
      (lastAttempt.outcome === "downloaded" &&
        lastAttempt.errorCode === null &&
        lastAttempt.captureId === capture.captureId))
  );
}

export function planGuideActionForSpec(
  state: GuideInspection,
  options: {
    retryFailed: boolean;
    retryUnavailable: boolean;
    refresh: boolean;
  },
  spec: Pick<PilotBatchConnectorSpec, "extractorVersion" | "connectorId">,
): { action: PlannedGuideAction; retryEligible: boolean } {
  if (state.registered && !state.policy.ok) {
    return { action: "blocked_by_policy", retryEligible: false };
  }

  if (state.capture) {
    const decision = state.review?.latestDecision ?? "pending";
    if (decision === "published" || decision === "rejected") {
      return {
        action: options.refresh ? "enqueue_fetch" : "already_reviewed",
        retryEligible: false,
      };
    }

    const hasCurrentExtraction =
      state.extraction !== null &&
      state.extraction.extractorVersion === spec.extractorVersion &&
      state.extraction.profileId === spec.connectorId;

    if (state.checks.captureOk && hasCurrentExtraction) {
      return {
        action: options.refresh
          ? "enqueue_fetch"
          : "already_captured_and_extracted",
        retryEligible: false,
      };
    }

    // Downloaded capture without current-version extraction: enqueue ONLY
    // sources.extract (zero HTTP traffic to the university host).
    if (state.checks.captureOk) {
      return { action: "enqueue_extract", retryEligible: false };
    }
  }

  const hadPriorAttempt = state.attemptCount > 0 || state.captureCount > 0;
  if (hadPriorAttempt) {
    const lastOutcome =
      state.lastAttempt?.outcome ?? state.latestCapture?.status ?? null;
    if (lastOutcome === "reserved" || lastOutcome === "robots_disallowed") {
      return { action: "blocked_by_policy", retryEligible: false };
    }
    const retryableFailure = isRetryableFetchFailure(state.lastAttempt);
    const isUnavailable = lastOutcome === "unavailable";
    const retryEligible = retryableFailure || isUnavailable;
    if (options.refresh) {
      return { action: "enqueue_fetch", retryEligible };
    }
    if (
      (options.retryFailed && retryableFailure) ||
      (options.retryFailed && options.retryUnavailable && isUnavailable)
    ) {
      return { action: "enqueue_fetch", retryEligible };
    }
    return { action: "already_attempted", retryEligible };
  }

  return { action: "enqueue_fetch", retryEligible: false };
}

export type SourceSummaryRow = Awaited<
  ReturnType<typeof listSourceSummaries>
>[number];
export type FetchAttemptRow = Awaited<
  ReturnType<typeof listFetchAttemptsForSource>
>[number];

export async function inspectOneGuide(
  guide: ManifestGuideRef,
  spec: PilotBatchConnectorSpec,
  institutionId: string,
  summaryByUrl: Map<string, SourceSummaryRow>,
  reviewQueueIds: Set<string>,
  attemptsOut: Map<string, { code: string; attempts: FetchAttemptRow[] }>,
  latestOnly = false,
  tx?: DbTransaction,
): Promise<GuideInspection> {
  const host = normalizeHost(guide.guideUrl);
  const summary = summaryByUrl.get(guide.guideUrl) ?? null;
  const sourceRow = summary?.source ?? null;

  if (!sourceRow) {
    return {
      code: guide.code,
      discoveredTitle: guide.title,
      courseYear: guide.courseYear,
      discoveredCredits: guide.credits,
      discoveredPeriod: guide.period,
      ...(guide.status !== undefined ? { discoveredStatus: guide.status } : {}),
      guideUrl: guide.guideUrl,
      host,
      registered: false,
      sourceId: null,
      sourceStatus: null,
      policy: { ok: false, issues: ["source_missing"] },
      attemptCount: 0,
      lastAttempt: null,
      captureCount: 0,
      latestCapture: null,
      capture: null,
      extraction: null,
      evidence: null,
      review: null,
      checks: {
        policyOk: false,
        captureOk: false,
        extractionIntegrityOk: false,
        extractionCriticalOk: false,
        piiCleanOk: false,
        reviewQueueOk: false,
      },
      batchStatus: "absent",
      blockingReasons: ["source_not_registered"],
    };
  }

  const policy = checkSourcePolicy(sourceRow, spec, institutionId);
  const [attempts, captures, latestContent] = await Promise.all([
    listFetchAttemptsForSource(sourceRow.id, tx, latestOnly ? 1 : undefined),
    listCapturesForSource(sourceRow.id, tx, latestOnly ? 1 : undefined),
    latestOnly
      ? getLatestContentCapture(sourceRow.id, guide.guideUrl, tx)
      : null,
  ]);
  attemptsOut.set(sourceRow.id, { code: guide.code, attempts });

  const latestAttempt = attempts[0] ?? null;
  const latestCapture = captures[0] ?? null;
  const latestDownloaded =
    latestContent ??
    captures.find((cap) => cap.status === "downloaded") ??
    null;

  let extractionRow: Awaited<
    ReturnType<typeof getLatestExtractionForCapture>
  > | null = null;
  let fragments: Awaited<ReturnType<typeof listFragmentsForExtraction>> = [];
  let latestReview: Awaited<ReturnType<typeof getLatestCaptureReview>> | null =
    null;
  let purgeRow: Awaited<ReturnType<typeof getCapturePurge>> | null = null;

  if (latestDownloaded) {
    [extractionRow, latestReview, purgeRow] = await Promise.all([
      getLatestExtractionForCapture(latestDownloaded.id, tx),
      getLatestCaptureReview(latestDownloaded.id, tx),
      getCapturePurge(latestDownloaded.id, tx),
    ]);
    if (extractionRow) {
      fragments = await listFragmentsForExtraction(extractionRow.id, tx);
    }
  }

  const blockingReasons: string[] = [];
  if (!policy.ok) {
    blockingReasons.push(...policy.issues.map((i) => `policy:${i}`));
  }

  let captureOk = false;
  if (!latestDownloaded) {
    if (latestCapture) {
      blockingReasons.push(`capture_status:${latestCapture.status}`);
    } else if (latestAttempt) {
      blockingReasons.push(
        `last_attempt:${latestAttempt.outcome}${latestAttempt.errorCode ? `(${latestAttempt.errorCode})` : ""}`,
      );
    } else {
      blockingReasons.push("capture_missing");
    }
  } else {
    const capIssues: string[] = [];
    if (
      latestDownloaded.httpStatus === null ||
      latestDownloaded.httpStatus < 200 ||
      latestDownloaded.httpStatus >= 300
    ) {
      capIssues.push(`http_status:${String(latestDownloaded.httpStatus)}`);
    }
    if (
      !latestDownloaded.fileKey ||
      !CAPTURE_FILE_KEY_PATTERN.test(latestDownloaded.fileKey)
    ) {
      capIssues.push("file_key_invalid");
    }
    if (
      latestDownloaded.fileSizeBytes === null ||
      latestDownloaded.fileSizeBytes <= 0
    ) {
      capIssues.push("file_size_empty");
    }
    if (
      !latestDownloaded.fileSha256 ||
      !SHA256_HEX_PATTERN.test(latestDownloaded.fileSha256)
    ) {
      capIssues.push("file_sha256_invalid");
    }
    if (
      !latestDownloaded.normalizedTextSha256 ||
      !SHA256_HEX_PATTERN.test(latestDownloaded.normalizedTextSha256)
    ) {
      capIssues.push("normalized_text_hash_invalid");
    }
    const storedNormalizer = latestDownloaded.normalizerVersion;
    if (
      storedNormalizer !== spec.normalizerVersion &&
      !(
        storedNormalizer &&
        spec.retainedCaptureNormalizerVersions?.includes(storedNormalizer)
      )
    ) {
      capIssues.push(
        `normalizer_version_mismatch:${String(latestDownloaded.normalizerVersion)}`,
      );
    }
    if (purgeRow) {
      capIssues.push(`original_purged:${purgeRow.reason}`);
    }
    captureOk = capIssues.length === 0;
    if (!captureOk) {
      blockingReasons.push(...capIssues.map((i) => `capture:${i}`));
    }
  }

  const fragmentsByField: Record<string, number> = {};
  for (const frag of fragments) {
    fragmentsByField[frag.field] = (fragmentsByField[frag.field] ?? 0) + 1;
  }
  const piiLeaks = detectPiiLeaks(fragments, spec.piiLeakChecks);
  const piiCleanOk = extractionRow ? piiLeaks.length === 0 : false;
  const criticalFieldsCovered = spec.criticalFields.every(
    (field) => (fragmentsByField[field] ?? 0) > 0,
  );

  let extractionIntegrityOk = false;
  let extractionCriticalOk = false;

  if (!extractionRow) {
    if (latestDownloaded) blockingReasons.push("extraction_missing");
  } else {
    const integrityIssues: string[] = [];
    const qualityIssues: string[] = [];

    if (extractionRow.extractorVersion !== spec.extractorVersion) {
      integrityIssues.push(
        `extractor_version_mismatch:${extractionRow.extractorVersion}`,
      );
    }
    if (extractionRow.profileId !== spec.connectorId) {
      integrityIssues.push(`profile_mismatch:${extractionRow.profileId}`);
    }
    if (extractionRow.qualityReport.privateCourseCatalogue) {
      integrityIssues.push("private_course_catalogue_blocked");
    }
    const fields = extractionRow.extractedFields;
    if (fields.code?.trim() !== guide.code) {
      integrityIssues.push(
        `extracted_code_mismatch:${String(fields.code)}!=expected_${guide.code}`,
      );
    }
    if (!fields.title?.trim()) {
      integrityIssues.push("title_missing");
    }
    if (!fields.credits?.value?.trim() || !fields.credits?.system?.trim()) {
      integrityIssues.push("credits_missing");
    }
    if (fragments.length === 0) {
      integrityIssues.push("fragments_empty");
    }
    if (!piiCleanOk) {
      integrityIssues.push(
        `pii_leak_detected:${piiLeaks.map((l) => `${l.field}:${l.rule}`).join(",")}`,
      );
    }

    if (!fields.contents?.trim()) {
      qualityIssues.push("contents_missing");
    }
    for (const criticalField of spec.criticalFields) {
      if ((fragmentsByField[criticalField] ?? 0) === 0) {
        qualityIssues.push(`missing_citation_fragment:${criticalField}`);
      }
    }
    if (extractionRow.qualityReport.missingFields.length > 0) {
      qualityIssues.push(
        `missing_fields:${extractionRow.qualityReport.missingFields.join(",")}`,
      );
    }
    if (extractionRow.qualityReport.needsReview) {
      qualityIssues.push(
        `quality_needs_review:${extractionRow.qualityReport.reasons.join(",")}`,
      );
    }

    extractionIntegrityOk = integrityIssues.length === 0;
    extractionCriticalOk = extractionIntegrityOk && qualityIssues.length === 0;
    blockingReasons.push(
      ...integrityIssues.map((i) => `extraction:${i}`),
      ...qualityIssues.map((i) => `quality:${i}`),
    );
  }

  const latestDecision = (latestReview?.decision ?? "pending") as
    | "pending"
    | "in_review"
    | "published"
    | "rejected";
  const inReviewQueue = latestDownloaded
    ? reviewQueueIds.has(latestDownloaded.id)
    : false;
  const decided =
    latestDecision === "published" || latestDecision === "rejected";
  // Keep the capture closed for enqueue and recovery. A later extraction
  // still needs its own evidence before it can count as reviewed.
  const staleDecision =
    decided &&
    latestReview !== null &&
    extractionRow !== null &&
    !(await captureReviewCoversExtraction(
      latestReview.id,
      extractionRow.id,
      tx,
    ));

  if (latestDownloaded) {
    if (staleDecision) {
      blockingReasons.push("review_before_extraction");
    } else if (decided) {
      blockingReasons.push(`already_reviewed:${latestDecision}`);
    } else if (!inReviewQueue) {
      blockingReasons.push("not_in_review_queue");
    }
  }

  const reviewQueueOk =
    Boolean(latestDownloaded) &&
    latestDecision !== "published" &&
    latestDecision !== "rejected" &&
    inReviewQueue;

  let batchStatus: BatchGuideStatus;
  if (!latestDownloaded) {
    batchStatus = "absent";
  } else if (staleDecision) {
    batchStatus = "extraction_invalid";
  } else if (decided) {
    batchStatus = "reviewed";
  } else if (
    !policy.ok ||
    !captureOk ||
    !extractionIntegrityOk ||
    !piiCleanOk ||
    !inReviewQueue
  ) {
    batchStatus = "extraction_invalid";
  } else if (extractionCriticalOk && latestDecision === "pending") {
    batchStatus = "ready_for_review";
  } else {
    batchStatus = "in_review";
  }

  return {
    code: guide.code,
    discoveredTitle: guide.title,
    courseYear: guide.courseYear,
    discoveredCredits: guide.credits,
    discoveredPeriod: guide.period,
    ...(guide.status !== undefined ? { discoveredStatus: guide.status } : {}),
    guideUrl: guide.guideUrl,
    host,
    registered: true,
    sourceId: sourceRow.id,
    sourceStatus: {
      status: sourceRow.status,
      minIntervalSeconds: sourceRow.minIntervalSeconds,
      robotsStatus: sourceRow.robotsStatus,
      robotsCheckedAt: sourceRow.robotsCheckedAt
        ? new Date(sourceRow.robotsCheckedAt).toISOString()
        : null,
      tdmReservation: sourceRow.tdmReservation,
      legalNoticeUrl: sourceRow.legalNoticeUrl,
    },
    policy,
    attemptCount: attempts.length,
    lastAttempt: latestAttempt
      ? {
          id: latestAttempt.id,
          attemptedAt: new Date(latestAttempt.attemptedAt).toISOString(),
          outcome: latestAttempt.outcome,
          httpStatus: latestAttempt.httpStatus,
          attemptNumber: latestAttempt.attemptNumber,
          errorCode: latestAttempt.errorCode,
          durationMs: latestAttempt.durationMs,
          captureId: latestAttempt.captureId,
          host: latestAttempt.host,
        }
      : null,
    captureCount: latestOnly ? (summary?.captureCount ?? 0) : captures.length,
    latestCapture: latestCapture
      ? {
          id: latestCapture.id,
          status: latestCapture.status,
          capturedAt: new Date(latestCapture.capturedAt).toISOString(),
          httpStatus: latestCapture.httpStatus,
        }
      : null,
    capture: latestDownloaded
      ? {
          captureId: latestDownloaded.id,
          status: latestDownloaded.status,
          capturedAt: new Date(latestDownloaded.capturedAt).toISOString(),
          httpStatus: latestDownloaded.httpStatus,
          contentType: latestDownloaded.contentType,
          fileSizeBytes: latestDownloaded.fileSizeBytes,
          fileKey: latestDownloaded.fileKey,
          fileSha256: latestDownloaded.fileSha256,
          normalizedTextSha256: latestDownloaded.normalizedTextSha256,
          normalizerVersion: latestDownloaded.normalizerVersion,
          originalPurged: Boolean(purgeRow),
        }
      : null,
    extraction: extractionRow
      ? {
          extractionId: extractionRow.id,
          extractorVersion: extractionRow.extractorVersion,
          profileId: extractionRow.profileId,
          extractedAt: new Date(extractionRow.extractedAt).toISOString(),
          code: extractionRow.extractedFields.code,
          title: extractionRow.extractedFields.title,
          credits: extractionRow.extractedFields.credits,
          period: extractionRow.extractedFields.period,
          languages: extractionRow.extractedFields.languages,
          contentsLength: extractionRow.extractedFields.contents?.length ?? 0,
          learningOutcomesLength:
            extractionRow.extractedFields.learningOutcomes?.length ?? 0,
          piiRemovedCount: extractionRow.piiRemovedCount,
          piiBreakdown: extractionRow.piiBreakdown as Record<string, number>,
          qualityReport: extractionRow.qualityReport,
        }
      : null,
    evidence: extractionRow
      ? {
          fragmentCount: fragments.length,
          fragmentsByField,
          criticalFieldsCovered,
          piiLeakCount: piiLeaks.length,
          piiLeaks,
        }
      : null,
    review: latestDownloaded
      ? {
          latestDecision,
          inReviewQueue,
          decidedAt: latestReview?.decidedAt
            ? new Date(latestReview.decidedAt).toISOString()
            : null,
          reviewUrlPath: `/equipo/revision?captura=${latestDownloaded.id}#selected-capture`,
        }
      : null,
    checks: {
      policyOk: policy.ok,
      captureOk,
      extractionIntegrityOk,
      extractionCriticalOk,
      piiCleanOk,
      reviewQueueOk,
    },
    batchStatus,
    blockingReasons,
  };
}

export function findDuplicates(values: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([value]) => value)
    .sort();
}

export function buildHostCadenceAudit(
  attemptsBySource: Map<string, { code: string; attempts: FetchAttemptRow[] }>,
  defaultHost: string,
  spec: Pick<
    PilotBatchConnectorSpec,
    "minIntervalSeconds" | "cadenceAuditNote"
  >,
): Record<string, HostCadenceEntry> {
  const byHost = new Map<
    string,
    { code: string; attemptedAtMs: number; attemptedAt: string }[]
  >();

  for (const { code, attempts } of attemptsBySource.values()) {
    for (const attempt of attempts) {
      const host = (attempt.host || defaultHost).toLowerCase();
      const list = byHost.get(host) ?? [];
      list.push({
        code,
        attemptedAtMs: new Date(attempt.attemptedAt).getTime(),
        attemptedAt: new Date(attempt.attemptedAt).toISOString(),
      });
      byHost.set(host, list);
    }
  }

  if (byHost.size === 0) {
    byHost.set(defaultHost.toLowerCase(), []);
  }

  const audit: Record<string, HostCadenceEntry> = {};
  for (const [host, rows] of byHost.entries()) {
    const sorted = [...rows].sort((a, b) => a.attemptedAtMs - b.attemptedAtMs);
    const transitions: HostCadenceEntry["transitions"] = [];
    let minDelta: number | null = null;
    let crossGuideTransitions = 0;

    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (!prev || !curr) continue;
      const delta = curr.attemptedAtMs - prev.attemptedAtMs;
      const crossGuide = prev.code !== curr.code;
      if (crossGuide) crossGuideTransitions++;
      if (minDelta === null || delta < minDelta) minDelta = delta;
      transitions.push({
        fromCode: prev.code,
        toCode: curr.code,
        crossGuide,
        attemptedAtDeltaMs: delta,
      });
    }

    audit[host] = {
      policyMinIntervalSeconds: spec.minIntervalSeconds,
      attemptCount: sorted.length,
      minTransitionDeltaMs: minDelta,
      crossGuideTransitions,
      transitions,
      note: spec.cadenceAuditNote,
    };
  }
  return audit;
}

export function summarizeQuality(
  guides: readonly GuideInspection[],
): BatchQualitySummary {
  let cleanQualityCount = 0;
  let needsReviewCount = 0;
  const missingFieldCounts: Record<string, number> = {};
  const doubtfulFieldCounts: Record<string, number> = {};
  let minFragments: number | null = null;
  let maxFragments: number | null = null;
  let minPii: number | null = null;
  let maxPii: number | null = null;
  let totalPiiRemoved = 0;
  let totalPiiLeaks = 0;

  for (const guide of guides) {
    if (!guide.extraction || !guide.evidence) continue;
    if (guide.extraction.qualityReport.needsReview) {
      needsReviewCount++;
    } else {
      cleanQualityCount++;
    }
    for (const field of guide.extraction.qualityReport.missingFields) {
      missingFieldCounts[field] = (missingFieldCounts[field] ?? 0) + 1;
    }
    for (const issue of guide.extraction.qualityReport.doubtfulFields) {
      doubtfulFieldCounts[issue.field] =
        (doubtfulFieldCounts[issue.field] ?? 0) + 1;
    }
    const fragCount = guide.evidence.fragmentCount;
    minFragments =
      minFragments === null ? fragCount : Math.min(minFragments, fragCount);
    maxFragments =
      maxFragments === null ? fragCount : Math.max(maxFragments, fragCount);

    const pii = guide.extraction.piiRemovedCount;
    minPii = minPii === null ? pii : Math.min(minPii, pii);
    maxPii = maxPii === null ? pii : Math.max(maxPii, pii);
    totalPiiRemoved += pii;
    totalPiiLeaks += guide.evidence.piiLeakCount;
  }

  return {
    cleanQualityCount,
    needsReviewCount,
    missingFieldCounts,
    doubtfulFieldCounts,
    fragmentCountRange:
      minFragments !== null && maxFragments !== null
        ? { min: minFragments, max: maxFragments }
        : null,
    piiRemovedRange:
      minPii !== null && maxPii !== null ? { min: minPii, max: maxPii } : null,
    totalPiiRemoved,
    totalPiiLeaks,
  };
}

export function summarizeEnqueueCounts(
  rows: readonly EnqueueGuideOutcome[],
): BatchEnqueueCounts {
  return {
    discovered: rows.length,
    enqueuedFetch: rows.filter((r) => r.outcome === "enqueued").length,
    duplicateFetch: rows.filter((r) => r.outcome === "duplicate").length,
    deferredByLimit: rows.filter((r) => r.outcome === "deferred_by_limit")
      .length,
    enqueuedExtract: rows.filter((r) => r.outcome === "extract_enqueued")
      .length,
    duplicateExtract: rows.filter((r) => r.outcome === "extract_duplicate")
      .length,
    alreadyCapturedAndExtracted: rows.filter(
      (r) => r.outcome === "already_captured_and_extracted",
    ).length,
    alreadyReviewed: rows.filter((r) => r.outcome === "already_reviewed")
      .length,
    alreadyAttempted: rows.filter((r) => r.outcome === "already_attempted")
      .length,
    blockedByPolicy: rows.filter((r) => r.outcome === "blocked_by_policy")
      .length,
  };
}

const manifestText = z.string().nullish();
const manifestJobId = z.uuid().toLowerCase();
const manifestJob = z.object({ jobId: manifestJobId }).nullish();
const manifestGuide = z
  .object({
    code: z.string().trim().min(1),
    guideUrl: z.string().min(1),
    title: manifestText,
    discoveredTitle: manifestText,
    courseYear: manifestText,
    credits: manifestText,
    discoveredCredits: manifestText,
    period: manifestText,
    discoveredPeriod: manifestText,
    language: manifestText,
    status: manifestText,
    discoveredStatus: manifestText,
    sourceId: z.string().trim().min(1).nullish(),
    fetchJobId: manifestJobId.nullish(),
    extractJobId: manifestJobId.nullish(),
    jobs: z
      .object({ fetchJob: manifestJob, extractJob: manifestJob })
      .optional(),
  })
  .refine(
    (row) =>
      (!row.fetchJobId ||
        !row.jobs?.fetchJob ||
        row.fetchJobId === row.jobs.fetchJob.jobId) &&
      (!row.extractJobId ||
        !row.jobs?.extractJob ||
        row.extractJobId === row.jobs.extractJob.jobId),
  )
  .transform(
    (row): ManifestGuideRef => ({
      code: row.code,
      guideUrl: row.guideUrl,
      title: (row.title ?? row.discoveredTitle ?? "").trim(),
      courseYear: row.courseYear ?? null,
      credits: row.credits ?? row.discoveredCredits ?? null,
      period: row.period ?? row.discoveredPeriod ?? null,
      language: row.language ?? null,
      status: row.status ?? row.discoveredStatus,
      sourceId: row.sourceId ?? null,
      fetchJobId: row.fetchJobId ?? row.jobs?.fetchJob?.jobId ?? null,
      extractJobId: row.extractJobId ?? row.jobs?.extractJob?.jobId ?? null,
    }),
  );

const manifestScope = z.object({
  policyId: z.string(),
  connector: z.string(),
  listingUrl: z.string(),
  academicYear: z.string(),
  planCode: z.string(),
  centreCode: z.string().optional(),
  sigmaAcademicYear: z.string().optional(),
});
const scopeKeys = manifestScope.keyof().options;
function matchesManifestScope(
  scope: Partial<z.infer<typeof manifestScope>>,
  expected: z.infer<typeof manifestScope>,
) {
  return scopeKeys.every((key) => {
    const value = scope[key];
    if (value === undefined || value === expected[key]) return true;
    if (key !== "academicYear" || !expected.sigmaAcademicYear) return false;
    // Both CLI spellings refer to the same SIGMA year. Validate the range
    // before comparing its start so an inconsistent end year cannot pass.
    try {
      const year = parseAcademicYearArg(value, { allowSingleYear: true });
      return toSigmaAcademicYear(year) === expected.sigmaAcademicYear;
    } catch {
      return false;
    }
  });
}

const manifestSection = z.object({
  scope: manifestScope.partial().optional(),
  guides: z.array(manifestGuide).min(1),
});
const pilotManifest = manifestSection.partial().extend({
  enqueue: manifestSection.optional(),
  verification: manifestSection.optional(),
});

export function readManifestReferences(
  manifestPath: string,
  expected: z.infer<typeof manifestScope>,
  validateGuides: (guides: readonly ManifestGuideRef[]) => void,
): { guides: ManifestGuideRef[]; listingUrl: string } {
  const contents = readFileSync(manifestPath, "utf8");
  let raw: unknown;
  try {
    raw = JSON.parse(contents);
  } catch {
    failPilotBatch("Invalid manifest JSON");
  }
  const parsed = pilotManifest.safeParse(raw);
  if (!parsed.success) failPilotBatch("Invalid pilot manifest or guide entry");

  const manifest = parsed.data;
  const guides =
    manifest.guides ??
    manifest.enqueue?.guides ??
    manifest.verification?.guides;
  if (!guides?.length) {
    failPilotBatch("Manifest file contains no guide entries");
  }
  // Discovery diagnostics can contain untrusted values. Never forward them
  // to the CLI. All other sections must repeat these canonical code/URL pairs.
  try {
    validateGuides(guides);
  } catch {
    failPilotBatch("Invalid guide identity in pilot manifest");
  }
  const urls = new Map(guides.map((guide) => [guide.code, guide.guideUrl]));
  const jobOwners = new Map<string, string>();
  for (const section of [manifest, manifest.enqueue, manifest.verification]) {
    const scope = section?.scope;
    if (scope && !matchesManifestScope(scope, expected)) {
      failPilotBatch("Manifest does not match the requested scope");
    }
    if (!section?.guides) continue;
    const rows = section.guides;
    if (
      findDuplicates(rows.map((g) => g.code)).length ||
      findDuplicates(rows.map((g) => g.guideUrl)).length
    ) {
      failPilotBatch("Duplicate manifest guide code or guideUrl");
    }
    if (
      rows.length !== guides.length ||
      rows.some((row) => urls.get(row.code) !== row.guideUrl)
    ) {
      failPilotBatch("Manifest sections disagree on guide identities");
    }
    for (const row of rows) {
      for (const id of [row.fetchJobId, row.extractJobId]) {
        if (!id) continue;
        const owner = jobOwners.get(id);
        if (owner !== undefined && owner !== row.code) {
          failPilotBatch("Manifest job refers to multiple guides");
        }
        jobOwners.set(id, row.code);
      }
    }
  }
  // The verification section records the latest jobs after recovery passes.
  return {
    guides: attachManifestJobs(
      guides,
      manifest.verification?.guides.filter(
        (row) => row.fetchJobId || row.extractJobId,
      ),
    ),
    listingUrl: expected.listingUrl,
  };
}

export function attachManifestJobs(
  discovered: ManifestGuideRef[],
  references?: readonly ManifestGuideRef[],
): ManifestGuideRef[] {
  if (!references) return discovered;
  const byUrl = new Map(references.map((ref) => [ref.guideUrl, ref]));
  return discovered.map((guide) => {
    const ref = byUrl.get(guide.guideUrl);
    if (!ref || ref.code !== guide.code) return guide;
    return {
      ...guide,
      fetchJobId: ref.fetchJobId ?? null,
      extractJobId: ref.extractJobId ?? null,
    };
  });
}

export async function inspectBatchGuides(input: {
  spec: PilotBatchConnectorSpec;
  institutionId: string;
  guides: ManifestGuideRef[];
  expectedCount?: number;
  listingUrl: string;
  includeJobInfo: boolean | "manifest";
}): Promise<{
  counts: BatchVerificationCounts;
  duplicates: BatchDuplicatesAudit;
  qualitySummary: BatchQualitySummary;
  hostCadenceAudit: Record<string, HostCadenceEntry>;
  allCleanReady: boolean;
  allPendingInReviewQueue: boolean;
  guides: GuideInspection[];
}> {
  const urls = input.guides.map((guide) => guide.guideUrl);
  const [summaries, reviewQueue] = await Promise.all([
    listSourceSummaries(urls),
    listReviewQueue(undefined, undefined, urls),
  ]);
  const summaryByUrl = new Map(summaries.map((row) => [row.source.url, row]));
  const reviewQueueIds = new Set(reviewQueue.map((row) => row.id));
  const attemptsBySource = new Map<
    string,
    { code: string; attempts: FetchAttemptRow[] }
  >();

  const inspected: GuideInspection[] = [];
  for (const guide of input.guides) {
    const state = await inspectOneGuide(
      guide,
      input.spec,
      input.institutionId,
      summaryByUrl,
      reviewQueueIds,
      attemptsBySource,
    );
    if (input.includeJobInfo && (guide.fetchJobId || guide.extractJobId)) {
      let fetchJob: NonNullable<GuideInspection["jobs"]>["fetchJob"] = null;
      let extractJob: NonNullable<GuideInspection["jobs"]>["extractJob"] = null;
      // Only a directed recovery records the job UUID on a successful attempt.
      // Use the source resolved by canonical URL, not the shared POST endpoint.
      // getJobInfo exposes no payload to link an extraction from a file.
      const fromFile = input.includeJobInfo === "manifest";
      const linkedFetch =
        fromFile &&
        state.sourceId &&
        guide.fetchJobId &&
        attemptsBySource
          .get(state.sourceId)
          ?.attempts.some(
            (attempt) =>
              attempt.id === guide.fetchJobId &&
              attempt.sourceId === state.sourceId &&
              attempt.outcome === "downloaded",
          );
      if (guide.fetchJobId && (!fromFile || linkedFetch)) {
        const info = await getJobInfo(sourceFetchJob, guide.fetchJobId);
        if (!fromFile || info?.id === guide.fetchJobId) {
          fetchJob = {
            jobId: guide.fetchJobId,
            status: info?.status ?? "not_found",
            retryCount: info?.retryCount ?? null,
            completedOn: info?.completedOn
              ? new Date(info.completedOn).toISOString()
              : null,
          };
        }
      }
      if (guide.extractJobId && !fromFile) {
        const info = await getJobInfo(sourceExtractJob, guide.extractJobId);
        extractJob = {
          jobId: guide.extractJobId,
          status: info?.status ?? "not_found",
          retryCount: info?.retryCount ?? null,
          completedOn: info?.completedOn
            ? new Date(info.completedOn).toISOString()
            : null,
        };
      }
      state.jobs = { fetchJob, extractJob };
    }
    inspected.push(state);
  }

  const duplicateDiscoveredCodes = findDuplicates(
    input.guides.map((g) => g.code),
  );
  const duplicateGuideUrls = findDuplicates(
    input.guides.map((g) => g.guideUrl),
  );
  const duplicateSourceIds = findDuplicates(
    inspected.map((g) => g.sourceId).filter((id): id is string => Boolean(id)),
  );
  const duplicateExtractedCodes = findDuplicates(
    inspected
      .map((g) => g.extraction?.code?.trim())
      .filter((code): code is string => Boolean(code)),
  );
  const mismatchedExtractedCodes = inspected
    .filter((g) => g.extraction && g.extraction.code?.trim() !== g.code)
    .map((g) => g.code);
  const hasDuplicates =
    duplicateDiscoveredCodes.length > 0 ||
    duplicateGuideUrls.length > 0 ||
    duplicateSourceIds.length > 0 ||
    duplicateExtractedCodes.length > 0 ||
    mismatchedExtractedCodes.length > 0;

  const counts: BatchVerificationCounts = {
    discovered: inspected.length,
    expectedCount: input.expectedCount ?? null,
    expectedCountMatches:
      input.expectedCount !== undefined
        ? inspected.length === input.expectedCount
        : null,
    registered: inspected.filter((g) => g.registered).length,
    captured: inspected.filter((g) => g.capture !== null).length,
    extracted: inspected.filter((g) => g.extraction !== null).length,
    readyForReview: inspected.filter(
      (g) => g.batchStatus === "ready_for_review",
    ).length,
    inReview: inspected.filter((g) => g.batchStatus === "in_review").length,
    reviewed: inspected.filter((g) => g.batchStatus === "reviewed").length,
    extractionInvalid: inspected.filter(
      (g) => g.batchStatus === "extraction_invalid",
    ).length,
    absent: inspected.filter((g) => g.batchStatus === "absent").length,
    inReviewQueue: inspected.filter((g) => g.review?.inReviewQueue).length,
  };

  const qualitySummary = summarizeQuality(inspected);
  const defaultHost = normalizeHost(input.listingUrl);
  const hostCadenceAudit = buildHostCadenceAudit(
    attemptsBySource,
    defaultHost,
    input.spec,
  );
  const expectedOk =
    counts.expectedCountMatches === null || counts.expectedCountMatches;

  const allCleanReady =
    inspected.length > 0 &&
    expectedOk &&
    !hasDuplicates &&
    qualitySummary.totalPiiLeaks === 0 &&
    counts.readyForReview === inspected.length;

  const allPendingInReviewQueue =
    inspected.length > 0 &&
    expectedOk &&
    !hasDuplicates &&
    qualitySummary.totalPiiLeaks === 0 &&
    counts.absent === 0 &&
    counts.extractionInvalid === 0 &&
    counts.reviewed === 0 &&
    counts.readyForReview + counts.inReview === inspected.length &&
    counts.inReviewQueue === inspected.length;

  return {
    counts,
    duplicates: {
      duplicateDiscoveredCodes,
      duplicateGuideUrls,
      duplicateSourceIds,
      duplicateExtractedCodes,
      mismatchedExtractedCodes,
      hasDuplicates,
    },
    qualitySummary,
    hostCadenceAudit,
    allCleanReady,
    allPendingInReviewQueue,
    guides: inspected,
  };
}

/** Guides already read whose last visit is older than `before`. */
export type GuideRecheck = { before: Date; maxPerRun: number };

/**
 * Asks again for the guides that have gone longest without a visit. It only
 * uses what new guides leave of the run. The fetcher keeps the known capture if
 * the text is the same. Otherwise it stores another one, which waits for review.
 */
async function enqueueStaleGuides(
  stale: { index: number; sourceId: string; visitedAt: string }[],
  results: (ManifestGuideRef & EnqueueGuideOutcome)[],
  limit: number,
  options: { signal?: AbortSignal; jobPriority?: number },
): Promise<void> {
  const oldest = stale
    .sort((a, b) => a.visitedAt.localeCompare(b.visitedAt))
    .slice(0, Math.max(0, limit));
  for (const { index, sourceId } of oldest) {
    if (options.signal?.aborted) return;
    const row = results[index];
    if (!row) continue;
    const queued = await enqueue(
      sourceFetchJob,
      { sourceId },
      { priority: options.jobPriority },
    );
    results[index] = {
      ...row,
      action: "enqueue_fetch",
      outcome: queued.enqueued ? "enqueued" : "duplicate",
      refreshed: true,
      fetchJobId: queued.enqueued ? queued.jobId : null,
    };
  }
}

export async function enqueueBatchGuides(input: {
  spec: PilotBatchConnectorSpec;
  guides: ManifestGuideRef[];
  institutionId: string;
  options: {
    retryFailed: boolean;
    retryUnavailable: boolean;
    refresh: boolean;
    allowPrivateAddresses: boolean;
    recoverAttemptId?: string;
    maxNewFetchesPerRun?: number;
    /** Downloads still queued from an earlier run use up the limit too. */
    limitIncludesQueued?: boolean;
    recheck?: GuideRecheck;
    signal?: AbortSignal;
    jobPriority?: number;
  };
}): Promise<(ManifestGuideRef & EnqueueGuideOutcome)[]> {
  const { recoverAttemptId } = input.options;
  if (
    recoverAttemptId !== undefined &&
    (input.guides.length !== 1 ||
      input.options.refresh ||
      input.options.retryFailed ||
      input.options.retryUnavailable)
  ) {
    failPilotBatch("Directed recovery must be the only action on one guide");
  }
  const initialSummaries = await listSourceSummaries(
    input.guides.map((guide) => guide.guideUrl),
  );
  const summaryByUrl = new Map(
    initialSummaries.map((row) => [row.source.url, row]),
  );
  const reviewQueueIds = new Set<string>();
  const attemptsScratch = new Map<
    string,
    { code: string; attempts: FetchAttemptRow[] }
  >();
  const results: (ManifestGuideRef & EnqueueGuideOutcome)[] = [];
  let newFetchBudgetUsed = 0;
  const { recheck } = input.options;
  const stale: { index: number; sourceId: string; visitedAt: string }[] = [];

  for (const guide of input.guides) {
    if (input.options.signal?.aborted) break;
    let preexisting = false;
    let sourceRow = summaryByUrl.get(guide.guideUrl)?.source ?? null;

    if (sourceRow) {
      preexisting = true;
    } else {
      if (recoverAttemptId !== undefined) {
        failPilotBatch("Directed recovery requires a registered source");
      }
      try {
        sourceRow = await registerSource({
          institutionId: input.institutionId,
          url: guide.guideUrl,
          kind: input.spec.sourceKind,
          connector: input.spec.connectorId,
          minIntervalSeconds: input.spec.minIntervalSeconds,
          legalNoticeUrl: input.spec.legalNoticeUrl,
          ...(input.options.allowPrivateAddresses
            ? { allowPrivateAddresses: true }
            : {}),
        });
        summaryByUrl.set(guide.guideUrl, {
          source: sourceRow,
          lastAttempt: null,
          captureCount: 0,
        });
      } catch (error) {
        const causeCode = (error as { cause?: { code?: string } })?.cause?.code;
        if (causeCode !== "23505") throw error;
        preexisting = true;
        const [found] = await listSourceSummaries([guide.guideUrl]);
        if (!found) {
          failPilotBatch(
            `Unique conflict registering ${guide.code}, but source was not found on reload`,
          );
        }
        sourceRow = found.source;
        summaryByUrl.set(guide.guideUrl, found);
      }
    }

    const state = await inspectOneGuide(
      guide,
      input.spec,
      input.institutionId,
      summaryByUrl,
      reviewQueueIds,
      attemptsScratch,
      true,
    );
    if (input.options.signal?.aborted) break;
    if (
      recoverAttemptId !== undefined &&
      !canRecoverGuideAttempt(state, input.spec.connectorId, recoverAttemptId)
    ) {
      failPilotBatch("Attempt is no longer eligible for directed recovery");
    }
    const { action, retryEligible } = planGuideActionForSpec(
      state,
      {
        retryFailed: input.options.retryFailed,
        retryUnavailable: input.options.retryUnavailable,
        refresh: input.options.refresh || recoverAttemptId !== undefined,
      },
      input.spec,
    );

    if (action === "blocked_by_policy") {
      results.push({
        ...guide,
        sourceId: sourceRow.id,
        preexisting,
        action,
        outcome: "blocked_by_policy",
        retried: false,
        refreshed: false,
        retryEligible: false,
        captureId: state.capture?.captureId ?? null,
        extractionId: state.extraction?.extractionId ?? null,
        fetchJobId: null,
        extractJobId: null,
        policyIssues: state.policy.issues,
        lastAttemptOutcome: state.lastAttempt?.outcome ?? null,
        lastErrorCode: state.lastAttempt?.errorCode ?? null,
      });
      continue;
    }

    if (
      action === "already_reviewed" ||
      action === "already_captured_and_extracted" ||
      action === "already_attempted"
    ) {
      const visitedAt = state.lastAttempt?.attemptedAt;
      if (
        recheck &&
        state.capture &&
        visitedAt &&
        new Date(visitedAt) < recheck.before
      )
        stale.push({
          index: results.length,
          sourceId: sourceRow.id,
          visitedAt,
        });
      results.push({
        ...guide,
        sourceId: sourceRow.id,
        preexisting,
        action,
        outcome: action,
        retried: false,
        refreshed: false,
        retryEligible,
        captureId: state.capture?.captureId ?? null,
        extractionId: state.extraction?.extractionId ?? null,
        fetchJobId: null,
        extractJobId: null,
        policyIssues: [],
        lastAttemptOutcome: state.lastAttempt?.outcome ?? null,
        lastErrorCode: state.lastAttempt?.errorCode ?? null,
      });
      continue;
    }

    if (action === "enqueue_extract") {
      const captureId = state.capture?.captureId;
      if (!captureId) {
        failPilotBatch(
          `Cannot enqueue extract without captureId for ${guide.code}`,
        );
      }
      // Reconciliation can run between the download commit and the fetch
      // job's retry. Only a directed download uses the fetch job UUID as its
      // attempt ID. Keep its checks even if this enqueue wins the singleton.
      const attempt = state.lastAttempt;
      const owner =
        !state.extraction &&
        attempt?.outcome === "downloaded" &&
        attempt.captureId === captureId
          ? await getJobInfo(sourceFetchJob, attempt.id)
          : null;
      const queued = await enqueue(
        sourceExtractJob,
        owner
          ? {
              captureId,
              recoverySourceId: sourceRow.id,
              recoveryAttemptId: owner.id,
            }
          : { captureId },
        { priority: input.options.jobPriority },
      );
      results.push({
        ...guide,
        sourceId: sourceRow.id,
        preexisting,
        action,
        outcome: queued.enqueued ? "extract_enqueued" : "extract_duplicate",
        retried: false,
        refreshed: false,
        retryEligible: false,
        captureId,
        extractionId: state.extraction?.extractionId ?? null,
        fetchJobId: null,
        extractJobId: queued.enqueued ? queued.jobId : null,
        policyIssues: [],
        lastAttemptOutcome: state.lastAttempt?.outcome ?? null,
        lastErrorCode: state.lastAttempt?.errorCode ?? null,
      });
      continue;
    }

    if (
      input.options.maxNewFetchesPerRun !== undefined &&
      newFetchBudgetUsed >= input.options.maxNewFetchesPerRun
    ) {
      results.push({
        ...guide,
        sourceId: sourceRow.id,
        preexisting,
        action,
        outcome: "deferred_by_limit",
        retried: false,
        refreshed: false,
        retryEligible,
        captureId: state.capture?.captureId ?? null,
        extractionId: state.extraction?.extractionId ?? null,
        fetchJobId: null,
        extractJobId: null,
        policyIssues: [],
        lastAttemptOutcome: state.lastAttempt?.outcome ?? null,
        lastErrorCode: state.lastAttempt?.errorCode ?? null,
      });
      continue;
    }

    const queued = await enqueue(
      sourceFetchJob,
      {
        sourceId: sourceRow.id,
        ...(recoverAttemptId === undefined ? {} : { recoverAttemptId }),
      },
      { priority: input.options.jobPriority },
    );
    if (queued.enqueued || input.options.limitIncludesQueued) {
      newFetchBudgetUsed += 1;
    }
    const hadPriorAttempt = state.attemptCount > 0 || state.captureCount > 0;
    results.push({
      ...guide,
      sourceId: sourceRow.id,
      preexisting,
      action,
      outcome: queued.enqueued ? "enqueued" : "duplicate",
      retried: hadPriorAttempt && !input.options.refresh,
      refreshed: input.options.refresh && Boolean(state.capture),
      retryEligible,
      captureId: state.capture?.captureId ?? null,
      extractionId: state.extraction?.extractionId ?? null,
      fetchJobId: queued.enqueued ? queued.jobId : null,
      extractJobId: null,
      policyIssues: [],
      lastAttemptOutcome: state.lastAttempt?.outcome ?? null,
      lastErrorCode: state.lastAttempt?.errorCode ?? null,
    });
  }

  if (recheck)
    await enqueueStaleGuides(
      stale,
      results,
      Math.min(
        recheck.maxPerRun,
        (input.options.maxNewFetchesPerRun ?? Number.POSITIVE_INFINITY) -
          newFetchBudgetUsed,
      ),
      input.options,
    );
  return results;
}

type BatchOutputPaths = {
  mode: BatchMode;
  manifestPath?: string;
  summaryMarkdownPath?: string;
};

function enqueueOutputKey(path: string): string {
  const file = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (file && (!file.isFile() || file.nlink !== 1n)) {
    failPilotBatch("Enqueue reports require regular files without links");
  }
  if (file) return `${file.dev}:${file.ino}`;
  // For new files, compare the actual directory and allow for volumes
  // that ignore case or normalize Unicode in file names.
  const parent = statSync(dirname(path), { bigint: true });
  return `${parent.dev}:${parent.ino}:${basename(path).normalize().toLowerCase()}`;
}

export function validateEnqueueOutputs(options: BatchOutputPaths): void {
  if (options.mode !== "enqueue" || !options.summaryMarkdownPath) return;
  const summary = enqueueOutputKey(options.summaryMarkdownPath);
  if (
    options.manifestPath &&
    enqueueOutputKey(options.manifestPath) === summary
  ) {
    failPilotBatch("--manifest and --summary-markdown require separate files");
  }
}

function writeEnqueueSummary(path: string, markdown: string): void {
  // Replacing a previous report must not inherit its potentially wider mode.
  const directory = mkdtempSync(join(dirname(path), ".enqueue-"));
  const temp = join(directory, "summary.md");
  try {
    writeFileSync(temp, markdown, { flag: "wx", mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function writeOptionalBatchOutputs(
  input: BatchOutputPaths & {
    payload: unknown;
    summaryMarkdown: string;
  },
): void {
  validateEnqueueOutputs(input);
  if (input.manifestPath && input.mode !== "verify") {
    writeFileSync(
      input.manifestPath,
      `${JSON.stringify(input.payload, null, 2)}\n`,
      { encoding: "utf8", mode: 0o600 },
    );
  }
  if (input.summaryMarkdownPath && input.mode === "enqueue") {
    writeEnqueueSummary(input.summaryMarkdownPath, input.summaryMarkdown);
  } else if (input.summaryMarkdownPath) {
    writeFileSync(input.summaryMarkdownPath, input.summaryMarkdown, {
      encoding: "utf8",
      mode: 0o600,
    });
  }
}

export function renderVerificationMarkdown(input: {
  heading: string;
  institution: ResolvedInstitution;
  connector: string;
  extractorVersion: string;
  normalizerVersion: string;
  counts: BatchVerificationCounts;
  duplicates: BatchDuplicatesAudit;
  qualitySummary: BatchQualitySummary;
  guides: readonly GuideInspection[];
  extraHeaderLines?: readonly string[];
}): string {
  // Listing fields may come from free text in a manifest. Only echo bounded
  // formats, without interpreting the unit or mapping periods to each other.
  function listingCell(value: string | null, format: RegExp): string {
    const text = value?.trim();
    if (!text) return "—";
    return format.test(text) ? text : "Omitido";
  }
  const listingCredits = /^\d{1,3}(?:[.,]\d{1,3})?(?: ?ECTS)?$/i;
  const listingPeriod =
    /^(?:S?[12]|anual|(?:primer|segundo|[12]º?) (?:semestre|cuatrimestre))$/i;

  const lines: string[] = [
    input.heading,
    "",
    `- Institución: ${input.institution.name} (\`${input.institution.id}\`)`,
    `- Conector / Extractor / Normalizador: \`${input.connector}\` · \`${input.extractorVersion}\` · \`${input.normalizerVersion}\``,
    "Los recuentos se refieren a la última descarga de cada guía. Una decisión anterior a la extracción no la acredita.",
    ...(input.extraHeaderLines ?? []),
    `- Descubiertas: **${input.counts.discovered}**${input.counts.expectedCount !== null ? ` (esperadas: ${input.counts.expectedCount})` : ""} · Registradas: **${input.counts.registered}** · Capturadas: **${input.counts.captured}** · Extraídas: **${input.counts.extracted}**`,
    `- Estados: **${input.counts.readyForReview}** listas · **${input.counts.inReview}** en revisión · **${input.counts.reviewed}** revisadas · **${input.counts.extractionInvalid}** extracción inválida · **${input.counts.absent}** ausentes`,
    `- Cola \`/equipo/revision\`: **${input.counts.inReviewQueue}/${input.counts.discovered}** presentes · Duplicados/mezclas: **${input.duplicates.hasDuplicates ? "SÍ" : "0"}** · PII eliminada: **${input.qualitySummary.totalPiiRemoved}** · Fugas PII: **${input.qualitySummary.totalPiiLeaks}**`,
    `- Calidad: \`needsReview=false\`: **${input.qualitySummary.cleanQualityCount}** · \`needsReview=true\`: **${input.qualitySummary.needsReviewCount}**${input.qualitySummary.fragmentCountRange ? ` · Fragmentos/guía: **${input.qualitySummary.fragmentCountRange.min}–${input.qualitySummary.fragmentCountRange.max}**` : ""}`,
    "",
    "En créditos y periodo, «—» indica que falta el dato. «Omitido» indica que el formato del listado no permite mostrarlo aquí.",
    "",
    "| Código | Estado | Título extraído | Créditos (listado) | Periodo (listado) | Créditos (extracción) | Periodo (extracción) | Idiomas | Frag. | PII | `captureId` | Incidencias |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | --- | --- |",
  ];

  for (const g of input.guides) {
    const title = (g.extraction?.title ?? g.discoveredTitle).replaceAll(
      "|",
      "/",
    );
    const listedCredits = listingCell(g.discoveredCredits, listingCredits);
    const listedPeriod = listingCell(g.discoveredPeriod, listingPeriod);
    const credits = g.extraction?.credits
      ? `${g.extraction.credits.value} ${g.extraction.credits.system}`
      : "—";
    const period = (g.extraction?.period ?? "—").replaceAll("|", "/");
    const langs =
      g.extraction && g.extraction.languages.length > 0
        ? g.extraction.languages.join(", ").replaceAll("|", "/")
        : "—";
    const frags = g.evidence ? String(g.evidence.fragmentCount) : "0";
    const pii = g.extraction ? String(g.extraction.piiRemovedCount) : "0";
    const captureId = g.capture ? `\`${g.capture.captureId}\`` : "—";
    const reasons =
      g.blockingReasons.length > 0
        ? g.blockingReasons.join(", ").replaceAll("|", "/")
        : "—";
    lines.push(
      `| \`${g.code}\` | \`${g.batchStatus}\` | ${title} | ${listedCredits} | ${listedPeriod} | ${credits} | ${period} | ${langs} | ${frags} | ${pii} | ${captureId} | ${reasons} |`,
    );
  }

  return `${lines.join("\n")}\n`;
}

export function renderEnqueueMarkdown(input: {
  heading: string;
  institution: ResolvedInstitution;
  counts: BatchEnqueueCounts;
  guides: readonly EnqueueGuideOutcome[];
  extraHeaderLines?: readonly string[];
}): string {
  const lines: string[] = [
    input.heading,
    "",
    `- Institución: ${input.institution.name} (\`${input.institution.id}\`)`,
    ...(input.extraHeaderLines ?? []),
    `- Descubiertas: **${input.counts.discovered}** · Encoladas fetch: **${input.counts.enqueuedFetch}** (duplicadas en cola: ${input.counts.duplicateFetch}) · Solo extracción: **${input.counts.enqueuedExtract}** (duplicadas: ${input.counts.duplicateExtract})`,
    `- Ya capturadas y extraídas: **${input.counts.alreadyCapturedAndExtracted}** · Capturas ya revisadas: **${input.counts.alreadyReviewed}** · Intentadas previas: **${input.counts.alreadyAttempted}** · Bloqueadas por política: **${input.counts.blockedByPolicy}**`,
    "",
    "| Código | Resultado | `sourceId` | `fetchJobId` | `extractJobId` | Incidencias |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const g of input.guides) {
    const issues = [
      ...g.policyIssues,
      ...(g.lastErrorCode ? [g.lastErrorCode] : []),
    ];
    lines.push(
      `| \`${g.code}\` | \`${g.outcome}\` | ${g.sourceId ? `\`${g.sourceId}\`` : "—"} | ${g.fetchJobId ? `\`${g.fetchJobId}\`` : "—"} | ${g.extractJobId ? `\`${g.extractJobId}\`` : "—"} | ${issues.length > 0 ? issues.join(", ") : "—"} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}
