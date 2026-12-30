import { type AnalysisDetailRecord, sumExactCredits } from "@ea/engine";
import type { MobilityPeriod, ProposalBlock } from "@ea/mobility";
import {
  type Clash,
  type CourseFit,
  clashes,
  type Taught,
} from "../../_fit/fit-text";
import {
  courseResult,
  type SavedSelection,
  stillHolds,
  uncoveredResult,
} from "../../_home/course-result";
import type { NoGuide, PlanIssue } from "../../_home/missing-guides";
import { itemKey } from "./join";

/**
 * «Tu semestre en …» (M6-25): the courses of the student on one side, those
 * of the destination on the other and the blocks of the draft that join them.
 * Pure. What joins two courses is always a stored block: one of the analysis,
 * with its status, or one made by hand, which stays «sin evaluar».
 */

/** «desactualizada»: evaluated, but no analysis of today says it any more. */
export type PlanStatus = ProposalBlock["status"] | "desactualizada";

/** Why a course is not joined, only from what the analysis can prove. */
export type LooseReason =
  | NoGuide
  | "sin_analisis"
  /** The last analysis did not read it: nothing is known of it. */
  | "sin_leer"
  | "anterior"
  | "analizando"
  /** Running, but it read the selection before its last change. */
  | "analizando_anterior"
  | "a_revisar"
  | "fallido"
  | "parcial"
  | "sin_evaluar"
  | "ocupada"
  | "sin_resultado"
  | "recomendada"
  | "condicional";

/** Which of the two editions of a course a card is, from its own guide. */
export type PlanCopy = {
  year: string | null;
  /** Day its guide was read, as an ISO date. */
  read: string | null;
  /** The other side of its block. */
  joinedTo: string[];
};

/** A course of the destination, with what its guide says. */
export type PlanCourse = {
  key: string;
  title: string;
  credits: string;
  system: string;
  languages: string[] | null;
  period: MobilityPeriod;
  /** Its guide against what the student told us; null without a guide. */
  fit: CourseFit | null;
};

export type PlanSuggestion = {
  analysisBlockId: string;
  status: "recomendada" | "condicional";
  /** Every course it covers: accepting it joins them all. */
  origin: string[];
  destination: string[];
};

export type PlanOrigin = {
  /** Its card: a second edition of a course has its own. */
  key: string;
  /** The course itself, which is what an analysis knows. */
  courseId: string;
  title: string;
  /** Null without a guide: see `noGuide`. */
  credits: string | null;
  system: string | null;
  noGuide: NoGuide | null;
  /** In the draft, but no longer among the chosen courses. */
  outside: boolean;
  /** Another edition of a course that already has its card. */
  otherEdition: boolean;
  /** Its block has the guide in use: only then it counts as joined. */
  covered: boolean;
  /** In the draft more than once: it cannot be joined to anything else. */
  ambiguous: boolean;
  /** What tells it from the other one; null when it is the only one. */
  copy: PlanCopy | null;
  blockId: string | null;
  status: PlanStatus | null;
  /** Null once joined, unless that evaluation no longer holds. */
  reason: LooseReason | null;
  /** What the analysis offers for it, while it is not joined. */
  suggestion: PlanSuggestion | null;
  selected: boolean;
  href: string;
};

export type PlanDestination = PlanCourse & {
  blockId: string | null;
  ambiguous: boolean;
  copy: PlanCopy | null;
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
    /** Only of the guides in use, as «Comprobaciones» counts them. */
    joined: string;
    total: string;
    system: string;
    recomendada: string;
    condicional: string;
    sin_evaluar: string;
    desactualizada: string;
    /** Joined with another edition, or with none known: outside `joined`. */
    otherGuide: string;
  } | null;
  /** Destination credits of the whole draft, in a single system. */
  destinationCredits:
    | { amount: string; system: string }
    /** A course is there twice: any sum would count it twice or choose one. */
    | "repetida"
    | null;
  /** Chosen courses in no block. */
  loose: number;
  /**
   * Analysis blocks that can be added together without touching the rest. What
   * clashes with the semester or the languages is joined on its own (M6-38).
   */
  completion: string[];
  /** What could be added but clashes: the one-tap button does not take it. */
  leftOut: {
    key: string;
    titles: string[];
    clashes: Clash[];
    stay: Taught | null;
  }[];
  /** Blocks of the draft whose evaluation no longer holds. */
  outdated: string[];
};

