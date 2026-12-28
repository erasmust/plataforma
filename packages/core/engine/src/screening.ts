import type { ScreeningCourseEdition } from "@ea/catalog";
import type { OfferDetail } from "@ea/institutions";
import {
  aggregateScreeningCompatibility,
  evaluateLanguageCompatibility,
  evaluatePeriodCompatibility,
} from "./compatibility.ts";
import {
  computeGuideCoverage,
  selectCurrentEditionsPerCourse,
  summarizeGuideEvidence,
} from "./coverage.ts";
import {
  type CourseScreeningStatus,
  type DestinationOfferMetadata,
  type DestinationScreeningItem,
  type DestinationScreeningReport,
  type DestinationScreeningStatus,
  type DimensionCompatibility,
  SCREENING_DISCLAIMER,
  SCREENING_VERSION,
  type ScreenDestinationsInput,
  type ScreenedCourse,
} from "./types.ts";

const STATUS_NOTICES: Record<DestinationScreeningStatus, string> = {
  disponible:
    "Indicador preliminar con guías publicadas y normas con fuente. Requiere análisis detallado bajo demanda; decide tu universidad.",
  con_datos_por_confirmar:
    "Hay asignaturas con periodo, idioma o contenidos por confirmar; lo desconocido no se descarta. Requiere análisis detallado; decide tu universidad.",
  sin_normas_verificables:
    "Faltan normas vigentes con fuente para comprobar periodo o idioma; ninguna asignatura se descarta sin norma. Decide tu universidad.",
  sin_guias:
    "Sin guías publicadas actualmente en el catálogo para este destino; no se puede estimar la cobertura de asignaturas.",
  sin_candidatas_por_norma:
    "Ninguna asignatura publicada resulta compatible según las normas vigentes con fuente citadas. Revisa la fuente oficial con tu universidad.",
};

const STATUS_RANK: Record<DestinationScreeningStatus, number> = {
  disponible: 0,
  con_datos_por_confirmar: 1,
  sin_normas_verificables: 2,
  sin_guias: 3,
  sin_candidatas_por_norma: 4,
};

/**
 * Classifies one destination course according to AR-12 (ADR-020):
 * - Excludes a course ONLY when data is known AND a sourced rule declares
 *   period or language incompatible (`no_compatible`).
 * - Never discards unknown data or missing sourced rules (`no_confirmado`).
 * - Credits NEVER filter individual destination courses.
 */
export function classifyScreenedCourse(
  period: ScreenedCourse["period"],
  language: ScreenedCourse["language"],
): CourseScreeningStatus {
  if (
    period.status === "no_compatible" ||
    language.status === "no_compatible"
  ) {
    return "excluida_por_norma";
  }
  if (period.status === "compatible" && language.status === "compatible") {
    return "candidata";
  }
  return "no_confirmado";
}

function toOfferMetadata(offer: OfferDetail): DestinationOfferMetadata {
  return {
    offerId: offer.id,
    callId: offer.callId,
    callTitle: offer.callTitle,
    academicYear: offer.academicYear,
    programmeId: offer.programmeId,
    programmeCode: offer.programmeCode,
    programmeName: offer.programmeName,
    agreementId: offer.agreementId,
    agreementCode: offer.agreementCode,
    agreementValidFrom: offer.agreementValidFrom,
    agreementValidUntil: offer.agreementValidUntil,
    iscedCode: offer.iscedCode,
    destinationCentreId: offer.destinationCentreId,
    destinationCentreName: offer.destinationCentreName,
    places: offer.places,
    months: offer.months,
    level: offer.level,
    languages: [...offer.languages],
    languageRequirement: offer.languageRequirement,
    notes: offer.notes,
    applicationOpensAt: offer.applicationOpensAt,
    applicationClosesAt: offer.applicationClosesAt,
    callDeadlines: offer.callDeadlines.map((d) => ({ ...d })),
    sourceUrl: offer.sourceUrl,
    sourceQuote: offer.sourceQuote,
    callSourceUrl: offer.callSourceUrl,
    callSourceQuote: offer.callSourceQuote,
    agreementSourceUrl: offer.agreementSourceUrl,
    agreementSourceQuote: offer.agreementSourceQuote,
  };
}

function compareOffers(
  left: DestinationOfferMetadata,
  right: DestinationOfferMetadata,
): number {
  if (left.academicYear !== right.academicYear) {
    return left.academicYear > right.academicYear ? -1 : 1;
  }
  if (left.programmeCode !== right.programmeCode) {
    return left.programmeCode < right.programmeCode ? -1 : 1;
  }
  if (left.callTitle !== right.callTitle) {
    return left.callTitle < right.callTitle ? -1 : 1;
  }
  if (left.offerId !== right.offerId) {
    return left.offerId < right.offerId ? -1 : 1;
  }
  return 0;
}

