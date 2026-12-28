import type { AnalysisDetailRecord } from "@ea/engine";

/**
 * What the latest analysis of a destination really says about one chosen
 * course. The home and the Explorer read it here, so they never disagree:
 *
 * - an attempt older than the saved selection says nothing of it, finished or
 *   not: a course added later is neither being analysed nor failed;
 * - «sin candidata» is a result: the analysis has to have read a guide of the
 *   course, by its own record (one published later proves nothing);
 * - without the AI, or any guide of the destination, nothing was evaluated.
 */

type Analysis = Pick<
  AnalysisDetailRecord,
  "contextId" | "status" | "isPartial" | "createdAt" | "inputEditionIds"
> & {
  doubts: readonly { code: string }[];
  blocks: readonly Pick<
    AnalysisDetailRecord["blocks"][number],
    "originCourseEditionIds"
  >[];
};

export type SavedSelection = { id: string; updatedAt: Date };

export type CourseResult<Block> =
  | { kind: "analizando" | "fallido" }
  /** Computed before the saved selection; its block, if it had one. */
  | { kind: "anterior"; block: Block | null }
  | { kind: "bloque"; block: Block }
  | { kind: "sin_candidata" }
  /** No block: the analysis had no AI, or no guide of the destination. */
  | { kind: "sin_evaluar" }
  /** The analysis read no guide of the course: nothing is known. */
  | { kind: "sin_leer" };

/** Something was saved in the selection after the analysis was asked (D20). */
export function isOutdated(
  analysis: Pick<Analysis, "contextId" | "createdAt">,
  selection: SavedSelection,
): boolean {
  return (
    analysis.contextId !== selection.id ||
    selection.updatedAt >= analysis.createdAt
  );
}

/**
 * A finished analysis still holds for some guides: nothing was saved in the
 * selection since, and each of them is the edition a new one would read.
 */
export function stillHolds(
  analysis: Pick<Analysis, "contextId" | "createdAt" | "status">,
  selection: SavedSelection | null,
  editionIds: readonly (string | null)[],
  inUse: ReadonlySet<string>,
): boolean {
  return (
    analysis.status === "completed" &&
    selection !== null &&
    !isOutdated(analysis, selection) &&
    editionIds.every((id) => id !== null && inUse.has(id))
  );
}

export function courseResult<A extends Analysis>(
  analysis: A,
  selection: SavedSelection,
  courseId: string,
  /** Course of an edition, from the blocks' and the read editions. */
  courseOf: (editionId: string) => string | undefined,
): CourseResult<A["blocks"][number]> {
  const isCourse = (id: string) => courseOf(id) === courseId;
  const block =
    analysis.blocks.find((b) => b.originCourseEditionIds.some(isCourse)) ??
    null;
  if (isOutdated(analysis, selection)) return { kind: "anterior", block };
  if (analysis.status === "queued" || analysis.status === "running")
    return { kind: "analizando" };
  if (analysis.status === "failed") return { kind: "fallido" };
  if (block) return { kind: "bloque", block };
  return uncoveredResult(analysis, isCourse);
}

/** By its own doubts, it had no guide of the destination to compare with. */
export function withoutDestinationGuides(
  analysis: Pick<Analysis, "doubts">,
): boolean {
  return analysis.doubts.some((d) => d.code === "missing_destination_guides");
}

export function uncoveredResult(
  analysis: Pick<Analysis, "doubts" | "inputEditionIds" | "isPartial">,
  isCourse: (id: string) => boolean,
): Extract<
  CourseResult<never>,
  { kind: "sin_leer" | "sin_evaluar" | "sin_candidata" }
> {
  if (!analysis.inputEditionIds?.some(isCourse)) return { kind: "sin_leer" };
  return {
    kind:
      analysis.isPartial || withoutDestinationGuides(analysis)
        ? "sin_evaluar"
        : "sin_candidata",
  };
}
