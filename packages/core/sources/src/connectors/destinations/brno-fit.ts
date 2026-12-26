import { type HTMLElement, NodeType, parse } from "node-html-parser";
import {
  extractDocument,
  projectHtmlEvidence,
} from "../../extraction/extractor.ts";
import { parseHtmlCreditValue } from "../../extraction/html-credit-values.ts";
import { explicitLanguageList } from "../../extraction/html-declarations.ts";
import {
  decodeHtmlBytes,
  parseHtmlDocument,
} from "../../extraction/html-parser.ts";
import {
  isInlinePiiLine,
  sanitizeDocumentPii,
  scrubPiiText,
} from "../../extraction/pii.ts";
import { normalizeLine } from "../../extraction/text.ts";
import type { ConnectorExtractionProfile } from "../../extraction/types.ts";
import {
  type PoliteHttpOptions,
  politeHttpRequest,
} from "../../http-polite.ts";
import type { NormalizeInput } from "../../normalizer.ts";
import { createConfigurableConnector } from "../configurable.ts";
import type { SourceConnector } from "../types.ts";

export const BRNO_FIT_CONNECTOR_ID = "brno-fit-html" as const;
/** FU-03: 1 request every 5 seconds (well below FIT's `Request-rate: 5/1s`). */
export const BRNO_FIT_MIN_INTERVAL_SECONDS = 5;
export const BRNO_FIT_DEFAULT_BASE_URL = "https://www.fit.vut.cz/study";
export const BRNO_FIT_LEGAL_NOTICE_URL = "https://www.fit.vut.cz/fit/gdpr/.en";
const VERSION = "1.1.14";
export const BRNO_FIT_NORMALIZER_VERSION = `brno-fit-html-norm@${VERSION}`;
const LANGUAGE_LABEL =
  /^(?:language\s+of\s+instruction|teaching\s+language)\b/i;
const ANNOTATION_PERIOD = /\b((?:winter|summer|both)\s+semester)\b/i;
const ABBREVIATION =
  /^(?!acad\.?\s*year\b)(?!.*(?:semester|credits?|ects)\b)(?=.*[A-Za-z])([A-Za-z0-9][A-Za-z0-9_-]{1,15})$/i;
