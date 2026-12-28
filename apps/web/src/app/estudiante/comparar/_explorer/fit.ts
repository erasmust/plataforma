import type { AnalysisDetailRecord } from "@ea/engine";
import { isOpenQuestion } from "../../_home/build-home";
import { courseResult, isOutdated } from "../../_home/course-result";
import type { CellStatus } from "../../_home/matrix";

/**
 * How each chosen course fits in each analysed destination (M6-20): the
 * columns of the Explorer table and the course rows of the comparison. It
 * only reads the latest analysis of every destination, so a cell always
 * points to the block and the quotes behind it.
 */

export type FitCourse = {
  courseId: string;
  title: string;
  code: string;
  /** Credits of its current guide; null without one. */
  credits: string | null;
};

export type FitCell = {
  courseId: string;
  status: CellStatus;
  /** The block (or the uncovered course) in the Motor; null with no result. */
  href: string | null;
  /** Courses of the destination in the block. */
  titles: string[];
  /** Other chosen courses in the same block: one equivalence, not several. */
  sharedWith: string[];
  /** Questions for coordination, never counted without evaluation. */
  doubts: number;
  /** Those questions, as the analysis words them. */
  questions: string[];
  needsReview: boolean;
  /** The link opens a result older than the current selection. */
  previous: boolean;
};

export type CourseFit = {
  courses: FitCourse[];
  /** Cells in the order of `courses`; no entry without an analysis. */
  byDestination: ReadonlyMap<string, FitCell[]>;
  /** Attempts and results older than the current selection: destination to its analysis. */
  outdated: ReadonlyMap<string, string>;
};

type Edition = {
  editionId: string;
  courseId: string;
  code: string;
  title: string;
};

type Analysis = Pick<
  AnalysisDetailRecord,
  | "id"
  | "destinationInstitutionId"
  | "contextId"
  | "status"
  | "isPartial"
  | "createdAt"
  | "inputEditionIds"
  | "doubts"
> & {
  blocks: readonly Pick<
    AnalysisDetailRecord["blocks"][number],
    | "id"
    | "status"
    | "originCourseEditionIds"
    | "destinationCourseEditionIds"
    | "doubts"
  >[];
};

export type CourseFitInput = {
  context: { id: string; originCourseIds: readonly string[]; updatedAt: Date };
  /** Current edition of each chosen course that has a published guide. */
  originEditions: readonly (Omit<Edition, "editionId"> & {
    creditsValue?: string;
  })[];
  /** Public titles of the chosen courses without a guide. */
  titles: ReadonlyMap<string, string>;
  /** The latest analysis of each destination. */
  analyses: readonly Analysis[];
  /** Editions the blocks refer to and the ones the analyses read. */
  editions: readonly Edition[];
  /**
   * By analysis, the chosen courses without a block that have their own row
   * in the Motor. The others get no link: it would open another course.
   */
  evidence: ReadonlyMap<string, ReadonlySet<string>>;
};

/** What a chosen course looks like where nothing was analysed. */
export const unknownCell = (courseId: string): FitCell => ({
  courseId,
  status: "sin_analisis",
  href: null,
  titles: [],
  sharedWith: [],
  doubts: 0,
  questions: [],
  needsReview: false,
  previous: false,
});

/**
 * What a cell can answer today: a result that waits for a review is shown with
 * its notice, but it neither leaves a destination out nor orders the table.
 */
export const currentStatus = (
  cell: Pick<FitCell, "status" | "needsReview">,
): CellStatus => (cell.needsReview ? "sin_analisis" : cell.status);

export type Pending = {
  /** Open questions, each once, with the courses that raise it. */
  questions: { message: string; courses: string[]; href: string | null }[];
  /** Chosen courses that are conditional for a rule, without a question. */
  conditional: string[];
  /** Chosen courses its analysis found nothing for. */
  uncovered: string[];
  /** Chosen courses it could not evaluate. */
  unread: string[];
  total: number;
};

/**
 * What is still to be checked in a destination, or null without a complete
 * and current analysis: then the number would look like an answer.
 */
