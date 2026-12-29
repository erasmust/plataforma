"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useInterruption } from "../../../lib/session-ended";
import {
  cookieValue,
  DESTINATION_COOKIE,
  destinationIn,
} from "./current-destination";

const CHANGED = "ea-current-destination";

function read(accountId: string): string | null {
  const found = document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${DESTINATION_COOKIE}=`));
  if (!found) return null;
  return destinationIn(
    decodeURIComponent(found.slice(DESTINATION_COOKIE.length + 1)),
    accountId,
  );
}

/**
 * The one this tab speaks of. The cookie is of the whole browser: read again,
 * the menu would follow what another tab opened while its page stays.
 */
let shown: { accountId: string; destinationId: string | null } | null = null;
let seen = 0;

function inThisTab(accountId: string): string | null {
  if (shown?.accountId !== accountId)
    shown = { accountId, destinationId: read(accountId) };
  return shown.destinationId;
}

function show(accountId: string, destinationId: string): void {
  if (inThisTab(accountId) === destinationId) return;
  shown = { accountId, destinationId };
  seen++;
  window.dispatchEvent(new Event(CHANGED));
}

/** How many times this tab has changed from one destination to another. */
export const destinationsSeen = () => seen;

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGED, onChange);
  return () => window.removeEventListener(CHANGED, onChange);
}

/** For the menu, which is not drawn again when the page changes. */
export function useRememberedDestination(
  accountId: string | null,
): string | null {
  return useSyncExternalStore(
    subscribe,
    () => accountId && inThisTab(accountId),
    () => null,
  );
}

export function rememberDestination(
  accountId: string,
  destinationId: string,
): void {
  const value = encodeURIComponent(cookieValue(accountId, destinationId));
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  // biome-ignore lint/suspicious/noDocumentCookie: Cookie Store is missing in browsers that Next supports.
  document.cookie = `${DESTINATION_COOKIE}=${value}; Path=/; SameSite=Lax${secure}`;
  show(accountId, destinationId);
}

/** In a page that chose it: the menu says the same, and nothing is kept. */
export function ShowDestination({
  accountId,
  destinationId,
}: {
  accountId: string;
  destinationId: string;
}) {
  useEffect(() => show(accountId, destinationId), [accountId, destinationId]);
  return null;
}

/** In a page the student opened for one of their saved destinations. */
export function RememberDestination({
  accountId,
  destinationId,
}: {
  accountId: string;
  destinationId: string;
}) {
  const interrupted = useInterruption() !== null;
  useEffect(() => {
    if (!interrupted) rememberDestination(accountId, destinationId);
  }, [accountId, destinationId, interrupted]);
  return null;
}
