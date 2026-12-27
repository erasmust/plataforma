/** Reuse analyses per version, detect changes and flag what is affected; declared or institutional precedents. */
export const moduleInfo = { name: "memory", layer: "core" } as const;

export {
  canonicalizeFingerprintInput,
  computeAnalysisFingerprint,
} from "./fingerprint.ts";
export {
  type CourseEditionSupersededEvent,
  markAffectedAnalysesForReview,
  markCourseEditionSuperseded,
  markRuleVersionPublished,
  type RuleVersionPublishedEvent,
} from "./invalidation.ts";
export {
  findReusableAnalysis,
  getAnalysisMemory,
  getAnalysisReviewSnapshot,
  listAnalysisDependencies,
  listInvalidationEvents,
  listUnreplacedRuleDependencies,
  registerAnalysisMemory,
} from "./service.ts";
export {
  type AnalysisDependencyRecord,
  type AnalysisMemoryRecord,
  type CanonicalFingerprintPayload,
  type DependencyKind,
  dependencyKinds,
  type FindReusableAnalysisResult,
  type InvalidationEventRecord,
  type InvalidationTriggerKind,
  invalidationTriggerKinds,
  type MarkAffectedAnalysesResult,
  MemoryError,
  type MemoryErrorCode,
  type MemoryPeriod,
  memoryPeriods,
  type RegisterAnalysisMemoryResult,
  type ReuseMissReason,
  type ReviewStatus,
  reviewStatuses,
} from "./types.ts";
export type {
  AnalysisFingerprintInput,
  FindReusableAnalysisInput,
  MarkAffectedAnalysesInput,
  RegisterAnalysisMemoryInput,
} from "./validation.ts";
export { MAX_FINGERPRINT_LIST_SIZE } from "./validation.ts";
