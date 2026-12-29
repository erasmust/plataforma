import {
  type AnalysisStatus,
  compareExactCredits,
  type DestinationScreeningItem,
  formatExactDecimalUnits,
  parseExactDecimalUnits,
  sumExactCredits,
} from "@ea/engine";
import type { MobilityPeriod } from "@ea/mobility";
import type { CellStatus } from "../../_home/matrix";
import { taughtInEnglish } from "../../languages";
import {
  type OfferDeadline,
  offerDeadlines,
  resolveOffer,
} from "../../offer-deadlines";

/**
 * View model of the Explorer (M6-10 and M6-20; ficha approved, D24): the
 * whole offer of the student's call, searchable, filterable and sortable
 * through the URL, with the selected destination in detail. There is no
 * Atlas, city or precedent: no data supports them. The recommended figure
 * appears only where the analysis proves its total (D20).
 */

export type ExplorerFilter = "ingles" | "guias" | "analizados" | "estudio";
/** A column of the table: a chosen course is `asignatura:` and its id. */
export type ExplorerSort =
  "recomendados" | "plazas" | "nombre" | `asignatura:${string}`;
export const EXPLORER_FILTERS: readonly ExplorerFilter[] = [
  "ingles",
  "guias",
  "analizados",
  "estudio",
];
const COLUMN_SORTS = ["recomendados", "plazas", "nombre"] as const;
const COURSE_SORT = "asignatura:";

export type ExplorerStatus =
  DestinationScreeningItem["screeningStatus"] | "sin_oferta";

/** Known factual state shown in the detail panel when a destination has no analysis. */
export type ExplorerUnanalyzedReason =
  "sin_guias" | "sin_candidatas_por_norma" | "sin_oferta" | "sin_registro";

export type ExplorerAnalysis =
  | {
      kind: "resultado";
      recommended: string;
      /** Credits of the conditional blocks: still to be cleared up. */
      open: string;
      total: string;
      system: string;
      href: string;
    }
  | {
      kind:
        | "a_revisar"
        | "sin_comparar"
        | "parcial"
        | "analizando"
        | "fallido"
        /** Asked before the current selection of courses. */
        | "anterior";
      href: string;
    }
  | { kind: "sin_analisis"; reason: ExplorerUnanalyzedReason };

/** Dimension evaluated by a centre rule in the Explorer. */
export type ExplorerRuleDimension = "periodo" | "idioma";

/** Verdict produced by a centre rule in the Explorer. */
export type ExplorerRuleVerdict =
  "cumple" | "no_cumple" | "no_se_puede_comprobar";

/** Destination course edition backed by a rule verdict. */
export type ExplorerRuleCourse = {
  courseId: string;
  editionId: string;
  code: string;
  title: string;
  academicYear: string | null;
};

/**
 * A rule of the student's centre that backs a period or language verdict,
 * grouping identical per-course citations while preserving course/edition
 * traceability and keeping genuine destination-level rules without a
 * per-course counterpart.
 */
export type ExplorerRule = {
  key: string;
  ruleId: string;
  dimension: ExplorerRuleDimension;
  verdict: ExplorerRuleVerdict;
  reason: string | null;
  sourceUrl: string;
  sourceQuote: string;
  courses: ExplorerRuleCourse[];
};

export type ExplorerOffer = {
  offerId: string;
  programme: string;
  call: string;
  academicYear: string;
  places: number;
  destinationCentreName: string | null;
  sourceUrl: string;
  sourceQuote: string;
  agreementSourceUrl: string;
  agreementSourceQuote: string;
  callSourceUrl: string;
  callSourceQuote: string;
  months: string | null;
  languages: string[];
  languageRequirement: string | null;
};

export type ExplorerRow = {
  id: string;
  name: string;
  code: string;
  country: string;
  status: ExplorerStatus;
  inStudy: boolean;
  interestId: string | null;
  /** The offer whose conditions are shown, if it is a single one. */
  offerId: string | null;
  /** The offer the student saved, even if it is no longer published. */
  savedOfferId: string | null;
  notes: string | null;
  priority: number | null;
  /** Why the screening gave this status, as the engine words it. */
  notice: string | null;
  places: number;
  months: string | null;
  languages: string[];
  languageRequirement: string | null;
  /** Taught in English, or null when its guides do not let it be known. */
  english: boolean | null;
  guideEvidence: DestinationScreeningItem["guideEvidence"] | null;
  period: string | null;
  languageFit: string | null;
  coverage: { status: string; withContents: number; total: number } | null;
  /** Courses of the destination that the screening keeps or excludes. */
  candidates: {
    total: number;
    confirmed: number;
    unconfirmed: number;
    excluded: number;
  } | null;
  offers: ExplorerOffer[];
  /** Total published offers for this destination institution before saved-offer scoping. */
  offerCount: number;
  analysis: ExplorerAnalysis;
  deadlines: OfferDeadline[];
  missingOffer: boolean;
  href: string;
  selected: boolean;
};

/** The open destination, which also shows what decides its verdicts. */
export type ExplorerDetail = ExplorerRow & {
  /** Rules behind the period and language verdicts, with their source. */
  rules: ExplorerRule[];
};

/** Three destinations still fit side by side on a phone. */
export const MAX_COMPARED = 3;
export const MIN_COMPARED = 2;

