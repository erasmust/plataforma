import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountFetch, setPageAccount } from "./account-fetch";
import { PAGE_ACCOUNT_HEADER } from "./page-account";

beforeEach(() =>
  vi.stubGlobal("window", {
    location: { pathname: "/estudiante", search: "" },
  }),
);
afterEach(() => {
  setPageAccount(null);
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
