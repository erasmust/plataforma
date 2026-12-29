import type { AnalysisCourseEdition } from "@ea/catalog";
import {
  type AnalysisRuleScope,
  selectBaseLayerCandidates,
  subjectsSharedWith,
} from "@ea/engine";
import type { RuleRecord } from "@ea/institutions";
import { type Admitted, courseFit, type FitStudent } from "./fit";

export type AlternativeInput = {
  /** The student's courses that the clashing suggestion answers. */
  origins: readonly AnalysisCourseEdition[];
  /** Current guides of the destination, one of each course. */
  destinations: readonly AnalysisCourseEdition[];
  /** Courses already suggested or joined, by their id. */
  taken: ReadonlySet<string>;
  student: FitStudent;
  rules: readonly RuleRecord[];
  asOf: string;
  scope: AnalysisRuleScope;
};

export type Alternative = {
  edition: AnalysisCourseEdition;
  /** Subjects both guides are about, in Spanish. */
  topics: string[];
};

/** What the sourced rules admit of a course, from their verdicts. */
export function admittedBy(
  verdicts: readonly { type: string; verdict: string }[],
): Admitted {
  const admits = (type: string) => {
    const own = verdicts.filter((v) => v.type === type);
    return own.length > 0 && own.every((v) => v.verdict === "cumple");
  };
  return { period: admits("period"), language: admits("language") };
}

/**
 * The next course by likeness that does not clash with the semester or the
 * languages of the student, when both guides are about the same subject. The
 * ranking of the engine orders the ones that share it, as in the analysis; the
 * suggestion of the analysis is not moved and stays first in view. Nothing
 * evaluates this one: the student joins it by hand.
 */
export function nextWithoutClash(input: AlternativeInput): Alternative | null {
  const { origins, student, rules, asOf, scope } = input;
  const shared = origins.map((origin) => subjectsSharedWith(origin));
  const topicsOf = new Map(
    input.destinations
      .filter((edition) => !input.taken.has(edition.courseId))
      .map((edition) => [
        edition.editionId,
        [...new Set(shared.flatMap((topics) => topics(edition)))],
      ]),
  );
  const { allCandidates } = selectBaseLayerCandidates({
    originEditions: origins,
    destinationEditions: input.destinations.filter(
      (edition) => (topicsOf.get(edition.editionId) ?? []).length > 0,
    ),
    rules,
    asOf,
    scope,
    mobilityPeriod: student.period,
    studentLanguages: student.languages,
  });
  for (const candidate of allCandidates) {
    const { edition } = candidate;
    const admitted = admittedBy([
      ...candidate.periodVerdicts,
      ...candidate.languageVerdicts,
    ]);
    if (courseFit(edition, [], student, admitted).state !== "choca")
      return { edition, topics: topicsOf.get(edition.editionId) ?? [] };
  }
  return null;
}
