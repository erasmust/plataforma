import { parse } from "node-html-parser";
import { declarationTextKey } from "../../extraction/html-declarations.ts";
import { decodeHtmlBytes } from "../../extraction/html-parser.ts";
import { scrubPiiText } from "../../extraction/pii.ts";
import { normalizeLine } from "../../extraction/text.ts";
import type { ConnectorExtractionProfile } from "../../extraction/types.ts";
import {
  type PoliteHttpOptions,
  politeHttpRequest,
} from "../../http-polite.ts";
import { createConfigurableConnector } from "../configurable.ts";
import type { SourceConnector } from "../types.ts";

export const BERGEN_CONNECTOR_ID = "bergen-uib-html" as const;
/** FU-05: 1 request every 10 seconds (applying UiB's `Crawl-delay: 10` prudently). */
export const BERGEN_MIN_INTERVAL_SECONDS = 10;
export const BERGEN_DEFAULT_BASE_URL = "https://www.uib.no/en/studies/courses";
export const BERGEN_LEGAL_NOTICE_URL =
  "https://www.uib.no/en/about-uib/privacy-policy-for-the-university-of-bergen";
export const BERGEN_NORMALIZER_VERSION = "bergen-uib-html-norm@1.2.1";
/** UiB semester code format: `YYYYH` (Høst / Autumn) or `YYYYV` (Vår / Spring). */
export const BERGEN_START_SEMESTER_PATTERN = /^(\d{4})([HV])$/;

const SEASON_NAMES = new Set(["spring", "summer", "autumn", "fall", "winter"]);
const LANGUAGE_RESERVATION = /\b(?:if\s+requested|(?:on|upon)\s+request)\b/i;

function bergenPeriodComparisonKey(text: string): string {
  const literal = declarationTextKey(text);
  const seasons = literal
    .replace(/\.$/, "")
    .replace(/\band\b/g, " ")
    .split(/[\s,;/&]+/)
    .filter(Boolean);
  if (
    seasons.length > 0 &&
    seasons.every((season) => SEASON_NAMES.has(season))
  ) {
    return JSON.stringify([...new Set(seasons)].sort());
  }
  return literal;
}

/**
 * Deterministic extraction and PII removal profile for University of Bergen
 * (`www.uib.no/en/studies/courses`) HTML course pages (`FU-05`, `DOMINIO.md` §5.2).
 *
 * - Enforces 10-second rate-limit floor and conditional `ETag`/`Last-Modified`
 *   requests (HTTP `304 Not Modified` handled by `fetchSource`).
 * - Prudently discards `Course Coordinator`, `Course Administrator` and
 *   `Contact information` sections/fields in case a faculty includes personal data.
 */
