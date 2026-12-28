"use client";

import type { AnalysisStatus } from "@ea/engine";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "../../../components/ui/button";
import { StatusIcon } from "../_home/status-icon";
import { watchAnalysis } from "./watch-analysis";

export function AnalysisProgressWatcher({
  analysisId,
  initialStatus,
}: {
  analysisId: string;
  initialStatus: AnalysisStatus;
}) {
  const router = useRouter();
  const t = useTranslations("StudentAnalysis");
  const [checking, setChecking] = useState(false);

  const inProgress = initialStatus === "queued" || initialStatus === "running";

  useEffect(() => {
    if (!inProgress) return;
    return watchAnalysis(`/api/estudiante/analisis/${analysisId}`, () =>
      router.refresh(),
    );
  }, [analysisId, inProgress, router]);

  useEffect(() => {
    if (!checking) return;
    const timer = window.setTimeout(() => setChecking(false), 600);
    return () => window.clearTimeout(timer);
  }, [checking]);

  if (!inProgress) return null;

  function handleManualRefresh() {
    setChecking(true);
    router.refresh();
  }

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
          {t("progressBody")}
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
