import {
  buildUrjcGuideUrl,
  discoverUrjcGuides,
  type HostRateLimiter,
  listSourceSummaries,
  parseUrjcGuideUrl,
  type RobotsCache,
  URJC_CONNECTOR_ID,
  URJC_DEFAULT_BASE_URL,
  URJC_LEGAL_NOTICE_URL,
  URJC_MIN_INTERVAL_SECONDS,
  URJC_NORMALIZER_VERSION,
  type UrjcDiscoveredGuide,
} from "@ea/sources";
import type { UrjcPilotBatchCliOptions } from "./commands/urjc-pilot-batch-args.ts";
import {
  EXPECTED_URJC_EXTRACTOR_VERSION,
  URJC_BATCH_SPEC,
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
  EXPECTED_URJC_EXTRACTOR_VERSION,
  type GuideInspection,
  type HostCadenceEntry,
  type ManifestGuideRef,
  type PiiLeakFinding,
  PilotBatchError as UrjcBatchError,
  type PlannedGuideAction,
  type ResolvedInstitution,
  URJC_BATCH_SPEC,
  type ValidatedDatabaseEnv,
  validateBatchDatabaseUrl,
};

export type UrjcBatchDependencies = PilotBatchDependencies;

const URJC_OFFICIAL_HOST = new URL(URJC_DEFAULT_BASE_URL).host.toLowerCase();

