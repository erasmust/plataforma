import { parse } from "node-html-parser";
import { normalizeLine } from "../extraction/text.ts";
import type { OriginPlanRelation } from "../plan-provenance.ts";
import {
  buildUrjcGuideUrl,
  type DiscoverUrjcGuidesResult,
  URJC_CONNECTOR_ID,
  URJC_DEFAULT_BASE_URL,
} from "./urjc.ts";

export const URJC_DIRECTORY_URLS = {
  degree: "https://www.urjc.es/estudios/grado",
  double_degree: "https://www.urjc.es/estudios/doble-grado",
} as const;
export const URJC_PORTAL_URL = `${URJC_DEFAULT_BASE_URL}/`;
const LISTING_URL = `${URJC_DEFAULT_BASE_URL}/mostrarGuias.jsp`;
const STUDY_PATH = /^\/estudios\/(?:doble-)?grado\/\d+-[^/]+$/u;
const ITINERARY_PATH =
  /^\/listadoprofesorado\/itinerario-formativo\/[^/]+\/([^/]+)\/(\d{4,12})\/?$/u;
const NUMERIC_CODE = /^\d{4,12}$/u;

type DegreeType = keyof typeof URJC_DIRECTORY_URLS;
type Evidence = { url: string; quote: string };

function subjectListUrl(planCode: string, academicYear: string): string {
  return `${URJC_PORTAL_URL}getAsignaturasAlumnoAjax.jsp?${new URLSearchParams({ codPlan: planCode, alumno: "1", cursoAcademico: academicYear })}`;
}

function manifestEvidence(evidence: Evidence): Evidence {
  const url = new URL(evidence.url);
  url.hash = "";
  return { ...evidence, url: url.href };
}

export type UrjcDirectoryEntry = {
  type: DegreeType;
  title: string;
  branch: string;
  url: string;
  external: boolean;
  evidence: Evidence;
};

export type UrjcPortalPlan = {
  code: string;
  title: string;
  evidence: Evidence;
};
export type UrjcDegreeDetail = {
  plans: (UrjcPortalPlan & { variant: string })[];
  academicQuotes: Evidence[];
  guideLinks: Evidence[];
};
export type UrjcPlanCandidate = {
  planCode: string;
  entries: UrjcDirectoryEntry[];
  evidence: Evidence;
  portalOption: UrjcPortalPlan | null;
  relation: Exclude<OriginPlanRelation, "unknown">;
};
export type UrjcListing = {
  connectorId: typeof URJC_CONNECTOR_ID;
  academicYear: string;
  centerCode: null;
  planCode: string;
  listingUrl: string;
  expectedCount: number | null;
  evidence: Evidence;
  /** Absent in receipts written before #347: never inferred from the title. */
  relation?: OriginPlanRelation;
  variantLabel?: string | null;
  guides: {
    code: string;
    title: string;
    guideUrl: string;
    status: "Finalizada";
  }[];
  incidents: { code: string | null; reason: string; evidence: Evidence }[];
};
export type UrjcDoubleDegreeSubject = { code: string; title: string };

// Legacy FU-01 receipts and v1 manifests used PLAN for incidents without a course code.
export function normalizeUrjcIncidentCode(
  connectorId: string,
  code: string | null,
): string | null {
  return connectorId === URJC_CONNECTOR_ID && code === "PLAN" ? null : code;
}

function studyText(raw: string): string {
  return normalizeLine(raw).replace(/\s+/gu, " ");
}

function isAcademicLabel(text: string): boolean {
  return (
    text.length > 0 &&
    text.length <= 280 &&
    !/[@<>\r\n]|\b(?:tel[eé]fono|coordinador[ae]?s?|prof(?:esor(?:ado)?)?)\s*[:.]|\b\d{2,3}[\s.-]\d{3}[\s.-]\d{2}[\s.-]\d{2}\b/iu.test(
      text,
    )
  );
}

function publicLink(value: string | undefined, base: string): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value, base);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function studyKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .trim();
}

function planFamily(title: string): string {
  return studyKey(
    title.replace(
      /\((?:\d{4}|plan antiguo|menciones|extinguido|ingl[eé]s|semipresencial|[1-6]º\s*y\s*[1-6]º\s*curso)\)/giu,
      " ",
    ),
  ).replace(/^grado en /u, "");
}

