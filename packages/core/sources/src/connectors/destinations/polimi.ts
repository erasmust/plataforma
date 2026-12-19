import { type HTMLElement, parse } from "node-html-parser";
import {
  decodeHtmlBytes,
  parseHtmlDocument,
} from "../../extraction/html-parser.ts";
import {
  normalizePiiLabel,
  sanitizeDocumentPii,
  scrubPiiText,
  sumPiiBreakdown,
} from "../../extraction/pii.ts";
import { normalizeLine } from "../../extraction/text.ts";
import type { ConnectorExtractionProfile } from "../../extraction/types.ts";
import { type FetchSourceResult, fetchSource } from "../../fetcher.ts";
import {
  extractCookieHeader,
  type PoliteHttpOptions,
  politeHttpRequest,
} from "../../http-polite.ts";
import type { ContentNormalizer, NormalizeInput } from "../../normalizer.ts";
import { isHostBlocked } from "../../url-safety.ts";
import {
  createConfigurableConnector,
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
export const POLIMI_NORMALIZER_VERSION = "polimi-scheda-html-norm@1.2.1";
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
const CODE_SELECTOR = "[data-field='code'], .course-code";
const TITLE_LABEL = /^(?:course\s+title|title)$/i;
const COURSE_PREFIX = /^(\d{5,8})\s*[-–—]\s*/;
const DUAL_CREDIT_LABEL = /^credits?\s*\(cfu\s*\/\s*ects\)$/i;
const CREDIT_LABEL = /^(?:cfu|credits?(?:\s*\(cfu\))?)$/i;
const LEARNING_OUTCOMES_HEADING = /^expected\s+learning\s+outcomes?\b/i;
const LEARNING_OUTCOMES_LABEL = /^expected\s+learning\s+outcomes?$/i;
const CONTENTS_HEADING = /^(?:topics|goals|programme|syllabus)\b/i;
const CONTENTS_LABEL = /^(?:topics|goals)$/i;

function rowLabels(row: HTMLElement) {
  return row.children
    .filter((node) => node.tagName === "TH" || node.tagName === "TD")
    .map((node) => normalizePiiLabel(normalizeLine(node.text)).toLowerCase());
}

const TEACHING_ROLE = /lecturer|docent[ei]|titolare|co-titolari/i;

function hasCourseNumber(text: string) {
  return /\d{5}/.test(text.replace(/\s+/g, ""));
}

function isTeachingLabel(label: string) {
  // A role embedded in a numbered course value makes the row private,
  // but does not turn the other courses in a plan into a staff directory.
  return (
    !COURSE_PREFIX.test(label) &&
    TEACHING_ROLE.test(label.normalize("NFKC").replace(/\s+/g, ""))
  );
}

// A TD can label a whole column. Treat a teaching label as a horizontal
// metadata pair only if every row below it is also a labelled record.
function teachingTables(rows: readonly HTMLElement[]) {
  const tables = new Set<HTMLElement>();
  const unlabelled = new Set<HTMLElement>();
  const fields = Object.values(polimiExtractionProfile.fields).flatMap(
    (rules) =>
      rules.flatMap(({ labelPattern }) => (labelPattern ? [labelPattern] : [])),
  );
  for (const row of rows.toReversed()) {
    const table = row.closest("table");
    if (!table || tables.has(table)) continue;
    const labels = rowLabels(row);
    if (
      labels.length % 2 !== 0 ||
      labels.some((label, index) =>
        index % 2 === 0
          ? !isTeachingLabel(label) &&
            !fields.some((pattern) => pattern.test(label))
          : isTeachingLabel(label) && !isTeachingLabel(labels[index - 1] ?? ""),
      )
    )
      unlabelled.add(table);
    if (unlabelled.has(table) && labels.some(isTeachingLabel))
      tables.add(table);
  }
  return tables;
}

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
export const polimiExtractionProfile: ConnectorExtractionProfile = {
  profileId: POLIMI_CONNECTOR_ID,
  version: "1.2.1",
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
    preserveCleanHtmlPunctuation: {
      sectionHeadingPatterns: [LEARNING_OUTCOMES_HEADING, CONTENTS_HEADING],
      labelPatterns: [LEARNING_OUTCOMES_LABEL, CONTENTS_LABEL],
    },
  },
  fields: {
    code: [
      { labelPattern: CODE_LABEL },
      { labelPattern: COURSE_LABEL, valuePattern: COURSE_PREFIX },
      { selector: CODE_SELECTOR },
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
        labelPattern: DUAL_CREDIT_LABEL,
        defaultCreditSystem: POLIMI_CREDIT_SYSTEM,
      },
      {
        labelPattern: CREDIT_LABEL,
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
      { sectionHeadingPattern: LEARNING_OUTCOMES_HEADING },
      { labelPattern: LEARNING_OUTCOMES_LABEL },
    ],
    contents: [
      { sectionHeadingPattern: CONTENTS_HEADING },
      { labelPattern: CONTENTS_LABEL },
    ],
  },
  criticalFields: ["code", "title", "credits", "contents"],
  originalHtmlAnchors: true,
  htmlCourseRows: {
    labels: [COURSE_LABEL, CODE_LABEL, TITLE_LABEL],
    codeSelector: CODE_SELECTOR,
    creditLabels: [DUAL_CREDIT_LABEL, CREDIT_LABEL],
    teachingTables,
    isProgrammeHeader(row) {
      const headings = rowLabels(row);
      const programme = headings.indexOf("programme");
      const course = headings.indexOf("course");
      // Alternating key/value rows can also contain both labels.
      return (
        programme >= 0 &&
        course >= 0 &&
        (Math.abs(programme - course) === 1 ||
          (headings.some(isTeachingLabel) && !headings.some(hasCourseNumber)) ||
          row.children.every((node) => node.tagName === "TH"))
      );
    },
    containsContact(text) {
      // A break can occur between words or inside a role or address.
      const compact = text.normalize("NFKC").replace(/\s+/g, "");
      if (
        TEACHING_ROLE.test(compact) ||
        /@|[([](?:at|arroba)[)\]]|RicercaPerDocentiPublic\.do/i.test(compact)
      )
        return true;
      return [text.replace(/\s+/g, " "), text.replace(/\n/g, "")].some(
        (candidate) =>
          sumPiiBreakdown(
            scrubPiiText(candidate, polimiExtractionProfile.pii).breakdown,
          ) > 0,
      );
    },
    inspectCodes(value, label) {
      // Check every possible start: a break can split a code or separate two.
      // Reconstructed digits are vetoes only, never evidence for a field.
      const codes: string[] = [];
      for (const match of value.matchAll(/\b(?=((?:\d\n?){4,7}\d)\b)/g)) {
        if (match[1]) codes.push(match[1].replaceAll("\n", ""));
        if (codes.length === 2) break;
      }
      return {
        codes,
        multiple: codes.length > (label && TITLE_LABEL.test(label) ? 0 : 1),
      };
    },
    validate(pairs) {
      // A standalone CSS code can conflict with the header but cannot tie
      // an unrelated title to a course without a labelled row.
      if (
        pairs.some(
          ({ label, value }) => CODE_LABEL.test(label) && value.includes("\n"),
        ) ||
        !pairs.some(
          ({ label, value }) =>
            CODE_LABEL.test(label) ||
            (COURSE_LABEL.test(label) && COURSE_PREFIX.test(value)),
        )
      ) {
        return { field: "code", reason: "unlocatable_evidence" };
      }
      const titles = pairs.filter(({ label }) => !CODE_LABEL.test(label));
      if (
        titles.some(
          ({ label, value }) =>
            COURSE_LABEL.test(label) &&
            !/\p{L}/u.test(value.replace(COURSE_PREFIX, "")),
        )
      )
        return { field: "title", reason: "unlocatable_evidence" };
      if (titles.some(({ value }) => /(?:…|\.{3})$/.test(value)))
        return { field: "title", reason: "truncated_value" };
      return titles.length > 1
        ? { field: "title", reason: "conflicting_values" }
        : null;
    },
  },
};

