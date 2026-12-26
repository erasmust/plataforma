import {
  buildUamGuideUrl,
  buildUamListingUrl,
  discoverUamGuides,
  type HostRateLimiter,
  listSourceSummaries,
  parseUamGuideUrl,
  type RobotsCache,
  toSigmaAcademicYear,
  UAM_CONNECTOR_ID,
  UAM_DEFAULT_BASE_URL,
  UAM_LEGAL_NOTICE_URL,
  UAM_MIN_INTERVAL_SECONDS,
  UAM_NORMALIZER_VERSION,
  type UamDiscoveredGuide,
} from "@ea/sources";
import type { UamPilotBatchCliOptions } from "./commands/uam-pilot-batch-args.ts";
import {
  EXPECTED_UAM_EXTRACTOR_VERSION,
  UAM_BATCH_SPEC,
} from "./origin-guide-specs.ts";
import {
  attachManifestJobs,
  type BatchDrainPass,
  type BatchDuplicatesAudit,
  type BatchEnqueueCounts,
  type BatchGuideStatus,
  type BatchQualitySummary,
  type BatchVerificationCounts,
  checkSourcePolicy,
  computeHostCooldownRemainingMs,
  defaultSleep,
  detectPiiLeaks,
  type EnqueueGuideOutcome,
  enqueueBatchGuides,
  failPilotBatch,
  type GuideInspection,
  type HostCadenceEntry,
  HUMAN_REVIEW_REMINDER,
  inspectBatchGuides,
  type ManifestGuideRef,
  normalizeHost,
  type PiiLeakFinding,
  type PilotBatchDependencies,
  PilotBatchError,
  type PlannedGuideAction,
  planGuideActionForSpec,
  type ResolvedInstitution,
  readManifestReferences,
  renderEnqueueMarkdown,
  renderVerificationMarkdown,
  resolveInstitutionByDomain,
  summarizeEnqueueCounts,
  type ValidatedDatabaseEnv,
  validateBatchDatabaseUrl,
  validateEnqueueOutputs,
  writeOptionalBatchOutputs,
} from "./pilot-batch-core.ts";
import { runBatchDrainWithRecovery } from "./pilot-batch-drain.ts";

export {
  type BatchGuideStatus,
  computeHostCooldownRemainingMs,
  type EnqueueGuideOutcome,
  EXPECTED_UAM_EXTRACTOR_VERSION,
  type GuideInspection,
  type HostCadenceEntry,
  type ManifestGuideRef,
  type PiiLeakFinding,
  PilotBatchError as UamBatchError,
  type PlannedGuideAction,
  type ResolvedInstitution,
  UAM_BATCH_SPEC,
  type ValidatedDatabaseEnv,
  validateBatchDatabaseUrl,
};

export type UamBatchDependencies = PilotBatchDependencies;

export type BatchVerificationManifest = {
  schemaVersion: 1;
  command: "preflight" | "verify" | "run";
  generatedAt: string;
  environment: ValidatedDatabaseEnv & { nodeVersion: string };
  scope: {
    policyId: "FU-02";
    connector: typeof UAM_CONNECTOR_ID;
    extractorVersion: string;
    normalizerVersion: typeof UAM_NORMALIZER_VERSION;
    minIntervalSeconds: typeof UAM_MIN_INTERVAL_SECONDS;
    legalNoticeUrl: typeof UAM_LEGAL_NOTICE_URL;
    institution: ResolvedInstitution;
    academicYear: string;
    sigmaAcademicYear: string;
    centreCode: string;
    planCode: string;
    listingUrl: string;
    discoverySource: "live" | "manifest";
    droppedTeacherCells: number | null;
  };
  counts: BatchVerificationCounts;
  duplicates: BatchDuplicatesAudit;
  qualitySummary: BatchQualitySummary;
  hostCadenceAudit: Record<string, HostCadenceEntry>;
  reviewQueueUrlPath: "/equipo/revision";
  allCleanReady: boolean;
  allPendingInReviewQueue: boolean;
  guides: GuideInspection[];
  humanReviewReminder: string;
};

