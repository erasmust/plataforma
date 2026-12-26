import { type AnalysisDetailRecord, sumExactCredits } from "@ea/engine";
import type { MobilityPeriod, ProposalBlock } from "@ea/mobility";
import { itemKey } from "./join";

/**
 * «Tu semestre en …» (M6-25): the courses of the student on one side, those
 * of the destination on the other and the blocks of the draft that join them.
 * Pure. What joins two courses is always a stored block: one of the analysis,
 * with its status, or one made by hand, which stays «sin evaluar».
 */

export type PlanStatus = ProposalBlock["status"];

/** A course of the destination, with what its guide says. */
export type PlanCourse = {
  key: string;
  title: string;
  credits: string;
  system: string;
  languages: string[] | null;
  period: MobilityPeriod;
};

export type PlanSuggestion = {
  analysisBlockId: string;
  status: "recomendada" | "condicional";
  /** Every course it covers: accepting it joins them all. */
  origin: string[];
  destination: string[];
};

export type PlanOrigin = {
  key: string;
  title: string;
  /** Null without a published guide. */
  credits: string | null;
  system: string | null;
  /** In the draft, but no longer among the chosen courses. */
  outside: boolean;
  blockId: string | null;
  status: PlanStatus | null;
  /** What the analysis offers for it, while it is not joined. */
  suggestion: PlanSuggestion | null;
  selected: boolean;
  href: string;
};

export type PlanDestination = PlanCourse & {
  blockId: string | null;
  /** Analysis blocks that propose it, while it is not joined. */
  suggestedBy: string[];
  /** The selected course is joined to it, or could be. */
  selected: boolean;
  /** Opens the course it answers. */
  href: string;
};

export type PlanRibbon = {
  key: string;
  from: string;
  to: string;
  credits: number;
  status: PlanStatus;
  selected: boolean;
};

export type PlanView = {
  origins: PlanOrigin[];
  destinations: PlanDestination[];
  ribbons: PlanRibbon[];
  /** Credits of the chosen courses; null when they cannot be proven. */
  credits: {
    joined: string;
    total: string;
    system: string;
    recomendada: string;
    condicional: string;
    sin_evaluar: string;
  } | null;
  /** Destination credits of the whole draft, in a single system. */
  destinationCredits: { amount: string; system: string } | null;
  /** Chosen courses in no block. */
  loose: number;
  /** Analysis blocks that can be added together without touching the rest. */
  completion: string[];
};

type OriginCourse = {
  courseId: string;
  title: string;
  credits: string | null;
  system: string | null;
};

type Edition = {
  editionId: string;
  courseId: string;
  title: string;
  creditsValue: string;
  creditsSystem: string;
  languages: string[];
  periodNormalized: MobilityPeriod;
};

export type PlanInput = {
  /** The chosen courses, in the student's order. */
  courses: readonly OriginCourse[];
  blocks: readonly ProposalBlock[];
  /** Latest analysis of the destination, only when it can be used today. */
  analysis: Pick<
    AnalysisDetailRecord,
    "id" | "status" | "isPartial" | "blocks"
  > | null;
  /** Editions of the analysis blocks and of the draft. */
  editions: readonly Edition[];
  selected: string | null;
  hrefOf: (courseKey: string) => string;
};

const sum = (amounts: readonly string[]) =>
  amounts.length ? sumExactCredits(amounts) : "0";

