import {
  ANALYSIS_DISCLAIMER,
  type AnalysisEditionInput,
  allocatePartialMode,
  type BaseLayerCandidate,
  type BaseLayerExcludedCourse,
  type BuildDisjointBlocksResult,
  buildDisjointAnalysisBlocks,
  compareExactCredits,
  ExactCreditError,
  explainOriginsWithoutCandidate,
  type OriginExhaustion,
  type SelectBaseLayerCandidatesInput,
  selectBaseLayerCandidates,
  selectOneCurrentEditionPerCourse,
  sumEditionCredits,
} from "@ea/engine";
import { publicSourceLink } from "../../../equipo/source-link";

type Placement = {
  offerId: string;
  campusId: string;
  destinationInstitutionId: string;
  academicYear: string;
};

type PlacementLink = Placement & {
  editionId: string;
  period: "S1" | "S2";
  sourceQuote: string;
  sourceUrl: string;
};

export type SemesterInput = SelectBaseLayerCandidatesInput & {
  selectedOriginCourseIds: readonly string[];
  placement: Placement;
  mobilityPeriod: "S1" | "S2";
  links: readonly PlacementLink[];
};

type Credits = { total: string; system: string } | null;

type Combination = BuildDisjointBlocksResult & {
  originCredits: Credits;
  destinationCredits: Credits;
  origins: AnalysisEditionInput[];
  destinations: AnalysisEditionInput[];
  links: PlacementLink[];
  uncoveredCourseIds: string[];
  exhaustion: OriginExhaustion[];
};

export type SemesterRehearsal = {
  initial: Combination | null;
  alternatives: Combination[];
  selectedCourseIds: string[];
  missingOriginCourseIds: string[];
  creditIssues: { code: "unsupported_credit_precision"; editionId: string }[];
  unverifiedEditionIds: string[];
  excludedByRuleIds: string[];
  excludedByRule: BaseLayerExcludedCourse[];
  candidates: BaseLayerCandidate[];
  disclaimer: string;
};

const identity = (value: string) => value.trim().toLowerCase();

function normalizeEdition(edition: AnalysisEditionInput) {
  return {
    ...edition,
    courseId: identity(edition.courseId),
    editionId: identity(edition.editionId),
  };
}

function placementLinks({ placement, mobilityPeriod, links }: SemesterInput) {
  const verified = new Map<string, PlacementLink[]>();
  for (const link of links) {
    if (
      !link.offerId.trim() ||
      link.offerId !== placement.offerId ||
      !link.campusId.trim() ||
      link.campusId !== placement.campusId ||
      !link.destinationInstitutionId.trim() ||
      link.destinationInstitutionId !== placement.destinationInstitutionId ||
      !link.academicYear.trim() ||
      link.academicYear !== placement.academicYear ||
      link.period !== mobilityPeriod ||
      !link.sourceQuote.trim() ||
      /[\s\\]/.test(link.sourceUrl) ||
      !publicSourceLink(link.sourceUrl)
    )
      continue;
    const editionId = identity(link.editionId);
    const sources = verified.get(editionId) ?? [];
    sources.push({ ...link, editionId });
    verified.set(editionId, sources);
  }
  return verified;
}

function scopeEditions(input: SemesterInput, selected: ReadonlySet<string>) {
  const origins = input.originEditions.map(normalizeEdition);
  const destinations = input.destinationEditions.map(normalizeEdition);
  const links = placementLinks(input);
  const counts = new Map<string, number>();
  for (const { editionId } of [...origins, ...destinations]) {
    counts.set(editionId, (counts.get(editionId) ?? 0) + 1);
  }
  const { academicYear, destinationInstitutionId } = input.placement;
  const eligible = (e: AnalysisEditionInput) =>
    e.editionId &&
    e.courseId &&
    counts.get(e.editionId) === 1 &&
    e.academicYear === academicYear &&
    e.periodNormalized === input.mobilityPeriod;
  const originEditions = selectOneCurrentEditionPerCourse(
    origins.filter(
      (e) =>
        eligible(e) &&
        selected.has(e.courseId) &&
        e.institutionId === input.scope.institutionId,
    ),
    academicYear,
  );
  const unverified = new Set<string>();
  const destinationEditions = selectOneCurrentEditionPerCourse(
    destinations.filter((e) => {
      if (
        eligible(e) &&
        e.institutionId === destinationInstitutionId &&
        links.has(e.editionId)
      )
        return true;
      unverified.add(e.editionId);
      return false;
    }),
    academicYear,
  );
  return {
    originEditions,
    destinationEditions,
    links,
    unverifiedEditionIds: [...unverified].sort(),
  };
}

function usableCredits(edition: AnalysisEditionInput): boolean {
  try {
    return (
      !!edition.creditsSystem.trim() &&
      compareExactCredits(edition.creditsValue, "0") > 0
    );
  } catch (error) {
    if (error instanceof ExactCreditError) return false;
    throw error;
  }
}