export function parseUrjcDegreeDirectory(html: string, type: DegreeType) {
  const url = URJC_DIRECTORY_URLS[type];
  const main = parse(html).querySelector(".itemFullText");
  const entries = new Map<string, UrjcDirectoryEntry>();
  for (const section of main?.querySelectorAll(".accordion-body") ?? []) {
    const branch = studyText(section.querySelector("h2")?.text ?? "");
    const sectionId = section.getAttribute("id");
    if (!sectionId || !/^(?:Ciencias|Ingenier[ií]a|Artes)\b/iu.test(branch)) {
      continue;
    }
    for (const anchor of section.querySelectorAll("li > a")) {
      const title = studyText(anchor.text);
      const target = publicLink(anchor.getAttribute("href"), url);
      if (!target || !isAcademicLabel(title)) continue;
      const external = target.origin !== new URL(url).origin;
      if (!external && !STUDY_PATH.test(target.pathname)) continue;
      target.hash = "";
      target.search = "";
      entries.set(`${target.href}:${title}`, {
        type,
        title,
        branch,
        url: target.href,
        external,
        evidence: { url: `${url}#${sectionId}`, quote: title },
      });
    }
  }
  const offer = main?.querySelectorAll("a").flatMap((anchor) => {
    const quote = studyText(anchor.text);
    const href = publicLink(anchor.getAttribute("href"), url);
    return href?.origin === new URL(url).origin &&
      href.pathname.endsWith(".pdf") &&
      /oferta acad[eé]mica 20\d\d\s*[/–-]\s*20\d\d/iu.test(quote)
      ? [{ url: href.href, quote }]
      : [];
  });
  return { entries: [...entries.values()], offer: offer ?? [] };
}

export function parseUrjcDegreeDetail(
  html: string,
  url: string,
): UrjcDegreeDetail {
  const main = parse(html).querySelector(".itemFullText");
  const plans = new Map<string, UrjcDegreeDetail["plans"][number]>();
  for (const iframe of main?.querySelectorAll("iframe") ?? []) {
    const source = iframe.getAttribute("src");
    const href = publicLink(source, url);
    if (!source || href?.origin !== new URL(URJC_PORTAL_URL).origin) continue;
    const match = ITINERARY_PATH.exec(href.pathname);
    if (!match) continue;
    const [, variant, code] = match;
    if (!variant || !code) continue;
    const section = iframe.closest(".accordion-body")?.getAttribute("id");
    plans.set(href.href, {
      code,
      title: href.pathname.split("/")[3] ?? "",
      variant,
      evidence: { url: section ? `${url}#${section}` : url, quote: source },
    });
  }

  const labels =
    /^(?:Rama del conocimiento|Centro(?: responsable)?|Facultad|Escuela|Modalidad de impartici[oó]n y Campus|Campus(?: de impartici[oó]n)?|Presencial|Semipresencial|Online|A distancia|Centros? adscritos?|Idioma(?:s)?(?: de impartici[oó]n)?|Implantaci[oó]n|Curso(?:s)? en extinci[oó]n)\s*:/iu;
  const quotes = new Set<string>();
  for (const node of main?.querySelectorAll("p,li") ?? []) {
    for (const part of node.innerHTML.split(/<br\s*\/?>/iu)) {
      const quote = studyText(parse(part).text);
      if (labels.test(quote) && isAcademicLabel(quote)) quotes.add(quote);
    }
  }
  const guideLinks = new Map<string, Evidence>();
  for (const anchor of main?.querySelectorAll("a") ?? []) {
    const quote = studyText(anchor.text);
    const href = publicLink(anchor.getAttribute("href"), url);
    if (
      href &&
      /\bgu[ií]as? docentes\b/iu.test(quote) &&
      isAcademicLabel(quote)
    ) {
      href.hash = "";
      href.search = "";
      guideLinks.set(href.href, { url: href.href, quote });
    }
  }
  return {
    plans: [...plans.values()],
    academicQuotes: [...quotes].map((quote) => ({ url, quote })),
    guideLinks: [...guideLinks.values()],
  };
}

