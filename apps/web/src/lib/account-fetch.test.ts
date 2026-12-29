import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountFetch, onAccountWrite, setPageAccount } from "./account-fetch";
import { PAGE_ACCOUNT_HEADER } from "./page-account";
import { reportSessionEnded, restoreSession } from "./session-ended";

beforeEach(() =>
  vi.stubGlobal("window", {
    location: { pathname: "/estudiante", search: "" },
  }),
);
afterEach(() => {
  setPageAccount(null);
  restoreSession();
  vi.unstubAllGlobals();
});

it("names the account of the page and keeps the other headers", async () => {
  const send = vi.fn(async (_url: unknown, _init?: RequestInit) =>
    Response.json({}),
  );
  vi.stubGlobal("fetch", send);
  const sent = () => new Headers(send.mock.lastCall?.[1]?.headers);

  await accountFetch("/api/x");
  expect(sent().has(PAGE_ACCOUNT_HEADER)).toBe(false);
  setPageAccount("a");
  await accountFetch("/api/x", { headers: { "content-type": "text/plain" } });
  expect(sent().get(PAGE_ACCOUNT_HEADER)).toBe("a");
  expect(sent().get("content-type")).toBe("text/plain");
});

it("tells of accepted changes only", async () => {
  const seen = vi.fn();
  const stop = onAccountWrite(seen);
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json({}, { status: url === "/api/bad" ? 409 : 200 }),
  );
  await accountFetch("/api/x");
  await accountFetch("/api/bad", { method: "PUT" });
  expect(seen).not.toHaveBeenCalled();
  await accountFetch("/api/x", { method: "PUT" });
  expect(seen).toHaveBeenCalledWith("/api/x");
  stop();
  await accountFetch("/api/y", { method: "POST" });
  expect(seen).toHaveBeenCalledTimes(1);
});

it.each([401, 412])(
  "drops what was on its way when a %i arrives, and nothing sent later",
  async (status) => {
    let finish = () => {};
    // As the browser does: the signal also cuts a body that is being read.
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const body = new ReadableStream({
        start(controller) {
          init.signal?.addEventListener("abort", () =>
            controller.error(new DOMException("", "AbortError")),
          );
          finish = () => {
            controller.enqueue(new TextEncoder().encode("{}"));
            controller.close();
          };
        },
      });
      return new Response(body);
    });
    const early = await accountFetch("/api/x");
    const own = new AbortController();
    const other = await accountFetch("/api/x", { signal: own.signal });
    expect(reportSessionEnded({ status })).toBe(true);
    await expect(early.json()).rejects.toThrow();
    await expect(other.json()).rejects.toThrow();

    // Checking the session has to work meanwhile, and so has the page after.
    const later = await accountFetch("/api/x");
    restoreSession();
    finish();
    expect(await later.json()).toEqual({});
  },
);

it("cuts a request by either signal in a browser that cannot join them", async () => {
  const { any } = AbortSignal;
  Object.assign(AbortSignal, { any: undefined });
  try {
    const signals: AbortSignal[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      if (init.signal) signals.push(init.signal);
      return Response.json({});
    });
    const own = new AbortController();
    await accountFetch("/api/x", { signal: own.signal });
    await accountFetch("/api/x", { signal: new AbortController().signal });
    await accountFetch("/api/x", { signal: AbortSignal.abort() });
    expect(signals.map((s) => s.aborted)).toEqual([false, false, true]);
    own.abort();
    expect(signals.map((s) => s.aborted)).toEqual([true, false, true]);
    reportSessionEnded({ status: 401 });
    expect(signals.map((s) => s.aborted)).toEqual([true, true, true]);
  } finally {
    Object.assign(AbortSignal, { any });
  }
});
