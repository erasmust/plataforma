import {
  type AiPort,
  createAiPort,
  FakeAiAdapter,
  readAiPortEnv,
} from "@ea/ai-port";
import { recordAuditEvent } from "@ea/audit";
import {
  listCurrentAnalysisEditions,
  lockAndFindEditionReplacements,
} from "@ea/catalog";
import { type Db, type DbTransaction, getDb } from "@ea/db";
import {
  type Actor,
  authorize,
  lockAccountForWrite,
  type UserResource,
} from "@ea/identity";
import {
  getDegreeCentreId,
  listCurrentStudyPlanIdsForDegree,
  listEffectiveRuleReplacements,
  listInstitutionsByIds,
  listPublishedRulesForInstitution,
  lockAndFindRuleReplacements,
} from "@ea/institutions";
import { enqueue, expireLostJobs, hasOpenJob } from "@ea/jobs";
import {
  computeAnalysisFingerprint,
  findReusableAnalysis,
  getAnalysisMemory,
  getAnalysisReviewSnapshot,
  listAnalysisDependencies,
  listUnreplacedRuleDependencies,
  markCourseEditionSuperseded,
  markRuleVersionPublished,
  registerAnalysisMemory,
} from "@ea/memory";
import {
  getStudentContextByIdForOwner,
  getStudentContextForAction,
} from "@ea/mobility";
import { listFragmentsForExtractions } from "@ea/sources";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  lt,
  notExists,
  notInArray,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { analysisFingerprintIds } from "./analysis-capacity.ts";
import { analysisEvaluationDigest } from "./analysis-evaluation.ts";
import { engineAnalyzeDestinationJob } from "./analysis-jobs.ts";
import {
  computeDestinationAnalysis,
  resolveAnalysisRules,
} from "./analysis-llm.ts";
import {
  ANALYSIS_DISCLAIMER,
  type AnalysisBlockDraft,
  type AnalysisBlockRecord,
  type AnalysisClaimRecord,
  type AnalysisCreditAmount,
  type AnalysisCreditConversion,
  type AnalysisDetailRecord,
  type AnalysisDoubtDraft,
  type AnalysisDoubtRecord,
  type AnalysisEditionInput,
  type AnalysisFragmentInput,
  type AnalysisRuleScope,
  type AnalysisRuleVerdict,
  DEFAULT_ANALYSIS_TOP_K,
  DEFAULT_LLM_MODEL_VERSION,
  DEFAULT_PROMPT_VERSION,
  DEFAULT_SIMILARITY_MODEL_VERSION,
  type GetAnalysisResult,
  type ListAnalysesResult,
  type RequestAnalysisInput,
  type RequestAnalysisResult,
} from "./analysis-types.ts";
import {
  analysisIdSchema,
  requestAnalysisInputSchema,
} from "./analysis-validation.ts";
import { loadStoredVectorsForEditions } from "./edition-embeddings.ts";
import {
  analysis,
  analysisBlock,
  analysisClaim,
  analysisDoubt,
} from "./schema.ts";

type Executor = Db | DbTransaction;

export class AnalysisNotFoundError extends Error {
  override name = "AnalysisNotFoundError";
  constructor(analysisId: string) {
    super(`Analysis "${analysisId}" was not found`);
  }
}

export class AnalysisCapacityExceededError extends Error {
  override name = "AnalysisCapacityExceededError";
  constructor() {
    super("Analysis inputs exceed fingerprint capacity");
  }
}

export class AnalysisContextMissingError extends Error {
  override name = "AnalysisContextMissingError";
  constructor(contextId: string, reason = "is no longer available") {
    super(`Student context "${contextId}" ${reason}`);
  }
}

/** The context is still there, but the student has left it without courses. */
class AnalysisSelectionEmptyError extends AnalysisContextMissingError {
  override name = "AnalysisSelectionEmptyError";
  constructor(contextId: string) {
    super(contextId, "has no chosen origin courses");
  }
}

export type RequestAnalysisOptions = {
  aiPort?: Pick<AiPort, "aiEnabled">;
  now?: Date;
  enqueueJob?: boolean;
  similarityModelVersion?: string;
  llmModelVersion?: string;
  promptVersion?: string;
  db?: Db;
};

/**
 * A row exists for a moment before its job does. Only past this margin does a
 * missing job mean that nobody will finish it. It does not limit how long an
 * analysis may wait: with a daily worker, hours in the queue are normal.
 */
const JOB_HANDOFF_MARGIN_MS = 15 * 60_000;

/**
 * The analyses that this pass could not queue again, which wait for the next
 * one; `unknown` when it could not even look for them.
 */
export type UnqueuedAnalyses = string[] | "unknown";

/**
 * Closes as `failed` the unfinished analyses that no job will ever finish: the
 * process died on the last attempt, or between saving the row and queuing its
 * job. The student can then ask for another one.
 */
async function failAbandonedAnalyses(
  db: Db,
  now: Date,
  owner?: { userId: string; destinationInstitutionId: string },
  unqueued: UnqueuedAnalyses = [],
): Promise<number> {
  const unfinished = inArray(analysis.status, ["queued", "running"]);
  const rows = await db
    .select({ id: analysis.id })
    .from(analysis)
    .where(
      and(
        unqueued === "unknown" ? eq(analysis.status, "running") : unfinished,
        lt(analysis.createdAt, new Date(now.getTime() - JOB_HANDOFF_MARGIN_MS)),
        Array.isArray(unqueued) && unqueued.length > 0
          ? notInArray(analysis.id, unqueued)
          : undefined,
        owner && eq(analysis.userId, owner.userId),
        owner &&
          eq(analysis.destinationInstitutionId, owner.destinationInstitutionId),
      ),
    );
  let closed = 0;
  for (const { id } of rows) {
    if (await hasOpenJob(engineAnalyzeDestinationJob, { analysisId: id })) {
      continue;
    }
    // It may have finished since it was read.
    const updated = await db
      .update(analysis)
      .set({ status: "failed", completedAt: now })
      .where(and(eq(analysis.id, id), unfinished))
      .returning({ id: analysis.id });
    closed += updated.length;
  }
  return closed;
}

/**
 * Start of every worker pass: see `failAbandonedAnalyses`. The `unqueued` ones
 * have no job either, but they are not abandoned.
 */
