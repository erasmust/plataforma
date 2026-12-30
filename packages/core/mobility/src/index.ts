export const moduleInfo = { name: "mobility", layer: "core" } as const;

export {
  MOBILITY_ACCOUNT_DELETION_CLEANUP,
  type PurgeMutableStudentDataResult,
  purgeMutableStudentDataForUser,
  registerMobilityAccountDeletionCleanup,
} from "./account-deletion.ts";

export {
  type AddDestinationInterestResult,
  addDestinationInterest,
  type ClearDestinationInterestsResult,
  clearDestinationInterests,
  type DestinationInterestAuthError,
  type DestinationInterestRecord,
  type DestinationInterestTarget,
  type GetDestinationInterestResult,
  getDestinationInterest,
  isFinalist,
  type ListDestinationInterestsResult,
  listDestinationInterests,
  type RemoveDestinationInterestResult,
  removeDestinationInterest,
  type UpdateDestinationInterestResult,
  updateDestinationInterest,
} from "./destination-interest.ts";
export {
  getHomeVisitSince,
  HOME_VISIT_GAP_MS,
  type HomeVisitError,
  type HomeVisitSinceResult,
  nextHomeVisit,
  type RecordHomeVisitResult,
  recordHomeVisit,
} from "./home-visit.ts";
export {
  buildValueIndicatorsJobPayload,
  mobilityValueIndicatorsReportJob,
  type ValueIndicatorsJobPayload,
  type ValueIndicatorsJobPayloadInput,
  valueIndicatorsJobPayloadSchema,
} from "./jobs.ts";
export {
  type OfferCreditEvidence,
  type OfferCreditEvidenceData,
  provideOfferCreditEvidence,
} from "./offer-credit-evidence.ts";
export {
  type OfferEvidence,
  type OfferEvidenceData,
  provideOfferEvidence,
} from "./offer-evidence-provider.ts";
export type { ProposalAuthError } from "./proposal-auth.ts";
export {
  type DeleteProposalDraftResult,
  deleteProposalDraft,
  type GetProposalDraftResult,
  getProposalDraft,
  type ListProposalDraftsResult,
  listProposalDrafts,
  type ProposalAttribution,
  type ProposalDraftRecord,
  type ProposalTarget,
  type SaveProposalDraftResult,
  saveProposalDraft,
} from "./proposal-drafts.ts";
export {
  type ExportProposalVersionOptions,
  type ExportProposalVersionResult,
  exportProposalVersion,
  type GetProposalVersionExportResult,
  getProposalVersionExport,
  type ProposalExportRecord,
} from "./proposal-exports.ts";
export { renderProposalPdf } from "./proposal-pdf.ts";
export {
  type CreditTotal,
  coursesOnce,
  type ProposalState,
  proposalState,
  proposalTotal,
  repeatedOrigins,
} from "./proposal-state.ts";
export {
  PROPOSAL_RECOMMENDATION_NOTICE,
  PROPOSAL_UNOFFICIAL_MARK,
  type ProposalBlock,
  type ProposalBlockItem,
  type ProposalBlockStatus,
  type ProposalCitation,
  type ProposalDoubt,
  type ProposalExportFormat,
  type ProposalSnapshot,
  type ProposalSnapshotAnalysisRef,
  type ProposalSnapshotEdition,
  type ProposalSnapshotFragment,
  type ProposalSnapshotInstitution,
  type ProposalSnapshotRule,
  proposalBlockStatuses,
  proposalExportFormats,
} from "./proposal-types.ts";
export {
  type GetProposalVersionResult,
  getProposalVersion,
  type ListProposalVersionsResult,
  type ListProposalVersionsTarget,
  listProposalVersions,
  type ProposalVersionRecord,
  type SaveProposalVersionResult,
  saveProposalVersion,
} from "./proposal-versions.ts";
export {
  type ContextAuthError,
  type DeleteStudentContextResult,
  deleteStudentContext,
  type GetStudentContextResult,
  getStudentContext,
  getStudentContextByIdForOwner,
  getStudentContextForAction,
  type MobilityPeriod,
  type SaveStudentContextResult,
  type StudentContextReadAction,
  type StudentContextRecord,
  type StudentContextTarget,
  saveStudentContext,
  saveStudentOriginCourses,
  studentContextHolds,
} from "./student-context.ts";
export {
  containsForbiddenAcademicStatusTerm,
  type DestinationInterestAddInput,
  type DestinationInterestUpdateInput,
  destinationInterestAddInput,
  destinationInterestUpdateInput,
  draftIdSchema,
  MAX_FINALISTS,
  MAX_ORIGIN_COURSES,
  MAX_PROPOSAL_DRAFT_BYTES,
  type ParsedDestinationInterestAddInput,
  type ParsedDestinationInterestUpdateInput,
  type ParsedProposalDraftSaveInput,
  type ParsedProposalDraftUpdateInput,
  type ParsedStudentContextInput,
  type ParsedStudentOriginCoursesInput,
  type ProposalDraftSaveInput,
  type ProposalDraftUpdateInput,
  type ProposalVersionCreateBodyInput,
  type ProposalVersionSaveInput,
  proposalBlockInput,
  proposalBlockItemInput,
  proposalCitationInput,
  proposalDoubtInput,
  proposalDraftSaveInput,
  proposalDraftUpdateInput,
  proposalIdempotencyKeySchema,
  proposalVersionCreateBodyInput,
  proposalVersionSaveInput,
  type StudentContextInput,
  type StudentOriginCoursesInput,
  studentContextInput,
  studentOriginCoursesInput,
  versionIdSchema,
} from "./validation.ts";
export { aggregateValueIndicators } from "./value-indicators-aggregator.ts";
export {
  resolveValueIndicatorsOptions,
  valueIndicatorsAcademicYearSchema,
} from "./value-indicators-options.ts";
export { generateValueIndicatorsReport } from "./value-indicators-report.ts";
export {
  InvalidValueIndicatorsOptionsError,
  MAX_VALUE_INDICATORS_GROUP_SIZE,
  MIN_VALUE_INDICATORS_GROUP_SIZE,
  type ResolvedValueIndicatorsOptions,
  type ReturnedWithChangesIndicator,
  type ValueIndicatorContextRow,
  type ValueIndicatorDoubtState,
  type ValueIndicatorDraftRow,
  type ValueIndicatorsAggregationInput,
  type ValueIndicatorsGroup,
  type ValueIndicatorsReport,
  type ValueIndicatorsReportOptions,
  type ValueIndicatorVersionRow,
} from "./value-indicators-types.ts";
