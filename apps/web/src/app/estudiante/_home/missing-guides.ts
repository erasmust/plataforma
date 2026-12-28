import type { StudentHome } from "./types";

/**
 * Chosen courses without a published guide today (M6-11 follow-up). Their
 * credits cannot be proven, so the home cannot compare any analysis with
 * the student's origin credits; analysing again would not change that, so
 * the home names the missing guides instead of asking for a new analysis.
 */
export function missingGuideTitles(home: StudentHome): string[] {
  return (home.origin?.courses ?? [])
    .filter((c) => c.editionId === null && !c.outsidePlan)
    .map((c) => c.title)
    .filter((title) => title !== "");
}

/** Also with a course the catalogue no longer names. */
export function hasMissingGuides(home: StudentHome): boolean {
  return (home.origin?.courses ?? []).some(
    (c) => c.editionId === null && !c.outsidePlan,
  );
}

const list = new Intl.ListFormat("es", { style: "long", type: "conjunction" });

/** «Estadística II y Redes I», as Spanish lists are written. */
export function formatCourseList(titles: readonly string[]): string {
  return list.format(titles);
}
