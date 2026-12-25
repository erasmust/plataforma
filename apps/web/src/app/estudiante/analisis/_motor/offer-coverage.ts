import { type AnalysisFragmentInput, llmAnalysisDoubtSchema } from "@ea/engine";
import {
  evidenceKey,
  type PlacementEvidence,
  placementKey,
} from "../../placement";
import type { SemesterInput } from "./semester";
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

function missingReason(
  result: ReturnType<typeof rankSemesters>,
  editions: number,
) {
  const { rehearsal, groups, outside } = result;
  // A verified judgment can fail a restriction or lack a comparable total.
  // Neither makes it a recommendation. Unjudged options remain in outside.
  if (groups.length || outside.some((option) => option.evaluation)) return null;
  if (!editions) return "no_editions";
  if (rehearsal.excludedByRule.length === editions)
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

  const offered = new Set<string>();
  const analyzed = new Set<string>();
  const rejected: {
    index: number;
    reason: "unverified_offer" | "ambiguous_offer";
  }[] = [];
  const rows: {
    offer: PlacementEvidence;
    reason: ReturnType<typeof missingReason>;
    result: ReturnType<typeof rankSemesters>;
  }[] = [];
  for (const [index, item] of cases.entries()) {
    const { offer, links, destinationEditions, fragments, assessments } = item;
    const key = evidenceKey(offer);
    if (
      !key ||
      !["S1", "S2"].includes(offer.period) ||
      [
        offer.destinationInstitutionId,
        offer.offerId,
        offer.campusId,
        offer.academicYear,
      ].some((value) => value !== value.trim()) ||
      !llmAnalysisDoubtSchema.shape.sourceUrl.safeParse(offer.sourceUrl).success
    ) {
      rejected.push({ index, reason: "unverified_offer" });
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
        links,
        destinationEditions,
      },
      fragments,
      assessments,
    );
    const reason = missingReason(result, destinationEditions.length);
    offered.add(destinationInstitutionId);
    if (reason === null) analyzed.add(destinationInstitutionId);
    const { sourceUrl, sourceQuote } = offer;
    rows.push({
      offer: { ...result.rehearsal.placement, sourceUrl, sourceQuote },
      reason,
      result,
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