export const bergenExtractionProfile: ConnectorExtractionProfile = {
  profileId: BERGEN_CONNECTOR_ID,
  version: "1.4.2",
  format: "html",
  defaultEncoding: "utf-8",
  excludeSelectors: ["nav", "header", "footer", ".breadcrumb"],
  conditionalLanguagePattern: LANGUAGE_RESERVATION,
  collectLanguageEvidence: true,
  periodEvidence: {
    conditionalPattern:
      /\b(?:irregular(?:ly)?|if|when|unless|depend(?:s|ing)?|subject\s+to|not|never|no|without|unavailable|cancell?ed)\b/i,
    comparisonKey: bergenPeriodComparisonKey,
  },
  pii: {
    sectionSelectors: [
      "#course-coordinator",
      "#contact-information",
      ".course-coordinator",
      ".contact-information",
      "[data-section='course-coordinator']",
      "[data-section='contact-information']",
    ],
    sectionHeadingPatterns: [
      /^course\s+coordinator\b/i,
      /^course\s+administrator\b/i,
      /^contact\s+information\b/i,
    ],
    tableColumnPatterns: [
      /^course\s+coordinator$/i,
      /^contact\s+information$/i,
    ],
    inlineLabelPatterns: [
      /^course\s+coordinator$/i,
      /^course\s+administrator$/i,
      /^contact\s+information$/i,
    ],
    personalUrlPatterns: [
      /https?:\/\/www\.uib\.no\/(?:(?:en|nb|nn)\/)?(?:persons|personer|personar)\/[^\s"'<>)]*/i,
    ],
  },
  fields: {
    code: [
      { labelPattern: /^(?:course\s+)?code$/i },
      { selector: "[data-field='code'], .course-code" },
    ],
    title: [
      { labelPattern: /^(?:course\s+)?title$/i },
      { selector: "main h1, article h1, h1" },
    ],
    credits: [
      {
        labelPattern: /^ects\s+credits?$/i,
        htmlCreditFormat: "single",
        defaultCreditSystem: "ECTS",
      },
      {
        sectionHeadingPattern: /^ects\s+credits?\b/i,
        htmlCreditFormat: "single",
        defaultCreditSystem: "ECTS",
      },
      {
        labelPattern: /^credits?$/i,
        htmlCreditFormat: "single",
        defaultCreditSystem: "ECTS",
      },
    ],
    period: [
      {
        labelPattern:
          /^(?:semester\s+of\s+instruction|teaching\s+semesters?|semester)(?:\s*\([^)]*\))?$/i,
      },
      {
        sectionHeadingPattern:
          /^(?:semester\s+of\s+instruction|teaching\s+semesters?)\b/i,
      },
    ],
    languages: [
      {
        labelPattern: new RegExp(
          `^(?:teaching\\s+language|language\\s+of\\s+instruction)(?:\\s*\\([^)]*${LANGUAGE_RESERVATION.source}[^)]*\\)|\\s+${LANGUAGE_RESERVATION.source})?$`,
          "i",
        ),
      },
      {
        sectionHeadingPattern:
          /^(?:teaching\s+language|language\s+of\s+instruction)\b/i,
      },
    ],
    learningOutcomes: [
      { sectionHeadingPattern: /^learning\s+outcomes?\b/i },
      { labelPattern: /^learning\s+outcomes?$/i },
    ],
    contents: [
      { sectionHeadingPattern: /^objectives\s+and\s+content\b/i },
      { sectionHeadingPattern: /^content\b/i },
      { labelPattern: /^objectives\s+and\s+content$/i },
    ],
  },
  criticalFields: ["code", "title", "credits", "contents"],
};

export const bergenConnector: SourceConnector<typeof BERGEN_CONNECTOR_ID> =
  createConfigurableConnector({
    id: BERGEN_CONNECTOR_ID,
    format: "html",
    defaultMinIntervalSeconds: BERGEN_MIN_INTERVAL_SECONDS,
    defaultBaseUrl: BERGEN_DEFAULT_BASE_URL,
    legalNoticeUrl: BERGEN_LEGAL_NOTICE_URL,
    normalizerVersion: BERGEN_NORMALIZER_VERSION,
    extractionProfile: bergenExtractionProfile,
  });

export type BergenDiscoveredGuide = {
  code: string;
  title: string;
  guideUrl: string;
};

export type DiscoverBergenGuidesInput = PoliteHttpOptions & {
  baseUrl?: string;
  /** UiB subject filter id (e.g. `"2"` for Information and Computer Technology). */
  subjectId: string;
  /** Optional semester version param (`"2026H"` autumn or `"2027V"` spring). */
  startSemester?: string;
  /** Maximum pages to walk (0-indexed; defaults to 20). */
  maxPages?: number;
};

export type DiscoverBergenGuidesResult =
  | {
      outcome: "ok";
      pagesFetched: number;
      guides: BergenDiscoveredGuide[];
    }
  | {
      outcome: "robots_disallowed" | "reserved" | "failed";
      pagesFetched: number;
      guides: [];
      errorCode: string;
    };

/** Builds a paginated UiB listing URL (`/en/studies/courses?subject=<id>&page=<n>`). */
export function buildBergenListingUrl(input: {
  baseUrl?: string;
  subjectId: string;
  page: number;
}): string {
  const base = (input.baseUrl ?? BERGEN_DEFAULT_BASE_URL).replace(/\/+$/, "");
  const params = new URLSearchParams({
    subject: input.subjectId.trim(),
    page: String(Math.max(0, Math.floor(input.page))),
  });
  return `${base}?${params.toString()}`;
}

