import type { ScreeningCourseEdition } from "@ea/catalog";
import type {
  GuideCoverage,
  GuideCoverageStatus,
  GuideEvidence,
} from "./types.ts";

function compareEditionPreference(
  candidate: ScreeningCourseEdition,
  current: ScreeningCourseEdition,
  preferredAcademicYear: string | null,
): number {
  if (preferredAcademicYear !== null) {
    const candidateMatches = candidate.academicYear === preferredAcademicYear;
    const currentMatches = current.academicYear === preferredAcademicYear;
    if (candidateMatches !== currentMatches) {
      return candidateMatches ? 1 : -1;
    }
  }
  if (candidate.academicYear !== current.academicYear) {
    return candidate.academicYear > current.academicYear ? 1 : -1;
  }
  if (candidate.editionId !== current.editionId) {
    return candidate.editionId > current.editionId ? 1 : -1;
  }
  return 0;
}

/**
 * Selects one current published edition per distinct destination course.
 * Prefers `preferredAcademicYear` when available and otherwise falls back to
 * the most recent published academic year, preserving deterministic ordering.
 */
export function selectCurrentEditionsPerCourse(
  editions: readonly ScreeningCourseEdition[],
  preferredAcademicYear: string | null = null,
): ScreeningCourseEdition[] {
  const byCourse = new Map<string, ScreeningCourseEdition>();

  for (const edition of editions) {
    const existing = byCourse.get(edition.courseId);
    if (
      !existing ||
      compareEditionPreference(edition, existing, preferredAcademicYear) > 0
    ) {
      byCourse.set(edition.courseId, edition);
    }
  }

  return [...byCourse.values()].sort((left, right) => {
    if (left.code !== right.code) {
      return left.code < right.code ? -1 : 1;
    }
    if (left.courseId !== right.courseId) {
      return left.courseId < right.courseId ? -1 : 1;
    }
    return 0;
  });
}

/** Summarize only the editions used for screening, independently of offers. */
export function summarizeGuideEvidence(
  editions: readonly ScreeningCourseEdition[],
  requestedAcademicYear: string | null,
): GuideEvidence {
  const years = new Set<string>();
  const teachingLanguages = new Set<string>();
  const mismatchedEditionIds: string[] | null =
    requestedAcademicYear === null || editions.length === 0 ? null : [];
  let editionsWithoutTeachingLanguage = 0;

  for (const edition of editions) {
    years.add(edition.academicYear);
    if (edition.academicYear !== requestedAcademicYear) {
      mismatchedEditionIds?.push(edition.editionId);
    }
    const languages = edition.languages.map((l) => l.trim()).filter(Boolean);
    if (languages.length === 0) editionsWithoutTeachingLanguage += 1;
    for (const language of languages) teachingLanguages.add(language);
  }

  return {
    requestedAcademicYear,
    guideAcademicYears: [...years].sort(),
    mismatchedEditionIds: mismatchedEditionIds?.sort() ?? null,
    teachingLanguages: [...teachingLanguages].sort(),
    editionsWithoutTeachingLanguage,
  };
}

/**
 * Computes honest guide coverage for a destination institution from its
 * deduplicated current published editions.
 */
export function computeGuideCoverage(
  editions: readonly ScreeningCourseEdition[],
): GuideCoverage {
  const totalCurrentEditions = editions.length;
  let editionsWithContents = 0;
  let editionsWithLearningOutcomes = 0;
  let editionsWithAcademicDetails = 0;

  for (const edition of editions) {
    if (edition.hasContents) editionsWithContents += 1;
    if (edition.hasLearningOutcomes) editionsWithLearningOutcomes += 1;
    if (edition.hasContents || edition.hasLearningOutcomes) {
      editionsWithAcademicDetails += 1;
    }
  }

  let status: GuideCoverageStatus;
  if (totalCurrentEditions === 0) {
    status = "sin_guias";
  } else if (editionsWithAcademicDetails === totalCurrentEditions) {
    status = "disponible";
  } else {
    status = "parcial";
  }

  return {
    status,
    totalCurrentEditions,
    editionsWithContents,
    editionsWithLearningOutcomes,
    editionsWithAcademicDetails,
  };
}
