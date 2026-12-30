import { PgBoss } from "pg-boss";
import { z } from "zod";
import {
  assertIdOnlyPayload,
  idempotencyKeyFor,
  type JobPayload,
} from "./payload.ts";
import { type JobStatus, type QueueState, toJobStatus } from "./status.ts";

/** pg-boss keeps its tables in their own schema (ARQUITECTURA, section 13). */
export const JOBS_SCHEMA = "jobs";

const envSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
});

export type RetryPolicy = {
  /** Attempts after the first one. */
  retryLimit: number;
  /** Seconds before the first retry; doubles on each attempt (backoff). */
  retryDelaySeconds: number;
  /** Upper bound for the growing delay. */
  retryDelayMaxSeconds: number;
  /** Seconds after which a running attempt counts as lost (15 minutes unless
   * set). An attempt that can last longer would end after being given up. */
  attemptLimitSeconds?: number;
};

export const DEFAULT_RETRY: RetryPolicy = {
  retryLimit: 4,
  retryDelaySeconds: 30,
  retryDelayMaxSeconds: 3600,
};

export type JobDefinition<P extends JobPayload> = {
  /** Queue name: a dotted verb such as "system.ping". */
  name: string;
  schema: z.ZodType<P>;
  retry: RetryPolicy;
  /** A guard identifier may narrow execution without creating a second lane. */
  singletonField?: string;
};

const QUEUE_NAME = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_]*)+$/;

export function defineJob<P extends JobPayload>(
  name: string,
  schema: z.ZodType<P>,
  retry: Partial<RetryPolicy> = {},
  singletonField?: keyof P & string,
): JobDefinition<P> {
  if (!QUEUE_NAME.test(name)) throw new Error(`invalid job name: ${name}`);
  return {
    name,
    schema,
    retry: { ...DEFAULT_RETRY, ...retry },
    singletonField,
  };
}

export type JobContext = {
  jobId: string;
  /** 0 on the first attempt. */
  attempt: number;
};

export type JobHandle<P extends JobPayload> = (
  payload: P,
  context: JobContext,
) => Promise<void>;

/** A job definition with its handler, ready for `drain()`. */
export type JobHandler = {
  readonly job: JobDefinition<JobPayload>;
  readonly handle: JobHandle<JobPayload>;
};

/**
 * Pairs a job with its handler. The handler must be idempotent: a job can
 * run more than once (a retry after a crash or a timeout), so running it
 * twice must leave the same result. The payload is validated again before
 * the handler sees it.
 */
export function handleJob<P extends JobPayload>(
  job: JobDefinition<P>,
  handle: JobHandle<P>,
): JobHandler {
  return {
    job: job as unknown as JobDefinition<JobPayload>,
    handle: (payload, context) => handle(job.schema.parse(payload), context),
  };
}

/**
 * Somebody waits in the web for a job to be queued: a limit for PostgreSQL to
 * run each statement and, if it does not even answer, for this side to give
 * up. The worker has none, as in `@ea/db`. An error here does not say whether
 * the job got in, so the caller must be able to queue the same payload again.
 */
const REQUEST_WAITS = { statement_timeout: 20_000, query_timeout: 25_000 };

let boss: PgBoss | undefined;
let starting: Promise<PgBoss> | undefined;
const knownQueues = new Set<string>();

function connectionString(): string {
  return envSchema.parse(process.env).DATABASE_URL;
}

function logBossError(error: unknown): void {
  const code =
    error && typeof error === "object" && "code" in error
      ? error.code
      : undefined;
  // Error messages, stacks and query details may include personal data.
  console.error("pg-boss error", {
    code:
      typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : undefined,
    type: error instanceof Error ? "Error" : "UnknownError",
  });
}

/**
 * Lazy singleton. It never creates or migrates tables: that is done by
 * `installJobsSchema()` from `pnpm db:migrate`, so the running app does not
 * need permission to change the schema.
 */
export async function getBoss(): Promise<PgBoss> {
  if (boss) return boss;
  starting ??= (async () => {
    const instance = new PgBoss({
      connectionString: connectionString(),
      schema: JOBS_SCHEMA,
      application_name: "ea-jobs",
      migrate: false,
      createSchema: false,
      schedule: false,
      reindex: false,
      persistQueueStats: false,
      persistWarnings: false,
      registerInstance: false,
      max: 4,
      // Next.js sets NEXT_RUNTIME in the web server and nobody else does.
      ...(process.env.NEXT_RUNTIME ? REQUEST_WAITS : {}),
    });
    instance.on("error", logBossError);
    try {
      await instance.start();
    } catch (error) {
      // What did start, its connections and timers, would outlive it.
      await instance.stop({ graceful: false, close: true }).catch(() => {});
      throw error;
    }
    boss = instance;
    return instance;
  })();
  try {
    return await starting;
  } finally {
    starting = undefined;
  }
}

