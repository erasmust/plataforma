"use client";

import { PAGE_ACCOUNT_HEADER } from "./page-account";
import { untilInterrupted } from "./session-ended";

let pageAccount: string | null = null;

const writeListeners = new Set<(path: string) => void>();

/** Calls back after each change our API accepted from this page. */
export function onAccountWrite(listener: (path: string) => void): () => void {
  writeListeners.add(listener);
  return () => writeListeners.delete(listener);
}

/** Only `SessionGuard` calls it, with the account the page was drawn for. */
export function setPageAccount(accountId: string | null): void {
  pageAccount = accountId;
}

export const accountOfPage = (): string | null => pageAccount;

/**
 * The only way in which a page asks our API for something: it names the
 * account of the page, and what is still on its way when the session ends is
 * dropped, as if the connection had failed.
 */
export async function accountFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (pageAccount) headers.set(PAGE_ACCOUNT_HEADER, pageAccount);
  const signal = untilInterrupted();
  const response = await fetch(input, {
    ...init,
    headers,
    signal: init?.signal ? either(init.signal, signal) : signal,
  });
  if (response.ok && (init?.method ?? "GET") !== "GET")
    for (const listener of writeListeners) listener(String(input));
  return response;
}

/** `AbortSignal.any`, which the oldest browsers that Next supports lack. */
function either(...signals: AbortSignal[]): AbortSignal {
  if ("any" in AbortSignal && AbortSignal.any) return AbortSignal.any(signals);
  const joined = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) joined.abort(signal.reason);
    signal.addEventListener("abort", () => joined.abort(signal.reason), {
      signal: joined.signal,
    });
  }
  return joined.signal;
}