function resolveDestinationStatus(params: {
  coverageStatus: DestinationScreeningItem["coverage"]["status"];
  candidateCount: number;
  unconfirmedCount: number;
  excludedByRuleCount: number;
  periodStatus: DestinationScreeningItem["period"]["status"];
  languageStatus: DestinationScreeningItem["language"]["status"];
}): DestinationScreeningStatus {
  if (params.coverageStatus === "sin_guias") {
    return "sin_guias";
  }
  if (params.candidateCount === 0 && params.excludedByRuleCount > 0) {
    return "sin_candidatas_por_norma";
  }
  if (
    params.periodStatus === "no_se_puede_comprobar" ||
    params.languageStatus === "no_se_puede_comprobar"
  ) {
    return "sin_normas_verificables";
  }
  if (params.unconfirmedCount > 0 || params.coverageStatus === "parcial") {
    return "con_datos_por_confirmar";
  }
  return "disponible";
}

function compareDestinations(
  left: DestinationScreeningItem,
  right: DestinationScreeningItem,
): number {
  const rankDiff =
    STATUS_RANK[left.screeningStatus] - STATUS_RANK[right.screeningStatus];
  if (rankDiff !== 0) return rankDiff;
  if (left.confirmedCandidateCount !== right.confirmedCandidateCount) {
    return right.confirmedCandidateCount - left.confirmedCandidateCount;
  }
  if (left.candidateCount !== right.candidateCount) {
    return right.candidateCount - left.candidateCount;
  }
  if (left.destinationInstitutionName !== right.destinationInstitutionName) {
    return left.destinationInstitutionName < right.destinationInstitutionName
      ? -1
      : 1;
  }
  if (left.destinationInstitutionId !== right.destinationInstitutionId) {
    return left.destinationInstitutionId < right.destinationInstitutionId
      ? -1
      : 1;
  }
  return 0;
}

type TeachingCompatibility = Pick<ScreenedCourse, "period" | "language">;

function evaluateTeaching(
  { rules, asOf, student }: ScreenDestinationsInput,
  edition: ScreeningCourseEdition | null,
): TeachingCompatibility {
  const period = evaluatePeriodCompatibility({
    rules,
    asOf,
    scope: student.scope,
    mobilityPeriod: student.period,
    teachingPeriod: edition?.periodNormalized ?? null,
  });
  const language = evaluateLanguageCompatibility({
    rules,
    asOf,
    scope: student.scope,
    teachingLanguages: edition?.languages ?? [],
    declaredLanguages: student.languages,
    accreditedLanguages: student.accreditedLanguages,
  });
  if (edition) return { period, language };

  // Keep the rule probes and their reasons, even when no guide can be assessed.
  return {
    period: { ...period, status: "desconocido" },
    language: { ...language, status: "desconocido" },
  };
}

/**
 * Within one screening, the rules, the date and the student are the same for
 * every course: the verdict only depends on its period and its languages, so
 * each combination is evaluated once. Every course gets its own copy, so that
 * changing one never changes another.
 */
function teachingEvaluator(
  input: ScreenDestinationsInput,
): (edition: ScreeningCourseEdition | null) => TeachingCompatibility {
  const seen = new Map<string, TeachingCompatibility>();
  const copy = (dimension: DimensionCompatibility): DimensionCompatibility => ({
    ...dimension,
    citations: dimension.citations.map((citation) => ({ ...citation })),
  });
  return (edition) => {
    const key = JSON.stringify(
      edition && [edition.periodNormalized, edition.languages],
    );
    let result = seen.get(key);
    if (!result) {
      result = evaluateTeaching(input, edition);
      seen.set(key, result);
    }
    return { period: copy(result.period), language: copy(result.language) };
  };
}

/**
 * Pure, deterministic destination screening (I3-04, zero external AI calls).
 *
 * Groups applicable active offers by destination institution, computes guide
 * coverage, evaluates period and language compatibility via `@ea/institutions`
 * rules, and counts candidates strictly following AR-12 (unknown data is kept
 * as `no_confirmado`; credits never filter individual destination courses).
 */