export function pendingOf(
  fit: Pick<CourseFit, "courses" | "byDestination" | "outdated">,
  destinationId: string,
): Pending | null {
  const cells = fit.byDestination.get(destinationId);
  if (!cells?.length || fit.outdated.has(destinationId)) return null;
  if (
    cells.some(
      (c) =>
        c.previous ||
        c.needsReview ||
        c.status === "sin_analisis" ||
        c.status === "analizando" ||
        c.status === "fallido",
    )
  )
    return null;
  const byMessage = new Map<string, Pending["questions"][number]>();
  const conditional: string[] = [];
  const uncovered: string[] = [];
  const unread: string[] = [];
  cells.forEach((cell, i) => {
    const course = fit.courses[i];
    const title = course?.title || course?.code || "";
    if (cell.status === "condicional" && cell.questions.length === 0)
      conditional.push(title);
    if (cell.status === "sin_cubrir") uncovered.push(title);
    if (cell.status === "sin_evaluar") unread.push(title);
    for (const message of cell.questions) {
      const known = byMessage.get(message);
      if (!known)
        byMessage.set(message, { message, courses: [title], href: cell.href });
      else if (!known.courses.includes(title)) known.courses.push(title);
    }
  });
  const questions = [...byMessage.values()];
  return {
    questions,
    conditional,
    uncovered,
    unread,
    total:
      questions.length + conditional.length + uncovered.length + unread.length,
  };
}

export function courseFit(input: CourseFitInput): CourseFit {
  const { context } = input;
  const origin = new Map(input.originEditions.map((e) => [e.courseId, e]));
  const editions = new Map(input.editions.map((e) => [e.editionId, e]));
  const courses = [...new Set(context.originCourseIds)].map((courseId) => ({
    courseId,
    title: origin.get(courseId)?.title ?? input.titles.get(courseId) ?? "",
    code: origin.get(courseId)?.code ?? "",
    credits: origin.get(courseId)?.creditsValue?.trim() || null,
  }));

  const cellOf = (a: Analysis, courseId: string): FitCell => {
    const base = {
      courseId,
      href: null,
      titles: [],
      sharedWith: [],
      doubts: 0,
      questions: [],
      needsReview: false,
      previous: false,
    };
    const motor = (bloque: string) =>
      `/estudiante/analisis/${a.id}?${new URLSearchParams({ bloque })}`;
    const needsReview = a.status === "needs_review";
    const result = courseResult(
      a,
      context,
      courseId,
      (id) => editions.get(id)?.courseId,
    );
    switch (result.kind) {
      case "analizando":
      case "fallido":
        return { ...base, status: result.kind };
      // A way to the old result, never a fit.
      case "anterior":
        return {
          ...base,
          status: "sin_analisis",
          href: result.block ? motor(result.block.id) : null,
          previous: result.block !== null,
        };
      case "bloque": {
        const { block } = result;
        const status = a.isPartial ? "sin_evaluar" : block.status;
        const open = a.isPartial ? [] : block.doubts.filter(isOpenQuestion);
        return {
          ...base,
          status,
          href: motor(block.id),
          titles: block.destinationCourseEditionIds.flatMap(
            (id) => editions.get(id)?.title || [],
          ),
          // Not evaluated is not an equivalence, of one course or of several.
          sharedWith:
            status === "sin_evaluar"
              ? []
              : block.originCourseEditionIds.flatMap((id) => {
                  const other = editions.get(id);
                  return other && other.courseId !== courseId
                    ? other.title?.trim() || other.code || []
                    : [];
                }),
          doubts: open.length,
          questions: open.map((d) => d.message),
          needsReview,
        };
      }
      case "sin_leer":
        return { ...base, status: "sin_analisis" };
      case "sin_evaluar":
      case "sin_candidata":
        return {
          ...base,
          status: result.kind === "sin_evaluar" ? "sin_evaluar" : "sin_cubrir",
          href: input.evidence.get(a.id)?.has(courseId)
            ? motor(`curso-${courseId}`)
            : null,
          needsReview,
        };
    }
  };

  return {
    courses,
    byDestination: new Map(
      input.analyses.map((a) => [
        a.destinationInstitutionId,
        courses.map((c) => cellOf(a, c.courseId)),
      ]),
    ),
    outdated: new Map(
      input.analyses
        .filter((a) => isOutdated(a, context))
        .map((a) => [
          a.destinationInstitutionId,
          `/estudiante/analisis/${a.id}`,
        ]),
    ),
  };
}
