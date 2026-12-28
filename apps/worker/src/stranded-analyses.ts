import {
  reconcileAbandonedAnalyses,
  requeueStrandedAnalyses,
  type UnqueuedAnalyses,
} from "@ea/engine";
import type { Logger } from "./log.ts";

/**
 * One step of the daily run. Its failures are recorded, only by class because
 * messages could carry personal data, and never stop the steps that follow.
 * It answers with the analyses left for the next run, not to be closed in this.
 */
export async function requeueStranded({
  log,
  capture,
}: {
  log: Logger;
  capture: (error: unknown) => void;
}): Promise<UnqueuedAnalyses> {
  const recordFailure = (
    error: unknown,
    count: number,
    failed: number | null,
  ) =>
    log("error", "engine.analyze_destination.requeue_failed", {
      count,
      failed,
      error: error instanceof Error ? error.name : "unknown",
    });
  try {
    const { queued, errors, unqueued } = await requeueStrandedAnalyses();
    for (const error of errors) capture(error);
    if (errors.length) recordFailure(errors[0], queued, errors.length);
    else log("info", "engine.analyze_destination.requeued", { count: queued });
    return unqueued;
  } catch (error) {
    capture(error);
    recordFailure(error, 0, null);
    return "unknown";
  }
}

const RECONCILE_INTERVAL_MS = 60_000;

/** What the worker does with the analyses that have lost their job. */
export function createAnalysesCheck(options: {
  log: Logger;
  capture: (error: unknown) => void;
}) {
  const { log, capture } = options;
  let nextAt = 0;
  /** Left by the daily run for the next one: without a job, not abandoned. */
  let unqueued: UnqueuedAnalyses = [];

  /** Closes the analyses that no job will finish. It never stops the queues. */
  async function close(): Promise<void> {
    if (Date.now() < nextAt) return;
    nextAt = Date.now() + RECONCILE_INTERVAL_MS;
    try {
      const { failed } = await reconcileAbandonedAnalyses({ unqueued });
      if (failed > 0) log("info", "abandoned analyses closed", { failed });
    } catch (error) {
      capture(error);
      log("error", "abandoned analyses check failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }

  return {
    close,
    /**
     * A recent analysis without a job gets one before the check, which would
     * otherwise close it as abandoned.
     */
    async requeueAndClose(): Promise<void> {
      unqueued = await requeueStranded(options);
      await close();
    },
  };
}
