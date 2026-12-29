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
    () => accountId && read(accountId),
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
  window.dispatchEvent(new Event(CHANGED));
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
