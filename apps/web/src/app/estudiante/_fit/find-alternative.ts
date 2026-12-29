import {
  type AnalysisCourseEdition,
  listCurrentAnalysisEditions,
} from "@ea/catalog";
import {
  listOriginAnalysisEditions,
  selectOneCurrentEditionPerCourse,
} from "@ea/engine";
import type { StudentContextRecord } from "@ea/mobility";
import { nextWithoutClash } from "./alternative";
import type { FitStudent } from "./fit";
import type { CourseFit } from "./fit-text";
import { loadFits, type StudentRules } from "./load";

export type Alternative = {
  found: {
    edition: AnalysisCourseEdition;
    title: string;
    topics: string[];
    fit: CourseFit;
  } | null;
};

/**
 * Looks in today's guides of the destination for the next course that does not
 * clash. Null when there is nothing to compare: the student no longer chose
 * the course, or its guide is not published.
 */
export async function findAlternative({
  context,
  student,
  rules,
  destinationId,
  originCourseIds,
  taken,
  destinations,
}: {
  context: StudentContextRecord;
  /** The stay may be the one of the draft. */
  student: FitStudent;
  rules: StudentRules;
  destinationId: string;
  originCourseIds: readonly string[];
  taken: readonly string[];
  /** Current guides of the destination, if they were already read. */
  destinations?: readonly AnalysisCourseEdition[];
}): Promise<Alternative | null> {
  const chosen = originCourseIds.filter((id) =>
    context.originCourseIds.includes(id),
  );
  if (chosen.length === 0) return null;
  const [origin, current] = await Promise.all([
    listOriginAnalysisEditions({ ...context, originCourseIds: chosen }),
    destinations ??
      listCurrentAnalysisEditions({ institutionId: destinationId }),
  ]);
  const origins = selectOneCurrentEditionPerCourse(
    origin.editions,
    context.academicYear,
  );
  if (origins.length === 0) return null;
  const next = nextWithoutClash({
    origins,
    destinations: selectOneCurrentEditionPerCourse(
      current,
      context.academicYear,
    ),
    taken: new Set(taken),
    student,
    ...rules,
  });
  if (!next) return { found: null };
  const { edition, topics } = next;
  const fit = (await loadFits(student, rules, [edition])).get(
    edition.editionId,
  );
  return fit
    ? { found: { edition, title: edition.title, topics, fit } }
    : { found: null };
}
