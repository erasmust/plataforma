import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POLL_INTERVAL_MS, watchAnalysis } from "./watch-analysis";

const answer = (status: string) =>
  new Response(JSON.stringify({ analysis: { status } }));

const asked = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", asked);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  asked.mockReset();
});

describe("watchAnalysis (M6-09)", () => {
  it("says when the analysis ends, not before", async () => {
    const onEnd = vi.fn();
    asked.mockResolvedValueOnce(answer("running"));
    asked.mockResolvedValueOnce(answer("completed"));
    const stop = watchAnalysis("/a", onEnd);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(onEnd).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(onEnd).toHaveBeenCalledTimes(1);
    stop();
  });

  it("does not ask again while an answer is on its way", async () => {
    asked.mockReturnValue(new Promise(() => {}));
    const stop = watchAnalysis("/a", vi.fn());
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    expect(asked).toHaveBeenCalledTimes(1);
    stop();
  });

  it("gives up an answer that never comes and asks again", async () => {
    asked.mockImplementation(
      (_url, init) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error()));
        }),
    );
    const stop = watchAnalysis("/a", vi.fn());
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 12);
    expect(asked.mock.calls.length).toBeGreaterThan(1);
    expect(asked.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    stop();
  });

  it("goes on after a failure", async () => {
    const onEnd = vi.fn();
    asked.mockRejectedValueOnce(new Error("network"));
    asked.mockResolvedValueOnce(answer("failed"));
    const stop = watchAnalysis("/a", onEnd);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);
    expect(onEnd).toHaveBeenCalledTimes(1);
    stop();
  });

  it("says that answers are failing, and when they are back", async () => {
    const onTrouble = vi.fn();
    asked.mockRejectedValueOnce(new Error("network"));
    asked.mockResolvedValueOnce(new Response(null, { status: 503 }));
    asked.mockRejectedValueOnce(new Error("network"));
    asked.mockRejectedValueOnce(new Error("network"));
    asked.mockImplementation(async () => answer("running"));
    const stop = watchAnalysis("/a", vi.fn(), onTrouble);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);
    expect(onTrouble).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);
    expect(onTrouble.mock.calls).toEqual([[true]]);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);
    expect(onTrouble.mock.calls).toEqual([[true], [false]]);
    stop();
  });

  it("does not take being stopped for a failure", async () => {
    const onTrouble = vi.fn();
    asked.mockRejectedValueOnce(new Error("network"));
    asked.mockRejectedValueOnce(new Error("network"));
    asked.mockImplementation(
      (_url, init) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error()));
        }),
    );
    const stop = watchAnalysis("/a", vi.fn(), onTrouble);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    stop();
    await vi.advanceTimersByTimeAsync(1);
    expect(onTrouble).not.toHaveBeenCalled();
  });

  it("does nothing once stopped, even with half an answer", async () => {
    const onEnd = vi.fn();
    let finish: (body: unknown) => void = () => {};
    const body = new Promise((resolve) => {
      finish = resolve;
    });
    asked.mockResolvedValue({ ok: true, json: () => body } as Response);
    const stop = watchAnalysis("/a", onEnd);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    stop();
    finish({ analysis: { status: "completed" } });
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    expect(onEnd).not.toHaveBeenCalled();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });
});
