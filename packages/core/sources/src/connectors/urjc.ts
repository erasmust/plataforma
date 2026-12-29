import { getDb } from "@ea/db";
import { parse } from "node-html-parser";
import { decodeHtmlBytes } from "../extraction/html-parser.ts";
import { parsePdfDocument } from "../extraction/pdf-parser.ts";
import { sanitizeDocumentPii } from "../extraction/pii.ts";
import { normalizeLine } from "../extraction/text.ts";
import type { ConnectorExtractionProfile } from "../extraction/types.ts";
import {
  type FetchSourceInput,
  type FetchSourceResult,
  fetchSource,
  hasMislabeledTdmReservation,
  recordFetchFailure,
  recordTdmReservation,
} from "../fetcher.ts";
import {
  extractCookieHeader,
  type HttpRequestPolicy,
  type PoliteHttpOptions,
  politeHttpRequest,
} from "../http-polite.ts";
import type { ContentNormalizer } from "../normalizer.ts";
import type { SourceRecord } from "../repository.ts";
import type { ConnectorFetchOptions, SourceConnector } from "./types.ts";
import { academicPrefix, tutoringAssignment } from "./urjc-tutoring.ts";

export const URJC_CONNECTOR_ID = "urjc-guias-pdf" as const;
/** FU-01: 1 request every 10 seconds (matching www.urjc.es Crawl-delay: 10). */
export const URJC_MIN_INTERVAL_SECONDS = 10;
export const URJC_DEFAULT_BASE_URL = "https://servicios.urjc.es/guiasdocentes";
export const URJC_LEGAL_NOTICE_URL = "https://www.urjc.es/aviso-legal-urjc";
export const URJC_NORMALIZER_VERSION = "urjc-guias-pdf-norm@1.11.0";

const cover = /^(?:gu[ií]a\s+docente|teaching\s+guide)$/i;
const codeName =
  /(?:c[oó]digo(?:\s+de\s+la\s+asignatura)?|cod\.?\s*asignatura)/;
const codeLabel = new RegExp(`^${codeName.source}$`, "i");
const creditPrefix =
  /^(?:n\.?[º°o.]?\s*(?:(?:of|de)\s+)?)?(?:credits|cr[eé]ditos)(?:\s+ects)?(?:\s+de la asignatura)?/i;
const creditLabel = new RegExp(`${creditPrefix.source}$`, "i");
const creditDeclaration = new RegExp(
  creditPrefix.source + String.raw`(?:\s*:\s*|\s+(?=[+\-−.,\d]))([^:\s].*)$`,
  "i",
);
const languageDeclaration =
  /^(?:(?:language in wh?ich the subject is taught|idioma\s+en\s+el\s+que\s+se\s+imparte)(?:\s*:\s*|\s+)|idiomas?\s*:\s*)([^:\s].*)$/i;
const periodLabel =
  /^(?:teaching period|per[ií]odo(?: de impartici[oó]n)?|cuatrimestre|semestre)$/i;

function declarationField(line: string) {
  const label = line.split(/[:：]/, 1)[0]?.trim() ?? "";
  if (codeLabel.test(label) && /[:：]/.test(line)) return "code";
  if (creditLabel.test(label) || creditDeclaration.test(line)) return "credits";
  if (
    periodLabel.test(label) ||
    /^(?:teaching period|per[ií]odo de impartici[oó]n)\s/i.test(line)
  )
    return "period";
  if (/^idiomas?$/i.test(label) || languageDeclaration.test(line))
    return "languages";
  return undefined;
}
// Academic words such as "Código" or "Idioma" can begin a title too.
// Only structural markers or an explicit label delimit its continuation.
const degree =
  /^(?:(?:doble )?grado en|m[aá]ster (?:universitario )?en|(?:double )?degree in|bachelor of)\b/i;
const publication =
  /^(?:curso(?: acad[eé]mico)?(?:\s+\d{4}|(?=\s*[:：]))|fecha de publicaci[oó]n|vicerrectorado de|academic year|publication date)\b/i;
const metadataRow =
  /^(?:tipo (?:obligatoria|optativa|b[aá]sica|formaci[oó]n b[aá]sica)|per[ií]odo de impartici[oó]n|teaching period|idioma en el que se imparte|language in wh?ich the subject is taught)\b|^(?:tipo(?: de (?:la )?asignatura)?|idiomas? de impartici[oó]n)\s*[:：]|^c[oó]digo \d+$/i;
