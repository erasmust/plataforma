import { describe, expect, it, vi } from "vitest";
import { createJoinRequest } from "./join-request";

describe("request to join by hand", () => {
  it("opens the panel that is already on screen, once", () => {
    const request = createJoinRequest();
    const open = vi.fn();
    request.listen(open);
    request.ask(true);
    expect(open).toHaveBeenCalledTimes(1);

    const next = vi.fn();
    request.listen(next);
    expect(next).not.toHaveBeenCalled();
  });

  it("waits for a panel that has not loaded yet", () => {
    const request = createJoinRequest();
    request.ask(true);
    const open = vi.fn();
    request.listen(open);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("leaves the panel of another course closed until the new one arrives", () => {
    const request = createJoinRequest();
    const other = vi.fn();
    const stop = request.listen(other);
    request.ask(false);
    expect(other).not.toHaveBeenCalled();
    stop();
    const open = vi.fn();
    request.listen(open);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("does not call a panel that is gone", () => {
    const request = createJoinRequest();
    const gone = vi.fn();
    request.listen(gone)();
    request.ask(true);
    expect(gone).not.toHaveBeenCalled();
  });
});
