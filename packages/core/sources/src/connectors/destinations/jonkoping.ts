import { gunzipSync } from "node:zlib";
import { MAX_FILE_BYTES } from "@ea/files";
import { parse } from "node-html-parser";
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

export const JONKOPING_CONNECTOR_ID = "jonkoping-syllabus-html" as const;
/** FU-04: 1 request every 5 seconds per server (`ju.se` and `syllabus.ju.se`). */
export const JONKOPING_MIN_INTERVAL_SECONDS = 5;
export const JONKOPING_DEFAULT_BASE_URL =
  "https://syllabus.ju.se/Syllabus/CourseOccasion";
export const JONKOPING_PORTAL_BASE_URL = "https://ju.se";
export const JONKOPING_LEGAL_NOTICE_URL =
  "https://ju.se/en/about-us/about-the-website";
export const JONKOPING_NORMALIZER_VERSION =
  "jonkoping-syllabus-html-norm@1.1.3";
/** FU-04: Jönköping publishes exact credits in Swedish higher education credits (`hp`). */
export const JONKOPING_CREDIT_SYSTEM = "hp" as const;

/**
 * Deterministic extraction and PII removal profile for Jönköping University
 * (`syllabus.ju.se`) HTML syllabi (`FU-04`, `DOMINIO.md` §5.2).
 *
 * - Decodes UTF-8 (honoring HTTP header over legacy `<meta charset="iso-8859-1">`).
 * - Stores exact credits in system `hp` (`7.5`, `2.5`, `1.5`, `3.5`).
 * - Defense-in-depth PII stripping for any `Course responsible` / `Examiner`
 *   blocks, personal emails and direct phone numbers.
 */
