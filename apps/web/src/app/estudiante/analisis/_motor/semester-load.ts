import {
  type AnalysisEditionInput,
  compareExactCredits,
  ExactCreditError,
  formatExactDecimalUnits,
  parseExactDecimalUnits,
  sumEditionCredits,
  sumExactCredits,
} from "@ea/engine";

export type SemesterLoad = {
  recommended: string;
  system: string;
  extra: string | null;
};

type SideCredits = {
  total: string;
  system: string;
};

const identity = (value: string) => value.trim().toLowerCase();

function indexSide(
  editions: readonly AnalysisEditionInput[],
): Set<string> | null {
  const editionIds = new Set<string>();
  const courseIds = new Set<string>();
  for (const edition of editions) {
    const editionId = identity(edition.editionId);
    const courseId = identity(edition.courseId);
    if (
      !editionId ||
      !courseId ||
      editionIds.has(editionId) ||
      courseIds.has(courseId)
    ) {
      return null;
    }
    editionIds.add(editionId);
    courseIds.add(courseId);
  }
  return editionIds;
}

export function usableCredits(edition: AnalysisEditionInput): boolean {
  try {
    return (
      edition.creditsSystem.trim().length > 0 &&
      compareExactCredits(edition.creditsValue, "0") > 0
    );
  } catch (error) {
    if (error instanceof ExactCreditError) return false;
    throw error;
  }
}

export function sumSideCredits(
  editions: readonly AnalysisEditionInput[],
): SideCredits | null {
  if (editions.length === 0 || !editions.every(usableCredits)) return null;
  const { total, system, mixedSystems } = sumEditionCredits(editions);
  return mixedSystems || system === "unknown" ? null : { total, system };
}

function extraLoad(
  origin: SideCredits,
  destination: SideCredits | null,
): string | null {
  if (!destination || destination.system !== origin.system) return null;
  const diff =
    parseExactDecimalUnits(destination.total) -
    parseExactDecimalUnits(origin.total);
  return diff > 0n ? formatExactDecimalUnits(diff) : "0";
}

/**
 * Exact credit load for an assigned semester combination: recommended origin
 * credits and extra destination load above assigned origin credits, without
 * implicit unit conversion. Returns null when origin totals cannot be proven,
 * recommended ids fall outside origins, or either side double-counts a course
 * or edition.
 */
export function semesterLoad(
  origins: readonly AnalysisEditionInput[],
  destinations: readonly AnalysisEditionInput[],
  recommendedEditionIds: ReadonlySet<string>,
): SemesterLoad | null {
  const originIds = indexSide(origins);
  const destinationIds = indexSide(destinations);
  if (!originIds || !destinationIds) return null;
  for (const id of destinationIds) {
    if (originIds.has(id)) return null;
  }

  const recommendedIds = new Set<string>();
  for (const rawId of recommendedEditionIds) {
    const id = identity(rawId);
    if (!id || !originIds.has(id)) return null;
    recommendedIds.add(id);
  }

  const originCredits = sumSideCredits(origins);
  if (!originCredits) return null;

  const recommended = sumExactCredits(
    origins
      .filter((edition) => recommendedIds.has(identity(edition.editionId)))
      .map((edition) => edition.creditsValue),
  );
  const destinationCredits = sumSideCredits(destinations);

  return {
    recommended,
    system: originCredits.system,
    extra: extraLoad(originCredits, destinationCredits),
  };
}
