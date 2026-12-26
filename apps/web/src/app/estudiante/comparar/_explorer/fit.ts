import type { AnalysisDetailRecord } from "@ea/engine";
import { isOpenQuestion } from "../../_home/build-home";
import type { CellStatus } from "../../_home/matrix";

/**
 * How each chosen course fits in each analysed destination (M6-20): the
 * columns of the Explorer table and the course rows of the comparison. It
 * only reads the latest analysis of every destination, so a cell always
 * points to the block and the quotes behind it.
 */

export type FitCourse = { courseId: string; title: string; code: string };

export type FitCell = {
  courseId: string;
  status: CellStatus;
  /** The block (or the uncovered course) in the Motor; null with no result. */
  href: string | null;
  /** Courses of the destination in the block. */
  titles: string[];
  /** Questions for coordination, never counted without evaluation. */
  doubts: number;
  needsReview: boolean;
};

export type CourseFit = {
  courses: FitCourse[];
  /** Cells in the order of `courses`; no entry without an analysis. */
  byDestination: ReadonlyMap<string, FitCell[]>;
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
  originEditions: readonly Omit<Edition, "editionId">[];
  /** Public titles of the chosen courses without a guide. */
  titles: ReadonlyMap<string, string>;
  /** The latest analysis of each destination. */
  analyses: readonly Analysis[];
  /** Editions the blocks refer to. */
  editions: readonly Edition[];
};

export function courseFit(input: CourseFitInput): CourseFit {
  const { context } = input;
  const origin = new Map(input.originEditions.map((e) => [e.courseId, e]));
  const editions = new Map(input.editions.map((e) => [e.editionId, e]));
  const courses = [...new Set(context.originCourseIds)].map((courseId) => ({
    courseId,
    title: origin.get(courseId)?.title ?? input.titles.get(courseId) ?? "",
    code: origin.get(courseId)?.code ?? "",
  }));

  const cellOf = (a: Analysis, courseId: string): FitCell => {
    const base = {
      courseId,
      href: null,
      titles: [],
      doubts: 0,
      needsReview: false,
    };
    if (a.status === "queued" || a.status === "running")
      return { ...base, status: "analizando" };
    if (a.status === "failed") return { ...base, status: "fallido" };
    const motor = (bloque: string) =>
      `/estudiante/analisis/${a.id}?${new URLSearchParams({ bloque })}`;
    const needsReview = a.status === "needs_review";
    const block = a.blocks.find((b) =>
      b.originCourseEditionIds.some(
        (id) => editions.get(id)?.courseId === courseId,
      ),
    );
    if (block)
      return {
        courseId,
        status: a.isPartial ? "sin_evaluar" : block.status,
        href: motor(block.id),
        titles: block.destinationCourseEditionIds.flatMap(
          (id) => editions.get(id)?.title || [],
        ),
        doubts: a.isPartial ? 0 : block.doubts.filter(isOpenQuestion).length,
        needsReview,
      };
    // «Sin candidata» is a result, so the analysis has to have looked for the
    // course: same selection since then and a guide to compare. Otherwise it
    // is simply not analysed.
    const searched =
      a.contextId === context.id &&
      context.updatedAt < a.createdAt &&
      origin.has(courseId);
    return searched
      ? {
          ...base,
          status: "sin_cubrir",
          href: motor(`curso-${courseId}`),
          needsReview,
        }
      : { ...base, status: "sin_analisis" };
  };

  return {
    courses,
    byDestination: new Map(
      input.analyses.map((a) => [
        a.destinationInstitutionId,
        courses.map((c) => cellOf(a, c.courseId)),
      ]),
    ),
  };
}
