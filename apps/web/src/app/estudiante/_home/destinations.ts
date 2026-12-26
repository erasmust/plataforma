import { parseExactDecimalUnits, sumExactCredits } from "@ea/engine";
import { formatCredits } from "./hero";
import { missingGuideTitles } from "./missing-guides";
import type { Decimal, HomeDestination, StudentHome } from "./types";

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
  /** A chosen course has no published guide: no figure, no new analysis. */
  | { kind: "sin_guias" | "fuera_plan" }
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
  /** Credits of the destination courses of its block; null when uncovered. */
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
      /** Six evenly spaced labels from 0 to the origin total. */
      ticks: string[];
      origin: Decimal;
      destinationCredits: Decimal;
      /** Signed difference destination − origin, exact. */
      difference: { sign: Sign; value: Decimal };
      partial: boolean;
    }
  | { kind: "analizando"; destination: string }
  | { kind: "fallido"; destination: string }
  /** Not compared with today's credits; the Motor still has the analysis. */
  | { kind: "fuera_plan"; destination: string }
  | { kind: "sin_comparar"; destination: string; engineHref: string }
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
  if (!d.totals.comparable)
    return { kind: missingGuides ? "sin_guias" : "sin_comparar" };
  if (a.isPartial) return { kind: "parcial" };
  return {
    kind: "resultado",
    recommended: d.totals.recomendada,
    total,
    review: a.status === "needs_review",
  };
}

export function destinationTabs(home: StudentHome): DestinationTab[] {
  const total = home.origin?.creditsTotal ?? "0";
  const outsidePlan = home.origin?.courses.some((c) => c.outsidePlan);
  return home.destinations.map((d) => ({
    id: d.institutionId,
    name: d.name,
    href: `/estudiante?${new URLSearchParams({ destino: d.institutionId })}`,
    current: d.institutionId === home.focus.destinationId,
    metric: outsidePlan
      ? { kind: "fuera_plan" }
      : metricOf(d, total, missingGuideTitles(home).length > 0),
  }));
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
        destination:
          cell.destinationCourses.length > 0
            ? sumExactCredits(cell.destinationCourses.map((c) => c.credits))
            : null,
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

/** "0", "6", …, "30": one decimal at most, Spanish notation. */
export function balanceTicks(total: Decimal): string[] {
  const value = Number(total);
  if (!(value > 0)) return [];
  return [0, 1, 2, 3, 4, 5].map((i) => {
    const tick = Math.round(((value * i) / 5) * 10) / 10;
    return String(tick).replace(".", ",");
  });
}

export function balanceFor(home: StudentHome): Balance | null {
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  if (!focus) return null;
  if (home.origin?.courses.some((c) => c.outsidePlan))
    return { kind: "fuera_plan", destination: focus.name };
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
  if (!t.comparable) {
    const engineHref = `/estudiante/analisis/${a.id}`;
    const courses = missingGuideTitles(home);
    return courses.length > 0
      ? { kind: "sin_guias", destination, courses, engineHref }
      : { kind: "sin_comparar", destination, engineHref };
  }
  const all: [SegmentKind, Decimal][] = [
    ["recomendada", t.recomendada],
    ["condicional", t.condicional],
    ["sin_evaluar", sumExactCredits([t.sinEvaluar, t.sinBloqueSinEvaluar])],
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
    ticks: balanceTicks(origin),
    origin,
    destinationCredits: t.destino,
    difference: exactDifference(t.destino, origin),
    partial: a.isPartial,
  };
}

/** Figures of the balance keep one decimal, as in the canvas: "30,0", "6,5". */
export function formatBalanceCredits(value: Decimal): string {
  const text = formatCredits(value);
  return text.includes(",") ? text : `${text},0`;
}