export type BatchEnqueueManifest = {
  schemaVersion: 1;
  command: "enqueue";
  generatedAt: string;
  environment: ValidatedDatabaseEnv & { nodeVersion: string };
  scope: {
    policyId: "FU-02";
    connector: typeof UAM_CONNECTOR_ID;
    extractorVersion: string;
    normalizerVersion: typeof UAM_NORMALIZER_VERSION;
    minIntervalSeconds: typeof UAM_MIN_INTERVAL_SECONDS;
    legalNoticeUrl: typeof UAM_LEGAL_NOTICE_URL;
    institution: ResolvedInstitution;
    academicYear: string;
    sigmaAcademicYear: string;
    centreCode: string;
    planCode: string;
    listingUrl: string;
    droppedTeacherCells: number;
  };
  options: {
    retryFailed: boolean;
    retryUnavailable: boolean;
    refresh: boolean;
    expectedCount: number | null;
  };
  counts: BatchEnqueueCounts;
  cooldownWaitedMs: {
    beforeDiscovery: number;
    afterDiscovery: number;
  };
  guides: (ManifestGuideRef & EnqueueGuideOutcome)[];
};

export type BatchRunResult = {
  schemaVersion: 1;
  command: "run";
  generatedAt: string;
  enqueue: Omit<BatchEnqueueManifest, "schemaVersion" | "command">;
  drainPasses: BatchDrainPass[];
  verification: BatchVerificationManifest;
};

export type UamPilotBatchExecutionResult =
  | { exitCode: number; payload: BatchVerificationManifest }
  | { exitCode: number; payload: BatchEnqueueManifest }
  | { exitCode: number; payload: BatchRunResult };

/**
 * Resolves the existing UAM institution strictly from `institutions.institution`.
 * Never creates or mutates catalog or institutional records.
 */
export async function resolveUamInstitution(
  explicitId?: string,
): Promise<ResolvedInstitution> {
  return resolveInstitutionByDomain(UAM_LEGAL_NOTICE_URL, explicitId);
}

export function detectGuidePiiLeaks(
  fragments: readonly { id: string; field: string; text: string }[],
): PiiLeakFinding[] {
  return detectPiiLeaks(fragments, UAM_BATCH_SPEC.piiLeakChecks);
}

export function checkUamSourcePolicy(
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
  institutionId: string,
): { ok: boolean; issues: string[] } {
  return checkSourcePolicy(sourceRow, UAM_BATCH_SPEC, institutionId);
}

/**
 * Validates every discovered UAM guide against FU-02 canonical Spanish-tab and
 * bounded academic scope invariants (never allows English tab or foreign plan).
 */
export function validateDiscoveredUamGuides(
  guides: readonly Omit<UamDiscoveredGuide, "formFields">[],
  scope: {
    academicYear: string;
    centreCode: string;
    planCode: string;
    baseUrl?: string;
  },
): ManifestGuideRef[] {
  const expectedSigmaYear = toSigmaAcademicYear(scope.academicYear);
  const seenCodes = new Set<string>();
  const seenUrls = new Set<string>();
  const validated: ManifestGuideRef[] = [];

  for (const guide of guides) {
    const code = guide.code.trim();
    if (!code) {
      failPilotBatch("Discovered UAM guide has empty course code");
    }
    if (seenCodes.has(code)) {
      failPilotBatch(`Duplicate discovered UAM course code: ${code}`);
    }
    const parsed = parseUamGuideUrl(guide.guideUrl);
    if (!parsed) {
      failPilotBatch(`Discovered UAM guide ${code} has an invalid guideUrl`);
    }
    const canonical = buildUamGuideUrl({
      ...(scope.baseUrl ? { baseUrl: scope.baseUrl } : {}),
      formFields: parsed.formFields,
    });
    if (canonical !== guide.guideUrl) {
      failPilotBatch(
        `Discovered UAM guide ${code} URL is not in canonical FU-02 form`,
      );
    }
    if (parsed.formFields.idiomaPais !== "es.ES") {
      failPilotBatch(
        `Discovered UAM guide ${code} is not in official Spanish (es.ES)`,
      );
    }
    if (parsed.formFields.entradaPublica !== "true") {
      failPilotBatch(
        `Discovered UAM guide ${code} does not use entradaPublica=true`,
      );
    }
    if (parsed.formFields._anoAcademico !== expectedSigmaYear) {
      failPilotBatch(
        `Discovered UAM guide ${code} academic year (${String(parsed.formFields._anoAcademico)}) does not match ${expectedSigmaYear}`,
      );
    }
    if (parsed.formFields._centroDesc !== scope.centreCode) {
      failPilotBatch(
        `Discovered UAM guide ${code} centre (${String(parsed.formFields._centroDesc)}) does not match ${scope.centreCode}`,
      );
    }
    if (parsed.formFields._codigoPlan !== scope.planCode) {
      failPilotBatch(
        `Discovered UAM guide ${code} plan (${String(parsed.formFields._codigoPlan)}) does not match ${scope.planCode}`,
      );
    }
    if (parsed.formFields._codAsignatura !== code) {
      failPilotBatch(
        `Discovered UAM guide ${code} URL _codAsignatura (${String(parsed.formFields._codAsignatura)}) does not match discovered code`,
      );
    }
    if (seenUrls.has(guide.guideUrl)) {
      failPilotBatch(
        `Duplicate discovered canonical URL for course code ${code}`,
      );
    }
    seenCodes.add(code);
    seenUrls.add(guide.guideUrl);
    validated.push({
      code,
      title: guide.title.trim(),
      courseYear: guide.courseYear,
      credits: guide.credits,
      period: guide.period,
      language: guide.language,
      guideUrl: guide.guideUrl,
    });
  }

  validated.sort((a, b) => a.code.localeCompare(b.code, "en"));
  return validated;
}

