import { parse } from "node-html-parser";
import { decodeHtmlBytes } from "../../extraction/html-parser.ts";
import { normalizeLine } from "../../extraction/text.ts";
import {
  type PoliteHttpOptions,
  politeHttpRequest,
} from "../../http-polite.ts";
import type { OfferDiscoveryCandidate } from "../types.ts";
import { normalizeAcademicYear } from "./uam-eps-parser.ts";

/** FU-11: Spanish EPS outgoing mobility landing page (`DOMINIO.md` §5.3). */
export const UAM_EPS_OFFER_LANDING_URL =
  "https://www.uam.es/eps/internacional/salientes-erasmus";

/** FU-11: 1 request every 5 seconds (matching FU-02 conservative cadence). */
export const UAM_EPS_OFFER_MIN_INTERVAL_SECONDS = 5;

const OFFER_LINK_HINT_PATTERN =
  /\b(?:plazas|destinos|oferta|erasmus|convocatoria|listado|movilidad)\b/i;
const MASTER_ONLY_FILENAME_PATTERN =
  /(?:^|[/_-])m[aá]ster[-_]\d{4}[-_]\d{2,4}\.xlsx$/i;

export type UamEpsDiscoveredOfferWorkbook = OfferDiscoveryCandidate & {
  readonly linkTextAcademicYear: string | null;
  readonly urlAcademicYear: string | null;
  readonly hasYearConflict: boolean;
};

export type UamEpsOfferDiscoveryStatus =
  "matched" | "academic_year_not_found" | "no_xlsx_link";

export type ParseUamEpsLandingResult = {
  readonly status: UamEpsOfferDiscoveryStatus;
  readonly selected: UamEpsDiscoveredOfferWorkbook | null;
  readonly candidates: readonly UamEpsDiscoveredOfferWorkbook[];
};

export type DiscoverUamEpsOfferInput = PoliteHttpOptions & {
  /** Override landing page URL (defaults to `UAM_EPS_OFFER_LANDING_URL`). */
  landingUrl?: string;
  /** Optional target academic year (`"2027-28"` or `"2027/28"`). */
  academicYear?: string;
};

export type DiscoverUamEpsOfferResult =
  | {
      readonly outcome: "ok";
      readonly landingUrl: string;
      readonly status: UamEpsOfferDiscoveryStatus;
      readonly selected: UamEpsDiscoveredOfferWorkbook | null;
      readonly candidates: readonly UamEpsDiscoveredOfferWorkbook[];
    }
  | {
      readonly outcome: "robots_disallowed" | "reserved" | "failed";
      readonly landingUrl: string;
      readonly status: "no_xlsx_link";
      readonly selected: null;
      readonly candidates: readonly [];
      readonly errorCode: string;
    };

/**
 * Parses the Spanish UAM EPS mobility landing page HTML (`FU-11`) to locate
 * public `.xlsx` offer workbooks and check whether the requested academic year
 * is published. A missing link or an older edition (e.g. 2026/27 on the stale
 * destination index) yields `selected: null` so the requested offer stays
 * unverified ("no se puede comprobar").
 */