export async function reconcileAbandonedAnalyses(
  options: { now?: Date; db?: Db; unqueued?: UnqueuedAnalyses } = {},
): Promise<{ failed: number }> {
  await expireLostJobs(engineAnalyzeDestinationJob);
  return {
    failed: await failAbandonedAnalyses(
      options.db ?? getDb(),
      options.now ?? new Date(),
      undefined,
      options.unqueued,
    ),
  };
}

export type RunAnalysisOptions = {
  /** Set by the job handler only when no automatic retries remain. */
  finalAttempt?: boolean;
  aiPort?: AiPort;
  now?: Date;
  asOf?: string;
  academicYear?: string;
  topK?: number;
  referenceLoad?: AnalysisCreditAmount;
  conditions?: Readonly<Record<string, boolean | null>>;
  creditConversions?: readonly AnalysisCreditConversion[];
  accreditedLanguages?: readonly string[];
  similarityModelVersion?: string;
  llmModelVersion?: string;
  promptVersion?: string;
  db?: Db;
};

export type RunAnalysisResult = {
  analysis: AnalysisDetailRecord;
  reused: boolean;
  alreadyCompleted: boolean;
};

function resourceFromAnalysisRow(row: {
  userId: string;
  originInstitutionId: string;
}): UserResource {
  return {
    kind: "user",
    ownerUserId: row.userId,
    institutionId: row.originInstitutionId,
  };
}

