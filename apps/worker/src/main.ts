import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  engineAnalyzeDestinationJob,
  reconcileAbandonedAnalyses,
  type UnqueuedAnalyses,
} from "@ea/engine";
import { createErrorReporter } from "@ea/error-reporting";
import {
  closeJobs,
  type DrainOptions,
  drain,
  enqueue,
  identityPruneExpired,
  systemPing,
} from "@ea/jobs";
import {
  buildValueIndicatorsJobPayload,
  mobilityValueIndicatorsReportJob,
} from "@ea/mobility";
import {
  sourcePurgeOriginalsJob,
  UAM_CONNECTOR_ID,
  UAM_EPS_OFFER_CONNECTOR_ID,
} from "@ea/sources";
import { createHandlers } from "./handlers.ts";
import { log } from "./log.ts";
import { parseWorkerArgs } from "./options.ts";
import { originHostRateLimiter } from "./origin-host-cadence.ts";
import { settleRetries } from "./settle-retries.ts";
import { createShutdownHandler } from "./shutdown.ts";
import {
  parseSourceSyncTargets,
  type SyncedSourceTarget,
  syncConfiguredSourceTargets,
  verifyConfiguredSourceTargets,
} from "./source-sync.ts";
import { requeueStranded } from "./stranded-analyses.ts";

const WATCH_INTERVAL_MS = 5_000;
const RECONCILE_INTERVAL_MS = 60_000;
/** Longest wait for the retries of a scheduled run, once its queues are empty. */
const RETRY_BUDGET_MS = 5 * 60_000;
/** No retry begins later than this into a scheduled run, which the platform
 * stops after 30 minutes (infra/worker.bicep). */
const RETRY_CUTOFF_MS = 20 * 60_000;

const reporter = await createErrorReporter(process.env.SENTRY_DSN, "worker");
const stopping = new AbortController();
const handlers = createHandlers({
  sourceFetch: { rateLimiter: originHostRateLimiter },
});

const jobHandlers = reporter
  ? handlers.map((handler) => ({
      ...handler,
      async handle(...args: Parameters<typeof handler.handle>) {
        try {
          await handler.handle(...args);
        } catch (error) {
          reporter.capture(error);
          throw error;
        }
      },
    }))
  : handlers;

const shutdown = createShutdownHandler({
  log,
  stop: async () => {
    stopping.abort();
    try {
      await closeJobs();
    } catch (error) {
      reporter?.capture(error);
      throw error;
    } finally {
      await reporter?.flush();
    }
  },
  exit: (code) => process.exit(code),
});

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => void shutdown(signal));
}

let nextReconcileAt = 0;
/** Left by the daily run for the next one: without a job, not abandoned. */
let unqueued: UnqueuedAnalyses = [];

