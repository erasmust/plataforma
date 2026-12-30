import { describe, expect, it, vi } from "vitest";
import { createJoinRequest } from "./join-request";

describe("request to join by hand", () => {
  it("opens the panel that is already on screen, once", () => {
    const request = createJoinRequest();
    const open = vi.fn();
    const stop = request.listen("a", open);
    request.ask("a");
    expect(open).toHaveBeenCalledTimes(1);
    stop();
    const again = vi.fn();
    request.listen("a", again);
    expect(again).not.toHaveBeenCalled();
  });

  it("waits for a panel that has not loaded yet", () => {
    const request = createJoinRequest();
    request.ask("a");
    const open = vi.fn();
    request.listen("a", open);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("is not answered by the panel of another course that loads in between", () => {
    const request = createJoinRequest();
    request.ask("b");
    const before = vi.fn();
    request.listen("a", before)();
    expect(before).not.toHaveBeenCalled();
    const open = vi.fn();
    request.listen("b", open);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("keeps only the last request", () => {
    const request = createJoinRequest();
    request.ask("a");
    request.ask("b");
    const first = vi.fn();
    request.listen("a", first);
    expect(first).not.toHaveBeenCalled();
  });

  it("does not call a panel that is gone", () => {
    const request = createJoinRequest();
    const gone = vi.fn();
    request.listen("a", gone)();
    request.ask("a");
    expect(gone).not.toHaveBeenCalled();
  });
});
