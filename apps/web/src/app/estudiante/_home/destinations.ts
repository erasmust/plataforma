import { parseExactDecimalUnits, sumExactCredits } from "@ea/engine";
import { MIN_COMPARED } from "../comparar/_explorer/explorer";
import { FACE_PATH, SAVED_PATH } from "../comparar/_explorer/paths";
import { withoutCandidates } from "./hero";
import { courseCredits } from "./matrix";
import {
  hasMissingGuides,
  missingGuideTitles,
  type PlanIssue,
  planIssue,
} from "./missing-guides";
import type {
  Decimal,
  HomeDestination,
  HomeDestinationTotals,
  NoFigure,
  OtherWork,
  StudentHome,
} from "./types";

/**
 * View model of block 3 of the student home (M6-04): the destination tabs and
 * the credit balance of the destination in focus (ficha, section 5.4).
 * Credits stay exact decimal strings; floats are only used for bar widths.
 */

export type TabMetric =
  | { kind: "resultado"; recommended: Decimal; total: Decimal; review: boolean }
  | { kind: "parcial" }
  | { kind: "analizando" }
  | { kind: "fallido" }
  /** Its figures cannot be compared with today's credits (Motor rule). */
  | { kind: "sin_comparar" }
  /** Finished and up to date, without a figure to give. */
  | { kind: NoFigure | "sin_candidatas"; review: boolean }
  /** A chosen course has no published guide: no figure, no new analysis. */
  | { kind: "sin_guias" | PlanIssue }
  /** The analysis had no guide of the destination: nothing to compare. */
  | { kind: "sin_guias_destino" }
  | { kind: "sin_analisis" };

export type DestinationTab = {
  id: string;
  name: string;
  href: string;
  current: boolean;
  metric: TabMetric;
};

export type Sign = "negative" | "zero" | "positive";

/** Segments of the stacked bar, always in this order (ficha, section 5.4). */
export type SegmentKind =
  "recomendada" | "condicional" | "sin_evaluar" | "sin_cubrir";

export type BalanceSegment = {
  kind: SegmentKind;
  credits: Decimal;
  /** Relative width for the bar (layout only, never shown as a number). */
  weight: number;
};

/**
 * One origin course in the balance (canvas Main): its status in the
 * destination in focus and the credits on each side. Width follows the
 * origin credits, in the order of the matrix.
 */
export type CourseSegment = {
  courseId: string;
  title: string;
  kind: SegmentKind;
  origin: Decimal;
  /** Of the courses of its block; null when uncovered or in mixed systems. */
  destination: Decimal | null;
  /** Block number from 1, only when the block groups several origin courses. */
  sharedBlock: number | null;
  weight: number;
};

export type Balance =
  | {
      kind: "resultado";
      destination: string;
      segments: BalanceSegment[];
      courses: CourseSegment[];
      origin: Decimal;
      /** Null when they are not in the same system as the origin ones. */
      destinationCredits: Decimal | null;
      /** Signed difference destination − origin, exact. */
      difference: { sign: Sign; value: Decimal } | null;
      partial: boolean;
    }
  | { kind: "analizando"; destination: string }
  | { kind: "fallido"; destination: string }
  /** Not compared with today's credits; the Motor still has the analysis. */
  | { kind: PlanIssue; destination: string }
  | {
      kind: "sin_comparar" | NoFigure;
      destination: string;
      engineHref: string;
    }
  | {
      kind: "sin_guias";
      destination: string;
      courses: string[];
      engineHref: string;
    }
  | {
      kind: "sin_analisis";
      destination: string;
      coverage: "disponible" | "parcial" | "sin_guias" | "desconocida";
    };

function metricOf(
  d: HomeDestination,
  total: Decimal,
  missingGuides: boolean,
): TabMetric {
  const a = d.analysis;
  if (!a) return { kind: "sin_analisis" };
  if (a.status === "queued" || a.status === "running")
    return { kind: "analizando" };
  if (a.status === "failed" || !d.totals) return { kind: "fallido" };
  // Same order as the headline and the balance of the destination.
  if (d.unread) return { kind: "sin_guias_destino" };
  if (d.totals.noFigure)
    return a.isPartial
      ? { kind: "parcial" }
      : { kind: d.totals.noFigure, review: a.status === "needs_review" };
  if (!d.totals.comparable)
    return {
      kind: missingGuides && !d.repeatable ? "sin_guias" : "sin_comparar",
    };
  if (a.isPartial) return { kind: "parcial" };
  const review = a.status === "needs_review";
  if (withoutCandidates(d.totals)) return { kind: "sin_candidatas", review };
  return {
    kind: "resultado",
    recommended: d.totals.recomendada,
    total,
    review,
  };
}