export function planGuideAction(
  state: GuideInspection,
  options: {
    retryFailed: boolean;
    retryUnavailable: boolean;
    refresh: boolean;
  },
): { action: PlannedGuideAction; retryEligible: boolean } {
  return planGuideActionForSpec(state, options, UAM_BATCH_SPEC);
}

export async function discoverValidatedUamGuides(
  options: {
    academicYear: string;
    centreCode: string;
    planCode: string;
    noWaitCooldown: boolean;
    uamBaseUrl?: string;
  },
  deps: {
    now: () => number;
    sleep: (ms: number) => Promise<void>;
    fetchFn?: typeof fetch;
    rateLimiter?: HostRateLimiter;
    robotsCache?: RobotsCache;
    allowPrivateAddresses: boolean;
  },
): Promise<{
  listingUrl: string;
  guides: ManifestGuideRef[];
  droppedTeacherCells: number;
  cooldownWaitedBeforeMs: number;
  discoveryFinishedAtMs: number;
}> {
  const baseUrl = options.uamBaseUrl ?? UAM_DEFAULT_BASE_URL;
  const listingUrl = buildUamListingUrl({
    baseUrl,
    academicYear: options.academicYear,
    centreCode: options.centreCode,
    planCode: options.planCode,
  });
  const targetHost = normalizeHost(listingUrl);

  const existingSummaries = await listSourceSummaries();
  const waitBeforeMs = computeHostCooldownRemainingMs(
    existingSummaries,
    targetHost,
    UAM_MIN_INTERVAL_SECONDS,
    deps.now(),
  );
  if (waitBeforeMs > 0) {
    if (options.noWaitCooldown) {
      failPilotBatch(
        `Host cooldown active for ${targetHost} (${waitBeforeMs} ms remaining)`,
      );
    }
    await deps.sleep(waitBeforeMs);
  }

  const discovery = await discoverUamGuides({
    baseUrl,
    academicYear: options.academicYear,
    centreCode: options.centreCode,
    planCode: options.planCode,
    minIntervalSeconds: UAM_MIN_INTERVAL_SECONDS,
    fetchFn: deps.fetchFn,
    rateLimiter: deps.rateLimiter,
    robotsCache: deps.robotsCache,
    now: deps.now,
    sleep: deps.sleep,
    allowPrivateAddresses: deps.allowPrivateAddresses,
  });

  if (discovery.outcome !== "ok") {
    failPilotBatch(
      `UAM discovery failed (${discovery.outcome}: ${discovery.errorCode}) for centre=${options.centreCode}, plan=${options.planCode}, year=${options.academicYear}`,
    );
  }

  const guides = validateDiscoveredUamGuides(discovery.guides, {
    academicYear: options.academicYear,
    centreCode: options.centreCode,
    planCode: options.planCode,
    baseUrl: options.uamBaseUrl,
  });

  return {
    listingUrl: discovery.listingUrl,
    guides,
    droppedTeacherCells: discovery.droppedTeacherCells,
    cooldownWaitedBeforeMs: waitBeforeMs,
    discoveryFinishedAtMs: deps.now(),
  };
}

