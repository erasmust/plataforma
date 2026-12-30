import type { AnalysisCourseEdition } from "@ea/catalog";
import {
  type AnalysisDetailRecord,
  type BalanceRule,
  type CourseFallback,
  type EvaluatedBlock,
  type FallbackAlternative,
  type SemesterCourse,
  type SemesterFallback,
  type SemesterFallbackInput,
  semesterFallback,
} from "@ea/engine";
import type { RuleRecord } from "@ea/institutions";
import type {
  ProposalBlock,
  ProposalBlockItem,
  StudentContextRecord,
} from "@ea/mobility";
import { stillHolds } from "../../../_home/course-result";
import { editionsInUse } from "../../../_home/origin-selection";
import { sharesLanguage } from "../../../languages";
import { itemKey } from "../../_plan/join";

type Analysis = Pick<
  AnalysisDetailRecord,
  "contextId" | "createdAt" | "status" | "blocks"
>;

export const toCourse = (item: ProposalBlockItem): SemesterCourse => ({
  key: itemKey(item),
  title: item.title,
  creditsValue: item.creditsValue,
  creditsSystem: item.creditsSystem,
  period: item.period,
});

/** Blocks of the last analysis that a new one would still read the same. */
export function evaluatedToday(
  analysis: Analysis | null,
  context: StudentContextRecord,
  editions: readonly AnalysisCourseEdition[],
  inUse: ReadonlySet<string>,
): EvaluatedBlock[] {
  const courseOf = new Map(editions.map((e) => [e.editionId, e.courseId]));
  return (analysis?.blocks ?? []).flatMap((b) => {
    const ids = [...b.originCourseEditionIds, ...b.destinationCourseEditionIds];
    if (
      !analysis ||
      b.status === "sin_evaluar" ||
      !stillHolds(analysis, context, ids, inUse)
    )
      return [];
    const keys = (of: readonly string[]) =>
      of.flatMap((id) => courseOf.get(id) ?? []);
    const [originKeys, destinationKeys] = [
      keys(b.originCourseEditionIds),
      keys(b.destinationCourseEditionIds),
    ];
    // One guide that is not here would make it look smaller than it is.
    if (originKeys.length + destinationKeys.length !== ids.length) return [];
    return [
      {
        id: b.id,
        status: b.status,
        originKeys,
        destinationKeys,
        doubts: b.doubts.map(({ message, sourceUrl }) => ({
          message,
          sourceUrl,
        })),
      },
    ];
  });
}

/** What the engine needs, from the draft and today's guides and rules. */
export function fallbackInput({
  draft,
  context,
  analysis,
  originEditions,
  destinationEditions,
  rules,
  centreId,
  asOf,
  balance = null,
}: {
  draft: {
    blocks: readonly ProposalBlock[];
    period: StudentContextRecord["period"];
    academicYear: string | null;
  };
  context: StudentContextRecord;
  analysis: Analysis | null;
  originEditions: readonly AnalysisCourseEdition[];
  destinationEditions: readonly AnalysisCourseEdition[];
  rules: readonly RuleRecord[];
  centreId: string | null;
  asOf: string;
  balance?: BalanceRule | null;
}): SemesterFallbackInput {
  return {
    // A block with nothing on the other side covers nothing that could fall.
    blocks: draft.blocks
      .filter((b) => b.destinationItems.length > 0)
      .map((b) => ({
        id: b.id,
        origin: b.originItems.map(toCourse),
        destination: b.destinationItems.map(toCourse),
      })),
    originEditions,
    destinationEditions,
    evaluated: evaluatedToday(
      analysis,
      context,
      [...originEditions, ...destinationEditions],
      editionsInUse(context, originEditions, destinationEditions),
    ),
    rules,
    asOf,
    balance,
    scope: {
      institutionId: context.institutionId,
      centreId,
      degreeId: context.degreeId,
      studyPlanId: context.studyPlanId,
    },
    mobilityPeriod: draft.period,
    academicYear: draft.academicYear ?? context.academicYear,
    studentLanguages: context.languages,
    speaks: (languages) => sharesLanguage(languages, context.languages),
  };
}

export type FallbackView = SemesterFallback & {
  /** The course that falls; null when there is none to look at. */
  selected: CourseFallback | null;
  /** What takes its place in «Qué tendrías que rehacer». */
  chosen: FallbackAlternative | null;
};

export function fallbackView(
  input: SemesterFallbackInput,
  asked: { course: string | null; alternative: string | null },
): FallbackView {
  const result = semesterFallback(input);
  const selected =
    result.courses.find((c) => c.course.key === asked.course) ??
    // Without asking for one, the first that has no way out of its own.
    result.courses.find((c) => c.level !== "propio") ??
    result.courses[0] ??
    null;
  return {
    ...result,
    selected,
    chosen:
      selected?.alternatives.find((a) => a.id === asked.alternative) ??
      selected?.alternatives[0] ??
      null,
  };
}

/** Courses that keep for themselves something this one could also use. */
export function sharedWith(
  fallback: SemesterFallback,
  course: CourseFallback,
): string[] {
  const usable = new Set(
    course.alternatives
      .filter((a) => a.strength !== "parcial")
      .flatMap((a) => a.courses.map((c) => c.courseId)),
  );
  return fallback.courses
    .filter(
      (c) =>
        c !== course && c.reserve?.courses.some((r) => usable.has(r.courseId)),
    )
    .map((c) => c.course.title);
}