export function screenDestinations(
  input: ScreenDestinationsInput,
): DestinationScreeningReport {
  const offersByDestination = new Map<
    string,
    {
      institutionId: string;
      code: string;
      name: string;
      country: string;
      offers: DestinationOfferMetadata[];
    }
  >();

  for (const offer of input.offers) {
    const metadata = toOfferMetadata(offer);
    const existing = offersByDestination.get(offer.destinationInstitutionId);
    if (existing) {
      existing.offers.push(metadata);
    } else {
      offersByDestination.set(offer.destinationInstitutionId, {
        institutionId: offer.destinationInstitutionId,
        code: offer.destinationInstitutionCode,
        name: offer.destinationInstitutionName,
        country: offer.destinationInstitutionCountry,
        offers: [metadata],
      });
    }
  }

  const editionsByDestination = new Map<string, ScreeningCourseEdition[]>();
  for (const edition of input.editions) {
    const list = editionsByDestination.get(edition.institutionId);
    if (list) list.push(edition);
    else editionsByDestination.set(edition.institutionId, [edition]);
  }

  const evaluate = teachingEvaluator(input);
  const evaluatedRuleIdSet = new Set<string>();
  const destinations: DestinationScreeningReport["destinations"] = [];

  for (const group of offersByDestination.values()) {
    group.offers.sort(compareOffers);
    const requestedAcademicYear = input.student.academicYear;
    const rawEditions = editionsByDestination.get(group.institutionId) ?? [];
    const selectedEditions = selectCurrentEditionsPerCourse(
      rawEditions,
      requestedAcademicYear,
    );
    const coverage = computeGuideCoverage(selectedEditions);

    const courses: ScreenedCourse[] = selectedEditions.map((edition) => {
      const { period, language } = evaluate(edition);
      const status = classifyScreenedCourse(period, language);

      return {
        courseId: edition.courseId,
        editionId: edition.editionId,
        code: edition.code,
        title: edition.title,
        academicYear: edition.academicYear,
        creditsValue: edition.creditsValue,
        creditsSystem: edition.creditsSystem,
        periodRaw: edition.periodRaw,
        periodNormalized: edition.periodNormalized,
        languages: [...edition.languages],
        hasContents: edition.hasContents,
        hasLearningOutcomes: edition.hasLearningOutcomes,
        status,
        period,
        language,
      };
    });

    let confirmedCandidateCount = 0;
    let unconfirmedCount = 0;
    let excludedByRuleCount = 0;
    for (const course of courses) {
      if (course.status === "candidata") confirmedCandidateCount += 1;
      else if (course.status === "no_confirmado") unconfirmedCount += 1;
      else excludedByRuleCount += 1;
    }
    const candidateCount = confirmedCandidateCount + unconfirmedCount;

    const { period, language } =
      courses.length === 0
        ? evaluate(null)
        : {
            period: aggregateScreeningCompatibility(
              courses.map((c) => c.period),
            ),
            language: aggregateScreeningCompatibility(
              courses.map((c) => c.language),
            ),
          };

    for (const citation of period.citations) {
      evaluatedRuleIdSet.add(citation.ruleId);
    }
    for (const citation of language.citations) {
      evaluatedRuleIdSet.add(citation.ruleId);
    }

    const screeningStatus = resolveDestinationStatus({
      coverageStatus: coverage.status,
      candidateCount,
      unconfirmedCount,
      excludedByRuleCount,
      periodStatus: period.status,
      languageStatus: language.status,
    });

    const totalPlaces = group.offers.reduce(
      (sum, offer) => sum + offer.places,
      0,
    );

    destinations.push({
      destinationInstitutionId: group.institutionId,
      destinationInstitutionCode: group.code,
      destinationInstitutionName: group.name,
      destinationInstitutionCountry: group.country,
      screeningStatus,
      notice: STATUS_NOTICES[screeningStatus],
      coverage,
      guideEvidence: summarizeGuideEvidence(
        selectedEditions,
        requestedAcademicYear,
      ),
      period,
      language,
      candidateCount,
      confirmedCandidateCount,
      unconfirmedCount,
      excludedByRuleCount,
      totalPlaces,
      offers: group.offers,
      courses,
    });
  }

  destinations.sort(compareDestinations);

  if (destinations.length === 0) {
    const { period, language } = evaluate(null);
    for (const citation of [...period.citations, ...language.citations]) {
      evaluatedRuleIdSet.add(citation.ruleId);
    }
  }

  const evaluatedRuleIds = [...evaluatedRuleIdSet].sort((left, right) =>
    left < right ? -1 : Number(left > right),
  );

  return {
    screeningVersion: SCREENING_VERSION,
    checks: {
      dimensions: ["period", "teaching_language"],
      offerAccessChecked: false,
      languageCertificateChecked: false,
    },
    asOf: input.asOf,
    aiUsed: false,
    notice: SCREENING_DISCLAIMER,
    contextId: input.student.contextId,
    originInstitutionId: input.student.scope.institutionId,
    originDegreeId: input.student.scope.degreeId,
    originStudyPlanId: input.student.scope.studyPlanId,
    academicYear: input.student.academicYear,
    period: input.student.period,
    evaluatedRuleIds,
    destinations,
  };
}