type OriginCourse = {
  courseId: string;
  title: string;
  credits: string | null;
  system: string | null;
  noGuide: NoGuide | null;
};

type Edition = {
  editionId: string;
  courseId: string;
  title: string;
  creditsValue: string;
  creditsSystem: string;
  languages: string[];
  periodNormalized: MobilityPeriod;
  academicYear?: string;
  capturedAt?: Date | null;
};

export type PlanInput = {
  /** The chosen courses, in the student's order. */
  courses: readonly OriginCourse[];
  blocks: readonly ProposalBlock[];
  /** Latest analysis of the destination, only when it can be used today. */
  analysis: Pick<
    AnalysisDetailRecord,
    | "id"
    | "contextId"
    | "status"
    | "doubts"
    | "isPartial"
    | "createdAt"
    | "inputEditionIds"
    | "blocks"
  > | null;
  /** Every analysis of the student, for the blocks already in the draft. */
  analyses: readonly StoredAnalysis[];
  selection: SavedSelection;
  /** Editions a new analysis would read today. */
  inUse: ReadonlySet<string>;
  /** Editions of the analysis blocks and of the draft. */
  editions: readonly Edition[];
  /** Destination guides against what the student told us, by edition. */
  fits?: ReadonlyMap<string, CourseFit>;
  selected: string | null;
  hrefOf: (courseKey: string) => string;
};

type StoredAnalysis = Pick<
  AnalysisDetailRecord,
  "contextId" | "status" | "isPartial" | "createdAt"
> & {
  blocks: readonly Pick<
    AnalysisDetailRecord["blocks"][number],
    "status" | "originCourseEditionIds" | "destinationCourseEditionIds"
  >[];
};

/**
 * Evaluated blocks that no analysis of today backs: the one they came from is
 * older than the selection or read another guide, and no later one says the
 * same of the same guides. They stay in the draft; only their claim expires.
 */
export function outdatedBlocks(
  blocks: readonly ProposalBlock[],
  now: {
    analyses: readonly StoredAnalysis[];
    selection: SavedSelection | null;
    inUse: ReadonlySet<string>;
  },
): string[] {
  const same = (ids: readonly string[], items: ProposalBlock["originItems"]) =>
    ids.length === items.length &&
    items.every((i) => i.editionId !== null && ids.includes(i.editionId));
  return blocks
    .filter((b) => {
      if (b.status === "sin_evaluar") return false;
      const ids = [...b.originItems, ...b.destinationItems].map(
        (i) => i.editionId,
      );
      return !now.analyses.some(
        (a) =>
          !a.isPartial &&
          stillHolds(a, now.selection, ids, now.inUse) &&
          a.blocks.some(
            (x) =>
              x.status === b.status &&
              same(x.originCourseEditionIds, b.originItems) &&
              same(x.destinationCourseEditionIds, b.destinationItems),
          ),
      );
    })
    .map((b) => b.id);
}

type Card = {
  key: string;
  item: ProposalBlock["originItems"][number];
  block: ProposalBlock;
  otherEdition: boolean;
  ambiguous: boolean;
};

/**
 * One card for each stored course. The same one may be in two blocks, in two
 * editions: the one in use keeps the key of the course and the others get
 * their own, so that none is hidden.
 */
function cardsOf(
  blocks: readonly ProposalBlock[],
  side: "originItems" | "destinationItems",
  inUse: ReadonlySet<string>,
): Card[] {
  const placed = blocks.flatMap((block) =>
    block[side].map((item, i) => ({ block, item, i })),
  );
  const byCourse = new Map<string, typeof placed>();
  for (const p of placed) {
    const course = itemKey(p.item);
    byCourse.set(course, [...(byCourse.get(course) ?? []), p]);
  }
  return placed.map((p) => {
    const course = itemKey(p.item);
    const all = byCourse.get(course) ?? [p];
    const main =
      all.find((o) => o.item.editionId && inUse.has(o.item.editionId)) ??
      all[0];
    return {
      key: p === main ? course : `${course}@${p.block.id}.${p.i}`,
      item: p.item,
      block: p.block,
      otherEdition: p !== main,
      ambiguous: all.length > 1,
    };
  });
}

