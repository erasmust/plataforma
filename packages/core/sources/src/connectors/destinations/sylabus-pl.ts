import { parse } from "node-html-parser";
import { projectHtmlEvidence } from "../../extraction/extractor.ts";
import { explicitLanguageList } from "../../extraction/html-declarations.ts";
import {
  decodeHtmlBytes,
  parseHtmlDocument,
} from "../../extraction/html-parser.ts";
import { sanitizeDocumentPii, scrubPiiText } from "../../extraction/pii.ts";
import { normalizeLine } from "../../extraction/text.ts";
import type { ConnectorExtractionProfile } from "../../extraction/types.ts";
import {
  type PoliteHttpOptions,
  politeHttpRequest,
} from "../../http-polite.ts";
import type { ContentNormalizer, NormalizeInput } from "../../normalizer.ts";
import { createConfigurableConnector } from "../configurable.ts";
import type { SourceConnector } from "../types.ts";

export const AGH_CONNECTOR_ID = "agh-sylabus-html" as const;
/** FU-07: 1 request every 5 seconds. */
export const AGH_MIN_INTERVAL_SECONDS = 5;
export const AGH_DEFAULT_BASE_URL = "https://sylabusy.agh.edu.pl";
export const AGH_LEGAL_NOTICE_URL = "https://sylabusy.agh.edu.pl/en";
const AGH_PROFILE_VERSION = "1.4.3";
export const AGH_NORMALIZER_VERSION = "agh-sylabus-html-norm@1.3.2";

export const LODZ_CONNECTOR_ID = "lodz-sylabus-html" as const;
/** FU-10: 1 request every 5 seconds. */
export const LODZ_MIN_INTERVAL_SECONDS = 5;
export const LODZ_DEFAULT_BASE_URL = "https://sylabus.p.lodz.pl";
export const LODZ_LEGAL_NOTICE_URL = "https://p.lodz.pl/en/node/595";
const LODZ_PROFILE_VERSION = "1.3.14";
export const LODZ_NORMALIZER_VERSION = `lodz-sylabus-html-norm@${LODZ_PROFILE_VERSION}`;
const LODZ_LANGUAGE_LABEL =
  /^(?:lecture\s+languages?|language\s+of\s+instruction|teaching\s+language)\b/i;

const LODZ_PROGRAMME_BOARD_EN =
  "(?:(?:chair(?:s|m[ae]n|wom[ae]n|persons?)?|head(?:s)?)\\s+of\\s+(?:the\\s+)?(?:(?:study|degree)\\s+)?program(?:me)?\\s+(?:board|council)|(?:(?:study|degree)\\s+)?program(?:me)?\\s+(?:board|council)\\s+chair(?:s|m[ae]n|wom[ae]n|persons?)?)";
const LODZ_PROGRAMME_BOARD_PL =
  "przewodnicz(?:ący|ąca|acy|aca)(?:\\s*\\/\\s*(?:a|przewodnicz(?:ący|ąca|acy|aca))|\\s*\\(\\s*a\\s*\\))?\\s+rady\\s+(?:(?:programowej\\s+)?kierunku(?:\\s+studi[oó]w)?|programowej(?:\\s+studi[oó]w)?)";
const LODZ_PROGRAMME_BOARD_ATOM = `(?:${LODZ_PROGRAMME_BOARD_EN}|${LODZ_PROGRAMME_BOARD_PL})`;
const LODZ_TEACHING_ROLE = String.raw`(?:(?:course\s+)?(?:lecturer|instructor)|course\s+coordinator)(?:\s*\(\s*s\s*\)|s)?`;

const LODZ_STAFF_ROLE_ATOM = `(?:${LODZ_PROGRAMME_BOARD_ATOM}|${LODZ_TEACHING_ROLE}|koordynator(?:zy)?\\s+(?:przedmiotu|kursu|modu[łl]u)|person\\s+responsible(?:\\s+for\\s+(?:the\\s+)?(?:course|subject|module|syllabus))?|osob[ay]\\s+odpowiedzialn(?:a|e)(?:\\s+za\\s+(?:przedmiot|kurs|modu[łl]|sylabus))?|academic\\s+teacher(?:s)?|nauczyciel(?:e)?\\s+akademic(?:ki|cy)|prowadz(?:ący|ąca|acy|aca)(?:\\s+(?:przedmiot|zaj[ęe]cia|kurs|modu[łl]))?|wyk[łl]adowc(?:a|y)|teaching\\s+staff|kadra\\s+dydaktyczna)`;

