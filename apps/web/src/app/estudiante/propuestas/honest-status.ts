import type { AnalysisDetailRecord } from "@ea/engine";
import type { ProposalBlock, ProposalBlockItem } from "@ea/mobility";
import { outdatedBlocks } from "../plan/_plan/plan";
import { blockEvidence, type SeedFragment } from "./proposal-seed";

type Analysis = Pick<
  AnalysisDetailRecord,
  | "id"
  | "userId"
  | "originInstitutionId"
  | "destinationInstitutionId"
  | "status"
  | "isPartial"
> & {
  blocks: readonly Pick<
    AnalysisDetailRecord["blocks"][number],
    | "id"
    | "status"
    | "originCourseEditionIds"
    | "destinationCourseEditionIds"
    | "claims"
    | "ruleVerdicts"
  >[];
};

// The HTTP API has never required clients to supply a valid verdict. Ignore
// that field before schema validation. Only the server can upgrade the status.
export function studentDraftInput(body: unknown): unknown {
  if (
    !body ||
    typeof body !== "object" ||
    !("blocks" in body) ||
    !Array.isArray(body.blocks)
  )
    return body;
  return {
    ...body,
    blocks: body.blocks.map((block: unknown) =>
      block && typeof block === "object" && !Array.isArray(block)
        ? { ...block, status: "sin_evaluar" }
        : block,
    ),
  };
}

function normalizeUuid(id: string): string {
  return id.trim().toLowerCase();
}

function matchesEditions(
  items: readonly ProposalBlockItem[],
  editionIds: readonly string[],
): boolean {
  const remainingIds = new Set(editionIds.map(normalizeUuid));
  return (
    items.length === editionIds.length &&
    remainingIds.size === editionIds.length &&
    items.every(
      ({ editionId }) =>
        editionId !== null && remainingIds.delete(normalizeUuid(editionId)),
    )
  );
}

/**
 * Rewrites draft statuses using analyses indexed by canonical UUID. Only a
 * completed one can give a block its status. One that needs review since still
 * says where a block comes from, but only if the draft already held that block
 * with the same analysis and editions: a request alone never proves it. The
 * quotes and rules of such a block are those of its analysis too, taken from
 * `fragments`. Whether its status still holds today is a different question
 * (`stillHolds`).
 */
export function attributedBlocks(
  blocks: readonly ProposalBlock[],
  analyses: ReadonlyMap<string, Analysis>,
  fragments: ReadonlyMap<string, SeedFragment>,
  scope: {
    userId: string;
    originInstitutionId: string;
    destinationInstitutionId: string;
  },
  stored: readonly ProposalBlock[] = [],
): ProposalBlock[] {
  return blocks.map((block) => {
    const analysisId = block.analysisId && normalizeUuid(block.analysisId);
    const analysis = analysisId ? analyses.get(analysisId) : undefined;
    if (
      analysis &&
      normalizeUuid(analysis.id) === analysisId &&
      (analysis.status === "completed" || analysis.status === "needs_review") &&
      analysis.userId === scope.userId &&
      normalizeUuid(analysis.originInstitutionId) ===
        normalizeUuid(scope.originInstitutionId) &&
      normalizeUuid(analysis.destinationInstitutionId) ===
        normalizeUuid(scope.destinationInstitutionId)
    ) {
      const blockId = normalizeUuid(block.id);
      const [source, ...duplicates] = analysis.blocks.filter(
        ({ id }) => normalizeUuid(id) === blockId,
      );
      const matches = ({ originItems, destinationItems }: ProposalBlock) =>
        source !== undefined &&
        matchesEditions(originItems, source.originCourseEditionIds) &&
        matchesEditions(destinationItems, source.destinationCourseEditionIds);
      const held = stored.some(
        (before) =>
          normalizeUuid(before.id) === blockId &&
          before.analysisId !== null &&
          normalizeUuid(before.analysisId) === analysisId &&
          matches(before),
      );
      if (
        source &&
        duplicates.length === 0 &&
        matches(block) &&
        (analysis.status === "completed" || held)
      ) {
        return {
          ...block,
          ...blockEvidence(source, fragments),
          status: analysis.isPartial ? "sin_evaluar" : source.status,
        };
      }
    }

    return { ...block, status: "sin_evaluar", analysisId: null };
  });
}

/** What the blocks can say today: one whose evaluation no longer holds, by the
 * same rule as the table of the proposal, counts as not evaluated. */
export function blocksToday(
  blocks: readonly ProposalBlock[],
  now: Parameters<typeof outdatedBlocks>[1],
): ProposalBlock[] {
  const outdated = new Set(outdatedBlocks(blocks, now));
  return blocks.map((block) =>
    outdated.has(block.id) ? { ...block, status: "sin_evaluar" } : block,
  );
}
