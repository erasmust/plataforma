import {
  type AnalysisStatus,
  type DestinationScreeningItem,
  sumExactCredits,
} from "@ea/engine";
import type { MobilityPeriod } from "@ea/mobility";
import {
  type OfferDeadline,
  offerDeadlines,
  resolveOffer,
} from "../../offer-deadlines";

/**
 * View model of the Explorer (M6-10, blocks 1–2; ficha approved, D24): the
 * whole offer of the student's call, searchable, filterable and sortable
 * through the URL, with the selected destination in detail. There is no
 * Atlas, city or precedent: no data supports them. The recommended figure
 * appears only where the analysis proves its total (D20).
 */

export type ExplorerFilter = "ingles" | "guias" | "analizados" | "estudio";
export type ExplorerSort = "recomendados" | "plazas" | "nombre";
export const EXPLORER_FILTERS: readonly ExplorerFilter[] = [
  "ingles",
  "guias",
  "analizados",
  "estudio",
];
export const EXPLORER_SORTS: readonly ExplorerSort[] = [
  "recomendados",
  "plazas",
  "nombre",
];

export type ExplorerStatus =
  | DestinationScreeningItem["screeningStatus"]
  | "sin_oferta";

export type ExplorerAnalysis =
  | {
      kind: "resultado";
      recommended: string;
      total: string;
      system: string;
      href: string;
    }
  | {
      kind: "a_revisar" | "sin_comparar" | "parcial" | "analizando" | "fallido";
      href: string;
    }
  | { kind: "sin_analisis" };

/** A rule of the student's centre that backs a period or language verdict. */
export type ExplorerRule = {
  key: string;
  dimension: "periodo" | "idioma";
  verdict: "cumple" | "no_cumple" | "no_se_puede_comprobar";
  sourceUrl: string;
  sourceQuote: string;
};

export type ExplorerOffer = {
  offerId: string;
  programme: string;
  call: string;
  academicYear: string;
  places: number;
  sourceUrl: string;
  sourceQuote: string;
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
  offerId: string | null;
  notes: string | null;
  priority: number | null;
  /** Why the screening gave this status, as the engine words it. */
  notice: string | null;
  places: number;
  months: string | null;
  languages: string[];
  languageRequirement: string | null;
  english: boolean;
  period: string | null;
  languageFit: string | null;
  coverage: { status: string; withContents: number; total: number } | null;
  /** Rules behind the period and language verdicts, with their source. */
  rules: ExplorerRule[];
  /** Courses of the destination that the screening keeps or excludes. */
  candidates: {
    total: number;
    confirmed: number;
    unconfirmed: number;
    excluded: number;
  } | null;
  offers: ExplorerOffer[];
  analysis: ExplorerAnalysis;
  deadlines: OfferDeadline[];
  missingOffer: boolean;
  href: string;
  selected: boolean;
};

export type ExplorerQuery = {
  q: string;
  filters: ExplorerFilter[];
  sort: ExplorerSort;
  selected: string | null;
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
  query: ExplorerQuery;
  /** Section path, `/estudiante/comparar`. */
  path: string;
};

export type ExplorerEmptyKind =
  | "sin_oferta"
  | "sin_estudio"
  | "sin_coincidencias";

export type ExplorerContextSummary = {
  degree: string | null;
  period: MobilityPeriod;
  courseCount: number;
  /** Exact total only when every selected course has verified credits in one system (D20). */
  credits: { total: string; system: string } | null;
  /** Selected courses that currently have no published guide. */
  missingGuides: number;
  outsidePlan: number;
};

export type ExplorerView = {
  rows: ExplorerRow[];
  /** All destinations of the offer, before filters. */
  offered: number;
  /** All destinations available before search and filters (offer + extra studied). */
  totalCount: number;
  /** Destinations marked as «en estudio», before search and filters. */
  studyCount: number;
  /** Why `rows` is empty, or null when at least one destination matches. */
  emptyKind: ExplorerEmptyKind | null;
  academicYear: string | null;
  detail: ExplorerRow | null;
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
  originCourseIds: readonly string[];
  outsidePlan?: ReadonlySet<string>;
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
      courseCount: 0,
      credits: null,
      missingGuides: 0,
      outsidePlan: 0,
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
  const missingGuides = courseCount - matched.length - outsidePlan;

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
    courseCount,
    credits,
    missingGuides,
    outsidePlan,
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

const isEnglish = (language: string) => {
  const n = normalize(language);
  return n.startsWith("ingl") || n.startsWith("engl") || n === "en";
};

/** Reads the URL query, ignoring anything unknown. */
export function parseExplorerQuery(params: {
  q?: string | string[];
  filtro?: string | string[];
  orden?: string | string[];
  destino?: string | string[];
}): ExplorerQuery {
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
    sort: (EXPLORER_SORTS as readonly string[]).includes(sort)
      ? (sort as ExplorerSort)
      : "recomendados",
    selected: one(params.destino) || null,
  };
}

/** The URL of the Explorer with a changed query. */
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
  if (next.selected) params.set("destino", next.selected);
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

