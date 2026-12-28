import { PgBoss } from "pg-boss";
import { afterEach, expect, it, vi } from "vitest";
import { closeJobs, getBoss } from "./queue.ts";

afterEach(async () => {
  await closeJobs();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("closes a queue that could not start, says why and starts afresh next time", async () => {
  vi.stubEnv("DATABASE_URL", "postgres://app@127.0.0.1:1/none");
  const start = vi
    .spyOn(PgBoss.prototype, "start")
    .mockRejectedValueOnce(new Error("synthetic outage"))
    .mockImplementation(async function (this: PgBoss) {
      return this;
    });
  // Not even closing it hides the reason.
  const stop = vi
    .spyOn(PgBoss.prototype, "stop")
    .mockRejectedValueOnce(new Error("synthetic stop"))
    .mockResolvedValue();

  await expect(getBoss()).rejects.toThrow("synthetic outage");
  expect(stop).toHaveBeenCalledExactlyOnceWith({
    graceful: false,
    close: true,
  });
  expect(stop.mock.contexts[0]).toBe(start.mock.contexts[0]);

  const next = await getBoss();
  expect(next).not.toBe(start.mock.contexts[0]);
});
