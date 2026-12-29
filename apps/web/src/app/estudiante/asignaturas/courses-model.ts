import { formatCredits } from "../_home/hero";

const DECIMAL_SCALE = 18;
const SCALE_FACTOR = 10n ** BigInt(DECIMAL_SCALE);
const EXACT_DECIMAL_RE = /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,18})?$/;

/**
 * Browser-safe exact BigInt decimal sum (10^-18 scaled units, zero floats),
 * matching `@ea/engine`'s `sumExactCredits` without importing server modules
 * into the client bundle.
 */
export function sumExactDecimalCredits(amounts: readonly string[]): string {
  return decimalString(scaledCredits(amounts));
}

function scaledCredits(amounts: readonly string[]) {
  let total = 0n;
  for (const raw of amounts) {
    const value = raw.trim();
    if (!EXACT_DECIMAL_RE.test(value)) {
      throw new Error(`Invalid exact decimal credit value: "${raw}"`);
    }
    const [whole, fraction = ""] = value.split(".");
    total += BigInt(`${whole}${fraction.padEnd(DECIMAL_SCALE, "0")}`);
  }
  return total;
}

function decimalString(total: bigint) {
  const whole = total / SCALE_FACTOR;
  const remainder = total % SCALE_FACTOR;
  if (remainder === 0n) return whole.toString();
  const fraction = remainder
    .toString()
    .padStart(DECIMAL_SCALE, "0")
    .replace(/0+$/, "");
  return `${whole.toString()}.${fraction}`;
}

export type AccreditedPeriod = "S1" | "S2" | "anual";

export type SelectableOriginCourse = {
  courseId: string;
  editionId: string;
  code: string;
  title: string;
  yearOfStudy: number | null;
  character: string | null;
  academicYear: string;
  creditsValue: string;
  creditsSystem: string;
  periodRaw: string | null;
  periodNormalized: "S1" | "S2" | "anual" | "desconocido";
  languages: string[];
  sourceUrl: string | null;
  capturedAt: string | null;
};

/** Published course as the selectors receive it; also crosses to the browser. */
export function toSelectableCourse(
  course: Omit<SelectableOriginCourse, "capturedAt"> & {
    capturedAt: Date | null;
  },
): SelectableOriginCourse {
  return {
    courseId: course.courseId,
    editionId: course.editionId,
    code: course.code,
    title: course.title,
    yearOfStudy: course.yearOfStudy,
    character: course.character,
    academicYear: course.academicYear,
    creditsValue: course.creditsValue,
    creditsSystem: course.creditsSystem,
    periodRaw: course.periodRaw,
    periodNormalized: course.periodNormalized,
    languages: course.languages,
    sourceUrl: course.sourceUrl,
    capturedAt: course.capturedAt ? course.capturedAt.toISOString() : null,
  };
}

export type UnavailableSelectedCourse = {
  outsidePlan?: boolean;
  /** Without a known plan, neither its place nor its guide can be checked. */
  planUnknown?: boolean;
  courseId: string;
  code: string | null;
  title: string | null;
  creditsValue: string | null;
  creditsSystem: string | null;
};

export type HighlightSegment = {
  text: string;
  match: boolean;
};

export type CreditSystemTotal = {
  system: string;
  total: string;
};

export type SelectionCreditsSummary = {
  count: number;
  unavailableCount: number;
  missingCreditsCount: number;
  /** Exact single total only when count > 0, every chosen course has known credits, and all share one system. */
  exact: CreditSystemTotal | null;
  /** Verifiable totals grouped by credit system, without summing incompatible systems. */
  breakdown: CreditSystemTotal[];
  /** Uniform system across the visible catalog when count === 0, or null if empty/mixed. */
  defaultCatalogSystem: string | null;
};

export { formatCredits };

function normalizeChar(ch: string): string {
  return ch
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/ł/gi, "l")
    .replace(/ø/gi, "o")
    .toLowerCase();
}

/**
 * Accent- and case-insensitive normalization for search matching
 * («Álgebra» -> «algebra», «Łódź» -> «lodz»).
 */
export function normalizeSearchText(value: string): string {
  return normalizeChar(value).replace(/\s+/g, " ").trim();
}

/**
 * Splits `text` into highlighted and plain segments for the first
 * accent-insensitive match of `query`, mapping normalized positions safely
 * back to original string indices.
 */
export function splitHighlightSegments(
  text: string,
  query: string,
): HighlightSegment[] {
  const needle = normalizeSearchText(query);
  if (!needle || !text) {
    return text ? [{ text, match: false }] : [];
  }

  // Map each normalized character back to its [start, end) range in `text`,
  // collapsing consecutive whitespace so multi-word queries match cleanly.
  let normalized = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let offset = 0;
  let lastWasSpace = false;

  for (const symbol of text) {
    const start = offset;
    const end = offset + symbol.length;
    offset = end;

    const mapped = normalizeChar(symbol);
    for (const unit of mapped) {
      if (/\s/.test(unit)) {
        if (normalized.length > 0 && !lastWasSpace) {
          normalized += " ";
          starts.push(start);
          ends.push(end);
          lastWasSpace = true;
        }
      } else {
        normalized += unit;
        starts.push(start);
        ends.push(end);
        lastWasSpace = false;
      }
    }
  }

  const pos = normalized.indexOf(needle);
  if (pos < 0) return [{ text, match: false }];

  const matchStart = starts[pos] ?? 0;
  const matchEnd = ends[pos + needle.length - 1] ?? text.length;
  const segments: HighlightSegment[] = [];
  if (matchStart > 0) {
    segments.push({ text: text.slice(0, matchStart), match: false });
  }
  if (matchEnd > matchStart) {
    segments.push({ text: text.slice(matchStart, matchEnd), match: true });
  }
  if (matchEnd < text.length) {
    segments.push({ text: text.slice(matchEnd), match: false });
  }
  return segments;
}