export function destinationTabs(home: StudentHome): DestinationTab[] {
  const total = home.origin?.creditsTotal ?? "0";
  const issue = planIssue(home.origin?.courses);
  return home.destinations.map((d) => ({
    id: d.institutionId,
    name: d.name,
    href: `/estudiante?${new URLSearchParams({ destino: d.institutionId })}`,
    current: d.institutionId === home.focus.destinationId,
    metric: issue
      ? { kind: issue }
      : metricOf(d, total, hasMissingGuides(home)),
  }));
}

/** One card of «Tus destinos guardados» (M6-23). */
export type DestinationCard = DestinationTab & {
  finalist: boolean;
  country: string;
  /**
   * Bar of the card, only with a result comparable with today's credits.
   * `open` is what is still conditional or not evaluated, never counted as
   * recommended.
   */
  fit: {
    recommended: Decimal;
    open: Decimal;
    /** Read by the analysis, without a candidate. */
    uncovered: Decimal;
    total: Decimal;
    recommendedShare: number;
    openShare: number;
  } | null;
};

export function destinationCards(home: StudentHome): DestinationCard[] {
  return destinationTabs(home).flatMap((tab, index) => {
    const d = home.destinations[index] as HomeDestination;
    if (d.notSaved) return [];
    const finalist = d.finalist === true;
    const total = home.origin?.creditsTotal ?? "0";
    const units = parseExactDecimalUnits(total);
    if (tab.metric.kind !== "resultado" || !d.totals || units <= 0n)
      return { ...tab, finalist, country: d.country, fit: null };
    const open = sumExactCredits([
      d.totals.condicional,
      d.totals.sinEvaluar,
      d.totals.sinBloqueSinEvaluar,
    ]);
    const share = (value: Decimal) =>
      Math.min(1, Number(value) / Number(total));
    const recommendedShare = share(d.totals.recomendada);
    return {
      ...tab,
      finalist,
      country: d.country,
      fit: {
        recommended: d.totals.recomendada,
        open,
        uncovered: d.totals.sinBloque,
        total,
        recommendedShare,
        openShare: Math.min(1 - recommendedShare, share(open)),
      },
    };
  });
}

/** What is already done with a destination outside the saved ones, in a word. */
export type WorkView = {
  id: string;
  name: string;
  state: "version" | "borrador" | "analizado" | "analizando" | "fallido";
  /** 0 without one. */
  version: number;
  href: string;
};

function workView(work: OtherWork, href: string): WorkView {
  const status = work.analysis?.status;
  return {
    id: work.destinationId,
    name: work.name,
    state: work.version
      ? "version"
      : work.draftId
        ? "borrador"
        : status === "queued" || status === "running"
          ? "analizando"
          : status === "failed"
            ? "fallido"
            : "analizado",
    version: work.version ?? 0,
    href,
  };
}

/**
 * The line «Sin guardar»: a proposal opens in the home; what is only an
 * analysis, in its own page, because an old link does not bring it back here.
 */
export function unsavedWork(home: StudentHome): WorkView[] {
  return (home.otherWork ?? []).flatMap((work) => {
    if (work.draftId)
      return [
        workView(
          work,
          `/estudiante?${new URLSearchParams({ destino: work.destinationId })}`,
        ),
      ];
    return work.analysis
      ? [workView(work, `/estudiante/analisis/${work.analysis.id}`)]
      : [];
  });
}

/** What is still there while the student has no courses chosen. */
export function keptWork(home: StudentHome): WorkView[] {
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  const own: OtherWork[] = focus
    ? [
        {
          destinationId: focus.institutionId,
          name: focus.name,
          analysis: focus.analysis,
          draftId: home.proposal?.blockCount ? home.proposal.draftId : null,
          version: home.proposal?.versions.at(-1)?.versionNumber ?? null,
        },
      ]
    : [];
  return [...own, ...(home.otherWork ?? [])].flatMap((work) => {
    if (work.draftId)
      return [workView(work, `/estudiante/propuestas/${work.draftId}`)];
    return work.analysis
      ? [workView(work, `/estudiante/analisis/${work.analysis.id}`)]
      : [];
  });
}

/**
 * Where «Comparar» goes (M6-29): side by side, which opens with the finalists
 * (D46), once there are two of them; before that, to the saved destinations,
 * where they are chosen.
 */
