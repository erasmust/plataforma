import type {
  ProposalBlock,
  ProposalBlockItem,
  ProposalDoubt,
} from "@ea/mobility";

/** What the browser also needs of the plan: no server module here. */

/** Title of the course in view, which takes the focus its button lost. */
export const PLAN_COURSE_ID = "asignatura-elegida";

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

/** A match of the draft that becomes others, or a new one, by its courses. */
export type BlockChange = {
  /** Null for a new match. */
  blockId: string | null;
  /** Keys of the courses of each match there will be; none if it goes. */
  into: { origin: string[]; destination: string[] }[];
  /** A new match that an analysis offers: the server gives its status. */
  evaluated: {
    analysisId: string;
    blockId: string;
    /** What that analysis leaves open, which goes to the draft with it. */
    doubts: ProposalDoubt[];
  } | null;
};

/**
 * The blocks after a combination or a split. Like joining by hand, what
 * changes stops being a block of the analysis. Null when the draft no longer
 * has what the change was thought for.
 */
export function changeBlocks(
  blocks: readonly ProposalBlock[],
  changes: readonly BlockChange[],
  items: Record<"origin" | "destination", readonly ProposalBlockItem[]>,
  newId: () => string,
): {
  blocks: ProposalBlock[];
  /** Where the doubts of each changed block go: to one block, or to none. */
  moved: Map<string, string | null>;
} | null {
  const moved = new Map<string, string | null>();
  const made = changes.map(({ blockId, into, evaluated }) => {
    const from = blocks.find((b) => b.id === blockId);
    if (blockId !== null && !from) return null;
    const take = (
      own: readonly ProposalBlockItem[],
      brought: readonly ProposalBlockItem[],
      keys: readonly string[],
    ) =>
      keys.map((key) => [...own, ...brought].find((i) => itemKey(i) === key));
    const parts = into.map(({ origin, destination }) => ({
      originItems: take(from?.originItems ?? [], items.origin, origin),
      destinationItems: take(
        from?.destinationItems ?? [],
        items.destination,
        destination,
      ),
    }));
    const whole = (
      part: (typeof parts)[number],
    ): part is Pick<ProposalBlock, "originItems" | "destinationItems"> =>
      [part.originItems, part.destinationItems].every(
        (list) => list.length > 0 && list.every((i) => i !== undefined),
      );
    if (!parts.every(whole)) return null;
    const sources = (list: readonly ProposalBlockItem[]) =>
      new Set(list.map((i) => i.sourceUrl));
    // Still literal quotes of a guide, but only of those of this part. One
    // that names none of them stays with the first.
    const quotes = (part: ProposalBlockItem[], at: number) => {
      const here = sources(part);
      const before = sources([
        ...(from?.originItems ?? []),
        ...(from?.destinationItems ?? []),
      ]);
      return (from?.citations ?? []).filter(
        ({ sourceUrl }) =>
          here.has(sourceUrl) || (at === 0 && !before.has(sourceUrl)),
      );
    };
    const next = parts.map(
      (part, at): ProposalBlock => ({
        ...part,
        id: evaluated?.blockId ?? newId(),
        status: "sin_evaluar",
        analysisId: evaluated?.analysisId ?? null,
        ruleIds: [],
        citations: quotes([...part.originItems, ...part.destinationItems], at),
        notes: at === 0 ? (from?.notes ?? null) : null,
      }),
    );
    if (from)
      moved.set(from.id, next.length === 1 ? (next[0]?.id ?? null) : null);
    return { blockId, next };
  });
  if (made.some((m) => m === null)) return null;
  const of = (id: string | null) =>
    made.flatMap((m) => (m && m.blockId === id ? m.next : []));
  return {
    moved,
    blocks: [
      ...blocks.flatMap((b) => (moved.has(b.id) ? of(b.id) : [b])),
      ...of(null),
    ],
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

/** In the address when what can be changed to match the credits is open. */
export const OPTIONS_PARAM = "cuadrar";

export const planHref = (destinationId: string, courseKey?: string | null) =>
  `${PLAN_PATH}?${new URLSearchParams({
    destino: destinationId,
    ...(courseKey ? { asignatura: courseKey } : {}),
  })}`;