/** Closes the analyses that no job will finish. It never stops the queues. */
async function reconcileAnalyses(): Promise<void> {
  if (Date.now() < nextReconcileAt) return;
  nextReconcileAt = Date.now() + RECONCILE_INTERVAL_MS;
  try {
    const { failed } = await reconcileAbandonedAnalyses({ unqueued });
    if (failed > 0) log("info", "abandoned analyses closed", { failed });
  } catch (error) {
    reporter?.capture(error);
    log("error", "abandoned analyses check failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
  }
}

const logJobDone: DrainOptions["onJobDone"] = (event) =>
  log(event.outcome === "completed" ? "info" : "error", "job finished", {
    queue: event.queue,
    jobId: event.jobId,
    attempt: event.attempt,
    outcome: event.outcome,
    error: event.error ?? null,
  });

async function drainOnce(): Promise<void> {
  await reconcileAnalyses();
  const result = await drain(jobHandlers, {
    signal: stopping.signal,
    onJobDone: logJobDone,
  });
  log("info", "queues drained", result);
}

async function run(): Promise<void> {
  const startedAt = Date.now();
  const options = parseWorkerArgs(process.argv.slice(2));
  log("info", "worker started", {
    pid: process.pid,
    node: process.version,
    mode: options.mode,
  });
  if (options.enqueuePing) {
    const queued = await enqueue(systemPing, { token: randomUUID() });
    log("info", "system.ping queued", {
      jobId: queued.enqueued ? queued.jobId : null,
    });
  }
  if (options.mode === "drain") {
    // First of all: the retry of a lost attempt waits some seconds, which the
    // rest of the run may already cover. A recent analysis without a job gets
    // one before the check, which would otherwise close it as abandoned.
    unqueued = await requeueStranded({
      log,
      capture: (error) => reporter?.capture(error),
    });
    await reconcileAnalyses();
    const queued = await enqueue(identityPruneExpired, {});
    log("info", "identity.prune_expired queued", {
      jobId: queued.enqueued ? queued.jobId : null,
    });
    const purge = await enqueue(sourcePurgeOriginalsJob, {});
    log("info", "sources.purge_originals queued", {
      jobId: purge.enqueued ? purge.jobId : null,
    });
    const indicators = await enqueue(
      mobilityValueIndicatorsReportJob,
      buildValueIndicatorsJobPayload(),
    );
    log("info", "mobility.value_indicators_report queued", {
      jobId: indicators.enqueued ? indicators.jobId : null,
    });

    const syncedSourceTargets: SyncedSourceTarget[] = [];
    const rawSyncTargets = process.env.SOURCE_SYNC_TARGETS;
    if (rawSyncTargets && rawSyncTargets.trim().length > 0) {
      let targets: ReturnType<typeof parseSourceSyncTargets> = [];
      try {
        targets = parseSourceSyncTargets(rawSyncTargets);
      } catch (error) {
        reporter?.capture(error);
        log("error", "sources.sync_targets.parse_failed", {
          error: error instanceof Error ? error.name : "unknown",
        });
      }
      for (const target of targets) {
        try {
          const synced = await syncConfiguredSourceTargets([target], {
            log,
            rateLimiter: originHostRateLimiter,
          });
          syncedSourceTargets.push(...synced);
        } catch (error) {
          reporter?.capture(error);
          const failureEvent =
            target.connector === UAM_CONNECTOR_ID
              ? "sources.uam_batch.sync_failed"
              : target.connector === UAM_EPS_OFFER_CONNECTOR_ID
                ? "sources.uam_offer.sync_failed"
                : "sources.urjc_batch.sync_failed";
          log("error", failureEvent, {
            connector: target.connector,
            ...(target.connector === UAM_EPS_OFFER_CONNECTOR_ID
              ? { sheetName: target.sheetName }
              : { planCode: target.planCode }),
            academicYear: target.academicYear,
            error: error instanceof Error ? error.name : "unknown",
          });
        }
      }
    }

    await drainOnce();

    for (const item of syncedSourceTargets) {
      try {
        await verifyConfiguredSourceTargets([item], { log });
      } catch (error) {
        reporter?.capture(error);
        const failureEvent =
          item.target.connector === UAM_CONNECTOR_ID
            ? "sources.uam_batch.verify_failed"
            : item.target.connector === UAM_EPS_OFFER_CONNECTOR_ID
              ? "sources.uam_offer.verify_failed"
              : "sources.urjc_batch.verify_failed";
        log("error", failureEvent, {
          connector: item.target.connector,
          ...(item.target.connector === UAM_EPS_OFFER_CONNECTOR_ID
            ? { sheetName: item.target.sheetName }
            : { planCode: item.target.planCode }),
          academicYear: item.target.academicYear,
          error: error instanceof Error ? error.name : "unknown",
        });
      }
    }

    // A student waits for these. The other queues keep their daily retry.
    await settleRetries(
      jobHandlers.filter(
        ({ job }) => job.name === engineAnalyzeDestinationJob.name,
      ),
      {
        deadline: Math.min(
          Date.now() + RETRY_BUDGET_MS,
          startedAt + RETRY_CUTOFF_MS,
        ),
        signal: stopping.signal,
        onJobDone: logJobDone,
      },
    );
    return;
  }
  while (!stopping.signal.aborted) {
    await drainOnce();
    await sleep(WATCH_INTERVAL_MS, undefined, {
      signal: stopping.signal,
    }).catch(() => {});
  }
}

try {
  await run();
  if (!stopping.signal.aborted) {
    await closeJobs();
    log("info", "worker finished");
  }
} catch (error) {
  reporter?.capture(error);
  // Only the error class: messages could carry connection details.
  log("error", "worker failed", {
    error: error instanceof Error ? error.name : "unknown",
  });
  await closeJobs().catch(() => {});
  process.exitCode = 1;
} finally {
  if (!stopping.signal.aborted) await reporter?.flush();
}
