/** Background job queue (pg-boss in its own `jobs` schema). */
import { z } from "zod";
import { defineJob } from "./queue.ts";

export const moduleInfo = { name: "jobs", layer: "base" } as const;

export {
  assertIdOnlyPayload,
  idempotencyKeyFor,
  type JobPayload,
  UnsafeJobPayloadError,
} from "./payload.ts";
export {
  closeJobs,
  DEFAULT_RETRY,
  type DrainOptions,
  type DrainResult,
  defineJob,
  drain,
  type EnqueueResult,
  enqueue,
  expireLostJobs,
  getJobInfo,
  handleJob,
  hasOpenJob,
  installJobsSchema,
  JOBS_SCHEMA,
  type JobContext,
  type JobDefinition,
  type JobHandle,
  type JobHandler,
  type JobInfo,
  nextRetryAt,
  type RetryPolicy,
  waitingJobs,
} from "./queue.ts";
export { type JobStatus, toJobStatus } from "./status.ts";

/**
 * Test job that proves the queue works end to end (I1-01). The token only
 * makes each ping distinct; it is not personal data.
 */
export const systemPing = defineJob(
  "system.ping",
  z.object({ token: z.string().regex(/^[a-z0-9-]{1,64}$/) }),
  { retryLimit: 2, retryDelaySeconds: 5, retryDelayMaxSeconds: 60 },
);

/**
 * Test job that proves file storage works from the worker (I1-02): it
 * stores a small marker file, reads it back and checks it.
 */
export const systemFilesCheck = defineJob(
  "system.files_check",
  z.object({ token: z.string().regex(/^[a-z0-9-]{1,64}$/) }),
  { retryLimit: 2, retryDelaySeconds: 5, retryDelayMaxSeconds: 60 },
);

/**
 * Daily retention cleanup of expired sessions, expired verification tokens and
 * stale rate-limit buckets (S-07). Empty payload: idempotent and deduplicated.
 */
export const identityPruneExpired = defineJob(
  "identity.prune_expired",
  z.object({}),
  { retryLimit: 2, retryDelaySeconds: 10, retryDelayMaxSeconds: 120 },
);

/** The system test jobs, used by the smoke commands. */
export const systemJobs = [systemPing, systemFilesCheck] as const;