// Match the complete label first, including roles separated across line breaks.
// For inline values only the first role and its delimiter are needed.
const LODZ_NEXT_ROLE = `\\s*(?:[,;/–—-]\\s*${LODZ_STAFF_ROLE_ATOM}|\\(\\s*${LODZ_STAFF_ROLE_ATOM}\\s*\\))`;
const LODZ_STAFF_ROLE_LABEL = new RegExp(
  `^${LODZ_STAFF_ROLE_ATOM}(?:${LODZ_NEXT_ROLE})*(?:\\s*[–—-])?(?:\\s*[:：])?$`,
  "iu",
);
// A method heading releases the entire section. Accept only complete activity
// phrases with known modifiers and complements. Free text even after a topic
// can introduce staff, and the reader inserts a line break before a colon.
const LODZ_METHOD_MODIFIERS =
  "(?:(?:collaborative|interactive|practical|hands-on|problem-based|project-based) )?(?:(?:individual|(?:small[ -])?group) )?";
const LODZ_ACTIVITY =
  "(?:discussions?|seminars?|workshops?|tutorials?|lectures?|classes|exercises?|sessions?|debates?|labs?|projects?|(?:case )?stud(?:y|ies)|work|problem[ -]solving|exploration|learning|demonstrations?|simulations?|presentations?)";
const LODZ_SUBJECT =
  "(?:graphs?|networks?|databases?|algorithms?|(?:operating|distributed|embedded|information) systems?|(?:graph|network|database|data|system) (?:theory|traversal|algorithms?|structures?|analysis|design|models?|security))";
const LODZ_METHOD_COMPLEMENT = `(?:in (?:small )?groups|(?:on|of|about) ${LODZ_SUBJECT})`;
// Inline matching uses multiline mode. Require the end of the entire field,
// so a break cannot split a method from an attached staff attribution.
const LODZ_LED_METHOD = String.raw`led ${LODZ_METHOD_MODIFIERS}${LODZ_ACTIVITY}(?: ${LODZ_METHOD_COMPLEMENT})?\.?(?![\s\S])`;
const LODZ_ROLE_DELIMITER = `(?:\\s*[:：,;/(–—]|\\s+-|-(?!${LODZ_LED_METHOD}))`;
const LODZ_GENERIC_STAFF_HEADING = new RegExp(
  `^(?:${LODZ_TEACHING_ROLE}|teaching\\s+staff)\\b(?!-${LODZ_LED_METHOD})`,
  "iu",
);
const LODZ_STAFF_ROLE_HEADING = new RegExp(
  `^${LODZ_STAFF_ROLE_ATOM}(?:${LODZ_ROLE_DELIMITER}|$)`,
  "iu",
);
const LODZ_PROGRAMME_BOARD_HEADING = new RegExp(
  `^${LODZ_PROGRAMME_BOARD_ATOM}(?=$|[\\s:：,;/–—(-])`,
  "iu",
);
const LODZ_STAFF_ROLE_INLINE = new RegExp(
  `^${LODZ_STAFF_ROLE_ATOM}${LODZ_ROLE_DELIMITER}\\s*\\S`,
  "iu",
);
const LODZ_PROGRAMME_BOARD_INLINE_VALUE = new RegExp(
  `^${LODZ_PROGRAMME_BOARD_ATOM}\\s+\\S`,
  "iu",
);

export type SylabusPlConnectorId =
  typeof AGH_CONNECTOR_ID | typeof LODZ_CONNECTOR_ID;

export type SylabusPlProfileOptions = {
  profileId: SylabusPlConnectorId;
  version?: string;
  headingSelectors?: string[];
  extraPiiLabels?: RegExp[];
  extraPiiInlineLinePatterns?: RegExp[];
  extraPiiSectionSelectors?: string[];
  extraPiiSectionHeadingPatterns?: RegExp[];
  htmlStructuredInlineFields?: boolean;
};