function deriveAcademicYearFromIsoDate(isoDate: string): string {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const startYear = month >= 9 ? year : year - 1;
  const endTwoDigits = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${endTwoDigits}`;
}

function resolveAcademicYear(
  preferred: string | null | undefined,
  contextAcademicYear: string | null,
  originEditions: readonly AnalysisEditionInput[],
  destEditions: readonly AnalysisEditionInput[],
  asOf: string,
): string {
  if (preferred) return preferred;
  if (contextAcademicYear) return contextAcademicYear;
  if (originEditions[0]?.academicYear) return originEditions[0].academicYear;
  if (destEditions[0]?.academicYear) return destEditions[0].academicYear;
  return deriveAcademicYearFromIsoDate(asOf);
}

// A successor applies from its start day and cannot revive its predecessor.
// Check both today's operational validity and an explicit later evaluation.
function ruleReviewDay(asOf: string, now = new Date()): string {
  const today = now.toISOString().slice(0, 10);
  return asOf > today ? asOf : today;
}

/**
 * Picks one current edition per course: the one of the preferred academic
 * year when there is one, otherwise the most recent (ties broken by id).
 * Exported so other readers (the student home) choose exactly the same
 * editions as the analysis.
 */
export function selectOneCurrentEditionPerCourse(
  editions: readonly AnalysisEditionInput[],
  preferredAcademicYear: string | null,
): AnalysisEditionInput[] {
  const byCourse = new Map<string, AnalysisEditionInput>();
  for (const edition of editions) {
    const existing = byCourse.get(edition.courseId);
    if (!existing) {
      byCourse.set(edition.courseId, edition);
      continue;
    }
    if (preferredAcademicYear !== null) {
      const candMatch = edition.academicYear === preferredAcademicYear;
      const currMatch = existing.academicYear === preferredAcademicYear;
      if (candMatch !== currMatch) {
        if (candMatch) byCourse.set(edition.courseId, edition);
        continue;
      }
    }
    if (
      edition.academicYear > existing.academicYear ||
      (edition.academicYear === existing.academicYear &&
        edition.editionId > existing.editionId)
    ) {
      byCourse.set(edition.courseId, edition);
    }
  }
  return [...byCourse.values()].sort((left, right) => {
    if (left.code !== right.code) return left.code < right.code ? -1 : 1;
    if (left.editionId !== right.editionId) {
      return left.editionId < right.editionId ? -1 : 1;
    }
    return 0;
  });
}

async function hydrateAnalysisDetail(
  row: typeof analysis.$inferSelect,
  executor: Executor,
): Promise<AnalysisDetailRecord> {
  const blockRows = await executor
    .select()
    .from(analysisBlock)
    .where(eq(analysisBlock.analysisId, row.id))
    .orderBy(asc(analysisBlock.blockIndex));

  const blockIds = blockRows.map((b) => b.id);
  const [claimRows, doubtRows] = await Promise.all([
    blockIds.length > 0
      ? executor
          .select()
          .from(analysisClaim)
          .where(inArray(analysisClaim.blockId, blockIds))
          .orderBy(asc(analysisClaim.id))
      : Promise.resolve([]),
    executor
      .select()
      .from(analysisDoubt)
      .where(eq(analysisDoubt.analysisId, row.id))
      .orderBy(asc(analysisDoubt.id)),
  ]);

  const claimsByBlockId = new Map<string, AnalysisClaimRecord[]>();
  for (const claim of claimRows) {
    const list = claimsByBlockId.get(claim.blockId);
    if (list) list.push(claim);
    else claimsByBlockId.set(claim.blockId, [claim]);
  }

  const doubtsByBlockId = new Map<string, AnalysisDoubtRecord[]>();
  const analysisLevelDoubts: AnalysisDoubtRecord[] = [];
  for (const doubt of doubtRows) {
    if (doubt.blockId === null) {
      analysisLevelDoubts.push(doubt);
    } else {
      const list = doubtsByBlockId.get(doubt.blockId);
      if (list) list.push(doubt);
      else doubtsByBlockId.set(doubt.blockId, [doubt]);
    }
  }

  const blocks: AnalysisBlockRecord[] = blockRows.map((blockRow) => ({
    ...blockRow,
    claims: claimsByBlockId.get(blockRow.id) ?? [],
    doubts: doubtsByBlockId.get(blockRow.id) ?? [],
  }));

  return {
    ...row,
    blocks,
    doubts: analysisLevelDoubts,
  };
}

async function hydrateStoredAnalysis(
  row: typeof analysis.$inferSelect,
  executor: Executor,
): Promise<AnalysisDetailRecord> {
  const detail = await hydrateAnalysisDetail(row, executor);
  if (row.status !== "completed") return detail;
  const memory = await getAnalysisMemory(row.id, executor);
  return memory?.reviewStatus === "needs_review"
    ? {
        ...detail,
        status: "needs_review",
        reviewMarkedAt: memory.markedForReviewAt,
      }
    : detail;
}

async function loadAnalysisDetailById(
  analysisId: string,
  executor: Executor,
): Promise<AnalysisDetailRecord | null> {
  const [row] = await executor
    .select()
    .from(analysis)
    .where(eq(analysis.id, analysisId))
    .limit(1);
  if (!row) return null;
  return hydrateStoredAnalysis(row, executor);
}

function lockAndCheckAnalysisEditions(
  academic: Awaited<ReturnType<typeof resolveAnalysisAcademicInputs>>,
  tx: DbTransaction,
) {
  return lockAndFindEditionReplacements(
    [...academic.originEditions, ...academic.destinationEditions].map(
      (ed) => ed.editionId,
    ),
    tx,
  );
}

async function persistAnalysisArtifacts(
  tx: DbTransaction,
  analysisId: string,
  blocks: readonly AnalysisBlockDraft[],
  analysisLevelDoubts: readonly AnalysisDoubtDraft[],
): Promise<void> {
  for (const block of blocks) {
    const [insertedBlock] = await tx
      .insert(analysisBlock)
      .values({
        analysisId,
        blockIndex: block.blockIndex,
        originCourseEditionIds: block.originCourseEditionIds,
        destinationCourseEditionIds: block.destinationCourseEditionIds,
        status: block.status,
        originCreditsTotal: block.originCreditsTotal,
        destinationCreditsTotal: block.destinationCreditsTotal,
        creditsSystem: block.creditsSystem,
        ruleVerdicts: block.ruleVerdicts,
      })
      .returning({ id: analysisBlock.id });

    if (!insertedBlock) {
      throw new Error("analysis_block insert returned no row");
    }

    if (block.claims.length > 0) {
      await tx.insert(analysisClaim).values(
        block.claims.map((claim) => ({
          blockId: insertedBlock.id,
          fragmentId: claim.fragmentId,
          quotedText: claim.quotedText,
          rationale: claim.rationale,
        })),
      );
    }

    if (block.doubts.length > 0) {
      await tx.insert(analysisDoubt).values(
        block.doubts.map((doubt) => ({
          analysisId,
          blockId: insertedBlock.id,
          code: doubt.code,
          message: doubt.message,
          sourceUrl: doubt.sourceUrl,
        })),
      );
    }
  }

  if (analysisLevelDoubts.length > 0) {
    await tx.insert(analysisDoubt).values(
      analysisLevelDoubts.map((doubt) => ({
        analysisId,
        blockId: null,
        code: doubt.code,
        message: doubt.message,
        sourceUrl: doubt.sourceUrl,
      })),
    );
  }
}

function toBlockDraftsFromDetail(
  detail: AnalysisDetailRecord,
): AnalysisBlockDraft[] {
  return detail.blocks.map((block) => ({
    blockIndex: block.blockIndex,
    originCourseEditionIds: [...block.originCourseEditionIds],
    destinationCourseEditionIds: [...block.destinationCourseEditionIds],
    status: block.status,
    originCreditsTotal: block.originCreditsTotal,
    destinationCreditsTotal: block.destinationCreditsTotal,
    creditsSystem: block.creditsSystem,
    ruleVerdicts: block.ruleVerdicts,
    claims: block.claims.map((c) => ({
      fragmentId: c.fragmentId,
      quotedText: c.quotedText,
      rationale: c.rationale,
      sourceUrl: null,
    })),
    doubts: block.doubts.map((d) => ({
      blockIndex: block.blockIndex,
      code: d.code,
      message: d.message,
      sourceUrl: d.sourceUrl,
    })),
  }));
}

function toAnalysisDoubtDraftsFromDetail(
  detail: AnalysisDetailRecord,
): AnalysisDoubtDraft[] {
  return detail.doubts.map((d) => ({
    blockIndex: null,
    code: d.code,
    message: d.message,
    sourceUrl: d.sourceUrl,
  }));
}

/** Shared scope for the worker and the student's current selection.
 * Saved choices may survive a change of degree or plan. An empty set
 * of plans must never expand the search to the institution. */
export async function listOriginAnalysisEditions(
  context: {
    institutionId: string;
    degreeId: string;
    studyPlanId: string | null;
    originCourseIds: readonly string[];
  },
  executor: Executor = getDb(),
) {
  const { institutionId, degreeId, studyPlanId, originCourseIds } = context;
  if (!originCourseIds.length) return { editions: [], studyPlanIds: [] };
  const studyPlanIds =
    studyPlanId !== null
      ? [studyPlanId]
      : await listCurrentStudyPlanIdsForDegree(
          institutionId,
          degreeId,
          executor,
        );
  const editions = await listCurrentAnalysisEditions(
    {
      institutionId,
      courseIds: originCourseIds,
      studyPlanIds,
    },
    executor,
  );
  return { editions, studyPlanIds };
}

async function resolveAnalysisAcademicInputs(params: {
  originInstitutionId: string;
  destinationInstitutionId: string;
  degreeId: string;
  studyPlanId: string | null;
  contextAcademicYear: string | null;
  preferredAcademicYear?: string | null;
  originCourseIds: readonly string[];
  asOf: string;
  executor: Executor;
}) {
  const [centreId, { editions: rawOriginEditions }, rawDestEditions, rules] =
    await Promise.all([
      getDegreeCentreId(
        params.originInstitutionId,
        params.degreeId,
        params.executor,
      ),
      listOriginAnalysisEditions(
        {
          institutionId: params.originInstitutionId,
          degreeId: params.degreeId,
          studyPlanId: params.studyPlanId,
          originCourseIds: params.originCourseIds,
        },
        params.executor,
      ),
      listCurrentAnalysisEditions(
        {
          institutionId: params.destinationInstitutionId,
        },
        params.executor,
      ),
      listPublishedRulesForInstitution(params.originInstitutionId),
    ]);

  const preferredYear =
    params.preferredAcademicYear ?? params.contextAcademicYear ?? null;
  const originEditions = selectOneCurrentEditionPerCourse(
    rawOriginEditions,
    preferredYear,
  );
  const destinationEditions = selectOneCurrentEditionPerCourse(
    rawDestEditions,
    preferredYear,
  );
  const academicYear = resolveAcademicYear(
    params.preferredAcademicYear,
    params.contextAcademicYear,
    originEditions,
    destinationEditions,
    params.asOf,
  );
  const scope: AnalysisRuleScope = {
    institutionId: params.originInstitutionId,
    centreId,
    degreeId: params.degreeId,
    studyPlanId: params.studyPlanId,
  };
  const active = resolveAnalysisRules(rules, scope, params.asOf);

  return {
    scope,
    academicYear,
    originEditions,
    destinationEditions,
    rules: active,
    fingerprintIds: analysisFingerprintIds({
      originEditions,
      destinationEditions,
      rules: active,
    }),
  };
}

/**
 * Requests a destination analysis for the authenticated student (I2-06a).
 *
 * - Authorizes `student.analysis.manage` over a `UserResource` built strictly
 *   from the student's stored `mobility.student_context` row.
 * - Computes the canonical complete fingerprint via `@ea/memory` and reuses an
 *   existing current complete analysis with zero AI calls whenever available.
 * - Never reuses a partial analysis as complete (AR-12).
 * - Otherwise inserts a `queued` analysis row and enqueues
 *   `engine.analyze_destination` with `{ analysisId }` only.
 */
export async function requestDestinationAnalysis(
  actor: Actor,
  input: RequestAnalysisInput,
  options: RequestAnalysisOptions = {},
): Promise<RequestAnalysisResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }

  const parsed = requestAnalysisInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "invalid" };
  }

  const now = options.now ?? new Date();
  const db = options.db ?? getDb();

  const contextResult = await getStudentContextForAction(
    actor,
    "student.analysis.manage",
    {
      contextId: parsed.data.contextId,
      ownerUserId: parsed.data.ownerUserId,
    },
    now,
  );
  if (!contextResult.ok) {
    return { ok: false, error: contextResult.error };
  }
  const context = contextResult.context;
  if (!context) {
    return { ok: false, error: "context_required" };
  }

  if (parsed.data.destinationInstitutionId === context.institutionId) {
    return { ok: false, error: "same_institution" };
  }

  // Nothing to compare: the result would blame guides nobody asked about.
  if (context.originCourseIds.length === 0) {
    return { ok: false, error: "origin_courses_required" };
  }

  const [destInstitution] = await listInstitutionsByIds(
    [parsed.data.destinationInstitutionId],
    db,
  );
  if (!destInstitution) {
    return { ok: false, error: "reference" };
  }

  const asOf = parsed.data.asOf ?? now.toISOString().slice(0, 10);
  const similarityModelVersion =
    options.similarityModelVersion?.trim() || DEFAULT_SIMILARITY_MODEL_VERSION;
  const llmModelVersion =
    options.llmModelVersion?.trim() || DEFAULT_LLM_MODEL_VERSION;
  const promptVersion = options.promptVersion?.trim() || DEFAULT_PROMPT_VERSION;

  const academic = await resolveAnalysisAcademicInputs({
    originInstitutionId: context.institutionId,
    destinationInstitutionId: parsed.data.destinationInstitutionId,
    degreeId: context.degreeId,
    studyPlanId: context.studyPlanId,
    contextAcademicYear: context.academicYear,
    preferredAcademicYear: parsed.data.academicYear,
    originCourseIds: context.originCourseIds,
    asOf,
    executor: db,
  });

  const { fingerprintIds } = academic;
  if (!fingerprintIds)
    return { ok: false, error: "analysis_capacity_exceeded" };

  const evaluationDigest = analysisEvaluationDigest({
    scope: academic.scope,
    asOf,
    rules: academic.rules,
    destinations: academic.destinationEditions,
    declared: context.languages,
    topK: parsed.data.topK,
    referenceLoad: parsed.data.referenceLoad,
    conditions: parsed.data.conditions,
    creditConversions: parsed.data.creditConversions,
  });
  const completeFingerprint = computeAnalysisFingerprint({
    evaluationDigest,
    originInstitutionId: context.institutionId,
    destinationInstitutionId: parsed.data.destinationInstitutionId,
    academicYear: academic.academicYear,
    period: context.period,
    ...fingerprintIds,
    similarityModelVersion,
    llmModelVersion,
    promptVersion,
    isPartial: false,
  });

  const enabled = options.aiPort?.aiEnabled ?? readAiPortEnv().aiEnabled;
  const reusable = enabled
    ? await findReusableAnalysis(
        { fingerprint: completeFingerprint, requireComplete: true },
        db,
      )
    : null;

  if (reusable?.reusable) {
    const existingDetail = await loadAnalysisDetailById(
      reusable.analysis.analysisId,
      db,
    );
    if (
      existingDetail &&
      existingDetail.status === "completed" &&
      !existingDetail.isPartial
    ) {
      // Recheck both a direct hit and a copy under the same publication
      // locks. The initial lookup could already be out of date.
      const reused = await db.transaction(async (tx) => {
        if (!(await lockAccountForWrite(tx, actor.userId))) return null;
        if (
          (await lockAndCheckAnalysisEditions(academic, tx)).length ||
          (
            await lockAndFindRuleReplacements(
              fingerprintIds.ruleVersionIds,
              () => ruleReviewDay(asOf, options.now),
              tx,
            )
          ).length ||
          (await getAnalysisMemory(existingDetail.id, tx))?.reviewStatus !==
            "current"
        )
          return null;
        if (
          existingDetail.userId === actor.userId &&
          existingDetail.contextId === context.id &&
          context.updatedAt < existingDetail.createdAt
        )
          return existingDetail;

        // D20 needs a result dated after the saved selection, even when
        // restoring that selection yields the same fingerprint. As for
        // cross-student reuse (H-07), copy only the academic artifacts.
        const [inserted] = await tx
          .insert(analysis)
          .values({
            userId: actor.userId,
            originInstitutionId: context.institutionId,
            destinationInstitutionId: parsed.data.destinationInstitutionId,
            contextId: context.id,
            inputFingerprint: completeFingerprint,
            status: "completed",
            isPartial: false,
            similarityModelVersion,
            llmModelVersion,
            promptVersion,
            ruleVerdicts: existingDetail.ruleVerdicts,
            disclaimer: ANALYSIS_DISCLAIMER,
            createdAt: now,
            completedAt: now,
          })
          .returning();
        if (!inserted) {
          throw new Error("engine.analysis reuse insert returned no row");
        }

        await persistAnalysisArtifacts(
          tx,
          inserted.id,
          toBlockDraftsFromDetail(existingDetail),
          toAnalysisDoubtDraftsFromDetail(existingDetail),
        );

        const registered = await registerAnalysisMemory(
          {
            analysisId: inserted.id,
            evaluationDigest,
            originInstitutionId: context.institutionId,
            destinationInstitutionId: parsed.data.destinationInstitutionId,
            academicYear: academic.academicYear,
            period: context.period,
            ...fingerprintIds,
            similarityModelVersion,
            llmModelVersion,
            promptVersion,
            isPartial: false,
            actorUserId: actor.userId,
          },
          tx,
        );

        if (!registered.ok)
          throw new Error("Cannot register reused analysis memory");

        await recordAuditEvent(
          {
            actorUserId: actor.userId,
            action: "engine.analysis_reused",
            subjectType: "analysis",
            subjectId: inserted.id,
            metadata: {
              contextId: context.id,
              destinationInstitutionId: parsed.data.destinationInstitutionId,
              reusedAnalysisId: existingDetail.id,
            },
          },
          tx,
        );

        return hydrateAnalysisDetail(inserted, tx);
      });

      if (reused)
        return {
          ok: true,
          analysis: reused,
          reused: true,
          enqueued: false,
          jobId: null,
        };
    }
  }

  // Callers that skip the queue run their own row and never share it.
  const queues = options.enqueueJob !== false;
  if (queues) {
    await failAbandonedAnalyses(db, now, {
      userId: actor.userId,
      destinationInstitutionId: parsed.data.destinationInstitutionId,
    });
  }

  const requested = await db.transaction(async (tx) => {
    if (!(await lockAccountForWrite(tx, actor.userId))) return null;
    if (queues) {
      // Equal requests at the same time (two tabs) wait for the first one and
      // share its analysis instead of repeating the work.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`ea.engine.request:${actor.userId}:${parsed.data.destinationInstitutionId}`}))`,
      );
      const [open] = await tx
        .select()
        .from(analysis)
        .where(
          and(
            eq(analysis.userId, actor.userId),
            eq(analysis.contextId, context.id),
            eq(analysis.inputFingerprint, completeFingerprint),
            inArray(analysis.status, ["queued", "running"]),
            // D20 needs a result dated after the saved selection.
            gt(analysis.createdAt, context.updatedAt),
          ),
        )
        .orderBy(desc(analysis.createdAt), desc(analysis.id))
        .limit(1);
      if (open) {
        return { detail: await hydrateAnalysisDetail(open, tx), pending: true };
      }
    }

    const [inserted] = await tx
      .insert(analysis)
      .values({
        userId: actor.userId,
        originInstitutionId: context.institutionId,
        destinationInstitutionId: parsed.data.destinationInstitutionId,
        contextId: context.id,
        inputFingerprint: completeFingerprint,
        status: "queued",
        isPartial: false,
        similarityModelVersion,
        llmModelVersion,
        promptVersion,
        ruleVerdicts: [],
        disclaimer: ANALYSIS_DISCLAIMER,
        createdAt: now,
        completedAt: null,
      })
      .returning();
    if (!inserted) {
      throw new Error("engine.analysis insert returned no row");
    }

    await recordAuditEvent(
      {
        actorUserId: actor.userId,
        action: "engine.analysis_requested",
        subjectType: "analysis",
        subjectId: inserted.id,
        metadata: {
          contextId: context.id,
          destinationInstitutionId: parsed.data.destinationInstitutionId,
          originEditionsCount: academic.originEditions.length,
          destinationEditionsCount: academic.destinationEditions.length,
        },
      },
      tx,
    );

    return {
      detail: await hydrateAnalysisDetail(inserted, tx),
      pending: false,
    };
  });
  if (!requested) return { ok: false, error: "unauthenticated" };
  const { detail: created, pending } = requested;
  // A shared analysis still waiting may have lost its job or not have it yet.
  // Queuing it again is safe: the queue keeps one open job per analysis.
  if (pending && created.status !== "queued") {
    return {
      ok: true,
      analysis: created,
      reused: true,
      enqueued: false,
      jobId: null,
    };
  }

  let enqueued = false;
  let jobId: string | null = null;
  if (queues) {
    const queued = await enqueue(engineAnalyzeDestinationJob, {
      analysisId: created.id,
    }).catch(async (error: unknown) => {
      // The request that created a shared row may have queued its job.
      if (pending) throw error;
      // Another request may have shared this row and queued its job meanwhile.
      const open = await hasOpenJob(engineAnalyzeDestinationJob, {
        analysisId: created.id,
      }).catch(() => false);
      if (open) throw error;
      // Without a job nobody would ever finish this row. A job that did get in
      // despite the error can still start from `failed`.
      await db
        .update(analysis)
        .set({ status: "failed", completedAt: now })
        .where(and(eq(analysis.id, created.id), eq(analysis.status, "queued")))
        // Report the queue error even when the database is down as well.
        .catch(() => undefined);
      throw error;
    });
    enqueued = queued.enqueued;
    jobId = queued.enqueued ? queued.jobId : null;
  }

  return {
    ok: true,
    analysis: created,
    reused: pending,
    enqueued,
    jobId,
  };
}

