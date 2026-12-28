import { setTimeout as sleep } from "node:timers/promises";
import {
  type DrainOptions,
  drain,
  type JobHandler,
  nextRetryAt,
} from "@ea/jobs";

const MIN_WAIT_MS = 1_000;

/**
 * Waits for the retries that these queues have pending and runs them, so that
 * a failed or lost attempt does not wait for the next scheduled run. It takes
 * up no attempt after `deadline`, and whatever is left stays for that run.
 */
export async function settleRetries(
  handlers: readonly JobHandler[],
  options: {
    /** Epoch milliseconds. */
    deadline: number;
    signal: AbortSignal;
    onJobDone?: DrainOptions["onJobDone"];
  },
): Promise<void> {
  const { deadline, signal, onJobDone } = options;
  while (!signal.aborted) {
    const due = (
      await Promise.all(handlers.map((handler) => nextRetryAt(handler.job)))
    ).flatMap((date) => (date ? [date.getTime()] : []));
    if (due.length === 0) return;
    // The floor avoids a busy loop if the database clock is slightly behind.
    const wakeAt = Math.max(Math.min(...due), Date.now() + MIN_WAIT_MS);
    if (wakeAt >= deadline) return;
    await sleep(wakeAt - Date.now(), undefined, { signal }).catch(() => {});
    await drain(handlers, {
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(Math.max(0, deadline - Date.now())),
      ]),
      onJobDone,
    });
  }
}
