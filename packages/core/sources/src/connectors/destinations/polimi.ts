import { parse } from "node-html-parser";
import { decodeHtmlBytes } from "../../extraction/html-parser.ts";
import { scrubPiiText, sumPiiBreakdown } from "../../extraction/pii.ts";
import { normalizeLine } from "../../extraction/text.ts";
import type { ConnectorExtractionProfile } from "../../extraction/types.ts";
import { type FetchSourceResult, fetchSource } from "../../fetcher.ts";
import {
  extractCookieHeader,
  type PoliteHttpOptions,
  politeHttpRequest,
} from "../../http-polite.ts";
import { isHostBlocked } from "../../url-safety.ts";
import {
  createConfigurableConnector,
  createSafeProfileNormalizer,
  mergeBlockedHosts,
} from "../configurable.ts";
import type { ConnectorFetchOptions, SourceConnector } from "../types.ts";

export const POLIMI_CONNECTOR_ID = "polimi-scheda-html" as const;
/** FU-09: 1 request every 5 seconds (honors `Crawl-delay: 5`). */
export const POLIMI_MIN_INTERVAL_SECONDS = 5;
export const POLIMI_DEFAULT_BASE_URL = "https://onlineservices.polimi.it";
export const POLIMI_LOGIN_GATEWAY_URL =
  "https://aunicalogin.polimi.it/aunicalogin/getservizio.xml";
export const POLIMI_LEGAL_NOTICE_URL =
  "https://www.polimi.it/en/the-politecnico/communication/privacy";
export const POLIMI_NORMALIZER_VERSION = "polimi-scheda-html-norm@1.1.0";
/** FU-09: exact credit system published by Politecnico di Milano (`CFU / ECTS`). */
export const POLIMI_CREDIT_SYSTEM = "CFU" as const;
/**
 * FU-09: the legacy `www4.ceda.polimi.it` host has `Disallow: /` and must
 * NEVER be contacted (neither directly nor via HTTP redirects).
 */
export const POLIMI_BLOCKED_HOSTS: readonly string[] = Object.freeze([
  "www4.ceda.polimi.it",
]);