const summaryCode = {
  css: ".b-detail__summary > .b-detail__annot > .b-detail__annot-item:first-child",
  accepts: isSummaryAbbreviation,
};
const DEDICATED_CODE = "[data-field='code'], .course-abbr, .course-code";
// A query or fragment can mention a directory without linking to a person.
// Decode ASCII escapes on the path only, even alongside malformed escapes.
function isPrivateLink(node: HTMLElement) {
  const href = node.getAttribute("href") ?? "";
  const url = URL.parse(href, BRNO_FIT_DEFAULT_BASE_URL);
  if (url?.protocol === "mailto:" || url?.protocol === "tel:") return true;
  const path = url?.pathname ?? href.split(/[?#]/, 1)[0] ?? "";
  const decoded = path.replace(/%([\da-f]{2})/gi, (_, hex) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
  return /(?:^|[/\\])person(?:[/\\]|$)/i.test(decoded);
}
const STAFF_ROLE =
  /(?:(?:course\s+)?(?:guarantor|coordinator)|lecturer|instructor|teacher)s?/i;
const STAFF_LABELS = [new RegExp(`^${STAFF_ROLE.source}$`, "i")];

// Only the first slot of the complete FIT summary identifies an abbreviation.
// Check the same structure before and after redaction so removing a staff
// block cannot promote a different annotation to the code slot.
function isSummaryAbbreviation(node: HTMLElement): boolean {
  const group = node.parentNode;
  if (
    !group ||
    group.childNodes.some(
      (child) => child.nodeType === NodeType.TEXT_NODE && child.text.trim(),
    )
  )
    return false;
  const items = group.children;
  const [code, year, period, credits] = items;
  if (
    items.length !== 4 ||
    code !== node ||
    !year ||
    !period ||
    !credits ||
    items.some(
      (item) =>
        !item.classList.contains("b-detail__annot-item") ||
        item.children.length,
    )
  )
    return false;
  const abbreviation = normalizeLine(code.text);
  const semester = normalizeLine(period.text);
  return (
    ABBREVIATION.test(abbreviation) &&
    scrubPiiText(abbreviation, brnoFitExtractionProfile.pii).text ===
      abbreviation &&
    /^Acad\. year \d{4}\/\d{4}$/i.test(normalizeLine(year.text)) &&
    ANNOTATION_PERIOD.exec(semester)?.[0] === semester &&
    parseHtmlCreditValue(normalizeLine(credits.text), "ECTS", "unit_required")
      .ok
  );
}

/**
 * Deterministic extraction and PII removal profile for Brno University of
 * Technology (FIT) course cards (`FU-03`, `DOMINIO.md` §5.2).
 *
 * - Discards `Course Guarantor`, `Course Coordinator`, `Lecturer`, `Instructor`, `Teacher`,
 *   contact and personal directory links and the entire `Schedule` table
 *   (whose `Info` column contains teacher surnames).
 * - Preserves exact credits (`5` ECTS), semester (`Winter`/`Summer`),
 *   `Language of instruction`, `Learning objectives` and `Syllabus`.
 */
export const brnoFitExtractionProfile: ConnectorExtractionProfile = {
  profileId: BRNO_FIT_CONNECTOR_ID,
  version: VERSION,
  htmlLiteralCodeSelector: DEDICATED_CODE,
  htmlCreditBoundaries: {
    selector: DEDICATED_CODE,
    rowLabels: STAFF_LABELS,
  },
  collectLanguageEvidence: explicitLanguageList,
  format: "html",
  defaultEncoding: "utf-8",
  excludeSelectors: ["nav", "header", "footer", ".breadcrumb", ".breadcrumbs"],
  headingSelectors: [".b-detail__subtitle"],
  pii: {
    htmlStructuredInlineFields: true,
    preserveCleanHtmlPunctuation: {
      labelPatterns: [LANGUAGE_LABEL],
      sectionHeadingPatterns: [LANGUAGE_LABEL],
    },
    htmlPrivateElements: {
      css: "a[href], span, b, strong, em, i",
      accepts(node) {
        if (node.tagName === "A" && isPrivateLink(node)) return true;
        // A complete embedded attribution can split a word. Leave bare
        // roles to the structured guard that also removes their next value.
        const text = normalizeLine(node.text);
        return /[:：]\s*\S/.test(text) && isInlinePiiLine(text, STAFF_LABELS);
      },
    },
    sectionSelectors: [
      "#schedule",
      ".schedule",
      "table.schedule",
      "[data-section='schedule']",
      "[data-section='staff']",
      ".course-staff",
      ".course-teachers",
    ],
    sectionHeadingPatterns: [
      /^schedule\b/i,
      /^(?:course\s+)?guarantor(?:s)?\b/i,
      /^(?:course\s+)?coordinator(?:s)?\b/i,
      /^lecturer(?:s)?\b/i,
      /^instructor(?:s)?\b/i,
      /^teaching\s+staff\b/i,
    ],
    tableColumnPatterns: STAFF_LABELS,
    inlineLabelPatterns: STAFF_LABELS,
    inlineLinePatterns: [
      new RegExp(String.raw`\b${STAFF_ROLE.source}\s*[:：]\s*\S`, "i"),
    ],
    personalUrlPatterns: [
      /https?:\/\/www\.fit\.vut\.cz\/person\/[^\s"'<>)]*/i,
      /\/person\/\d+[^\s"'<>)]*/i,
    ],
  },
  fields: {
    code: [
      {
        labelPattern:
          /^(?:abbreviation|course\s+code|code|short\s+name|abbr\.?)$/i,
      },
      { selector: summaryCode, valuePattern: ABBREVIATION },
      { selector: DEDICATED_CODE },
    ],
    title: [
      { labelPattern: /^(?:course\s+)?(?:title|name)$/i },
      { selector: "main h1, article h1, h1" },
    ],
    credits: [
      {
        labelPattern: /^(?:ects\s+)?credits?$/i,
        htmlCreditFormat: "single",
        defaultCreditSystem: "ECTS",
      },
      {
        selector: ".b-detail__annot-item",
        creditMarker:
          /\b(?:credits?|hp|h[oö]gskolepo[aä]ng|ects|cfu|cp|lp|cats|leistungspunkte?)\b/i,
        htmlCreditFormat: "unit_required",
        defaultCreditSystem: "ECTS",
      },
      {
        selector: "[data-field='credits']",
        htmlCreditFormat: "single",
        defaultCreditSystem: "ECTS",
      },
    ],
    period: [
      { labelPattern: /^(?:semester|period)$/i },
      {
        selector: ".b-detail__annot-item",
        valuePattern: ANNOTATION_PERIOD,
      },
      {
        labelPattern: /^time\s+span$/i,
        valuePattern:
          /\b(winter(?:\s+semester)?|summer(?:\s+semester)?|both|ws|ss)\b/i,
      },
      { selector: "[data-field='semester']" },
    ],
    languages: [
      { labelPattern: LANGUAGE_LABEL, sectionHeadingPattern: LANGUAGE_LABEL },
    ],
    learningOutcomes: [
      {
        sectionHeadingPattern:
          /^(?:learning\s+(?:objectives|outcomes)|objectives?|aims\s+of\s+the\s+course)\b/i,
      },
      {
        labelPattern:
          /^(?:learning\s+(?:objectives|outcomes)|objectives?|aims\s+of\s+the\s+course)$/i,
      },
    ],
    contents: [
      {
        sectionHeadingPattern:
          /^(?:syllabus(?:\s+of\s+lectures)?|contents?(?:\s+of\s+lectures)?|course\s+contents?|brief\s+description|annotation|summary)\b/i,
      },
      {
        labelPattern:
          /^(?:syllabus(?:\s+of\s+lectures)?|contents?(?:\s+of\s+lectures)?|course\s+contents?|brief\s+description|annotation|summary)$/i,
      },
      { selector: ".b-detail__abstract" },
    ],
  },
  criticalFields: ["code", "title", "credits", "contents"],
};

// AR-13: the same visible text may lose the summary or dedicated code selector.
async function normalizeBrnoFit({ bytes, contentType }: NormalizeInput) {
  try {
    const profile = brnoFitExtractionProfile;
    const parsed = parseHtmlDocument(
      bytes,
      profile,
      contentType,
      false,
      "normalize",
    );
    const { document } = sanitizeDocumentPii(parsed.document, profile.pii);
    const text = document.sections
      .flatMap(({ heading, text }) => [heading, text])
      .filter(Boolean)
      .join("\n");
    const projection = projectHtmlEvidence(text, document, profile, parsed);
    let partial = projection.partial || Boolean(parsed.codeEvidenceInterrupted);
    if (!projection.text && !partial) return null;
    const lines = projection.text
      .split("\n")
      .map((line) => normalizeLine(line))
      .filter(Boolean);
    const summary = parsed.querySelectorAll(summaryCode);
    const dedicated = parsed.querySelectorAll(DEDICATED_CODE);
    if (summary.length || dedicated.length) {
      // Reuse the extractor's redaction, placeholder and conflict decisions.
      // Selector hits alone can still contain inline contacts or rejected codes.
      const { fields, qualityReport } = await extractDocument(
        { bytes, contentType },
        profile,
      );
      const code = fields.code;
      const hits = [...summary, ...dedicated];
      partial ||= hits.some((hit) => !text.includes(hit.text));
      if (
        qualityReport.reasons.includes("doubtful:code:multiple_course_codes")
      ) {
        lines.push(JSON.stringify({ multipleCourseCodes: true }));
      } else if (code) {
        const start = text.indexOf(code);
        if (start < 0) partial = true;
        else {
          const agrees = (hit: { text: string }) =>
            hit.text.toUpperCase() === code.toUpperCase();
          if (summary.some(agrees))
            lines.push(JSON.stringify({ summaryCodes: [code] }));
          // Identify the accepted value in the clean text without copying
          // arbitrary selector content, IDs or DOM paths into the marker.
          if (dedicated.some(agrees))
            lines.push(JSON.stringify({ dedicatedCode: [start, code.length] }));
        }
      }
    }
    return { text: lines.join("\n"), partial };
  } catch {
    return null;
  }
}

export const brnoFitConnector: SourceConnector<typeof BRNO_FIT_CONNECTOR_ID> =
  createConfigurableConnector({
    id: BRNO_FIT_CONNECTOR_ID,
    format: "html",
    defaultMinIntervalSeconds: BRNO_FIT_MIN_INTERVAL_SECONDS,
    defaultBaseUrl: BRNO_FIT_DEFAULT_BASE_URL,
    legalNoticeUrl: BRNO_FIT_LEGAL_NOTICE_URL,
    normalizer: {
      version: BRNO_FIT_NORMALIZER_VERSION,
      normalize: async (input) => (await normalizeBrnoFit(input))?.text ?? null,
      normalizeForCapture: normalizeBrnoFit,
    },
    extractionProfile: brnoFitExtractionProfile,
  });

export type BrnoFitStudyType = "ALL" | "Bc" | "NMgr" | "Dr";

export type BrnoFitDiscoveredGuide = {
  code: string;
  title: string;
  semester: string | null;
  credits: string | null;
  guideUrl: string;
};

export type DiscoverBrnoFitGuidesInput = PoliteHttpOptions & {
  baseUrl?: string;
  /** Starting academic year, e.g. `"2026"` or `"2026-27"`. */
  year: string;
  type?: BrnoFitStudyType;
  englishOnly?: boolean;
};

export type DiscoverBrnoFitGuidesResult =
  | {
      outcome: "ok";
      listingUrl: string;
      guides: BrnoFitDiscoveredGuide[];
    }
  | {
      outcome: "robots_disallowed" | "reserved" | "failed";
      listingUrl: string;
      guides: [];
      errorCode: string;
    };

function normalizeStartYear(raw: string): string {
  const trimmed = raw.trim();
  const match = /^(\d{4})(?:-\d{2})?$/.exec(trimmed);
  return match?.[1] ?? trimmed;
}

/** Builds the public FIT course listing URL (`/study/courses/.en?year=...&type=...`). */
export function buildBrnoFitListingUrl(input: {
  baseUrl?: string;
  year: string;
  type?: BrnoFitStudyType;
  englishOnly?: boolean;
}): string {
  const base = (input.baseUrl ?? BRNO_FIT_DEFAULT_BASE_URL).replace(/\/+$/, "");
  const params = new URLSearchParams({
    year: normalizeStartYear(input.year),
    type: input.type ?? "ALL",
  });
  if (input.englishOnly) {
    params.set("eng", "1");
  }
  return `${base}/courses/.en?${params.toString()}`;
}

/**
 * Parses the FIT course listing HTML (`/study/courses/.en`), returning
 * PII-free course links (`/study/course/<id>/.en`).
 */
export function parseBrnoFitListingHtml(
  htmlText: string,
  baseUrl: string = BRNO_FIT_DEFAULT_BASE_URL,
): BrnoFitDiscoveredGuide[] {
  const root = parse(htmlText, { comment: false });
  const origin = new URL(baseUrl).origin;
  const guides: BrnoFitDiscoveredGuide[] = [];
  const seenUrls = new Set<string>();

  let codeColumnIdx: number | null = null;
  for (const row of root.querySelectorAll("table tr")) {
    const headerCells = row.querySelectorAll("th");
    if (headerCells.length > 0 && codeColumnIdx === null) {
      const idx = headerCells.findIndex((th) =>
        /^(?:abbrv\.?|abbr\.?|abbreviation|code)$/i.test(
          normalizeLine(th.text),
        ),
      );
      if (idx >= 0) codeColumnIdx = idx;
      continue;
    }

    const link = row
      .querySelectorAll("a[href]")
      .find((anchor) =>
        /\/study\/course\/\d+\/\.en\b/i.test(anchor.getAttribute("href") ?? ""),
      );
    if (!link) continue;

    const href = link.getAttribute("href")?.trim();
    if (!href) continue;
    let resolvedUrl: string;
    try {
      resolvedUrl = new URL(href, `${origin}/`).href;
    } catch {
      continue;
    }
    if (seenUrls.has(resolvedUrl)) continue;
    seenUrls.add(resolvedUrl);

    const cells = row
      .querySelectorAll("td")
      .map((cell) => scrubPiiText(normalizeLine(cell.text)).text);
    const title = scrubPiiText(normalizeLine(link.text)).text;
    const semesterPattern = /^(?:winter|summer|both|ws|ss|w|s|w\s*\/\s*s)$/i;
    const completionPattern = /^(?:cr|ex|clcr|cr\+ex|clcr\+ex|z|zk|kz)$/i;
    const abbrPattern = /^(?=.*[A-Za-z])[A-Za-z0-9][A-Za-z0-9_-]{1,15}$/;
    const columnCode =
      codeColumnIdx !== null ? (cells[codeColumnIdx] ?? "") : "";
    const code =
      (columnCode &&
      columnCode !== title &&
      !semesterPattern.test(columnCode) &&
      !completionPattern.test(columnCode) &&
      abbrPattern.test(columnCode)
        ? columnCode
        : null) ??
      cells.find(
        (c) =>
          c !== title &&
          !semesterPattern.test(c) &&
          !completionPattern.test(c) &&
          abbrPattern.test(c),
      ) ??
      cells[0] ??
      "";
    const semester = cells.find((c) => semesterPattern.test(c)) ?? null;
    const credits =
      cells.find((c) =>
        /^\d+(?:[.,]\d+)?(?:\s*(?:credits?|ects))?$/i.test(c),
      ) ?? null;

    if (!code || !title) continue;
    guides.push({ code, title, semester, credits, guideUrl: resolvedUrl });
  }

  return guides;
}

/** Discovers public Brno FIT guides via polite HTTP GET (no automated browser). */
export async function discoverBrnoFitGuides(
  input: DiscoverBrnoFitGuidesInput,
): Promise<DiscoverBrnoFitGuidesResult> {
  const baseUrl = (input.baseUrl ?? BRNO_FIT_DEFAULT_BASE_URL).replace(
    /\/+$/,
    "",
  );
  const listingUrl = buildBrnoFitListingUrl({
    baseUrl,
    year: input.year,
    type: input.type,
    englishOnly: input.englishOnly,
  });
  const minIntervalSeconds = Math.max(
    BRNO_FIT_MIN_INTERVAL_SECONDS,
    input.minIntervalSeconds ?? BRNO_FIT_MIN_INTERVAL_SECONDS,
  );

  const response = await politeHttpRequest({
    ...input,
    url: listingUrl,
    method: "GET",
    minIntervalSeconds,
  });

  if (response.outcome !== "ok") {
    return {
      outcome: response.outcome,
      listingUrl,
      guides: [],
      errorCode: response.errorCode,
    };
  }

  const html = decodeHtmlBytes(response.bytes, response.contentType, "utf-8");
  const guides = parseBrnoFitListingHtml(html, baseUrl);
  return { outcome: "ok", listingUrl, guides };
}
