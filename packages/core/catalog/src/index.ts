export const moduleInfo = { name: "catalog", layer: "core" } as const;

export { listDestinationCoverage, listReviewCoverage } from "./coverage.ts";
export {
  type DestinationCoverageContext,
  DestinationCoverageMismatch,
  type DestinationCoverageScope,
  parseDestinationCoverageInput,
} from "./destination-matrix.ts";
export {
  type CreateCourseDraftInput,
  createCourseDraft,
  lockAndFindEditionReplacements,
  type PublishCourseEditionHooks,
  type PublishCourseEditionResult,
  publishCourseEdition,
} from "./editions.ts";
export {
  buildEditionEmbeddingText,
  type CourseEditionEmbeddingRecord,
  type CourseEditionEmbeddingSource,
  computeEditionEmbeddingContentHash,
  getPublishedEditionForEmbedding,
  listCourseEditionEmbeddings,
  normalizeEmbeddingVector,
  type StoreCourseEditionEmbeddingInput,
  type StoreCourseEditionEmbeddingResult,
  storeCourseEditionEmbedding,
} from "./embeddings.ts";
export {
  type OriginPlanCoverageInput,
  reportOriginPlanCoverage,
} from "./origin-plan-coverage.ts";
export {
  type OriginPlanProvenance,
  originPlanProvenance,
  summarizeOriginPlanProvenance,
} from "./origin-plan-provenance.ts";
export {
  type AnalysisCourseEdition,
  type CourseSummaryRecord,
  type EditionFilter,
  type EditionRecord,
  type EditionSnapshotRecord,
  getPublicationOutcome,
  listCourseSummariesByIds,
  listCurrentAnalysisEditions,
  listCurrentEditions,
  listCurrentEditionsForInstitutions,
  listEditionHistory,
  listEditionSnapshotsByIds,
  listOriginCatalogCoursesForStudyPlans,
  listPlanCourses,
  listPublicEditions,
  type OriginCatalogCourse,
  type ScreeningCourseEdition,
  verifyCoursesAccreditedForStudyPlans,
  verifyCoursesBelongToInstitution,
} from "./queries.ts";
export {
  type AssociatePlanCourseInput,
  associatePlanCourse,
  type CourseRecord,
  type PlanCourseRecord,
  type ResolveCourseInput,
  resolveCourse,
} from "./registry.ts";
export { publishReviewedCapture } from "./review-publication.ts";
export {
  CatalogError,
  type FieldFragmentRefs,
  type Period,
  type PublicationIssue,
} from "./validation.ts";
