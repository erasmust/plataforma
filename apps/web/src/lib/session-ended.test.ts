import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isSessionEnded,
  isSignedOut,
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

    expect(isSignedOut()).toBe(false);
    expect(reportSessionEnded({ status: 401 })).toBe(true);
    expect(isSessionEnded()).toBe(true);
    expect(isSignedOut()).toBe(true);
    expect(reportSessionEnded({ status: 200 })).toBe(false);
    expect(isSessionEnded()).toBe(true);

    restoreSession();
    expect(isSessionEnded()).toBe(false);

    // Signed in as somebody else, which also counts after a 401.
    expect(reportSessionEnded({ status: 412 })).toBe(true);
    expect(isSessionEnded()).toBe(true);
    expect(isSignedOut()).toBe(false);
  });

  it("forgets what the browser keeps of the student, but nothing of the next one", () => {
    vi.stubGlobal("window", { location: { pathname: "/", search: "" } });
    const removeItem = vi.fn();
    vi.stubGlobal("sessionStorage", { removeItem });
    const page = { cookie: "" };
    vi.stubGlobal("document", page);

    reportSessionEnded({ status: 412 });
    expect(removeItem).toHaveBeenCalledWith("ea-welcome-answers");
    expect(page.cookie).toBe("");

    restoreSession();
    reportSessionEnded({ status: 401 });
    expect(removeItem).toHaveBeenCalledTimes(2);
    expect(page.cookie).toMatch(/^destino-actual=; Path=\/; Max-Age=0/);
  });
});
