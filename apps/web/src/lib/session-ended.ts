"use client";

import { useSyncExternalStore } from "react";
import { forgetStudent } from "./forget-browser";
import { OTHER_ACCOUNT_STATUS } from "./page-account";
import { returnPath } from "./return-path";
import { welcomeAnswers } from "./welcome-answers";

/**
 * Why the page can no longer be used: nobody is signed in, or somebody else
 * is. While it lasts, `SessionGuard` hides the page and nothing may be sent on
 * its own.
 */
export type Interruption =
  /** `returnTo` is the address to come back to. */
  | { reason: "ended"; returnTo: string }
  | { reason: "otherAccount" }
  /** Not known yet, for a page that has been away; `failed`, for now. */
  | { reason: "unchecked"; failed: boolean };

let interruption: Interruption | null = null;
let pending = new AbortController();
const listeners = new Set<() => void>();

function set(value: Interruption | null) {
  interruption = value;
  if (value && value.reason !== "unchecked") {
    const dropped = pending;
    pending = new AbortController();
    dropped.abort();
    // The cookie may already be of whoever is signed in now.
    if (value.reason === "ended") forgetStudent();
    else welcomeAnswers.forget();
  }
  for (const listener of listeners) listener();
}

/**
 * Whether an answer says that nobody is signed in any more, or that somebody
 * else is. If so it also hides the page, so the caller only has to stop: no
 * error of its own, no refresh and no navigation, which would throw away what
 * the student was writing.
 */
export function reportSessionEnded(
  answer: { status: number } | null | undefined,
): boolean {
  if (answer?.status === OTHER_ACCOUNT_STATUS) {
    reportOtherAccount();
    return true;
  }
  if (answer?.status !== 401) return false;
  reportSignedOut();
  return true;
}

export function reportSignedOut(): void {
  if (interruption && interruption.reason !== "unchecked") return;
  const { pathname, search } = window.location;
  set({ reason: "ended", returnTo: returnPath(pathname + search) });
}

export function reportOtherAccount(): void {
  if (interruption?.reason !== "otherAccount") set({ reason: "otherAccount" });
}

/** Hides the page until it is known who is signed in. */
export function reportUnchecked(failed = false): void {
  if (interruption && interruption.reason !== "unchecked") return;
  set({ reason: "unchecked", failed });
}

/** The page that was waiting is still of whoever is signed in. */
export function confirmSession(): void {
  if (interruption?.reason === "unchecked") set(null);
}

/** For what is sent without a click: it waits until the session is back. */
export function isSessionEnded(): boolean {
  return interruption !== null;
}

/** Whether an answer, or another tab, has said that nobody is signed in. */
export function isSignedOut(): boolean {
  return interruption?.reason === "ended";
}

/** Aborted when the session that is open now ends. */
export function untilInterrupted(): AbortSignal {
  return pending.signal;
}

/** Only once the server has drawn the page again for the same account. */
export function restoreSession(): void {
  if (interruption) set(null);
}

export function useInterruption(): Interruption | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => interruption,
    () => null,
  );
}
