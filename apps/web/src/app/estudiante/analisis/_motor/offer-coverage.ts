import { type AnalysisFragmentInput, llmAnalysisDoubtSchema } from "@ea/engine";
import {
  evidenceKey,
  hasEvidenceText,
  type PlacementEvidence,
  placementKey,
} from "../../placement";
import type { SemesterInput, SemesterRehearsal } from "./semester";
import { rankSemesters, type SemesterAssessment } from "./semester-ranking";

type Selection = Omit<
  SemesterInput,
  "placement" | "mobilityPeriod" | "destinationEditions" | "links"
>;
export type OfferCase = Pick<SemesterInput, "destinationEditions" | "links"> & {
  offer: PlacementEvidence;
  fragments: readonly AnalysisFragmentInput[];
  assessments: readonly SemesterAssessment[];
};

function coverageGaps(
  selection: Selection,
  destinations: OfferCase["destinationEditions"],
  rehearsal: SemesterRehearsal,
) {
  const missing = new Set(rehearsal.missingOriginCourseIds);
  const unverified = new Set(rehearsal.unverifiedEditionIds);
  // Only editions unique across both sides reach the credit check.
  const unsupported = new Set(
    rehearsal.creditIssues.map((issue) => issue.editionId),
  );
  const unverifiedSources = new Set(rehearsal.unverifiedCreditSourceEditionIds);
  // Match semester identity without trimming. Keep every original position,
  // including duplicates collapsed into one unverified ID by the rehearsal.
  function positions(
    editions: OfferCase["destinationEditions"],
    ids: Set<string>,
  ) {
    return editions.flatMap(({ editionId }, i) =>
      ids.has(editionId.toLowerCase()) ? [i] : [],
    );
  }
  return {
    unverifiedDestinationEditions: positions(destinations, unverified),
    missingOriginSelections: selection.selectedOriginCourseIds.flatMap(
      (id, i) => (missing.has(id.toLowerCase()) ? [i] : []),
    ),
    unsupportedOriginCredits: positions(selection.originEditions, unsupported),
    unsupportedDestinationCredits: positions(destinations, unsupported),
    unverifiedOriginCreditSources: positions(
      selection.originEditions,
      unverifiedSources,
    ),
    unverifiedDestinationCreditSources: positions(
      destinations,
      unverifiedSources,
    ),
  };
}

function missingReason(
  result: ReturnType<typeof rankSemesters>,
  editions: OfferCase["destinationEditions"],
) {
  const { rehearsal, groups, outside } = result;
  if (rehearsal.invalidAsOf) return "invalid_as_of";
  // A verified judgment can fail a restriction or lack a comparable total.
  // Neither makes it a recommendation. Unjudged options remain in outside.
  if (groups.length || outside.some((option) => option.evaluation)) return null;
  if (!editions.length) return "no_editions";
  // One current edition per course survives the semester selection.
  const courses = new Set(editions.map((e) => e.courseId.toLowerCase()));
  if (
    !rehearsal.unverifiedEditionIds.length &&
    rehearsal.excludedByRule.length === courses.size
  )
    return "all_excluded_by_rule";
  if (!rehearsal.selectedOrigins.length) return "no_usable_origin";
  if (outside.length) return "no_verified_assessment";
  if (rehearsal.unverifiedEditionIds.length) return "unverified_editions";
  if (rehearsal.creditIssues.length) return "unsupported_credits";
  return "no_combination";
}

/** Coverage of the supplied synthetic offers for one selection, never an
 * estimate of catalogue coverage or a ranking across universities. */
export function offerCoverage(
  selection: Selection,
  cases: readonly OfferCase[],
) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { offer } of cases) {
    const key = placementKey(offer);
    if (!key) continue;
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  }

  // Preserve the succession chain even for an unusable rule.
  const rules = selection.rules.map((rule) =>
    hasEvidenceText(rule.sourceQuote) ? rule : { ...rule, sourceQuote: "" },
  );
  // Verdicts identify their source by rule ID. As in storage, there
  // must be exactly one record per ID, including drafts and successors.
  const ambiguousRules =
    new Set(rules.map((rule) => rule.id)).size !== rules.length;
  const offered = new Set<string>();
  const analyzed = new Set<string>();
  const rejected: {
    index: number;
    reason: "unverified_offer" | "ambiguous_offer" | "ambiguous_rules";
  }[] = [];
  const rows: {
    index: number;
    assessed: number[];
    outside: ReturnType<typeof rankSemesters>["outside"][number]["reason"][];
    exclusions: { edition: number; rules: number[] }[];
    gaps: ReturnType<typeof coverageGaps>;
    reason: ReturnType<typeof missingReason>;
  }[] = [];
  for (const [index, item] of cases.entries()) {
    const { offer, links, destinationEditions, fragments, assessments } = item;
    const key = evidenceKey(offer);
    if (
      !key ||
      !hasEvidenceText(offer.sourceQuote) ||
      !llmAnalysisDoubtSchema.shape.sourceUrl.safeParse(offer.sourceUrl).success
    ) {
      rejected.push({ index, reason: "unverified_offer" });
      continue;
    }
    if (ambiguousRules) {
      rejected.push({ index, reason: "ambiguous_rules" });
      continue;
    }
    if (repeated.has(key)) {
      rejected.push({ index, reason: "ambiguous_offer" });
      continue;
    }
    const {
      offerId,
      campusId,
      destinationInstitutionId,
      academicYear,
      period,
    } = offer;
    const result = rankSemesters(
      {
        ...selection,
        placement: {
          offerId,
          campusId,
          destinationInstitutionId,
          academicYear,
        },
        mobilityPeriod: period,
        rules,
        links: links.filter((link) => hasEvidenceText(link.sourceQuote)),
        destinationEditions,
      },
      fragments,
      assessments,
    );
    const reason = missingReason(result, destinationEditions);
    offered.add(destinationInstitutionId);
    if (reason === null) analyzed.add(destinationInstitutionId);
    // References into this exact input only. Never return free text, URLs,
    // guides or the serialized assessment keys as part of the counters.
    const evaluated = new Set([
      ...result.groups.flat().map((entry) => entry.key),
      ...result.outside
        .filter((entry) => entry.evaluation)
        .map((entry) => entry.key),
    ]);
    const exclusions = result.rehearsal.excludedByRule.flatMap((course) => {
      const edition = destinationEditions.findIndex(
        (e) => e.editionId.toLowerCase() === course.editionId,
      );
      if (edition < 0) return [];
      const verdicts = [...course.periodVerdicts, ...course.languageVerdicts];
      return {
        edition,
        rules: rules.flatMap((rule, i) =>
          verdicts.some(
            (v) => v.verdict === "no_cumple" && v.ruleId === rule.id,
          )
            ? [i]
            : [],
        ),
      };
    });
    rows.push({
      index,
      assessed: assessments.flatMap((entry, i) =>
        evaluated.has(entry.key) ? [i] : [],
      ),
      outside: result.outside.map((option) => option.reason),
      exclusions,
      gaps: coverageGaps(selection, destinationEditions, result.rehearsal),
      reason,
    });
  }
  return {
    rows,
    rejected,
    placements: {
      offered: rows.length,
      analyzed: rows.filter((row) => row.reason === null).length,
    },
    universities: { offered: offered.size, analyzed: analyzed.size },
  };
}