/**
 * The rows with today's figures only: what was analysed for another selection
 * of courses is not compared, counted nor suggested.
 */
export function currentRows(
  rows: readonly ExplorerRow[],
  outdated: ReadonlyMap<string, string>,
): ExplorerRow[] {
  return rows.map((row) => {
    const href = outdated.get(row.id);
    return href ? { ...row, analysis: { kind: "anterior", href } } : row;
  });
}

/** The finalists of the student, in their order (M6-25). */
export function finalistIds(
  rows: readonly Pick<ExplorerRow, "id" | "priority">[],
): string[] {
  return rows
    .filter((r) => r.priority !== null && r.priority <= MAX_COMPARED)
    .toSorted((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
    .map((r) => r.id)
    .slice(0, MAX_COMPARED);
}

export type ExplorerQuery = {
  q: string;
  filters: ExplorerFilter[];
  sort: ExplorerSort;
  /** The column the other way round. What is unknown stays last. */
  reversed: boolean;
  /** Chosen courses a destination cannot be left without. */
  must: string[];
  /** Destination in detail; none until the student opens one. */
  selected: string | null;
  /** Destinations ticked to compare, in the order they were chosen. */
  compare: string[];
  /** The side-by-side view instead of the table. */
  faceToFace: boolean;
  /** Side by side, only the rows that differ. */
  onlyChanges: boolean;
};

/**
 * Why a destination is outside the current search. Missing data has its own
 * reason, so what is unknown never reads as a mismatch.
 */
export type ExplorerOutsideReason =
  | "busqueda"
  | "sin_ingles"
  | "ingles_sin_confirmar"
  | "guias_incompletas"
  | "sin_guias"
  | "sin_oferta"
  | "sin_asignatura"
  | "sin_analisis";

export type ExplorerOutside = {
  id: string;
  name: string;
  country: string;
  reasons: ExplorerOutsideReason[];
  /** Indispensable courses its analysis found nothing for. */
  lackedCourses: string[];
  /** Its detail, without the search that hides it. */
  href: string;
};

export type ExplorerInput = {
  screening: readonly DestinationScreeningItem[];
  interests: readonly {
    id: string;
    destinationInstitutionId: string;
    offerId: string | null;
    priority: number | null;
    notes: string | null;
  }[];
  /** Studied destinations that are not in the screening (no offer). */
  extraInstitutions: readonly {
    id: string;
    code: string;
    name: string;
    country: string;
  }[];
  analyses: readonly {
    id: string;
    destinationInstitutionId: string;
    status: AnalysisStatus;
    isPartial: boolean;
    createdAt: Date;
    blocks: readonly { status: string; originCreditsTotal: string }[];
  }[];
  /** Proven origin total of each latest analysis (D20), by analysis id. */
  totals: ReadonlyMap<string, { credits: string; system: string } | null>;
  /** How a chosen course fits in a destination, if it was analysed. */
  fitOf?: (destinationId: string, courseId: string) => CellStatus | undefined;
  query: ExplorerQuery;
  /** Section path, `/estudiante/comparar`. */
  path: string;
};

export type ExplorerEmptyKind =
  "sin_oferta" | "sin_estudio" | "sin_coincidencias";

export type ExplorerContextSummary = {
  degree: string | null;
  period: MobilityPeriod;
  languages: readonly string[];
  courseCount: number;
  /** Exact total only when every selected course has verified credits in one system (D20). */
  credits: { total: string; system: string } | null;
  /** Selected courses that currently have no published guide. */
  missingGuides: number;
  outsidePlan: number;
  /** Without a known plan: neither outside it nor without a guide. */
  planUnknown: number;
};

/**
 * Latest-analysis coverage across unique offered destinations (M7-01, #415):
 * stable under search/filters, excludes studied destinations outside the call,
 * counts unique universities rather than offers, and separates completed
 * analyses (even without a proven D20 total or recommended credits) from
 * partial ones without counting queued/running/failed/needs_review attempts.
 */
export type ExplorerAnalysisCoverage = {
  offered: number;
  completed: number;
  partial: number;
  hasMultipleOffers: boolean;
};

export type ExplorerView = {
  rows: ExplorerRow[];
  /** Destinations the search or the filters leave out, with the reason. */
  outside: ExplorerOutside[];
  /** Destinations ticked to compare, whatever the filters. */
  compared: ExplorerRow[];
  /** One destination can be missing evidence for both filters. */
  hiddenForMissingData: { total: number; ingles: number; guias: number };
  /** All destinations of the offer, before filters. */
  offered: number;
  /** Analysis coverage over unique offered destinations, stable under filters. */
  analysisCoverage: ExplorerAnalysisCoverage;
  /** All destinations available before search and filters (offer + extra studied). */
  totalCount: number;
  /** Destinations marked as «en estudio», before search and filters. */
  studyCount: number;
  /** Why `rows` is empty, or null when at least one destination matches. */
  emptyKind: ExplorerEmptyKind | null;
  academicYear: string | null;
  detail: ExplorerDetail | null;
  query: ExplorerQuery;
};

/**
 * Real reminder of the student's context and origin selection for the Explorer
 * header (#223, D20): shows exact credits only when every selected course has
 * verified credits in a single credit system. Never estimates or mixes systems.
 */
export function explorerContextSummary(input: {
  degree: string | null;
  period: MobilityPeriod;
  languages: readonly string[];
  originCourseIds: readonly string[];
  outsidePlan?: ReadonlySet<string>;
  /** False without a study plan to look for the chosen courses in. */
  planKnown?: boolean;
  originEditions: readonly {
    courseId: string;
    creditsValue: string;
    creditsSystem: string;
  }[];
}): ExplorerContextSummary {
  const uniqueCourseIds = [...new Set(input.originCourseIds)];
  const courseCount = uniqueCourseIds.length;
  if (courseCount === 0) {
    return {
      degree: input.degree,
      period: input.period,
      languages: input.languages,
      courseCount: 0,
      credits: null,
      missingGuides: 0,
      outsidePlan: 0,
      planUnknown: 0,
    };
  }

  const editionByCourse = new Map(
    input.originEditions.map((edition) => [edition.courseId, edition]),
  );
  const matched = uniqueCourseIds
    .map((id) => editionByCourse.get(id))
    .filter(
      (
        edition,
      ): edition is {
        courseId: string;
        creditsValue: string;
        creditsSystem: string;
      } => edition !== undefined,
    );
  const outsidePlan = uniqueCourseIds.filter(
    (id) => !editionByCourse.has(id) && input.outsidePlan?.has(id),
  ).length;
  const unexplained = courseCount - matched.length - outsidePlan;
  const planUnknown = input.planKnown === false ? unexplained : 0;
  const missingGuides = unexplained - planUnknown;

  let credits: { total: string; system: string } | null = null;
  if (
    matched.length === courseCount &&
    matched.every(
      (e) =>
        e.creditsValue.trim().length > 0 && e.creditsSystem.trim().length > 0,
    )
  ) {
    const systems = new Set(matched.map((e) => e.creditsSystem.trim()));
    if (systems.size === 1) {
      const system = [...systems][0];
      if (system) {
        try {
          credits = {
            total: sumExactCredits(matched.map((e) => e.creditsValue)),
            system,
          };
        } catch {
          credits = null;
        }
      }
    }
  }

  return {
    degree: input.degree,
    period: input.period,
    languages: input.languages,
    courseCount,
    credits,
    missingGuides,
    outsidePlan,
    planUnknown,
  };
}

const regions = new Intl.DisplayNames(["es"], { type: "region" });

/** «CZ» → «Chequia»; anything that is not a region code stays as it is. */
export function countryName(country: string): string {
  if (!/^[A-Za-z]{2}$/.test(country)) return country;
  try {
    return regions.of(country.toUpperCase()) ?? country;
  } catch {
    return country;
  }
}

/** «5.00» → «5»; «5,5» stays readable. Free text is kept. */
export function formatMonths(months: string | null): string | null {
  if (!months) return null;
  const n = Number(months.replace(",", "."));
  return Number.isFinite(n) ? String(n).replace(".", ",") : months;
}

/** «Ingles», «inglés», «English»… compared without case or accents. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

export type ExplorerSearchParams = Partial<
  Record<
    | "q"
    | "filtro"
    | "orden"
    | "sentido"
    | "imprescindibles"
    | "destino"
    | "elegidos"
    | "vista"
    | "cambios",
    string | string[]
  >
>;

/** Reads the URL query, ignoring anything unknown. */
export function parseExplorerQuery(
  params: ExplorerSearchParams,
): ExplorerQuery {
  const one = (v: string | string[] | undefined) =>
    typeof v === "string" ? v : Array.isArray(v) ? (v[0] ?? "") : "";
  const filters = one(params.filtro)
    .split(",")
    .filter((f): f is ExplorerFilter =>
      (EXPLORER_FILTERS as readonly string[]).includes(f),
    );
  const sort = one(params.orden);
  return {
    q: one(params.q).slice(0, 100),
    filters: [...new Set(filters)],
    sort:
      (COLUMN_SORTS as readonly string[]).includes(sort) ||
      sort.startsWith(COURSE_SORT)
        ? (sort as ExplorerSort)
        : "recomendados",
    reversed: one(params.sentido) === "inverso",
    must: [...new Set(one(params.imprescindibles).split(",").filter(Boolean))],
    selected: one(params.destino) || null,
    // Up to three, once it is known which ones are still there (explorerView).
    compare: [...new Set(one(params.elegidos).split(",").filter(Boolean))],
    faceToFace: one(params.vista) === "comparar",
    onlyChanges: one(params.cambios) === "1",
  };
}

/** The query without the courses that are no longer chosen (a kept link). */
export function forChosenCourses(
  query: ExplorerQuery,
  isChosen: (courseId: string) => boolean,
): ExplorerQuery {
  const lost =
    query.sort.startsWith(COURSE_SORT) &&
    !isChosen(query.sort.slice(COURSE_SORT.length));
  return {
    ...query,
    ...(lost ? { sort: "recomendados", reversed: false } : {}),
    must: query.must.filter(isChosen),
  };
}

/** The URL of the Explorer with a changed query; side by side is its own page. */
export function explorerHref(
  path: string,
  query: ExplorerQuery,
  change: Partial<ExplorerQuery> = {},
): string {
  const next = { ...query, ...change };
  const params = new URLSearchParams();
  if (next.q) params.set("q", next.q);
  if (next.filters.length) params.set("filtro", next.filters.join(","));
  if (next.sort !== "recomendados") params.set("orden", next.sort);
  if (next.reversed) params.set("sentido", "inverso");
  if (next.must.length) params.set("imprescindibles", next.must.join(","));
  if (next.selected) params.set("destino", next.selected);
  // Side by side, no choice at all would bring the finalists back.
  if (next.compare.length || next.faceToFace)
    params.set("elegidos", next.compare.join(","));
  if (next.faceToFace && next.onlyChanges) params.set("cambios", "1");
  const search = params.toString();
  const page = next.faceToFace ? `${path}/frente-a-frente` : path;
  return search ? `${page}?${search}` : page;
}

/** The URL that orders by a column or, if it already does, turns it round. */
export function sortHref(
  path: string,
  query: ExplorerQuery,
  sort: ExplorerSort,
): string {
  return explorerHref(path, query, {
    sort,
    reversed: query.sort === sort && !query.reversed,
  });
}

/** The URL that makes a course indispensable or stops it from being so. */
export function mustHref(
  path: string,
  query: ExplorerQuery,
  courseId: string,
): string {
  return explorerHref(path, query, {
    must: query.must.includes(courseId)
      ? query.must.filter((other) => other !== courseId)
      : [...query.must, courseId],
    selected: null,
  });
}

/** The URL that adds a destination to the comparison or takes it out. */
export function compareHref(
  path: string,
  query: ExplorerQuery,
  id: string,
): string {
  return explorerHref(path, query, {
    compare: query.compare.includes(id)
      ? query.compare.filter((other) => other !== id)
      : [...query.compare, id].slice(0, MAX_COMPARED),
  });
}

const DIMENSION_RANK: Record<ExplorerRuleDimension, number> = {
  periodo: 0,
  idioma: 1,
};

const VERDICT_RANK: Record<ExplorerRuleVerdict, number> = {
  no_cumple: 0,
  no_se_puede_comprobar: 1,
  cumple: 2,
};

const cleanText = (value: string | null | undefined): string =>
  typeof value === "string" ? value.trim() : "";

const compareText = (left: string, right: string): number =>
  left < right ? -1 : Number(left > right);

// Built once: `localeCompare` with options sets up the locale on every call.
const naturalOrder = new Intl.Collator("es", {
  numeric: true,
  sensitivity: "base",
});

const compareOptionalLocale = (left: string, right: string): number => {
  if (Boolean(left) !== Boolean(right)) return left ? -1 : 1;
  return naturalOrder.compare(left, right) || compareText(left, right);
};

/** Stable deduplication and React key for a course edition under a rule. */
export function ruleCourseKey(course: ExplorerRuleCourse): string {
  if (course.editionId || course.courseId) {
    return JSON.stringify(["id", course.editionId, course.courseId]);
  }
  return JSON.stringify([
    "meta",
    course.code,
    course.title,
    course.academicYear ?? "",
  ]);
}

/** Human-readable course/edition label tolerant of incomplete metadata. */
export function formatRuleCourse(
  course: ExplorerRuleCourse,
  unnamedFallback: string,
): string {
  const base =
    course.code && course.title
      ? `${course.code} · ${course.title}`
      : course.code || course.title || unnamedFallback;
  const year = course.academicYear
    ? course.academicYear.replace("-", "/")
    : null;
  return year ? `${base} (${year})` : base;
}

function normalizeRuleCourse(
  course: DestinationScreeningItem["courses"][number],
): ExplorerRuleCourse {
  const academicYear = cleanText(course.academicYear);
  return {
    courseId: cleanText(course.courseId),
    editionId: cleanText(course.editionId),
    code: cleanText(course.code),
    title: cleanText(course.title),
    academicYear: academicYear || null,
  };
}

function ruleMatchKey(
  dimension: ExplorerRuleDimension,
  ruleId: string,
  sourceUrl: string,
  sourceQuote: string,
): string {
  return ruleId
    ? JSON.stringify([dimension, "id", ruleId])
    : JSON.stringify([dimension, "src", sourceUrl, sourceQuote]);
}

function resolveCitationReason(
  citation: DestinationScreeningItem["period"]["citations"][number],
  compat: DestinationScreeningItem["period"],
): string | null {
  const own = cleanText(citation.reason);
  if (own) return own;
  if (
    citation.verdict === "no_se_puede_comprobar" &&
    (compat.status === "desconocido" ||
      compat.status === "no_se_puede_comprobar")
  ) {
    const fallback = cleanText(compat.reason);
    return fallback || null;
  }
  return null;
}

function compareRuleCourses(
  left: ExplorerRuleCourse,
  right: ExplorerRuleCourse,
): number {
  return (
    compareOptionalLocale(left.code, right.code) ||
    compareOptionalLocale(left.title, right.title) ||
    compareOptionalLocale(left.academicYear ?? "", right.academicYear ?? "") ||
    compareText(left.editionId, right.editionId) ||
    compareText(left.courseId, right.courseId)
  );
}

function compareRules(left: ExplorerRule, right: ExplorerRule): number {
  return (
    DIMENSION_RANK[left.dimension] - DIMENSION_RANK[right.dimension] ||
    VERDICT_RANK[left.verdict] - VERDICT_RANK[right.verdict] ||
    compareText(left.ruleId, right.ruleId) ||
    compareText(left.reason ?? "", right.reason ?? "") ||
    compareText(left.sourceUrl, right.sourceUrl) ||
    compareText(left.sourceQuote, right.sourceQuote) ||
    (left.courses.length === 0 ? 1 : 0) - (right.courses.length === 0 ? 1 : 0)
  );
}

type RuleAccumulator = {
  rule: ExplorerRule;
  courseKeys: Set<string>;
};

type RuleEntryParams = {
  scope: "course" | "aggregate";
  dimension: ExplorerRuleDimension;
  citation: DestinationScreeningItem["period"]["citations"][number];
  compat: DestinationScreeningItem["period"];
  course: ExplorerRuleCourse | null;
};

function addRuleEntry(
  groups: Map<string, RuleAccumulator>,
  params: RuleEntryParams,
): void {
  const ruleId = cleanText(params.citation.ruleId);
  const sourceUrl = cleanText(params.citation.sourceUrl);
  const sourceQuote = cleanText(params.citation.sourceQuote);
  const reason = resolveCitationReason(params.citation, params.compat);
  const key = JSON.stringify([
    params.scope,
    params.dimension,
    ruleId,
    params.citation.verdict,
    reason,
    sourceUrl,
    sourceQuote,
  ]);

  let acc = groups.get(key);
  if (!acc) {
    acc = {
      rule: {
        key,
        ruleId,
        dimension: params.dimension,
        verdict: params.citation.verdict,
        reason,
        sourceUrl,
        sourceQuote,
        courses: [],
      },
      courseKeys: new Set<string>(),
    };
    groups.set(key, acc);
  }

  if (!params.course) return;
  const cKey = ruleCourseKey(params.course);
  if (acc.courseKeys.has(cKey)) return;
  acc.courseKeys.add(cKey);
  acc.rule.courses.push(params.course);
}

function citationMatchKey(
  dimension: ExplorerRuleDimension,
  citation: DestinationScreeningItem["period"]["citations"][number],
): string {
  return ruleMatchKey(
    dimension,
    cleanText(citation.ruleId),
    cleanText(citation.sourceUrl),
    cleanText(citation.sourceQuote),
  );
}

function rulesOf(item: DestinationScreeningItem): ExplorerRule[] {
  const groups = new Map<string, RuleAccumulator>();
  const courseRuleKeys = new Set<string>();

  for (const rawCourse of item.courses) {
    const course = normalizeRuleCourse(rawCourse);
    const dims = [
      ["periodo", rawCourse.period],
      ["idioma", rawCourse.language],
    ] as const;
    for (const [dimension, compat] of dims) {
      for (const citation of compat.citations) {
        courseRuleKeys.add(citationMatchKey(dimension, citation));
        addRuleEntry(groups, {
          scope: "course",
          dimension,
          citation,
          compat,
          course,
        });
      }
    }
  }

  const aggregateDims = [
    ["periodo", item.period],
    ["idioma", item.language],
  ] as const;
  for (const [dimension, compat] of aggregateDims) {
    for (const citation of compat.citations) {
      if (courseRuleKeys.has(citationMatchKey(dimension, citation))) continue;
      addRuleEntry(groups, {
        scope: "aggregate",
        dimension,
        citation,
        compat,
        course: null,
      });
    }
  }

  return [...groups.values()]
    .map(({ rule }) => ({
      ...rule,
      courses: [...rule.courses].sort(compareRuleCourses),
    }))
    .sort(compareRules);
}

function toExplorerOffer(
  o: DestinationScreeningItem["offers"][number],
): ExplorerOffer {
  const agreementSourceQuote = cleanText(o.agreementSourceQuote);
  return {
    offerId: o.offerId,
    programme: o.programmeName,
    call: o.callTitle,
    academicYear: o.academicYear,
    places: o.places,
    destinationCentreName: agreementSourceQuote
      ? cleanText(o.destinationCentreName) || null
      : null,
    sourceUrl: cleanText(o.sourceUrl),
    sourceQuote: cleanText(o.sourceQuote),
    agreementSourceUrl: cleanText(o.agreementSourceUrl),
    agreementSourceQuote,
    callSourceUrl: cleanText(o.callSourceUrl),
    callSourceQuote: cleanText(o.callSourceQuote),
    months: formatMonths(o.months),
    languages: o.languages,
    languageRequirement: o.languageRequirement,
  };
}

function unanalyzedReasonOf(status: ExplorerStatus): ExplorerUnanalyzedReason {
  if (
    status === "sin_guias" ||
    status === "sin_candidatas_por_norma" ||
    status === "sin_oferta"
  ) {
    return status;
  }
  return "sin_registro";
}

function computeAnalysisCoverage(
  screening: readonly DestinationScreeningItem[],
  latest: ReadonlyMap<string, ExplorerInput["analyses"][number]>,
): ExplorerAnalysisCoverage {
  const offeredById = new Map<string, number>();
  for (const item of screening) {
    offeredById.set(
      item.destinationInstitutionId,
      (offeredById.get(item.destinationInstitutionId) ?? 0) +
        item.offers.length,
    );
  }
  let completed = 0;
  let partial = 0;
  let hasMultipleOffers = false;
  for (const [id, offerCount] of offeredById) {
    if (offerCount > 1) hasMultipleOffers = true;
    const latestAnalysis = latest.get(id);
    if (latestAnalysis?.status !== "completed") continue;
    if (latestAnalysis.isPartial) partial += 1;
    else completed += 1;
  }
  return {
    offered: offeredById.size,
    completed,
    partial,
    hasMultipleOffers,
  };
}

function screeningYear(screening: ExplorerInput["screening"]) {
  const current = screening.some((item) => item.guideEvidence !== undefined);
  const years = new Set(
    current
      ? screening.map(
          (item) => item.guideEvidence?.requestedAcademicYear ?? null,
        )
      : screening.flatMap((item) =>
          item.offers.map((offer) => offer.academicYear),
        ),
  );
  return years.size === 1 ? (years.values().next().value ?? null) : null;
}

/** One guide in English is enough; to rule it out, all of them must say so. */
function englishOf(item: DestinationScreeningItem): boolean | null {
  const evidence = item.guideEvidence;
  const guides = evidence
    ? [
        evidence.teachingLanguages,
        ...(evidence.editionsWithoutTeachingLanguage > 0 ? [[]] : []),
      ]
    : item.courses.map((course) => course.languages);
  const answers = guides.map(taughtInEnglish);
  if (answers.includes(true)) return true;
  return answers.length === 0 || answers.includes(null) ? null : false;
}

function missingCounts(
  matches: ExplorerRow[],
  visible: ExplorerRow[],
  filters: ExplorerFilter[],
) {
  const shown = new Set(visible.map((row) => row.id));
  const ingles = new Set<string>();
  const guias = new Set<string>();
  for (const row of matches) {
    if (shown.has(row.id)) continue;
    if (filters.includes("estudio") && !row.inStudy) continue;
    if (filters.includes("analizados") && row.analysis.kind === "sin_analisis")
      continue;
    if (filters.includes("ingles") && !row.english) {
      if (row.english === false) continue;
      ingles.add(row.id);
    }
    if (filters.includes("guias") && row.coverage?.status !== "disponible")
      guias.add(row.id);
  }
  return {
    total: new Set([...ingles, ...guias]).size,
    ingles: ingles.size,
    guias: guias.size,
  };
}

function outsideReasons(
  row: ExplorerRow,
  matchesSearch: boolean,
  filters: readonly ExplorerFilter[],
  lacksCourse: boolean,
): ExplorerOutsideReason[] {
  const reasons: ExplorerOutsideReason[] = [];
  if (!matchesSearch) reasons.push("busqueda");
  if (lacksCourse) reasons.push("sin_asignatura");
  if (filters.includes("ingles") && !row.english)
    reasons.push(row.english === null ? "ingles_sin_confirmar" : "sin_ingles");
  if (filters.includes("guias") && row.coverage?.status !== "disponible")
    reasons.push(
      row.coverage === null
        ? "sin_oferta"
        : row.coverage.status === "parcial"
          ? "guias_incompletas"
          : "sin_guias",
    );
  if (filters.includes("analizados") && row.analysis.kind === "sin_analisis")
    reasons.push("sin_analisis");
  return reasons;
}

export function explorerView(input: ExplorerInput): ExplorerView {
  const interestBy = new Map(
    input.interests.map((i) => [i.destinationInstitutionId, i]),
  );
  const latest = new Map<string, ExplorerInput["analyses"][number]>();
  for (const a of input.analyses) {
    const best = latest.get(a.destinationInstitutionId);
    if (!best || a.createdAt > best.createdAt)
      latest.set(a.destinationInstitutionId, a);
  }
  const analysisCoverage = computeAnalysisCoverage(input.screening, latest);

  const analysisOf = (id: string, status: ExplorerStatus): ExplorerAnalysis => {
    const a = latest.get(id);
    if (!a) return { kind: "sin_analisis", reason: unanalyzedReasonOf(status) };
    const href = `/estudiante/analisis/${a.id}`;
    if (a.status === "queued" || a.status === "running")
      return { kind: "analizando", href };
    if (a.status === "failed") return { kind: "fallido", href };
    // A proven historical total cannot make a superseded result current.
    if (a.status === "needs_review") return { kind: "a_revisar", href };
    if (a.isPartial) return { kind: "parcial", href };
    const total = input.totals.get(a.id);
    if (!total) return { kind: "sin_comparar", href };
    const creditsOf = (status: string) => {
      const credits = a.blocks
        .filter((b) => b.status === status)
        .map((b) => b.originCreditsTotal);
      return credits.length ? sumExactCredits(credits) : "0";
    };
    return {
      kind: "resultado",
      recommended: creditsOf("recomendada"),
      open: creditsOf("condicional"),
      total: total.credits,
      system: total.system,
      href,
    };
  };

  const base = (
    id: string,
    status: ExplorerStatus,
  ): Pick<
    ExplorerRow,
    | "inStudy"
    | "interestId"
    | "offerId"
    | "savedOfferId"
    | "notes"
    | "priority"
    | "analysis"
    | "href"
  > => {
    const interest = interestBy.get(id);
    return {
      inStudy: interest !== undefined,
      interestId: interest?.id ?? null,
      offerId: interest?.offerId ?? null,
      savedOfferId: interest?.offerId ?? null,
      notes: interest?.notes?.trim() ? interest.notes : null,
      priority: interest?.priority ?? null,
      analysis: analysisOf(id, status),
      href: "",
    };
  };

  const screened: ExplorerRow[] = input.screening.map((item) => {
    const b = base(item.destinationInstitutionId, item.screeningStatus);
    const { offer, scoped, missingOffer } = resolveOffer(
      item.offers,
      b.offerId,
    );
    return {
      ...b,
      id: item.destinationInstitutionId,
      name: item.destinationInstitutionName,
      code: item.destinationInstitutionCode,
      country: countryName(item.destinationInstitutionCountry),
      status: item.screeningStatus,
      notice: item.notice || null,
      offerId: offer?.offerId ?? null,
      missingOffer,
      places: offer && item.offers.length > 1 ? offer.places : item.totalPlaces,
      months: formatMonths(offer?.months ?? null),
      languages: [...new Set(offer?.languages.filter(Boolean) ?? [])],
      languageRequirement: offer?.languageRequirement ?? null,
      guideEvidence: item.guideEvidence ?? null,
      english: englishOf(item),
      period: item.period.status,
      languageFit: item.language.status,
      coverage: {
        status: item.coverage.status,
        withContents: item.coverage.editionsWithContents,
        total: item.coverage.totalCurrentEditions,
      },
      candidates: {
        total: item.candidateCount,
        confirmed: item.confirmedCandidateCount,
        unconfirmed: item.unconfirmedCount,
        excluded: item.excludedByRuleCount,
      },
      offers: (missingOffer ? item.offers : scoped).map(toExplorerOffer),
      offerCount: item.offers.length,
      deadlines: offerDeadlines(scoped),
      selected: false,
    };
  });
  const screenedIds = new Set(screened.map((r) => r.id));
  const extra: ExplorerRow[] = input.extraInstitutions
    .filter((i) => !screenedIds.has(i.id) && interestBy.has(i.id))
    .map((i) => ({
      ...base(i.id, "sin_oferta"),
      id: i.id,
      name: i.name,
      code: i.code,
      country: countryName(i.country),
      status: "sin_oferta",
      notice: null,
      places: 0,
      months: null,
      languages: [],
      languageRequirement: null,
      english: null,
      guideEvidence: null,
      period: null,
      languageFit: null,
      coverage: null,
      candidates: null,
      offers: [],
      offerCount: 0,
      missingOffer: Boolean(interestBy.get(i.id)?.offerId),
      deadlines: [],
      selected: false,
    }));

  const needle = normalize(input.query.q);
  const test: Record<ExplorerFilter, (r: ExplorerRow) => boolean> = {
    ingles: (r) => r.english === true,
    guias: (r) => r.coverage?.status === "disponible",
    analizados: (r) => r.analysis.kind !== "sin_analisis",
    estudio: (r) => r.inStudy,
  };
  // Only an analysis that found nothing leaves a destination out: what is
  // not known never does.
  const lackedCourses = (r: ExplorerRow) =>
    input.query.must.filter((id) => input.fitOf?.(r.id, id) === "sin_cubrir");
  const lacksCourse = (r: ExplorerRow) => lackedCourses(r).length > 0;
  const byName = (a: ExplorerRow, b: ExplorerRow) =>
    a.name.localeCompare(b.name, "es");
  /** Value of the column that orders; null when it is not known. */
  const rankOf = (r: ExplorerRow): number | null => {
    const { sort } = input.query;
    if (sort === "plazas") return r.status === "sin_oferta" ? null : r.places;
    if (sort === "recomendados")
      return r.analysis.kind === "resultado"
        ? Number(r.analysis.recommended)
        : null;
    const status = input.fitOf?.(r.id, sort.slice(COURSE_SORT.length));
    return (status && FIT_RANK[status]) ?? null;
  };
  // What is conditional only breaks ties between the same recommended credits.
  const openOf = (r: ExplorerRow) =>
    input.query.sort === "recomendados" && r.analysis.kind === "resultado"
      ? Number(r.analysis.open)
      : 0;
  const turn = input.query.reversed ? -1 : 1;
  const inOrder = (a: ExplorerRow, b: ExplorerRow) => {
    if (input.query.sort === "nombre") return turn * byName(a, b);
    const [x, y] = [rankOf(a), rankOf(b)];
    if (x === null || y === null)
      return Number(x === null) - Number(y === null) || byName(a, b);
    return turn * (y - x || openOf(b) - openOf(a)) || byName(a, b);
  };

  const all = [...screened, ...extra];
  const byId = new Map(all.map((r) => [r.id, r]));
  const compared = input.query.compare
    .flatMap((id) => byId.get(id) ?? [])
    .slice(0, MAX_COMPARED);
  // Ids that are not in the offer any more leave the comparison.
  const query: ExplorerQuery = {
    ...input.query,
    compare: compared.map((r) => r.id),
    faceToFace: input.query.faceToFace && compared.length >= MIN_COMPARED,
  };
  const inSearch = (r: ExplorerRow) =>
    !needle ||
    [r.name, r.code, r.country].some((f) => normalize(f).includes(needle));
  const matches = all.filter(inSearch);
  const rows = matches
    .filter((r) => query.filters.every((f) => test[f](r)) && !lacksCourse(r))
    .sort(inOrder);

  const selectedId = rows.find((r) => r.id === query.selected)?.id ?? null;
  const detailHref = (id: string, change: Partial<ExplorerQuery> = {}) =>
    explorerHref(input.path, query, {
      ...change,
      selected: id,
      faceToFace: false,
    });
  // Only the open destination shows its rules, and ordering them is costly.
  const selectedItem = input.screening.find(
    (item) => item.destinationInstitutionId === selectedId,
  );
  const withLinks = rows.map((r) => ({
    ...r,
    href: detailHref(r.id),
    selected: r.id === selectedId,
  }));
  const selectedRow = withLinks.find((r) => r.selected);
  // «Solo en estudio» is a view of its own: what was never saved is not
  // something the search left out.
  const universe = query.filters.includes("estudio")
    ? all.filter((r) => r.inStudy)
    : all;
  const outside = universe
    .map((r) => ({
      id: r.id,
      name: r.name,
      country: r.country,
      reasons: outsideReasons(r, inSearch(r), query.filters, lacksCourse(r)),
      lackedCourses: lackedCourses(r),
      href: detailHref(r.id, { q: "", filters: [], must: [] }),
    }))
    .filter((r) => r.reasons.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name, "es"));

  const studyCount = all.filter((r) => r.inStudy).length;
  const emptyKind: ExplorerEmptyKind | null =
    withLinks.length > 0
      ? null
      : all.length === 0
        ? "sin_oferta"
        : query.filters.includes("estudio") && studyCount === 0 && !needle
          ? "sin_estudio"
          : "sin_coincidencias";

  return {
    rows: withLinks,
    outside,
    compared: compared.map((r) => ({
      ...r,
      href: detailHref(r.id, { q: "", filters: [], must: [] }),
    })),
    hiddenForMissingData: missingCounts(matches, rows, query.filters),
    offered: analysisCoverage.offered,
    analysisCoverage,
    totalCount: all.length,
    studyCount,
    emptyKind,
    academicYear: screeningYear(input.screening),
    detail: selectedRow
      ? { ...selectedRow, rules: selectedItem ? rulesOf(selectedItem) : [] }
      : null,
    query: { ...query, selected: selectedId },
  };
}

/** Order of a course column; what was not evaluated has no place in it. */
const FIT_RANK: Partial<Record<CellStatus, number>> = {
  recomendada: 2,
  condicional: 1,
  sin_cubrir: 0,
};

export type ExplorerAnswer = {
  /** Destinations with recommended credits among the proven results. */
  withCredits: number;
  results: number;
  /** The one with most recommended credits; null when several tie. */
  best: {
    name: string;
    recommended: string;
    total: string;
    system: string;
  } | null;
};

/** What the table answers to the sentence above it. Only proven totals. */
export function explorerAnswer(rows: readonly ExplorerRow[]): ExplorerAnswer {
  const results = rows.flatMap(({ name, analysis: a }) =>
    a.kind === "resultado"
      ? [
          {
            name,
            recommended: a.recommended,
            total: a.total,
            system: a.system,
          },
        ]
      : [],
  );
  const found = results.filter((r) => Number(r.recommended) > 0);
  const most = Math.max(...found.map((r) => Number(r.recommended)));
  const top = found.filter((r) => Number(r.recommended) === most);
  return {
    withCredits: found.length,
    results: results.length,
    best: top.length === 1 ? (top[0] ?? null) : null,
  };
}

/**
 * What a side-by-side view can say in one sentence. It only counts estimated
 * credits, never which destination is better: `lead` needs every total proven
 * over the same selection.
 */
export type ComparisonVerdict =
  | { kind: "incompleto"; names: string[] }
  | { kind: "distinta_base" | "ninguno" | "empate" }
  | {
      kind: "ventaja";
      name: string;
      /** The next one, and how many recommended credits fewer it has. */
      other: string;
      credits: string;
      recommended: string;
      total: string;
      system: string;
    };

export function comparisonVerdict(
  rows: readonly Pick<ExplorerRow, "name" | "analysis">[],
): ComparisonVerdict {
  const results = rows.flatMap(({ name, analysis: a }) =>
    a.kind === "resultado" ? [{ name, ...a }] : [],
  );
  if (results.length < rows.length)
    return {
      kind: "incompleto",
      names: rows
        .filter((r) => r.analysis.kind !== "resultado")
        .map((r) => r.name),
    };
  // Exact from end to end: rounding could announce a lead of zero credits.
  const sorted = results.toSorted((a, b) =>
    compareExactCredits(b.recommended, a.recommended),
  );
  const [first, second] = sorted;
  if (!first || !second) return { kind: "incompleto", names: [] };
  if (
    results.some(
      (r) =>
        r.system !== first.system ||
        compareExactCredits(r.total, first.total) !== 0,
    )
  )
    return { kind: "distinta_base" };
  const most = parseExactDecimalUnits(first.recommended);
  if (most === 0n) return { kind: "ninguno" };
  const gap = most - parseExactDecimalUnits(second.recommended);
  if (gap === 0n) return { kind: "empate" };
  return {
    kind: "ventaja",
    name: first.name,
    other: second.name,
    credits: formatExactDecimalUnits(gap),
    recommended: first.recommended,
    total: first.total,
    system: first.system,
  };
}