export type BergenSemesterInfo = {
  /** Normalized UiB semester token (`YYYYH` or `YYYYV`). */
  code: string;
  year: number;
  term: "autumn" | "spring";
  /** Explicit academic year (`YYYY-YY`) covered by this semester; never extrapolated. */
  academicYear: string;
};

export type ParsedBergenCourseUrl = {
  courseCode: string;
  startSemester: string | null;
  semesterInfo: BergenSemesterInfo | null;
  canonicalUrl: string;
};

/**
 * Parses a UiB `start_semester` code (`2026H` = Autumn 2026 -> `2026-27`,
 * `2027V` = Spring 2027 -> `2026-27`, `2027H` = Autumn 2027 -> `2027-28`).
 * Returns `null` for malformed codes.
 */
export function parseBergenSemesterCode(
  raw: string,
): BergenSemesterInfo | null {
  const normalized = raw.trim().toUpperCase();
  const match = BERGEN_START_SEMESTER_PATTERN.exec(normalized);
  if (!match?.[1] || !match[2]) return null;
  const year = Number.parseInt(match[1], 10);
  if (year < 2000 || year > 2100) return null;
  const term = match[2] === "H" ? "autumn" : "spring";
  const academicStart = term === "autumn" ? year : year - 1;
  const academicEndSuffix = String((academicStart + 1) % 100).padStart(2, "0");
  return {
    code: `${year}${match[2]}`,
    year,
    term,
    academicYear: `${academicStart}-${academicEndSuffix}`,
  };
}

/** Builds a UiB course URL, optionally pinned to a semester (`start_semester`). */
export function buildBergenCourseUrl(input: {
  baseUrl?: string;
  courseCode: string;
  startSemester?: string;
}): string {
  const base = (input.baseUrl ?? BERGEN_DEFAULT_BASE_URL).replace(/\/+$/, "");
  const slug = encodeURIComponent(input.courseCode.trim().toLowerCase());
  const url = new URL(`${base}/${slug}`);
  if (input.startSemester?.trim()) {
    const parsedSemester = parseBergenSemesterCode(input.startSemester);
    if (!parsedSemester) {
      throw new RangeError(
        `Invalid UiB start_semester "${input.startSemester}" (expected YYYYH or YYYYV)`,
      );
    }
    url.searchParams.set("start_semester", parsedSemester.code);
  }
  return url.href;
}

/**
 * Validates and parses a canonical UiB course URL, rejecting foreign origins,
 * non-course paths, unexpected query parameters, or invalid `start_semester` values.
 */
export function parseBergenCourseUrl(
  rawUrl: string,
  options: { baseUrl?: string } = {},
): ParsedBergenCourseUrl | null {
  const expectedBase = (options.baseUrl ?? BERGEN_DEFAULT_BASE_URL).replace(
    /\/+$/,
    "",
  );
  let baseParsed: URL;
  let parsed: URL;
  try {
    baseParsed = new URL(expectedBase);
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.origin !== baseParsed.origin) return null;
  if (parsed.hash) return null;

  const basePath = baseParsed.pathname.replace(/\/+$/, "");
  const prefix = `${basePath}/`;
  if (!parsed.pathname.toLowerCase().startsWith(prefix.toLowerCase())) {
    return null;
  }
  const slug = parsed.pathname.slice(prefix.length);
  if (!/^[a-z0-9_-]+$/i.test(slug)) return null;

  for (const key of parsed.searchParams.keys()) {
    if (key !== "start_semester") return null;
  }
  const semValues = parsed.searchParams.getAll("start_semester");
  if (semValues.length > 1) return null;

  let semesterInfo: BergenSemesterInfo | null = null;
  if (semValues.length === 1) {
    semesterInfo = parseBergenSemesterCode(semValues[0] ?? "");
    if (!semesterInfo) return null;
  }

  const courseCode = slug.toUpperCase();
  const canonicalUrl = buildBergenCourseUrl({
    baseUrl: expectedBase,
    courseCode,
    ...(semesterInfo ? { startSemester: semesterInfo.code } : {}),
  });
  return {
    courseCode,
    startSemester: semesterInfo?.code ?? null,
    semesterInfo,
    canonicalUrl,
  };
}

