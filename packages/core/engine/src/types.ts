import type { Period, ScreeningCourseEdition } from "@ea/catalog";
import type {
  CallDeadline,
  OfferDetail,
  RuleRecord,
  RuleType,
} from "@ea/institutions";
import type { MobilityPeriod } from "@ea/mobility";

export const SCREENING_VERSION = "i3-04.v2" as const;

/**
 * Mandatory product disclaimer (D05 / CV-02): never claims official approval,
 * validation or recognition.
 */
export const SCREENING_DISCLAIMER =
  "Indicador orientativo basado en guías publicadas y normas vigentes con fuente. La plataforma recomienda y tu universidad decide." as const;

export type GuideCoverageStatus = "disponible" | "parcial" | "sin_guias";

export type GuideCoverage = {
  status: GuideCoverageStatus;
  totalCurrentEditions: number;
  editionsWithContents: number;
  editionsWithLearningOutcomes: number;
  editionsWithAcademicDetails: number;
};

export type GuideEvidence = {
  requestedAcademicYear: string | null;
  guideAcademicYears: string[];
  /** null when there is no requested year or no guide to compare. */
  mismatchedEditionIds: string[] | null;
  teachingLanguages: string[];
  editionsWithoutTeachingLanguage: number;
};

export type CompatibilityStatus =
  "compatible" | "no_compatible" | "desconocido" | "no_se_puede_comprobar";

export type RuleCitation = {
  ruleId: string;
  type: RuleType;
  verdict: "cumple" | "no_cumple" | "no_se_puede_comprobar";
  reason?: string;
  sourceUrl: string;
  sourceQuote: string;
};

export type DimensionCompatibility = {
  status: CompatibilityStatus;
  citations: RuleCitation[];
  reason?: string;
};

export type CourseScreeningStatus =
  "candidata" | "no_confirmado" | "excluida_por_norma";

export type ScreenedCourse = {
  courseId: string;
  editionId: string;
  code: string;
  title: string;
  academicYear: string;
  creditsValue: string;
  creditsSystem: string;
  periodRaw: string | null;
  periodNormalized: Period;
  languages: string[];
  hasContents: boolean;
  hasLearningOutcomes: boolean;
  status: CourseScreeningStatus;
  period: DimensionCompatibility;
  language: DimensionCompatibility;
};

export type DestinationOfferMetadata = {
  offerId: string;
  callId: string;
  callTitle: string;
  academicYear: string;
  programmeId: string;
  programmeCode: string;
  programmeName: string;
  agreementId: string;
  agreementCode: string | null;
  agreementValidFrom: string;
  agreementValidUntil: string | null;
  iscedCode: string | null;
  destinationCentreId: string | null;
  destinationCentreName: string | null;
  places: number;
  months: string | null;
  level: string | null;
  /** Offer metadata, independent of the selected guides. */
  languages: string[];
  /** Literal requirement, never proof that the student meets it. */
  languageRequirement: string | null;
  notes: string | null;
  applicationOpensAt: string | null;
  applicationClosesAt: string | null;
  callDeadlines: CallDeadline[];
  sourceUrl: string;
  sourceQuote: string;
  callSourceUrl: string;
  callSourceQuote: string;
  agreementSourceUrl: string;
  agreementSourceQuote: string;
};

export type DestinationScreeningStatus =
  | "disponible"
  | "con_datos_por_confirmar"
  | "sin_normas_verificables"
  | "sin_guias"
  | "sin_candidatas_por_norma";

export type DestinationScreeningItem = {
  destinationInstitutionId: string;
  destinationInstitutionCode: string;
  destinationInstitutionName: string;
  destinationInstitutionCountry: string;
  screeningStatus: DestinationScreeningStatus;
  notice: string;
  coverage: GuideCoverage;
  /** Absent in v1 screening items. */
  guideEvidence?: GuideEvidence;
  period: DimensionCompatibility;
  language: DimensionCompatibility;
  candidateCount: number;
  confirmedCandidateCount: number;
  unconfirmedCount: number;
  excludedByRuleCount: number;
  totalPlaces: number;
  offers: DestinationOfferMetadata[];
  courses: ScreenedCourse[];
};

export type ScreeningRuleScope = {
  institutionId: string;
  centreId: string | null;
  degreeId: string;
  studyPlanId: string | null;
};

export type ScreeningStudentInput = {
  contextId: string;
  scope: ScreeningRuleScope;
  academicYear: string | null;
  period: MobilityPeriod;
  languages: readonly string[];
  accreditedLanguages?: readonly string[];
};

export type ScreenDestinationsInput = {
  asOf: string;
  student: ScreeningStudentInput;
  offers: readonly OfferDetail[];
  editions: readonly ScreeningCourseEdition[];
  rules: readonly RuleRecord[];
};

export type DestinationScreeningReport = {
  screeningVersion: typeof SCREENING_VERSION;
  checks: {
    dimensions: ["period", "teaching_language"];
    offerAccessChecked: false;
    languageCertificateChecked: false;
  };
  asOf: string;
  aiUsed: false;
  notice: typeof SCREENING_DISCLAIMER;
  contextId: string;
  originInstitutionId: string;
  originDegreeId: string;
  originStudyPlanId: string | null;
  academicYear: string | null;
  period: MobilityPeriod;
  evaluatedRuleIds: string[];
  destinations: (DestinationScreeningItem & { guideEvidence: GuideEvidence })[];
};

export type ScreeningQueryOptions = {
  callId?: string;
  programmeId?: string;
  ownerUserId?: string;
  contextId?: string;
  asOf?: string;
};

export type ScreeningError =
  "unauthenticated" | "forbidden" | "mfa_required" | "invalid";

export type ScreenDestinationsResult =
  | { ok: true; screening: DestinationScreeningReport | null }
  | { ok: false; error: ScreeningError };