/**
 * Returns accredited `yearOfStudy` options ONLY when they actually partition
 * the catalog (at least 2 distinct years, or 1 year plus courses without year).
 * Never invents fixed years 1..4.
 */
export function availableYearFilters(
  courses: readonly SelectableOriginCourse[],
): number[] {
  const years = new Set<number>();
  let hasUnknown = false;
  for (const course of courses) {
    if (course.yearOfStudy !== null && course.yearOfStudy > 0) {
      years.add(course.yearOfStudy);
    } else {
      hasUnknown = true;
    }
  }
  const sorted = [...years].sort((a, b) => a - b);
  if (sorted.length >= 2 || (sorted.length === 1 && hasUnknown)) {
    return sorted;
  }
  return [];
}

const ORDERED_PERIODS: readonly AccreditedPeriod[] = ["S1", "S2", "anual"];

/**
 * Returns accredited period options ONLY when they actually partition the
 * catalog (never invents semesters when all courses are unknown or identical).
 */
export function availablePeriodFilters(
  courses: readonly SelectableOriginCourse[],
): AccreditedPeriod[] {
  const present = new Set<AccreditedPeriod>();
  let hasUnknown = false;
  for (const course of courses) {
    if (course.periodNormalized === "desconocido") {
      hasUnknown = true;
    } else {
      present.add(course.periodNormalized);
    }
  }
  const ordered = ORDERED_PERIODS.filter((p) => present.has(p));
  if (ordered.length >= 2 || (ordered.length === 1 && hasUnknown)) {
    return ordered;
  }
  return [];
}

export function filterOriginCourses(
  courses: readonly SelectableOriginCourse[],
  filters: {
    query: string;
    year: number | null;
    period: AccreditedPeriod | null;
  },
): SelectableOriginCourse[] {
  const q = normalizeSearchText(filters.query);
  return courses.filter((course) => {
    if (filters.year !== null && course.yearOfStudy !== filters.year) {
      return false;
    }
    if (filters.period !== null && course.periodNormalized !== filters.period) {
      return false;
    }
    if (!q) return true;
    return (
      normalizeSearchText(course.title).includes(q) ||
      normalizeSearchText(course.code).includes(q) ||
      normalizeSearchText(`${course.title} ${course.code}`).includes(q)
    );
  });
}

/**
 * Computes exact decimal credit totals grouped by credit system using
 * `@ea/engine`'s exact arithmetic (never floating point). Never sums
 * incompatible credit systems or treats missing credits as zero.
 */
export function summarizeSelectedCredits(
  selectedIds: readonly string[],
  availableById: ReadonlyMap<string, SelectableOriginCourse>,
  unavailableById: ReadonlyMap<string, UnavailableSelectedCourse>,
  catalogCourses: readonly SelectableOriginCourse[],
): SelectionCreditsSummary {
  const uniqueIds = [...new Set(selectedIds)];
  const bySystem = new Map<string, string[]>();
  let unavailableCount = 0;
  let missingCreditsCount = 0;

  for (const id of uniqueIds) {
    const available = availableById.get(id);
    if (available) {
      const list = bySystem.get(available.creditsSystem) ?? [];
      list.push(available.creditsValue);
      bySystem.set(available.creditsSystem, list);
      continue;
    }
    unavailableCount += 1;
    const unavailable = unavailableById.get(id);
    if (unavailable?.creditsValue && unavailable.creditsSystem) {
      const list = bySystem.get(unavailable.creditsSystem) ?? [];
      list.push(unavailable.creditsValue);
      bySystem.set(unavailable.creditsSystem, list);
    } else {
      missingCreditsCount += 1;
    }
  }

  const breakdown: CreditSystemTotal[] = [...bySystem.entries()]
    .sort(([left], [right]) => {
      if (left === right) return 0;
      if (left === "ECTS") return -1;
      if (right === "ECTS") return 1;
      return left.localeCompare(right, "es");
    })
    .map(([system, values]) => ({
      system,
      total: sumExactDecimalCredits(values),
    }));

  const exact =
    uniqueIds.length > 0 &&
    missingCreditsCount === 0 &&
    breakdown.length === 1 &&
    breakdown[0]
      ? breakdown[0]
      : null;

  const catalogSystems = new Set(catalogCourses.map((c) => c.creditsSystem));
  const defaultCatalogSystem =
    catalogSystems.size === 1 ? ([...catalogSystems][0] ?? null) : null;

  return {
    count: uniqueIds.length,
    unavailableCount,
    missingCreditsCount,
    exact,
    breakdown,
    defaultCatalogSystem,
  };
}

export function sameCourseSelection(
  left: readonly string[],
  right: readonly string[],
): boolean {
  const a = new Set(left);
  const b = new Set(right);
  if (a.size !== b.size) return false;
  for (const id of a) {
    if (!b.has(id)) return false;
  }
  return true;
}

export function safeGuideUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export function creditDelta(
  saved: SelectionCreditsSummary,
  draft: SelectionCreditsSummary,
) {
  if ((saved.count && !saved.exact) || (draft.count && !draft.exact))
    return null;
  const system = saved.exact?.system ?? draft.exact?.system;
  if (!system || (draft.exact && draft.exact.system !== system)) return null;
  const difference =
    scaledCredits([draft.exact?.total ?? "0"]) -
    scaledCredits([saved.exact?.total ?? "0"]);
  if (!difference) return null;
  const magnitude = decimalString(difference < 0n ? -difference : difference);
  return {
    system,
    value: (difference < 0n ? "−" : "+") + formatCredits(magnitude),
  };
}
