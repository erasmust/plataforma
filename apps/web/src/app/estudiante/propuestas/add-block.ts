import type { ProposalBlock, ProposalDoubt } from "@ea/mobility";

/**
 * «Añadir a mi propuesta» (M6-05): what adding one analysis block to a draft
 * does, decided without touching the database.
 *
 * - The same block (same id, or same analysis and the same courses on both
 *   sides) is never added twice.
 * - A course already covered by another block of the draft, on either side,
 *   would be counted twice: the student is asked first, and only the blocks
 *   they agreed to replace are removed, with their own doubts.
 * - Doubts of the new block are added once; everything else is kept as is.
 */

export type AddBlockPlan =
  | { kind: "already_included"; blockId: string }
  | { kind: "overlap"; overlaps: ProposalBlock[] }
  | {
      kind: "apply";
      blocks: ProposalBlock[];
      doubts: ProposalDoubt[];
      replaced: string[];
    };

type Item = ProposalBlock["originItems"][number];

/**
 * Every way an item can name its course. Older or hand-made items may lack
 * the course id, so the same course is found by id, by exact edition or, as
 * a last resort, by its code (codes are unique within one side).
 */
function keysOf(item: Item): string[] {
  const keys = [`code:${item.code.trim().toLowerCase()}`];
  if (item.courseId) keys.push(`course:${item.courseId}`);
  if (item.editionId) keys.push(`edition:${item.editionId}`);
  return keys;
}

function overlapping(a: readonly Item[], b: readonly Item[]): boolean {
  const keys = new Set(b.flatMap(keysOf));
  return a.some((item) => keysOf(item).some((key) => keys.has(key)));
}

/** Both sides name exactly the same courses. */
function sameCourses(a: readonly Item[], b: readonly Item[]): boolean {
  return (
    a.length === b.length &&
    a.every((item) => overlapping([item], b)) &&
    b.every((item) => overlapping([item], a))
  );
}

function isSameBlock(existing: ProposalBlock, block: ProposalBlock): boolean {
  if (existing.id === block.id) return true;
  return (
    existing.analysisId !== null &&
    existing.analysisId === block.analysisId &&
    sameCourses(existing.originItems, block.originItems) &&
    sameCourses(existing.destinationItems, block.destinationItems)
  );
}

function sharesACourse(existing: ProposalBlock, block: ProposalBlock): boolean {
  return (
    overlapping(existing.originItems, block.originItems) ||
    overlapping(existing.destinationItems, block.destinationItems)
  );
}

export function planAddBlock(
  draft: {
    blocks: readonly ProposalBlock[];
    doubts: readonly ProposalDoubt[];
  } | null,
  added: { block: ProposalBlock; doubts: readonly ProposalDoubt[] },
  replace: readonly string[] = [],
): AddBlockPlan {
  const blocks = draft?.blocks ?? [];
  const doubts = draft?.doubts ?? [];
  const same = blocks.find((b) => isSameBlock(b, added.block));
  if (same) return { kind: "already_included", blockId: same.id };

  const overlaps = blocks.filter((b) => sharesACourse(b, added.block));
  const agreed = new Set(replace);
  if (overlaps.some((b) => !agreed.has(b.id)))
    return { kind: "overlap", overlaps };

  const removed = new Set(overlaps.map((b) => b.id));
  const kept = doubts.filter(
    (d) => d.blockId === null || !removed.has(d.blockId),
  );
  const known = new Set(kept.map((d) => d.id));
  return {
    kind: "apply",
    blocks: [...blocks.filter((b) => !removed.has(b.id)), added.block],
    doubts: [...kept, ...added.doubts.filter((d) => !known.has(d.id))],
    replaced: [...removed],
  };
}

/**
 * Adds several blocks of one analysis at once: all of them or, if one shares
 * a course with a block the student did not agree to replace, none.
 */
export function planAddBlocks(
  draft: Parameters<typeof planAddBlock>[0],
  added: {
    blocks: readonly ProposalBlock[];
    doubts: readonly ProposalDoubt[];
  },
  replace: readonly string[] = [],
): AddBlockPlan {
  let plan: AddBlockPlan | null = null;
  let current = draft;
  const replaced: string[] = [];
  // Every block in the way is told at once, not one question after another.
  const overlaps = new Map<string, ProposalBlock>();
  for (const [i, block] of added.blocks.entries()) {
    const doubts = added.doubts.filter(
      (d) => d.blockId === block.id || (d.blockId === null && i === 0),
    );
    const next = planAddBlock(current, { block, doubts }, replace);
    if (next.kind === "overlap") {
      for (const b of next.overlaps) overlaps.set(b.id, b);
      continue;
    }
    if (next.kind === "already_included") {
      plan ??= next;
      continue;
    }
    replaced.push(...next.replaced);
    current = next;
    plan = { ...next, replaced: [...replaced] };
  }
  if (overlaps.size > 0 || !plan)
    return { kind: "overlap", overlaps: [...overlaps.values()] };
  return plan;
}
