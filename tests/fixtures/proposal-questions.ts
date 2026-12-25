import {
  type Actor,
  authorize,
  type UserResource,
} from "../../packages/base/identity/src/authorization.ts";
import {
  PROPOSAL_RECOMMENDATION_NOTICE,
  PROPOSAL_UNOFFICIAL_MARK,
  type ProposalBlock,
  type ProposalBlockItem,
  type ProposalCitation,
  type ProposalDoubt,
} from "../../packages/core/mobility/src/proposal-types.ts";

type Subject = Pick<ProposalBlockItem, "editionId" | "code" | "title"> & {
  editionId: string;
};
type Block = Pick<ProposalBlock, "id" | "notes"> & {
  origin: Subject;
  destination: Subject;
  justification: string;
  citations: Pick<ProposalCitation, "quote" | "sourceUrl" | "capturedAt">[];
};

export type Proposal = {
  resource: UserResource;
  versionId: string;
  previousVersionIds?: readonly string[];
  block: Block;
  doubts: (ProposalDoubt & { editionId: string })[];
};

type Selection = {
  ownerUserId: string;
  versionId: string;
  ids: readonly string[];
  revoked: boolean;
};

function canManage(actor: Actor, proposal: Proposal) {
  return authorize(actor, "student.proposals.manage", proposal.resource)
    .allowed;
}

function subject({ editionId, code, title }: Subject) {
  return { editionId, code, title };
}

export function projectPdf(
  actor: Actor,
  proposal: Proposal,
  selection?: Selection,
) {
  if (!canManage(actor, proposal)) return null;
  const { block, resource, versionId } = proposal;
  const selected = new Set(
    selection &&
      selection.revoked === false &&
      selection.ownerUserId === resource.ownerUserId &&
      selection.versionId === versionId
      ? selection.ids
      : [],
  );
  return {
    unofficialMark: PROPOSAL_UNOFFICIAL_MARK,
    notice: PROPOSAL_RECOMMENDATION_NOTICE,
    origin: subject(block.origin),
    destination: subject(block.destination),
    justification: block.justification,
    citations: block.citations.map(({ quote, sourceUrl, capturedAt }) => ({
      quote,
      sourceUrl,
      capturedAt,
    })),
    doubts: proposal.doubts
      .filter((doubt) => !doubt.resolved && selected.has(doubt.id))
      .map(({ text, editionId, sourceUrl }) => ({
        text,
        editionId,
        sourceUrl,
      })),
  };
}

export function substitute(
  actor: Actor,
  proposal: Proposal,
  replacement: Block,
  versionId: string,
): Proposal | null {
  if (!canManage(actor, proposal)) return null;
  const previousVersionIds = [
    ...(proposal.previousVersionIds ?? []),
    proposal.versionId,
  ];
  if (!versionId.trim() || previousVersionIds.includes(versionId)) return null;
  return structuredClone({
    resource: proposal.resource,
    versionId,
    previousVersionIds,
    block: replacement,
    doubts: proposal.doubts,
  });
}

export function decidePrevious(
  actor: Actor,
  draft: Proposal,
  id: string,
  decision: "keep" | "remove",
): Proposal | null {
  if (!canManage(actor, draft)) return null;
  const previous = draft.doubts.find((doubt) => doubt.id === id);
  if (!previous || previous.editionId === draft.block.destination.editionId)
    return null;
  const next = structuredClone(draft);
  if (decision === "remove")
    next.doubts = next.doubts.filter((doubt) => doubt.id !== id);
  return next;
}
