import { setTimeout as sleep } from "node:timers/promises";
import {
  closeJobs,
  defineJob,
  drain,
  enqueue,
  getJobInfo,
  handleJob,
  systemPing,
  UnsafeJobPayloadError,
} from "@ea/jobs";
import { afterAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { getBoss } from "../../packages/base/jobs/src/queue.ts";
import { closeSql, sql } from "./helpers.ts";
import { startUnreliableDatabase } from "./unreliable-database.ts";

const byId = z.object({ id: z.string() });

afterAll(async () => {
  await closeJobs();
  await closeSql();
});

/** Waits until a job that is waiting for a retry is due again. */
async function waitUntilDue(startAfter: Date): Promise<void> {
  const ms = startAfter.getTime() - Date.now();
  if (ms > 0) await sleep(ms + 200);
}

describe("jobs queue", () => {
  it("keeps all identifier checks while sharing a singleton between guarded and ordinary jobs", async () => {
    const job = defineJob(
      "test.guarded",
      z.object({ id: z.string().nullable(), guard: z.string().optional() }),
      {},
      "id",
    );
    await expect(enqueue(job, { id: null })).rejects.toThrow("singleton");
    await expect(
      enqueue(job, { id: "one", guard: "unsafe value" }),
    ).rejects.toThrow(UnsafeJobPayloadError);
    expect(await enqueue(job, { id: "one" })).toMatchObject({ enqueued: true });
    expect(await enqueue(job, { id: "one", guard: "first" })).toEqual({
      enqueued: false,
      reason: "duplicate",
    });
    expect(await enqueue(job, { id: "two", guard: "second" })).toMatchObject({
      enqueued: true,
    });
    expect(await enqueue(job, { id: "two", guard: "other" })).toEqual({
      enqueued: false,
      reason: "duplicate",
    });
    const received: unknown[] = [];
    await drain([
      handleJob(job, async (data) => {
        received.push(data);
      }),
    ]);
    expect(received).toHaveLength(2);
    expect(received).toEqual(
      expect.arrayContaining([{ id: "one" }, { id: "two", guard: "second" }]),
    );
  });

  it("supervises and removes retained jobs as ea_app without errors", async () => {
    const job = defineJob("test.maintenance", byId);
    const queued = await enqueue(job, { id: "expired" });
    if (!queued.enqueued) throw new Error("not queued");
    await sql().query(
      "UPDATE jobs.job SET keep_until = now() - interval '1 day' WHERE id = $1 AND name = $2",
      [queued.jobId, job.name],
    );

    const boss = await getBoss();
    const { rows } = await boss.getDb().executeSql("SELECT current_user");
    expect(rows).toEqual([{ current_user: "ea_app" }]);

    const logError = vi.spyOn(console, "error");
    try {
      await boss.supervise(job.name);
      expect(logError).not.toHaveBeenCalled();
      expect(await getJobInfo(job, queued.jobId)).toBeNull();
    } finally {
      logError.mockRestore();
    }
  });

  it("logs a queue error code without logging the message", async () => {
    const boss = await getBoss();
    const logError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      boss.emit(
        "error",
        Object.assign(new Error("student@example.test"), { code: "42501" }),
      );
      expect(logError.mock.calls).toEqual([
        ["pg-boss error", { code: "42501", type: "Error" }],
      ]);
    } finally {
      logError.mockRestore();
    }
  });

  it("runs a queued system.ping and records it as done", async () => {
    const seen: string[] = [];
    const queued = await enqueue(systemPing, { token: "ping-1" });
    expect(queued.enqueued).toBe(true);
    if (!queued.enqueued) return;

    const result = await drain([
      handleJob(systemPing, async (payload) => {
        seen.push(payload.token);
      }),
    ]);

    expect(result).toEqual({ completed: 1, failed: 0 });
    expect(seen).toEqual(["ping-1"]);
    const info = await getJobInfo(systemPing, queued.jobId);
    expect(info?.status).toBe("done");
    expect(info?.completedOn).toBeInstanceOf(Date);
  });

  it.each(["completed", "failed"] as const)(
    "propagates a notification error without reclassifying a %s attempt",
    async (outcome) => {
      const job = defineJob(`test.notify_${outcome}`, byId);
      const queued = await enqueue(job, { id: "notify" });
      if (!queued.enqueued) throw new Error("not queued");
      const boss = await getBoss();
      using complete = vi.spyOn(boss, "complete");
      using fail = vi.spyOn(boss, "fail");
      using logError = vi.spyOn(console, "error");
      const handle = vi.fn(async () => {
        if (outcome === "failed") throw new TypeError("handler detail");
      });
      const observerError = new Error("observer detail");
      const onJobDone = vi.fn(() => {
        throw observerError;
      });

      await expect(
        drain([handleJob(job, handle)], { maxJobs: 1, onJobDone }),
      ).rejects.toBe(observerError);
      expect(handle).toHaveBeenCalledTimes(1);
      expect(logError).not.toHaveBeenCalled();
      const { jobId } = queued;
      const attempt = { id: jobId, retryCount: 0 };
      const event = { queue: job.name, jobId, attempt: 0, outcome };
      const stored = await boss.getJobById(job.name, jobId);
      if (outcome === "completed") {
        expect(complete.mock.calls).toEqual([[job.name, attempt]]);
        expect(fail).not.toHaveBeenCalled();
        expect(onJobDone.mock.calls).toEqual([[event]]);
        expect(stored?.state).toBe("completed");
        expect(stored?.output).toBeNull();
      } else {
        expect(complete).not.toHaveBeenCalled();
        expect(fail.mock.calls).toEqual([
          [job.name, attempt, { error: "TypeError" }],
        ]);
        expect(onJobDone.mock.calls).toEqual([
          [{ ...event, error: "TypeError" }],
        ]);
        expect(stored?.state).toBe("retry");
        expect(stored?.output).toEqual({ error: "TypeError" });
      }
    },
  );

  it("counts a failed attempt towards maxJobs and respects the selected priority", async () => {
    const first = defineJob("test.limit_first", byId, { retryLimit: 0 });
    const next = defineJob("test.limit_next", byId);
    await enqueue(first, { id: "other" }, { priority: 2 });
    await enqueue(first, { id: "selected" }, { priority: 1 });
    await enqueue(next, { id: "waiting" }, { priority: 1 });
    const seen: string[] = [];
    const handlers = [first, next].map((job) =>
      handleJob(job, async ({ id }) => {
        seen.push(id);
        if (id === "selected") throw new Error("handler detail");
      }),
    );
    expect(await drain(handlers, { maxJobs: 1, priority: 1 })).toEqual({
      completed: 0,
      failed: 1,
    });
    expect(seen).toEqual(["selected"]);
    expect(await drain(handlers, { priority: 1 })).toEqual({
      completed: 1,
      failed: 0,
    });
    expect(seen).toEqual(["selected", "waiting"]);
    expect(await drain(handlers)).toEqual({ completed: 1, failed: 0 });
    expect(seen).toEqual(["selected", "waiting", "other"]);
  });

  it("does not queue the same payload twice while it is pending", async () => {
    const job = defineJob("test.dedupe", byId);
    const first = await enqueue(job, { id: "a1" });
    const second = await enqueue(job, { id: "a1" });
    const other = await enqueue(job, { id: "a2" });

    expect(first.enqueued).toBe(true);
    expect(second).toEqual({ enqueued: false, reason: "duplicate" });
    expect(other.enqueued).toBe(true);
  });

  it("runs each job once, and accepts the same payload again once done", async () => {
    const job = defineJob("test.once", byId);
    let runs = 0;
    const handler = handleJob(job, async () => {
      runs += 1;
    });

    await enqueue(job, { id: "b1" });
    expect(await drain([handler])).toEqual({ completed: 1, failed: 0 });
    // A second drain finds nothing: a finished job is never run again.
    expect(await drain([handler])).toEqual({ completed: 0, failed: 0 });
    expect(runs).toBe(1);

    const again = await enqueue(job, { id: "b1" });
    expect(again.enqueued).toBe(true);
    expect(await drain([handler])).toEqual({ completed: 1, failed: 0 });
    expect(runs).toBe(2);
  });

  it("retries a failing job with a growing delay and then fails for good", async () => {
    const job = defineJob("test.flaky", byId, {
      retryLimit: 2,
      retryDelaySeconds: 1,
      retryDelayMaxSeconds: 30,
    });
    const handler = handleJob(job, async () => {
      throw new TypeError("boom");
    });
    const queued = await enqueue(job, { id: "c1" });
    if (!queued.enqueued) throw new Error("not queued");

    // Attempt 1 fails: the job waits 1–2 s before the next attempt.
    const t1 = Date.now();
    expect(await drain([handler])).toEqual({ completed: 0, failed: 1 });
    const afterFirst = await getJobInfo(job, queued.jobId);
    expect(afterFirst?.status).toBe("retrying");
    const delay1 = (afterFirst?.startAfter.getTime() ?? 0) - t1;
    expect(delay1).toBeGreaterThanOrEqual(900);
    expect(delay1).toBeLessThanOrEqual(2_500);
    // Not due yet: a drain now leaves it alone.
    expect(await drain([handler])).toEqual({ completed: 0, failed: 0 });

    // Attempt 2 fails: the delay grows to 2–4 s.
    await waitUntilDue(afterFirst?.startAfter ?? new Date());
    const t2 = Date.now();
    expect(await drain([handler])).toEqual({ completed: 0, failed: 1 });
    const afterSecond = await getJobInfo(job, queued.jobId);
    expect(afterSecond?.status).toBe("retrying");
    const delay2 = (afterSecond?.startAfter.getTime() ?? 0) - t2;
    expect(delay2).toBeGreaterThanOrEqual(1_900);
    expect(delay2).toBeLessThanOrEqual(4_500);

    // Attempt 3 is the last one allowed (retryLimit 2): failed for good.
    await waitUntilDue(afterSecond?.startAfter ?? new Date());
    expect(await drain([handler])).toEqual({ completed: 0, failed: 1 });
    expect((await getJobInfo(job, queued.jobId))?.status).toBe("failed");
  });

  it("refuses payloads that are not identifiers and queues nothing", async () => {
    const job = defineJob("test.unsafe", z.object({ owner: z.string() }));
    await expect(
      enqueue(job, { owner: "student@example.test" }),
    ).rejects.toThrow(UnsafeJobPayloadError);
    let runs = 0;
    const handler = handleJob(job, async () => {
      runs += 1;
    });
    expect(await drain([handler])).toEqual({ completed: 0, failed: 0 });
    expect(runs).toBe(0);
  });

  it("stops between jobs when asked to", async () => {
    const job = defineJob("test.abort", byId);
    await enqueue(job, { id: "d1" });
    await enqueue(job, { id: "d2" });
    const controller = new AbortController();
    const handler = handleJob(job, async () => {
      controller.abort();
    });
    const result = await drain([handler], { signal: controller.signal });
    expect(result).toEqual({ completed: 1, failed: 0 });
    // The second job is still waiting for the next run.
    expect(await drain([handler])).toEqual({ completed: 1, failed: 0 });
  });
});