export const jonkopingExtractionProfile: ConnectorExtractionProfile = {
  profileId: JONKOPING_CONNECTOR_ID,
  version: "1.3.3",
  format: "html",
  defaultEncoding: "utf-8",
  excludeSelectors: ["nav", "header", "footer"],
  pii: {
    sectionSelectors: [
      ".course-responsible",
      ".examiner",
      "[data-section='responsible']",
      "[data-section='examiner']",
      "[data-section='contact']",
    ],
    sectionHeadingPatterns: [
      /^course\s+responsible(?:\s*\/\s*examiner)?\b/i,
      /^examiner(?:s)?\b/i,
      /^contact\s+(?:person|information)\b/i,
    ],
    tableColumnPatterns: [/^course\s+responsible$/i, /^examiner$/i],
    inlineLabelPatterns: [
      /^course\s+responsible(?:\s*\/\s*examiner)?$/i,
      /^examiner(?:s)?$/i,
      /^contact\s+person$/i,
    ],
    personalUrlPatterns: [/https?:\/\/ju\.se\/personinfo[^\s"'<>)]*/i],
  },
  fields: {
    code: [
      { labelPattern: /^course\s+code$/i },
      { selector: "[data-field='course-code'], .course-code" },
    ],
    title: [
      { labelPattern: /^course\s+title$/i },
      {
        sectionHeadingPattern: /^course\s+syllabus\b/i,
        valuePattern:
          /^(.+?),\s*\d+(?:[.,]\d+)?\s*(?:credits?|hp|h[oö]gskolepo[aä]ng)\b/im,
      },
      { selector: "main h1, article h1, h1" },
    ],
    credits: [
      {
        labelPattern: /^(?:higher\s+education\s+)?credits?$/i,
        htmlCreditFormat: "single",
        defaultCreditSystem: JONKOPING_CREDIT_SYSTEM,
      },
      {
        sectionHeadingPattern: /^course\s+syllabus\b/i,
        htmlCreditFormat: "unit_required",
        creditMarker:
          /\b(?:credits?|hp|h[oö]gskolepo[aä]ng|ects|cfu|cp|lp|cats|leistungspunkte?)\b/i,
        titleEvidence: {
          selector: ".huvudBenamning",
          labelPattern: /^course\s+title$/i,
          translatedCreditMarker: /\bh[oö]gskolepo[aä]ng\b/i,
          blocks: {
            selector: "p, div, span[lang]:not(p *, div *)",
            translated: "[lang|='sv' i]",
            scope: "section, article, [role='region']",
            independent:
              "aside, blockquote, figure, li, pre, address, details, [role='note'], [role='complementary']",
          },
        },
        defaultCreditSystem: JONKOPING_CREDIT_SYSTEM,
      },
      {
        selector: "[data-field='credits'], .course-credits",
        htmlCreditFormat: "single",
        defaultCreditSystem: JONKOPING_CREDIT_SYSTEM,
      },
    ],
    // "Valid From" dates the syllabus. Only the edition can establish a teaching term when the syllabus omits one.
    period: [{ labelPattern: /^(?:semester|period|study\s+period)$/i }],
    languages: [
      {
        labelPattern: /^(?:language\s+of\s+instruction|teaching\s+language)$/i,
        valuePattern:
          /(?:language\s+of\s+instruction\s+is\s+(?:in\s+)?)?([A-Za-z]+(?:\s*(?:\/|and|,)\s*[A-Za-z]+)*)/i,
      },
      {
        sectionHeadingPattern: /^type\s+of\s+instruction\b/i,
        valuePattern:
          /language\s+of\s+instruction\s+is\s+(?:in\s+)?([A-Za-z]+(?:\s*(?:and|\/|,)\s*[A-Za-z]+)*)/i,
      },
    ],
    learningOutcomes: [
      {
        sectionHeadingPattern:
          /^(?:intended\s+learning\s+outcomes(?:\s*\(ilo\))?|knowledge\s+and\s+understanding|skills\s+and\s+abilities|judgement\s+and\s+approach)\b/i,
      },
      { labelPattern: /^intended\s+learning\s+outcomes(?:\s*\(ilo\))?$/i },
    ],
    contents: [
      { sectionHeadingPattern: /^contents?\b/i },
      { labelPattern: /^contents?$/i },
    ],
  },
  criticalFields: ["code", "title", "credits", "contents"],
};

export const jonkopingConnector: SourceConnector<
  typeof JONKOPING_CONNECTOR_ID
> = createConfigurableConnector({
  id: JONKOPING_CONNECTOR_ID,
  format: "html",
  defaultMinIntervalSeconds: JONKOPING_MIN_INTERVAL_SECONDS,
  defaultBaseUrl: JONKOPING_DEFAULT_BASE_URL,
  legalNoticeUrl: JONKOPING_LEGAL_NOTICE_URL,
  normalizerVersion: JONKOPING_NORMALIZER_VERSION,
  extractionProfile: jonkopingExtractionProfile,
});

export type JonkopingEditionMetadata = {
  editionUrl: string;
  syllabusUrl: string;
  occasionUuid: string | null;
  school: string | null;
  level: string | null;
  period: string | null;
  applicationCode: string | null;
  droppedPiiBlocks: number;
};

export type DiscoverJonkopingGuidesInput = PoliteHttpOptions & {
  /** Sitemap index or child sitemap URL on `ju.se`. */
  sitemapUrl?: string;
  /** Optional filter on school name (e.g. `"School of Engineering"`). */
  schoolFilter?: string;
  /** Maximum number of edition pages to resolve in one discovery call. */
  maxEditions?: number;
};

export type DiscoverJonkopingGuidesResult =
  | {
      outcome: "ok";
      sitemapUrls: string[];
      editions: JonkopingEditionMetadata[];
      droppedPiiBlocks: number;
    }
  | {
      outcome: "robots_disallowed" | "reserved" | "failed";
      sitemapUrls: string[];
      editions: [];
      droppedPiiBlocks: 0;
      errorCode: string;
    };

const LOC_TAG_PATTERN = /<loc>\s*([^<\s][^<]*?)\s*<\/loc>/gi;
const SITEMAP_INDEX_PATTERN = /<sitemapindex\b/i;
const SYLLABUS_UUID_PATTERN = /\/Syllabus\/CourseOccasion\/([0-9a-f-]{8,64})/i;
const JONKOPING_COURSE_PATH_PATTERN =
  /\/en\/education\/(?:programme-courses|courses)\//i;
const JONKOPING_EDITION_PII_HEADING =
  /\b(?:course\s+responsible|examiner|contact\s+person)\b/i;

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'");
}

function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** Safely decodes raw XML or gzipped sitemap bytes with a bounded output cap. */
export function decodeSitemapBytes(
  bytes: Uint8Array,
  maxBytes: number = MAX_FILE_BYTES,
): string {
  const raw = isGzipBytes(bytes)
    ? gunzipSync(bytes, { maxOutputLength: maxBytes })
    : bytes;
  return new TextDecoder("utf-8").decode(raw);
}

/**
 * Parses a `ju.se` sitemap index or urlset XML, returning either child sitemap
 * URLs or static English course edition URLs (`/en/education/programme-courses/...`
 * and `/en/education/courses/...`).
 */
export function parseJonkopingSitemapXml(xmlText: string): {
  kind: "index" | "urlset";
  urls: string[];
} {
  const isIndex = SITEMAP_INDEX_PATTERN.test(xmlText);
  const seen = new Set<string>();
  const urls: string[] = [];

  for (const match of xmlText.matchAll(LOC_TAG_PATTERN)) {
    const loc = decodeXmlEntities((match[1] ?? "").trim());
    if (!loc || seen.has(loc)) continue;
    if (!isIndex && !JONKOPING_COURSE_PATH_PATTERN.test(loc)) continue;
    seen.add(loc);
    urls.push(loc);
  }

  return { kind: isIndex ? "index" : "urlset", urls };
}

/**
 * Parses a `ju.se` course edition page while strictly discarding the
 * `Course responsible / Examiner` personal data block (`FU-04`, `DOMINIO.md` §5.2)
 * before reading school, level, period, application code and `syllabus.ju.se` link.
 */
export function parseJonkopingEditionHtml(
  htmlText: string,
  editionUrl: string,
): JonkopingEditionMetadata | null {
  const root = parse(htmlText, { comment: false });
  let droppedPiiBlocks = 0;

  // Strip known PII blocks before reading any text or links.
  for (const el of root.querySelectorAll(
    ".course-responsible, .examiner, [data-section='responsible'], [data-section='examiner'], .contact-card",
  )) {
    el.remove();
    droppedPiiBlocks++;
  }
  for (const heading of root.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    if (JONKOPING_EDITION_PII_HEADING.test(normalizeLine(heading.text))) {
      const container = heading.closest("section, aside, article, div");
      if (container && container !== root) {
        container.remove();
      } else {
        heading.remove();
      }
      droppedPiiBlocks++;
    }
  }

  // Locate the syllabus.ju.se CourseOccasion link (enforcing ?lang=en).
  let syllabusUrl: string | null = null;
  let occasionUuid: string | null = null;
  for (const anchor of root.querySelectorAll("a[href]")) {
    const href = anchor.getAttribute("href")?.trim();
    if (!href) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, editionUrl);
    } catch {
      continue;
    }
    const uuidMatch = SYLLABUS_UUID_PATTERN.exec(resolved.pathname);
    if (!uuidMatch?.[1]) continue;
    occasionUuid = uuidMatch[1];
    resolved.searchParams.delete("pdf");
    resolved.searchParams.set("lang", "en");
    syllabusUrl = resolved.href;
    break;
  }

  if (!syllabusUrl) return null;

  const kv = new Map<string, string>();
  for (const dl of root.querySelectorAll("dl")) {
    let term: string | null = null;
    for (const child of dl.querySelectorAll("dt, dd")) {
      if (child.tagName === "DT") {
        term = normalizeLine(child.text).replace(/:$/, "").toLowerCase();
      } else if (child.tagName === "DD" && term) {
        const val = scrubPiiText(normalizeLine(child.text)).text;
        if (val) kv.set(term, val);
      }
    }
  }
  for (const row of root.querySelectorAll("tr")) {
    const cells = row.querySelectorAll("th, td");
    if (cells.length === 2) {
      const label = normalizeLine(cells[0]?.text ?? "")
        .replace(/:$/, "")
        .toLowerCase();
      const val = scrubPiiText(normalizeLine(cells[1]?.text ?? "")).text;
      if (label && val) kv.set(label, val);
    }
  }

  const pick = (keys: string[]): string | null => {
    for (const key of keys) {
      const found = kv.get(key);
      if (found) return found;
    }
    return null;
  };

  return {
    editionUrl,
    syllabusUrl,
    occasionUuid,
    school: pick(["school", "faculty", "department"]),
    level: pick(["level", "education cycle", "study level"]),
    period: pick(["period", "semester", "study period", "start"]),
    applicationCode: pick(["application code", "code"]),
    droppedPiiBlocks,
  };
}

