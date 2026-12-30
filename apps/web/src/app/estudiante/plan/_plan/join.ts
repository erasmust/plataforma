import type { ProposalBlock, ProposalBlockItem } from "@ea/mobility";
import type { CourseFit, FitState } from "../../_fit/fit-text";

/** What the browser also needs of the plan: no server module here. */

/** Title of the course in view, which takes the focus its button lost. */
export const PLAN_COURSE_ID = "asignatura-elegida";
/** «Unir con otra», which an address with this fragment opens. */
export const PLAN_BY_HAND_ID = "unir-con-otra";

/** Solid when recommended; hatched while something is open. */
export const STATUS_BAR: Record<
  ProposalBlock["status"] | "desactualizada",
  string
> = {
  recomendada: "bg-status-recommended-bar",
  condicional: "plan-hatched",
  sin_evaluar: "plan-hatched",
  desactualizada: "plan-hatched",
};

export const itemKey = (item: ProposalBlockItem) =>
  item.courseId ?? `codigo-${item.code.trim().toLowerCase()}`;

/**
 * The blocks after joining two courses by hand. What changes stops being a
 * block of the analysis: the server stores it as «sin evaluar».
 */
export function joinByHand(
  blocks: readonly ProposalBlock[],
  origin: ProposalBlockItem,
  destination: ProposalBlockItem,
  newId: () => string,
): {
  blocks: ProposalBlock[];
  /** Blocks that became another one, so that their doubts follow them. */
  moved: { from: string[]; to: string } | null;
  /** Nothing changed: the result would hold two editions of one course. */
  ambiguous?: true;
} {
  const has = (items: readonly ProposalBlockItem[], item: ProposalBlockItem) =>
    items.some((i) => itemKey(i) === itemKey(item));
  const touched = blocks.filter(
    (b) => has(b.originItems, origin) || has(b.destinationItems, destination),
  );
  const [first] = touched;
  if (!first)
    return {
      moved: null,
      blocks: [
        ...blocks,
        {
          id: newId(),
          status: "sin_evaluar",
          originItems: [origin],
          destinationItems: [destination],
          analysisId: null,
          ruleIds: [],
          citations: [],
          notes: null,
        },
      ],
    };
  if (
    touched.length === 1 &&
    has(first.originItems, origin) &&
    has(first.destinationItems, destination)
  )
    return { blocks: [...blocks], moved: null };
  const editions = (side: "originItems" | "destinationItems") =>
    touched
      .flatMap((b) => b[side])
      .some((i, _, all) =>
        all.some(
          (o) => itemKey(o) === itemKey(i) && o.editionId !== i.editionId,
        ),
      );
  // Keeping one would lose the other: the student decides which one goes.
  if (editions("originItems") || editions("destinationItems"))
    return { blocks: [...blocks], moved: null, ambiguous: true };
  const merge = (lists: readonly ProposalBlockItem[][], item: typeof origin) =>
    [...lists.flat(), item].filter(
      (i, at, all) => all.findIndex((o) => itemKey(o) === itemKey(i)) === at,
    );
  const merged: ProposalBlock = {
    id: newId(),
    status: "sin_evaluar",
    originItems: merge(
      touched.map((b) => b.originItems),
      origin,
    ),
    destinationItems: merge(
      touched.map((b) => b.destinationItems),
      destination,
    ),
    analysisId: null,
    ruleIds: [],
    // Literal quotes of the same guides: still true, whoever joins them.
    citations: touched.flatMap((b) => b.citations),
    notes:
      touched
        .map((b) => b.notes?.trim())
        .filter(Boolean)
        .join("\n") || null,
  };
  const gone = new Set(touched.map((b) => b.id));
  return {
    moved: { from: [...gone], to: merged.id },
    blocks: blocks.flatMap((b) =>
      b.id === first.id ? [merged] : gone.has(b.id) ? [] : [b],
    ),
  };
}

type Known = { editionId: string; courseId: string; code: string };

/**
 * Older items name their edition but not their course. The same course must
 * be one card, so it is taken from the edition or, as a last resort, from the
 * code, which is unique within a university.
 */
export function withCourseIds(
  blocks: readonly ProposalBlock[],
  known: {
    editions: readonly Known[];
    origin: readonly Known[];
    destination: readonly Known[];
  },
): ProposalBlock[] {
  const byEdition = new Map(
    known.editions.map((e) => [e.editionId, e.courseId]),
  );
  const fill = (side: readonly Known[]) => {
    const code = (value: string) => value.trim().toLowerCase();
    const byCode = new Map(side.map((e) => [code(e.code), e.courseId]));
    return (item: ProposalBlockItem): ProposalBlockItem => ({
      ...item,
      courseId:
        item.courseId ??
        byEdition.get(item.editionId ?? "") ??
        byCode.get(code(item.code)) ??
        null,
    });
  };
  return blocks.map((block) => ({
    ...block,
    originItems: block.originItems.map(fill(known.origin)),
    destinationItems: block.destinationItems.map(fill(known.destination)),
  }));
}

export const PLAN_PATH = "/estudiante/plan";

export const planHref = (destinationId: string, courseKey?: string | null) =>
  `${PLAN_PATH}?${new URLSearchParams({
    destino: destinationId,
    ...(courseKey ? { asignatura: courseKey } : {}),
  })}`;

const FIT_ORDER: Record<FitState, number> = {
  encaja: 0,
  no_consta: 1,
  choca: 2,
};

/** To join by hand: what fits, what is not known, what clashes; taken, last. */
export function byHandOrder<
  C extends { item: ProposalBlockItem; fit: Pick<CourseFit, "state"> | null },
>(courses: readonly C[], taken: readonly string[]): C[] {
  const rank = ({ item, fit }: C) =>
    (taken.includes(itemKey(item)) ? 3 : 0) +
    FIT_ORDER[fit?.state ?? "no_consta"];
  return courses.toSorted((a, b) => rank(a) - rank(b));
}
