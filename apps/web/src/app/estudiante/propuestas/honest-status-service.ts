import { listCurrentAnalysisEditions } from "@ea/catalog";
import {
  type AnalysisDetailRecord,
  getDestinationAnalysis,
  listDestinationAnalyses,
} from "@ea/engine";
import {
  getStudentContextForAction,
  type ProposalAttribution,
} from "@ea/mobility";
import { listFragmentsByIds } from "@ea/sources";
import {
  currentOriginEditions,
  editionsInUse,
} from "../_home/origin-selection";
import { attributedBlocks, blocksToday } from "./honest-status";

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
  const blockIds = new Set(blocks.map(({ id }) => id.toLowerCase()));
  const fragments = await listFragmentsByIds(
    [...analyses.values()].flatMap((analysis) =>
      analysis.blocks
        .filter(({ id }) => blockIds.has(id))
        .flatMap(({ claims }) => claims.map((claim) => claim.fragmentId)),
    ),
    tx,
  );
  return attributedBlocks(
    blocks,
    analyses,
    new Map(fragments.map((fragment) => [fragment.id, fragment])),
    scope,
    stored,
  );
};

/**
 * For a new version, which is frozen as it is today: a block whose evaluation
 * no longer holds, by the same rule as the table of the proposal, is saved as
 * not evaluated. It keeps the analysis it came from, and so does the draft.
 */
export const attributeNewVersion: ProposalAttribution = async (
  tx,
  actor,
  scope,
  blocks,
  now,
  stored,
) => {
  const attributed = await attributeProposal(
    tx,
    actor,
    scope,
    blocks,
    now,
    stored,
  );
  // The transaction already holds the context. Read the analyses last: one
  // that still holds then was made with these guides of both sides.
  const result = await getStudentContextForAction(
    actor,
    "student.context.manage",
    {},
    now,
    tx,
  );
  const selection = result.ok ? result.context : null;
  const origin = selection
    ? (await currentOriginEditions(selection, tx)).selected
    : [];
  const destination = await listCurrentAnalysisEditions(
    { institutionId: scope.destinationInstitutionId },
    tx,
  );
  const analyses = await listDestinationAnalyses(actor, {}, now, tx);
  return blocksToday(attributed, {
    analyses: analyses.ok ? analyses.analyses : [],
    selection,
    inUse: selection
      ? editionsInUse(selection, origin, destination)
      : new Set(),
  });
};