export async function buildUamVerificationManifest(input: {
  command: "preflight" | "verify" | "run";
  dbEnv: ValidatedDatabaseEnv;
  institution: ResolvedInstitution;
  options: Pick<
    UamPilotBatchCliOptions,
    "academicYear" | "centreCode" | "planCode" | "expectedCount"
  >;
  listingUrl: string;
  discoverySource: "live" | "manifest";
  droppedTeacherCells: number | null;
  guides: ManifestGuideRef[];
  includeJobInfo: boolean | "manifest";
  now: () => number;
}): Promise<BatchVerificationManifest> {
  const result = await inspectBatchGuides({
    spec: UAM_BATCH_SPEC,
    institutionId: input.institution.id,
    guides: input.guides,
    expectedCount: input.options.expectedCount,
    listingUrl: input.listingUrl,
    includeJobInfo: input.includeJobInfo,
  });

  return {
    schemaVersion: 1,
    command: input.command,
    generatedAt: new Date(input.now()).toISOString(),
    environment: { ...input.dbEnv, nodeVersion: process.versions.node },
    scope: {
      policyId: "FU-02",
      connector: UAM_CONNECTOR_ID,
      extractorVersion: EXPECTED_UAM_EXTRACTOR_VERSION,
      normalizerVersion: UAM_NORMALIZER_VERSION,
      minIntervalSeconds: UAM_MIN_INTERVAL_SECONDS,
      legalNoticeUrl: UAM_LEGAL_NOTICE_URL,
      institution: input.institution,
      academicYear: input.options.academicYear,
      sigmaAcademicYear: toSigmaAcademicYear(input.options.academicYear),
      centreCode: input.options.centreCode,
      planCode: input.options.planCode,
      listingUrl: input.listingUrl,
      discoverySource: input.discoverySource,
      droppedTeacherCells: input.droppedTeacherCells,
    },
    counts: result.counts,
    duplicates: result.duplicates,
    qualitySummary: result.qualitySummary,
    hostCadenceAudit: result.hostCadenceAudit,
    reviewQueueUrlPath: "/equipo/revision",
    allCleanReady: result.allCleanReady,
    allPendingInReviewQueue: result.allPendingInReviewQueue,
    guides: result.guides,
    humanReviewReminder: HUMAN_REVIEW_REMINDER,
  };
}

/**
 * Renders a concise, secret-free, PII-free Markdown summary of a UAM
 * verification manifest for team inspection.
 */
export function renderBatchSummaryMarkdown(
  manifest: BatchVerificationManifest,
): string {
  return renderVerificationMarkdown({
    heading: `### Lote UAM SIGMA · Centro \`${manifest.scope.centreCode}\` · Plan \`${manifest.scope.planCode}\` · Curso \`${manifest.scope.academicYear}\` (\`${manifest.scope.policyId}\`)`,
    institution: manifest.scope.institution,
    connector: manifest.scope.connector,
    extractorVersion: manifest.scope.extractorVersion,
    normalizerVersion: manifest.scope.normalizerVersion,
    counts: manifest.counts,
    duplicates: manifest.duplicates,
    qualitySummary: manifest.qualitySummary,
    guides: manifest.guides,
  });
}

export function renderEnqueueSummaryMarkdown(
  manifest: BatchEnqueueManifest,
): string {
  return renderEnqueueMarkdown({
    heading: `### Encolado lote UAM SIGMA · Centro \`${manifest.scope.centreCode}\` · Plan \`${manifest.scope.planCode}\` · Curso \`${manifest.scope.academicYear}\` (\`${manifest.scope.policyId}\`)`,
    institution: manifest.scope.institution,
    counts: manifest.counts,
    guides: manifest.guides,
  });
}

/**
 * Executes one bounded UAM pilot batch operation (`preflight`, `enqueue`,
 * `run`, or `verify`) using strictly `ea_app`, `discoverUamGuides`, canonical
 * `registerSource`, `sources.fetch` / `sources.extract`, and `listReviewQueue()`.
 */
