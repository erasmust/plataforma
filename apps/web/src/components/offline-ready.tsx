"use client";

import { useEffect } from "react";

/**
 * Turns on `/sw.js`, which only says that a page could not be opened (lib/offline-worker.ts).
 * A browser without workers, or a page without HTTPS, goes on without it.
 */
export function OfflineReady() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    navigator.serviceWorker
      ?.register("/sw.js", { updateViaCache: "none" })
      .catch(() => {});
  }, []);
  return null;
}
