import type { AnalysisStatus } from "@ea/engine";
import type { StudentHome } from "./types";

/** An analysis the home is waiting for (M6-04 polish). */
export type WatchedAnalysis = { analysisId: string; destination: string };

/** Destinations, saved or not, whose latest analysis is still queued or running. */
export function watchedAnalyses(home: StudentHome): WatchedAnalysis[] {
  return watchedOf(
    [...home.destinations, ...(home.otherWork ?? [])].flatMap((d) =>
      d.analysis ? [{ ...d.analysis, destination: d.name }] : [],
    ),
  );
}

/** The same for the other pages, which name each destination on their own. */
export function watchedOf(
  latest: readonly {
    id: string;
    status: AnalysisStatus;
    /** Without a name the page does not show it either. */
    destination: string | undefined;
  }[],
): WatchedAnalysis[] {
  return latest.flatMap((a) =>
    a.destination && (a.status === "queued" || a.status === "running")
      ? [{ analysisId: a.id, destination: a.destination }]
      : [],
  );
}

/** 4 s during the first minute, then 10 s, then 30 s after five minutes. */
export function pollDelay(elapsedMs: number): number {
  if (elapsedMs < 60_000) return 4_000;
  if (elapsedMs < 300_000) return 10_000;
  return 30_000;
}
