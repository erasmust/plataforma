import { type AnalysisDetailRecord, getDestinationAnalysis } from "@ea/engine";
import type { ProposalAttribution } from "@ea/mobility";
import { attributedBlocks } from "./honest-status";

// Read each analysis at most once, using the same actor and transaction as
// the save. An inaccessible analysis and a missing one give the same result.
export const attributeProposal: ProposalAttribution = async (
  tx,
  actor,
  scope,
  blocks,
  now,
  stored,
) => {
  const ids = new Set(
    blocks.flatMap(({ analysisId }) =>
      analysisId ? [analysisId.toLowerCase()] : [],
    ),
  );
  const analyses = new Map<string, AnalysisDetailRecord>();
  for (const id of ids) {
    const result = await getDestinationAnalysis(actor, id, now, tx);
    if (result.ok) analyses.set(result.analysis.id, result.analysis);
  }
  return attributedBlocks(blocks, analyses, scope, stored);
};
