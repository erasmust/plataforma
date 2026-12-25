import {
  ANALYSIS_DISCLAIMER,
  type AnalysisEditionInput,
  allocatePartialMode,
  type BaseLayerCandidate,
  type BaseLayerExcludedCourse,
  type BuildDisjointBlocksInput,
  type BuildDisjointBlocksResult,
  buildDisjointAnalysisBlocks,
  classifyScreenedCourse,
  evaluateLanguageCompatibility,
  evaluatePeriodCompatibility,
  explainOriginsWithoutCandidate,
  llmAnalysisDoubtSchema,
  type OriginExhaustion,
  type SelectBaseLayerCandidatesInput,
  screeningQuerySchema,
  selectBaseLayerCandidates,
  selectOneCurrentEditionPerCourse,
} from "@ea/engine";
import { evaluateRules } from "@ea/institutions";
import { publicSourceLink } from "../../../equipo/source-link";
import {
  evidenceKey,
  hasEvidenceText,
  isVisibleIdentifier,
  type Placement,
  type PlacementEvidence,
  type PlacementScope,
  placementKey,
} from "../../placement";
import { sumSideCredits, usableCredits } from "./semester-load";

type PlacementLink = PlacementEvidence & { editionId: string };

export type SemesterInput = SelectBaseLayerCandidatesInput &
  Pick<
    BuildDisjointBlocksInput,
    "referenceLoad" | "conditions" | "creditConversions"
  > & {
    selectedOriginCourseIds: readonly string[];
    placement: Placement;
    mobilityPeriod: PlacementScope["period"];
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
  ambiguousRules: boolean;
  invalidAsOf: boolean;
  placement: PlacementScope;
  initial: Combination | null;
  alternatives: Combination[];
  selectedCourseIds: string[];
  selectedOrigins: AnalysisEditionInput[];
  missingOriginCourseIds: string[];
  creditIssues: { code: "unsupported_credit_precision"; editionId: string }[];
  unverifiedEditionIds: string[];
  excludedByRuleIds: string[];
  excludedByRule: (BaseLayerExcludedCourse & { links: PlacementLink[] })[];
  candidates: BaseLayerCandidate[];
  disclaimer: string;
};

// Keep padding and control characters visible to the eligibility check.
// Trimming here could turn a malformed identifier into a valid binding.
const identity = (value: string) => value.toLowerCase();

// Use the engine's URL privacy check, including encoded parameters, as well
// as the public-host check. Reject whitespace before the schema trims it.
function safeSource({
  sourceQuote,
  sourceUrl: url,
}: {
  sourceQuote: string | null;
  sourceUrl: string;
}) {
  return (
    hasEvidenceText(sourceQuote) &&
    !/\s/.test(url) &&
    llmAnalysisDoubtSchema.shape.sourceUrl.safeParse(url).success &&
    publicSourceLink(url) !== null
  );
}

function normalizeEdition(edition: AnalysisEditionInput) {
  return {
    ...edition,
    courseId: identity(edition.courseId),
    editionId: identity(edition.editionId),
  };
}

function placementLinks({ placement, mobilityPeriod, links }: SemesterInput) {
  const verified = new Map<string, PlacementLink[]>();
  const key = placementKey({ ...placement, period: mobilityPeriod });
  if (!key) return verified;
  for (const link of links) {
    if (evidenceKey(link) !== key || !safeSource(link)) continue;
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
    isVisibleIdentifier(e.editionId) &&
    isVisibleIdentifier(e.courseId) &&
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
  return prepareSemester(input).rehearsal;
}

// Use the same rule history and evidence for the initial allocation and
// every evaluation. A successor with no usable source still supersedes.
export function prepareSemester(input: SemesterInput) {
  const {
    scope,
    asOf,
    mobilityPeriod,
    studentLanguages,
    accreditedLanguages,
    referenceLoad,
    conditions,
  } = input;
  // Verdicts refer to a single record by ID, even across versions and drafts.
  const ambiguousRules =
    new Set(input.rules.map((r) => r.id)).size !== input.rules.length;
  const invalidAsOf = !screeningQuerySchema.shape.asOf.unwrap().safeParse(asOf)
    .success;
  const blocked = ambiguousRules || invalidAsOf;
  const history = blocked ? [] : input.rules;
  const active = new Set(
    evaluateRules(history, { scope, asOf }).map((v) => v.ruleId),
  );
  const restrictions = {
    scope,
    asOf,
    mobilityPeriod,
    studentLanguages,
    accreditedLanguages,
    referenceLoad,
    conditions,
    rules: history.filter((r) => active.has(r.id) && safeSource(r)),
    creditConversions: input.creditConversions?.filter(safeSource),
  };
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
  // Screen each edition once. Unusable credits keep an edition out of
  // the D30 scoring corpus, but do not invalidate a sourced exclusion.
  const creditExclusions: BaseLayerExcludedCourse[] = [];
  const destinationEditions = blocked
    ? []
    : scoped.destinationEditions.filter((edition) => {
        if (admit(edition)) return true;
        const period = evaluatePeriodCompatibility({
          ...restrictions,
          teachingPeriod: edition.periodNormalized,
        });
        const language = evaluateLanguageCompatibility({
          ...restrictions,
          teachingLanguages: edition.languages,
          declaredLanguages: studentLanguages,
        });
        if (classifyScreenedCourse(period, language) === "excluida_por_norma") {
          creditExclusions.push({
            editionId: edition.editionId,
            code: edition.code,
            periodVerdicts: period.citations,
            languageVerdicts: language.citations,
          });
        }
        return false;
      });
  const { topCandidates, allCandidates, excludedByRule } =
    selectBaseLayerCandidates({
      ...restrictions,
      topK: input.topK,
      vectorWeight: input.vectorWeight,
      lexicalWeight: input.lexicalWeight,
      vectorsByEditionId: normalizedVectors(input.vectorsByEditionId),
      originEditions,
      destinationEditions,
    });
  excludedByRule.push(...creditExclusions);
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
      ...restrictions,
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
      originCredits: sumSideCredits(origins),
      destinationCredits: sumSideCredits(destinations),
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
  const initial = blocked ? null : assemble();
  const alternatives: Combination[] = [];
  if (initial) {
    const pairs = new Set(initial.blocks.map(pairKey));
    for (const removed of initial.destinations) {
      const alternative = assemble(removed.editionId);
      if (alternative?.blocks.some((block) => !pairs.has(pairKey(block))))
        alternatives.push(alternative);
    }
  }
  const rehearsal: SemesterRehearsal = {
    ambiguousRules,
    invalidAsOf,
    placement: { ...input.placement, period: input.mobilityPeriod },
    initial,
    alternatives,
    selectedCourseIds,
    selectedOrigins: originEditions,
    creditIssues,
    missingOriginCourseIds: selectedCourseIds.filter(
      (id) => !scoped.originEditions.some((e) => e.courseId === id),
    ),
    unverifiedEditionIds,
    excludedByRule: excludedByRule.map((course) => ({
      ...course,
      links: links.get(course.editionId) ?? [],
    })),
    excludedByRuleIds: excludedByRule.map((e) => e.editionId),
    candidates: topCandidates,
    disclaimer: ANALYSIS_DISCLAIMER,
  };
  return { rehearsal, restrictions };
}

function pairKey(block: Combination["blocks"][number]) {
  return JSON.stringify([
    block.originCourseEditionIds,
    block.destinationCourseEditionIds,
  ]);
}
