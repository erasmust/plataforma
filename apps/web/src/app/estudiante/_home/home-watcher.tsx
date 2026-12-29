"use client";

import type { AnalysisStatus } from "@ea/engine";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { accountFetch } from "../../../lib/account-fetch";
import { isSessionEnded, reportSessionEnded } from "../../../lib/session-ended";
import { keepDestination, placeNow } from "../shell/keep-destination";
import { pollDelay, type WatchedAnalysis } from "./watch";

/**
 * Keeps the student home up to date while some destination is being
 * analysed (M6-04 polish), with the same endpoint and idea as
 * AnalysisProgressWatcher: ask for the status, and refresh the server render
 * once it is no longer queued or running. It waits longer the longer the
 * analysis takes, and does not ask while the tab is hidden.
 */

type Outcome = { destination: string; failed: boolean };

const ANNOUNCEMENT_MS = 8_000;

export function HomeAnalysisWatcher({
  watched,
  destinationId = null,
}: {
  watched: WatchedAnalysis[];
  /** The one in view, for a page that can also choose it on its own. */
  destinationId?: string | null;
}) {
  const router = useRouter();
  const t = useTranslations("StudentHomeWatcher");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const key = watched.map((w) => w.analysisId).join(",");

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the watched list
  useEffect(() => {
    if (watched.length === 0) return;
    const started = Date.now();
    let active = true;
    let timer: number | undefined;

    async function check() {
      if (!document.hidden && !isSessionEnded()) {
        for (const w of watched) {
          // It may have ended while the one before was on its way.
          if (isSessionEnded()) break;
          const from = placeNow();
          try {
            const response = await accountFetch(
              `/api/estudiante/analisis/${encodeURIComponent(w.analysisId)}`,
              { cache: "no-store" },
            );
            if (!active || reportSessionEnded(response)) break;
            if (!response.ok) continue;
            const payload = (await response.json().catch(() => null)) as {
              analysis?: { status?: AnalysisStatus };
            } | null;
            const status = payload?.analysis?.status;
            if (status && status !== "queued" && status !== "running") {
              setOutcome({
                destination: w.destination,
                failed: status === "failed",
              });
              if (destinationId) keepDestination(destinationId, from);
              router.refresh();
              return;
            }
          } catch {
            // A failed check is retried on the next round.
          }
        }
      }
      if (active)
        timer = window.setTimeout(check, pollDelay(Date.now() - started));
    }

    timer = window.setTimeout(check, pollDelay(0));
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [key, router, destinationId]);

  useEffect(() => {
    if (!outcome) return;
    const timer = window.setTimeout(() => setOutcome(null), ANNOUNCEMENT_MS);
    return () => window.clearTimeout(timer);
  }, [outcome]);

  return (
    <p
      role="status"
      className={
        outcome
          ? "home-settle fixed right-4 bottom-20 z-40 lg:right-6 lg:bottom-20 max-w-sm rounded-md border border-border-strong bg-surface px-4 py-3 text-sm text-foreground"
          : "sr-only"
      }
    >
      {outcome
        ? t(outcome.failed ? "failed" : "done", {
            destination: outcome.destination,
          })
        : ""}
    </p>
  );
}
