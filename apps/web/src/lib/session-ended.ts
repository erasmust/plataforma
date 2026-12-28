"use client";

import { useSyncExternalStore } from "react";
import { returnPath } from "./return-path";

/**
 * Whether the server has said that nobody is signed in any more. While it
 * lasts, `SessionGuard` hides the page and nothing may be sent on its own.
 * The value is the address to come back to, null with a session.
 */
let ended: string | null = null;
const listeners = new Set<() => void>();

function set(value: string | null) {
  if ((ended === null) === (value === null)) return;
  ended = value;
  for (const listener of listeners) listener();
}

/**
 * Whether an answer says that nobody is signed in any more. If so it also
 * hides the page behind the notice that offers to sign in, so the caller only
 * has to stop: no error of its own, no refresh and no navigation, which would
 * throw away what the student was writing.
 */
export function reportSessionEnded(
  answer: { status: number } | null | undefined,
): boolean {
  if (answer?.status !== 401) return false;
  const { pathname, search } = window.location;
  set(returnPath(pathname + search));
  return true;
}

/** For what is sent without a click: it waits until the session is back. */
export function isSessionEnded(): boolean {
  return ended !== null;
}

/** Only after checking with the server that the same account is signed in. */
export function restoreSession(): void {
  set(null);
}

export function useSessionEnded(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => ended,
    () => null,
  );
}
