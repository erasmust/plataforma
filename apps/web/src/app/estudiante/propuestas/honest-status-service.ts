import { listCurrentAnalysisEditions } from "@ea/catalog";
import {
  type AnalysisDetailRecord,
  getDestinationAnalysis,
  listDestinationAnalyses,
} from "@ea/engine";
import type { Actor } from "@ea/identity";
import {
  getStudentContext,
  type ProposalAttribution,
  studentContextHolds,
} from "@ea/mobility";
import { editionsInUse, getOriginSelection } from "../_home/origin-selection";
import { outdatedBlocks } from "../plan/_plan/plan";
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

/**
 * For a new version, which is frozen as it is today: a block whose evaluation
 * no longer holds, by the same rule as the table of the proposal, is saved as
 * not evaluated. It keeps the analysis it came from, and so does the draft.
 */
export async function attributeNewVersion(
  actor: Actor,
): Promise<ProposalAttribution> {
  const result = await getStudentContext(actor);
  const context = result.ok ? result.context : null;
  const origin = context ? (await getOriginSelection(context)).selected : [];
  return async (tx, owner, scope, blocks, now, stored) => {
    const attributed = await attributeProposal(
      tx,
      owner,
      scope,
      blocks,
      now,
      stored,
    );
    // Saved again since it was read: every analysis is older than it.
    const selection =
      context && (await studentContextHolds(tx, context)) ? context : null;
    const analyses = await listDestinationAnalyses(owner, {}, now, tx);
    const destination = await listCurrentAnalysisEditions(
      { institutionId: scope.destinationInstitutionId },
      tx,
    );
    const outdated = new Set(
      outdatedBlocks(attributed, {
        analyses: analyses.ok ? analyses.analyses : [],
        selection,
        inUse: selection
          ? editionsInUse(selection, origin, destination)
          : new Set(),
      }),
    );
    return attributed.map((block) =>
      outdated.has(block.id) ? { ...block, status: "sin_evaluar" } : block,
    );
  };
}
