import { type HTMLElement, NodeType, parse } from "node-html-parser";
import { isPlaceholder } from "../extraction/extractor.ts";
import { resolveSelectedHtmlLanguages } from "../extraction/html-declarations.ts";
import {
  decodeHtmlBytes,
  parseHtmlDocument,
} from "../extraction/html-parser.ts";
import {
  isInlinePiiLine,
  isWrappedNamePart,
  sanitizeDocumentPii,
  scrubPiiText,
  sumPiiBreakdown,
} from "../extraction/pii.ts";
import { normalizeLine } from "../extraction/text.ts";
import type {
  ConnectorExtractionProfile,
  PiiProfileRules,
  SubsectionRules,
} from "../extraction/types.ts";
import { type FetchSourceResult, fetchSource } from "../fetcher.ts";
import { type PoliteHttpOptions, politeHttpRequest } from "../http-polite.ts";
import { type ContentNormalizer, sha256Hex } from "../normalizer.ts";
import type { SourceRecord } from "../repository.ts";
import type { ConnectorFetchOptions, SourceConnector } from "./types.ts";

import {
  isMixedTeachingValue,
  normalizeLookupKey,
  selectUamLanguageDeclarations,
  UAM_LANGUAGE_HEADING,
  UAM_LANGUAGE_LABEL,
} from "./uam-language.ts";

export const UAM_CONNECTOR_ID = "uam-sigma-html" as const;
/** FU-02: 1 request every 5 seconds (default polite interval). */
export const UAM_MIN_INTERVAL_SECONDS = 5;
export const UAM_DEFAULT_BASE_URL =
  "https://secretaria-virtual.uam.es/doa/consultaPublica";
export const UAM_LEGAL_NOTICE_URL = "https://www.uam.es/uam/aviso-legal";
export const UAM_NORMALIZER_VERSION = "uam-sigma-html-norm@1.4.3";

const UAM_PII_PARAM_NAME_PATTERN =
  /(?:docent|profesor|coord|email|mail|telef|phone|persona|usuario|teacher|lecturer)/i;

const UAM_LISTING_TEACHER_COLUMN_PATTERN =
  /\b(?:docente(?:s)?|profesor(?:a|ado)?|coordinador(?:\/a|a)?|teacher(?:s)?|lecturer(?:s)?)\b/i;

const UAM_PERSONAL_ROLE_LABEL =
  /^(?:tutor(?:\/a|a)?(?:\s+acad[eé]mic[oa](?:\/a)?)?|director(?:\/a|a)?)\s+(?:de(?:l|\s+las?)?\s+)?(?:pr[aá]cticas(?:\s+(?:externas|curriculares))?|TFG|trabajo\s+fin\s+de\s+grado)$/i;

const UAM_PERSONAL_NAME_LABEL =
  /^(?:nombre\s+y\s+apellidos|(?:first\s+)?name\s+and\s+surname|docente\s*\/\s*lecturer)\s*[:：]?$/i;

// A guest who teaches one session. The words also belong to a syllabus («El
// papel del ponente», «Sistema operativo invitado»). A label is recognized by its
// place and its separator, never by how the name is written: lower case or a name
// cut by a line break must not let it through. What reads the same is withheld.
const INVITED = String.raw`invitad[oa]s?(?:\/[oa]s?)?`;
const SPEAKER = String.raw`(?:(?:ponente|conferenciante)(?:s|\/[aeo]s?|\(s\))?(?:\s+(?:${INVITED}|principal(?:es)?|extern[oa]s?))?|(?:profesor(?:a|ado|es|as)?|docentes?|expert[oa]s?|investigador(?:a|es|as)?)\s+${INVITED}|(?:guest|keynote|invited)\s+(?:speaker|lecturer)s?)`;
const INVITED_TALK = String.raw`(?:conferencia|charla|clase|sesi[oó]n|seminario|ponencia)\s+invitad[oa]`;
const INVITED_TALKS = String.raw`(?:conferencias|charlas|clases|sesiones|seminarios|ponencias)\s+invitad[oa]s`;
const SPEAKER_NOTE = String.raw`(?:\s*\([^()]{0,40}\))?`;
const SEPARATOR = String.raw`\s*[:：\-‐‑‒–—―−]`;
const LABEL_START = String.raw`(?:^|[-–—:.;,(\[/|•·]\s*)(?:(?:el|la|los|las)\s+)?`;
const TOPIC_PREFIX = String.raw`(?:(?:tema|unidad|bloque|m[oó]dulo|cap[ií]tulo|parte|secci[oó]n|sesi[oó]n|pr[aá]ctica|lecci[oó]n)\s+(?:\d+|[IVX]+)\s*[-–—.:)]*\s*)?`;
// «Técnicas del conferenciante: voz» is a topic. «Nombre del ponente: …» is not.
const NOT_A_TOPIC = String.raw`(?<!(?<!(?:nombres?|datos|cargo|parte|mano|conferencia|charla|clase|sesi[oó]n|seminario|ponencia|intervenci[oó]n|presentaci[oó]n|participaci[oó]n|visita)\s+)(?<!\p{L})(?:del?|para|ser)\s+(?:(?:el|la|los|las)\s+)?(?:buen\s+)?)(?<!\p{L})`;
// «Roles: ponente - moderador - público»: nothing but other roles until the end.
const ROLE = `(?:ponente|conferenciante|moderador|relator|orador|presentador|organizador|asistente|oyente|p[uú]blico|audiencia)(?:a|e?s|as)?`;
const NOT_ROLES = String.raw`(?!\s*(?:(?:y|e|o|u)\s+)?${ROLE}(?:(?:\s*[-–—,;/]\s*|\s+(?:y|e|o|u)\s+)${ROLE})*\s*\.?$)`;
const NOT_A_NAME = String.raw`(?!(?i:y|e|o|u|a|al|ante|como|con|de|del|el|en|es|la|las|los|no|para|por|que|se|sin|sobre|su|sus|un|una)(?!\p{L}))`;
const PARTICLES = String.raw`(?:\s+(?:de|del|la|las|los|da|do|dos|van|von)){0,3}`;
const NAME_WORD = String.raw`${NOT_A_NAME}\p{Lu}(?:\.|[\p{L}\p{M}'’-]+)`;
const PERSON_NAME = String.raw`(?:(?i:dra?|prof[ae]?|d|d[ñn]a|sra?)\.\s*${NAME_WORD}|${NAME_WORD}${PARTICLES}\s+${NAME_WORD})`;
const ANY_WORD = String.raw`${NOT_A_NAME}\p{L}[\p{L}\p{M}'’-]*\.?`;