export async function executeUamPilotBatch(
  options: UamPilotBatchCliOptions,
  deps: UamBatchDependencies = {},
): Promise<UamPilotBatchExecutionResult> {
  const dbEnv = validateBatchDatabaseUrl(
    process.env.DATABASE_URL,
    options.allowLocalTest,
  );
  validateEnqueueOutputs(options);
  const now = deps.now ?? (() => Date.now());
  const sleep = deps.sleep ?? defaultSleep;
  const allowPrivateAddresses =
    deps.allowPrivateAddresses ?? options.allowLocalTest;
  const rateLimiter = deps.rateLimiter;
  const robotsCache = deps.robotsCache;

  const institution = await resolveUamInstitution(options.institutionId);

  if (options.mode === "preflight") {
    const discovered = await discoverValidatedUamGuides(options, {
      now,
      sleep,
      fetchFn: deps.fetchFn,
      rateLimiter,
      robotsCache,
      allowPrivateAddresses,
    });
    const manifest = await buildUamVerificationManifest({
      command: "preflight",
      dbEnv,
      institution,
      options,
      listingUrl: discovered.listingUrl,
      discoverySource: "live",
      droppedTeacherCells: discovered.droppedTeacherCells,
      guides: discovered.guides,
      includeJobInfo: false,
      now,
    });
    const policyBlocked = manifest.guides.some(
      (g) => g.registered && !g.policy.ok,
    );
    writeOptionalBatchOutputs({
      mode: options.mode,
      manifestPath: options.manifestPath,
      summaryMarkdownPath: options.summaryMarkdownPath,
      payload: manifest,
      summaryMarkdown: renderBatchSummaryMarkdown(manifest),
    });
    return { exitCode: policyBlocked ? 2 : 0, payload: manifest };
  }

  if (options.mode === "verify") {
    let guides: ManifestGuideRef[];
    let listingUrl: string;
    let discoverySource: "live" | "manifest";
    let droppedTeacherCells: number | null = null;

    const scope = {
      baseUrl: options.uamBaseUrl,
      academicYear: options.academicYear,
      centreCode: options.centreCode,
      planCode: options.planCode,
    };
    const fromFile = options.manifestPath
      ? readManifestReferences(
          options.manifestPath,
          {
            ...scope,
            listingUrl: buildUamListingUrl(scope),
            policyId: "FU-02",
            connector: UAM_CONNECTOR_ID,
            sigmaAcademicYear: toSigmaAcademicYear(scope.academicYear),
          },
          (rows) => validateDiscoveredUamGuides(rows, scope),
        )
      : undefined;

    if (options.offline && fromFile) {
      guides = fromFile.guides;
      listingUrl = fromFile.listingUrl;
      discoverySource = "manifest";
    } else {
      const discovered = await discoverValidatedUamGuides(options, {
        now,
        sleep,
        fetchFn: deps.fetchFn,
        rateLimiter,
        robotsCache,
        allowPrivateAddresses,
      });
      guides = attachManifestJobs(discovered.guides, fromFile?.guides);
      listingUrl = discovered.listingUrl;
      discoverySource = "live";
      droppedTeacherCells = discovered.droppedTeacherCells;
    }

    const manifest = await buildUamVerificationManifest({
      command: "verify",
      dbEnv,
      institution,
      options,
      listingUrl,
      discoverySource,
      droppedTeacherCells,
      guides,
      includeJobInfo: options.manifestPath ? "manifest" : false,
      now,
    });
    writeOptionalBatchOutputs({
      mode: options.mode,
      manifestPath: options.manifestPath,
      summaryMarkdownPath: options.summaryMarkdownPath,
      payload: manifest,
      summaryMarkdown: renderBatchSummaryMarkdown(manifest),
    });
    const ok = manifest.allCleanReady || manifest.allPendingInReviewQueue;
    return { exitCode: ok ? 0 : 2, payload: manifest };
  }

  // Enqueue or Run: start with live discovery of the bounded academic scope.
  const discovered = await discoverValidatedUamGuides(options, {
    now,
    sleep,
    fetchFn: deps.fetchFn,
    rateLimiter,
    robotsCache,
    allowPrivateAddresses,
  });

  if (
    options.expectedCount !== undefined &&
    discovered.guides.length !== options.expectedCount
  ) {
    failPilotBatch(
      `Expected ${options.expectedCount} discovered UAM guides, got ${discovered.guides.length}`,
    );
  }

  const enqueueResults = await enqueueBatchGuides({
    spec: UAM_BATCH_SPEC,
    guides: discovered.guides,
    institutionId: institution.id,
    options: {
      retryFailed: options.retryFailed,
      retryUnavailable: options.retryUnavailable,
      refresh: options.refresh,
      allowPrivateAddresses,
    },
  });
  const enqueueCounts = summarizeEnqueueCounts(enqueueResults);

  // In standalone `enqueue` mode, if any fetch job was queued, wait the
  // remaining 5 s slot after the discovery GET so an immediately-triggered
  // remote worker never hits the UAM host faster than 1 req / 5 s.
  let cooldownAfterDiscoveryMs = 0;
  if (
    options.mode === "enqueue" &&
    (enqueueCounts.enqueuedFetch > 0 || enqueueCounts.duplicateFetch > 0)
  ) {
    const remaining = Math.max(
      0,
      discovered.discoveryFinishedAtMs +
        UAM_MIN_INTERVAL_SECONDS * 1000 -
        now(),
    );
    if (remaining > 0 && !options.noWaitCooldown) {
      await sleep(remaining);
      cooldownAfterDiscoveryMs = remaining;
    }
  }

  const enqueueSection: Omit<
    BatchEnqueueManifest,
    "schemaVersion" | "command"
  > = {
    generatedAt: new Date(now()).toISOString(),
    environment: { ...dbEnv, nodeVersion: process.versions.node },
    scope: {
      policyId: "FU-02",
      connector: UAM_CONNECTOR_ID,
      extractorVersion: EXPECTED_UAM_EXTRACTOR_VERSION,
      normalizerVersion: UAM_NORMALIZER_VERSION,
      minIntervalSeconds: UAM_MIN_INTERVAL_SECONDS,
      legalNoticeUrl: UAM_LEGAL_NOTICE_URL,
      institution,
      academicYear: options.academicYear,
      sigmaAcademicYear: toSigmaAcademicYear(options.academicYear),
      centreCode: options.centreCode,
      planCode: options.planCode,
      listingUrl: discovered.listingUrl,
      droppedTeacherCells: discovered.droppedTeacherCells,
    },
    options: {
      retryFailed: options.retryFailed,
      retryUnavailable: options.retryUnavailable,
      refresh: options.refresh,
      expectedCount: options.expectedCount ?? null,
    },
    counts: enqueueCounts,
    cooldownWaitedMs: {
      beforeDiscovery: discovered.cooldownWaitedBeforeMs,
      afterDiscovery: cooldownAfterDiscoveryMs,
    },
    guides: enqueueResults,
  };

  if (options.mode === "enqueue") {
    const payload: BatchEnqueueManifest = {
      schemaVersion: 1,
      command: "enqueue",
      ...enqueueSection,
    };
    writeOptionalBatchOutputs({
      mode: options.mode,
      manifestPath: options.manifestPath,
      summaryMarkdownPath: options.summaryMarkdownPath,
      payload,
      summaryMarkdown: renderEnqueueSummaryMarkdown(payload),
    });
    return {
      exitCode: enqueueCounts.blockedByPolicy > 0 ? 2 : 0,
      payload,
    };
  }

  const { drainPasses, latestRefs } = await runBatchDrainWithRecovery({
    spec: UAM_BATCH_SPEC,
    institutionId: institution.id,
    discoveredGuides: discovered.guides,
    initialRefs: enqueueResults,
    listingUrl: discovered.listingUrl,
    expectedCount: options.expectedCount,
    recoveryPasses: options.recoveryPasses,
    allowPrivateAddresses,
    now,
    sleep,
    deps,
  });

  const verification = await buildUamVerificationManifest({
    command: "run",
    dbEnv,
    institution,
    options,
    listingUrl: discovered.listingUrl,
    discoverySource: "live",
    droppedTeacherCells: discovered.droppedTeacherCells,
    guides: latestRefs,
    includeJobInfo: true,
    now,
  });

  const payload: BatchRunResult = {
    schemaVersion: 1,
    command: "run",
    generatedAt: new Date(now()).toISOString(),
    enqueue: enqueueSection,
    drainPasses,
    verification,
  };
  writeOptionalBatchOutputs({
    mode: options.mode,
    manifestPath: options.manifestPath,
    summaryMarkdownPath: options.summaryMarkdownPath,
    payload,
    summaryMarkdown: renderBatchSummaryMarkdown(verification),
  });

  const ok = verification.allCleanReady || verification.allPendingInReviewQueue;
  return { exitCode: ok ? 0 : 2, payload };
}
