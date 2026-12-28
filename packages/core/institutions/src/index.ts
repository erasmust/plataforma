export const moduleInfo = { name: "institutions", layer: "core" } as const;

export {
  evaluateRules,
  type RuleEvaluationInput,
  type RuleVerdict,
} from "./evaluate-rules.ts";
export {
  type AgreementRecord,
  type CallDeadline,
  type CallRecord,
  type DestinationReferenceInput,
  type ListAgreementsFilter,
  type ListCallsFilter,
  type ListOffersFilter,
  listAgreements,
  listCalls,
  listOffers,
  listProgrammes,
  type OfferDetail,
  type OfferRecord,
  type ProgrammeRecord,
  type ResolvedDestinationReference,
  resolveDestinationReference,
  saveAgreement,
  saveCall,
  saveOffer,
  saveProgramme,
} from "./offers.ts";
export {
  hasInvisibleTextCharacters,
  type InvisibleCharacterOptions,
  isCanonicalAcademicYear,
  matchStudyPlanAcademicYearQuote,
  normalizeAcademicYearMention,
  type StudyPlanAcademicYearQuoteMatchInput,
  type StudyPlanAcademicYearQuoteMatchResult,
} from "./plan-validity-evidence.ts";
export {
  getPublicDegree,
  getPublicInstitution,
  listCurrentStudyPlanIdsForDegree,
  listPublicInstitutions,
  listPublicInstitutionsWithDegreeCount,
  listStudyPlanLabels,
  type StudyPlanLabelRecord,
} from "./public-catalog.ts";
export {
  type AcademicSelectionInput,
  type CurrentStudyPlanRecord,
  type EntryKind,
  type EntryRecord,
  entryRevision,
  getDegreeCentreId,
  getStudyPlanInstitutionId,
  type InstitutionSnapshotRecord,
  institutionExists,
  listCentresByIds,
  listEntries,
  listInstitutionsByIds,
  lockCurrentStudyPlan,
  lockCurrentStudyPlans,
  type ResolvedAcademicSelection,
  resolveAcademicSelection,
  type SaveResult,
  saveEntry,
} from "./registry.ts";
export { type RuleType, ruleParameters, ruleTypes } from "./rule-parameters.ts";
export {
  listEffectiveRuleReplacements,
  listPublishedRulesForInstitution,
  listRules,
  listRulesByIds,
  lockAndFindRuleReplacements,
  type RuleRecord,
  type SaveRuleHooks,
  saveRule,
} from "./rules.ts";
