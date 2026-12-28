import * as engine from "@ea/engine";
import { beforeEach, expect, it, vi } from "vitest";
import { requeueStranded } from "./stranded-analyses.ts";

vi.mock(import("@ea/engine"), { spy: true });

const requeue = vi.mocked(engine.requeueStrandedAnalyses);
const log = vi.fn();
const capture = vi.fn();
beforeEach(() => vi.resetAllMocks());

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
