import type { JobHandler } from "@ea/jobs";
import { type DrainOptions, type DrainResult, drain } from "@ea/jobs";
import { DESTINATION_JOB_PRIORITY } from "./destination-sync.ts";

/** Longest time that the guides of the destinations take from one run. */
export const DESTINATION_BUDGET_MS = 5 * 60_000;

/**
 * Drains the queues with the destination guides at the end and with a time
 * limit. The one in progress finishes, and the rest stay queued for the next
 * run. Everything else runs to the end, before and after them.
 */
export async function drainWithDestinationLimit(
  handlers: readonly JobHandler[],
  options: Pick<DrainOptions, "signal" | "onJobDone"> & {
    /** Epoch milliseconds from which no destination guide begins. */
    latestAt: number;
    now?: () => number;
  },
): Promise<DrainResult & { destinationsCut: boolean }> {
  const { signal, onJobDone, latestAt, now = Date.now } = options;
  const others = {
    signal,
    onJobDone,
    minPriority: DESTINATION_JOB_PRIORITY + 1,
  };
  const results = [await drain(handlers, others)];

  const deadline = Math.min(now() + DESTINATION_BUDGET_MS, latestAt);
  const cut = new AbortController();
  const checkTime = () => {
    if (now() >= deadline) cut.abort();
  };
  checkTime();
  results.push(
    await drain(handlers, {
      signal: signal ? AbortSignal.any([signal, cut.signal]) : cut.signal,
      onJobDone: (event) => {
        checkTime();
        onJobDone?.(event);
      },
    }),
  );
  // The last guide may have left its extraction waiting.
  if (cut.signal.aborted) results.push(await drain(handlers, others));

  return {
    completed: results.reduce((sum, { completed }) => sum + completed, 0),
    failed: results.reduce((sum, { failed }) => sum + failed, 0),
    destinationsCut: cut.signal.aborted,
  };
}