const UAM_SPEAKER_LABEL = new RegExp(
  `^${TOPIC_PREFIX}(?:${SPEAKER}|${INVITED}|${INVITED_TALK})${SPEAKER_NOTE}(?:${SEPARATOR})?$`,
  "iu",
);
// The label closes the line, and the name comes in the next one.
const UAM_OPEN_SPEAKER_LABEL = new RegExp(
  `(?:${NOT_A_TOPIC}(?:${SPEAKER}|${INVITED_TALK})|${LABEL_START}(?:${INVITED}|speakers?))${SPEAKER_NOTE}${SEPARATOR}$`,
  "iu",
);
const UAM_SPEAKER_LABELS = [UAM_SPEAKER_LABEL, UAM_OPEN_SPEAKER_LABEL];
const UAM_SPEAKER_LINES = [
  // «Tema 1. Grafos. Ponente: …», «Sesión con la ponente - …», «Charla invitada: …»
  new RegExp(
    String.raw`(?:${NOT_A_TOPIC}(?:${SPEAKER}|${INVITED_TALK})|${LABEL_START}(?:${INVITED}|speakers?))${SPEAKER_NOTE}${SEPARATOR}\s*${NOT_ROLES}\p{L}`,
    "iu",
  ),
  // «Ponente, …», «Ponente | …»: only at the start, where it is a label.
  new RegExp(
    String.raw`^${TOPIC_PREFIX}${SPEAKER}${SPEAKER_NOTE}\s*[,;.|=/]\s*${NOT_ROLES}\p{L}`,
    "iu",
  ),
  // «Ponente nombre apellido», up to the end of the line
  new RegExp(
    String.raw`(?:^|[-–—:.;,(\[/|•·]\s*)${SPEAKER}${SPEAKER_NOTE}\s+${NOT_ROLES}${ANY_WORD}(?:${PARTICLES}\s+${ANY_WORD}){0,4}\s*\)?$`,
    "iu",
  ),
  // «Conferencias invitadas», with the people or the topics below
  new RegExp(
    `^${TOPIC_PREFIX}${INVITED_TALKS}${SPEAKER_NOTE}(?:${SEPARATOR})?$`,
    "iu",
  ),
  // «Conferencias invitadas: aplicaciones de los grafos» is a topic; a list of
  // bare words can be a list of people.
  new RegExp(
    String.raw`(?<!\p{L})${INVITED_TALKS}${SPEAKER_NOTE}${SEPARATOR}\s*${ANY_WORD}(?:(?:\s*[,;]\s*|\s+(?:(?:y|e)\s+)?)${ANY_WORD}){0,20}$`,
    "iu",
  ),
  // «… con la ponente Nombre Apellido», «Charlas invitadas: Nombre Apellido, …»
  new RegExp(
    String.raw`(?<!\p{L})(?i:${SPEAKER}|${INVITED_TALK}|${INVITED_TALKS})${SPEAKER_NOTE}\s*(?:[:：,(–—-]\s*)?${PERSON_NAME}`,
    "u",
  ),
  // «… con la ponente Nombre», with the surname in the next line
  new RegExp(
    String.raw`(?<!\p{L})(?i:${SPEAKER})${SPEAKER_NOTE}\s+(?!(?i:invitad|principal|extern|${ROLE}(?!\p{L})))${NOT_A_NAME}\p{Lu}\p{Ll}+`,
    "u",
  ),
];

function namesSpeaker(text: string) {
  return (
    isInlinePiiLine(text, UAM_SPEAKER_LABELS) ||
    UAM_SPEAKER_LINES.some((pattern) => pattern.test(text))
  );
}

// Course headings are identifiable before redaction. Nested topics also use H1.
const courseHeading = {
  css: "h2",
  accepts: (node: HTMLElement) =>
    /^[A-Za-z0-9]*\d[A-Za-z0-9]*\s*[-–—]\s+\S/.test(normalizeLine(node.text)),
};
const UAM_SINGLE_CREDIT_VALUE = /^\d+(?:[.,]\d+)?(?:\s+ECTS)?$/i;
const UAM_SINGLE_PERIOD_VALUE = /^(?!.*\b\d{3,}\s*[-–—])[^\r\n]+$/;
const UAM_CONDITIONAL_LANGUAGE =
  /\b(?:seg[uú]n|dependiendo\s+de)\s+(?:(?:el|del)\s+)?grupos?\b/i;
const UAM_SIGMA_SPANISH_PANEL = ":is(#pilles, #accordiones)";
const UAM_CREDIT_HEADING = ':is(h2,h3,h4,dt,th):contains("1.6.")';

const UAM_LIVE_SUFFIXED_HIDDEN_FIELDS = [
  "_numGrupos",
  "_centroDesc",
  "_estudioDesc",
  "_codigoPlan",
  "_codigoCurso",
] as const;

type UamSuffixedFieldName = (typeof UAM_LIVE_SUFFIXED_HIDDEN_FIELDS)[number];

/**
 * Explicit allowlist of public academic parameters accepted by SIGMA's
 * `MostrarPubGuiaDocAs` endpoint (`FU-02`, D18). Any other hidden or query
 * parameter (including PII or suffixed raw keys) is discarded.
 */
const UAM_ALLOWED_PUBLIC_FORM_FIELDS = new Set<string>([
  "_anoAcademico",
  "_centroDesc",
  "_codAsignatura",
  "_codigoCurso",
  "_codigoPlan",
  "_estudioDesc",
  "_numGrupos",
  "entradaPublica",
  "idiomaPais",
  "incomingStudent",
]);

const UAM_SUFFIXED_HIDDEN_FIELD_PATTERN = new RegExp(
  `^(${UAM_LIVE_SUFFIXED_HIDDEN_FIELDS.join("|")})([A-Za-z0-9_-]+)$`,
);

