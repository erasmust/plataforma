import type { AnalysisDetailRecord } from "@ea/engine";
import type { ProposalBlock, ProposalBlockItem } from "@ea/mobility";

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
    "id" | "status" | "originCourseEditionIds" | "destinationCourseEditionIds"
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

/** Rewrites draft statuses using completed analyses indexed by canonical UUID. */
export function attributedBlocks(
  blocks: readonly ProposalBlock[],
  analyses: ReadonlyMap<string, Analysis>,
  scope: {
    userId: string;
    originInstitutionId: string;
    destinationInstitutionId: string;
  },
): ProposalBlock[] {
  return blocks.map((block) => {
    const analysisId = block.analysisId && normalizeUuid(block.analysisId);
    const analysis = analysisId ? analyses.get(analysisId) : undefined;
    if (
      analysis &&
      normalizeUuid(analysis.id) === analysisId &&
      analysis.status === "completed" &&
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
      if (
        source &&
        duplicates.length === 0 &&
        matchesEditions(block.originItems, source.originCourseEditionIds) &&
        matchesEditions(
          block.destinationItems,
          source.destinationCourseEditionIds,
        )
      ) {
        return {
          ...block,
          status: analysis.isPartial ? "sin_evaluar" : source.status,
        };
      }
    }

    return { ...block, status: "sin_evaluar", analysisId: null };
  });
}
