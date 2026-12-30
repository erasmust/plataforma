import type { Actor } from "@ea/identity";
import { listProposalDrafts, type ProposalBlock } from "@ea/mobility";
import type { StudentHome } from "../_home/types";

type Course = { courseId: string; editionId: string | null };
type Item = Pick<
  ProposalBlock["originItems"][number],
  "courseId" | "editionId"
>;
type Blocks = readonly { originItems: readonly Item[] }[];

/**
 * The courses that a draft covers today. As in «Tu semestre» and in
 * «Comprobaciones», a course counts only with the guide in use: joined with
 * another edition it is in the draft, but its credits go apart.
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

/** Chosen courses that are in the draft and do not count, by why. */
export type JoinedApart = {
  /** With a guide that is no longer the one in use. */
  changed: string[];
  /** Without a guide of their own today, so there is nothing to compare. */
  noGuide: string[];
  /** Nobody wrote down which guide they were joined with. */
  noEdition: string[];
  /** Some union does not even say of which course it is. */
  noCourse: boolean;
};

export function joinedApart(
  courses: readonly Course[],
  blocks: Blocks,
  /** Every course in the draft, also those known by their edition. */
  inDraft: readonly string[],
): JoinedApart {
  const covered = new Set(coveredToday(courses, blocks));
  const items = blocks.flatMap((b) => b.originItems);
  const apart = courses.filter(
    (c) => inDraft.includes(c.courseId) && !covered.has(c.courseId),
  );
  const withoutEdition = new Set(
    items.filter((i) => !i.editionId).map((i) => i.courseId),
  );
  const is = (of: (c: Course) => boolean) =>
    apart.filter(of).map((c) => c.courseId);
  const unwritten = (c: Course) => withoutEdition.has(c.courseId);
  return {
    noEdition: is(unwritten),
    noGuide: is((c) => !unwritten(c) && c.editionId === null),
    changed: is((c) => !unwritten(c) && c.editionId !== null),
    noCourse: withoutEdition.has(null),
  };
}

/** The home with its proposal counted that way, and what goes apart. */
export async function withDraftToday(
  actor: Actor,
  home: StudentHome,
): Promise<{ home: StudentHome; joined?: JoinedApart }> {
  const { proposal, origin } = home;
  if (!proposal || !origin) return { home };
  const found = await listProposalDrafts(actor);
  const draft = found.ok
    ? found.drafts.find((d) => d.id === proposal.draftId)
    : undefined;
  if (!draft) return { home };
  return {
    home: {
      ...home,
      proposal: {
        ...proposal,
        courseIds: coveredToday(origin.courses, draft.blocks),
      },
    },
    joined: joinedApart(origin.courses, draft.blocks, proposal.courseIds),
  };
}
