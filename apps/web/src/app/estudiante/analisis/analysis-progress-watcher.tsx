"use client";

import type { AnalysisStatus } from "@ea/engine";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { Button } from "../../../components/ui/button";
import { ageOf, formatAge } from "../_home/freshness";
import { StatusIcon } from "../_home/status-icon";
import { watchAnalysis } from "./watch-analysis";

/** From here on, the wait is worth a word: it is not a promise of a time. */
const LONG_WAIT_MS = 10 * 60_000;

export function AnalysisProgressWatcher({
  analysisId,
  initialStatus,
  requestedAt,
}: {
  analysisId: string;
  initialStatus: AnalysisStatus;
  requestedAt: string;
}) {
  const router = useRouter();
  const t = useTranslations("StudentAnalysis");
  const [checking, startChecking] = useTransition();
  // Once it ends this is no longer on the page, so an answer is always this.
  const [asked, setAsked] = useState(false);
  const [trouble, setTrouble] = useState(false);
  // The clock of the browser: none until it is on the page.
  const [now, setNow] = useState<Date | null>(null);

  const inProgress = initialStatus === "queued" || initialStatus === "running";

  useEffect(() => {
    if (!inProgress) return;
    return watchAnalysis(
      `/api/estudiante/analisis/${analysisId}`,
      () => router.refresh(),
      setTrouble,
    );
  }, [analysisId, inProgress, router]);

  useEffect(() => {
    if (!inProgress) return;
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, [inProgress]);

  if (!inProgress) return null;

  function handleManualRefresh() {
    startChecking(() => {
      router.refresh();
      setAsked(true);
    });
  }

  const ago = now ? formatAge(ageOf(requestedAt, now)) : null;
  const long =
    now !== null && now.getTime() - Date.parse(requestedAt) > LONG_WAIT_MS;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 text-sm"
    >
      <span className="flex min-w-0 flex-[1_1_320px] flex-col gap-0.5">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <span className="motion-safe:animate-pulse">
            <StatusIcon status="analizando" />
          </span>
          {t("progressTitle")}
        </span>
        <span className="text-pretty text-muted-foreground">
          {asked && !checking ? `${t("progressStill")} ` : null}
          {trouble
            ? t("progressTrouble")
            : long
              ? t("progressLong")
              : t("progressBody")}
          {ago ? ` ${t("progressAgo", { ago })}` : null}
        </span>
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handleManualRefresh}
        disabled={checking}
        className="min-h-11 md:pointer-fine:min-h-9"
      >
        {checking ? t("progressRefreshing") : t("progressRefresh")}
      </Button>
    </div>
  );
}
