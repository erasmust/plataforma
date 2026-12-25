import { parse } from "node-html-parser";
import { decodeHtmlBytes } from "../../extraction/html-parser.ts";
import { normalizeLine } from "../../extraction/text.ts";
import type { ConnectorExtractionProfile } from "../../extraction/types.ts";
import {
  type PoliteHttpOptions,
  politeHttpRequest,
} from "../../http-polite.ts";
import { createConfigurableConnector } from "../configurable.ts";
import type { SourceConnector } from "../types.ts";
import { readPazmanyCards } from "./pazmany-cards.ts";

export const PAZMANY_CONNECTOR_ID = "pazmany-itk-pdf" as const;
/** FU-06: 1 request every 5 seconds with conditional `ETag`/`Last-Modified`. */
export const PAZMANY_MIN_INTERVAL_SECONDS = 5;
export const PAZMANY_DEFAULT_BASE_URL =
  "https://itk.ppke.hu/en/courses-in-english";
export const PAZMANY_LEGAL_NOTICE_URL = "https://itk.ppke.hu/en/impressum";
export const PAZMANY_NORMALIZER_VERSION = "pazmany-itk-pdf-norm@1.2.0";
/** FU-06: pages 11–12 hold the coordinators directory ("COORDINATORS AND TUITION FEES"). */
export const PAZMANY_PII_DIRECTORY_PAGES: readonly number[] = Object.freeze([
  11, 12,
]);

/**
 * Deterministic extraction and PII removal profile for Pázmány Péter Catholic
 * University (ITK) PDF course catalogue (`FU-06`, `DOMINIO.md` §5.2).
 *
 * - Drops PDF `/Author` metadata automatically (`parsePdfDocument`), skips
 *   coordinator directory pages 11–12 (`piiPages`), discards any
 *   `COORDINATORS AND TUITION FEES` section regardless of page number, and
 *   strips `LECTURER` lines plus emails/phones.
 * - Credit ranges such as `1-4` or `1-4 CREDITS` fail exact credit parsing
 *   (`credit_range`) and placeholder descriptions (`NA.`) fail placeholder
 *   validation -> both automatically mark `needsReview = true` (`in_review`).
 * - Never assumes English instruction when no explicit language field exists.
 */
export const pazmanyExtractionProfile: ConnectorExtractionProfile = {
  profileId: PAZMANY_CONNECTOR_ID,
  version: "1.2.2",
  format: "pdf",
  piiPages: [...PAZMANY_PII_DIRECTORY_PAGES],
  sectionHeadingPatterns: [
    /^COORDINATORS?\s+AND\s+TUITION\s+FEES\b/i,
    /^COURSE\s+DESCRIPTION$/i,
    /^LEARNING\s+OUTCOMES?$/i,
  ],
  pii: {
    continueInlineAcrossPages: true,
    sectionHeadingPatterns: [
      /^COORDINATORS?\s+AND\s+TUITION\s+FEES\b/i,
      /^COORDINATORS?\b/i,
    ],
    inlineLabelPatterns: [/^LECTURER(?:S)?$/i, /^COORDINATOR(?:S)?$/i],
    inlineLinePatterns: [/\b(?:LECTURERS?|COORDINATORS?)(?:\s*:\s*|\s+)\S/i],
  },
  placeholderPatterns: [/^n\.?a\.?$/i, /^not\s+applicable\.?$/i],
  fields: {
    code: [
      { labelPattern: /^SUBJECT\s+CODE$/i },
      { labelPattern: /^COURSE\s+CODE$/i },
      {
        labelPattern: /^SUBJECT\s+CODE\s+\S/i,
        valuePattern: /^SUBJECT\s+CODE\s+(.+)$/i,
      },
      {
        labelPattern: /^COURSE\s+CODE\s+\S/i,
        valuePattern: /^COURSE\s+CODE\s+(.+)$/i,
      },
    ],
    title: [
      {
        labelPattern:
          /^(?:SUBJECT\s+NAME|COURSE\s+TITLE|COURSE\s+NAME|TITLE)$/i,
      },
      {
        labelPattern: /^(?:SUBJECT\s+NAME|COURSE\s+TITLE|COURSE\s+NAME)\s+\S/i,
        valuePattern:
          /^(?:SUBJECT\s+NAME|COURSE\s+TITLE|COURSE\s+NAME)\s+(.+)$/i,
      },
    ],
    credits: [
      {
        labelPattern: /^ECTS\s+CREDIT\s+VALUE$/i,
        defaultCreditSystem: "ECTS",
      },
      {
        labelPattern: /^ECTS\s+CREDIT\s+VALUE\s+\S/i,
        valuePattern: /^ECTS\s+CREDIT\s+VALUE\s+(.+)$/i,
        defaultCreditSystem: "ECTS",
      },
      {
        labelPattern: /^(?:ECTS\s+)?CREDITS?$/i,
        defaultCreditSystem: "ECTS",
      },
    ],
    period: [
      { labelPattern: /^SEMESTER$/i },
      {
        labelPattern: /^SEMESTER\s+\S/i,
        valuePattern: /^SEMESTER\s+(.+)$/i,
      },
    ],
    languages: [
      {
        labelPattern:
          /^(?:LANGUAGE(?:\s+OF\s+INSTRUCTION)?|TEACHING\s+LANGUAGE)$/i,
      },
    ],
    contents: [
      { sectionHeadingPattern: /^COURSE\s+DESCRIPTION$/i },
      { labelPattern: /^COURSE\s+DESCRIPTION$/i },
    ],
    learningOutcomes: [
      { sectionHeadingPattern: /^LEARNING\s+OUTCOMES?$/i },
      { labelPattern: /^LEARNING\s+OUTCOMES?$/i },
    ],
  },
  criticalFields: ["code", "title", "credits", "contents"],
  privateCourseCards: readPazmanyCards,
};