/**
 * Builds the shared deterministic extraction and PII profile for the Polish
 * syllabus portal software used by both AGH Kraków (`FU-07`) and Lodz
 * University of Technology (`FU-10`) (`/en/document/<uuid>.html`, `DOMINIO.md` §5.2).
 *
 * - Discards `Course coordinator`, `Lecturer` and `Course instructor(s)` across
 *   headings, inline labels, table columns and CSS selectors.
 * - Preserves exact ECTS credits, `Period`, `Lecture languages` /
 *   `Language of instruction`, `Course's learning outcomes` / `Learning outcomes`
 *   and `Program content` / `Course contents`.
 */
export function createSylabusPlExtractionProfile(
  options: SylabusPlProfileOptions,
): ConnectorExtractionProfile {
  const staffLabels: RegExp[] = [
    /^course\s+coordinator(?:s)?$/i,
    /^lecturer(?:s)?$/i,
    /^course\s+instructor(?:\(s\)|s)?$/i,
    /^instructor(?:\(s\)|s)?$/i,
    /^academic\s+teacher(?:s)?$/i,
    /^person\s+responsible\b/i,
    ...(options.extraPiiLabels ?? []),
  ];

  return {
    profileId: options.profileId,
    version: options.version ?? "1.1.0",
    format: "html",
    defaultEncoding: "utf-8",
    headingSelectors: options.headingSelectors,
    excludeSelectors: [
      "nav",
      "header",
      "footer",
      ".breadcrumb",
      ".breadcrumbs",
    ],
    pii: {
      sectionSelectors: [
        "[data-section='coordinator']",
        "[data-section='lecturers']",
        "[data-section='instructors']",
        ".course-coordinator",
        ".course-instructors",
        ...(options.extraPiiSectionSelectors ?? []),
      ],
      sectionHeadingPatterns: [
        ...(options.profileId === LODZ_CONNECTOR_ID
          ? [LODZ_GENERIC_STAFF_HEADING]
          : [
              /^course\s+coordinator(?:s)?\b/i,
              /^lecturer(?:s)?\b/i,
              /^course\s+instructor(?:\(s\)|s)?\b/i,
              /^teaching\s+staff\b/i,
            ]),
        ...(options.extraPiiSectionHeadingPatterns ?? []),
      ],
      tableColumnPatterns: staffLabels,
      inlineLabelPatterns: staffLabels,
      ...(options.extraPiiInlineLinePatterns?.length
        ? { inlineLinePatterns: options.extraPiiInlineLinePatterns }
        : {}),
      ...(options.htmlStructuredInlineFields
        ? {
            htmlStructuredInlineFields: true,
            htmlStaffLists: true,
            htmlTeachingMethod: {
              method: new RegExp(
                `^${LODZ_STAFF_ROLE_ATOM}-${LODZ_LED_METHOD}`,
                "iu",
              ),
              topic: new RegExp(`^${LODZ_SUBJECT}\\.?$`, "iu"),
              attribution: new RegExp(
                `^(?:with|by|led by|taught by|conducted by)\\b(?! ${LODZ_SUBJECT}, students? (?:model|study|explore|analyse|analyze|compare|design) ${LODZ_SUBJECT}\\.?$)`,
                "iu",
              ),
            },
          }
        : {}),
    },
    fields: {
      code: [
        { labelPattern: /^course\s+code$/i },
        { selector: "[data-field='code'], .course-code" },
      ],
      title: [
        { labelPattern: /^(?:course\s+(?:name|title)|subject\s+name)$/i },
        { selector: ".syllabus-name, main h1, article h1, h1" },
      ],
      credits: [
        {
          labelPattern: /^number\s+of\s+ects\s+credits$/i,
          htmlCreditFormat: "with_workload",
          ...(options.profileId === AGH_CONNECTOR_ID && {
            selfLabeledCell: true,
          }),
          defaultCreditSystem: "ECTS",
        },
        {
          labelPattern:
            /^(?:total\s+ects\s+points|ects\s+(?:points|credits))$/i,
          htmlCreditFormat: "single",
          defaultCreditSystem: "ECTS",
        },
        {
          selector: "[data-field='ects'], .ects-credits",
          htmlCreditFormat: "single",
          defaultCreditSystem: "ECTS",
        },
      ],
      period: [{ labelPattern: /^(?:period|semester)$/i }],
      languages: [
        {
          labelPattern:
            /^(?:lecture\s+languages?|language\s+of\s+instruction|teaching\s+language)$/i,
        },
      ],
      learningOutcomes: [
        {
          sectionHeadingPattern: /^(?:course['’]?s\s+)?learning\s+outcomes?\b/i,
        },
        { labelPattern: /^(?:course['’]?s\s+)?learning\s+outcomes?$/i },
      ],
      contents: [
        {
          sectionHeadingPattern:
            /^(?:program(?:me)?\s+contents?|course\s+contents?|contents?\s*[-–—]\s*detailed\s+selection|detailed\s+(?:syllabus|contents?)|goals)\b/i,
        },
        {
          labelPattern:
            /^(?:program(?:me)?\s+contents?|course\s+contents?|contents?\s*[-–—]\s*detailed\s+selection|detailed\s+(?:syllabus|contents?))$/i,
        },
      ],
    },
    criticalFields: ["code", "title", "credits", "contents"],
  };
}

// AR-13 compares the same sanitized projection for extraction and capture.
// A withheld boundary must prevent an unchanged result on a visible-text tie.
function staffListNormalizer(
  profile: ConnectorExtractionProfile,
  version: string,
): ContentNormalizer {
  function project({ bytes, contentType }: NormalizeInput) {
    try {
      const parsed = parseHtmlDocument(
        bytes,
        profile,
        contentType,
        false,
        "normalize",
      );
      const { document } = sanitizeDocumentPii(parsed.document, profile.pii);
      const text = document.sections
        .flatMap(({ heading, text }) => [heading ?? "", ...text.split("\n")])
        .map((line) => normalizeLine(line))
        .filter(Boolean)
        .join("\n");
      const projection = projectHtmlEvidence(text, document, profile, parsed);
      const partial =
        projection.partial ||
        !!parsed.document.ambiguousNameBoundary ||
        !!parsed.document.withheldPeriodDeclaration;
      return text || partial ? { text: projection.text, partial } : null;
    } catch {
      return null;
    }
  }
  return {
    version,
    normalize: (input) => project(input)?.text ?? null,
    normalizeForCapture: async (input) => project(input),
  };
}

/**
 * Shared configurable connector factory for Polish `/en/document/<uuid>.html`
 * syllabus portals (AGH Kraków `FU-07` and Lodz `FU-10`).
 */
export function createSylabusPlConnector<
  TId extends SylabusPlConnectorId,
>(config: {
  readonly id: TId;
  readonly defaultBaseUrl: string;
  readonly legalNoticeUrl: string;
  readonly defaultMinIntervalSeconds: number;
  readonly normalizerVersion: string;
  readonly extractionProfile: ConnectorExtractionProfile;
}): SourceConnector<TId> {
  return createConfigurableConnector({
    id: config.id,
    format: "html",
    defaultMinIntervalSeconds: config.defaultMinIntervalSeconds,
    defaultBaseUrl: config.defaultBaseUrl,
    legalNoticeUrl: config.legalNoticeUrl,
    normalizerVersion: config.normalizerVersion,
    ...(config.extractionProfile.pii?.htmlStaffLists
      ? {
          normalizer: staffListNormalizer(
            config.extractionProfile,
            config.normalizerVersion,
          ),
        }
      : {}),
    extractionProfile: config.extractionProfile,
  });
}

export const aghExtractionProfile: ConnectorExtractionProfile = {
  ...createSylabusPlExtractionProfile({
    profileId: AGH_CONNECTOR_ID,
    version: AGH_PROFILE_VERSION,
    // An empty lecturer field must not consume the next academic label.
    extraPiiSectionSelectors: [".head-teachers"],
    // AGH repeats staff names as authors in this separate publications section.
    extraPiiSectionHeadingPatterns: [/^scientific research and publications$/i],
  }),
  periodEvidence: {},
};

const lodzBase = createSylabusPlExtractionProfile({
  profileId: LODZ_CONNECTOR_ID,
  version: LODZ_PROFILE_VERSION,
  headingSelectors: [".table-responsive > span.cc-table-header"],
  // Exclude Lodz academic-responsibility labels (e.g. Chair of the Programme Board)
  // and their English/Polish/bilingual variants across labels, columns and inline text.
  extraPiiLabels: [LODZ_STAFF_ROLE_LABEL],
  extraPiiInlineLinePatterns: [
    LODZ_STAFF_ROLE_INLINE,
    LODZ_PROGRAMME_BOARD_INLINE_VALUE,
  ],
  // Staff names also appear as authors or under academic-responsibility headings.
  extraPiiSectionHeadingPatterns: [
    /^research and publications$/i,
    LODZ_PROGRAMME_BOARD_HEADING,
    LODZ_STAFF_ROLE_HEADING,
  ],
  htmlStructuredInlineFields: true,
});

export const lodzExtractionProfile: ConnectorExtractionProfile = {
  ...lodzBase,
  periodEvidence: {},
  collectLanguageEvidence: explicitLanguageList,
  fields: {
    ...lodzBase.fields,
    languages: [
      {
        labelPattern: LODZ_LANGUAGE_LABEL,
        sectionHeadingPattern: LODZ_LANGUAGE_LABEL,
      },
    ],
  },
  pii: {
    ...lodzBase.pii,
    htmlSemanticSections: true,
    htmlAmbiguousLanguageStaffHeadings: [
      /^(?:course\s+lecturers?|instructors?)\b/iu,
    ],
    preserveCleanHtmlPunctuation: {
      labelPatterns: [LODZ_LANGUAGE_LABEL],
      sectionHeadingPatterns: [LODZ_LANGUAGE_LABEL],
    },
  },
};

export const aghConnector: SourceConnector<typeof AGH_CONNECTOR_ID> =
  createSylabusPlConnector({
    id: AGH_CONNECTOR_ID,
    defaultBaseUrl: AGH_DEFAULT_BASE_URL,
    legalNoticeUrl: AGH_LEGAL_NOTICE_URL,
    defaultMinIntervalSeconds: AGH_MIN_INTERVAL_SECONDS,
    normalizerVersion: AGH_NORMALIZER_VERSION,
    extractionProfile: aghExtractionProfile,
  });

export const lodzConnector: SourceConnector<typeof LODZ_CONNECTOR_ID> =
  createSylabusPlConnector({
    id: LODZ_CONNECTOR_ID,
    defaultBaseUrl: LODZ_DEFAULT_BASE_URL,
    legalNoticeUrl: LODZ_LEGAL_NOTICE_URL,
    defaultMinIntervalSeconds: LODZ_MIN_INTERVAL_SECONDS,
    normalizerVersion: LODZ_NORMALIZER_VERSION,
    extractionProfile: lodzExtractionProfile,
  });

export type SylabusPlDiscoveredGuide = {
  syllabusId: string;
  code: string | null;
  title: string;
  credits: string | null;
  guideUrl: string;
};

export type DiscoverSylabusPlGuidesInput = PoliteHttpOptions & {
  /** Base portal origin (e.g. `https://sylabusy.agh.edu.pl` or `https://sylabus.p.lodz.pl`). */
  baseUrl: string;
  /** Plan path or full URL (e.g. `/en/1/2/18/1/4/16/104` or `/en/1/2/4/1/1/2/78`). */
  planPathOrUrl: string;
  /** Locale prefix used by the portal document endpoint (defaults to `"en"`). */
  locale?: string;
};

export type DiscoverSylabusPlGuidesResult =
  | {
      outcome: "ok";
      planUrl: string;
      guides: SylabusPlDiscoveredGuide[];
    }
  | {
      outcome: "robots_disallowed" | "reserved" | "failed";
      planUrl: string;
      guides: [];
      errorCode: string;
    };

const SYLLABUS_DOC_UUID_PATTERN =
  /\/(?:en|pl)\/document\/([0-9a-zA-Z_-]+)\.html\b/i;

/**
 * Parses a Polish syllabus study plan HTML page (AGH or Lodz), extracting
 * every `data-syllabus-id="<uuid>"` entry (or direct `/en/document/<uuid>.html`
 * link) without retaining personal data.
 */
export function parseSylabusPlPlanHtml(
  htmlText: string,
  options: { baseUrl: string; locale?: string },
): SylabusPlDiscoveredGuide[] {
  const base = options.baseUrl.replace(/\/+$/, "");
  const locale = (options.locale ?? "en").replace(/^\/+|\/+$/g, "");
  const root = parse(htmlText, { comment: false });
  const guides: SylabusPlDiscoveredGuide[] = [];
  const seenIds = new Set<string>();

  for (const row of root.querySelectorAll("table tr")) {
    const trigger = row.querySelector("[data-syllabus-id]");
    let syllabusId = trigger?.getAttribute("data-syllabus-id")?.trim() ?? "";
    let directHref: string | null = null;

    if (!syllabusId) {
      const link = row
        .querySelectorAll("a[href]")
        .find((a) =>
          SYLLABUS_DOC_UUID_PATTERN.test(a.getAttribute("href") ?? ""),
        );
      if (link) {
        const href = link.getAttribute("href")?.trim() ?? "";
        const m = SYLLABUS_DOC_UUID_PATTERN.exec(href);
        if (m?.[1]) {
          syllabusId = m[1];
          directHref = href;
        }
      }
    }

    if (!syllabusId || seenIds.has(syllabusId)) continue;
    seenIds.add(syllabusId);

    const cells = row
      .querySelectorAll("td")
      .map((cell) => scrubPiiText(normalizeLine(cell.text)).text)
      .filter((text) => text.length > 0);

    const code =
      cells.find((c) => /^(?=.*\d)[A-Za-z0-9][A-Za-z0-9._-]{3,32}$/.test(c)) ??
      null;
    const credits =
      cells.find(
        (c) => c !== code && /^\d{1,2}(?:[.,]\d+)?(?:\s*ects)?$/i.test(c),
      ) ?? null;
    const triggerText = trigger
      ? scrubPiiText(normalizeLine(trigger.text)).text
      : "";
    const title =
      (triggerText && !/^(?:syllabus|details|view|open)$/i.test(triggerText)
        ? triggerText
        : cells.find(
            (c) =>
              c !== code &&
              c !== credits &&
              !/^(?:syllabus|details|view|open|mandatory|elective|yes|no)$/i.test(
                c,
              ),
          )) ?? syllabusId;

    const guideUrl = directHref
      ? new URL(directHref, `${base}/`).href
      : `${base}/${locale}/document/${encodeURIComponent(syllabusId)}.html`;

    guides.push({ syllabusId, code, title, credits, guideUrl });
  }

  return guides;
}

/** Discovers AGH or Lodz guides from a public study plan HTML page via polite GET. */
export async function discoverSylabusPlGuides(
  input: DiscoverSylabusPlGuidesInput,
): Promise<DiscoverSylabusPlGuidesResult> {
  const base = input.baseUrl.replace(/\/+$/, "");
  const planUrl = /^https?:\/\//i.test(input.planPathOrUrl)
    ? input.planPathOrUrl
    : new URL(input.planPathOrUrl, `${base}/`).href;
  const minIntervalSeconds = Math.max(
    AGH_MIN_INTERVAL_SECONDS,
    input.minIntervalSeconds ?? AGH_MIN_INTERVAL_SECONDS,
  );

  const response = await politeHttpRequest({
    ...input,
    url: planUrl,
    method: "GET",
    minIntervalSeconds,
  });

  if (response.outcome !== "ok") {
    return {
      outcome: response.outcome,
      planUrl,
      guides: [],
      errorCode: response.errorCode,
    };
  }

  const html = decodeHtmlBytes(response.bytes, response.contentType, "utf-8");
  const guides = parseSylabusPlPlanHtml(html, {
    baseUrl: base,
    locale: input.locale,
  });
  return { outcome: "ok", planUrl, guides };
}
