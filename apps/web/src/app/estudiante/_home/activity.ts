import { madridDate } from "../../../lib/madrid-date";
import type { StudentHome } from "./types";

/**
 * «Actividad» (M6-24): the latest facts of the student's own work, newest
 * first. Only what the home can date: an analysis that ended, a guide or rule
 * change that marked one for review, and the saved versions of the proposals.
 * It does not depend on the destination in focus. Nothing is inferred.
 */
export type ActivityItem = {
  key: string;
  at: string;
  destination: string;
  href: string;
} & (
  | { kind: "analizado" | "fallido" | "guia_cambiada" }
  | { kind: "version"; version: number }
);

export const MAX_ACTIVITY = 4;

export function activityItems(home: StudentHome): ActivityItem[] {
  if (home.state !== "en_marcha") return [];
  const items: ActivityItem[] = [];
  for (const d of home.destinations) {
    const a = d.analysis;
    if (!a) continue;
    const base = {
      destination: d.name,
      href: `/estudiante/analisis/${a.id}`,
    };
    if (a.completedAt && a.status === "failed")
      items.push({
        ...base,
        kind: "fallido",
        key: `fallido:${a.id}`,
        at: a.completedAt,
      });
    else if (
      a.completedAt &&
      (a.status === "completed" || a.status === "needs_review")
    )
      items.push({
        ...base,
        kind: "analizado",
        key: `analizado:${a.id}`,
        at: a.completedAt,
      });
    if (a.reviewMarkedAt && a.status === "needs_review")
      items.push({
        ...base,
        kind: "guia_cambiada",
        key: `guia:${a.id}`,
        at: a.reviewMarkedAt,
      });
  }
  for (const v of home.savedVersions ?? [])
    items.push({
      kind: "version",
      key: `version:${v.id}`,
      at: v.createdAt,
      destination:
        home.destinations.find((d) => d.institutionId === v.destinationId)
          ?.name ?? "",
      version: v.versionNumber,
      href: `/estudiante/propuestas/${v.draftId}`,
    });
  return items
    .filter((item) => !Number.isNaN(Date.parse(item.at)))
    .sort((x, y) => Date.parse(y.at) - Date.parse(x.at))
    .slice(0, MAX_ACTIVITY);
}

const shortDay = new Intl.DateTimeFormat("es", {
  day: "numeric",
  month: "short",
  timeZone: "Europe/Madrid",
});

/** «21 dic» in Madrid time; null for something that happened today. */
export function activityDay(at: string, asOf: string): string | null {
  const date = new Date(at);
  return madridDate(date) === asOf
    ? null
    : shortDay.format(date).replace(".", "");
}
