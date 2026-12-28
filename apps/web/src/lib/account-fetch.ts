"use client";

import { PAGE_ACCOUNT_HEADER } from "./page-account";

let pageAccount: string | null = null;

/** Only `SessionGuard` calls it, with the account the page was drawn for. */
export function setPageAccount(accountId: string | null): void {
  pageAccount = accountId;
}

/**
 * The only way in which a page asks our API for something: it names the
 * account of the page.
 */
export function accountFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (pageAccount) headers.set(PAGE_ACCOUNT_HEADER, pageAccount);
  return fetch(input, { ...init, headers });
}
