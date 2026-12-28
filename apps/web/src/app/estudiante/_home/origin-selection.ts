import {
  type AnalysisCourseEdition,
  listCourseSummariesByIds,
  listPlanCourses,
} from "@ea/catalog";
import {
  listOriginAnalysisEditions,
  selectOneCurrentEditionPerCourse,
} from "@ea/engine";
import type { StudentContextRecord } from "@ea/mobility";
import type { NoGuide } from "./missing-guides";

/** The guides of the selected courses, and the one a new analysis would read
 * of each. */
export async function currentOriginEditions(
  context: StudentContextRecord,
  executor?: Parameters<typeof listOriginAnalysisEditions>[1],
) {
  const { editions, studyPlanIds } = await listOriginAnalysisEditions(
    context,
    executor,
  );
  const selected = selectOneCurrentEditionPerCourse(
    editions,
    context.academicYear,
  );
  return { editions, studyPlanIds, selected };
}

/** Only look up missing choices when needed. A retained course may have a
 * published guide at this university without belonging to the current plan. */
export async function getOriginSelection(context: StudentContextRecord) {
  const { editions, studyPlanIds, selected } =
    await currentOriginEditions(context);
  const available = new Set(selected.map((e) => e.courseId));
  const missing = context.originCourseIds.filter((id) => !available.has(id));
  const outsidePlan = new Set<string>();
  const titles = new Map<string, string>();
  // Without a known plan nothing says which courses are outside it.
  const planKnown = studyPlanIds.length > 0;
  if (missing.length) {
    const [summaries, plans] = await Promise.all([
      listCourseSummariesByIds(
        context.institutionId,
        missing,
        context.academicYear,
      ),
      Promise.all(studyPlanIds.map((id) => listPlanCourses(id))),
    ]);
    const inPlan = new Set(plans.flat().map((row) => row.course.id));
    if (planKnown)
      for (const id of missing) if (!inPlan.has(id)) outsidePlan.add(id);
    for (const row of summaries) titles.set(row.courseId, row.title);
  }
  return {
    editions,
    selected,
    planKnown,
    outsidePlan,
    titles,
  };
}

/** What can be said of a chosen course for which no guide was found. */
export function noGuideReason(
  selection: { planKnown: boolean; outsidePlan: ReadonlySet<string> },
  courseId: string,
): NoGuide {
  if (!selection.planKnown) return "plan_desconocido";
  return selection.outsidePlan.has(courseId) ? "fuera_plan" : "sin_guia";
}

/** The guides a new analysis would read today, chosen as the engine does. */
export function editionsInUse(
  context: Pick<StudentContextRecord, "academicYear">,
  origin: readonly { editionId: string }[],
  destination: readonly AnalysisCourseEdition[],
): Set<string> {
  return new Set(
    [
      ...origin,
      ...selectOneCurrentEditionPerCourse(destination, context.academicYear),
    ].map((e) => e.editionId),
  );
}