/** Creates or upgrades the jobs schema. Run by `pnpm db:migrate`. */
export async function installJobsSchema(adminUrl: string): Promise<void> {
  const installer = new PgBoss({
    connectionString: adminUrl,
    schema: JOBS_SCHEMA,
    application_name: "ea-jobs-migrate",
    migrate: true,
    createSchema: true,
    schedule: false,
    supervise: false,
    registerInstance: false,
    max: 1,
  });
  installer.on("error", logBossError);
  await installer.start();
  await installer.stop({ graceful: false, close: true });
}

export async function closeJobs(): Promise<void> {
  const current = boss;
  boss = undefined;
  knownQueues.clear();
  await current?.stop({ graceful: true, close: true, timeout: 10_000 });
}

/**
 * One queue per job name, with the "exclusive" policy: at most one job per
 * idempotency key is waiting, retrying or running at any time.
 */
async function ensureQueue(
  instance: PgBoss,
  job: JobDefinition<JobPayload>,
): Promise<void> {
  if (knownQueues.has(job.name)) return;
  if (!(await instance.getQueue(job.name))) {
    try {
      await instance.createQueue(job.name, {
        policy: "exclusive",
        partition: false,
        retryLimit: job.retry.retryLimit,
        retryDelay: job.retry.retryDelaySeconds,
        retryBackoff: true,
        retryDelayMax: job.retry.retryDelayMaxSeconds,
      });
    } catch (error) {
      // Another process created it first.
      if (!(await instance.getQueue(job.name))) throw error;
    }
  }
  knownQueues.add(job.name);
}

/** The validated payload and the key under which pg-boss keeps one open job. */
function identify<P extends JobPayload>(job: JobDefinition<P>, payload: P) {
  const data = job.schema.parse(payload);
  assertIdOnlyPayload(data);
  const field = job.singletonField;
  let identity: JobPayload = data;
  if (field) {
    const value = data[field];
    if (value === undefined || value === null) {
      throw new Error("Missing required singleton identifier");
    }
    identity = { [field]: value };
  }
  return { data, singletonKey: idempotencyKeyFor(job.name, identity) };
}

export type EnqueueResult =
  { enqueued: true; jobId: string } | { enqueued: false; reason: "duplicate" };

/**
 * Queues a job. The payload is validated by the job schema and must hold
 * identifiers only. The same payload is not queued twice while a previous
 * job with it is still waiting, retrying or running.
 */
export async function enqueue<P extends JobPayload>(
  job: JobDefinition<P>,
  payload: P,
  options: {
    priority?: number;
    /** The job waits in the queue until then. */
    startAfter?: Date;
  } = {},
): Promise<EnqueueResult> {
  const { data, singletonKey } = identify(job, payload);
  const instance = await getBoss();
  await ensureQueue(instance, job as JobDefinition<JobPayload>);
  const jobId = await instance.send(job.name, data, {
    ...(options.priority === undefined ? {} : { priority: options.priority }),
    ...(options.startAfter === undefined
      ? {}
      : { startAfter: options.startAfter }),
    singletonKey,
    // On each job, because a queue that already exists keeps its own limit.
    ...(job.retry.attemptLimitSeconds === undefined
      ? {}
      : { expireInSeconds: job.retry.attemptLimitSeconds }),
  });
  return jobId
    ? { enqueued: true, jobId }
    : { enqueued: false, reason: "duplicate" };
}

/**
 * Whether a job with this payload is still waiting, retrying or running. When
 * it is not, nobody will do that work: the job ended, was lost with its
 * process on the last attempt, or never reached the queue.
 */
export async function hasOpenJob<P extends JobPayload>(
  job: JobDefinition<P>,
  payload: P,
): Promise<boolean> {
  const { singletonKey } = identify(job, payload);
  const instance = await getBoss();
  await ensureQueue(instance, job as JobDefinition<JobPayload>);
  const found = await instance.findJobs(job.name, { key: singletonKey });
  return found.some(({ state }) =>
    ["created", "retry", "active"].includes(state),
  );
}

/**
 * Lets pg-boss retry or fail the attempts that outlived their time limit. Its
 * own timer first fires after a minute, which a short `drain` never reaches.
 */
