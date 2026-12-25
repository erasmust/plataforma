import { listEditionSnapshotsByIds } from "@ea/catalog";
import { getDestinationAnalysis } from "@ea/engine";
import type { Actor } from "@ea/identity";
import { listInstitutionsByIds } from "@ea/institutions";
import {
  getStudentContext,
  listProposalDrafts,
  type ProposalBlock,
  saveProposalDraft,
} from "@ea/mobility";
import { listFragmentsByIds } from "@ea/sources";
import { createTranslator } from "next-intl";
import messages from "../../../../messages/es.json";
import { planAddBlock } from "./add-block";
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
  /** Revision of the draft the student saw; absent when there was none. */
  expectedRevision: number | null;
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
  | { ok: false; error: "invalid" | "not_ready" | "context_required" }
  | { ok: false; error: "conflict"; currentRevision: number }
  | {
      ok: false;
      error: "overlap";
      currentRevision: number;
      overlaps: { blockId: string; origin: string[]; destination: string[] }[];
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Strict reading of the request body: nothing else is accepted. */
export function parseAddBlockInput(body: unknown): AddBlockInput | null {
  if (typeof body !== "object" || body === null || Array.isArray(body))
    return null;
  const allowed = new Set([
    "analysisId",
    "blockId",
    "expectedRevision",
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
  const replace = b.replaceBlockIds ?? [];
  if (
    !Array.isArray(replace) ||
    replace.length > 50 ||
    replace.some((id) => typeof id !== "string" || id.length > 100)
  )
    return null;
  return {
    analysisId: b.analysisId,
    blockId: b.blockId,
    expectedRevision: revision as number | null,
    replaceBlockIds: replace as string[],
  };
}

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
  const source = analysis.blocks.find((b) => b.id === input.blockId);
  if (!source) return { ok: false, error: "invalid" };

  const [editions, fragments] = await Promise.all([
    listEditionSnapshotsByIds([
      ...source.originCourseEditionIds,
      ...source.destinationCourseEditionIds,
    ]),
    listFragmentsByIds(source.claims.map((c) => c.fragmentId)),
  ]);
  // Same mapping as a draft created from the analysis: exact editions,
  // honest status, rule references and only quotes with a public source.
  const seed = buildProposalSeed(
    { ...analysis, blocks: [source], doubts: [] },
    editions,
    fragments,
  );
  const block = seed.blocks[0];
  // Without an evaluation there is nothing to propose yet (canvas InicioV2).
  if (!block || block.status === "sin_evaluar")
    return { ok: false, error: "not_ready" };

  const draft =
    draftsResult.drafts.find(
      (d) => d.destinationInstitutionId === analysis.destinationInstitutionId,
    ) ?? null;
  if ((draft?.revision ?? null) !== input.expectedRevision)
    return {
      ok: false,
      error: "conflict",
      currentRevision: draft?.revision ?? 0,
    };

  const plan = planAddBlock(
    draft,
    { block, doubts: seed.doubts },
    input.replaceBlockIds,
  );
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

  let saved: Awaited<ReturnType<typeof saveProposalDraft>>;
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
      { draftId: draft.id, now, attribute: attributeProposal },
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
      { now, attribute: attributeProposal },
    );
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