export function planView(input: PlanInput): PlanView {
  const { blocks, analysis } = input;
  const editionById = new Map(input.editions.map((e) => [e.editionId, e]));
  const blockOfOrigin = new Map<string, ProposalBlock>();
  const blockOfDestination = new Map<string, ProposalBlock>();
  for (const block of blocks) {
    for (const item of block.originItems)
      blockOfOrigin.set(itemKey(item), block);
    for (const item of block.destinationItems)
      blockOfDestination.set(itemKey(item), block);
  }
  const courseOf = (editionId: string) => editionById.get(editionId)?.courseId;

  // Only a finished analysis, up to date and with its guides read, offers
  // something; a block that shares a course with the draft would replace it.
  const offered =
    analysis?.status === "completed" && !analysis.isPartial
      ? analysis.blocks.filter(
          (b) =>
            b.status !== "sin_evaluar" &&
            b.originCourseEditionIds.every((id) => editionById.has(id)) &&
            b.destinationCourseEditionIds.every((id) => editionById.has(id)),
        )
      : [];
  const chosen = new Set(input.courses.map((c) => c.courseId));
  const free = offered.filter(
    (b) =>
      b.originCourseEditionIds.every((id) => {
        const course = courseOf(id) ?? "";
        return chosen.has(course) && !blockOfOrigin.has(course);
      }) &&
      b.destinationCourseEditionIds.every(
        (id) => !blockOfDestination.has(courseOf(id) ?? ""),
      ),
  );
  const offerFor = new Map(
    free.flatMap((b) =>
      b.originCourseEditionIds.map((id) => [courseOf(id) ?? "", b] as const),
    ),
  );
  const titles = (ids: readonly string[]) =>
    ids.map((id) => editionById.get(id)?.title ?? "");

  const base = [
    ...input.courses.map((c) => ({
      key: c.courseId,
      title: c.title,
      credits: c.credits,
      system: c.system,
      outside: false,
    })),
    ...blocks.flatMap((b) =>
      b.originItems
        .filter((i) => !chosen.has(itemKey(i)))
        .map((i) => ({
          key: itemKey(i),
          title: i.title,
          credits: i.creditsValue,
          system: i.creditsSystem,
          outside: true,
        })),
    ),
  ];
  const selected =
    base.find((c) => c.key === input.selected)?.key ??
    base.find((c) => !blockOfOrigin.has(c.key))?.key ??
    base[0]?.key ??
    null;

  const origins = base.map((c): PlanOrigin => {
    const block = blockOfOrigin.get(c.key);
    const offer = block ? undefined : offerFor.get(c.key);
    return {
      ...c,
      blockId: block?.id ?? null,
      status: block?.status ?? null,
      suggestion:
        offer && offer.status !== "sin_evaluar"
          ? {
              analysisBlockId: offer.id,
              status: offer.status,
              origin: titles(offer.originCourseEditionIds),
              destination: titles(offer.destinationCourseEditionIds),
            }
          : null,
      selected: c.key === selected,
      href: input.hrefOf(c.key),
    };
  });

  const selectedBlock = selected ? blockOfOrigin.get(selected) : undefined;
  const selectedOffer = selected ? offerFor.get(selected) : undefined;
  const destinations = new Map<string, PlanDestination>();
  for (const origin of origins) {
    const block = blockOfOrigin.get(origin.key);
    for (const item of block?.destinationItems ?? []) {
      const key = itemKey(item);
      if (destinations.has(key)) continue;
      const edition = item.editionId
        ? editionById.get(item.editionId)
        : undefined;
      destinations.set(key, {
        key,
        title: item.title,
        credits: item.creditsValue,
        system: item.creditsSystem,
        languages: edition?.languages ?? null,
        period: item.period,
        blockId: block?.id ?? null,
        suggestedBy: [],
        selected: block?.id === selectedBlock?.id,
        href: origin.href,
      });
    }
    const offer = block ? undefined : offerFor.get(origin.key);
    for (const id of offer?.destinationCourseEditionIds ?? []) {
      const edition = editionById.get(id);
      if (!edition || !offer) continue;
      const shared = destinations.get(edition.courseId);
      if (shared) {
        // Two courses may be offered the same one: it answers both.
        if (!shared.blockId && !shared.suggestedBy.includes(offer.id)) {
          shared.suggestedBy.push(offer.id);
          if (offer.id === selectedOffer?.id) {
            shared.selected = true;
            // Opening it keeps the course in view.
            shared.href = origin.href;
          }
        }
        continue;
      }
      destinations.set(edition.courseId, {
        key: edition.courseId,
        title: edition.title,
        credits: edition.creditsValue,
        system: edition.creditsSystem,
        languages: edition.languages,
        period: edition.periodNormalized,
        blockId: null,
        suggestedBy: [offer.id],
        selected: offer.id === selectedOffer?.id,
        href: origin.href,
      });
    }
  }

  const ribbons = blocks.flatMap((block): PlanRibbon[] => {
    const total = block.destinationItems.reduce(
      (n, i) => n + Number(i.creditsValue),
      0,
    );
    // Width only: a block is accepted whole, whatever the share of each pair.
    return block.originItems.flatMap((from) =>
      block.destinationItems.map((to) => ({
        key: `${itemKey(from)}:${itemKey(to)}`,
        from: itemKey(from),
        to: itemKey(to),
        credits:
          total > 0
            ? (Number(from.creditsValue) * Number(to.creditsValue)) / total
            : 0,
        status: block.status,
        selected: block.id === selectedBlock?.id,
      })),
    );
  });

  return {
    origins,
    destinations: beside([...destinations.values()], origins),
    ribbons,
    credits: creditsOf(origins.filter((o) => !o.outside)),
    destinationCredits: destinationCreditsOf(blocks),
    loose: origins.filter((o) => !o.outside && !o.blockId).length,
    completion: together(free).map((b) => b.id),
  };
}

