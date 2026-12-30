import type { Actor } from "@ea/identity";
import { listProposalDrafts, type ProposalBlock } from "@ea/mobility";
import type { StudentHome } from "../_home/types";

type Course = { courseId: string; editionId: string | null };
type Blocks = readonly {
  originItems: readonly Pick<
    ProposalBlock["originItems"][number],
    "editionId"
  >[];
}[];

/**
 * The courses that a draft covers today. As in «Tu semestre» and in
 * «Comprobaciones», a course counts only with the guide in use: joined with
 * an earlier edition it is still in the draft, but still to be joined.
 */
export function coveredToday(
  courses: readonly Course[],
  blocks: Blocks,
): string[] {
  const joined = new Set(
    blocks.flatMap((b) => b.originItems).map((i) => i.editionId),
  );
  return courses
    .filter((c) => c.editionId !== null && joined.has(c.editionId))
    .map((c) => c.courseId);
}

/**
 * The home with the proposal counted that way, and the chosen courses that
 * are in it with an earlier guide.
 */
export async function withDraftToday(
  actor: Actor,
  home: StudentHome,
): Promise<{ home: StudentHome; outdated: string[] }> {
  const { proposal, origin } = home;
  if (!proposal || !origin) return { home, outdated: [] };
  const found = await listProposalDrafts(actor);
  const draft = found.ok
    ? found.drafts.find((d) => d.id === proposal.draftId)
    : undefined;
  if (!draft) return { home, outdated: [] };
  const courseIds = coveredToday(origin.courses, draft.blocks);
  return {
    home: { ...home, proposal: { ...proposal, courseIds } },
    outdated: origin.courses
      .filter(
        ({ courseId }) =>
          proposal.courseIds.includes(courseId) &&
          !courseIds.includes(courseId),
      )
      .map((c) => c.courseId),
  };
}