export type UrjcBatchVerificationManifest = {
  schemaVersion: 1;
  command: "preflight" | "verify" | "run";
  generatedAt: string;
  environment: ValidatedDatabaseEnv & { nodeVersion: string };
  scope: {
    policyId: "FU-01";
    connector: typeof URJC_CONNECTOR_ID;
    extractorVersion: string;
    normalizerVersion: typeof URJC_NORMALIZER_VERSION;
    minIntervalSeconds: typeof URJC_MIN_INTERVAL_SECONDS;
    legalNoticeUrl: typeof URJC_LEGAL_NOTICE_URL;
    institution: ResolvedInstitution;
    academicYear: string;
    planCode: string;
    listingUrl: string;
    discoverySource: "live" | "manifest" | "registered_sources";
    totalListed: number | null;
    finalizedCount: number | null;
    deduplicatedCodes: string[];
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

export type UrjcBatchEnqueueManifest = {
  schemaVersion: 1;
  command: "enqueue";
  generatedAt: string;
  environment: ValidatedDatabaseEnv & { nodeVersion: string };
  scope: {
    policyId: "FU-01";
    connector: typeof URJC_CONNECTOR_ID;
    extractorVersion: string;
    normalizerVersion: typeof URJC_NORMALIZER_VERSION;
    minIntervalSeconds: typeof URJC_MIN_INTERVAL_SECONDS;
    legalNoticeUrl: typeof URJC_LEGAL_NOTICE_URL;
    institution: ResolvedInstitution;
    academicYear: string;
    planCode: string;
    listingUrl: string;
    totalListed: number;
    finalizedCount: number;
    deduplicatedCodes: string[];
  };
  options: {
    retryFailed: boolean;
    retryUnavailable: boolean;
    refresh: boolean;
    expectedCount: number | null;
    maxNewFetches: number | null;
  };
  counts: BatchEnqueueCounts;
  cooldownWaitedMs: {
    beforeDiscovery: number;
    afterDiscovery: number;
  };
  guides: (ManifestGuideRef & EnqueueGuideOutcome)[];
};

export type UrjcBatchRunResult = {
  schemaVersion: 1;
  command: "run";
  generatedAt: string;
  enqueue: Omit<UrjcBatchEnqueueManifest, "schemaVersion" | "command">;
  drainPasses: BatchDrainPass[];
  verification: UrjcBatchVerificationManifest;
};

export type UrjcPilotBatchExecutionResult =
  | { exitCode: number; payload: UrjcBatchVerificationManifest }
  | { exitCode: number; payload: UrjcBatchEnqueueManifest }
  | { exitCode: number; payload: UrjcBatchRunResult };

function buildUrjcListingUrl(baseUrl?: string): string {
  return `${(baseUrl ?? URJC_DEFAULT_BASE_URL).replace(/\/+$/, "")}/mostrarGuias.jsp`;
}

/**
 * Resolves the existing URJC institution strictly from `institutions.institution`.
 * Never creates or mutates catalog, institutional, or study plan records.
 */
export async function resolveUrjcInstitution(
  explicitId?: string,
): Promise<ResolvedInstitution> {
  return resolveInstitutionByDomain(URJC_LEGAL_NOTICE_URL, explicitId);
}

export function detectUrjcGuidePiiLeaks(
  fragments: readonly { id: string; field: string; text: string }[],
): PiiLeakFinding[] {
  return detectPiiLeaks(fragments, URJC_BATCH_SPEC.piiLeakChecks);
}

export function checkUrjcSourcePolicy(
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
  return checkSourcePolicy(sourceRow, URJC_BATCH_SPEC, institutionId);
}

export function planUrjcGuideAction(
  state: GuideInspection,
  options: {
    retryFailed: boolean;
    retryUnavailable: boolean;
    refresh: boolean;
  },
): { action: PlannedGuideAction; retryEligible: boolean } {
  return planGuideActionForSpec(state, options, URJC_BATCH_SPEC);
}

type UrjcGuideScope = {
  academicYear: string;
  planCode: string;
  baseUrl?: string;
};

function validateUrjcGuideUrl(
  guide: Pick<ManifestGuideRef, "code" | "guideUrl">,
  scope: UrjcGuideScope,
): string {
  const code = guide.code.trim();
  if (!code || /^todas$/i.test(code)) {
    failPilotBatch(
      `Discovered URJC guide has invalid course code: "${guide.code}"`,
    );
  }
  const parsed = parseUrjcGuideUrl(guide.guideUrl);
  if (!parsed) {
    failPilotBatch(`Discovered URJC guide ${code} has an invalid guideUrl`);
  }
  const parsedUrl = new URL(guide.guideUrl);
  if (parsedUrl.searchParams.getAll("txtAsignatura").length !== 1) {
    failPilotBatch(
      `Discovered URJC guide ${code} URL must contain exactly one txtAsignatura parameter`,
    );
  }
  if (!scope.baseUrl && parsedUrl.host.toLowerCase() !== URJC_OFFICIAL_HOST) {
    failPilotBatch(
      `Discovered URJC guide ${code} URL must target ${URJC_OFFICIAL_HOST} (FU-01)`,
    );
  }
  const canonical = buildUrjcGuideUrl({
    ...(scope.baseUrl ? { baseUrl: scope.baseUrl } : {}),
    academicYear: parsed.academicYear,
    planCode: parsed.planCode,
    subjectCode: parsed.subjectCode,
  });
  if (canonical !== guide.guideUrl) {
    failPilotBatch(
      `Discovered URJC guide ${code} URL is not in canonical FU-01 form`,
    );
  }
  if (parsed.academicYear !== scope.academicYear) {
    failPilotBatch(
      `Discovered URJC guide ${code} URL txtCursoAcademico (${parsed.academicYear}) does not match ${scope.academicYear}`,
    );
  }
  if (parsed.planCode !== scope.planCode) {
    failPilotBatch(
      `Discovered URJC guide ${code} URL txtTitulacion (${parsed.planCode}) does not match ${scope.planCode}`,
    );
  }
  if (parsed.subjectCode !== code) {
    failPilotBatch(
      `Discovered URJC guide ${code} URL txtAsignatura (${parsed.subjectCode}) does not match discovered code`,
    );
  }
  return code;
}

/**
 * Validates and deduplicates discovered URJC guides against FU-01 invariants:
 * - only `Finalizada` guides are accepted (never draft/pending guides);
 * - never accepts the XML sentinel `Todas`;
 * - enforces canonical `pdfGuia.jsp` URLs on `servicios.urjc.es` (or the
 *   explicit loopback test server) with exact single `txtAsignatura`,
 *   `txtCursoAcademico`, and `txtTitulacion` query parameters;
 * - deduplicates repeated identical subject codes cleanly while failing closed
 *   on conflicting duplicate URLs.
 */
export function validateDiscoveredUrjcGuides(
  guides: readonly UrjcDiscoveredGuide[],
  scope: UrjcGuideScope,
): {
  guides: ManifestGuideRef[];
  deduplicatedCodes: string[];
} {
  const seenByCode = new Map<string, string>();
  const seenUrls = new Set<string>();
  const deduplicatedSet = new Set<string>();
  const validated: ManifestGuideRef[] = [];

  for (const guide of guides) {
    const code = validateUrjcGuideUrl(guide, scope);
    if (!guide.finalized) {
      failPilotBatch(
        `Discovered URJC guide ${code} is not Finalizada (status=${guide.status})`,
      );
    }
    if (guide.academicYear.trim() !== scope.academicYear) {
      failPilotBatch(
        `Discovered URJC guide ${code} academic year (${guide.academicYear}) does not match ${scope.academicYear}`,
      );
    }
    if (guide.planCode.trim() !== scope.planCode) {
      failPilotBatch(
        `Discovered URJC guide ${code} plan (${guide.planCode}) does not match ${scope.planCode}`,
      );
    }

    const existingUrl = seenByCode.get(code);
    if (existingUrl !== undefined) {
      if (existingUrl !== guide.guideUrl) {
        failPilotBatch(
          `Conflicting duplicate URJC guide URL for course code ${code}`,
        );
      }
      deduplicatedSet.add(code);
      continue;
    }
    if (seenUrls.has(guide.guideUrl)) {
      failPilotBatch(
        `Duplicate discovered canonical URL for URJC course code ${code}`,
      );
    }

    seenByCode.set(code, guide.guideUrl);
    seenUrls.add(guide.guideUrl);
    validated.push({
      code,
      title: guide.title.trim(),
      courseYear: null,
      credits: null,
      period: null,
      language: null,
      status: guide.status,
      guideUrl: guide.guideUrl,
    });
  }

  validated.sort((a, b) => a.code.localeCompare(b.code, "en"));
  return {
    guides: validated,
    deduplicatedCodes: [...deduplicatedSet].sort(),
  };
}

/**
 * Resolves already-registered canonical URJC guides for `(institutionId, planCode,
 * academicYear)` from PostgreSQL so operators can verify the batch offline
 * without re-downloading the URJC listing.
 */
export async function listRegisteredUrjcGuidesOffline(input: {
  institutionId: string;
  academicYear: string;
  planCode: string;
  baseUrl?: string;
}): Promise<ManifestGuideRef[]> {
  const summaries = await listSourceSummaries();
  const byCode = new Map<string, ManifestGuideRef>();

  for (const row of summaries) {
    if (row.source.institutionId !== input.institutionId) continue;
    if (row.source.connector !== URJC_CONNECTOR_ID) continue;
    const parsed = parseUrjcGuideUrl(row.source.url);
    if (!parsed) continue;
    if (
      parsed.academicYear !== input.academicYear ||
      parsed.planCode !== input.planCode
    ) {
      continue;
    }
    const canonical = buildUrjcGuideUrl({
      ...(input.baseUrl ? { baseUrl: input.baseUrl } : {}),
      academicYear: parsed.academicYear,
      planCode: parsed.planCode,
      subjectCode: parsed.subjectCode,
    });
    if (canonical !== row.source.url) continue;
    if (!byCode.has(parsed.subjectCode)) {
      byCode.set(parsed.subjectCode, {
        code: parsed.subjectCode,
        title: parsed.subjectCode,
        courseYear: null,
        credits: null,
        period: null,
        language: null,
        status: null,
        guideUrl: row.source.url,
        sourceId: row.source.id,
      });
    }
  }

  return [...byCode.values()].sort((a, b) =>
    a.code.localeCompare(b.code, "en"),
  );
}

export async function discoverValidatedUrjcGuides(
  options: {
    academicYear: string;
    planCode: string;
    noWaitCooldown: boolean;
    urjcBaseUrl?: string;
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
  totalListed: number;
  finalizedCount: number;
  deduplicatedCodes: string[];
  cooldownWaitedBeforeMs: number;
  discoveryFinishedAtMs: number;
}> {
  const baseUrl = options.urjcBaseUrl ?? URJC_DEFAULT_BASE_URL;
  const listingUrl = buildUrjcListingUrl(baseUrl);
  const targetHost = normalizeHost(listingUrl);

  const existingSummaries = await listSourceSummaries();
  const waitBeforeMs = computeHostCooldownRemainingMs(
    existingSummaries,
    targetHost,
    URJC_MIN_INTERVAL_SECONDS,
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

  const discovery = await discoverUrjcGuides({
    baseUrl,
    academicYear: options.academicYear,
    planCode: options.planCode,
    onlyFinalized: true,
    minIntervalSeconds: URJC_MIN_INTERVAL_SECONDS,
    fetchFn: deps.fetchFn,
    rateLimiter: deps.rateLimiter,
    robotsCache: deps.robotsCache,
    now: deps.now,
    sleep: deps.sleep,
    allowPrivateAddresses: deps.allowPrivateAddresses,
  });

  if (discovery.outcome !== "ok") {
    failPilotBatch(
      `URJC discovery failed (${discovery.outcome}: ${discovery.errorCode}) for plan=${options.planCode}, year=${options.academicYear}`,
    );
  }

  const validated = validateDiscoveredUrjcGuides(discovery.guides, {
    academicYear: options.academicYear,
    planCode: options.planCode,
    baseUrl: options.urjcBaseUrl,
  });

  return {
    listingUrl,
    guides: validated.guides,
    totalListed: discovery.totalListed,
    finalizedCount: discovery.finalizedCount,
    deduplicatedCodes: validated.deduplicatedCodes,
    cooldownWaitedBeforeMs: waitBeforeMs,
    discoveryFinishedAtMs: deps.now(),
  };
}

export async function buildUrjcVerificationManifest(input: {
  command: "preflight" | "verify" | "run";
  dbEnv: ValidatedDatabaseEnv;
  institution: ResolvedInstitution;
  options: Pick<
    UrjcPilotBatchCliOptions,
    "academicYear" | "planCode" | "expectedCount"
  >;
  listingUrl: string;
  discoverySource: "live" | "manifest" | "registered_sources";
  totalListed: number | null;
  finalizedCount: number | null;
  deduplicatedCodes: string[];
  guides: ManifestGuideRef[];
  includeJobInfo: boolean | "manifest";
  now: () => number;
}): Promise<UrjcBatchVerificationManifest> {
  const result = await inspectBatchGuides({
    spec: URJC_BATCH_SPEC,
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
      policyId: "FU-01",
      connector: URJC_CONNECTOR_ID,
      extractorVersion: EXPECTED_URJC_EXTRACTOR_VERSION,
      normalizerVersion: URJC_NORMALIZER_VERSION,
      minIntervalSeconds: URJC_MIN_INTERVAL_SECONDS,
      legalNoticeUrl: URJC_LEGAL_NOTICE_URL,
      institution: input.institution,
      academicYear: input.options.academicYear,
      planCode: input.options.planCode,
      listingUrl: input.listingUrl,
      discoverySource: input.discoverySource,
      totalListed: input.totalListed,
      finalizedCount: input.finalizedCount,
      deduplicatedCodes: input.deduplicatedCodes,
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
 * Renders a concise, secret-free, PII-free Markdown summary of a URJC
 * verification manifest for team inspection.
 */
export function renderUrjcBatchSummaryMarkdown(
  manifest: UrjcBatchVerificationManifest,
): string {
  const extraHeaderLines: string[] = [];
  if (
    manifest.scope.totalListed !== null &&
    manifest.scope.finalizedCount !== null
  ) {
    extraHeaderLines.push(
      `- Listado URJC (\`${manifest.scope.discoverySource}\`): **${manifest.scope.finalizedCount}/${manifest.scope.totalListed}** finalizadas${manifest.scope.deduplicatedCodes.length > 0 ? ` · Códigos deduplicados: **${manifest.scope.deduplicatedCodes.length}**` : ""}`,
    );
  } else {
    extraHeaderLines.push(
      `- Origen de verificación: \`${manifest.scope.discoverySource}\` (0 peticiones HTTP a URJC)`,
    );
  }

  return renderVerificationMarkdown({
    heading: `### Lote URJC PDF · Plan \`${manifest.scope.planCode}\` · Curso \`${manifest.scope.academicYear}\` (\`${manifest.scope.policyId}\`)`,
    institution: manifest.scope.institution,
    connector: manifest.scope.connector,
    extractorVersion: manifest.scope.extractorVersion,
    normalizerVersion: manifest.scope.normalizerVersion,
    counts: manifest.counts,
    duplicates: manifest.duplicates,
    qualitySummary: manifest.qualitySummary,
    guides: manifest.guides,
    extraHeaderLines,
  });
}

export function renderUrjcEnqueueSummaryMarkdown(
  manifest: UrjcBatchEnqueueManifest,
): string {
  return renderEnqueueMarkdown({
    heading: `### Encolado lote URJC PDF · Plan \`${manifest.scope.planCode}\` · Curso \`${manifest.scope.academicYear}\` (\`${manifest.scope.policyId}\`)`,
    institution: manifest.scope.institution,
    counts: manifest.counts,
    guides: manifest.guides,
    extraHeaderLines: [
      `- Listado URJC: **${manifest.scope.finalizedCount}/${manifest.scope.totalListed}** finalizadas${manifest.scope.deduplicatedCodes.length > 0 ? ` · Códigos deduplicados: **${manifest.scope.deduplicatedCodes.length}**` : ""}${manifest.counts.deferredByLimit > 0 ? ` · Diferidas por límite: **${manifest.counts.deferredByLimit}**` : ""}`,
    ],
  });
}

/**
 * Executes one bounded URJC pilot batch operation (`preflight`, `enqueue`,
 * `run`, or `verify`) using strictly `ea_app`, `discoverUrjcGuides`, canonical
 * `registerSource`, `sources.fetch` (`fetchRegisteredSourceWithConnector`),
 * `sources.extract`, and `listReviewQueue()`.
 */
export async function executeUrjcPilotBatch(
  options: UrjcPilotBatchCliOptions,
  deps: UrjcBatchDependencies = {},
): Promise<UrjcPilotBatchExecutionResult> {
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

  const institution = await resolveUrjcInstitution(options.institutionId);

  if (options.mode === "preflight") {
    const discovered = await discoverValidatedUrjcGuides(options, {
      now,
      sleep,
      fetchFn: deps.fetchFn,
      rateLimiter,
      robotsCache,
      allowPrivateAddresses,
    });
    const manifest = await buildUrjcVerificationManifest({
      command: "preflight",
      dbEnv,
      institution,
      options,
      listingUrl: discovered.listingUrl,
      discoverySource: "live",
      totalListed: discovered.totalListed,
      finalizedCount: discovered.finalizedCount,
      deduplicatedCodes: discovered.deduplicatedCodes,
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
      summaryMarkdown: renderUrjcBatchSummaryMarkdown(manifest),
    });
    return { exitCode: policyBlocked ? 2 : 0, payload: manifest };
  }

  if (options.mode === "verify") {
    let guides: ManifestGuideRef[];
    let listingUrl: string;
    let discoverySource: "live" | "manifest" | "registered_sources";
    let totalListed: number | null = null;
    let finalizedCount: number | null = null;
    let deduplicatedCodes: string[] = [];

    const scope = {
      baseUrl: options.urjcBaseUrl,
      academicYear: options.academicYear,
      planCode: options.planCode,
    };
    const fromFile = options.manifestPath
      ? readManifestReferences(
          options.manifestPath,
          {
            ...scope,
            listingUrl: buildUrjcListingUrl(scope.baseUrl),
            policyId: "FU-01",
            connector: URJC_CONNECTOR_ID,
          },
          (rows) => {
            for (const row of rows) validateUrjcGuideUrl(row, scope);
          },
        )
      : undefined;

    if (options.offline && fromFile) {
      guides = fromFile.guides;
      listingUrl = fromFile.listingUrl;
      discoverySource = "manifest";
    } else if (options.offline) {
      guides = await listRegisteredUrjcGuidesOffline({
        institutionId: institution.id,
        academicYear: options.academicYear,
        planCode: options.planCode,
        baseUrl: options.urjcBaseUrl,
      });
      listingUrl = buildUrjcListingUrl(options.urjcBaseUrl);
      discoverySource = "registered_sources";
    } else {
      const discovered = await discoverValidatedUrjcGuides(options, {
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
      totalListed = discovered.totalListed;
      finalizedCount = discovered.finalizedCount;
      deduplicatedCodes = discovered.deduplicatedCodes;
    }

    const manifest = await buildUrjcVerificationManifest({
      command: "verify",
      dbEnv,
      institution,
      options,
      listingUrl,
      discoverySource,
      totalListed,
      finalizedCount,
      deduplicatedCodes,
      guides,
      includeJobInfo: options.manifestPath ? "manifest" : false,
      now,
    });
    writeOptionalBatchOutputs({
      mode: options.mode,
      manifestPath: options.manifestPath,
      summaryMarkdownPath: options.summaryMarkdownPath,
      payload: manifest,
      summaryMarkdown: renderUrjcBatchSummaryMarkdown(manifest),
    });
    const ok = manifest.allCleanReady || manifest.allPendingInReviewQueue;
    return { exitCode: ok ? 0 : 2, payload: manifest };
  }

  // Enqueue or Run: start with live discovery of finalized URJC guides.
  const discovered = await discoverValidatedUrjcGuides(options, {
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
      `Expected ${options.expectedCount} discovered finalized URJC guides, got ${discovered.guides.length}`,
    );
  }

  const enqueueResults = await enqueueBatchGuides({
    spec: URJC_BATCH_SPEC,
    guides: discovered.guides,
    institutionId: institution.id,
    options: {
      retryFailed: options.retryFailed,
      retryUnavailable: options.retryUnavailable,
      refresh: options.refresh,
      allowPrivateAddresses,
      maxNewFetchesPerRun: options.maxNewFetches,
    },
  });
  const enqueueCounts = summarizeEnqueueCounts(enqueueResults);

  // In standalone `enqueue` mode, if any fetch job was queued, wait the
  // remaining 10 s FU-01 slot after discovery so an immediately-triggered
  // worker never hits `servicios.urjc.es` faster than 1 req / 10 s.
  let cooldownAfterDiscoveryMs = 0;
  if (
    options.mode === "enqueue" &&
    (enqueueCounts.enqueuedFetch > 0 || enqueueCounts.duplicateFetch > 0)
  ) {
    const remaining = Math.max(
      0,
      discovered.discoveryFinishedAtMs +
        URJC_MIN_INTERVAL_SECONDS * 1000 -
        now(),
    );
    if (remaining > 0 && !options.noWaitCooldown) {
      await sleep(remaining);
      cooldownAfterDiscoveryMs = remaining;
    }
  }

  const enqueueSection: Omit<
    UrjcBatchEnqueueManifest,
    "schemaVersion" | "command"
  > = {
    generatedAt: new Date(now()).toISOString(),
    environment: { ...dbEnv, nodeVersion: process.versions.node },
    scope: {
      policyId: "FU-01",
      connector: URJC_CONNECTOR_ID,
      extractorVersion: EXPECTED_URJC_EXTRACTOR_VERSION,
      normalizerVersion: URJC_NORMALIZER_VERSION,
      minIntervalSeconds: URJC_MIN_INTERVAL_SECONDS,
      legalNoticeUrl: URJC_LEGAL_NOTICE_URL,
      institution,
      academicYear: options.academicYear,
      planCode: options.planCode,
      listingUrl: discovered.listingUrl,
      totalListed: discovered.totalListed,
      finalizedCount: discovered.finalizedCount,
      deduplicatedCodes: discovered.deduplicatedCodes,
    },
    options: {
      retryFailed: options.retryFailed,
      retryUnavailable: options.retryUnavailable,
      refresh: options.refresh,
      expectedCount: options.expectedCount ?? null,
      maxNewFetches: options.maxNewFetches ?? null,
    },
    counts: enqueueCounts,
    cooldownWaitedMs: {
      beforeDiscovery: discovered.cooldownWaitedBeforeMs,
      afterDiscovery: cooldownAfterDiscoveryMs,
    },
    guides: enqueueResults,
  };

  if (options.mode === "enqueue") {
    const payload: UrjcBatchEnqueueManifest = {
      schemaVersion: 1,
      command: "enqueue",
      ...enqueueSection,
    };
    writeOptionalBatchOutputs({
      mode: options.mode,
      manifestPath: options.manifestPath,
      summaryMarkdownPath: options.summaryMarkdownPath,
      payload,
      summaryMarkdown: renderUrjcEnqueueSummaryMarkdown(payload),
    });
    return {
      exitCode: enqueueCounts.blockedByPolicy > 0 ? 2 : 0,
      payload,
    };
  }

  const { drainPasses, latestRefs } = await runBatchDrainWithRecovery({
    spec: URJC_BATCH_SPEC,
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

  const verification = await buildUrjcVerificationManifest({
    command: "run",
    dbEnv,
    institution,
    options,
    listingUrl: discovered.listingUrl,
    discoverySource: "live",
    totalListed: discovered.totalListed,
    finalizedCount: discovered.finalizedCount,
    deduplicatedCodes: discovered.deduplicatedCodes,
    guides: latestRefs,
    includeJobInfo: true,
    now,
  });

  const payload: UrjcBatchRunResult = {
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
    summaryMarkdown: renderUrjcBatchSummaryMarkdown(verification),
  });

  const ok = verification.allCleanReady || verification.allPendingInReviewQueue;
  return { exitCode: ok ? 0 : 2, payload };
}