export function parseUrjcPortalPlans(
  html: string,
  academicYear: string,
): UrjcPortalPlan[] {
  const root = parse(html);
  const year = root
    .querySelector("#txtCursoAcademico option[selected]")
    ?.getAttribute("value");
  if (year !== academicYear)
    throw new Error("URJC portal year could not be verified");

  const plans = new Map<string, UrjcPortalPlan>();
  for (const option of root.querySelectorAll("#txtTitulacion option")) {
    const code = option.getAttribute("value");
    const title = studyText(option.text);
    if (
      code &&
      NUMERIC_CODE.test(code) &&
      /^(?:DOBLE )?GRADO EN /iu.test(title) &&
      isAcademicLabel(title)
    ) {
      const previous = plans.get(code);
      if (previous && previous.title !== title)
        throw new Error("URJC portal plan code is ambiguous");
      plans.set(code, {
        code,
        title,
        evidence: { url: URJC_PORTAL_URL, quote: title },
      });
    }
  }
  if (plans.size === 0) throw new Error("URJC portal plan list is empty");
  return [...plans.values()];
}

export function reconcileUrjcPlans(
  entries: readonly UrjcDirectoryEntry[],
  details: ReadonlyMap<string, UrjcDegreeDetail>,
  portal: readonly UrjcPortalPlan[],
) {
  const portalByCode = new Map(portal.map((plan) => [plan.code, plan]));
  const candidates = new Map<string, UrjcPlanCandidate>();
  const incidents: { reason: string; evidence: Evidence; planCode?: string }[] =
    [];

  for (const entry of entries) {
    const detail = details.get(entry.url);
    if (entry.external || !detail?.plans.length) {
      incidents.push({
        reason: entry.external
          ? "portal externo pendiente de evaluación"
          : "identificador oficial pendiente de comprobar",
        evidence: entry.evidence,
      });
      continue;
    }
    for (const plan of detail.plans) {
      const portalOption = portalByCode.get(plan.code) ?? null;
      if (portalOption && /\(extinguido\)/iu.test(portalOption.title)) continue;
      const existing = candidates.get(plan.code);
      if (existing) {
        if (!existing.entries.some((other) => other.url === entry.url))
          existing.entries.push(entry);
      } else {
        candidates.set(plan.code, {
          planCode: plan.code,
          entries: [entry],
          evidence: plan.evidence,
          portalOption,
          relation: "official_itinerary",
        });
      }
    }
  }

  const anchored = [...candidates.values()];
  for (const option of portal) {
    if (candidates.has(option.code)) continue;
    const extinct = /\(extinguido\)/iu.test(option.title);
    const matches = anchored.filter(
      (candidate) =>
        candidate.portalOption &&
        planFamily(candidate.portalOption.title) === planFamily(option.title),
    );
    const variants = new Map(
      matches.flatMap((candidate) =>
        candidate.entries.map((entry) => [entry.url, entry] as const),
      ),
    );
    const entry =
      variants.size === 1 ? variants.values().next().value : undefined;
    if (!extinct && entry && /\(/u.test(option.title)) {
      candidates.set(option.code, {
        planCode: option.code,
        entries: [entry],
        evidence: option.evidence,
        portalOption: option,
        relation: "portal_variant",
      });
    } else {
      incidents.push({
        reason: extinct
          ? "Extinguido en FU-01"
          : "plan del portal sin cruce inequívoco",
        evidence: option.evidence,
        planCode: option.code,
      });
    }
  }
  return { candidates: [...candidates.values()], incidents };
}

export function buildUrjcInventoryListing(
  candidate: UrjcPlanCandidate,
  academicYear: string,
  result: DiscoverUrjcGuidesResult,
): { listing: UrjcListing; subjects: UrjcDoubleDegreeSubject[] } {
  const listing: UrjcListing = {
    academicYear,
    centerCode: null,
    connectorId: URJC_CONNECTOR_ID,
    planCode: candidate.planCode,
    listingUrl: LISTING_URL,
    expectedCount: result.totalListed || null,
    evidence: candidate.evidence,
    relation: candidate.relation,
    variantLabel: candidate.portalOption?.title ?? null,
    guides: [],
    incidents: [],
  };
  if (result.outcome !== "ok" || result.totalListed === 0) {
    listing.incidents.push({
      code: null,
      reason:
        result.outcome === "ok" ? "sin asignaturas listadas" : result.errorCode,
      evidence: candidate.evidence,
    });
  }
  const subjects: UrjcDoubleDegreeSubject[] = [];
  const xmlUrl = subjectListUrl(candidate.planCode, academicYear);
  for (const subject of result.guides) {
    const { code, title, status, guideUrl } = subject;
    if (!NUMERIC_CODE.test(code) || !isAcademicLabel(title)) {
      listing.incidents.push({
        code: NUMERIC_CODE.test(code) ? code : null,
        reason: "identificador o título de asignatura no interpretable",
        evidence: candidate.evidence,
      });
      continue;
    }
    if (subject.conflictingTitles?.length) {
      for (const quote of subject.conflictingTitles.filter(isAcademicLabel)) {
        listing.incidents.push({
          code,
          reason: "el mismo código tiene títulos distintos en el listado",
          evidence: { url: xmlUrl, quote },
        });
      }
      continue;
    }
    subjects.push({ code, title });
    const canonical = buildUrjcGuideUrl({
      academicYear,
      planCode: candidate.planCode,
      subjectCode: code,
    });
    if (
      subject.finalized &&
      studyKey(status) === "finalizada" &&
      guideUrl === canonical
    ) {
      listing.guides.push({ code, title, guideUrl, status: "Finalizada" });
    } else {
      const safeStatus = /^[\p{L}\d., ()/_-]{1,60}$/u.test(status)
        ? status
        : "Desconocido";
      listing.incidents.push({
        code,
        reason:
          guideUrl === canonical
            ? safeStatus
            : "URL de guía fuera del plan o del curso",
        evidence:
          safeStatus === "Desconocido"
            ? { url: xmlUrl, quote: title }
            : { url: LISTING_URL, quote: safeStatus },
      });
    }
  }
  return { listing, subjects };
}

/**
 * A receipt written before #347 lacks the relation. It is only recovered when
 * the current checkpoint reconciles the same plan with the very same evidence,
 * which is itinerary-specific or selector-specific. Otherwise it stays unknown.
 */
export function withCheckpointRelation(
  listing: UrjcListing,
  candidate: UrjcPlanCandidate | undefined,
): UrjcListing {
  if (listing.relation) return listing;
  const same =
    candidate?.planCode === listing.planCode &&
    candidate.evidence.url === listing.evidence.url &&
    candidate.evidence.quote === listing.evidence.quote;
  return same
    ? {
        ...listing,
        relation: candidate.relation,
        variantLabel: candidate.portalOption?.title ?? null,
      }
    : { ...listing, relation: "unknown", variantLabel: null };
}

export function buildUrjcSharedGuideManifest(
  listings: readonly UrjcListing[],
  doubleDegrees: ReadonlyMap<string, readonly UrjcDoubleDegreeSubject[]>,
) {
  const finalized = new Map<
    string,
    Map<string, UrjcListing["guides"][number]>
  >();
  for (const listing of listings) {
    for (const guide of listing.guides) {
      const key = `${guide.code}:${studyKey(guide.title)}`;
      const known = finalized.get(key) ?? new Map();
      known.set(guide.guideUrl, guide);
      finalized.set(key, known);
    }
  }

  const shared: {
    planCode: string;
    code: string;
    guideUrls: string[];
    evidence: Evidence;
  }[] = [];
  const plans = listings.map((listing) => {
    const guides = [...listing.guides];
    const incidents = [...listing.incidents];
    const resolved = new Set(guides.map((guide) => guide.code));
    for (const subject of doubleDegrees.get(listing.planCode) ?? []) {
      if (resolved.has(subject.code)) continue;
      const unique = finalized.get(
        `${subject.code}:${studyKey(subject.title)}`,
      );
      if (!unique?.size) continue;
      const evidence = {
        url: subjectListUrl(listing.planCode, listing.academicYear),
        quote: subject.title,
      };
      shared.push({
        planCode: listing.planCode,
        code: subject.code,
        guideUrls: [...unique.keys()],
        evidence,
      });
      const guide =
        unique.size === 1 ? unique.values().next().value : undefined;
      if (guide) {
        guides.push(guide);
        resolved.add(subject.code);
      } else {
        incidents.push({
          code: subject.code,
          reason: "varias guías Finalizada comparten el código y título",
          evidence,
        });
      }
    }
    return {
      ...listing,
      relation: listing.relation ?? ("unknown" as const),
      variantLabel: listing.variantLabel ?? null,
      evidence: manifestEvidence(listing.evidence),
      guides,
      incidents: incidents
        .filter(({ code }) => code === null || !resolved.has(code))
        .map((incident) => ({
          ...incident,
          code: normalizeUrjcIncidentCode(listing.connectorId, incident.code),
          evidence: manifestEvidence(incident.evidence),
        })),
    };
  });
  return { version: 1 as const, plans, shared };
}