/** Longer than a request may take to queue its own job. */
const STRANDED_AFTER_MS = 10 * 60_000;
/** The worker runs once a day; nobody is waiting for a much older one. */
const STRANDED_UNTIL_MS = 48 * 3_600_000;

/**
 * Queues again the recent analyses that still wait for their job. When the
 * database stops answering while the web queues one, neither the job nor the
 * `failed` mark may have been saved, and nobody would ever finish that row.
 * Safe to repeat: a job that is waiting or running is not queued twice.
 *
 * - One that the student has asked for again since then is left as it is.
 * - Without its context it can only fail, so it does here, as its job would.
 * - One that cannot be queued does not stop the others: see `errors`, and
 *   `unqueued` for those that wait for the next pass.
 */
export async function requeueStrandedAnalyses(
  options: { now?: Date } = {},
): Promise<{ queued: number; errors: unknown[]; unqueued: string[] }> {
  const now = (options.now ?? new Date()).getTime();
  const db = getDb();
  const later = alias(analysis, "later");
  const stranded = await db
    .select({
      id: analysis.id,
      userId: analysis.userId,
      contextId: analysis.contextId,
    })
    .from(analysis)
    .where(
      and(
        eq(analysis.status, "queued"),
        lt(analysis.createdAt, new Date(now - STRANDED_AFTER_MS)),
        gt(analysis.createdAt, new Date(now - STRANDED_UNTIL_MS)),
        notExists(
          db
            .select({ id: later.id })
            .from(later)
            .where(
              and(
                eq(later.userId, analysis.userId),
                eq(later.contextId, analysis.contextId),
                eq(
                  later.destinationInstitutionId,
                  analysis.destinationInstitutionId,
                ),
                gt(later.createdAt, analysis.createdAt),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(analysis.createdAt));
  let queued = 0;
  const errors: unknown[] = [];
  const unqueued: string[] = [];
  for (const { id, userId, contextId } of stranded) {
    try {
      if (!(await getStudentContextByIdForOwner(contextId, userId, db))) {
        await db
          .update(analysis)
          .set({ status: "failed", completedAt: new Date(now) })
          .where(and(eq(analysis.id, id), eq(analysis.status, "queued")));
        continue;
      }
      const result = await enqueue(engineAnalyzeDestinationJob, {
        analysisId: id,
      });
      if (result.enqueued) queued += 1;
    } catch (error) {
      errors.push(error);
      unqueued.push(id);
    }
  }
  return { queued, errors, unqueued };
}

/**
 * Idempotent background execution of one `engine.analysis` row (I2-06a).
 *
 * - Safe to invoke more than once: if already `completed` or `needs_review`,
 *   returns the stored result without calling AI or duplicating blocks.
 * - Checks `@ea/memory` before calling `@ea/ai-port`.
 * - Persists blocks, literally verified claims, doubts and `@ea/memory`
 *   dependencies atomically.
 * - Without its context, or with an empty selection, ends as `failed` and
 *   throws `AnalysisContextMissingError`: another attempt cannot help.
 * - When AI is disabled, budget-capped or fails, saves a partial analysis
 *   (`isPartial = true`, all blocks `sin_evaluar`) with its own partial
 *   fingerprint in `@ea/memory` that is NEVER reused as complete.
 */
export async function runDestinationAnalysis(
  analysisId: string,
  options: RunAnalysisOptions = {},
): Promise<RunAnalysisResult> {
  const parsedId = analysisIdSchema.safeParse(analysisId);
  if (!parsedId.success) {
    throw new AnalysisNotFoundError(analysisId);
  }
  const normalizedId = parsedId.data;
  const db = options.db ?? getDb();
  const now = options.now ?? new Date();

  const existing = await loadAnalysisDetailById(normalizedId, db);
  if (!existing) {
    throw new AnalysisNotFoundError(normalizedId);
  }
  if (existing.status === "completed" || existing.status === "needs_review") {
    return { analysis: existing, reused: false, alreadyCompleted: true };
  }

  await db
    .update(analysis)
    // A retry is unfinished again, so it drops the date of the failure.
    .set({ status: "running", completedAt: null })
    .where(
      and(
        eq(analysis.id, normalizedId),
        inArray(analysis.status, ["queued", "failed"]),
      ),
    );

  try {
    return await finishAnalysisAttempt(
      existing,
      normalizedId,
      db,
      now,
      options,
    );
  } catch (error) {
    if (
      !options.finalAttempt &&
      !(error instanceof AnalysisContextMissingError) &&
      !(error instanceof AnalysisCapacityExceededError)
    ) {
      throw error;
    }
    // Another delivery may have finished before this one failed.
    // Never replace a committed result (including one awaiting review).
    const [failed] = await db
      .update(analysis)
      .set({ status: "failed", completedAt: options.now ?? new Date() })
      .where(and(eq(analysis.id, normalizedId), eq(analysis.status, "running")))
      .returning({ id: analysis.id });
    if (!failed) {
      const current = await loadAnalysisDetailById(normalizedId, db);
      if (
        current?.status === "completed" ||
        current?.status === "needs_review"
      ) {
        return { analysis: current, reused: false, alreadyCompleted: true };
      }
    }
    throw error;
  }
}

async function finishAnalysisAttempt(
  existing: AnalysisDetailRecord,
  normalizedId: string,
  db: Db,
  now: Date,
  options: RunAnalysisOptions,
  allowReuse = true,
): Promise<RunAnalysisResult> {
  const context = await getStudentContextByIdForOwner(
    existing.contextId,
    existing.userId,
    db,
  );
  if (!context || context.institutionId !== existing.originInstitutionId) {
    throw new AnalysisContextMissingError(existing.contextId);
  }
  // The selection may have been emptied since the request accepted it.
  if (context.originCourseIds.length === 0) {
    throw new AnalysisSelectionEmptyError(existing.contextId);
  }

  const asOf = options.asOf ?? now.toISOString().slice(0, 10);
  const similarityModelVersion =
    options.similarityModelVersion?.trim() || existing.similarityModelVersion;
  const requestedLlmModelVersion =
    options.llmModelVersion?.trim() ||
    existing.llmModelVersion ||
    DEFAULT_LLM_MODEL_VERSION;
  const queuedPrompt = existing.promptVersion;
  const requestedPromptVersion =
    options.promptVersion?.trim() ||
    // Older policies allow model prose to contradict local rule verdicts.
    (queuedPrompt && !/^i2-06a\.v[123]$/.test(queuedPrompt) && queuedPrompt) ||
    DEFAULT_PROMPT_VERSION;

  const academic = await resolveAnalysisAcademicInputs({
    originInstitutionId: existing.originInstitutionId,
    destinationInstitutionId: existing.destinationInstitutionId,
    degreeId: context.degreeId,
    studyPlanId: context.studyPlanId,
    contextAcademicYear: context.academicYear,
    preferredAcademicYear: options.academicYear,
    originCourseIds: context.originCourseIds,
    asOf,
    executor: db,
  });

  const { fingerprintIds } = academic;
  if (!fingerprintIds) throw new AnalysisCapacityExceededError();

  const evaluationDigest = analysisEvaluationDigest({
    scope: academic.scope,
    asOf,
    rules: academic.rules,
    destinations: academic.destinationEditions,
    declared: context.languages,
    accredited: options.accreditedLanguages,
    topK: options.topK,
    referenceLoad: options.referenceLoad,
    conditions: options.conditions,
    creditConversions: options.creditConversions,
  });
  const completeFingerprint = computeAnalysisFingerprint({
    evaluationDigest,
    originInstitutionId: existing.originInstitutionId,
    destinationInstitutionId: existing.destinationInstitutionId,
    academicYear: academic.academicYear,
    period: context.period,
    ...fingerprintIds,
    similarityModelVersion,
    llmModelVersion: requestedLlmModelVersion,
    promptVersion: requestedPromptVersion,
    isPartial: false,
  });

  const aiPort =
    options.aiPort ?? createAiPort({ adapter: new FakeAiAdapter(), db });
  const reusable =
    allowReuse && aiPort.aiEnabled
      ? await findReusableAnalysis(
          { fingerprint: completeFingerprint, requireComplete: true },
          db,
        )
      : null;

  let reusedFrom: AnalysisDetailRecord | null = null;
  if (reusable?.reusable && reusable.analysis.analysisId !== normalizedId) {
    const candidate = await loadAnalysisDetailById(
      reusable.analysis.analysisId,
      db,
    );
    if (candidate && candidate.status === "completed" && !candidate.isPartial) {
      reusedFrom = candidate;
    }
  }

  let outcomeBlocks: AnalysisBlockDraft[];
  let outcomeDoubts: AnalysisDoubtDraft[];
  let outcomeRuleVerdicts: AnalysisRuleVerdict[];
  let outcomeIsPartial: boolean;
  let outcomeLlmModelVersion: string | null;
  let outcomePromptVersion: string | null;

  if (reusedFrom) {
    outcomeBlocks = toBlockDraftsFromDetail(reusedFrom);
    outcomeDoubts = toAnalysisDoubtDraftsFromDetail(reusedFrom);
    outcomeRuleVerdicts = reusedFrom.ruleVerdicts;
    outcomeIsPartial = false;
    outcomeLlmModelVersion = requestedLlmModelVersion;
    outcomePromptVersion = requestedPromptVersion;
  } else {
    const allExtractionIds = [
      ...new Set([
        ...academic.originEditions.map((ed) => ed.extractionId),
        ...academic.destinationEditions.map((ed) => ed.extractionId),
      ]),
    ];
    const fragmentRows = await listFragmentsForExtractions(
      allExtractionIds,
      db,
    );
    const fragments: AnalysisFragmentInput[] = fragmentRows.map((row) => ({
      id: row.id,
      extractionId: row.extractionId,
      field: row.field,
      text: row.text,
      sourceUrl: row.sourceUrl,
    }));

    const vectorsByEditionId = await loadStoredVectorsForEditions(
      [
        ...fingerprintIds.originCourseEditionIds,
        ...fingerprintIds.destinationCourseEditionIds,
      ],
      similarityModelVersion,
      db,
    );

    const computed = await computeDestinationAnalysis({
      aiPort,
      originEditions: academic.originEditions,
      destinationEditions: academic.destinationEditions,
      fragments,
      rules: academic.rules,
      asOf,
      scope: academic.scope,
      mobilityPeriod: context.period,
      studentLanguages: context.languages,
      accreditedLanguages: options.accreditedLanguages,
      referenceLoad: options.referenceLoad,
      creditConversions: options.creditConversions,
      conditions: options.conditions,
      topK: options.topK ?? DEFAULT_ANALYSIS_TOP_K,
      vectorsByEditionId,
      similarityModelVersion,
      llmModelVersion: requestedLlmModelVersion,
      promptVersion: requestedPromptVersion,
    });

    outcomeBlocks = computed.blocks;
    outcomeDoubts = computed.doubts;
    outcomeRuleVerdicts = computed.ruleVerdicts;
    outcomeIsPartial = computed.isPartial;
    outcomeLlmModelVersion = computed.llmModelVersion;
    outcomePromptVersion = computed.promptVersion;
  }

  const finalResult = await db.transaction(async (tx) => {
    if (!(await lockAccountForWrite(tx, existing.userId)))
      throw new AnalysisContextMissingError(existing.contextId);
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`ea.engine.analysis:${normalizedId}`}))`,
    );

    const [current] = await tx
      .select()
      .from(analysis)
      .where(eq(analysis.id, normalizedId))
      .limit(1);
    if (!current) {
      throw new AnalysisNotFoundError(normalizedId);
    }
    if (current.status === "completed" || current.status === "needs_review") {
      return {
        analysis: await hydrateStoredAnalysis(current, tx),
        alreadyCompleted: true,
      };
    }

    const replacements = await lockAndCheckAnalysisEditions(academic, tx);
    const ruleReplacements = await lockAndFindRuleReplacements(
      fingerprintIds.ruleVersionIds,
      () => ruleReviewDay(asOf, options.now),
      tx,
    );
    if (
      reusedFrom &&
      (replacements.length ||
        ruleReplacements.length ||
        (await getAnalysisMemory(reusedFrom.id, tx))?.reviewStatus !==
          "current")
    )
      return null;

    await persistAnalysisArtifacts(
      tx,
      normalizedId,
      outcomeBlocks,
      outcomeDoubts,
    );

    const [updated] = await tx
      .update(analysis)
      .set({
        status: "completed",
        isPartial: outcomeIsPartial,
        llmModelVersion: outcomeLlmModelVersion,
        promptVersion: outcomePromptVersion,
        ruleVerdicts: outcomeRuleVerdicts,
        completedAt: now,
      })
      .where(eq(analysis.id, normalizedId))
      .returning();

    if (!updated) {
      throw new Error("engine.analysis completion update returned no row");
    }

    const existingMemory = await getAnalysisMemory(normalizedId, tx);
    if (!existingMemory) {
      const registered = await registerAnalysisMemory(
        {
          analysisId: normalizedId,
          evaluationDigest,
          originInstitutionId: existing.originInstitutionId,
          destinationInstitutionId: existing.destinationInstitutionId,
          academicYear: academic.academicYear,
          period: context.period,
          ...fingerprintIds,
          similarityModelVersion,
          llmModelVersion: outcomeLlmModelVersion,
          promptVersion: outcomePromptVersion,
          isPartial: outcomeIsPartial,
          actorUserId: existing.userId,
        },
        tx,
      );
      if (!registered.ok) throw new Error("Cannot register analysis memory");
    }
    // Keep the result and citations against the versions actually evaluated.
    // Publication may have committed before these dependencies were visible.
    for (const replacement of replacements) {
      await markCourseEditionSuperseded(replacement, tx, normalizedId);
    }
    for (const replacement of ruleReplacements) {
      await markRuleVersionPublished(replacement, tx, normalizedId);
    }

    const totalClaims = outcomeBlocks.reduce(
      (sum, b) => sum + b.claims.length,
      0,
    );
    const totalDoubts =
      outcomeDoubts.length +
      outcomeBlocks.reduce((sum, b) => sum + b.doubts.length, 0);

    await recordAuditEvent(
      {
        actorUserId: existing.userId,
        action: "engine.analysis_completed",
        subjectType: "analysis",
        subjectId: normalizedId,
        metadata: {
          isPartial: outcomeIsPartial,
          reusedFromMemory: reusedFrom !== null,
          blocksCount: outcomeBlocks.length,
          claimsCount: totalClaims,
          doubtsCount: totalDoubts,
        },
      },
      tx,
    );

    return {
      analysis: await hydrateStoredAnalysis(updated, tx),
      alreadyCompleted: false,
    };
  });

  // A stale hit has not produced a new analysis. Release all locks before
  // reading fresh inputs and computing once without another memory lookup.
  if (!finalResult) {
    return finishAnalysisAttempt(
      existing,
      normalizedId,
      db,
      options.now ?? new Date(),
      options,
      false,
    );
  }
  return {
    analysis: finalResult.analysis,
    reused: reusedFrom !== null && !finalResult.alreadyCompleted,
    alreadyCompleted: finalResult.alreadyCompleted,
  };
}

/**
 * A successor published in advance can take effect without another write.
 * Reconcile only the dependencies of authorized results, never a user's
 * current, potentially different programme. The system records discovery
 * of the change, without attributing publication to the student.
 */
async function reconcileEffectiveRules(
  rows: (typeof analysis.$inferSelect)[],
  now: Date,
  executor: Executor,
) {
  const dependencies = await listUnreplacedRuleDependencies(
    rows.filter((row) => row.status === "completed").map((row) => row.id),
    executor,
  );
  if (!dependencies.length) return;
  const replacements = await listEffectiveRuleReplacements(
    dependencies.map((d) => d.ruleId),
    now.toISOString().slice(0, 10),
    executor,
  );
  const byRule = new Map(replacements.map((r) => [r.previousRuleId, r]));
  for (const { ruleId, analysisId } of dependencies) {
    const change = byRule.get(ruleId);
    if (change) await markRuleVersionPublished(change, executor, analysisId);
  }
}

/**
 * Reads a single destination analysis after authorizing `student.analysis.manage`
 * against a `UserResource` built strictly from the PostgreSQL row.
 * Denies nonexistent or foreign `analysisId` with `forbidden` without leaking existence.
 */
export async function getDestinationAnalysis(
  actor: Actor,
  analysisId: string,
  now: Date = new Date(),
  executor: Executor = getDb(),
): Promise<GetAnalysisResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  const parsedId = analysisIdSchema.safeParse(analysisId);
  if (!parsedId.success) {
    return { ok: false, error: "invalid" };
  }

  const [row] = await executor
    .select()
    .from(analysis)
    .where(eq(analysis.id, parsedId.data))
    .limit(1);

  if (!row) {
    return { ok: false, error: "forbidden" };
  }

  const decision = authorize(
    actor,
    "student.analysis.manage",
    resourceFromAnalysisRow(row),
    now,
  );
  if (!decision.allowed) {
    return { ok: false, error: decision.reason };
  }

  await reconcileEffectiveRules([row], now, executor);
  const [hydrated, memoryRecord, dependencies] = await Promise.all([
    hydrateAnalysisDetail(row, executor),
    getAnalysisReviewSnapshot(row.id, executor),
    listAnalysisDependencies(row.id, executor),
  ]);
  const detail = {
    ...hydrated,
    inputEditionIds: dependencies
      .filter((d) => d.dependencyKind === "course_edition")
      .map((d) => d.dependencyId),
    changes: (memoryRecord?.events ?? []).map((e) => ({
      kind: e.triggerKind,
      previousVersionId: e.previousVersionId,
      newVersionId: e.newVersionId,
      at: e.createdAt,
    })),
  };
  if (memoryRecord?.reviewStatus === "needs_review") {
    return {
      ok: true,
      analysis: {
        ...detail,
        status: "needs_review",
        reviewMarkedAt: memoryRecord.markedForReviewAt,
      },
    };
  }

  return { ok: true, analysis: detail };
}

/**
 * Lists the authenticated student's own destination analyses ordered by most
 * recent first. Authorizes `student.analysis.manage` against every row read
 * from PostgreSQL.
 */
export async function listDestinationAnalyses(
  actor: Actor,
  target: { ownerUserId?: string } = {},
  now: Date = new Date(),
  executor: Executor = getDb(),
): Promise<ListAnalysesResult> {
  if (actor.kind !== "user") {
    return { ok: false, error: "unauthenticated" };
  }
  if (target.ownerUserId !== undefined && target.ownerUserId !== actor.userId) {
    const decision = authorize(
      actor,
      "student.analysis.manage",
      { kind: "user", ownerUserId: target.ownerUserId, institutionId: null },
      now,
    );
    return {
      ok: false,
      error: decision.allowed ? "forbidden" : decision.reason,
    };
  }

  const rows = await executor
    .select()
    .from(analysis)
    .where(eq(analysis.userId, actor.userId))
    .orderBy(desc(analysis.createdAt), desc(analysis.id));

  if (rows.length === 0) {
    const canManageGlobal = authorize(
      actor,
      "student.analysis.manage",
      { kind: "user", ownerUserId: actor.userId, institutionId: null },
      now,
    ).allowed;
    const canManageScoped =
      canManageGlobal ||
      actor.memberships.some(
        (m) =>
          m.role === "student" &&
          m.scopeType === "institution" &&
          m.scopeId !== null &&
          authorize(
            actor,
            "student.analysis.manage",
            {
              kind: "user",
              ownerUserId: actor.userId,
              institutionId: m.scopeId,
            },
            now,
          ).allowed,
      );
    if (!canManageScoped) {
      return { ok: false, error: "forbidden" };
    }
    return { ok: true, analyses: [] };
  }

  const authorizedRows: (typeof analysis.$inferSelect)[] = [];
  for (const row of rows) {
    const decision = authorize(
      actor,
      "student.analysis.manage",
      resourceFromAnalysisRow(row),
      now,
    );
    if (!decision.allowed) {
      return { ok: false, error: decision.reason };
    }
    authorizedRows.push(row);
  }

  await reconcileEffectiveRules(authorizedRows, now, executor);
  const details = await Promise.all(
    authorizedRows.map(async (row) => {
      const [detail, memoryRecord] = await Promise.all([
        hydrateAnalysisDetail(row, executor),
        getAnalysisMemory(row.id, executor),
      ]);
      if (memoryRecord?.reviewStatus === "needs_review") {
        return {
          ...detail,
          status: "needs_review" as const,
          reviewMarkedAt: memoryRecord.markedForReviewAt,
        };
      }
      return detail;
    }),
  );
  return { ok: true, analyses: details };
}