export function compareLink(home: StudentHome): {
  key: "compare" | "seeSaved";
  href: string;
} {
  return home.destinations.filter((d) => d.finalist).length >= MIN_COMPARED
    ? { key: "compare", href: FACE_PATH }
    : { key: "seeSaved", href: SAVED_PATH };
}

/** The first ones, always with the destination in focus among them. */
export function shownCards(
  cards: DestinationCard[],
  max: number,
): DestinationCard[] {
  const shown = cards.slice(0, max);
  const current = cards.find((card) => card.current);
  if (current && !shown.includes(current)) shown[max - 1] = current;
  return shown;
}

/** Exact signed difference `left − right` of two decimal strings. */
export function exactDifference(
  left: Decimal,
  right: Decimal,
): { sign: Sign; value: Decimal } {
  const a = parseExactDecimalUnits(left);
  const b = parseExactDecimalUnits(right);
  const units = a - b;
  const abs = units < 0n ? -units : units;
  const sign: Sign =
    units === 0n ? "zero" : units < 0n ? "negative" : "positive";
  const scale = 10n ** 18n;
  const whole = abs / scale;
  const fraction = (abs % scale)
    .toString()
    .padStart(18, "0")
    .replace(/0+$/, "");
  return { sign, value: fraction ? `${whole}.${fraction}` : `${whole}` };
}

function weightOf(value: Decimal): number {
  return Number(value);
}

function courseSegments(home: StudentHome, column: number): CourseSegment[] {
  const segments: CourseSegment[] = [];
  for (const row of home.matrix) {
    const cell = row.cells[column];
    const origin = row.course.credits;
    if (!cell || !origin || parseExactDecimalUnits(origin) <= 0n) continue;
    const base = {
      courseId: row.course.courseId,
      title: row.course.title,
      origin,
      weight: weightOf(origin),
    };
    if (cell.kind === "bloque") {
      segments.push({
        ...base,
        kind: cell.isPartial ? "sin_evaluar" : cell.status,
        destination: courseCredits(cell.destinationCourses).credits,
        sharedBlock:
          cell.siblingCourseIds.length > 0 ? cell.blockIndex + 1 : null,
      });
    } else if (cell.kind === "sin_bloque" || cell.kind === "sin_evaluar") {
      segments.push({
        ...base,
        kind: cell.kind === "sin_bloque" ? "sin_cubrir" : "sin_evaluar",
        destination: null,
        sharedBlock: null,
      });
    }
  }
  return segments;
}

export function balanceFor(home: StudentHome): Balance | null {
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  if (!focus) return null;
  const issue = planIssue(home.origin?.courses);
  if (issue) return { kind: issue, destination: focus.name };
  const destination = focus.name;
  const a = focus.analysis;
  if (!a)
    return {
      kind: "sin_analisis",
      destination,
      coverage: focus.coverage ?? "desconocida",
    };
  if (a.status === "queued" || a.status === "running")
    return { kind: "analizando", destination };
  if (a.status === "failed" || !focus.totals)
    return { kind: "fallido", destination };

  const t = focus.totals;
  const engineHref = `/estudiante/analisis/${a.id}`;
  if (t.noFigure) return { kind: t.noFigure, destination, engineHref };
  if (!t.comparable) {
    return hasMissingGuides(home) && !focus.repeatable
      ? {
          kind: "sin_guias",
          destination,
          courses: missingGuideTitles(home),
          engineHref,
        }
      : { kind: "sin_comparar", destination, engineHref };
  }
  const all: [SegmentKind, Decimal][] = [
    ["recomendada", t.recomendada],
    ["condicional", t.condicional],
    ["sin_evaluar", notEvaluatedCredits(t)],
    ["sin_cubrir", t.sinBloque],
  ];
  const origin = home.origin?.creditsTotal ?? "0";
  return {
    kind: "resultado",
    destination,
    segments: all
      .filter(([, credits]) => parseExactDecimalUnits(credits) > 0n)
      .map(([kind, credits]) => ({ kind, credits, weight: weightOf(credits) })),
    courses: courseSegments(home, home.destinations.indexOf(focus)),
    origin,
    destinationCredits: t.destino,
    difference: t.destino === null ? null : exactDifference(t.destino, origin),
    partial: a.isPartial,
  };
}

/** With no reading at all, a course without a block is not evaluated either. */
export const notEvaluatedCredits = (
  t: Pick<HomeDestinationTotals, "sinEvaluar" | "sinBloqueSinEvaluar">,
): Decimal => sumExactCredits([t.sinEvaluar, t.sinBloqueSinEvaluar]);
