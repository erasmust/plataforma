"use client";

import { PAGE_ACCOUNT_HEADER } from "./page-account";
import { untilInterrupted } from "./session-ended";

let pageAccount: string | null = null;

/** Only `SessionGuard` calls it, with the account the page was drawn for. */
export function setPageAccount(accountId: string | null): void {
  pageAccount = accountId;
}

/**
 * The only way in which a page asks our API for something: it names the
 * account of the page, and what is still on its way when the session ends is
 * dropped, as if the connection had failed.
 */
export function accountFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (pageAccount) headers.set(PAGE_ACCOUNT_HEADER, pageAccount);
  const signal = untilInterrupted();
  return fetch(input, {
    ...init,
    headers,
    signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
  });
}
