import { afterEach, describe, expect, it, vi } from "vitest";
import { reportSessionEnded, SESSION_ENDED } from "./session-ended";

describe("reportSessionEnded", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("opens the notice only when nobody is signed in", () => {
    const page = new EventTarget();
    const opened = vi.fn();
    page.addEventListener(SESSION_ENDED, opened);
    vi.stubGlobal("window", page);

    // Without permission, in conflict or broken is not signed out.
    for (const status of [200, 400, 403, 409, 500, 503])
      expect(reportSessionEnded({ status })).toBe(false);
    expect(reportSessionEnded(null)).toBe(false);
    expect(opened).not.toHaveBeenCalled();

    expect(reportSessionEnded({ status: 401 })).toBe(true);
    expect(opened).toHaveBeenCalledOnce();
  });
});
