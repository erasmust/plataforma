import {
  type AnalysisBlockDraft,
  type AnalysisDoubtDraft,
  type AnalysisEditionInput,
  type AnalysisFragmentInput,
  type BuildDisjointBlocksResult,
  buildDisjointAnalysisBlocks,
  containsForbiddenAcademicTerm,
  type LlmAnalysisOutput,
  llmAnalysisOutputSchema,
  type ProposedBlockInput,
} from "@ea/engine";
import { publicSourceLink } from "../../../equipo/source-link";
import { placementKey } from "../../placement";
import {
  prepareSemester,
  type SemesterInput,
  type SemesterRehearsal,
} from "./semester";
import { semesterLoad, sumSideCredits } from "./semester-load";
import { groupSemesterScores, type SemesterScore } from "./semester-order";

type Combination = NonNullable<SemesterRehearsal["initial"]>;
type Option = { key: string; combination: Combination };

// Synthetic judgments only. Never accept a persisted analysis of the university
// as evidence for one of its particular offers or campuses.
export type SemesterAssessment = {
  key: string;
  blocks: readonly ProposedBlockInput[];
  doubts?: readonly LlmAnalysisOutput["doubts"][number][];
};
type Ranked = Option &
  SemesterScore & { system: string; evaluation: BuildDisjointBlocksResult };
type Outside = Option & {
  reason:
    | "sin_evaluar"
    | "restriction"
    | "unverified_total"
    | "ambiguous_assessment";
  evaluation?: BuildDisjointBlocksResult;
};

function pairs(
  blocks: readonly Pick<
    ProposedBlockInput,
    "originCourseEditionIds" | "destinationCourseEditionIds"
  >[],
) {
  return blocks
    .map((b) =>
      JSON.stringify([b.originCourseEditionIds, b.destinationCourseEditionIds]),
    )
    .sort();
}

function editionKeys(editions: readonly AnalysisEditionInput[]) {
  return editions
    .map((e) =>
      JSON.stringify([
        e.courseId,
        e.editionId,
        e.extractionId,
        e.creditsValue,
        e.creditsSystem,
      ]),
    )
    .sort();
}

// A changed selection invalidates the judgment even if the new total is identical.
// Include unpaired origins. No re-use of a judgment after swapping two destinations.
function optionKey(
  scope: SemesterInput["scope"],
  rehearsal: SemesterRehearsal,
  combination: Combination,
) {
  return JSON.stringify([
    [scope.institutionId, scope.centreId, scope.degreeId, scope.studyPlanId],
    placementKey(rehearsal.placement),
    rehearsal.selectedCourseIds,
    editionKeys(rehearsal.selectedOrigins),
    editionKeys(combination.destinations),
    pairs(combination.blocks),
  ]);
}

function selectionTotal(rehearsal: SemesterRehearsal) {
  const { selectedOrigins, selectedCourseIds } = rehearsal;
  if (
    !selectedOrigins.length ||
    selectedOrigins.length !== selectedCourseIds.length
  )
    return null;
  return sumSideCredits(selectedOrigins);
}

function indexFragments(fragments: readonly AnalysisFragmentInput[]) {
  const result = new Map<string, AnalysisFragmentInput>();
  const seen = new Set<string>();
  for (const fragment of fragments) {
    const id = fragment.id.toLowerCase();
    if (seen.has(id)) result.delete(id);
    else result.set(id, fragment);
    seen.add(id);
  }
  return result;
}

function supportsEdition(
  claim: AnalysisBlockDraft["claims"][number],
  edition: AnalysisEditionInput,
  fragments: ReadonlyMap<string, AnalysisFragmentInput>,
) {
  const fragment = fragments.get(claim.fragmentId.toLowerCase());
  if (
    !fragment ||
    fragment.extractionId !== edition.extractionId ||
    !claim.sourceUrl ||
    !publicSourceLink(claim.sourceUrl) ||
    claim.sourceUrl !== edition.sourceUrl
  )
    return false;
  const { field } = fragment;
  return (
    (field === "contents" || field === "learningOutcomes") &&
    edition.fieldFragmentRefs[field]?.includes(fragment.id) &&
    edition[field]?.includes(claim.quotedText)
  );
}

function bilateralEvidence(
  block: AnalysisBlockDraft,
  origin: AnalysisEditionInput,
  destination: AnalysisEditionInput,
  fragments: ReadonlyMap<string, AnalysisFragmentInput>,
) {
  let from = false;
  let to = false;
  for (const claim of block.claims) {
    if (supportsEdition(claim, origin, fragments)) from = true;
    else if (supportsEdition(claim, destination, fragments)) to = true;
    else return false;
  }
  return from && to;
}

function validExplanation(text: string) {
  const visible = text
    .normalize("NFKC")
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "");
  return /\p{L}/u.test(visible) && !containsForbiddenAcademicTerm(visible);
}

function validDoubts(
  doubts: LlmAnalysisOutput["doubts"],
  sources: Set<string>,
) {
  return doubts.every(
    ({ code, message, sourceUrl }) =>
      !containsForbiddenAcademicTerm(code.replaceAll("_", " ")) &&
      validExplanation(message) &&
      (!sourceUrl || sources.has(sourceUrl)),
  );
}