/** Parses one UiB paginated course listing HTML page. */
export function parseBergenListingHtml(
  htmlText: string,
  options: { baseUrl?: string; startSemester?: string } = {},
): { guides: BergenDiscoveredGuide[]; hasNextPage: boolean } {
  const baseUrl = options.baseUrl ?? BERGEN_DEFAULT_BASE_URL;
  const origin = new URL(baseUrl).origin;
  const root = parse(htmlText, { comment: false });
  const guides: BergenDiscoveredGuide[] = [];
  const guideByCode = new Map<string, BergenDiscoveredGuide>();

  for (const anchor of root.querySelectorAll("a[href]")) {
    const href = anchor.getAttribute("href")?.trim();
    if (!href) continue;
    const match = /\/en\/studies\/courses\/([a-z0-9_-]+)(?:[/?#]|$)/i.exec(
      href,
    );
    if (!match?.[1]) continue;

    const code = match[1].toUpperCase();
    const text = scrubPiiText(normalizeLine(anchor.text)).text;
    const title = text.replace(new RegExp(`^${code}\\s*[-–:]?\\s*`, "i"), "");

    const existing = guideByCode.get(code);
    if (existing) {
      if (existing.title === code && title) {
        existing.title = title;
      }
      continue;
    }

    let resolved: URL;
    try {
      resolved = new URL(href, `${origin}/`);
    } catch {
      continue;
    }
    if (options.startSemester?.trim()) {
      const parsedSemester = parseBergenSemesterCode(options.startSemester);
      if (!parsedSemester) {
        throw new RangeError(
          `Invalid UiB start_semester "${options.startSemester}" (expected YYYYH or YYYYV)`,
        );
      }
      resolved.searchParams.set("start_semester", parsedSemester.code);
    }
    const entry: BergenDiscoveredGuide = {
      code,
      title: title || code,
      guideUrl: resolved.href,
    };
    guideByCode.set(code, entry);
    guides.push(entry);
  }

  const hasNextPage = root
    .querySelectorAll("a[rel='next'], .pager__item--next a, a[href*='page=']")
    .some((a) => {
      const rel = (a.getAttribute("rel") ?? "").toLowerCase();
      const text = normalizeLine(a.text).toLowerCase();
      return rel === "next" || text === "next" || text.includes("next page");
    });

  return { guides, hasNextPage };
}

/** Discovers UiB courses across paginated HTML listings at >= 10s interval (`FU-05`). */
export async function discoverBergenGuides(
  input: DiscoverBergenGuidesInput,
): Promise<DiscoverBergenGuidesResult> {
  const baseUrl = (input.baseUrl ?? BERGEN_DEFAULT_BASE_URL).replace(
    /\/+$/,
    "",
  );
  const minIntervalSeconds = Math.max(
    BERGEN_MIN_INTERVAL_SECONDS,
    input.minIntervalSeconds ?? BERGEN_MIN_INTERVAL_SECONDS,
  );
  const maxPages = Math.max(1, input.maxPages ?? 20);
  const guides: BergenDiscoveredGuide[] = [];
  const seenCodes = new Set<string>();
  let pagesFetched = 0;

  for (let page = 0; page < maxPages; page++) {
    const listingUrl = buildBergenListingUrl({
      baseUrl,
      subjectId: input.subjectId,
      page,
    });
    const response = await politeHttpRequest({
      ...input,
      url: listingUrl,
      method: "GET",
      minIntervalSeconds,
    });

    if (response.outcome !== "ok") {
      if (pagesFetched === 0) {
        return {
          outcome: response.outcome,
          pagesFetched: 0,
          guides: [],
          errorCode: response.errorCode,
        };
      }
      break;
    }

    pagesFetched++;
    const html = decodeHtmlBytes(response.bytes, response.contentType, "utf-8");
    const parsed = parseBergenListingHtml(html, {
      baseUrl,
      startSemester: input.startSemester,
    });

    let addedOnPage = 0;
    for (const guide of parsed.guides) {
      if (seenCodes.has(guide.code)) continue;
      seenCodes.add(guide.code);
      guides.push(guide);
      addedOnPage++;
    }

    if (!parsed.hasNextPage || addedOnPage === 0) break;
  }

  return { outcome: "ok", pagesFetched, guides };
}
