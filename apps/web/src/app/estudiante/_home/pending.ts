import { planIssue } from "./missing-guides";
import type { HomeProposal, StudentHome } from "./types";

/**
 * What is left to decide about the courses of the destination in focus. The
 * next step, «Te toca» and the phases all read it here, so they never ask for
 * something the others give as done (M6-29).
 */
export type PendingCourse = {
  courseId: string;
  title: string;
  kind: "condicional" | "sin_cubrir" | "sin_evaluar";
  /** Null without a candidate. */
  blockId: string | null;
  doubts: number;
};

/** In the draft, joined by hand or not: the student has already decided. */
export function isAttended(
  proposal: Pick<HomeProposal, "courseIds"> | null,
  courseId: string,
): boolean {
  return proposal?.courseIds.includes(courseId) ?? false;
}

export function pendingCourses(
  home: Pick<
    StudentHome,
    "destinations" | "focus" | "matrix" | "origin" | "proposal"
  >,
): PendingCourse[] {
  const column = home.destinations.findIndex(
    (d) => d.institutionId === home.focus.destinationId,
  );
  const focus = home.destinations[column];
  // Without the AI every block is «sin evaluar»: asking to resolve or replace
  // them would be noise. A changed guide has to be reviewed first.
  if (focus?.analysis?.status !== "completed" || focus.analysis.isPartial)
    return [];
  const { totals } = focus;
  if (focus.repeatable) return [];
  const courses = home.origin?.courses ?? [];
  if (planIssue(courses)) return [];
  const guideMissing = courses.some((c) => c.editionId === null);
  // Otherwise the analysis has to be repeated: its cells can be old.
  if (!totals?.comparable && !totals?.noFigure && !guideMissing) return [];

  return home.matrix.flatMap(({ course, cells }): PendingCourse[] => {
    const cell = cells[column];
    if (!cell || isAttended(home.proposal, course.courseId)) return [];
    const base = { courseId: course.courseId, title: course.title };
    if (cell.kind === "sin_bloque")
      return [{ ...base, kind: "sin_cubrir", blockId: null, doubts: 0 }];
    if (cell.kind !== "bloque" || cell.needsReview) return [];
    if (cell.status === "recomendada") return [];
    return [
      {
        ...base,
        kind: cell.status,
        blockId: cell.blockId,
        doubts: cell.doubtCount,
      },
    ];
  });
}

/**
 * Chosen courses that a started proposal leaves out. Without a guide of its
 * own, or any of the destination, a course has nothing to be joined with yet.
 */
export function coursesToJoin(
  home: Pick<StudentHome, "destinations" | "focus" | "origin" | "proposal">,
): {
  ready: number;
  withoutGuide: number;
} {
  const { proposal } = home;
  if (!proposal || proposal.blockCount === 0)
    return { ready: 0, withoutGuide: 0 };
  const left = (home.origin?.courses ?? []).filter(
    (c) => !isAttended(proposal, c.courseId),
  );
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  const ready = focus?.unread
    ? 0
    : left.filter((c) => c.editionId !== null).length;
  return { ready, withoutGuide: left.length - ready };
}