function evaluate(
  input: ReturnType<typeof prepareSemester>["restrictions"],
  combination: Combination,
  assessment: SemesterAssessment,
  fragmentsById: ReadonlyMap<string, AnalysisFragmentInput>,
) {
  const parsed = llmAnalysisOutputSchema.safeParse({
    blocks: assessment.blocks,
    doubts: assessment.doubts,
  });
  if (!parsed.success) return null;
  const { blocks, doubts } = parsed.data;
  if (
    JSON.stringify(pairs(blocks)) !== JSON.stringify(pairs(combination.blocks))
  )
    return null;
  const origins = new Map(combination.origins.map((e) => [e.editionId, e]));
  const destinations = new Map(
    combination.destinations.map((e) => [e.editionId, e]),
  );
  const evaluation = buildDisjointAnalysisBlocks({
    ...input,
    originEditionsById: origins,
    destinationEditionsById: destinations,
    proposedBlocks: blocks,
    fragmentsById,
    isPartial: false,
  });
  if (
    evaluation.blocks.length !== combination.blocks.length ||
    evaluation.discardedClaims.length
  )
    return null;
  const sources = new Set<string>();
  for (const verdict of evaluation.analysisRuleVerdicts) {
    if (verdict.sourceUrl) sources.add(verdict.sourceUrl);
  }
  for (const block of evaluation.blocks) {
    const origin = origins.get(block.originCourseEditionIds[0] ?? "");
    const destination = destinations.get(
      block.destinationCourseEditionIds[0] ?? "",
    );
    // The D30 rehearsal generates only 1:1 pairs. Literal evidence on one
    // guide alone does not establish a correspondence with the other one.
    if (
      !origin ||
      !destination ||
      block.status === "sin_evaluar" ||
      origin.extractionId === destination.extractionId ||
      !bilateralEvidence(block, origin, destination, fragmentsById) ||
      !block.claims.every((claim) => validExplanation(claim.rationale))
    )
      return null;
    const blockSources = new Set<string>();
    for (const { sourceUrl } of [...block.claims, ...block.ruleVerdicts]) {
      if (sourceUrl) {
        blockSources.add(sourceUrl);
        sources.add(sourceUrl);
      }
    }
    if (!validDoubts(blocks[block.blockIndex]?.doubts ?? [], blockSources))
      return null;
  }
  if (!validDoubts(doubts, sources)) return null;
  for (const doubt of doubts) {
    evaluation.analysisDoubts.push({
      ...doubt,
      blockIndex: null,
      sourceUrl: doubt.sourceUrl ?? null,
    });
  }
  return evaluation;
}

function violatesRestriction(result: BuildDisjointBlocksResult) {
  return [
    ...result.analysisRuleVerdicts,
    ...result.blocks.flatMap((b) => b.ruleVerdicts),
  ].some((v) => v.verdict === "no_cumple");
}

// Count exact evaluated doubts within one scope, preserving all evidence.
function countDistinctDoubts(doubts: readonly AnalysisDoubtDraft[]) {
  return new Set(
    doubts.map(({ code, message, sourceUrl }) =>
      JSON.stringify([code, message, sourceUrl]),
    ),
  ).size;
}

function score(
  option: Option,
  evaluation: BuildDisjointBlocksResult,
): Ranked | null {
  const recommended = new Set(
    evaluation.blocks
      .filter((b) => b.status === "recomendada")
      .flatMap((b) => b.originCourseEditionIds),
  );
  const load = semesterLoad(
    option.combination.origins,
    option.combination.destinations,
    recommended,
  );
  if (!load) return null;
  const doubts =
    countDistinctDoubts(evaluation.analysisDoubts) +
    evaluation.blocks.reduce(
      (total, block) => total + countDistinctDoubts(block.doubts),
      0,
    );
  return { ...option, evaluation, ...load, doubts };
}

function differingOrigins(group: readonly Ranked[]) {
  const assignments = new Map<string, Set<string>>();
  for (const { evaluation } of group) {
    for (const block of evaluation.blocks) {
      for (const origin of block.originCourseEditionIds) {
        const choices = assignments.get(origin) ?? new Set();
        choices.add(
          JSON.stringify([block.destinationCourseEditionIds, block.status]),
        );
        assignments.set(origin, choices);
      }
    }
  }
  return [...assignments]
    .filter(
      ([id, choices]) =>
        choices.size > 1 ||
        group.some(
          (entry) => !entry.combination.origins.some((e) => e.editionId === id),
        ),
    )
    .map(([id]) => id)
    .sort();
}

/** Call with no assessments to obtain the options for independent evaluation.
 * Recompute rules and verify quotes on every call. Candidate similarity is
 * not a measure of academic quality and cannot break a semester tie. */
export function rankSemesters(
  selection: SemesterInput,
  fragments: readonly AnalysisFragmentInput[],
  assessments: readonly SemesterAssessment[],
) {
  const { rehearsal, restrictions } = prepareSemester(selection);
  const selectedTotal = selectionTotal(rehearsal);
  const verified = indexFragments(fragments);
  const ranked: Ranked[] = [];
  const outside: Outside[] = [];
  const choices = rehearsal.initial
    ? [rehearsal.initial, ...rehearsal.alternatives]
    : [];
  for (const combination of choices) {
    const key = optionKey(selection.scope, rehearsal, combination);
    const option = { key, combination };
    const matches = assessments.filter((a) => a.key === key);
    if (matches.length > 1) {
      outside.push({ ...option, reason: "ambiguous_assessment" });
      continue;
    }
    const evaluation = matches[0]
      ? evaluate(restrictions, combination, matches[0], verified)
      : null;
    if (!evaluation) {
      outside.push({ ...option, reason: "sin_evaluar" });
      continue;
    }
    if (violatesRestriction(evaluation)) {
      outside.push({ ...option, evaluation, reason: "restriction" });
      continue;
    }
    const result = selectedTotal && score(option, evaluation);
    if (result) ranked.push(result);
    else outside.push({ ...option, evaluation, reason: "unverified_total" });
  }
  const groups = groupSemesterScores(ranked);
  return {
    rehearsal,
    selectedTotal,
    groups,
    outside,
    qualityMetric: null,
    differingOriginEditionIds: groups.map(differingOrigins),
  };
}