/**
 * Discovers Jönköping `syllabus.ju.se` course guides via `ju.se` sitemap ->
 * static edition pages -> `syllabus.ju.se` links (no automated browser, ADR-015;
 * 5s floor per server; discards `Course responsible / Examiner` blocks).
 */
export async function discoverJonkopingGuides(
  input: DiscoverJonkopingGuidesInput = {},
): Promise<DiscoverJonkopingGuidesResult> {
  const sitemapUrl =
    input.sitemapUrl ?? `${JONKOPING_PORTAL_BASE_URL}/sitemapindex.xml`;
  const minIntervalSeconds = Math.max(
    JONKOPING_MIN_INTERVAL_SECONDS,
    input.minIntervalSeconds ?? JONKOPING_MIN_INTERVAL_SECONDS,
  );
  const shared: PoliteHttpOptions = { ...input, minIntervalSeconds };

  const rootRes = await politeHttpRequest({
    ...shared,
    url: sitemapUrl,
    method: "GET",
  });
  if (rootRes.outcome !== "ok") {
    return {
      outcome: rootRes.outcome,
      sitemapUrls: [sitemapUrl],
      editions: [],
      droppedPiiBlocks: 0,
      errorCode: rootRes.errorCode,
    };
  }

  const rootParsed = parseJonkopingSitemapXml(
    decodeSitemapBytes(rootRes.bytes, input.maxBytes ?? MAX_FILE_BYTES),
  );
  const sitemapUrls = [sitemapUrl];
  const editionUrls: string[] = [];

  if (rootParsed.kind === "urlset") {
    editionUrls.push(...rootParsed.urls);
  } else {
    for (const childUrl of rootParsed.urls) {
      sitemapUrls.push(childUrl);
      const childRes = await politeHttpRequest({
        ...shared,
        url: childUrl,
        method: "GET",
      });
      if (childRes.outcome !== "ok") continue;
      const childParsed = parseJonkopingSitemapXml(
        decodeSitemapBytes(childRes.bytes, input.maxBytes ?? MAX_FILE_BYTES),
      );
      editionUrls.push(...childParsed.urls);
    }
  }

  const limit =
    input.maxEditions !== undefined
      ? Math.max(0, input.maxEditions)
      : editionUrls.length;
  const editions: JonkopingEditionMetadata[] = [];
  const seenSyllabusUrls = new Set<string>();
  let droppedPiiBlocks = 0;

  for (const editionUrl of editionUrls.slice(0, limit)) {
    const pageRes = await politeHttpRequest({
      ...shared,
      url: editionUrl,
      method: "GET",
    });
    if (pageRes.outcome !== "ok") continue;
    const html = decodeHtmlBytes(pageRes.bytes, pageRes.contentType, "utf-8");
    const metadata = parseJonkopingEditionHtml(html, pageRes.finalUrl);
    if (!metadata) continue;
    droppedPiiBlocks += metadata.droppedPiiBlocks;
    if (
      input.schoolFilter &&
      !metadata.school
        ?.toLowerCase()
        .includes(input.schoolFilter.trim().toLowerCase())
    ) {
      continue;
    }
    if (seenSyllabusUrls.has(metadata.syllabusUrl)) continue;
    seenSyllabusUrls.add(metadata.syllabusUrl);
    editions.push(metadata);
  }

  return { outcome: "ok", sitemapUrls, editions, droppedPiiBlocks };
}