// Reserve a numeric credit line for the title only if it completes
// an open phrase. Otherwise the credit parser must see it, even if
// the value is malformed or another row provides an exact value.
// Case matters: a capital letter or abbreviation can mark a level.
const openPhrase = /\p{L} (?:a|al|de|del|el|los|en|to|the|of|in)$/u;
const creditPhrase =
  /^(?:credits|cr[eé]ditos) \d+ (?:para|sobre|en|for|in|on) \p{L}[\p{L}\p{M} .,'’-]*$/iu;
function metadataBoundary(line: string, previous: string) {
  if (publication.test(line) || metadataRow.test(line)) return true;
  const field = declarationField(line);
  if (field && /[:：]/.test(line)) return true;
  return (
    field === "credits" &&
    !(openPhrase.test(previous) && creditPhrase.test(line)) &&
    (creditDeclaration.test(line) || /^n/i.test(line))
  );
}
const staffHeading =
  /^(?:[IVX]{1,5}(?:\s*(?:\.\s*[-–—]?|[-–—])\s*|\s+)(?:profesorado|equipo docente|tutores|teaching staff|professors?|lecturers?|teachers?|tutors?|faculty)\b.*|(?:profesorado|equipo docente|teaching staff|professors|lecturers|teachers|faculty(?: members| directory| contacts| information)?)\s*[:.]?)$/i;
const fullName = /(?:(?:first\s+)?name\s+and\s+surname|nombre\s+y\s+apellidos)/;
const staffRole =
  /(?:(?:profesor(?:a|\/a)?|docente)\s+responsable(?:\s+de\s+la\s+asignatura)?|profesor(?:a|ado|es|as)?|docentes?|equipo\s+docente|responsable\s+de\s+la\s+asignatura|tutor(?:a|\/a|es|as|s|[ií]as?)?|teachers?|lecturers?|professors?|teaching\s+staff|subject\s+coordinator|person\s+responsible\s+for\s+the\s+subject)/;
const personalLabel = new RegExp(
  `^(?:${fullName.source}|${staffRole.source})$`,
  "iu",
);
const nameWithValue = new RegExp(
  String.raw`^${fullName.source}\s+[^:：\s]`,
  "iu",
);
// A role can end a visual row even when its value is in the next row.
// In running prose require a separator, so "Teachers use ..." survives.
const personalCell = new RegExp(
  String.raw`${fullName.source}(?=\s|[:：]|$)|\b${staffRole.source}(?:\s*[:：]|(?=\n|$))`,
  "iu",
);
const titleLabel =
  /^(?:(?:nombre\s+de\s+la\s+)?asignatura|denominaci[oó]n|t[ií]tulo\s+de\s+la\s+asignatura)\s*(?:[:：]\s*|$)/i;
// In continuous prose require a lower-case role within a phrase and
// a grammatical continuation. A separate cell always takes precedence.
const proseRole = new RegExp(
  String.raw`^[\p{L}\p{M} ]+ ${staffRole.source}$`,
  "u",
);
const outcomesHeading =
  /^III\s*\.?\s*[-–—]\s*(?:resultados\s+de\s+aprendizaje|competencias|learning outcomes)/i;
const outcomesHeadings = [outcomesHeading, /resultados\s+de\s+aprendizaje/i];
const contentsHeading =
  /^IV\s*(?:\.?\s*[-–—]\s*|\.\s+)(?:contenidos?|temario|contents?\b)/i;
const contentsHeadings = [contentsHeading, /contenidos?/i];

// Since 2026/27 this table follows the syllabus inside IV. Its row for tutoring
// hours is an activity with a code, not the name of a tutor. No field reads it.
const trainingActivities =
  /^IV\s*\.\s*B\s*\.?\s*[-–—]\s*(?:actividades formativas|training activities)\s*[:.]?$/iu;

// Hours, weekly plan, assessment, resources and staff. No field reads them.
const unreadTail: ConnectorExtractionProfile["pdfUnreadTail"] = {
  headings: [
    trainingActivities,
    /^V\s*\.\s*[-–—]\s*Tiempo de trabajo del alumnado(?: \(30h grado y 25h máster\))?$/iu,
    /^VI\s*\.\s*[-–—]\s*Metodología y plan de trabajo$/iu,
    /^VII\s*\.\s*[-–—]\s*Método de evaluación$/iu,
    /^VIII\s*\.\s*[-–—]\s*Recursos y materiales didácticos$/iu,
    /^IX\s*\.\s*[-–—]\s*(?:Profesorado|Tutores académicos)$/iu,
  ],
  // The activity with its code, its hours or its weeks, and nothing else.
  unnamedRow:
    /^(?:(?:Tutorías académicas|Otras actividades) (?:AF ?\d{1,2} ?[-–.]? ?)?\(?Tutor[ií]as\)?\.?|Tutorías académicas (?:\d{1,3}|Semana \d{1,2} a Semana \d{1,2}))$/u,
};

function languageComparisonKey(text: string): string {
  const name = text.toLowerCase().replace(/\.$/, "");
  if (/^(?:castellano|español|spanish)$/.test(name)) return "español";
  if (/^(?:inglés|english)$/.test(name)) return "inglés";
  if (/^(?:francés|french)$/.test(name)) return "francés";
  return name;
}

const URJC_SIGNATURE_LINE_PATTERN =
  /^(?:(?:[A-Z0-9]+\s+)?UNIVERSIDAD\s+REY\s+JUAN\s+CARLOS\s*)?Fecha\s+firma\s*:.*$/i;
const URJC_SIGNATURE_INLINE_PATTERN =
  /(?:(?:[A-Z0-9]+\s+)?UNIVERSIDAD\s+REY\s+JUAN\s+CARLOS\s*)?\bFecha\s+firma\s*:[^\n]*/gi;
const URJC_HASH_LINE_PATTERN = /^Hash\s*:\s*[0-9a-f]{8,}$/i;
const URJC_PAGE_NUMBER_PATTERN = /^P[aá]gina\s+\d+\s+de\s+\d+$/i;
const URJC_FOOTER_PAGE_PATTERN =
  /^Vicerrectorado\s+de\s+.*?\s+P[aá]gina\s+\d+(?:\s+de\s+\d+)?$/i;

/**
 * Deterministic extraction and PII removal profile for URJC PDF teaching guides
 * (`FU-01`, `DOMINIO.md` §5.1).
 *
 * - Strips per-download signature footers (`Fecha firma: ... | Hash: ...`).
 * - Discards staff directories regardless of numbering plus personal URLs, emails
 *   and phone numbers before creating any fragments.
 * - Extracts exact credits (`6` ECTS), code, title, period, language of
 *   instruction, contents (`IV`) and learning outcomes (`III`).
 */
export const urjcExtractionProfile: ConnectorExtractionProfile = {
  profileId: URJC_CONNECTOR_ID,
  version: "1.13.0",
  format: "pdf",
  excludeLinePatterns: [
    URJC_SIGNATURE_LINE_PATTERN,
    URJC_HASH_LINE_PATTERN,
    URJC_PAGE_NUMBER_PATTERN,
    URJC_FOOTER_PAGE_PATTERN,
  ],
  pdfRepeatedMargins: {
    coverHeading: cover,
    footer: /^Vicerrectorado\s+de\s+.+$/i,
  },
  pdfUnreadTail: unreadTail,
  pdfCellTables: {
    from: /^IV\s*\.\s*(?:A\s*\.?\s*)?[-–—]\s*(?:contenidos?|temario|contents?)(?!\p{L})/iu,
    to: trainingActivities,
  },
  pdfRunningTitle: {
    excludeFromHeadings: [...outcomesHeadings, ...contentsHeadings],
    placeholderPatterns: [/^no\s+procede\.?$/i],
  },
  pdfSignaturePair: {
    issuer: /^(?:[A-Z0-9]+\s+)?UNIVERSIDAD\s+REY\s+JUAN\s+CARLOS$/i,
    stamp: /^Fecha\s+firma\s*:\s*[\d /:.-]+\|\s*Hash\s*:\s*[0-9a-f]{8,}\.?$/i,
  },
  sectionHeadingPatterns: [
    cover,
    staffHeading,
    /^IV\s*\.\s+(?:contenidos?|temario|contents?)\s*[:.]?$/i,
    tutoringAssignment.nextSection,
    trainingActivities,
    /^(?:I|II(?:\.[AB])?|III|IV|V|VI|VII|VIII|IX)\s*\.?\s*[-–—]\s*.+/i,
  ],
  pdfTopicEndPattern:
    /^V\s*(?:\.?\s*[-–—]\s*.+|\.\s+(?:evaluación|dedicación|tiempo de trabajo(?: del (?:alumno|estudiante))?|volumen de trabajo|metodología|recursos|assessment|(?:student )?workload|methodology|resources)\s*[:.]?$)/iu,
  isPdfTopic: (heading, line, beforeEnd, previous) =>
    // A numbered subheading within the directory does not end the private section.
    (staffHeading.test(heading) &&
      !cover.test(line) &&
      !outcomesHeading.test(line) &&
      !contentsHeading.test(line)) ||
    // A standalone directory can occur inside IV. Only continue a sentence
    // ending in a definite article; bare inline labels still undergo scrubbing.
    (beforeEnd &&
      contentsHeading.test(heading) &&
      ((/^(?:profesorado|equipo docente)\.$/.test(line) &&
        /\b(?:el|del|al)$/i.test(previous)) ||
        (line === "profesorado" &&
          /(?:^I{1,3}\s*\.?\s*[-–—]\s*.+|\b(?:el|del|al)|^semana\s+\d+)$/i.test(
            previous,
          )))) ||
    (contentsHeading.test(heading) &&
      /^I{1,3}\s*\.?\s*[-–—]\s*\S/i.test(line) &&
      // Only a complete academic heading can override a directory match.
      // Capitalization does not distinguish an academic title from a list.
      (!staffHeading.test(line) ||
        /^I{1,3}\s*\.?\s*[-–—]\s*faculty governance\.?$/i.test(line)) &&
      !outcomesHeading.test(line) &&
      !/^I\s*\.?\s*[-–—]\s*(?:identificaci[oó]n de la asignatura|subject identification)\b/i.test(
        line,
      )),
  pii: {
    continueInlineAcrossPages: true,
    pdfWrappedContacts: true,
    pdfAcademicPrefix: academicPrefix,
    pdfNamePrefix:
      /^(?:(?:dra?|prof(?:a)?|d|d[ñn]a|lic|sra?|s[rñ]ta)\s*\.|(?:dr|prof|d|sr)(?:\s*\.)?\s*[ªº](?:\s*\.)?)/iu,
    pdfEmbeddedNamePrefix:
      /(?<![\p{L}\p{N}+])(?:(?:[Dd][Rr][Aa]?|[Pp][Rr][Oo][Ff][Aa]?|[Dd][ÑñNn][Aa]|[Ll][Ii][Cc]|[Ss][Rr][Aa]?|[Ss][RrÑñ][Tt][Aa])\s*\.|(?:[Dd][Rr]|[Pp][Rr][Oo][Ff]|[Dd]|[Ss][Rr])(?:\s*\.)?\s*[ªº](?:\s*\.)?|D\s*\.\s*\p{Lu})/u,
    pdfAnonymousAssignment: {
      ...tutoringAssignment,
      cover,
      protectedHeadings: contentsHeadings,
    },
    pdfLiteralEvidence: {
      cover,
      declarationField,
      // This exact standalone heading names an ethics code. Extra text,
      // including a possible identifier, must still block attribution.
      codeHint: new RegExp(
        String.raw`(?!^código ético$)(?<![\p{L}\p{N}])${codeName.source}(?=\s|[:：]|$)`,
        "iu",
      ),
      personalCell,
      personalRole: new RegExp(
        `(?:${staffRole.source}|${fullName.source})`,
        "iu",
      ),
      // Outside titles, preserve a complete sentence with a plural subject
      // ("Teachers use ..."). A bullet or a colon is still a label signal.
      standaloneRole: new RegExp(
        String.raw`^(?!\p{L}+s\s+[^:：]*[.!?]$)[\p{P}\p{S}\s]*${staffRole.source}\s+[^:：\s]`,
        "iu",
      ),
      roleInProse: (line, next) =>
        proseRole.test(line.replace(titleLabel, "")) &&
        (/^(?:en|con|para|por|sobre) (?:el|la|los|las) \p{Ll}[\p{L}\p{M} ]*$/u.test(
          next,
        ) ||
          (/\b(?:for|of|by|with) \p{L}+$/u.test(line) &&
            /^(?:in|of|with) \p{Ll}[\p{L}\p{M} ]*$/u.test(next))),
      identification:
        /^I\s*\.?\s*[-–—]\s*(?:identificaci[oó]n|subject identification)\b/i,
      titleLabel,
      titleBoundary: (line, index, lines) =>
        degree.test(line) ||
        // A short, uppercase degree heading may close the cover without
        // "en". It must not swallow a title before a full degree heading.
        (index > 0 &&
          /^(?:DOBLE )?GRADO [\p{Lu}\p{N} ]+$/u.test(line) &&
          lines
            .slice(index + 1)
            .every((row, i) =>
              metadataBoundary(row, lines[index + i] ?? ""),
            )) ||
        metadataBoundary(line, lines[index - 1] ?? ""),
    },
    pdfNameLabels: [personalLabel, nameWithValue],
    inlineLinePatterns: [nameWithValue],
    sectionHeadingPatterns: [
      /^(?:IX\s*\.?\s*[-–—]\s*)?profesorado\b/i,
      staffHeading,
      /\bequipo\s+docente\b/i,
    ],
    inlineLabelPatterns: [personalLabel],
    personalUrlPatterns: [
      /https?:\/\/(?:gestion2|servicios|www)\.urjc\.es\/(?:pdi|directorio|profesorado)\/\S+/i,
    ],
  },
  fields: {
    code: [
      { labelPattern: codeLabel },
      {
        sourceUrlParam: "txtAsignatura",
        valuePattern: /^(\d{4,12})$/,
      },
    ],
    credits: [
      {
        labelPattern: /^(?:n\.?[º°o.]?|cr[eé]ditos\b|credits\b)/i,
        matchWholeLine: true,
        // Keep the entire value so parseExactCredits can reject ranges.
        valuePattern: creditDeclaration,
        exactCreditPattern:
          /^\d+(?:[.,]\d+)?(?:\s*ECTS)?(?:\s*\(\d+\s*(?:horas?|hours?|h)\))?\.?$/i,
        defaultCreditSystem: "ECTS",
      },
    ],
    period: [
      { labelPattern: /^teaching period$/i },
      {
        labelPattern: /^teaching period\s+\S/i,
        valuePattern: /^teaching period\s+(.+)$/i,
      },
      { labelPattern: /^per[ií]odo\s+de\s+impartici[oó]n$/i },
      { labelPattern: /^per[ií]odo$/i },
      { labelPattern: /^(?:cuatrimestre|semestre)$/i },
      {
        labelPattern: /^per[ií]odo\s+de\s+impartici[oó]n\s+\S/i,
        valuePattern: /^per[ií]odo\s+de\s+impartici[oó]n\s+(.+)$/i,
      },
    ],
    languages: [
      // Some official covers use "wich" in the field label.
      {
        labelPattern: /^(?:language in wh?ich|idiomas?)\b/i,
        matchWholeLine: true,
        valuePattern: languageDeclaration,
        languageComparisonKey,
      },
    ],
    learningOutcomes: outcomesHeadings.map((sectionHeadingPattern) => ({
      sectionHeadingPattern,
    })),
    contents: contentsHeadings.map((sectionHeadingPattern) => ({
      sectionHeadingPattern,
    })),
  },
  conditionalLanguagePattern: /\bsi\s+procede\b/i,
  placeholderPatterns: [/^no\s+procede\.?$/i],
  criticalFields: ["code", "title", "credits", "contents"],
};

/**
 * AR-13 content normalizer for URJC PDFs: extracts deterministic, PII-free text
 * without the dynamic per-download signing footer (`Fecha firma: ... | Hash: ...`)
 * so repeated downloads of the same guide produce one capture by
 * `normalizedTextSha256`. Falls back to `null` (raw file SHA-256) if the PDF
 * cannot be parsed.
 */
export const urjcPdfNormalizer: ContentNormalizer = {
  version: URJC_NORMALIZER_VERSION,
  normalize: async (input) =>
    (await normalizeUrjcPdf(input.bytes))?.text ?? null,
  normalizeForCapture: ({ bytes }) => normalizeUrjcPdf(bytes),
};

async function normalizeUrjcPdf(bytes: Uint8Array) {
  try {
    // The fingerprint keeps the visual order, so it does not depend on tables.
    const parsed = await parsePdfDocument(bytes, {
      ...urjcExtractionProfile,
      pdfCellTables: undefined,
    });
    const { document, pdfTextRanges, pdfTitles, pdfDeclarations } =
      sanitizeDocumentPii(
        parsed,
        urjcExtractionProfile.pii,
        undefined,
        undefined,
        urjcExtractionProfile.pdfRunningTitle,
      );
    const text = document.sections
      .map((section) =>
        section.heading ? `${section.heading}\n${section.text}` : section.text,
      )
      .map((part) =>
        part
          .replace(URJC_SIGNATURE_INLINE_PATTERN, "")
          .split("\n")
          .map((line) => normalizeLine(line))
          .filter((line) => line.length > 0)
          .join("\n"),
      )
      .filter((part) => part.length > 0)
      .join("\n\n");
    if (!text) return null;
    // Equal sanitized text can support different citations. Include only
    // clean coordinates, never the contents or length of a removed span.
    // Keep the ordinary single-run projection stable across versions.
    const counts = new Map<string | null, number>();
    for (const { heading } of document.sections)
      counts.set(heading, (counts.get(heading) ?? 0) + 1);
    const intervals: number[][] = [];
    for (const [index, section] of document.sections.entries()) {
      const ranges = pdfTextRanges?.get(section) ?? [];
      const continuous =
        ranges.length === 1 &&
        ranges[0]?.startOffset === 0 &&
        ranges[0].endOffset === section.text.length;
      if ((!continuous && section.text) || counts.get(section.heading) !== 1)
        intervals.push([
          index,
          section.page ?? 0,
          ...ranges.flatMap((r) => [r.startOffset, r.endOffset]),
        ]);
    }
    return {
      text: intervals.length ? `${text}\n\n${JSON.stringify(intervals)}` : text,
      partial: !!(
        document.ambiguousNameBoundary ||
        pdfTitles?.incomplete ||
        pdfDeclarations?.damaged.size
      ),
    };
  } catch {
    return null;
  }
}

export type UrjcSubjectEntry = {
  code: string;
  title: string;
};

export type UrjcGuideStatusEntry = {
  code: string | null;
  title: string;
  status: string;
  finalized: boolean;
};

export type UrjcDiscoveredGuide = {
  code: string;
  title: string;
  academicYear: string;
  planCode: string;
  status: string;
  finalized: boolean;
  guideUrl: string;
  conflictingTitles?: string[];
};

export type UrjcGuideParams = {
  endpointUrl: string;
  directoryUrl: string;
  academicYear: string;
  planCode: string;
  subjectCode: string;
};

export type DiscoverUrjcGuidesInput = PoliteHttpOptions & {
  /** Base URL of the URJC teaching guides application (parametrizable for tests). */
  baseUrl?: string;
  /** Degree / study plan code (e.g. "2034"). Never hardcoded in business logic. */
  planCode: string;
  /** Academic year in `YYYY-YY` format (e.g. "2026-27"). */
  academicYear: string;
  /** When true (default), returns only guides whose status is «Finalizada». */
  onlyFinalized?: boolean;
};

export type DiscoverUrjcGuidesResult =
  | {
      outcome: "ok";
      guides: UrjcDiscoveredGuide[];
      totalListed: number;
      finalizedCount: number;
    }
  | {
      outcome: "robots_disallowed" | "reserved" | "failed";
      guides: [];
      totalListed: 0;
      finalizedCount: 0;
      errorCode: string;
    };

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function withoutPathParameters(path: string): string {
  return path.replace(/(?:;|%3b)[^/]*/gi, "");
}

function urjcRequestPolicy(base: URL): HttpRequestPolicy {
  const official = new URL(URJC_DEFAULT_BASE_URL);
  const portal =
    base.hostname.replace(/\.$/, "") === official.hostname ? official : base;
  const directory = trimTrailingSlash(portal.pathname);
  return {
    allowsTarget: (url) => {
      const path = withoutPathParameters(url.pathname);
      return (
        url.origin === portal.origin &&
        !url.username &&
        !url.password &&
        !/%(?:25|2e|2f|5c)/i.test(url.pathname) &&
        !path.split("/").some((part) => part === "." || part === "..") &&
        (path === directory || path.startsWith(`${directory}/`))
      );
    },
    attemptUrl: (url) =>
      url.protocol === "https:" || url.protocol === "http:"
        ? `${url.origin}${withoutPathParameters(url.pathname)}`
        : url.protocol,
    prioritizeTdmHeader: true,
  };
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function normalizeLookupKey(text: string): string {
  return normalizeLine(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** Builds the canonical public URL identifying a URJC guide for a plan, year and subject. */
export function buildUrjcGuideUrl(input: {
  baseUrl?: string;
  academicYear: string;
  planCode: string;
  subjectCode: string;
}): string {
  const base = trimTrailingSlash(input.baseUrl ?? URJC_DEFAULT_BASE_URL);
  const params = new URLSearchParams({
    txtAsignatura: input.subjectCode.trim(),
    txtCursoAcademico: input.academicYear.trim(),
    txtTitulacion: input.planCode.trim(),
  });
  return `${base}/pdfGuia.jsp?${params.toString()}`;
}

/** Extracts URJC `pdfGuia.jsp` POST parameters from a canonical guide URL, if present. */
export function parseUrjcGuideUrl(rawUrl: string): UrjcGuideParams | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const academicYear = parsed.searchParams.get("txtCursoAcademico")?.trim();
  const planCode = parsed.searchParams.get("txtTitulacion")?.trim();
  const subjectCode = parsed.searchParams.get("txtAsignatura")?.trim();
  if (!academicYear || !planCode || !subjectCode) return null;

  const endpointUrl = `${parsed.origin}${parsed.pathname}`;
  const lastSlash = parsed.pathname.lastIndexOf("/");
  const dirPath =
    lastSlash >= 0 ? parsed.pathname.slice(0, lastSlash + 1) : "/";
  const directoryUrl = `${parsed.origin}${dirPath}`;

  return {
    endpointUrl,
    directoryUrl,
    academicYear,
    planCode,
    subjectCode,
  };
}

const ASIGNATURA_XML_PATTERN =
  /<asignatura\b[^>]*\bcod\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/asignatura>/gi;

/**
 * Parses the XML returned by `getAsignaturasAlumnoAjax.jsp` into `{ code, title }`
 * entries without carrying any personal data.
 */
export function parseUrjcSubjectsXml(xmlText: string): UrjcSubjectEntry[] {
  return readUrjcSubjectsXml(xmlText).subjects;
}

function readUrjcSubjectsXml(xmlText: string): {
  subjects: UrjcSubjectEntry[];
  conflictingTitles: Map<string, Set<string>>;
} {
  const unique = new Map<string, UrjcSubjectEntry>();
  const conflictingTitles = new Map<string, Set<string>>();

  for (const match of xmlText.matchAll(ASIGNATURA_XML_PATTERN)) {
    const code = normalizeLine(decodeXmlEntities(match[1] ?? match[2] ?? ""));
    const title = normalizeLine(decodeXmlEntities(match[3] ?? ""));
    if (!code || !title || /^todas$/i.test(code)) continue;
    const known = unique.get(code);
    if (!known) unique.set(code, { code, title });
    else if (normalizeLookupKey(known.title) !== normalizeLookupKey(title)) {
      const titles = conflictingTitles.get(code) ?? new Set([known.title]);
      titles.add(title);
      conflictingTitles.set(code, titles);
    }
  }

  return { subjects: [...unique.values()], conflictingTitles };
}

/**
 * Parses the HTML table returned by `mostrarGuias.jsp` to extract each subject's
 * publication status (specifically whether it is «Finalizada»).
 */
export function parseUrjcGuideStatusesHtml(
  htmlText: string,
): UrjcGuideStatusEntry[] {
  const root = parse(htmlText, { comment: false });
  const entries: UrjcGuideStatusEntry[] = [];

  for (const table of root.querySelectorAll("table")) {
    const rows = table
      .querySelectorAll("tr")
      .filter((row) => row.closest("table") === table);
    if (rows.length === 0) continue;

    let codeCol = -1;
    let titleCol = -1;
    let statusCol = -1;

    for (const row of rows) {
      const cells = row.querySelectorAll("th, td").filter((cell) => {
        return cell.parentNode === row;
      });
      if (cells.length === 0) continue;

      const isHeaderRow = cells.every((cell) => cell.tagName === "TH");
      if (isHeaderRow) {
        cells.forEach((cell, idx) => {
          const header = normalizeLookupKey(cell.text);
          if (header.includes("codigo") || header === "cod") codeCol = idx;
          else if (header.includes("asignatura") || header.includes("nombre")) {
            titleCol = idx;
          } else if (header.includes("estado")) statusCol = idx;
        });
        continue;
      }

      const hiddenInput = row.querySelector('input[name="txtAsignatura"]');
      let code: string | null =
        hiddenInput?.getAttribute("value")?.trim() || null;

      if (!code) {
        const attrTarget = row
          .querySelector("[data-asignatura], [onclick], a[href]")
          ?.getAttribute("data-asignatura")
          ?.trim();
        if (attrTarget) code = attrTarget;
      }

      if (!code && codeCol >= 0) {
        const codeCell = cells[codeCol];
        if (codeCell) {
          const candidate = normalizeLine(codeCell.text);
          if (/^[A-Za-z0-9_-]{3,20}$/.test(candidate)) code = candidate;
        }
      }

      if (!code) {
        const rowHtml = row.innerHTML;
        const paramMatch =
          /(?:txtAsignatura|codAsignatura|pdfGuia)\s*(?:=|\()\s*['"]?([0-9]{4,12})['"]?/i.exec(
            rowHtml,
          );
        if (paramMatch?.[1]) code = paramMatch[1];
      }

      const cellTexts = cells.map((cell) => normalizeLine(cell.text));
      const statusCellText = statusCol >= 0 ? cellTexts[statusCol] : undefined;
      const statusText =
        statusCellText ||
        (cellTexts.find((text) =>
          /\b(?:finalizada|pendiente|borrador|en\s+elaboraci[oó]n|publicada)\b/i.test(
            text,
          ),
        ) ??
          "");

      const titleCellText = titleCol >= 0 ? cellTexts[titleCol] : undefined;
      const titleText =
        titleCellText ||
        (cellTexts.find(
          (text) =>
            text.length > 2 &&
            text !== code &&
            text !== statusText &&
            !/^(?:ver|descargar|pdf|gu[ií]a)$/i.test(text),
        ) ??
          "");

      if (!code && !titleText) continue;
      if (!statusText) continue;

      entries.push({
        code,
        title: titleText,
        status: statusText,
        finalized: normalizeLookupKey(statusText) === "finalizada",
      });
    }
  }

  return entries;
}

function indexUrjcStatus(
  index: Map<string, UrjcGuideStatusEntry | null>,
  key: string,
  entry: UrjcGuideStatusEntry,
): void {
  const previous = index.get(key);
  if (previous === undefined) {
    index.set(key, entry);
  } else if (
    previous &&
    normalizeLookupKey(previous.status) !== normalizeLookupKey(entry.status)
  ) {
    index.set(key, null);
  }
}

/**
 * Discovers public URJC guides for a given plan and academic year following
 * `FU-01` (`DOMINIO.md` §5.1) without an automated browser (ADR-015):
 * 1. `GET /guiasdocentes/` to acquire a technical session cookie.
 * 2. `POST getAsignaturasAlumnoAjax.jsp?codPlan=...&alumno=1&cursoAcademico=...`
 *    to obtain the XML list of subjects.
 * 3. `POST mostrarGuias.jsp` to inspect each guide's publication status
 *    (keeping «Finalizada» guides by default).
 */
export async function discoverUrjcGuides(
  input: DiscoverUrjcGuidesInput,
): Promise<DiscoverUrjcGuidesResult> {
  const baseUrl = trimTrailingSlash(input.baseUrl ?? URJC_DEFAULT_BASE_URL);
  const portal = new URL(baseUrl);
  const minIntervalSeconds = Math.max(
    URJC_MIN_INTERVAL_SECONDS,
    input.minIntervalSeconds ?? URJC_MIN_INTERVAL_SECONDS,
  );
  const sharedOptions = {
    ...input,
    minIntervalSeconds,
    requestPolicy: urjcRequestPolicy(portal),
  };

  // 1. Technical session bootstrap.
  const landing = await politeHttpRequest({
    ...sharedOptions,
    url: `${baseUrl}/`,
    method: "GET",
  });
  if (landing.outcome !== "ok") {
    return {
      outcome: landing.outcome,
      guides: [],
      totalListed: 0,
      finalizedCount: 0,
      errorCode: landing.errorCode,
    };
  }
  const cookieHeader =
    new URL(landing.finalUrl).origin === portal.origin
      ? extractCookieHeader(landing.headers)
      : null;
  const sessionHeaders: Record<string, string> = cookieHeader
    ? { cookie: cookieHeader }
    : {};

  // 2. Subject XML listing.
  const ajaxParams = new URLSearchParams({
    codPlan: input.planCode.trim(),
    alumno: "1",
    cursoAcademico: input.academicYear.trim(),
  });
  const xmlResponse = await politeHttpRequest({
    ...sharedOptions,
    url: `${baseUrl}/getAsignaturasAlumnoAjax.jsp?${ajaxParams.toString()}`,
    method: "POST",
    headers: sessionHeaders,
  });
  if (xmlResponse.outcome !== "ok") {
    return {
      outcome: xmlResponse.outcome,
      guides: [],
      totalListed: 0,
      finalizedCount: 0,
      errorCode: xmlResponse.errorCode,
    };
  }
  const xmlText = decodeHtmlBytes(
    xmlResponse.bytes,
    xmlResponse.contentType,
    "iso-8859-1",
  );
  const { subjects, conflictingTitles } = readUrjcSubjectsXml(xmlText);

  // 3. Publication status table (`mostrarGuias.jsp`).
  const statusBody = new URLSearchParams({
    txtCursoAcademico: input.academicYear.trim(),
    txtTitulacion: input.planCode.trim(),
    txtAsignatura: "Todas",
  }).toString();
  const statusResponse = await politeHttpRequest({
    ...sharedOptions,
    url: `${baseUrl}/mostrarGuias.jsp`,
    method: "POST",
    body: statusBody,
    headers: {
      ...sessionHeaders,
      "content-type": "application/x-www-form-urlencoded",
    },
  });
  if (statusResponse.outcome !== "ok") {
    return {
      outcome: statusResponse.outcome,
      guides: [],
      totalListed: 0,
      finalizedCount: 0,
      errorCode: statusResponse.errorCode,
    };
  }

  const statusHtml = decodeHtmlBytes(
    statusResponse.bytes,
    statusResponse.contentType,
    "iso-8859-1",
  );
  const statusEntries = parseUrjcGuideStatusesHtml(statusHtml);
  const byCode = new Map<string, UrjcGuideStatusEntry | null>();
  const uncodedByTitle = new Map<string, UrjcGuideStatusEntry | null>();
  const codedTitles = new Set<string>();
  for (const entry of statusEntries) {
    const title = normalizeLookupKey(entry.title);
    if (entry.code) {
      indexUrjcStatus(byCode, entry.code, entry);
      codedTitles.add(title);
    } else {
      indexUrjcStatus(uncodedByTitle, title, entry);
    }
  }
  const subjectCountByTitle = new Map<string, number>();
  for (const subject of subjects) {
    const title = normalizeLookupKey(subject.title);
    subjectCountByTitle.set(title, (subjectCountByTitle.get(title) ?? 0) + 1);
  }

  const allGuides: UrjcDiscoveredGuide[] = subjects.map((subject) => {
    const title = normalizeLookupKey(subject.title);
    let matched = byCode.get(subject.code);
    // Without a code, the title must identify exactly one subject and cannot
    // belong to a different coded row in the status table.
    if (
      matched === undefined &&
      subjectCountByTitle.get(title) === 1 &&
      !codedTitles.has(title)
    ) {
      matched = uncodedByTitle.get(title);
    }
    const conflicting = conflictingTitles.get(subject.code);
    return {
      code: subject.code,
      title: subject.title,
      academicYear: input.academicYear.trim(),
      planCode: input.planCode.trim(),
      status: conflicting ? "Desconocido" : (matched?.status ?? "Desconocido"),
      finalized: !conflicting && (matched?.finalized ?? false),
      ...(conflicting ? { conflictingTitles: [...conflicting] } : {}),
      guideUrl: buildUrjcGuideUrl({
        baseUrl,
        academicYear: input.academicYear,
        planCode: input.planCode,
        subjectCode: subject.code,
      }),
    };
  });

  const onlyFinalized = input.onlyFinalized ?? true;
  const finalizedCount = allGuides.filter((guide) => guide.finalized).length;
  const guides = onlyFinalized
    ? allGuides.filter((guide) => guide.finalized)
    : allGuides;

  return {
    outcome: "ok",
    guides,
    totalListed: allGuides.length,
    finalizedCount,
  };
}

export type FetchUrjcGuideOptions = ConnectorFetchOptions & {
  /** Optional already-acquired technical session cookie for batch runs. */
  sessionCookie?: string;
};

/**
 * Fetches one registered URJC PDF guide through the respectful `fetchSource`
 * pipeline using POST `pdfGuia.jsp`, technical session cookie bootstrap,
 * 10-second rate limit floor (`FU-01`) and AR-13 signature-stripping normalizer.
 */
export async function fetchUrjcGuide(
  src: SourceRecord,
  options: FetchUrjcGuideOptions = {},
): Promise<FetchSourceResult> {
  const targetUrl = options.targetUrl ?? src.url;
  const requestPolicy = urjcRequestPolicy(new URL(".", src.url));
  const minIntervalSeconds = Math.max(
    URJC_MIN_INTERVAL_SECONDS,
    src.minIntervalSeconds,
    options.minIntervalSeconds ?? 0,
  );
  const fetchOptions: FetchSourceInput = {
    ...options,
    sourceId: src.id,
    targetUrl,
    normalizer: urjcPdfNormalizer,
    requireGuidePdf: true,
    requestPolicy,
    minIntervalSeconds,
  };

  // Do not perform session bootstrap when the source is inactive or TDM-reserved;
  // let fetchSource record the policy outcome with zero HTTP traffic.
  const params =
    src.status === "active" &&
    src.tdmReservation !== "reserved" &&
    requestPolicy.allowsTarget(new URL(targetUrl))
      ? parseUrjcGuideUrl(targetUrl)
      : null;

  if (!params) return fetchSource(fetchOptions);

  let cookieHeader: string | null = options.sessionCookie ?? null;
  if (!cookieHeader) {
    const now = options.now ?? Date.now;
    const startedAt = now();
    const bootstrap = await politeHttpRequest({
      url: params.directoryUrl,
      method: "GET",
      requestPolicy,
      minIntervalSeconds,
      fetchFn: options.fetchFn,
      robotsCache: options.robotsCache,
      rateLimiter: options.rateLimiter,
      lookupAddresses: options.lookupAddresses,
      userAgent: options.userAgent,
      botName: options.botName,
      maxAttempts: options.maxAttempts,
      baseBackoffMs: options.baseBackoffMs,
      maxRedirects: options.maxRedirects,
      robotsTimeoutMs: options.robotsTimeoutMs,
      requestTimeoutMs: options.requestTimeoutMs,
      maxBytes: options.maxBytes,
      maxRetryAfterMs: options.maxRetryAfterMs,
      allowPrivateAddresses: options.allowPrivateAddresses,
      blockedHosts: options.blockedHosts,
      now,
      sleep: options.sleep,
    });
    if (
      bootstrap.outcome === "reserved" ||
      (bootstrap.outcome === "ok" &&
        hasMislabeledTdmReservation(bootstrap.bytes, bootstrap.contentType))
    ) {
      return recordTdmReservation(options.db ?? getDb(), {
        sourceId: src.id,
        sourceUrl: targetUrl,
        requestUrl: requestPolicy.attemptUrl(
          new URL(bootstrap.finalUrl ?? params.directoryUrl),
        ),
        httpStatus: bootstrap.httpStatus,
        attempts: bootstrap.attempts ?? 1,
        durationMs: now() - startedAt,
      });
    }
    if (
      bootstrap.outcome === "failed" &&
      ["OUT_OF_SCOPE", "BLOCKED_HOST", "UNSAFE_REDIRECT"].includes(
        bootstrap.errorCode,
      )
    ) {
      return recordFetchFailure(options.db ?? getDb(), {
        sourceId: src.id,
        requestUrl: requestPolicy.attemptUrl(new URL(params.directoryUrl)),
        httpStatus: bootstrap.httpStatus,
        attempts: bootstrap.attempts ?? 0,
        errorCode: bootstrap.errorCode,
        durationMs: now() - startedAt,
      });
    }
    if (
      bootstrap.outcome === "ok" &&
      new URL(bootstrap.finalUrl).origin === new URL(params.endpointUrl).origin
    ) {
      cookieHeader = extractCookieHeader(bootstrap.headers);
    }
  }

  const requestBody = new URLSearchParams({
    txtAsignatura: params.subjectCode,
    txtTitulacion: params.planCode,
    txtCursoAcademico: params.academicYear,
  }).toString();

  const requestHeaders: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
    ...(cookieHeader ? { cookie: cookieHeader } : {}),
  };

  return fetchSource({
    ...fetchOptions,
    requestUrl: params.endpointUrl,
    method: "POST",
    requestBody,
    requestHeaders,
  });
}

export const urjcConnector: SourceConnector = {
  id: URJC_CONNECTOR_ID,
  format: "pdf",
  defaultMinIntervalSeconds: URJC_MIN_INTERVAL_SECONDS,
  defaultBaseUrl: URJC_DEFAULT_BASE_URL,
  legalNoticeUrl: URJC_LEGAL_NOTICE_URL,
  normalizer: urjcPdfNormalizer,
  extractionProfile: urjcExtractionProfile,
  fetch: fetchUrjcGuide,
};
