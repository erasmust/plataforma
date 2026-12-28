import { requeueStrandedAnalyses, type UnqueuedAnalyses } from "@ea/engine";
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
