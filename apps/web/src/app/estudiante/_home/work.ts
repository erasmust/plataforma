import type { AnalysisDetailRecord } from "@ea/engine";
import type { ProposalBlock } from "@ea/mobility";
import { inSavedOrder } from "../shell/current-destination";

/**
 * How far the student has got with each destination, from what is stored: the
 * last analysis, the courses joined in the draft and the saved versions. The
 * home speaks of the one with most done, saved in Destinos or not.
 */

type Analysis = Pick<
  AnalysisDetailRecord,
  "id" | "destinationInstitutionId" | "status" | "createdAt" | "completedAt"
>;
type Draft = {
  id: string;
  destinationInstitutionId: string;
  blocks: readonly ProposalBlock[];
  updatedAt: Date;
};
type Version = { draftId: string | null; createdAt: Date };
export type Interest = {
  destinationInstitutionId: string;
  offerId: string | null;
  priority: number | null;
  createdAt: Date;
};

const NOTHING = 0;
const RESULT = 3;
const JOINED = 4;
const SAVED_VERSION = 5;

type Work = { level: number; at: number };

export function latestAnalysis<A extends Analysis>(
  analyses: readonly A[],
  destinationId: string,
): A | null {
  let best: A | null = null;
  for (const item of analyses) {
    if (item.destinationInstitutionId !== destinationId) continue;
    if (
      !best ||
      item.createdAt > best.createdAt ||
      (item.createdAt.getTime() === best.createdAt.getTime() &&
        item.id > best.id)
    )
      best = item;
  }
  return best;
}

export function latestDraft<D extends Draft>(
  drafts: readonly D[],
  destinationId: string,
): D | null {
  return (
    drafts
      .filter((d) => d.destinationInstitutionId === destinationId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0] ?? null
  );
}

type Facts = {
  analyses: readonly Analysis[];
  drafts: readonly Draft[];
  versions: readonly Version[];
};

function workOf(destinationId: string, facts: Facts): Work {
  const analysis = latestAnalysis(facts.analyses, destinationId);
  const draft = latestDraft(facts.drafts, destinationId);
  const at = Math.max(
    0,
    (analysis?.completedAt ?? analysis?.createdAt)?.getTime() ?? 0,
    draft?.updatedAt.getTime() ?? 0,
  );
  if (draft && draft.blocks.length > 0)
    return {
      level: facts.versions.some((v) => v.draftId === draft.id)
        ? SAVED_VERSION
        : JOINED,
      at,
    };
  // Asking again does not undo the result there was.
  if (
    facts.analyses.some(
      (a) =>
        a.destinationInstitutionId === destinationId &&
        (a.status === "completed" || a.status === "needs_review"),
    )
  )
    return { level: RESULT, at };
  if (analysis?.status === "queued" || analysis?.status === "running")
    return { level: 2, at };
  return { level: analysis || draft ? 1 : NOTHING, at };
}

/** Why the home speaks of a destination, when it is not the only one. */
export type FocusReason = "abierto" | "avance";

/**
 * Which destinations the home speaks of, and of which one first: the one
 * asked for or opened last; if not, the one with most done, the latest among
 * equals.
 *
 * An unsaved one leads while no saved one has a result or a proposal. With
 * one that has, it waits in a line of its own: the student may have taken it
 * out of the saved ones, and nothing stored tells that from never saving it.
 */
export function destinationsInStudy({
  asked,
  remembered,
  interests,
  unsaved: withUnsaved,
  origin,
  ...facts
}: Facts & {
  asked: string | null | undefined;
  remembered: string | null | undefined;
  interests: readonly Interest[];
  /** Without it, only the saved ones count. */
  unsaved: boolean;
  /** The home university is never a destination. */
  origin: string | null;
}): {
  /** The saved ones in their order and, last, the one in focus if it is not. */
  followed: Interest[];
  focus: string | null;
  reason: FocusReason | null;
  /** With something done, neither saved nor in focus; most done first. */
  others: string[];
} {
  const saved = inSavedOrder(interests);
  const savedIds = saved.map((i) => i.destinationInstitutionId);
  const work = new Map(savedIds.map((id) => [id, workOf(id, facts)]));
  const settled = [...work.values()].some((w) => w.level >= RESULT);

  const unsaved = new Set<string>();
  if (withUnsaved)
    for (const { destinationInstitutionId: id } of [
      ...facts.analyses,
      ...facts.drafts,
    ])
      if (id !== origin && !work.has(id)) unsaved.add(id);
  for (const id of unsaved) work.set(id, workOf(id, facts));
  const levelOf = (id: string) => work.get(id)?.level ?? NOTHING;
  const mostDone = (ids: readonly string[]) =>
    ids.toSorted(
      (a, b) =>
        levelOf(b) - levelOf(a) ||
        (levelOf(a) > NOTHING
          ? (work.get(b)?.at ?? 0) - (work.get(a)?.at ?? 0)
          : 0),
    );

  const candidates = settled ? savedIds : [...savedIds, ...unsaved];
  const own = (id: string | null | undefined): id is string =>
    !!id && candidates.includes(id);
  // Its own link opens a proposal; an old address does not bring back the rest.
  const linked = (id: string | null | undefined): id is string =>
    own(id) || (!!id && unsaved.has(id) && levelOf(id) >= JOINED);
  const opened = linked(asked) ? asked : own(remembered) ? remembered : null;
  const focus = opened ?? mostDone(candidates)[0] ?? null;

  const several = savedIds.length + unsaved.size > 1;
  return {
    followed:
      focus && unsaved.has(focus)
        ? [
            ...saved,
            {
              destinationInstitutionId: focus,
              offerId: null,
              priority: null,
              createdAt: new Date(work.get(focus)?.at ?? 0),
            },
          ]
        : saved,
    focus,
    reason: !several
      ? null
      : opened
        ? "abierto"
        : focus && levelOf(focus) > NOTHING
          ? "avance"
          : null,
    others: mostDone([...unsaved]).filter((id) => id !== focus),
  };
}