const sum = (amounts: readonly string[]) =>
  amounts.length ? sumExactCredits(amounts) : "0";

/** Why the credits cannot be added up: first what we lack of the plan. */
export function creditsUnknownReason(
  origins: readonly Pick<PlanOrigin, "noGuide">[],
): PlanIssue | "otro" {
  for (const { noGuide } of origins)
    if (noGuide && noGuide !== "sin_guia") return noGuide;
  return "otro";
}

export function planView(input: PlanInput): PlanView {
  const { blocks, analysis, selection, inUse } = input;
  const editionById = new Map(input.editions.map((e) => [e.editionId, e]));
  const originCards = cardsOf(blocks, "originItems", inUse);
  const destinationCards = cardsOf(blocks, "destinationItems", inUse);
  const originCard = new Map(originCards.map((c) => [c.key, c]));
  const joinedDestinations = new Set(destinationCards.map((c) => c.key));
  const courseOf = (editionId: string) => editionById.get(editionId)?.courseId;
  const outdated = outdatedBlocks(blocks, input);
  const statusOf = (block: ProposalBlock): PlanStatus =>
    outdated.includes(block.id) ? "desactualizada" : block.status;

  const holds = (b: AnalysisDetailRecord["blocks"][number]) =>
    analysis !== null &&
    stillHolds(
      analysis,
      selection,
      [...b.originCourseEditionIds, ...b.destinationCourseEditionIds],
      inUse,
    );

  // Only a finished analysis, up to date and with its guides read, offers
  // something; a block that shares a course with the draft would replace it.
  const offered =
    analysis?.status === "completed" && !analysis.isPartial
      ? analysis.blocks.filter(
          (b) =>
            b.status !== "sin_evaluar" &&
            holds(b) &&
            b.originCourseEditionIds.every((id) => editionById.has(id)) &&
            b.destinationCourseEditionIds.every((id) => editionById.has(id)),
        )
      : [];
  const chosen = new Set(input.courses.map((c) => c.courseId));
  const free = offered.filter(
    (b) =>
      b.originCourseEditionIds.every((id) => {
        const course = courseOf(id) ?? "";
        return chosen.has(course) && !originCard.has(course);
      }) &&
      b.destinationCourseEditionIds.every(
        (id) => !joinedDestinations.has(courseOf(id) ?? ""),
      ),
  );
  const offerFor = new Map(
    free.flatMap((b) =>
      b.originCourseEditionIds.map((id) => [courseOf(id) ?? "", b] as const),
    ),
  );
  const titles = (ids: readonly string[]) =>
    ids.map((id) => editionById.get(id)?.title ?? "");
  type Block = (typeof free)[number];
  const fitsOf = (b: Block) =>
    b.destinationCourseEditionIds.flatMap((id) => input.fits?.get(id) ?? []);
  const clashesOf = (b: Block) => [...new Set(fitsOf(b).flatMap(clashes))];

  const base = [
    ...input.courses.map((c) => ({
      key: c.courseId,
      courseId: c.courseId,
      title: c.title,
      credits: c.credits,
      system: c.system,
      noGuide: c.noGuide,
      outside: false,
      otherEdition: false,
    })),
    ...originCards
      .filter((c) => !chosen.has(c.key))
      .map(({ key, item, otherEdition }) => ({
        key,
        courseId: itemKey(item),
        title: item.title,
        credits: item.creditsValue,
        system: item.creditsSystem,
        noGuide: null,
        outside: !chosen.has(itemKey(item)),
        otherEdition,
      })),
  ];
  const selected =
    base.find((c) => c.key === input.selected)?.key ??
    base.find((c) => !originCard.has(c.key))?.key ??
    base[0]?.key ??
    null;

  const copyOf = (
    card: Card | undefined,
    other: "originItems" | "destinationItems",
  ) => {
    if (!card?.ambiguous) return null;
    const { item, block } = card;
    const edition = item.editionId
      ? editionById.get(item.editionId)
      : undefined;
    return {
      year: item.academicYear ?? edition?.academicYear ?? null,
      read: item.sourceDate ?? edition?.capturedAt?.toISOString() ?? null,
      joinedTo: block[other].map((i) => i.title),
    };
  };

  const reasonOf = (course: (typeof base)[number]): LooseReason => {
    const offer = offerFor.get(course.key);
    if (course.noGuide) return course.noGuide;
    if (offer) return offer.status;
    if (!analysis) return "sin_analisis";
    const isCourse = (id: string) => courseOf(id) === course.courseId;
    const result = courseResult(analysis, selection, course.courseId, courseOf);
    const read = analysis.inputEditionIds ?? [];
    switch (result.kind) {
      case "analizando":
      case "fallido":
        return result.kind;
      case "sin_leer":
        return "sin_leer";
      case "anterior":
        if (analysis.status === "queued" || analysis.status === "running")
          return "analizando_anterior";
        // Added later: the finished analysis never looked at it.
        return !result.block &&
          (analysis.status === "completed" ||
            analysis.status === "needs_review") &&
          uncoveredResult(analysis, isCourse).kind === "sin_leer"
          ? "sin_leer"
          : "anterior";
      case "sin_evaluar":
      case "sin_candidata":
        if (
          analysis.status === "needs_review" ||
          !read.some((id) => isCourse(id) && inUse.has(id))
        )
          return "a_revisar";
        return result.kind === "sin_evaluar" ? "parcial" : "sin_resultado";
      case "bloque":
        if (!holds(result.block)) return "a_revisar";
        if (analysis.isPartial) return "parcial";
        return result.block.status === "sin_evaluar"
          ? "sin_evaluar"
          : "ocupada";
    }
  };

  const origins = base.map((c): PlanOrigin => {
    const card = originCard.get(c.key);
    const block = card?.block;
    const status = block ? statusOf(block) : null;
    const offer = block ? undefined : offerFor.get(c.key);
    return {
      ...c,
      ambiguous: card?.ambiguous ?? false,
      copy: copyOf(card, "destinationItems"),
      blockId: block?.id ?? null,
      covered: card?.item.editionId != null && inUse.has(card.item.editionId),
      status,
      reason: block && status !== "desactualizada" ? null : reasonOf(c),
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

  const selectedBlock = selected ? originCard.get(selected)?.block : undefined;
  const selectedOffer = selected ? offerFor.get(selected) : undefined;
  const destinations = new Map<string, PlanDestination>();
  for (const origin of origins) {
    const block = originCard.get(origin.key)?.block;
    for (const card of destinationCards.filter((c) => c.block === block)) {
      const { key, item, ambiguous } = card;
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
        fit: (item.editionId && input.fits?.get(item.editionId)) || null,
        blockId: block?.id ?? null,
        ambiguous,
        copy: copyOf(card, "originItems"),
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
        fit: input.fits?.get(edition.editionId) ?? null,
        blockId: null,
        ambiguous: false,
        copy: null,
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
    const own = (c: Card) => c.block === block;
    return originCards.filter(own).flatMap((from) =>
      destinationCards.filter(own).map((to) => ({
        key: `${from.key}:${to.key}`,
        from: from.key,
        to: to.key,
        credits:
          total > 0
            ? (Number(from.item.creditsValue) * Number(to.item.creditsValue)) /
              total
            : 0,
        status: statusOf(block),
        selected: block.id === selectedBlock?.id,
      })),
    );
  });

  return {
    origins,
    destinations: beside([...destinations.values()], origins),
    ribbons,
    credits: creditsOf(origins.filter((o) => !o.outside && !o.otherEdition)),
    destinationCredits: destinationCards.some((c) => c.ambiguous)
      ? "repetida"
      : destinationCreditsOf(blocks),
    loose: origins.filter((o) => !o.outside && !o.blockId).length,
    completion: together(free.filter((b) => clashesOf(b).length === 0)).map(
      (b) => b.id,
    ),
    leftOut: free
      .filter((b) => clashesOf(b).length > 0)
      .map((b) => ({
        key: b.id,
        titles: titles(b.destinationCourseEditionIds),
        clashes: clashesOf(b),
        stay: fitsOf(b)[0]?.period.stay ?? null,
      })),
    outdated,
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
    joined: of((o) => o.covered),
    total: of(() => true),
    system,
    recomendada: of((o) => o.covered && o.status === "recomendada"),
    condicional: of((o) => o.covered && o.status === "condicional"),
    sin_evaluar: of((o) => o.covered && o.status === "sin_evaluar"),
    desactualizada: of((o) => o.covered && o.status === "desactualizada"),
    otherGuide: of((o) => o.blockId !== null && !o.covered),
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
