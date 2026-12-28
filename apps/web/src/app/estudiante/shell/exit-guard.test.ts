import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportSessionEnded, restoreSession } from "../../../lib/session-ended";
import { guardExits, isSamePage, leavesPage, requestExit } from "./exit-guard";

const ORIGIN = "http://localhost:3100";
const PAGE = `${ORIGIN}/estudiante/asignaturas`;
const CLICK = {
  button: 0,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
};

function anchor(href: string, target = "", download = false) {
  return { href, target, hasAttribute: () => download };
}

describe("leavesPage", () => {
  it.each([
    `${ORIGIN}/estudiante`,
    `${ORIGIN}/estudiante/contexto`,
    `${ORIGIN}/cuenta/seguridad`,
    `${ORIGIN}/catalogo/a/b#guia`,
    `${PAGE}?otra=1`,
  ])("is true for a plain click to %s", (href) => {
    expect(leavesPage(CLICK, anchor(href), PAGE)).toBe(true);
    expect(leavesPage(CLICK, anchor(href, "_self"), PAGE)).toBe(true);
  });

  it.each([
    ["the same page", CLICK, anchor(PAGE)],
    ["an anchor of the page", CLICK, anchor(`${PAGE}#contenido`)],
    ["another site", CLICK, anchor("https://example.test/guia")],
    ["another tab", CLICK, anchor(`${ORIGIN}/estudiante`, "_blank")],
    ["a download", CLICK, anchor(`${ORIGIN}/estudiante`, "", true)],
    [
      "Ctrl and click",
      { ...CLICK, ctrlKey: true },
      anchor(`${ORIGIN}/estudiante`),
    ],
    [
      "Cmd and click",
      { ...CLICK, metaKey: true },
      anchor(`${ORIGIN}/estudiante`),
    ],
    [
      "Shift and click",
      { ...CLICK, shiftKey: true },
      anchor(`${ORIGIN}/estudiante`),
    ],
    ["the middle button", { ...CLICK, button: 1 }, anchor(`${ORIGIN}/x`)],
  ])("is false for %s", (_name, click, link) => {
    expect(leavesPage(click, link, PAGE)).toBe(false);
  });
});

it("compares pages without their anchor", () => {
  expect(isSamePage(PAGE, `${PAGE}#a`)).toBe(true);
  expect(isSamePage(PAGE, "/estudiante/asignaturas")).toBe(true);
  expect(isSamePage(PAGE, `${PAGE}?a=1`)).toBe(false);
  expect(isSamePage(PAGE, "https://example.test/estudiante/asignaturas")).toBe(
    false,
  );
});

type Traversal = {
  url: string;
  type?: string;
  sameDocument?: boolean;
  cancelable?: boolean;
};

/** A window at PAGE; its history only records where it is told to go. */
function fakeWindow(navigationApi: boolean) {
  const win = new EventTarget() as EventTarget & Record<string, unknown>;
  const navigation = new EventTarget() as EventTarget & Record<string, unknown>;
  const traverseTo = vi.fn((_key: string) => ({
    committed: Promise.reject(new Error("gone")),
    finished: Promise.reject(new Error("gone")),
  }));
  navigation.traverseTo = traverseTo;
  win.location = {
    href: PAGE,
    pathname: "/estudiante/asignaturas",
    search: "",
  };
  if (navigationApi) win.navigation = navigation;
  /** False when the page cancels it, as `dispatchEvent`. */
  const traverse = ({
    url,
    type = "traverse",
    sameDocument = true,
    cancelable = true,
  }: Traversal) =>
    navigation.dispatchEvent(
      Object.assign(new Event("navigate", { cancelable }), {
        navigationType: type,
        destination: { key: `key of ${url}`, url, sameDocument },
      }),
    );
  return { win, traverse, traverseTo };
}

describe("guardExits", () => {
  const push = vi.fn();
  const ask = vi.fn<(leave: () => void) => void>();

  function start(navigationApi = true) {
    const fake = fakeWindow(navigationApi);
    vi.stubGlobal("window", fake.win);
    return { ...fake, release: guardExits({ ask, push }) };
  }
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("holds a requested exit until it is released", () => {
    const { release } = start();
    const leave = vi.fn();
    expect(requestExit(leave)).toBe(false);
    expect(leave).not.toHaveBeenCalled();
    ask.mock.calls[0]?.[0]();
    expect(leave).toHaveBeenCalledTimes(1);

    release();
    expect(requestExit(leave)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("warns before unloading only while it holds", () => {
    const { win, release } = start();
    const unload = () =>
      win.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(unload()).toBe(false);
    release();
    expect(unload()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it("cancels Back, goes to the same entry on discard and tells when it fails", async () => {
    const { traverse, traverseTo, release } = start();
    const url = `${ORIGIN}/estudiante/plan`;
    expect(traverse({ url })).toBe(false);
    expect(traverseTo).not.toHaveBeenCalled();

    release();
    const departure = ask.mock.calls[0]?.[0]();
    expect(traverseTo).toHaveBeenCalledExactlyOnceWith(`key of ${url}`);
    await expect(departure).rejects.toThrow("gone");
    expect(traverse({ url })).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Traversal]>([
    ["an anchor of the page", { url: `${PAGE}#a` }],
    ["a page that unloads this one", { url: ORIGIN, sameDocument: false }],
    [
      "a Back the browser does not let cancel",
      { url: ORIGIN, cancelable: false },
    ],
    ["the navigation of the router", { url: ORIGIN, type: "push" }],
  ])("does not ask for %s", (_name, traversal) => {
    expect(start().traverse(traversal)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it("holds without asking while the session is over", () => {
    const { traverse } = start();
    const url = `${ORIGIN}/estudiante/plan`;
    reportSessionEnded({ status: 401 });
    expect(traverse({ url })).toBe(false);
    expect(requestExit(vi.fn())).toBe(false);
    expect(ask).not.toHaveBeenCalled();

    restoreSession();
    expect(traverse({ url })).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("still holds the other exits without the Navigation API", () => {
    start(false);
    expect(requestExit(vi.fn())).toBe(false);
  });
});