describe("queueing from the web while the database fails", () => {
  const job = defineJob("test.outage", byId);

  it.each(["silent", "cut", "never ready"] as const)(
    "gives up when it is %s, and queues once when it is back",
    async (failure) => {
      const id = `${failure.replace(" ", "-")}-lost`;
      await closeJobs();
      const database = await startUnreliableDatabase(
        process.env.DATABASE_URL ?? "",
      );
      vi.stubEnv("NEXT_RUNTIME", "nodejs");
      vi.stubEnv("DATABASE_URL", database.url);
      vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await enqueue(job, { id: "before" });
        // Whether the job got in or not, nobody hears about it.
        database.when(id, failure);
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        const outcome = { state: "waiting" };
        const lost = enqueue(job, { id }).then(
          () => {
            outcome.state = "queued";
          },
          () => {
            outcome.state = "failed";
          },
        );
        for (let i = 0; i < 200 && outcome.state === "waiting"; i++) {
          await new Promise((done) => setImmediate(done));
          await sleep(5);
        }
        if (failure !== "cut") {
          expect(outcome.state).toBe("waiting");
          await vi.advanceTimersByTimeAsync(26_000);
        }
        await lost;
        vi.useRealTimers();
        database.set("open");

        const counts = [];
        for (let i = 0; i < 6; i++)
          counts.push((await enqueue(job, { id })).enqueued);
        expect(counts.slice(1)).toEqual([false, false, false, false, false]);
        const { rows } = await sql().query(
          "SELECT count(*)::int AS n FROM jobs.job WHERE name = $1 AND data->>'id' = $2",
          [job.name, id],
        );
        expect(rows).toEqual([{ n: 1 }]);
      } finally {
        vi.useRealTimers();
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
        await closeJobs();
        await database.stop();
      }
    },
  );
});
