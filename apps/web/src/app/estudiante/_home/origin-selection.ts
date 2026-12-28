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

/** Only look up missing choices when needed. A retained course may have a
 * published guide at this university without belonging to the current plan. */
export async function getOriginSelection(context: StudentContextRecord) {
  const { editions, studyPlanIds } = await listOriginAnalysisEditions(context);
  const selected = selectOneCurrentEditionPerCourse(
    editions,
    context.academicYear,
  );
  const available = new Set(selected.map((e) => e.courseId));
  const missing = context.originCourseIds.filter((id) => !available.has(id));
  const outsidePlan = new Set<string>();
  const titles = new Map<string, string>();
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
    for (const id of missing) if (!inPlan.has(id)) outsidePlan.add(id);
    for (const row of summaries) titles.set(row.courseId, row.title);
  }
  return {
    editions,
    selected,
    planKnown: studyPlanIds.length > 0,
    outsidePlan,
    titles,
  };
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