export async function expireLostJobs(
  job: JobDefinition<JobPayload>,
): Promise<void> {
  const instance = await getBoss();
  await ensureQueue(instance, job);
  await instance.supervise(job.name);
}

/** When the earliest retry waiting in this queue is due, if there is one. */
export async function nextRetryAt(
  job: JobDefinition<JobPayload>,
): Promise<Date | null> {
  const instance = await getBoss();
  await ensureQueue(instance, job);
  const waiting = await instance.findJobs(job.name, {
    where: { state: "retry" },
  });
  return waiting.reduce<Date | null>(
    (first, { startAfter }) =>
      first && first <= startAfter ? first : startAfter,
    null,
  );
}

/** Jobs of a queue that have not started, or that wait for a retry. */
export async function waitingJobs(
  job: JobDefinition<JobPayload>,
): Promise<{ priority: number; due: boolean }[]> {
  const instance = await getBoss();
  await ensureQueue(instance, job);
  const found = await Promise.all(
    (["created", "retry"] as const).map((state) =>
      instance.findJobs(job.name, { where: { state } }),
    ),
  );
  return found.flat().map(({ priority, startAfter }) => ({
    priority,
    due: startAfter <= new Date(),
  }));
}

export type JobInfo = {
  id: string;
  status: JobStatus;
  /** Attempts already started (0 while it has not run). */
  retryCount: number;
  startAfter: Date;
  completedOn: Date | null;
};

export async function getJobInfo(
  job: JobDefinition<JobPayload>,
  jobId: string,
): Promise<JobInfo | null> {
  const instance = await getBoss();
  const found = await instance.getJobById(job.name, jobId);
  if (!found) return null;
  return {
    id: found.id,
    status: toJobStatus(found.state as QueueState),
    retryCount: found.retryCount,
    startAfter: found.startAfter,
    completedOn: found.completedOn,
  };
}

export type DrainResult = { completed: number; failed: number };

export type DrainOptions = {
  /** Stops after this many attempts, even if work remains. */
  maxJobs?: number;
  /** Restricts a scoped drain to jobs enqueued with this exact priority. */
  priority?: number;
  /** Leaves the jobs with a lower priority in the queue. */
  minPriority?: number;
  /** Lets a shutdown stop the loop between jobs. */
  signal?: AbortSignal;
  /** A synchronous throw rejects drain without changing the recorded outcome. */
  onJobDone?: (event: {
    queue: string;
    jobId: string;
    attempt: number;
    outcome: "completed" | "failed";
    error?: string;
  }) => void;
};

/**
 * Runs every job that is due now, one at a time, until no queue has work
 * left. Jobs waiting for a retry later are left for the next run. A failure
 * goes back to pg-boss, which retries with a growing delay up to the limit
 * and then marks the job as failed for good.
 */
export async function drain(
  handlers: readonly JobHandler[],
  options: DrainOptions = {},
): Promise<DrainResult> {
  const {
    maxJobs = 1000,
    priority,
    minPriority = priority,
    signal,
    onJobDone,
  } = options;
  const instance = await getBoss();
  for (const handler of handlers) await ensureQueue(instance, handler.job);

  const result: DrainResult = { completed: 0, failed: 0 };
  let foundWork = true;
  while (foundWork && result.completed + result.failed < maxJobs) {
    foundWork = false;
    for (const handler of handlers) {
      if (signal?.aborted) return result;
      const [fetched] = await instance.fetch<JobPayload>(handler.job.name, {
        batchSize: 1,
        minPriority,
        maxPriority: priority,
      });
      if (!fetched) continue;
      foundWork = true;
      const attempt = { id: fetched.id, retryCount: fetched.retryCount };
      let notification:
        | { outcome: "completed" }
        | { outcome: "failed"; error: string };
      try {
        await handler.handle(fetched.data, {
          jobId: fetched.id,
          attempt: fetched.retryCount,
        });
        await instance.complete(handler.job.name, attempt);
        notification = { outcome: "completed" };
      } catch (error) {
        // Only the error class: messages could echo personal data.
        const errorName = error instanceof Error ? error.name : "unknown";
        await instance.fail(handler.job.name, attempt, { error: errorName });
        notification = { outcome: "failed", error: errorName };
      }
      result[notification.outcome] += 1;
      onJobDone?.({
        queue: handler.job.name,
        jobId: fetched.id,
        attempt: fetched.retryCount,
        ...notification,
      });
      if (result.completed + result.failed >= maxJobs) break;
    }
  }
  return result;
}