function rulesOf(item: DestinationScreeningItem): ExplorerRule[] {
  const out: ExplorerRule[] = [];
  const seen = new Set<string>();
  const dims = [
    ["periodo", item.period.citations],
    ["idioma", item.language.citations],
  ] as const;
  for (const [dimension, citations] of dims) {
    for (const c of citations) {
      const key = `${dimension}:${c.ruleId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        dimension,
        verdict: c.verdict,
        sourceUrl: c.sourceUrl,
        sourceQuote: c.sourceQuote,
      });
    }
  }
  return out;
}

export function explorerView(input: ExplorerInput): ExplorerView {
  const { query } = input;
  const interestBy = new Map(
    input.interests.map((i) => [i.destinationInstitutionId, i]),
  );
  const latest = new Map<string, ExplorerInput["analyses"][number]>();
  for (const a of input.analyses) {
    const best = latest.get(a.destinationInstitutionId);
    if (!best || a.createdAt > best.createdAt)
      latest.set(a.destinationInstitutionId, a);
  }

  const analysisOf = (id: string): ExplorerAnalysis => {
    const a = latest.get(id);
    if (!a) return { kind: "sin_analisis" };
    const href = `/estudiante/analisis/${a.id}`;
    if (a.status === "queued" || a.status === "running")
      return { kind: "analizando", href };
    if (a.status === "failed") return { kind: "fallido", href };
    // A proven historical total cannot make a superseded result current.
    if (a.status === "needs_review") return { kind: "a_revisar", href };
    if (a.isPartial) return { kind: "parcial", href };
    const total = input.totals.get(a.id);
    if (!total) return { kind: "sin_comparar", href };
    const recommended = a.blocks
      .filter((b) => b.status === "recomendada")
      .map((b) => b.originCreditsTotal);
    return {
      kind: "resultado",
      recommended: recommended.length ? sumExactCredits(recommended) : "0",
      total: total.credits,
      system: total.system,
      href,
    };
  };

  const base = (
    id: string,
  ): Pick<
    ExplorerRow,
    | "inStudy"
    | "interestId"
    | "offerId"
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
      notes: interest?.notes?.trim() ? interest.notes : null,
      priority: interest?.priority ?? null,
      analysis: analysisOf(id),
      href: "",
    };
  };

  const screened: ExplorerRow[] = input.screening.map((item) => {
    const b = base(item.destinationInstitutionId);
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
      english:
        scoped.some((o) => o.languages.some(isEnglish)) ||
        item.courses.some((c) => c.languages.some(isEnglish)),
      period: item.period.status,
      languageFit: item.language.status,
      coverage: {
        status: item.coverage.status,
        withContents: item.coverage.editionsWithContents,
        total: item.coverage.totalCurrentEditions,
      },
      rules: rulesOf(item),
      candidates: {
        total: item.candidateCount,
        confirmed: item.confirmedCandidateCount,
        unconfirmed: item.unconfirmedCount,
        excluded: item.excludedByRuleCount,
      },
      offers: (missingOffer ? item.offers : scoped).map((o) => ({
        offerId: o.offerId,
        programme: o.programmeName,
        call: o.callTitle,
        academicYear: o.academicYear,
        places: o.places,
        sourceUrl: o.sourceUrl,
        sourceQuote: o.sourceQuote,
        months: formatMonths(o.months),
        languages: o.languages,
        languageRequirement: o.languageRequirement,
      })),
      deadlines: offerDeadlines(scoped),
      selected: false,
    };
  });
  const screenedIds = new Set(screened.map((r) => r.id));
  const extra: ExplorerRow[] = input.extraInstitutions
    .filter((i) => !screenedIds.has(i.id) && interestBy.has(i.id))
    .map((i) => ({
      ...base(i.id),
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
      english: false,
      period: null,
      languageFit: null,
      coverage: null,
      rules: [],
      candidates: null,
      offers: [],
      missingOffer: Boolean(interestBy.get(i.id)?.offerId),
      deadlines: [],
      selected: false,
    }));

  const needle = normalize(query.q);
  const test: Record<ExplorerFilter, (r: ExplorerRow) => boolean> = {
    ingles: (r) => r.english,
    guias: (r) => r.coverage?.status === "disponible",
    analizados: (r) => r.analysis.kind !== "sin_analisis",
    estudio: (r) => r.inStudy,
  };
  const recommendedOf = (r: ExplorerRow) =>
    r.analysis.kind === "resultado" ? Number(r.analysis.recommended) : -1;
  const byName = (a: ExplorerRow, b: ExplorerRow) =>
    a.name.localeCompare(b.name, "es");
  const sorter: Record<
    ExplorerSort,
    (a: ExplorerRow, b: ExplorerRow) => number
  > = {
    recomendados: (a, b) => recommendedOf(b) - recommendedOf(a) || byName(a, b),
    plazas: (a, b) => b.places - a.places || byName(a, b),
    nombre: byName,
  };

  const all = [...screened, ...extra];
  const rows = all
    .filter(
      (r) =>
        !needle ||
        [r.name, r.code, r.country].some((f) => normalize(f).includes(needle)),
    )
    .filter((r) => query.filters.every((f) => test[f](r)))
    .sort(sorter[query.sort]);

  const selectedId =
    query.selected && rows.some((r) => r.id === query.selected)
      ? query.selected
      : (rows[0]?.id ?? null);
  const withLinks = rows.map((r) => ({
    ...r,
    href: explorerHref(input.path, query, { selected: r.id }),
    selected: r.id === selectedId,
  }));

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
    offered: screened.length,
    totalCount: all.length,
    studyCount,
    emptyKind,
    academicYear:
      input.screening.flatMap((s) => s.offers).find((o) => o.academicYear)
        ?.academicYear ?? null,
    detail: withLinks.find((r) => r.selected) ?? null,
    query: { ...query, selected: selectedId },
  };
}
