import {
  listCurrentAnalysisEditions,
  listEditionSnapshotsByIds,
} from "@ea/catalog";
import { getDestinationAnalysis } from "@ea/engine";
import type { Actor } from "@ea/identity";
import { listInstitutionsByIds } from "@ea/institutions";
import {
  getStudentContext,
  listProposalDrafts,
  type ProposalAttribution,
  type ProposalBlock,
  saveProposalDraft,
  studentContextHolds,
} from "@ea/mobility";
import { listFragmentsByIds } from "@ea/sources";
import { createTranslator } from "next-intl";
import messages from "../../../../messages/es.json";
import { stillHolds } from "../_home/course-result";
import { editionsInUse, getOriginSelection } from "../_home/origin-selection";
import { planAddBlocks } from "./add-block";
import { attributeProposal } from "./honest-status-service";
import { buildProposalSeed } from "./proposal-seed";

/**
 * «Añadir a mi propuesta» (M6-05): adds one block of the student's own
 * analysis, whole, to their draft for that destination, creating the draft if
 * there is none. Every read and the save go through the owning modules, which
 * authorise the actor. The draft only changes if it is still at the revision
 * the student was looking at (`expectedRevision`), and a saved version is
 * never created here: the student decides when to save one.
 */

export type AddBlockInput = {
  analysisId: string;
  blockId: string;
  /** More blocks of the same analysis, saved together or not at all. */
  alsoBlockIds: string[];
  /** Revision of the draft the student saw; absent when there was none. */
  expectedRevision: number | null;
  /** Which draft that was: another one of the same destination may be at the
   * same revision. Always with it, and absent when there was none. */
  expectedDraftId: string | null;
  /** Blocks the student agreed to replace after an overlap warning. */
  replaceBlockIds: string[];
};

export type AddBlockResult =
  | {
      ok: true;
      outcome: "added" | "already_included";
      draftId: string;
      revision: number;
      created: boolean;
      replaced: string[];
    }
  | { ok: false; error: "unauthenticated" | "forbidden" | "mfa_required" }
  | {
      ok: false;
      error: "invalid" | "not_ready" | "context_required" | "too_large";
    }
  | { ok: false; error: "conflict"; currentRevision: number }
  | {
      ok: false;
      error: "overlap";
      currentRevision: number;
      overlaps: { blockId: string; origin: string[]; destination: string[] }[];
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isIdList = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= 50 &&
  value.every((id) => typeof id === "string" && id.length <= 100);

/**
 * Strict reading of the request body: nothing else is accepted. «conflict» is
 * a page opened before `expectedDraftId` existed: it cannot say which draft it
 * saw, but it knows how to refresh with that answer.
 */
export function parseAddBlockInput(
  body: unknown,
): AddBlockInput | "conflict" | null {
  if (typeof body !== "object" || body === null || Array.isArray(body))
    return null;
  const allowed = new Set([
    "analysisId",
    "blockId",
    "alsoBlockIds",
    "expectedRevision",
    "expectedDraftId",
    "replaceBlockIds",
  ]);
  if (Object.keys(body).some((key) => !allowed.has(key))) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.analysisId !== "string" || !UUID.test(b.analysisId)) return null;
  if (
    typeof b.blockId !== "string" ||
    b.blockId.length === 0 ||
    b.blockId.length > 100
  )
    return null;
  const revision = b.expectedRevision ?? null;
  if (
    revision !== null &&
    (typeof revision !== "number" ||
      !Number.isInteger(revision) ||
      revision < 1)
  )
    return null;
  const draftId = b.expectedDraftId ?? null;
  if (draftId !== null && (typeof draftId !== "string" || !UUID.test(draftId)))
    return null;
  const replace = b.replaceBlockIds ?? [];
  const also = b.alsoBlockIds ?? [];
  if (!isIdList(replace) || !isIdList(also)) return null;
  // A revision says nothing without the draft it belongs to.
  if (revision !== null && !("expectedDraftId" in b)) return "conflict";
  if ((draftId === null) !== (revision === null)) return null;
  return {
    analysisId: b.analysisId,
    blockId: b.blockId,
    alsoBlockIds: also,
    expectedRevision: revision as number | null,
    expectedDraftId: draftId,
    replaceBlockIds: replace,
  };
}

/** Undoes the save: the analysis stopped being of today meanwhile. */
class StaleAnalysis extends Error {}

const titles = (block: ProposalBlock) => ({
  origin: block.originItems.map((i) => i.title),
  destination: block.destinationItems.map((i) => i.title),
});

