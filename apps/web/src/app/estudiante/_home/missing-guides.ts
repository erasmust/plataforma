import type { OriginCourse, StudentHome } from "./types";

/**
 * Why the selection cannot be compared with any destination yet, before
 * anything about its guides. Without a known plan it cannot be said that a
 * course is outside it, nor that its guide is missing.
 */
export type PlanIssue = "fuera_plan" | "plan_desconocido";

/** Why a chosen course has no guide to compare it with. */
export type NoGuide = "sin_guia" | PlanIssue;

export function planIssue(
  courses: readonly OriginCourse[] | undefined,
): PlanIssue | null {
  if (courses?.some((c) => c.outsidePlan)) return "fuera_plan";
  if (courses?.some((c) => c.planUnknown)) return "plan_desconocido";
  return null;
}

const lacksGuide = (c: OriginCourse) =>
  c.editionId === null && !c.outsidePlan && !c.planUnknown;

/**
 * Chosen courses without a published guide today (M6-11 follow-up). Their
 * credits cannot be proven, so the home cannot compare any analysis with
 * the student's origin credits; analysing again would not change that, so
 * the home names the missing guides instead of asking for a new analysis.
 */
export function missingGuideTitles(home: StudentHome): string[] {
  return (home.origin?.courses ?? [])
    .filter(lacksGuide)
    .map((c) => c.title)
    .filter((title) => title !== "");
}

/** Also with a course the catalogue no longer names. */
export function hasMissingGuides(home: StudentHome): boolean {
  return (home.origin?.courses ?? []).some(lacksGuide);
}

const list = new Intl.ListFormat("es", { style: "long", type: "conjunction" });

/** «Estadística II y Redes I», as Spanish lists are written. */
export function formatCourseList(titles: readonly string[]): string {
  return list.format(titles);
}
