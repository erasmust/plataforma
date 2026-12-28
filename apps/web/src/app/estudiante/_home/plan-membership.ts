import { listPlanCourses } from "@ea/catalog";

/**
 * Which of these courses are not among the ones we have in the student's plans.
 * A plan only has the courses of the guides published for it, so this says what
 * we know of the plan, not what the plan is. Nothing can be said of a course
 * while there is no plan, or none of its courses.
 */
export async function planMembership(
  studyPlanIds: readonly string[],
  courseIds: readonly string[],
): Promise<{ planKnown: boolean; outsidePlan: Set<string> }> {
  const rows = await Promise.all(studyPlanIds.map((id) => listPlanCourses(id)));
  const inPlan = new Set(rows.flat().map((row) => row.course.id));
  const planKnown = inPlan.size > 0;
  return {
    planKnown,
    outsidePlan: new Set(
      planKnown ? courseIds.filter((id) => !inPlan.has(id)) : [],
    ),
  };
}
