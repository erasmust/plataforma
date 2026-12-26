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
  /** Questions for coordination, never counted without evaluation. */
  doubts: number;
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
      doubts: 0,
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
        return {
          ...base,
          status: a.isPartial ? "sin_evaluar" : block.status,
          href: motor(block.id),
          titles: block.destinationCourseEditionIds.flatMap(
            (id) => editions.get(id)?.title || [],
          ),
          doubts: a.isPartial ? 0 : block.doubts.filter(isOpenQuestion).length,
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