const POLIMI_FOOTER_DATE_LINE_PATTERNS: readonly RegExp[] = [
  /^(?:(?:politecnico\s+di\s+milano\s*[-–—|•]\s*)?(?:data|date|print\s+date|printed\s+on|generated\s+on|aggiornato\s+al)\s*:?\s*)?\d{1,2}[/.-]\d{1,2}[/.-]\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/i,
  /^(?:(?:politecnico\s+di\s+milano\s*[-–—|•]\s*)?(?:data|date|print\s+date|printed\s+on|generated\s+on|aggiornato\s+al)\s*:?\s*)?\d{4}-\d{2}-\d{2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/i,
];

const POLIMI_INLINE_FOOTER_DATE_PATTERN =
  /\b(?:data|date|print\s+date|printed\s+on|generated\s+on|aggiornato\s+al)\s*:\s*(?:\d{1,2}[/.-]\d{1,2}[/.-]\d{4}|\d{4}-\d{2}-\d{2})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?/gi;

const POLIMI_LANGUAGE_SENTENCE_PATTERN =
  /course\s+offered\s+in\s+([A-Za-z]+(?:\s*(?:\/|and|,)\s*[A-Za-z]+)*)/i;

const COURSE_LABEL = /^course$/i;
const CODE_LABEL = /^(?:id\s+code|course\s+code|code)$/i;
const TITLE_LABEL = /^(?:course\s+title|title)$/i;
const COURSE_PREFIX = /^(\d{5,8})\s*[-–—]\s*/;

/**
 * Deterministic extraction and PII removal profile for Politecnico di Milano
 * (`onlineservices.polimi.it/schedaincarico/.../SchedaPublic.do`) (`FU-09`,
 * `DOMINIO.md` §5.2).
 *
 * - Strips footer print dates (`30/11/2026`, `Print date: ...`) so repeated
 *   downloads on different days produce one capture via AR-13.
 * - Discards `Lecturer(s)`, `Lecturers: Titolare (Co-titolari)`, `Titolare`,
 *   `Co-titolari` and `RicercaPerDocentiPublic.do` links before creating fragments.
 * - Preserves exact credits in system `CFU` (`5.0` / `5.00`).
 */
const polimiProfile: ConnectorExtractionProfile = {
  profileId: POLIMI_CONNECTOR_ID,
  version: "1.2.0",
  format: "html",
  defaultEncoding: "utf-8",
  excludeSelectors: [
    "nav",
    "header",
    "footer",
    "#footer",
    ".footer",
    ".polifooter",
    ".page-footer",
    ".print-date",
    ".breadcrumb",
  ],
  headingSelectors: ["td.TitleInfoCard"],
  excludeLinePatterns: [...POLIMI_FOOTER_DATE_LINE_PATTERNS],
  pii: {
    sectionSelectors: [
      "#lecturers",
      ".lecturers",
      "[data-section='lecturers']",
      "a[href*='RicercaPerDocentiPublic.do']",
    ],
    sectionHeadingPatterns: [
      /^lecturer(?:\(s\)|s)?\b/i,
      /^docent[ei]\b/i,
      /^titolare\b/i,
    ],
    tableColumnPatterns: [
      /^lecturer(?:\(s\)|s)?$/i,
      /^docent[ei]$/i,
      /^titolare(?:\s*\(co-titolari\))?$/i,
    ],
    inlineLabelPatterns: [
      /^lecturer(?:\(s\)|s)?(?:\s*:\s*titolare\s*\(co-titolari\))?$/i,
      /^titolare(?:\s*\(co-titolari\))?$/i,
      /^co-titolari$/i,
      /^docent[ei]$/i,
    ],
    personalUrlPatterns: [
      /https?:\/\/[^\s"'<>)]*RicercaPerDocentiPublic\.do[^\s"'<>)]*/i,
      /\/[^\s"'<>)]*RicercaPerDocentiPublic\.do[^\s"'<>)]*/i,
    ],
  },
  fields: {
    code: [
      { labelPattern: CODE_LABEL },
      { labelPattern: COURSE_LABEL, valuePattern: COURSE_PREFIX },
      {
        selector: {
          css: "[data-field='code'], .course-code",
          // A table cell needs its own label. Programme rows can cite other codes.
          accepts: (node) => !node.closest("table"),
        },
      },
    ],
    title: [
      { labelPattern: TITLE_LABEL },
      {
        labelPattern: COURSE_LABEL,
        valuePattern: /^\d{5,8}\s*[-–—]\s*(.+)$/s,
        collapseWhitespace: true,
      },
    ],
    credits: [
      {
        labelPattern: /^credits?\s*\(cfu\s*\/\s*ects\)$/i,
        defaultCreditSystem: POLIMI_CREDIT_SYSTEM,
      },
      {
        labelPattern: /^(?:cfu|credits?(?:\s*\(cfu\))?)$/i,
        defaultCreditSystem: POLIMI_CREDIT_SYSTEM,
      },
    ],
    period: [{ labelPattern: /^(?:period|semester)$/i }],
    languages: [
      {
        labelPattern:
          /^(?:language(?:\s+of\s+instruction)?|teaching\s+language)$/i,
      },
      {
        sectionHeadingPattern:
          /^information\s+in\s+english\s+to\s+support\s+internationalization\b/i,
        valuePattern: POLIMI_LANGUAGE_SENTENCE_PATTERN,
      },
      {
        labelPattern:
          /^information\s+in\s+english\s+to\s+support\s+internationalization$/i,
        valuePattern: POLIMI_LANGUAGE_SENTENCE_PATTERN,
      },
    ],
    learningOutcomes: [
      { sectionHeadingPattern: /^expected\s+learning\s+outcomes?\b/i },
      { labelPattern: /^expected\s+learning\s+outcomes?$/i },
    ],
    contents: [
      { sectionHeadingPattern: /^(?:topics|goals|programme|syllabus)\b/i },
      { labelPattern: /^(?:topics|goals)$/i },
    ],
  },
  criticalFields: ["code", "title", "credits", "contents"],
};

export const polimiExtractionProfile: ConnectorExtractionProfile = {
  ...polimiProfile,
  originalHtmlAnchors: true,
  htmlCourseRows: {
    labels: [COURSE_LABEL, CODE_LABEL, TITLE_LABEL],
    containsContact(text) {
      // Check across line breaks too, before the row can become a title.
      const unfolded = text.replace(/\s+/g, " ");
      return (
        /@|\b(?:lecturers?|docent[ei]|titolare|co-titolari)\b|RicercaPerDocentiPublic\.do/i.test(
          unfolded,
        ) ||
        sumPiiBreakdown(scrubPiiText(unfolded, polimiProfile.pii).breakdown) > 0
      );
    },
    containsMultipleCodes(label, value) {
      if (CODE_LABEL.test(label)) return /\n\d{5,8}\b/.test(value);
      const title = COURSE_LABEL.test(label)
        ? value.replace(COURSE_PREFIX, "")
        : value;
      return /\b\d{5,8}\s*[-–—]|\n\d{5,8}\b/.test(title);
    },
    validate(pairs) {
      const titles = pairs.filter(({ label }) => !CODE_LABEL.test(label));
      if (titles.some(({ value }) => /(?:…|\.{3})$/.test(value)))
        return { field: "title", reason: "truncated_value" };
      return titles.length > 1
        ? { field: "title", reason: "conflicting_values" }
        : null;
    },
  },
};

/**
 * AR-13 content normalizer for Politecnico di Milano HTML pages (`FU-09`):
 * removes dynamic daily footer dates (`30/11/2026`, `Print date: ...`) and PII
 * so repeated downloads on different days yield identical `normalizedTextSha256`.
 */
export const polimiHtmlNormalizer = createSafeProfileNormalizer(polimiProfile, {
  version: POLIMI_NORMALIZER_VERSION,
  normalizeText: (text) =>
    text
      .replace(POLIMI_INLINE_FOOTER_DATE_PATTERN, "")
      .split("\n")
      .filter(
        (line) =>
          !POLIMI_FOOTER_DATE_LINE_PATTERNS.some((re) =>
            re.test(normalizeLine(line)),
          ),
      )
      .join("\n"),
});

export type FetchPolimiGuideOptions = ConnectorFetchOptions & {
  /** Optional already-acquired technical `JSESSIONID` cookie header. */
  sessionCookie?: string;
  /** Optional public gateway URL (`getservizio.xml`) to bootstrap `JSESSIONID`. */
  sessionBootstrapUrl?: string;
};

/**
 * Fetches a registered Politecnico di Milano HTML guide through `fetchSource`,
 * strictly enforcing `blockedHosts: ["www4.ceda.polimi.it"]`, 5-second spacing,
 * optional technical `JSESSIONID` cookie bootstrap and the AR-13 footer-date
 * normalizer (`FU-09`).
 */
export const polimiConnector: SourceConnector<typeof POLIMI_CONNECTOR_ID> =
  createConfigurableConnector({
    id: POLIMI_CONNECTOR_ID,
    format: "html",
    defaultMinIntervalSeconds: POLIMI_MIN_INTERVAL_SECONDS,
    defaultBaseUrl: POLIMI_DEFAULT_BASE_URL,
    legalNoticeUrl: POLIMI_LEGAL_NOTICE_URL,
    blockedHosts: POLIMI_BLOCKED_HOSTS,
    normalizer: polimiHtmlNormalizer,
    extractionProfile: polimiExtractionProfile,
    customFetch: async (ctx): Promise<FetchSourceResult> => {
      const opts = ctx.options as FetchPolimiGuideOptions;
      let cookieHeader: string | null = opts.sessionCookie ?? null;

      if (
        !cookieHeader &&
        opts.sessionBootstrapUrl &&
        ctx.source.status === "active" &&
        ctx.source.tdmReservation !== "reserved"
      ) {
        const bootstrap = await politeHttpRequest({
          url: opts.sessionBootstrapUrl,
          method: "GET",
          minIntervalSeconds: ctx.minIntervalSeconds,
          blockedHosts: ctx.blockedHosts,
          fetchFn: opts.fetchFn,
          robotsCache: opts.robotsCache,
          rateLimiter: opts.rateLimiter,
          lookupAddresses: opts.lookupAddresses,
          userAgent: opts.userAgent,
          botName: opts.botName,
          maxAttempts: opts.maxAttempts,
          baseBackoffMs: opts.baseBackoffMs,
          maxRedirects: opts.maxRedirects,
          robotsTimeoutMs: opts.robotsTimeoutMs,
          requestTimeoutMs: opts.requestTimeoutMs,
          maxBytes: opts.maxBytes,
          maxRetryAfterMs: opts.maxRetryAfterMs,
          allowPrivateAddresses: opts.allowPrivateAddresses,
          now: opts.now,
          sleep: opts.sleep,
        });
        if (bootstrap.outcome === "ok") {
          cookieHeader = extractCookieHeader(bootstrap.headers);
        } else if (bootstrap.outcome === "reserved") {
          return {
            outcome: "reserved",
            captureId: null,
            storedNewCapture: false,
            httpStatus: bootstrap.httpStatus,
            attempts: 1,
            fileKey: null,
            fileSha256: null,
            normalizedTextSha256: null,
            normalizerVersion: null,
          };
        } else if (bootstrap.errorCode === "BLOCKED_HOST") {
          return {
            outcome: "failed",
            captureId: null,
            storedNewCapture: false,
            httpStatus: null,
            attempts: 0,
            fileKey: null,
            fileSha256: null,
            normalizedTextSha256: null,
            normalizerVersion: null,
          };
        }
      }

      return fetchSource({
        ...opts,
        sourceId: ctx.source.id,
        targetUrl: ctx.targetUrl,
        normalizer: ctx.normalizer,
        minIntervalSeconds: ctx.minIntervalSeconds,
        blockedHosts: ctx.blockedHosts,
        requestHeaders: cookieHeader ? { cookie: cookieHeader } : undefined,
      });
    },
  });

export type PolimiDiscoveredGuide = {
  code: string;
  title: string;
  credits: string | null;
  period: string | null;
  guideUrl: string;
};

export type DiscoverPolimiGuidesInput = PoliteHttpOptions & {
  /** Gateway URL for `ManifestoPublic.do` bootstrap (defaults to `aunicalogin.polimi.it`). */
  gatewayUrl?: string;
  /** Full `ManifestoPublic.do` URL (when already known or simulated in tests). */
  manifestoUrl: string;
};

export type DiscoverPolimiGuidesResult =
  | {
      outcome: "ok";
      manifestoUrl: string;
      guides: PolimiDiscoveredGuide[];
      droppedTeacherCells: number;
      skippedBlockedLinks: number;
    }
  | {
      outcome: "robots_disallowed" | "reserved" | "failed";
      manifestoUrl: string;
      guides: [];
      droppedTeacherCells: 0;
      skippedBlockedLinks: 0;
      errorCode: string;
    };

const POLIMI_TEACHER_HEADER_PATTERN =
  /\b(?:lecturer(?:\(s\)|s)?|docent[ei]|titolare)\b/i;

/**
 * Parses Politecnico di Milano `ManifestoPublic.do` HTML after stripping
 * `Lecturer(s)` columns and `RicercaPerDocentiPublic.do` links (`FU-09`),
 * and skipping any legacy `www4.ceda.polimi.it` links.
 */
export function parsePolimiManifestoHtml(
  htmlText: string,
  baseUrl: string = POLIMI_DEFAULT_BASE_URL,
  blockedHosts: readonly string[] = POLIMI_BLOCKED_HOSTS,
): {
  guides: PolimiDiscoveredGuide[];
  droppedTeacherCells: number;
  skippedBlockedLinks: number;
} {
  const root = parse(htmlText, { comment: false });
  const effectiveBlocked = mergeBlockedHosts(
    POLIMI_BLOCKED_HOSTS,
    blockedHosts,
  );
  let droppedTeacherCells = 0;
  let skippedBlockedLinks = 0;

  // Strip RicercaPerDocentiPublic.do anchors and Lecturer columns before reading.
  for (const anchor of root.querySelectorAll(
    "a[href*='RicercaPerDocentiPublic.do']",
  )) {
    anchor.remove();
    droppedTeacherCells++;
  }

  for (const table of root.querySelectorAll("table")) {
    const rows = table
      .querySelectorAll("tr")
      .filter((r) => r.closest("table") === table);
    const headerRow = rows.find((r) =>
      r.querySelectorAll("th").some((th) => th.parentNode === r),
    );
    if (!headerRow) continue;
    const piiCols = new Set<number>();
    headerRow
      .querySelectorAll("th, td")
      .filter((c) => c.parentNode === headerRow)
      .forEach((cell, idx) => {
        if (POLIMI_TEACHER_HEADER_PATTERN.test(normalizeLine(cell.text))) {
          piiCols.add(idx);
        }
      });
    if (piiCols.size === 0) continue;
    for (const row of rows) {
      const cells = row
        .querySelectorAll("th, td")
        .filter((c) => c.parentNode === row);
      cells.forEach((cell, idx) => {
        if (!piiCols.has(idx)) return;
        if (row !== headerRow && normalizeLine(cell.text).length > 0) {
          droppedTeacherCells++;
        }
        cell.remove();
      });
    }
  }

  const guides: PolimiDiscoveredGuide[] = [];
  const seenUrls = new Set<string>();

  for (const table of root.querySelectorAll("table")) {
    const rows = table
      .querySelectorAll("tr")
      .filter((r) => r.closest("table") === table);
    const headerRow = rows.find((r) =>
      r.querySelectorAll("th").some((th) => th.parentNode === r),
    );
    const headerTexts = headerRow
      ? headerRow
          .querySelectorAll("th, td")
          .filter((c) => c.parentNode === headerRow)
          .map((c) => normalizeLine(c.text))
      : [];
    const titleColIdx = headerTexts.findIndex((h) =>
      /^(?:course\s+title|course|insegnamento|denominazione)$/i.test(h),
    );

    for (const row of rows) {
      const link = row.querySelectorAll("a[href]").find((a) => {
        const href = a.getAttribute("href") ?? "";
        return (
          /SchedaPublic\.do/i.test(href) ||
          /id_servizio=178/i.test(href) ||
          /EVN_DETTAGLIO_RIGA_MANIFESTO/i.test(href)
        );
      });
      if (!link) continue;

      const href = link.getAttribute("href")?.trim();
      if (!href) continue;
      let resolved: string;
      try {
        resolved = new URL(href, baseUrl).href;
      } catch {
        continue;
      }
      if (isHostBlocked(resolved, effectiveBlocked)) {
        skippedBlockedLinks++;
        continue;
      }
      if (seenUrls.has(resolved)) continue;
      seenUrls.add(resolved);

      const rawCells = row
        .querySelectorAll("td")
        .filter((cell) => cell.parentNode === row)
        .map(
          (cell) =>
            scrubPiiText(normalizeLine(cell.text), polimiExtractionProfile.pii)
              .text,
        );
      const cells = rawCells.filter(Boolean);
      const linkTitle = scrubPiiText(
        normalizeLine(link.text),
        polimiExtractionProfile.pii,
      ).text;
      const code = cells.find((c) => /^\d{5,8}$/.test(c)) ?? cells[0] ?? "";
      const credits =
        cells.find(
          (c) =>
            c !== code && /^\d{1,2}(?:[.,]\d+)?(?:\s*(?:cfu|ects))?$/i.test(c),
        ) ?? null;
      const period =
        cells.find((c) =>
          /\b(?:1st|2nd)\s+sem(?:ester)?\b|\b(?:semester|semestre|annual)\b/i.test(
            c,
          ),
        ) ?? null;
      const colTitle =
        titleColIdx >= 0 ? (rawCells[titleColIdx] ?? "").trim() : "";
      const title =
        linkTitle ||
        colTitle ||
        cells.find(
          (c) =>
            c !== code &&
            c !== credits &&
            c !== period &&
            !/^[A-Z]{2,5}(?:-[A-Z0-9]+)?\/\d{2}[A-Z]?$/i.test(c) &&
            c.length > 3,
        ) ||
        "";

      if (!code || !title) continue;
      guides.push({ code, title, credits, period, guideUrl: resolved });
    }
  }

  return { guides, droppedTeacherCells, skippedBlockedLinks };
}

/** Discovers Politecnico di Milano guides from `ManifestoPublic.do` via polite GET (`FU-09`). */
export async function discoverPolimiGuides(
  input: DiscoverPolimiGuidesInput,
): Promise<DiscoverPolimiGuidesResult> {
  const minIntervalSeconds = Math.max(
    POLIMI_MIN_INTERVAL_SECONDS,
    input.minIntervalSeconds ?? POLIMI_MIN_INTERVAL_SECONDS,
  );
  const blockedHosts = mergeBlockedHosts(
    POLIMI_BLOCKED_HOSTS,
    input.blockedHosts,
  );
  const shared: PoliteHttpOptions = {
    ...input,
    minIntervalSeconds,
    blockedHosts,
  };

  let cookieHeader: string | null = null;
  if (input.gatewayUrl) {
    const gwRes = await politeHttpRequest({
      ...shared,
      url: input.gatewayUrl,
      method: "GET",
    });
    if (gwRes.outcome !== "ok") {
      return {
        outcome: gwRes.outcome,
        manifestoUrl: input.manifestoUrl,
        guides: [],
        droppedTeacherCells: 0,
        skippedBlockedLinks: 0,
        errorCode: gwRes.errorCode,
      };
    }
    cookieHeader = extractCookieHeader(gwRes.headers);
  }

  const manifestoRes = await politeHttpRequest({
    ...shared,
    url: input.manifestoUrl,
    method: "GET",
    headers: cookieHeader ? { cookie: cookieHeader } : undefined,
  });

  if (manifestoRes.outcome !== "ok") {
    return {
      outcome: manifestoRes.outcome,
      manifestoUrl: input.manifestoUrl,
      guides: [],
      droppedTeacherCells: 0,
      skippedBlockedLinks: 0,
      errorCode: manifestoRes.errorCode,
    };
  }

  const html = decodeHtmlBytes(
    manifestoRes.bytes,
    manifestoRes.contentType,
    "utf-8",
  );
  const parsed = parsePolimiManifestoHtml(
    html,
    manifestoRes.finalUrl,
    blockedHosts,
  );
  return {
    outcome: "ok",
    manifestoUrl: manifestoRes.finalUrl,
    guides: parsed.guides,
    droppedTeacherCells: parsed.droppedTeacherCells,
    skippedBlockedLinks: parsed.skippedBlockedLinks,
  };
}
