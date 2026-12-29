"use client";

import { useSearchParams } from "next/navigation";
import { useEffect } from "react";

/**
 * Puts in the address the destination that is in view, so that drawing the page
 * again keeps it: another tab may have opened a different one meanwhile.
 */
export function keepDestination(destinationId: string) {
  const url = new URL(window.location.href);
  if (url.searchParams.get("destino") === destinationId) return;
  url.searchParams.set("destino", destinationId);
  window.history.replaceState(null, "", url);
}

/** For a page that is always of one destination. */
export function KeepDestination({ destinationId }: { destinationId: string }) {
  const asked = useSearchParams().get("destino");
  useEffect(() => {
    if (asked !== destinationId) keepDestination(destinationId);
  }, [asked, destinationId]);
  return null;
}
