import {
  type DrainOptions,
  type DrainResult,
  drain,
  type JobHandler,
  waitingJobs,
} from "@ea/jobs";
import { sourceExtractJob, sourceFetchJob } from "@ea/sources";
import { DESTINATION_CONNECTORS } from "./destination-sync.ts";

/** Longest time that the guides of the destinations take from one run. */
export const DESTINATION_BUDGET_MS = 5 * 60_000;

const PRIORITIES: readonly number[] = Object.values(DESTINATION_CONNECTORS).map(
  ({ jobPriority }) => jobPriority,
);

/** Destination jobs in the queue, also those that wait for a later retry. */
async function waitingDestinationJobs() {
  const waiting = await Promise.all(
    [sourceFetchJob, sourceExtractJob].map((job) => waitingJobs(job)),
  );
  return waiting.flat().filter(({ priority }) => PRIORITIES.includes(priority));
}

/**
 * Drains the queues with the destination guides at the end and with a time
 * limit. The next guide is always from the server that has used less time, so
 * one that does not answer leaves room for the others. The guide in progress
 * finishes, and the rest stay queued for the next run. Without destination
 * jobs in the queue, whatever the configuration, it is a plain drain.
 */
export async function drainWithDestinationLimit(
  handlers: readonly JobHandler[],
  options: Pick<DrainOptions, "signal" | "onJobDone"> & {
    /** Epoch milliseconds from which no destination guide begins. */
    latestAt: number;
    now?: () => number;
  },
): Promise<DrainResult & { destinationsCut?: boolean }> {
  const { signal, onJobDone, latestAt, now = Date.now } = options;
  const plain = { signal, onJobDone };
  const waiting = await waitingDestinationJobs();
  if (waiting.length === 0) return drain(handlers, plain);

  const others = { ...plain, minPriority: Math.max(...PRIORITIES) + 1 };
  const total = await drain(handlers, others);
  const add = ({ completed, failed }: DrainResult) => {
    total.completed += completed;
    total.failed += failed;
    return completed + failed;
  };

  const deadline = Math.min(now() + DESTINATION_BUDGET_MS, latestAt);
  let servers = PRIORITIES.filter((priority) =>
    waiting.some((job) => job.priority === priority),
  ).map((priority) => ({ priority, usedMs: 0 }));
  while (servers.length > 0 && now() < deadline && !signal?.aborted) {
    const next = servers.reduce((least, server) =>
      server.usedMs < least.usedMs ? server : least,
    );
    const startedAt = now();
    const { priority } = next;
    const done = add(await drain(handlers, { ...plain, priority, maxJobs: 1 }));
    next.usedMs += now() - startedAt;
    if (done === 0) servers = servers.filter((server) => server !== next);
  }
  // A retry that is not due yet would have waited without the limit too.
  const destinationsCut =
    now() >= deadline &&
    (await waitingDestinationJobs()).some(({ due }) => due);

  // The extraction of each guide goes into the queue when it is downloaded.
  add(await drain(handlers, others));
  return { ...total, destinationsCut };
}