export async function addAnalysisBlockToDraft(
  actor: Actor,
  input: AddBlockInput,
  now: Date = new Date(),
): Promise<AddBlockResult> {
  if (actor.kind !== "user") return { ok: false, error: "unauthenticated" };

  const [contextResult, analysisResult, draftsResult] = await Promise.all([
    getStudentContext(actor),
    getDestinationAnalysis(actor, input.analysisId, now),
    listProposalDrafts(actor),
  ]);
  if (!analysisResult.ok) return { ok: false, error: analysisResult.error };
  if (!contextResult.ok) return { ok: false, error: contextResult.error };
  if (!draftsResult.ok) return { ok: false, error: draftsResult.error };
  const context = contextResult.context;
  if (!context) return { ok: false, error: "context_required" };

  const analysis = analysisResult.analysis;
  // Only a finished analysis of the current context: a guide that changed
  // since (needs_review) has to be reviewed in the engine first.
  if (
    analysis.status !== "completed" ||
    analysis.originInstitutionId !== context.institutionId
  )
    return { ok: false, error: "not_ready" };
  const wanted = [...new Set([input.blockId, ...input.alsoBlockIds])];
  const sources = wanted.flatMap(
    (id) => analysis.blocks.find((b) => b.id === id) ?? [],
  );
  if (sources.length !== wanted.length) return { ok: false, error: "invalid" };

  // Nor an analysis older than the selection, or of guides no longer in use.
  const editionIds = sources.flatMap((b) => [
    ...b.originCourseEditionIds,
    ...b.destinationCourseEditionIds,
  ]);
  const [selection, destinationEditions] = await Promise.all([
    getOriginSelection(context),
    listCurrentAnalysisEditions({
      institutionId: analysis.destinationInstitutionId,
    }),
  ]);
  const inUse = editionsInUse(context, selection.selected, destinationEditions);
  if (!stillHolds(analysis, context, editionIds, inUse))
    return { ok: false, error: "not_ready" };

  const [editions, fragments] = await Promise.all([
    listEditionSnapshotsByIds(editionIds),
    listFragmentsByIds(
      sources.flatMap((b) => b.claims.map((c) => c.fragmentId)),
    ),
  ]);
  // Same mapping as a draft created from the analysis: exact editions,
  // honest status, rule references and only quotes with a public source.
  const seed = buildProposalSeed(
    { ...analysis, blocks: sources, doubts: [] },
    editions,
    fragments,
  );
  // Without an evaluation there is nothing to propose yet (canvas InicioV2).
  if (
    seed.blocks.length !== wanted.length ||
    seed.blocks.some((b) => b.status === "sin_evaluar")
  )
    return { ok: false, error: "not_ready" };

  const draft =
    draftsResult.drafts.find(
      (d) => d.destinationInstitutionId === analysis.destinationInstitutionId,
    ) ?? null;
  if (
    (draft?.revision ?? null) !== input.expectedRevision ||
    (draft?.id ?? null) !== input.expectedDraftId
  )
    return {
      ok: false,
      error: "conflict",
      currentRevision: draft?.revision ?? 0,
    };

  const plan = planAddBlocks(draft, seed, input.replaceBlockIds);
  if (plan.kind === "already_included" && draft)
    return {
      ok: true,
      outcome: "already_included",
      draftId: draft.id,
      revision: draft.revision,
      created: false,
      replaced: [],
    };
  if (plan.kind === "overlap")
    return {
      ok: false,
      error: "overlap",
      currentRevision: draft?.revision ?? 0,
      overlaps: plan.overlaps.map((b) => ({ blockId: b.id, ...titles(b) })),
    };
  if (plan.kind !== "apply") return { ok: false, error: "invalid" };

  // Read again in the transaction that writes: the selection, a guide or a
  // rule may have changed since the checks above.
  const attribute: ProposalAttribution = async (tx, ...rest) => {
    if (!(await studentContextHolds(tx, context))) throw new StaleAnalysis();
    const blocks = await attributeProposal(tx, ...rest);
    if (blocks.some((b) => wanted.includes(b.id) && !b.analysisId))
      throw new StaleAnalysis();
    return blocks;
  };
  let saved: Awaited<ReturnType<typeof saveProposalDraft>>;
  try {
    if (draft) {
      saved = await saveProposalDraft(
        actor,
        {
          academicYear: draft.academicYear,
          period: draft.period,
          title: draft.title,
          expectedRevision: draft.revision,
          blocks: plan.blocks,
          doubts: plan.doubts,
        },
        // Without `now`: the change is dated when it is written.
        { draftId: draft.id, attribute },
      );
    } else {
      const [destination] = await listInstitutionsByIds([
        analysis.destinationInstitutionId,
      ]);
      const t = createTranslator({
        locale: "es",
        messages,
        namespace: "StudentProposals",
      });
      saved = await saveProposalDraft(
        actor,
        {
          destinationInstitutionId: analysis.destinationInstitutionId,
          academicYear: context.academicYear,
          period: context.period,
          title: t("defaultTitle", { destination: destination?.name ?? "" }),
          blocks: plan.blocks,
          doubts: plan.doubts,
        },
        { now, attribute },
      );
    }
  } catch (error) {
    if (error instanceof StaleAnalysis)
      return { ok: false, error: "not_ready" };
    throw error;
  }

  if (!saved.ok) {
    if (saved.error === "conflict")
      return {
        ok: false,
        error: "conflict",
        currentRevision: saved.currentRevision,
      };
    if (saved.error === "reference") return { ok: false, error: "not_ready" };
    return { ok: false, error: saved.error };
  }
  return {
    ok: true,
    outcome: "added",
    draftId: saved.draft.id,
    revision: saved.draft.revision,
    created: saved.created,
    replaced: plan.replaced,
  };
}
