import { calendarDaysBetween, madridDate } from "../../../lib/madrid-date";
import type { StudentHome } from "./types";

/**
 * «Desde tu última visita» (M6-08): what is new in the home since the end of
 * the previous visit, from data the home already has. Only facts with a date
 * after that instant count, so nothing is presented as new without proof:
 *
 * - an analysis that finished (or failed) after it;
 * - a guide or rule change that marked an analysis for review after it;
 * - a sourced deadline that entered the last two weeks after it.
 *
 * Nothing on the first visit, and nothing when there is nothing new.
 */

export type SinceItem =
  | {
      kind: "analizado" | "fallido";
      destinationId: string;
      destination: string;
      analysisId: string;
    }
  | {
      kind: "guia_cambiada";
      destinationId: string;
      destination: string;
      analysisId: string;
    }
  | { kind: "plazo"; key: string; label: string; daysLeft: number };

export type SinceView = { since: string; items: SinceItem[] };

/** Same threshold as the deadline alert and next step (ficha, 5.2 and 5.3). */
const SOON_DAYS = 14;
const MAX_ITEMS = 3;

function after(iso: string | null, since: number): boolean {
  if (!iso) return false;
  const at = Date.parse(iso);
  return !Number.isNaN(at) && at > since;
}

export function sinceLastVisit(
  home: StudentHome,
  max: number = MAX_ITEMS,
): SinceView | null {
  if (home.state !== "en_marcha" || !home.lastVisitSince) return null;
  const since = Date.parse(home.lastVisitSince);
  if (Number.isNaN(since)) return null;

  const items: SinceItem[] = [];
  const done = [
    ...home.destinations.map((d) => ({
      destinationId: d.institutionId,
      destination: d.name,
      analysis: d.analysis,
    })),
    ...(home.otherWork ?? []).map((d) => ({
      destinationId: d.destinationId,
      destination: d.name,
      analysis: d.analysis,
    })),
  ];
  for (const { analysis: a, ...names } of done) {
    if (!a) continue;
    const base = { ...names, analysisId: a.id };
    if (a.status === "needs_review" && after(a.reviewMarkedAt, since))
      items.push({ kind: "guia_cambiada", ...base });
    else if (
      (a.status === "completed" || a.status === "needs_review") &&
      after(a.completedAt, since)
    )
      items.push({ kind: "analizado", ...base });
    else if (a.status === "failed" && after(a.completedAt, since))
      items.push({ kind: "fallido", ...base });
  }

  // Calendar days in Madrid, like the days left: never periods of 24 hours.
  const daysSince = calendarDaysBetween(madridDate(new Date(since)), home.asOf);
  for (const deadline of home.deadlines) {
    if (deadline.daysLeft === null || deadline.daysLeft < 0) continue;
    if (deadline.daysLeft > SOON_DAYS) continue;
    // On the previous visit it was still further away than two weeks.
    if (deadline.daysLeft + Math.max(0, daysSince) <= SOON_DAYS) continue;
    items.push({
      kind: "plazo",
      key: deadline.key,
      label: deadline.label,
      daysLeft: deadline.daysLeft,
    });
  }

  // Changed guides first (they ask for action), then results, then dates.
  const order = { guia_cambiada: 0, fallido: 1, analizado: 2, plazo: 3 };
  items.sort((x, y) => order[x.kind] - order[y.kind]);
  return items.length > 0
    ? { since: home.lastVisitSince, items: items.slice(0, max) }
    : null;
}
