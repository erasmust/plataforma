import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchDeparture } from "./departure";
import { guardExits, requestExit } from "./exit-guard";

const ORIGIN = "http://localhost:3100";
const PAGE = `${ORIGIN}/estudiante/comparar`;

class FakeElement {
  constructor(private readonly href: string | null) {}
  closest() {
    return this.href
      ? { href: this.href, target: "", hasAttribute: () => false }
      : null;
  }
}

describe("watchDeparture", () => {
  let win: EventTarget & { location: URL };
  beforeEach(() => {
    win = Object.assign(new EventTarget(), { location: new URL(PAGE) });
    vi.stubGlobal("window", win);
    vi.stubGlobal("Element", FakeElement);
  });
  afterEach(() => vi.unstubAllGlobals());

  function click(href: string | null) {
    const event = Object.assign(new Event("click", { cancelable: true }), {
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });
    Object.defineProperty(event, "target", { value: new FakeElement(href) });
    win.dispatchEvent(event);
  }

  it("stays while nothing takes the student elsewhere", () => {
    const departure = watchDeparture();
    click(null);
    click(`${PAGE}#tabla`);
    click(`${PAGE}?detalle=brno`);
    expect(departure.stayed()).toBe(true);
  });

  it("has left as soon as a link is pressed, before its page opens", () => {
    const departure = watchDeparture();
    click(`${ORIGIN}/estudiante/plazos`);
    expect(win.location.href).toBe(PAGE);
    expect(departure.stayed()).toBe(false);
  });

  it("has left with a command, or when the address is another", () => {
    const command = watchDeparture();
    expect(requestExit(vi.fn())).toBe(true);
    expect(command.stayed()).toBe(false);
    command.stop();

    const back = watchDeparture();
    win.location.href = `${ORIGIN}/estudiante`;
    expect(back.stayed()).toBe(false);
  });

  it("does not count a departure that the page held", () => {
    const release = guardExits({ ask: vi.fn(), push: vi.fn() });
    const departure = watchDeparture();
    click(`${ORIGIN}/estudiante/plazos`);
    requestExit(vi.fn());
    expect(departure.stayed()).toBe(true);
    release();
  });

  it("stops looking", () => {
    const departure = watchDeparture();
    departure.stop();
    click(`${ORIGIN}/estudiante/plazos`);
    expect(departure.stayed()).toBe(true);
  });
});
