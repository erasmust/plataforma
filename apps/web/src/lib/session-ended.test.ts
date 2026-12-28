import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isSessionEnded,
  reportSessionEnded,
  restoreSession,
} from "./session-ended";

describe("reportSessionEnded", () => {
  afterEach(() => {
    restoreSession();
    vi.unstubAllGlobals();
  });

  it("ends the session only when nobody is signed in, until it is restored", () => {
    vi.stubGlobal("window", {
      location: { pathname: "/estudiante/comparar", search: "?q=x" },
    });

    // Without permission, in conflict or broken is not signed out.
    for (const status of [200, 400, 403, 409, 500, 503])
      expect(reportSessionEnded({ status })).toBe(false);
    expect(reportSessionEnded(null)).toBe(false);
    expect(isSessionEnded()).toBe(false);

    expect(reportSessionEnded({ status: 401 })).toBe(true);
    expect(isSessionEnded()).toBe(true);
    expect(reportSessionEnded({ status: 200 })).toBe(false);
    expect(isSessionEnded()).toBe(true);

    restoreSession();
    expect(isSessionEnded()).toBe(false);

    // Signed in as somebody else, which also counts after a 401.
    expect(reportSessionEnded({ status: 412 })).toBe(true);
    expect(isSessionEnded()).toBe(true);
  });
});
