import type { AnalysisCourseEdition } from "@ea/catalog";
import {
  type AnalysisRuleScope,
  evaluateLanguageCompatibility,
  evaluatePeriodCompatibility,
} from "@ea/engine";
import {
  getDegreeCentreId,
  listPublishedRulesForInstitution,
  type RuleRecord,
} from "@ea/institutions";
import type { StudentContextRecord } from "@ea/mobility";
import { listGuideFactFragments } from "@ea/sources";
import { madridDate } from "../../../lib/madrid-date";
import { httpUrl } from "../_home/alerts";
import {
  type Admitted,
  courseFit,
  type FitEdition,
  type FitStudent,
  type GuideFact,
} from "./fit";
import type { CourseFit, RuleQuote } from "./fit-text";

/** Today's rules of the student's university, for their own studies. */
export type StudentRules = {
  rules: readonly RuleRecord[];
  asOf: string;
  scope: AnalysisRuleScope;
};

export async function loadStudentRules(
  context: Pick<
    StudentContextRecord,
    "institutionId" | "degreeId" | "studyPlanId"
  >,
  now = new Date(),
): Promise<StudentRules> {
  const { institutionId, degreeId, studyPlanId } = context;
  const [rules, centreId] = await Promise.all([
    listPublishedRulesForInstitution(institutionId),
    getDegreeCentreId(institutionId, degreeId),
  ]);
  return {
    rules,
    asOf: madridDate(now),
    scope: { institutionId, centreId, degreeId, studyPlanId },
  };
}

/** Every rule that decides must be shown: without one quote, no claim. */
function quotesOf({
  status,
  citations,
}: ReturnType<typeof evaluatePeriodCompatibility>): RuleQuote[] {
  if (status !== "compatible") return [];
  const quotes = citations.map(({ sourceQuote, sourceUrl }) => ({
    quote: sourceQuote.trim(),
    href: httpUrl(sourceUrl) ?? "",
  }));
  return quotes.every((q) => q.quote && q.href) ? quotes : [];
}

/**
 * Reads the fit of many courses. The rules are only asked about what clashes,
 * and once for each combination of semester and languages.
 */
export function fitReader(
  student: FitStudent,
  { rules, asOf, scope }: StudentRules,
  facts: readonly GuideFact[],
): (edition: FitEdition) => CourseFit {
  const byExtraction = new Map<string, GuideFact[]>();
  for (const fact of facts) {
    const own = byExtraction.get(fact.extractionId);
    if (own) own.push(fact);
    else byExtraction.set(fact.extractionId, [fact]);
  }
  const seen = new Map<string, Admitted>();
  const admittedOf = (edition: FitEdition): Admitted => {
    const key = JSON.stringify([edition.periodNormalized, edition.languages]);
    const known = seen.get(key);
    if (known) return known;
    const admitted = {
      period: quotesOf(
        evaluatePeriodCompatibility({
          rules,
          asOf,
          scope,
          mobilityPeriod: student.period,
          teachingPeriod: edition.periodNormalized,
        }),
      ),
      language: quotesOf(
        evaluateLanguageCompatibility({
          rules,
          asOf,
          scope,
          teachingLanguages: edition.languages,
          declaredLanguages: student.languages,
        }),
      ),
    };
    seen.set(key, admitted);
    return admitted;
  };
  return (edition) => {
    const own = byExtraction.get(edition.extractionId) ?? [];
    const fit = courseFit(edition, own, student);
    return fit.state === "choca"
      ? courseFit(edition, own, student, admittedOf(edition))
      : fit;
  };
}

/** The fit of each course, by its edition. */
export async function loadFits(
  student: FitStudent,
  rules: StudentRules,
  editions: readonly (FitEdition & Pick<AnalysisCourseEdition, "editionId">)[],
): Promise<Map<string, CourseFit>> {
  const read = fitReader(
    student,
    rules,
    await listGuideFactFragments(editions.map((e) => e.extractionId)),
  );
  return new Map(editions.map((e) => [e.editionId, read(e)]));
}