const UAM_LANZAR_URL_CODE_PATTERN =
  /lanzarUrl\s*\(\s*['"][^'"]*MostrarPubGuiaDocAs[^'"]*['"]\s*,\s*['"][^'"]*['"]\s*,\s*['"]([^'"]+)['"]\s*\)/gi;

function hasLooseText(node: HTMLElement): boolean {
  return node.childNodes.some(
    (child) => child.nodeType === NodeType.TEXT_NODE && child.text.trim(),
  );
}

function isUnitLine(node: HTMLElement): boolean {
  const text = normalizeLine(node.text);
  return (
    /\p{L}/u.test(text) &&
    !namesSpeaker(text) &&
    sumPiiBreakdown(scrubPiiText(text, uamExtractionProfile.pii).breakdown) ===
      0 &&
    node
      .querySelectorAll("*")
      .every((child) => ["EM", "STRONG", "B", "I"].includes(child.tagName)) &&
    !/^(?:1\.\d+\b|(?:n\/?a\.?|none|null|tbd|tba|n\.? *d\.?)$)/i.test(text) &&
    !/^(?:excepci[oó]n(?:es)?\s*:|(?:[\w$]+\.)+[\w$]*Exception\b|HTTP Status [45]\d\d\b)/i.test(
      text,
    ) &&
    !/\b(?:profesor(?:a|ado)?|docentes?|coordinador(?:a)?|tutor(?:a)?|contacto|correo|teléfono)\b/i.test(
      text,
    )
  );
}

// SIGMA sometimes nests an alternating sequence of unit headings and lists
// inside one paragraph. Do not follow sibling sections or infer missing units.
function isUamUnitParagraph(paragraph: HTMLElement): boolean {
  const heading = paragraph.previousElementSibling;
  if (
    !heading ||
    !/^1\.13\.?\s*contenidos(?: del programa)?$/i.test(
      normalizeLine(heading.text),
    ) ||
    paragraph.closest('[lang|="en"], [data-lang|="en"]') ||
    paragraph.querySelector(
      "[lang], [data-lang], [data-section], .coordinador, #coordinador",
    ) ||
    hasLooseText(paragraph)
  ) {
    return false;
  }

  const blocks = paragraph.children;
  if (!blocks.length || blocks.length % 2 !== 0) return false;
  return blocks.every((block, index) => {
    if (index % 2 === 0) {
      return (
        block.tagName === "H3" &&
        /^unidad +[1-9]\d* *: *\p{L}/iu.test(normalizeLine(block.text)) &&
        isUnitLine(block)
      );
    }
    return (
      block.tagName === "UL" &&
      !hasLooseText(block) &&
      block.children.length > 0 &&
      block.children.every((item) => item.tagName === "LI" && isUnitLine(item))
    );
  });
}

const UAM_STAFF_WORD =
  /(?<!\p{L})(?:profesor(?:a|ado|es|as)?|prof[ae]?\.|docentes?|coordinador(?:a|es|as)?|coordinaci[oó]n|tutor(?:a|es|as|[ií]as?)?|responsables?|impartid[oa]s?|imparten?|contacto|despachos?|autor(?:a|es|as)?|dra?\.|d\.|d[ñn]a\.?|don|doña|teachers?|lecturers?|professors?|instructors?|coordinators?|staff|taught by|contact|office)(?!\p{L})/iu;
const UAM_OTHER_SECTION =
  /^(?:1\.1\d\.?\s|(?:\d+(?:\.\d+)*\.?\s*)?(?:bibliograf[ií]a|referencias|evaluaci[oó]n|sistemas? de evaluaci[oó]n|m[eé]todos? de evaluaci[oó]n|metodolog[ií]a|cronograma|actividades formativas|requisitos|recursos|tiempo de trabajo)(?!\p{L}))/iu;
const UAM_TOPIC_LABEL =
  /^(?:tema|unidad|bloque|m[oó]dulo|cap[ií]tulo|parte|secci[oó]n|pr[aá]ctica|lecci[oó]n)\s+(?:\d+|[IVX]+)(?!\p{L})/iu;

// Two or more capitalized words can be a person as well as a topic. Both read
// the same, so neither is asserted without a review.
function mayBeName(heading: string) {
  if (UAM_TOPIC_LABEL.test(heading)) return false;
  const words = (heading.match(/[\p{L}\p{M}'’-]+/gu) ?? []).filter(
    (word) => !/^(?:de|del|la|las|los|y|e|i|da|do|dos|van|von)$/iu.test(word),
  );
  return (
    words.length >= 2 &&
    words.length <= 6 &&
    words.every((word) => /^\p{Lu}/u.test(word))
  );
}

// The rest of a name written in any case. A function word means prose.
const UAM_BARE_NAME_PART = new RegExp(
  String.raw`^(?:(?:de|del|la|las|los|da|do|dos|van|von)\s+){0,3}${ANY_WORD}(?:${PARTICLES}[\s,;]+${ANY_WORD}){0,3}$`,
  "iu",
);

// After a speaker, only these start the syllabus again. A bare number does not:
// it can be the next speaker of a list.
const UAM_LIST_MARKER =
  /^(?:(?:\d{1,2}|\p{L})\s*(?:[.)]\s*[-‐‑‒–—―−]?|[-‐‑‒–—―−])\s*|[-‐‑‒–—―−•·*▪◦●○■]\s*)+(?=\S)/u;
// An impersonal sentence about the subject, and nobody named in it.
const UAM_SYLLABUS_SENTENCE =
  /^Se\s+(?:abordan?|analizan?|describen?|desarrollan?|estudian?|explican?|introducen?|presentan?|tratan?|ven?)\s[^\p{Lu}]*$/u;
/** Lines withheld after a speaker before one has to look like a person. */
const UAM_SPEAKER_LIST_LINES = 12;

function resumesSyllabus(line: string) {
  return (
    UAM_OTHER_SECTION.test(line) ||
    UAM_TOPIC_LABEL.test(line.replace(UAM_LIST_MARKER, "")) ||
    (UAM_SYLLABUS_SENTENCE.test(line) && !UAM_STAFF_WORD.test(line))
  );
}

// «2. Otra Ficticia (UAM)», «Ficticia, catedrática»: only what comes before the
// post or the university has to read as a name.
function mayBeListedPerson(line: string) {
  const name = line
    .replace(UAM_LIST_MARKER, "")
    .replace(/\s*(?:[(,;:：|/]|\s[-‐‑‒–—―−]).*$/u, "");
  return (
    UAM_STAFF_WORD.test(line) ||
    mayBeName(name) ||
    UAM_BARE_NAME_PART.test(name)
  );
}

const uamSubsections: SubsectionRules = {
  unsafeHeading: (heading) =>
    UAM_STAFF_WORD.test(heading) ||
    namesSpeaker(heading) ||
    UAM_OTHER_SECTION.test(heading) ||
    mayBeName(heading),
  unsafeLine: (line) => UAM_STAFF_WORD.test(line) || namesSpeaker(line),
};

const uamStaffRules: PiiProfileRules = {
  sectionSelectors: ["[data-section='1.11']", ".coordinador", "#coordinador"],
  sectionHeadingPatterns: [
    /^1\.11(?:\.\d+)?\.?\b/i,
    /^1\.11\.?\s*coordinador/i,
    /\bcoordinador(?:\/a|a)?\s+de\s+la\s+asignatura\b/i,
    /^(?:equipo\s+docente|profesorado|docentes)\b/i,
    UAM_PERSONAL_ROLE_LABEL,
  ],
  htmlNameLabels: [UAM_PERSONAL_NAME_LABEL],
  htmlWrappedName: {
    // One capitalized word is enough here: a staff line comes just before.
    mayBeName: (line) =>
      isWrappedNamePart(line) &&
      !UAM_STAFF_WORD.test(line) &&
      (mayBeName(line) || /^\p{Lu}\S*$/u.test(line)),
    independent: (line) =>
      /^\d/u.test(line) ||
      UAM_TOPIC_LABEL.test(line) ||
      UAM_OTHER_SECTION.test(line),
  },
  // This narrow exception applies inside a possible contact column only.
  // Keep an ambiguous row label for review without copying free text.
  htmlTeachingRows: {
    labels: [
      /^(?:turnos?|grupos?|semestres?|cuatrimestres?|campus|movilidad|modalidad|docencia|impartici[oó]n|clases?|teaching|groups?)\b/iu,
    ],
    value: isMixedTeachingValue,
  },
  tableColumnPatterns: [
    UAM_LISTING_TEACHER_COLUMN_PATTERN,
    UAM_PERSONAL_NAME_LABEL,
  ],
  inlineLabelPatterns: [
    /^1\.11(?:\.\d+)?\.?\s*coordinador/i,
    /^coordinador(?:\/a|a)?(?:\s+de\s+la\s+asignatura)?$/i,
    /^(?:docente(?:s)?|profesor(?:a|ado)?)$/i,
    UAM_PERSONAL_NAME_LABEL,
    UAM_PERSONAL_ROLE_LABEL,
  ],
  personalUrlPatterns: [
    /https?:\/\/autoservicio\.uam\.es\/paginas-blancas[^\s"'<>)]*/i,
    /\/paginas-blancas[^\s"'<>)]*/i,
  ],
};

/**
 * Deterministic extraction and PII removal profile for UAM SIGMA HTML teaching
 * guides (`FU-02`, `DOMINIO.md` §5.1).
 *
 * - Decodes ISO-8859-1 HTML.
 * - Scopes strictly to the Spanish tab, discarding the English machine
 *   translation tab (which can misstate fields such as language of instruction).
 * - Discards section `1.11. Coordinador/a` completely, plus links to
 *   `autoservicio.uam.es/paginas-blancas`, emails and phone numbers.
 * - Extracts exact credits (`6.0` ECTS), code, title, period (`1.5 Semestre`),
 *   language (`1.7 Idioma`), contents (`1.13`) and learning outcomes (`1.12`).
 */
export const uamExtractionProfile: ConnectorExtractionProfile = {
  profileId: UAM_CONNECTOR_ID,
  version: "1.8.0",
  format: "html",
  originalHtmlAnchors: true,
  compactInlineImages: true,
  defaultEncoding: "iso-8859-1",
  rootSelector: [
    `body ${UAM_SIGMA_SPANISH_PANEL}:has(${UAM_CREDIT_HEADING})`,
    `body:not(:has(${UAM_SIGMA_SPANISH_PANEL} ${UAM_CREDIT_HEADING})) ${UAM_SIGMA_SPANISH_PANEL}`,
    "body #tab-es",
    "body #tabs-es",
    "body #tab_es",
    "body #espanol",
    "body #castellano",
    "body [data-lang='es']",
    "body .tab-es",
    "body .pestana-es",
    "body div[lang='es']",
    "body section[lang='es']",
  ].join(", "),
  excludeSelectors: [
    "#pillen",
    "#accordionen",
    "#tab-en",
    "#tabs-en",
    "#tab_en",
    "#ingles",
    "#english",
    "[data-lang='en']",
    ".tab-en",
    ".pestana-en",
    "div[lang='en']",
    "section[lang='en']",
  ],
  pii: {
    ...uamStaffRules,
    htmlNameLabels: [
      ...(uamStaffRules.htmlNameLabels ?? []),
      UAM_SPEAKER_LABEL,
    ],
    htmlRowNameLabels: [UAM_SPEAKER_LABEL],
    tableColumnPatterns: [
      ...(uamStaffRules.tableColumnPatterns ?? []),
      UAM_SPEAKER_LABEL,
    ],
    inlineLabelPatterns: [
      ...(uamStaffRules.inlineLabelPatterns ?? []),
      ...UAM_SPEAKER_LABELS,
    ],
    inlineLinePatterns: UAM_SPEAKER_LINES,
    htmlWrappedName: {
      list: {
        labels: UAM_SPEAKER_LABELS,
        ends: resumesSyllabus,
        maxLines: UAM_SPEAKER_LIST_LINES,
        mayBePerson: mayBeListedPerson,
      },
      mayBeName: (line) =>
        isWrappedNamePart(line) &&
        !UAM_STAFF_WORD.test(line) &&
        (mayBeName(line) || UAM_BARE_NAME_PART.test(line)),
      independent: (line) =>
        uamStaffRules.htmlWrappedName?.independent(line) ?? false,
    },
  },
  fields: {
    code: [
      {
        labelPattern: /^(?:1\.0\.?\s*)?c[oó]digo(?:\s+de\s+la\s+asignatura)?$/i,
      },
      { selector: "[data-field='code'], .codigo-asignatura" },
      {
        selector: courseHeading,
        valuePattern: /^([A-Za-z0-9]*\d[A-Za-z0-9]*)\s*[-–—]\s+\S/,
      },
      {
        sourceUrlParam: "_codAsignatura",
        valuePattern: /^([A-Za-z0-9_-]{3,20})$/,
      },
    ],
    title: [
      {
        selector: courseHeading,
        valuePattern: /^[A-Za-z0-9]*\d[A-Za-z0-9]*\s*[-–—]\s+(.+)$/,
      },
      { labelPattern: /^(?:nombre\s+de\s+la\s+)?asignatura$/i },
      { selector: "h1, .titulo-asignatura" },
    ],
    credits: [
      {
        labelPattern:
          /^(?:1\.6\.?\s*)?n[uú]mero\s+de\s+cr[eé]ditos(?:\s+ects)?$/i,
        valuePattern: UAM_SINGLE_CREDIT_VALUE,
        defaultCreditSystem: "ECTS",
      },
      {
        labelPattern:
          /^(?:1\.6\.?\s*)?n\.?[º°o.]?\s*(?:de\s+)?cr[eé]ditos(?:\s+ects)?$/i,
        valuePattern: UAM_SINGLE_CREDIT_VALUE,
        defaultCreditSystem: "ECTS",
      },
      {
        labelPattern: /^(?:1\.6\.?\s*)?cr[eé]ditos(?:\s+ects)?$/i,
        valuePattern: UAM_SINGLE_CREDIT_VALUE,
        defaultCreditSystem: "ECTS",
      },
      {
        sectionHeadingPattern:
          /^1\.6\.?\s*(?:n[uú]mero\s+de\s+|n\.?[º°o.]?\s*(?:de\s+)?)?cr[eé]ditos(?:\s+ects)?$/i,
        valuePattern: UAM_SINGLE_CREDIT_VALUE,
        defaultCreditSystem: "ECTS",
      },
    ],
    period: [
      {
        labelPattern:
          /^(?:1\.5\.?\s*)?(?:semestre|cuatrimestre|per[ií]odo(?:\s+de\s+impartici[oó]n)?)$/i,
        valuePattern: UAM_SINGLE_PERIOD_VALUE,
      },
      {
        sectionHeadingPattern:
          /^1\.5\.?\s*(?:semestre|cuatrimestre|per[ií]odo(?:\s+de\s+impartici[oó]n)?)$/i,
        valuePattern: UAM_SINGLE_PERIOD_VALUE,
      },
    ],
    languages: [
      { labelPattern: UAM_LANGUAGE_LABEL },
      { sectionHeadingPattern: UAM_LANGUAGE_HEADING },
    ],
    learningOutcomes: [
      {
        sectionHeadingPattern:
          /^1\.12(?:\.[123])?\.?\s*(?:competencias|resultados\s+de(?:l)?\s+aprendizaje|objetivos)/i,
        includeSubsections: uamSubsections,
      },
      {
        labelPattern:
          /^1\.12(?:\.[123])?\.?\s*(?:competencias|resultados\s+de(?:l)?\s+aprendizaje|objetivos)/i,
      },
    ],
    contents: [
      {
        sectionHeadingPattern:
          /^1\.13(?:\.\d+)?\.?\s*(?:contenidos?|temario|programa)/i,
        includeSubsections: uamSubsections,
      },
      {
        labelPattern: /^1\.13(?:\.\d+)?\.?\s*(?:contenidos?|temario|programa)/i,
      },
      {
        selector: {
          css: "h3 + p:has(> h3)",
          accepts: isUamUnitParagraph,
          citePreviousHeading: true,
        },
      },
    ],
  },
  conditionalLanguagePattern: UAM_CONDITIONAL_LANGUAGE,
  selectHtmlLanguageDeclarations: selectUamLanguageDeclarations,
  criticalFields: ["code", "title", "credits", "period", "contents"],
};

// The fingerprint keeps the rules of its own version. A change here would make
// every guide with a guest speaker look edited by the university.
const uamNormalizerProfile: ConnectorExtractionProfile = {
  ...uamExtractionProfile,
  pii: uamStaffRules,
};

/**
 * AR-13 content normalizer for UAM SIGMA HTML guides: extracts normalized,
 * PII-free text strictly from the Spanish tab so edits in the machine-translated
 * English tab or coordinator directory do not trigger duplicate captures.
 */
export const uamHtmlNormalizer: ContentNormalizer = {
  version: UAM_NORMALIZER_VERSION,
  // The portal answers with a notice, and no error, while it is down.
  keepsLastReading: true,
  normalize: ({ bytes, contentType }) => {
    try {
      const parsed = parseHtmlDocument(
        bytes,
        uamNormalizerProfile,
        contentType,
        true,
      );
      const { document, htmlTextAnchors } = sanitizeDocumentPii(
        parsed.document,
        uamNormalizerProfile.pii,
        parsed.textAnchors,
      );
      const text = document.sections
        .map((section) =>
          section.heading
            ? `${section.heading}\n${section.text}`
            : section.text,
        )
        .filter((part) => part.length > 0)
        .join("\n\n");
      if (!text.length) return null;
      // A withheld name leaves the same text as a guide that never had it, but
      // only one of the two needs a review.
      const normalized = document.ambiguousNameBoundary
        ? `${text}\n\nnames:ambiguous`
        : text;
      // A list and two competing statements may flatten to identical lines.
      // Include only the resolved declarations and their grouping after PII
      // removal. CSS paths, attributes and the translated tab are irrelevant.
      const placeholder = (text: string) =>
        isPlaceholder(text, uamExtractionProfile.placeholderPatterns);
      const declarations = selectUamLanguageDeclarations(
        document,
        htmlTextAnchors ?? new Map(),
        placeholder,
      );
      if (!declarations.length) return normalized;
      const { value, reasons, reviewUnstructured } =
        resolveSelectedHtmlLanguages(declarations, placeholder);
      const evidence = declarations.map(({ text, reason, value: entry }) => [
        text,
        reason,
        entry,
      ]);
      const signature = sha256Hex(
        JSON.stringify([value, reasons, reviewUnstructured, evidence]),
      );
      return `${normalized}\n\nlanguages:${signature}`;
    } catch {
      return null;
    }
  },
};

export type UamDiscoveredGuide = {
  code: string;
  title: string;
  courseYear: string | null;
  credits: string | null;
  period: string | null;
  language: string | null;
  /** Sanitized non-PII hidden form fields required to POST `MostrarPubGuiaDocAs`. */
  formFields: Record<string, string>;
  /** Canonical public URL uniquely identifying this guide source. */
  guideUrl: string;
};

export type UamGuideRequestParams = {
  endpointUrl: string;
  formFields: Record<string, string>;
};

export type DiscoverUamGuidesInput = PoliteHttpOptions & {
  /** Base URL of the SIGMA public consultation app (parametrizable for tests). */
  baseUrl?: string;
  /** Academic year as `YYYY` (e.g. `"2026"`) or `YYYY-YY` (normalized to starting year). */
  academicYear: string;
  /** SIGMA centre code (e.g. `"350"`). Never hardcoded in business logic. */
  centreCode: string;
  /** SIGMA study plan code (e.g. `"771"`). Never hardcoded in business logic. */
  planCode: string;
};

export type DiscoverUamGuidesResult =
  | {
      outcome: "ok";
      listingUrl: string;
      guides: UamDiscoveredGuide[];
      droppedTeacherCells: number;
    }
  | {
      outcome: "robots_disallowed" | "reserved" | "failed";
      listingUrl: string;
      guides: [];
      droppedTeacherCells: 0;
      errorCode: string;
    };

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/** Converts `"2026-27"` or `"2026"` into SIGMA's `_anoAcademico` parameter (`"2026"`). */
export function toSigmaAcademicYear(academicYear: string): string {
  const trimmed = academicYear.trim();
  const match = /^(\d{4})(?:-\d{2})?$/.exec(trimmed);
  return match?.[1] ?? trimmed;
}

/** Builds the public SIGMA listing URL (`look[conpub]BuscarPubGuiaDocAs`). */
export function buildUamListingUrl(input: {
  baseUrl?: string;
  academicYear: string;
  centreCode: string;
  planCode: string;
}): string {
  const base = trimTrailingSlash(input.baseUrl ?? UAM_DEFAULT_BASE_URL);
  const params = new URLSearchParams({
    entradaPublica: "true",
    idiomaPais: "es.ES",
    _anoAcademico: toSigmaAcademicYear(input.academicYear),
    _centro: input.centreCode.trim(),
    _planEstudio: input.planCode.trim(),
  });
  return `${base}/look[conpub]BuscarPubGuiaDocAs?${params.toString()}`;
}

function sanitizeFormFields(
  fields: Record<string, string>,
): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const key of Object.keys(fields).sort()) {
    const trimmedKey = key.trim();
    if (
      !trimmedKey ||
      !UAM_ALLOWED_PUBLIC_FORM_FIELDS.has(trimmedKey) ||
      UAM_PII_PARAM_NAME_PATTERN.test(trimmedKey)
    ) {
      continue;
    }
    const rawValue = fields[key];
    if (rawValue === undefined) continue;
    const cleaned = scrubPiiText(
      normalizeLine(rawValue),
      uamExtractionProfile.pii,
    ).text;
    if (cleaned.length > 0) {
      safe[trimmedKey] = cleaned;
    }
  }
  return safe;
}

/** Builds a canonical, deterministic public URL for a UAM SIGMA guide (`MostrarPubGuiaDocAs`). */
export function buildUamGuideUrl(input: {
  baseUrl?: string;
  formFields: Record<string, string>;
}): string {
  const base = trimTrailingSlash(input.baseUrl ?? UAM_DEFAULT_BASE_URL);
  const safeFields = sanitizeFormFields(input.formFields);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(safeFields)) {
    params.set(key, value);
  }
  return `${base}/look[conpub]MostrarPubGuiaDocAs?${params.toString()}`;
}

/** Extracts `MostrarPubGuiaDocAs` POST parameters from a canonical UAM guide URL. */
export function parseUamGuideUrl(rawUrl: string): UamGuideRequestParams | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  const rawFields: Record<string, string> = {};
  for (const [key, value] of parsed.searchParams.entries()) {
    rawFields[key] = value;
  }
  const formFields = sanitizeFormFields(rawFields);
  if (!formFields._codAsignatura) return null;

  return {
    endpointUrl: `${parsed.origin}${parsed.pathname}`,
    formFields,
  };
}

function directRowCells(row: HTMLElement): HTMLElement[] {
  return row.childNodes.filter(
    (node): node is HTMLElement =>
      node.nodeType === NodeType.ELEMENT_NODE &&
      ((node as HTMLElement).tagName === "TH" ||
        (node as HTMLElement).tagName === "TD"),
  );
}

type HiddenInputsResult = {
  fields: Record<string, string>;
  conflictingFields: Set<string>;
  hasConflict: boolean;
};

function readHiddenInputs(
  container: HTMLElement,
  options: { excludeTableRows?: boolean } = {},
): HiddenInputsResult {
  const fields: Record<string, string> = {};
  const conflictingFields = new Set<string>();
  for (const input of container.querySelectorAll("input")) {
    if (options.excludeTableRows && input.closest("tr") !== null) continue;
    const type = (input.getAttribute("type") ?? "text").trim().toLowerCase();
    if (type !== "hidden") continue;
    const name = input.getAttribute("name")?.trim();
    if (
      !name ||
      !UAM_ALLOWED_PUBLIC_FORM_FIELDS.has(name) ||
      UAM_PII_PARAM_NAME_PATTERN.test(name)
    ) {
      continue;
    }
    const cleaned = scrubPiiText(
      normalizeLine(input.getAttribute("value") ?? ""),
      uamExtractionProfile.pii,
    ).text;
    if (!cleaned) continue;
    if (conflictingFields.has(name)) continue;
    const existing = fields[name];
    if (existing !== undefined && existing !== cleaned) {
      delete fields[name];
      conflictingFields.add(name);
      continue;
    }
    fields[name] = cleaned;
  }
  return {
    fields,
    conflictingFields,
    hasConflict: conflictingFields.size > 0,
  };
}

type ParsedSuffixedField = {
  fieldName: UamSuffixedFieldName;
  code: string;
  value: string;
};

type SuffixedInputParseResult =
  | { kind: "none" }
  | { kind: "field"; field: ParsedSuffixedField }
  | { kind: "conflict"; codes: string[] };

type SuffixedFieldBag = {
  fieldsByCode: Map<string, Partial<Record<UamSuffixedFieldName, string>>>;
  conflictingCodes: Set<string>;
};

function createSuffixedFieldBag(): SuffixedFieldBag {
  return {
    fieldsByCode: new Map(),
    conflictingCodes: new Set(),
  };
}

/**
 * Parses one `<input type="hidden">` matching SIGMA's allowlisted per-course
 * suffixed academic fields (`_numGrupos<code>`, `_centroDesc<code>`,
 * `_estudioDesc<code>`, `_codigoPlan<code>`, `_codigoCurso<code>`).
 *
 * Non-hidden inputs and non-allowlisted / PII inputs are discarded. If both
 * `id` and `name` are present and disagree when one matches an allowlisted
 * field, a conflict is flagged so the caller fails closed.
 */
function parseSuffixedHiddenInput(
  input: HTMLElement,
): SuffixedInputParseResult {
  const type = (input.getAttribute("type") ?? "text").trim().toLowerCase();
  if (type !== "hidden") return { kind: "none" };

  const rawId = input.getAttribute("id")?.trim() ?? "";
  const rawName = input.getAttribute("name")?.trim() ?? "";
  if (!rawId && !rawName) return { kind: "none" };

  const idMatch = rawId ? UAM_SUFFIXED_HIDDEN_FIELD_PATTERN.exec(rawId) : null;
  const nameMatch = rawName
    ? UAM_SUFFIXED_HIDDEN_FIELD_PATTERN.exec(rawName)
    : null;

  if (!idMatch && !nameMatch) return { kind: "none" };

  if (rawId && rawName) {
    if (
      !idMatch ||
      !nameMatch ||
      idMatch[1] !== nameMatch[1] ||
      idMatch[2] !== nameMatch[2]
    ) {
      const codes = new Set<string>();
      if (idMatch?.[2]) codes.add(idMatch[2]);
      if (nameMatch?.[2]) codes.add(nameMatch[2]);
      return { kind: "conflict", codes: [...codes] };
    }
  }

  const match = idMatch ?? nameMatch;
  if (!match?.[1] || !match[2]) return { kind: "none" };

  const value = scrubPiiText(
    normalizeLine(input.getAttribute("value") ?? ""),
    uamExtractionProfile.pii,
  ).text;
  if (!value) return { kind: "none" };

  return {
    kind: "field",
    field: {
      fieldName: match[1] as UamSuffixedFieldName,
      code: match[2],
      value,
    },
  };
}

function recordParsedSuffixedInput(
  bag: SuffixedFieldBag,
  parsed: Exclude<SuffixedInputParseResult, { kind: "none" }>,
): void {
  if (parsed.kind === "conflict") {
    for (const code of parsed.codes) {
      bag.conflictingCodes.add(code);
    }
    return;
  }
  const { fieldName, code, value } = parsed.field;
  let entry = bag.fieldsByCode.get(code);
  if (!entry) {
    entry = {};
    bag.fieldsByCode.set(code, entry);
  }
  const existing = entry[fieldName];
  if (existing !== undefined && existing !== value) {
    bag.conflictingCodes.add(code);
    return;
  }
  entry[fieldName] = value;
}

function recordSuffixedInputInRow(
  map: Map<HTMLElement, SuffixedFieldBag>,
  row: HTMLElement,
  input: HTMLElement,
): void {
  const parsed = parseSuffixedHiddenInput(input);
  if (parsed.kind === "none") return;
  let bag = map.get(row);
  if (!bag) {
    bag = createSuffixedFieldBag();
    map.set(row, bag);
  }
  recordParsedSuffixedInput(bag, parsed);
}

function recordSuffixedInput(bag: SuffixedFieldBag, input: HTMLElement): void {
  const parsed = parseSuffixedHiddenInput(input);
  if (parsed.kind === "none") return;
  recordParsedSuffixedInput(bag, parsed);
}

function findAncestorListingRow(
  el: HTMLElement,
  listingDataRows: Set<HTMLElement>,
): HTMLElement | null {
  let cur: HTMLElement | null = el.parentNode;
  while (cur) {
    if (listingDataRows.has(cur)) return cur;
    cur = cur.parentNode;
  }
  return null;
}

function extractLanzarUrlCodes(row: HTMLElement): string[] {
  const codes: string[] = [];
  const elements = [row, ...row.querySelectorAll("a, button, td, span, input")];
  for (const el of elements) {
    for (const attr of ["href", "onclick"] as const) {
      const raw = el.getAttribute(attr);
      if (!raw?.includes("lanzarUrl")) continue;
      UAM_LANZAR_URL_CODE_PATTERN.lastIndex = 0;
      let match = UAM_LANZAR_URL_CODE_PATTERN.exec(raw);
      while (match) {
        const candidate = normalizeLine(match[1] ?? "");
        if (candidate) codes.push(candidate);
        match = UAM_LANZAR_URL_CODE_PATTERN.exec(raw);
      }
    }
  }
  return codes;
}

type RowIdentityResult =
  { kind: "empty" } | { kind: "conflict" } | { kind: "ok"; code: string };

function resolveRowCourseIdentity(
  row: HTMLElement,
  cellCode: string | null,
  rowFormCode: string | null,
): RowIdentityResult {
  const signals = new Set<string>();
  if (cellCode) signals.add(cellCode);
  if (rowFormCode) signals.add(rowFormCode);
  for (const linkCode of extractLanzarUrlCodes(row)) {
    signals.add(linkCode);
  }
  if (signals.size === 0) return { kind: "empty" };
  if (signals.size > 1) return { kind: "conflict" };
  const [code] = signals;
  if (!code || !/^[A-Za-z0-9_-]+$/.test(code)) return { kind: "conflict" };
  return { kind: "ok", code };
}

function extractAccordionTargetId(row: HTMLElement): string | null {
  for (const el of row.querySelectorAll("[data-target]")) {
    const raw = el.getAttribute("data-target")?.trim() ?? "";
    const match = /^#([A-Za-z0-9_-]+)$/.exec(raw);
    if (match?.[1]) return match[1];
  }
  return null;
}

function resolveValidatedSuffixedFields(input: {
  code: string;
  documentBag: SuffixedFieldBag;
  rowBag?: SuffixedFieldBag;
  childBag?: SuffixedFieldBag;
}): { ok: true; fields: Record<string, string> } | { ok: false } {
  const { code, documentBag, rowBag, childBag } = input;

  if (documentBag.conflictingCodes.has(code)) {
    return { ok: false };
  }

  for (const scopedBag of [rowBag, childBag]) {
    if (!scopedBag) continue;
    if (scopedBag.conflictingCodes.size > 0) {
      return { ok: false };
    }
    for (const bagCode of scopedBag.fieldsByCode.keys()) {
      if (bagCode !== code) {
        return { ok: false };
      }
    }
  }

  const merged: Record<string, string> = {};
  const sources = [
    documentBag.fieldsByCode.get(code),
    rowBag?.fieldsByCode.get(code),
    childBag?.fieldsByCode.get(code),
  ];

  for (const source of sources) {
    if (!source) continue;
    for (const fieldName of UAM_LIVE_SUFFIXED_HIDDEN_FIELDS) {
      const val = source[fieldName];
      if (!val) continue;
      const existing = merged[fieldName];
      if (existing !== undefined && existing !== val) {
        return { ok: false };
      }
      merged[fieldName] = val;
    }
  }

  return { ok: true, fields: merged };
}

function mergeCourseSpecificFields(
  suffixedFields: Record<string, string>,
  rowFormFields: Record<string, string>,
  code: string,
): { ok: true; fields: Record<string, string> } | { ok: false } {
  const merged: Record<string, string> = { ...suffixedFields };
  for (const [key, value] of Object.entries(rowFormFields)) {
    const existing = merged[key];
    if (existing !== undefined && existing !== value) {
      return { ok: false };
    }
    merged[key] = value;
  }
  merged._codAsignatura = code;
  return { ok: true, fields: merged };
}

function stripTeacherColumnsFromListing(root: HTMLElement): {
  droppedTeacherCells: number;
  rowScopedSuffixedByRow: Map<HTMLElement, SuffixedFieldBag>;
} {
  let droppedCells = 0;
  const rowScopedSuffixedByRow = new Map<HTMLElement, SuffixedFieldBag>();

  for (const table of root.querySelectorAll("table")) {
    if (table.parentNode?.closest("table") !== null) continue;

    const rows = table
      .querySelectorAll("tr")
      .filter((row) => row.closest("table") === table);
    const headerRow = rows.find((row) =>
      directRowCells(row).some((cell) => cell.tagName === "TH"),
    );
    if (!headerRow) continue;

    const teacherColIndexes = new Set<number>();
    const groupColIndexes = new Set<number>();
    directRowCells(headerRow).forEach((cell, idx) => {
      const header = normalizeLine(cell.text);
      if (UAM_LISTING_TEACHER_COLUMN_PATTERN.test(header)) {
        teacherColIndexes.add(idx);
      } else if (/\bgrupos?\b/i.test(header)) {
        groupColIndexes.add(idx);
      }
    });
    if (teacherColIndexes.size === 0 && groupColIndexes.size === 0) continue;

    for (const row of rows) {
      const cells = directRowCells(row);
      const isHeader = row === headerRow;
      cells.forEach((cell, idx) => {
        if (teacherColIndexes.has(idx)) {
          if (!isHeader && normalizeLine(cell.text).length > 0) {
            droppedCells++;
          }
          cell.remove();
        }
      });
      if (!isHeader && groupColIndexes.size > 0) {
        // Live UAM SIGMA nests teacher names inside group sub-tables under
        // "Grupos de la asignatura e Idioma" (including tablesorter-childRow
        // colspan cells) alongside per-course suffixed hidden inputs. Preserve
        // ONLY allowlisted public academic suffixed hidden inputs scoped to
        // this outer row, then strip the entire nested table before parsing.
        const nestedTables = row
          .querySelectorAll("table")
          .filter((nested) => nested.parentNode?.closest("table") === table);
        for (const nestedTable of nestedTables) {
          for (const input of nestedTable.querySelectorAll("input")) {
            recordSuffixedInputInRow(rowScopedSuffixedByRow, row, input);
          }
          for (const nestedRow of nestedTable.querySelectorAll("tr")) {
            const nestedCells = directRowCells(nestedRow);
            if (
              nestedCells.length >= 3 &&
              nestedCells.some((cell) => cell.tagName === "TD")
            ) {
              droppedCells++;
            }
          }
          nestedTable.remove();
        }
      }
    }
  }

  return { droppedTeacherCells: droppedCells, rowScopedSuffixedByRow };
}

/**
 * Parses the UAM SIGMA listing HTML (`look[conpub]BuscarPubGuiaDocAs`) after
 * completely removing the teachers/docentes column and nested teacher
 * sub-tables (`FU-02`, D18) so teacher names are never read or persisted in
 * metadata or form fields, while preserving allowlisted per-course academic
 * hidden fields scoped strictly to their owning course row.
 */
export function parseUamListingHtml(
  htmlText: string,
  options: {
    baseUrl?: string;
    academicYear?: string;
    planCode?: string;
  } = {},
): { guides: UamDiscoveredGuide[]; droppedTeacherCells: number } {
  // The plan inventory counts duplicate codes independently, even when both
  // rows are identical. Keep its one representative per code.
  const { guides, droppedTeacherCells } = readListing(htmlText, options);
  return { guides, droppedTeacherCells };
}

function readListing(
  htmlText: string,
  options: { baseUrl?: string; academicYear?: string; planCode?: string },
) {
  const baseUrl = trimTrailingSlash(options.baseUrl ?? UAM_DEFAULT_BASE_URL);
  const root = parse(htmlText, { comment: false });

  // Strip teachers columns and nested teacher sub-tables from the DOM BEFORE
  // reading any row data (FU-02, D18), preserving only allowlisted academic
  // suffixed hidden inputs scoped to each outer table row.
  const { droppedTeacherCells, rowScopedSuffixedByRow } =
    stripTeacherColumnsFromListing(root);

  const topLevelTables = root
    .querySelectorAll("table")
    .filter((table) => table.parentNode?.closest("table") === null);

  const listingDataRows = new Set<HTMLElement>();
  for (const table of topLevelTables) {
    const rows = table
      .querySelectorAll("tr")
      .filter((row) => row.closest("table") === table);
    for (const row of rows) {
      const cells = directRowCells(row);
      if (cells.length > 0 && !cells.every((cell) => cell.tagName === "TH")) {
        listingDataRows.add(row);
      }
    }
  }

  // Index remaining allowlisted suffixed hidden inputs outside nested tables:
  // inputs inside a listing data row remain scoped to that row; inputs outside
  // listing tables (e.g. top-level <body>) go into documentSuffixedBag.
  const documentSuffixedBag = createSuffixedFieldBag();
  for (const input of root.querySelectorAll("input")) {
    const ownerRow = findAncestorListingRow(input, listingDataRows);
    if (ownerRow) {
      recordSuffixedInputInRow(rowScopedSuffixedByRow, ownerRow, input);
    } else {
      recordSuffixedInput(documentSuffixedBag, input);
    }
  }

  // Locate a shared top-level `formu_Edi` form if SIGMA uses a single form outside the rows.
  const allForms = root.querySelectorAll("form");
  const sharedForm = allForms.find((form) => {
    const name = (form.getAttribute("name") ?? "").trim().toLowerCase();
    const id = (form.getAttribute("id") ?? "").trim().toLowerCase();
    const action = (form.getAttribute("action") ?? "").toLowerCase();
    const isRowForm = form.closest("tr") !== null;
    return (
      !isRowForm &&
      (name === "formu_edi" ||
        id === "formu_edi" ||
        action.includes("mostrarpubguiadocas"))
    );
  });
  const sharedHidden = sharedForm
    ? readHiddenInputs(sharedForm, { excludeTableRows: true })
    : {
        fields: {} as Record<string, string>,
        conflictingFields: new Set<string>(),
        hasConflict: false,
      };
  const sharedFormFields = sharedHidden.fields;
  const sharedConflictingFields = sharedHidden.conflictingFields;

  const byCode = new Map<string, UamDiscoveredGuide>();
  let conflictingRows = false;

  for (const table of topLevelTables) {
    const rows = table
      .querySelectorAll("tr")
      .filter((row) => row.closest("table") === table);
    if (rows.length === 0) continue;

    let courseYearCol = -1;
    let codeCol = -1;
    let titleCol = -1;
    let creditsCol = -1;
    let periodCol = -1;
    let languageCol = -1;

    const cellTextFrom = (
      rowCells: HTMLElement[],
      idx: number,
    ): string | null => {
      if (idx < 0) return null;
      const cell = rowCells[idx];
      if (!cell) return null;
      const cleaned = scrubPiiText(
        normalizeLine(cell.text),
        uamExtractionProfile.pii,
      ).text;
      return cleaned.length > 0 ? cleaned : null;
    };

    for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
      const row = rows[rowIdx];
      if (!row) continue;
      const cells = directRowCells(row);
      if (cells.length === 0) continue;

      const isHeaderRow = cells.every((cell) => cell.tagName === "TH");
      if (isHeaderRow) {
        cells.forEach((cell, idx) => {
          const header = normalizeLookupKey(cell.text);
          if (header.includes("curso") && courseYearCol < 0) {
            courseYearCol = idx;
          } else if (
            (header.includes("codigo") || header === "cod") &&
            codeCol < 0
          ) {
            codeCol = idx;
          } else if (
            titleCol < 0 &&
            !header.includes("codigo") &&
            !header.includes("grupo") &&
            (header.includes("asignatura") ||
              header.includes("nombre") ||
              header.includes("denominacion"))
          ) {
            titleCol = idx;
          } else if (
            (header.includes("credito") || header.includes("ects")) &&
            creditsCol < 0
          ) {
            creditsCol = idx;
          } else if (
            (header.includes("semestre") ||
              header.includes("cuatrimestre") ||
              header.includes("periodo")) &&
            periodCol < 0
          ) {
            periodCol = idx;
          } else if (
            (header.includes("idioma") || header.includes("lengua")) &&
            !header.includes("grupo") &&
            languageCol < 0
          ) {
            languageCol = idx;
          }
        });
        continue;
      }

      const rowForm = row.querySelector("form");
      const rowHidden = rowForm
        ? readHiddenInputs(rowForm)
        : readHiddenInputs(row);
      if (rowHidden.hasConflict) continue;
      const rowFormFields = rowHidden.fields;

      const identity = resolveRowCourseIdentity(
        row,
        cellTextFrom(cells, codeCol),
        rowFormFields._codAsignatura?.trim() || null,
      );
      if (identity.kind !== "ok") continue;
      const code = identity.code;

      const title = cellTextFrom(cells, titleCol) || "";
      if (!title) continue;

      // Pair an immediately following detail/child row (e.g. SIGMA's
      // `tablesorter-childRow`) only when it is not a header or another course
      // row, and validate accordion `data-target` linkage when declared.
      let pairedChildRow: HTMLElement | undefined;
      const nextRow = rows[rowIdx + 1];
      if (nextRow) {
        const nextCells = directRowCells(nextRow);
        const nextIsHeader =
          nextCells.length > 0 &&
          nextCells.every((cell) => cell.tagName === "TH");
        if (!nextIsHeader) {
          const nextForm = nextRow.querySelector("form");
          const nextHidden = nextForm
            ? readHiddenInputs(nextForm)
            : readHiddenInputs(nextRow);
          const nextIdentity = resolveRowCourseIdentity(
            nextRow,
            cellTextFrom(nextCells, codeCol),
            nextHidden.fields._codAsignatura?.trim() || null,
          );
          const nextTitle = cellTextFrom(nextCells, titleCol);
          const nextIsDetailRow = nextIdentity.kind === "empty" && !nextTitle;
          if (nextIsDetailRow) {
            const targetId = extractAccordionTargetId(row);
            if (targetId) {
              const matchesTarget =
                nextRow.getAttribute("id")?.trim() === targetId ||
                nextRow.querySelector(`#${targetId}`) !== null;
              if (matchesTarget) {
                pairedChildRow = nextRow;
              } else {
                const nextHasOtherId =
                  Boolean(nextRow.getAttribute("id")?.trim()) ||
                  nextRow.querySelector("[id]") !== null ||
                  rowScopedSuffixedByRow.has(nextRow);
                if (nextHasOtherId) continue;
              }
            } else {
              pairedChildRow = nextRow;
            }
          }
        }
      }

      const suffixedResolution = resolveValidatedSuffixedFields({
        code,
        documentBag: documentSuffixedBag,
        rowBag: rowScopedSuffixedByRow.get(row),
        childBag: pairedChildRow
          ? rowScopedSuffixedByRow.get(pairedChildRow)
          : undefined,
      });
      if (!suffixedResolution.ok) continue;

      // Reject the row if its two per-course sources (suffixed hidden fields
      // and row-level form fields) disagree on any field for the same course.
      const courseSpecific = mergeCourseSpecificFields(
        suffixedResolution.fields,
        rowFormFields,
        code,
      );
      if (!courseSpecific.ok) continue;

      // Never inherit an ambiguous field from the shared form; preserve rows
      // that supply their own unambiguous value for every conflicting shared
      // field, and fail closed on rows that would depend on it.
      let dependsOnAmbiguousSharedField = false;
      for (const conflictingField of sharedConflictingFields) {
        if (courseSpecific.fields[conflictingField] === undefined) {
          dependsOnAmbiguousSharedField = true;
          break;
        }
      }
      if (dependsOnAmbiguousSharedField) continue;

      const courseYear = cellTextFrom(cells, courseYearCol);
      const credits = cellTextFrom(cells, creditsCol);
      const period = cellTextFrom(cells, periodCol);
      const language = cellTextFrom(cells, languageCol);

      const mergedFields: Record<string, string> = {
        ...sharedFormFields,
        ...courseSpecific.fields,
      };
      if (!mergedFields._anoAcademico && options.academicYear) {
        mergedFields._anoAcademico = toSigmaAcademicYear(options.academicYear);
      }
      if (!mergedFields._codigoPlan && options.planCode) {
        mergedFields._codigoPlan = options.planCode.trim();
      }
      if (!mergedFields._codigoCurso && courseYear) {
        mergedFields._codigoCurso = courseYear;
      }

      const formFields = sanitizeFormFields(mergedFields);

      // The canonical URL includes all sanitized public form fields. Never
      // compare raw HTML or discarded staff data to decide equivalence.
      const guideUrl = buildUamGuideUrl({ baseUrl, formFields });
      const previous = byCode.get(code);
      if (previous) {
        if (
          previous.guideUrl !== guideUrl ||
          previous.title !== title ||
          previous.courseYear !== courseYear ||
          previous.credits !== credits ||
          previous.period !== period ||
          previous.language !== language
        )
          conflictingRows = true;
        continue;
      }
      byCode.set(code, {
        code,
        title,
        courseYear,
        credits,
        period,
        language,
        formFields,
        guideUrl,
      });
    }
  }

  return { guides: [...byCode.values()], droppedTeacherCells, conflictingRows };
}