// AR-13 must compare the same evidence as extraction without fingerprinting
// redacted text. A doubtful match needs review even when the visible text ties.
function normalizePolimi({ bytes, contentType }: NormalizeInput) {
  try {
    const parsed = parseHtmlDocument(
      bytes,
      polimiExtractionProfile,
      contentType,
      false,
      "normalize",
    );
    const { document } = sanitizeDocumentPii(
      parsed.document,
      polimiExtractionProfile.pii,
    );
    const text = document.sections
      .map(({ heading, text }) => (heading ? `${heading}\n${text}` : text))
      .join("\n")
      .replace(POLIMI_INLINE_FOOTER_DATE_PATTERN, "")
      .split("\n")
      .map((line) => normalizeLine(line))
      .filter(
        (line) =>
          line && !POLIMI_FOOTER_DATE_LINE_PATTERNS.some((re) => re.test(line)),
      )
      .join("\n");
    return text
      ? {
          text,
          partial: Boolean(
            parsed.checkCourseRows?.(document) ||
              parsed.checkCourseSections?.(document).partial,
          ),
        }
      : null;
  } catch {
    return null;
  }
}

export const polimiHtmlNormalizer: ContentNormalizer = {
  version: POLIMI_NORMALIZER_VERSION,
  normalize: (input) => normalizePolimi(input)?.text ?? null,
  normalizeForCapture: async (input) => normalizePolimi(input),
};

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