function credits(editions: AnalysisEditionInput[]): Credits {
  const { total, system, mixedSystems } = sumEditionCredits(editions);
  return mixedSystems || system === "unknown" ? null : { total, system };
}

function normalizedVectors(vectors: SemesterInput["vectorsByEditionId"]) {
  if (!vectors) return undefined;
  const result = new Map<string, readonly number[]>();
  const seen = new Set<string>();
  for (const [key, vector] of vectors) {
    const id = identity(key);
    if (seen.has(id)) result.delete(id);
    else result.set(id, vector);
    seen.add(id);
  }
  return result;
}

/** Synthetic placements only. The persisted analysis identifies a university,
 * not the offer and campus of each edition. Never infer those links here. */
export function rehearseSemester(input: SemesterInput): SemesterRehearsal {
  const selected = new Set(
    input.selectedOriginCourseIds.map(identity).filter(Boolean),
  );
  const selectedCourseIds = [...selected].sort();
  const scoped = scopeEditions(input, selected);
  const { links, unverifiedEditionIds } = scoped;
  // The allocator consumes a place before the engine validates the block.
  // Keep the rejection visible even when there are no surviving blocks.
  const creditIssues: SemesterRehearsal["creditIssues"] = [];
  function admit(edition: AnalysisEditionInput) {
    if (usableCredits(edition)) return true;
    creditIssues.push({
      code: "unsupported_credit_precision",
      editionId: edition.editionId,
    });
    return false;
  }
  const originEditions = scoped.originEditions.filter(admit);
  const destinationEditions = scoped.destinationEditions.filter(admit);
  const { topCandidates, allCandidates, excludedByRule } =
    selectBaseLayerCandidates({
      ...input,
      vectorsByEditionId: normalizedVectors(input.vectorsByEditionId),
      originEditions,
      destinationEditions,
    });
  const originEditionsById = new Map(
    originEditions.map((e) => [e.editionId, e]),
  );
  const destinationEditionsById = new Map(
    destinationEditions.map((e) => [e.editionId, e]),
  );

  function assemble(removedId?: string): Combination | null {
    const retained = (candidate: BaseLayerCandidate) =>
      candidate.edition.editionId !== removedId;
    const candidates = topCandidates.filter(retained);
    const { proposals } = allocatePartialMode(originEditions, candidates);
    const result = buildDisjointAnalysisBlocks({
      ...input,
      originEditionsById,
      destinationEditionsById,
      proposedBlocks: proposals,
      fragmentsById: new Map(),
      isPartial: true,
    });
    if (!result.blocks.length) return null;
    const from = new Set(
      result.blocks.flatMap((b) => b.originCourseEditionIds),
    );
    const to = new Set(
      result.blocks.flatMap((b) => b.destinationCourseEditionIds),
    );
    const origins = originEditions.filter((e) => from.has(e.editionId));
    const destinations = destinationEditions.filter((e) => to.has(e.editionId));
    const covered = new Set(origins.map((e) => e.courseId));
    return {
      ...result,
      origins,
      destinations,
      links: destinations.flatMap((e) => links.get(e.editionId) ?? []),
      originCredits: credits(origins),
      destinationCredits: credits(destinations),
      uncoveredCourseIds: selectedCourseIds.filter((id) => !covered.has(id)),
      exhaustion: explainOriginsWithoutCandidate({
        originEditions,
        consideredCandidates: candidates,
        eligibleCandidates: allCandidates.filter(retained),
        excludedByRuleCount: excludedByRule.length,
      }).map((item) => {
        // The removed edition was inside the original cut. Count its
        // position when reporting how far the caller must expand topK.
        if (!removedId || item.candidatesNeeded === null) return item;
        return { ...item, candidatesNeeded: item.candidatesNeeded + 1 };
      }),
    };
  }

  // Use the original D30 scores even for substitutions. Try at most one
  // exclusion per assigned destination, never an exhaustive search.
  const initial = assemble();
  const alternatives: Combination[] = [];
  if (initial) {
    const pairs = new Set(initial.blocks.map(pairKey));
    for (const removed of initial.destinations) {
      const alternative = assemble(removed.editionId);
      if (alternative?.blocks.some((block) => !pairs.has(pairKey(block))))
        alternatives.push(alternative);
    }
  }
  return {
    initial,
    alternatives,
    selectedCourseIds,
    creditIssues,
    missingOriginCourseIds: selectedCourseIds.filter(
      (id) => !scoped.originEditions.some((e) => e.courseId === id),
    ),
    unverifiedEditionIds,
    excludedByRule,
    excludedByRuleIds: excludedByRule.map((e) => e.editionId),
    candidates: topCandidates,
    disclaimer: ANALYSIS_DISCLAIMER,
  };
}

function pairKey(block: Combination["blocks"][number]) {
  return JSON.stringify([
    block.originCourseEditionIds,
    block.destinationCourseEditionIds,
  ]);
}