/** Each one at the average height of what it answers: fewer crossings. */
function beside(
  destinations: PlanDestination[],
  origins: readonly PlanOrigin[],
): PlanDestination[] {
  const height = (d: PlanDestination) => {
    const at = origins.flatMap((o, i) =>
      (d.blockId !== null && o.blockId === d.blockId) ||
      (o.suggestion && d.suggestedBy.includes(o.suggestion.analysisBlockId))
        ? [i]
        : [],
    );
    return at.reduce((n, i) => n + i, 0) / Math.max(1, at.length);
  };
  return destinations
    .map((d) => ({ d, at: height(d) }))
    .sort((a, b) => a.at - b.at)
    .map(({ d }) => d);
}

/** Blocks that share no course: all of them can be added at once. */
function together<
  B extends {
    originCourseEditionIds: readonly string[];
    destinationCourseEditionIds: readonly string[];
  },
>(blocks: readonly B[]): B[] {
  const used = new Set<string>();
  return blocks.filter((b) => {
    const ids = [...b.originCourseEditionIds, ...b.destinationCourseEditionIds];
    if (ids.some((id) => used.has(id))) return false;
    for (const id of ids) used.add(id);
    return true;
  });
}

function creditsOf(origins: readonly PlanOrigin[]): PlanView["credits"] {
  const systems = new Set(origins.map((o) => o.system));
  const [system] = [...systems];
  // Without the guide of a course the total cannot be proven (D20).
  if (systems.size !== 1 || !system || origins.some((o) => o.credits === null))
    return null;
  const of = (match: (o: PlanOrigin) => boolean) =>
    sum(origins.filter(match).map((o) => o.credits ?? "0"));
  return {
    joined: of((o) => o.blockId !== null),
    total: of(() => true),
    system,
    recomendada: of((o) => o.status === "recomendada"),
    condicional: of((o) => o.status === "condicional"),
    sin_evaluar: of((o) => o.status === "sin_evaluar"),
  };
}

function destinationCreditsOf(
  blocks: readonly ProposalBlock[],
): PlanView["destinationCredits"] {
  const items = blocks.flatMap((b) => b.destinationItems);
  const systems = new Set(items.map((i) => i.creditsSystem));
  const [system] = [...systems];
  return systems.size === 1 && system
    ? { amount: sum(items.map((i) => i.creditsValue)), system }
    : null;
}
