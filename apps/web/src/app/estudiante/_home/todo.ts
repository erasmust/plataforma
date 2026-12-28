import { type AlertView, alertsView } from "./alerts";
import { cellHref } from "./matrix";
import { type PendingCourse, pendingCourses } from "./pending";
import type { StudentHome } from "./types";

/**
 * «Te toca» (M6-23): what waits for the student besides the next step, which
 * has its own place above. Everything comes from data the home already has, in
 * this order: alerts (a near deadline is one, with its date), unsaved proposal
 * and courses of the destination in focus left to decide. Nothing is said
 * twice.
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
      kind: PendingCourse["kind"];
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

  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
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

  for (const course of pendingCourses(home)) {
    if (
      "courseId" in step &&
      step.courseId === course.courseId &&
      step.destinationId === focus.institutionId
    )
      continue;
    items.push({
      kind: course.kind,
      key: `${course.kind}:${course.courseId}`,
      course: course.title,
      doubts: course.doubts,
      href: `${cellHref(focus.institutionId, course.courseId)}#evidencia`,
    });
  }
  return [...alerts, ...items.slice(0, MAX_SUGGESTIONS)];
}
