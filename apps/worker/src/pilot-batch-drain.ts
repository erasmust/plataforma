import { drain } from "@ea/jobs";
import {
  type ConnectorFetchOptions,
  sourceExtractJob,
  sourceFetchJob,
  URJC_CONNECTOR_ID,
} from "@ea/sources";
import { createHandlers } from "./handlers.ts";
import {
  type BatchDrainPass,
  DEFAULT_RECOVERY_BACKOFF_MS,
  enqueueBatchGuides,
  inspectBatchGuides,
  isRetryableFetchFailure,
  type ManifestGuideRef,
  type PilotBatchConnectorSpec,
  type PilotBatchDependencies,
  planGuideActionForSpec,
} from "./pilot-batch-core.ts";

export async function runBatchDrainWithRecovery(input: {
  spec: PilotBatchConnectorSpec;
  institutionId: string;
  discoveredGuides: ManifestGuideRef[];
  initialRefs: ManifestGuideRef[];
  listingUrl: string;
  expectedCount?: number;
  recoveryPasses: number;
  allowPrivateAddresses: boolean;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  deps: PilotBatchDependencies;
}): Promise<{
  drainPasses: BatchDrainPass[];
  latestRefs: ManifestGuideRef[];
}> {
  const sourceFetchOptions: ConnectorFetchOptions = {
    ...(input.deps.rateLimiter ? { rateLimiter: input.deps.rateLimiter } : {}),
    ...(input.deps.robotsCache ? { robotsCache: input.deps.robotsCache } : {}),
    now: input.now,
    sleep: input.sleep,
    allowPrivateAddresses: input.allowPrivateAddresses,
    ...(input.deps.fetchFn ? { fetchFn: input.deps.fetchFn } : {}),
    ...(input.deps.files ? { files: input.deps.files } : {}),
    ...(input.deps.fetchMaxAttempts !== undefined
      ? { maxAttempts: input.deps.fetchMaxAttempts }
      : {}),
    ...(input.deps.fetchBaseBackoffMs !== undefined
      ? { baseBackoffMs: input.deps.fetchBaseBackoffMs }
      : {}),
    ...(input.deps.fetchRequestTimeoutMs !== undefined
      ? { requestTimeoutMs: input.deps.fetchRequestTimeoutMs }
      : {}),
  };

  const batchHandlers = createHandlers({
    sourceFetch: sourceFetchOptions,
    ...(input.deps.files ? { sourceExtract: { files: input.deps.files } } : {}),
  }).filter(
    (h) =>
      h.job.name === sourceFetchJob.name ||
      h.job.name === sourceExtractJob.name,
  );

  const drainPasses: BatchDrainPass[] = [];
  const initialDrain = await drain(batchHandlers);
  drainPasses.push({
    pass: 1,
    reason: "initial",
    retriedCodes: [],
    completed: initialDrain.completed,
    failed: initialDrain.failed,
  });

  let latestRefs: ManifestGuideRef[] = input.initialRefs;
  const retryOptions = {
    retryFailed: true,
    retryUnavailable: false,
    refresh: false,
    allowPrivateAddresses: input.allowPrivateAddresses,
  };
  for (let pass = 1; pass <= input.recoveryPasses; pass++) {
    const midVerify = await inspectBatchGuides({
      spec: input.spec,
      institutionId: input.institutionId,
      guides: latestRefs,
      expectedCount: input.expectedCount,
      listingUrl: input.listingUrl,
      includeJobInfo: false,
    });

    const transientGuides = midVerify.guides.filter(
      (g) =>
        g.batchStatus === "absent" &&
        g.policy.ok &&
        isRetryableFetchFailure(g.lastAttempt),
    );
    const pendingExtractionGuides = midVerify.guides.filter(
      (g) =>
        g.batchStatus === "extraction_invalid" &&
        g.policy.ok &&
        g.checks.captureOk &&
        (input.spec.connectorId === URJC_CONNECTOR_ID
          ? planGuideActionForSpec(g, retryOptions, input.spec).action ===
            "enqueue_extract"
          : !g.extraction),
    );

    const retrySet = new Set([
      ...transientGuides.map((g) => g.code),
      ...pendingExtractionGuides.map((g) => g.code),
    ]);
    if (retrySet.size === 0) break;

    if (transientGuides.length > 0) {
      await input.sleep(
        input.deps.recoveryBackoffMs ?? DEFAULT_RECOVERY_BACKOFF_MS,
      );
    }

    const subsetRefs = input.discoveredGuides.filter((g) =>
      retrySet.has(g.code),
    );
    const retried = await enqueueBatchGuides({
      spec: input.spec,
      guides: subsetRefs,
      institutionId: input.institutionId,
      options: retryOptions,
    });

    const retriedByCode = new Map(retried.map((r) => [r.code, r]));
    latestRefs = latestRefs.map((ref) => retriedByCode.get(ref.code) ?? ref);

    const recoveryDrain = await drain(batchHandlers);
    drainPasses.push({
      pass: pass + 1,
      reason: "transient_recovery",
      retriedCodes: [...retrySet].sort(),
      completed: recoveryDrain.completed,
      failed: recoveryDrain.failed,
    });
  }

  return { drainPasses, latestRefs };
}