export const pazmanyConnector: SourceConnector<typeof PAZMANY_CONNECTOR_ID> =
  createConfigurableConnector({
    id: PAZMANY_CONNECTOR_ID,
    format: "pdf",
    defaultMinIntervalSeconds: PAZMANY_MIN_INTERVAL_SECONDS,
    defaultBaseUrl: PAZMANY_DEFAULT_BASE_URL,
    legalNoticeUrl: PAZMANY_LEGAL_NOTICE_URL,
    normalizerVersion: PAZMANY_NORMALIZER_VERSION,
    extractionProfile: pazmanyExtractionProfile,
  });

const HUNGARIAN_PAREN_TITLE_PATTERN = /\([^)]*[áéíóöőúüűÁÉÍÓÖŐÚÜŰ][^)]*\)/;
const BSC_LEVEL_PATTERN = /\bBSC\b/i;

/**
 * FU-06 language caution: Pázmány ITK's catalogue omits a per-course language
 * field and warns that bachelor courses and titles with Hungarian names in
 * parentheses may be taught in Hungarian by default. Never assume English
 * without explicit evidence.
 */
export function hasPazmanyLanguageUncertainty(input: {
  title: string | null;
  recommendedLevel?: string | null;
  explicitLanguages?: readonly string[];
}): boolean {
  if (input.explicitLanguages && input.explicitLanguages.length > 0) {
    return false;
  }
  const title = input.title ?? "";
  if (HUNGARIAN_PAREN_TITLE_PATTERN.test(title)) return true;
  if (
    input.recommendedLevel &&
    BSC_LEVEL_PATTERN.test(input.recommendedLevel)
  ) {
    return true;
  }
  return true;
}

export type PazmanyDiscoveredCatalog = {
  title: string;
  catalogPdfUrl: string;
};

export type DiscoverPazmanyCatalogInput = PoliteHttpOptions & {
  landingUrl?: string;
};

export type DiscoverPazmanyCatalogResult =
  | {
      outcome: "ok";
      landingUrl: string;
      catalogs: PazmanyDiscoveredCatalog[];
    }
  | {
      outcome: "robots_disallowed" | "reserved" | "failed";
      landingUrl: string;
      catalogs: [];
      errorCode: string;
    };

/** Parses `/en/courses-in-english` HTML to locate annual PDF course catalogues. */
export function parsePazmanyLandingHtml(
  htmlText: string,
  landingUrl: string = PAZMANY_DEFAULT_BASE_URL,
): PazmanyDiscoveredCatalog[] {
  const root = parse(htmlText, { comment: false });
  const catalogs: PazmanyDiscoveredCatalog[] = [];
  const seen = new Set<string>();

  for (const anchor of root.querySelectorAll("a[href]")) {
    const href = anchor.getAttribute("href")?.trim();
    if (!href || !/\.pdf(?:[?#]|$)/i.test(href)) continue;
    let resolved: string;
    try {
      resolved = new URL(href, landingUrl).href;
    } catch {
      continue;
    }
    if (seen.has(resolved)) continue;
    const text = normalizeLine(anchor.text);
    const isCatalog =
      /course[-_\s]*catalogue/i.test(resolved) ||
      /course\s+catalogue/i.test(text);
    if (!isCatalog) continue;
    seen.add(resolved);
    catalogs.push({
      title: text || "Course Catalogue",
      catalogPdfUrl: resolved,
    });
  }

  return catalogs;
}

/** Discovers the annual Pázmány ITK PDF catalogue URL via polite HTTP GET. */
export async function discoverPazmanyCatalog(
  input: DiscoverPazmanyCatalogInput = {},
): Promise<DiscoverPazmanyCatalogResult> {
  const landingUrl = input.landingUrl ?? PAZMANY_DEFAULT_BASE_URL;
  const minIntervalSeconds = Math.max(
    PAZMANY_MIN_INTERVAL_SECONDS,
    input.minIntervalSeconds ?? PAZMANY_MIN_INTERVAL_SECONDS,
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
      catalogs: [],
      errorCode: response.errorCode,
    };
  }

  const html = decodeHtmlBytes(response.bytes, response.contentType, "utf-8");
  const catalogs = parsePazmanyLandingHtml(html, response.finalUrl);
  return { outcome: "ok", landingUrl: response.finalUrl, catalogs };
}