/**
 * Discovers public UAM SIGMA guides for a given centre, plan and academic year
 * (`FU-02`, `DOMINIO.md` §5.1) via a single respectful `GET` (ISO-8859-1),
 * discarding the teachers column completely before returning metadata.
 */
export async function discoverUamGuides(
  input: DiscoverUamGuidesInput,
): Promise<DiscoverUamGuidesResult> {
  const baseUrl = trimTrailingSlash(input.baseUrl ?? UAM_DEFAULT_BASE_URL);
  const listingUrl = buildUamListingUrl({
    baseUrl,
    academicYear: input.academicYear,
    centreCode: input.centreCode,
    planCode: input.planCode,
  });

  const minIntervalSeconds = Math.max(
    UAM_MIN_INTERVAL_SECONDS,
    input.minIntervalSeconds ?? UAM_MIN_INTERVAL_SECONDS,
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
      droppedTeacherCells: 0,
      errorCode: response.errorCode,
    };
  }

  const html = decodeHtmlBytes(
    response.bytes,
    response.contentType,
    "iso-8859-1",
  );
  const { guides, droppedTeacherCells, conflictingRows } = readListing(html, {
    baseUrl,
    academicYear: input.academicYear,
    planCode: input.planCode,
  });

  if (conflictingRows) {
    return {
      outcome: "failed",
      listingUrl,
      guides: [],
      droppedTeacherCells: 0,
      errorCode: "conflicting_guide_rows",
    };
  }

  return {
    outcome: "ok",
    listingUrl,
    guides,
    droppedTeacherCells,
  };
}