export function parseUamEpsLandingHtml(
  htmlText: string,
  options: { landingUrl?: string; academicYear?: string } = {},
): ParseUamEpsLandingResult {
  const landingUrl = options.landingUrl ?? UAM_EPS_OFFER_LANDING_URL;
  const requestedYear = options.academicYear
    ? (normalizeAcademicYear(options.academicYear) ??
      options.academicYear.trim())
    : null;

  const root = parse(htmlText, { comment: false });
  const candidates: UamEpsDiscoveredOfferWorkbook[] = [];
  const seenUrls = new Set<string>();

  for (const anchor of root.querySelectorAll("a[href]")) {
    const rawHref = anchor.getAttribute("href")?.trim();
    if (!rawHref) continue;

    let resolved: URL;
    try {
      resolved = new URL(rawHref, landingUrl);
    } catch {
      continue;
    }

    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      continue;
    }
    if (!/\.xlsx$/i.test(resolved.pathname)) {
      continue;
    }

    const href = resolved.href;
    if (seenUrls.has(href)) continue;

    const linkText = normalizeLine(anchor.text);
    const titleAttr = normalizeLine(
      anchor.getAttribute("title") ?? anchor.getAttribute("aria-label") ?? "",
    );
    const combinedLabel = [linkText, titleAttr].filter(Boolean).join(" ");
    const decodedPathname = (() => {
      try {
        return decodeURIComponent(resolved.pathname);
      } catch {
        return resolved.pathname;
      }
    })();

    // The EPS landing page also links a separate extraordinary master's offer.
    if (MASTER_ONLY_FILENAME_PATTERN.test(decodedPathname)) continue;

    if (
      !OFFER_LINK_HINT_PATTERN.test(combinedLabel) &&
      !OFFER_LINK_HINT_PATTERN.test(decodedPathname)
    ) {
      continue;
    }

    seenUrls.add(href);

    const linkTextAcademicYear = normalizeAcademicYear(combinedLabel);
    const urlAcademicYear = normalizeAcademicYear(
      decodedPathname.replace(/[_-]+/g, "-"),
    );
    const hasYearConflict =
      linkTextAcademicYear !== null &&
      urlAcademicYear !== null &&
      linkTextAcademicYear !== urlAcademicYear;
    const academicYear = hasYearConflict
      ? null
      : (linkTextAcademicYear ?? urlAcademicYear);

    candidates.push({
      title: linkText || titleAttr || "Oferta de plazas UAM EPS",
      linkText,
      url: href,
      academicYear,
      linkTextAcademicYear,
      urlAcademicYear,
      hasYearConflict,
    });
  }

  if (candidates.length === 0) {
    return { status: "no_xlsx_link", selected: null, candidates };
  }

  if (requestedYear) {
    const matched =
      candidates.find(
        (candidate) =>
          !candidate.hasYearConflict &&
          candidate.academicYear === requestedYear,
      ) ?? null;
    return {
      status: matched ? "matched" : "academic_year_not_found",
      selected: matched,
      candidates,
    };
  }

  // Without an explicit year filter, prefer the latest declared academic year.
  const sorted = [...candidates].sort((a, b) => {
    const ya = a.academicYear ?? "";
    const yb = b.academicYear ?? "";
    return yb.localeCompare(ya);
  });
  return {
    status: "matched",
    selected: sorted[0] ?? null,
    candidates,
  };
}

/**
 * Discovers the public UAM EPS Erasmus+ offer XLSX URL via a polite HTTP GET
 * to the Spanish EPS mobility landing page (`FU-11`, `DOMINIO.md` §5.3),
 * enforcing robots.txt, TDM reservation checks and the 5-second host floor.
 */
export async function discoverUamEpsOfferWorkbook(
  input: DiscoverUamEpsOfferInput = {},
): Promise<DiscoverUamEpsOfferResult> {
  const landingUrl = input.landingUrl ?? UAM_EPS_OFFER_LANDING_URL;
  const minIntervalSeconds = Math.max(
    UAM_EPS_OFFER_MIN_INTERVAL_SECONDS,
    input.minIntervalSeconds ?? UAM_EPS_OFFER_MIN_INTERVAL_SECONDS,
  );

  const response = await politeHttpRequest({
    ...input,
    url: landingUrl,
    method: "GET",
    minIntervalSeconds,
  });

  if (response.outcome !== "ok") {
    return {
      outcome: response.outcome,
      landingUrl,
      status: "no_xlsx_link",
      selected: null,
      candidates: [],
      errorCode: response.errorCode,
    };
  }

  const html = decodeHtmlBytes(response.bytes, response.contentType, "utf-8");
  const parsed = parseUamEpsLandingHtml(html, {
    landingUrl: response.finalUrl,
    academicYear: input.academicYear,
  });

  return {
    outcome: "ok",
    landingUrl: response.finalUrl,
    status: parsed.status,
    selected: parsed.selected,
    candidates: parsed.candidates,
  };
}
