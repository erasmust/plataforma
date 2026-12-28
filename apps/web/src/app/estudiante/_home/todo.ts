import { type AlertView, alertsView } from "./alerts";
import { matrixView } from "./matrix";
import type { StudentHome } from "./types";

/**
 * «Te toca» (M6-23): what waits for the student besides the next step, which
 * has its own place above. Everything comes from data the home already has, in
 * this order: alerts (a near deadline is one, with its date), unsaved proposal and courses of the destination in focus
 * without a recommended equivalence. Nothing is said twice.
 */
export type TodoItem =
  | { kind: "aviso"; key: string; alert: AlertView }
  | {
      kind: "propuesta";
      key: string;
      destination: string;
      /** The last saved one; 0 when there is none. */
      version: number;
      href: string;
    }
  | {
      kind: "condicional" | "sin_cubrir";
      key: string;
      course: string;
      doubts: number;
      href: string;
    };

/** Alerts are never cut; what the platform suggests is. */
export const MAX_SUGGESTIONS = 3;

export function todoItems(home: StudentHome): TodoItem[] {
  if (home.state !== "en_marcha") return [];
  const step = home.nextStep;
  const alerts: TodoItem[] = alertsView(home).map((alert) => ({
    kind: "aviso",
    key: alert.key,
    alert,
  }));

  const column = home.destinations.findIndex(
    (d) => d.institutionId === home.focus.destinationId,
  );
  const focus = home.destinations[column];
  if (!focus) return alerts;
  const items: TodoItem[] = [];

  // An empty draft cannot be saved as a version yet.
  if (
    home.proposal?.hasUnversionedChanges &&
    home.proposal.blockCount > 0 &&
    step.rule !== "guardar_version"
  )
    items.push({
      kind: "propuesta",
      key: "propuesta",
      destination: focus.name,
      version: home.proposal.versions.at(-1)?.versionNumber ?? 0,
      href: `/estudiante/propuestas/${home.proposal.draftId}`,
    });

  // Without them, the cells can be older than today's selection.
  if (focus.totals?.comparable || focus.totals?.noFigure)
    for (const row of matrixView(home).rows) {
      const cell = row.cells[column];
      if (!cell || cell.previous || cell.block?.needsReview) continue;
      if (cell.status !== "condicional" && cell.status !== "sin_cubrir")
        continue;
      // In the proposal, the student has already decided on it (same rule as
      // the next step).
      if (cell.block?.inProposal) continue;
      if (
        "courseId" in step &&
        step.courseId === row.courseId &&
        step.destinationId === focus.institutionId
      )
        continue;
      items.push({
        kind: cell.status,
        key: `${cell.status}:${row.courseId}`,
        course: row.title,
        doubts: cell.block?.doubts ?? 0,
        href: `${cell.href}#evidencia`,
      });
    }
  return [...alerts, ...items.slice(0, MAX_SUGGESTIONS)];
}
