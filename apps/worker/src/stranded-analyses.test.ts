import * as engine from "@ea/engine";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAnalysesCheck, requeueStranded } from "./stranded-analyses.ts";

vi.mock(import("@ea/engine"), { spy: true });

const requeue = vi.mocked(engine.requeueStrandedAnalyses);
const reconcile = vi.mocked(engine.reconcileAbandonedAnalyses);
const log = vi.fn();
const capture = vi.fn();
beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.useRealTimers());

class SyntheticError extends Error {
  override name = "SyntheticError";
}
const outage = new SyntheticError("outage of student@example.test");

it("records how many analyses were queued again", async () => {
  requeue.mockResolvedValue({ queued: 2, errors: [], unqueued: [] });
  expect(await requeueStranded({ log, capture })).toEqual([]);
  expect(log.mock.calls).toEqual([
    ["info", "engine.analyze_destination.requeued", { count: 2 }],
  ]);
  expect(capture).not.toHaveBeenCalled();
});

it("records as an error the analyses that could not be queued", async () => {
  requeue.mockResolvedValue({
    queued: 1,
    errors: [outage],
    unqueued: ["left"],
  });
  expect(await requeueStranded({ log, capture })).toEqual(["left"]);
  expect(log.mock.calls).toEqual([
    [
      "error",
      "engine.analyze_destination.requeue_failed",
      { count: 1, failed: 1, error: "SyntheticError" },
    ],
  ]);
  expect(capture.mock.calls).toEqual([[outage]]);
});

it("lets the daily run go on when the step itself fails", async () => {
  requeue.mockRejectedValue(outage);
  expect(await requeueStranded({ log, capture })).toBe("unknown");
  expect(log.mock.calls).toEqual([
    [
      "error",
      "engine.analyze_destination.requeue_failed",
      { count: 0, failed: null, error: "SyntheticError" },
    ],
  ]);
  expect(capture.mock.calls).toEqual([[outage]]);
});

it.each([
  ["the ones it could not queue", ["left"]],
  ["that it could not look for them", "unknown"],
] as const)("tells every check of the run %s", async (_, left) => {
  vi.useFakeTimers();
  if (left === "unknown") requeue.mockRejectedValue(outage);
  else
    requeue.mockResolvedValue({
      queued: 0,
      errors: [outage],
      unqueued: [...left],
    });
  reconcile.mockResolvedValue({ failed: 0 });
  const check = createAnalysesCheck({ log, capture });
  await check.requeueAndClose();
  expect(requeue.mock.invocationCallOrder[0]).toBeLessThan(
    reconcile.mock.invocationCallOrder[0] ?? 0,
  );
  // Not again so soon, and later still without closing them.
  await check.close();
  expect(reconcile).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60_000);
  await check.close();
  expect(reconcile.mock.calls).toEqual([
    [{ unqueued: left }],
    [{ unqueued: left }],
  ]);
});

it("goes on when the check fails", async () => {
  reconcile.mockRejectedValue(outage);
  await createAnalysesCheck({ log, capture }).close();
  expect(log.mock.calls).toEqual([
    ["error", "abandoned analyses check failed", { error: "SyntheticError" }],
  ]);
  expect(capture.mock.calls).toEqual([[outage]]);
});