/**
 * Fetches one registered UAM SIGMA HTML guide through the respectful
 * `fetchSource` pipeline via `POST look[conpub]MostrarPubGuiaDocAs`, enforcing
 * the 5-second rate limit floor (`FU-02`) and Spanish-tab AR-13 normalizer.
 */
export async function fetchUamGuide(
  src: SourceRecord,
  options: ConnectorFetchOptions = {},
): Promise<FetchSourceResult> {
  const targetUrl = options.targetUrl ?? src.url;
  const minIntervalSeconds = Math.max(
    UAM_MIN_INTERVAL_SECONDS,
    src.minIntervalSeconds,
    options.minIntervalSeconds ?? 0,
  );

  const parsed = parseUamGuideUrl(targetUrl);
  if (!parsed) {
    return fetchSource({
      ...options,
      sourceId: src.id,
      targetUrl,
      normalizer: uamHtmlNormalizer,
      minIntervalSeconds,
    });
  }

  const requestBody = new URLSearchParams(parsed.formFields).toString();
  return fetchSource({
    ...options,
    sourceId: src.id,
    targetUrl,
    requestUrl: parsed.endpointUrl,
    method: "POST",
    requestBody,
    requestHeaders: {
      "content-type": "application/x-www-form-urlencoded",
    },
    normalizer: uamHtmlNormalizer,
    minIntervalSeconds,
  });
}

export const uamConnector: SourceConnector = {
  id: UAM_CONNECTOR_ID,
  format: "html",
  defaultMinIntervalSeconds: UAM_MIN_INTERVAL_SECONDS,
  defaultBaseUrl: UAM_DEFAULT_BASE_URL,
  legalNoticeUrl: UAM_LEGAL_NOTICE_URL,
  normalizer: uamHtmlNormalizer,
  extractionProfile: uamExtractionProfile,
  fetch: fetchUamGuide,
};
