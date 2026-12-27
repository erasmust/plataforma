import { parse } from "node-html-parser";
import { checkPdfPeriodEvidence } from "../../extraction/extractor.ts";
import { decodeHtmlBytes } from "../../extraction/html-parser.ts";
import { resolvePdfLanguages } from "../../extraction/pdf-language-evidence.ts";
import { parsePdfDocument } from "../../extraction/pdf-parser.ts";
import { sanitizeDocumentPii, scrubPiiText } from "../../extraction/pii.ts";
import { normalizeLine } from "../../extraction/text.ts";
import type { ConnectorExtractionProfile } from "../../extraction/types.ts";
import {
  type PoliteHttpOptions,
  politeHttpRequest,
} from "../../http-polite.ts";
import { createConfigurableConnector } from "../configurable.ts";
import type { SourceConnector } from "../types.ts";

export const TU_DRESDEN_CONNECTOR_ID = "tu-dresden-pdf" as const;
/** FU-08: 1 request every 5 seconds. */
export const TU_DRESDEN_MIN_INTERVAL_SECONDS = 5;
export const TU_DRESDEN_DEFAULT_BASE_URL =
  "https://tu-dresden.de/ing/informatik";
export const TU_DRESDEN_LEGAL_NOTICE_URL = "https://tu-dresden.de/impressum";
const TU_DRESDEN_PROFILE_VERSION = "1.2.38";
export const TU_DRESDEN_NORMALIZER_VERSION = `tu-dresden-pdf-norm@${TU_DRESDEN_PROFILE_VERSION}`;

// PDF fonts can map the slash and the optional hyphen to different glyphs.
const STAFF_SEPARATOR = String.raw`\s*[/⁄∕／*∗_:]\s*(?:[\p{Dash}\u00ad]\s*)?`;
const FEMININE_SUFFIX = String.raw`(?:(?:${STAFF_SEPARATOR})?in(?:nen)?|\(\s*in(?:nen)?\s*\))?`;
const RESPONSIBLE_SUFFIX = String.raw`(?:er(?:${STAFF_SEPARATOR}e)?|e(?:\(r\)|${STAFF_SEPARATOR}r)?)`;
const GERMAN_LECTURER_LABEL = String.raw`Dozent(?:en|\(inn\)en|${FEMININE_SUFFIX})`;
const GERMAN_STAFF_LABEL = new RegExp(
  String.raw`(?:Verantwortlich${RESPONSIBLE_SUFFIX}(?:\s+${GERMAN_LECTURER_LABEL})?|Modulverantwortlich${RESPONSIBLE_SUFFIX}|Ansprechpartner${FEMININE_SUFFIX})`,
  "u",
);
const GERMAN_STAFF_HEADING = new RegExp(
  String.raw`^${GERMAN_STAFF_LABEL.source}(?=$|[\s:])\s*:?\s*`,
  "iu",
);
// Role stems can be uninflected labels or inflected nouns. Keep the
// delimiters outside the stem so unrelated compounds remain intact.
const TEACHING_ROLE = `(?:Gast${GERMAN_LECTURER_LABEL}|(?:Seminar|Kurs|Vorlesungs|Lehrveranstaltungs)(?:leitung|leiter${FEMININE_SUFFIX})|(?:(?:Lehr|Dozier|Betreu|Prüf|Unterricht|Vortrag)end|Lehrbeauftragt)(?:en|${RESPONSIBLE_SUFFIX})|Lehr(?:kraft|kräfte|team|personal|verantwortlich${RESPONSIBLE_SUFFIX})|(?:Lehr|Ansprech)person(?:en|\\(en\\))?|(?:Modul)?(?:verantwortlich(?:en)?|betreuer${FEMININE_SUFFIX}|leitung|tutor(?:en|${FEMININE_SUFFIX})))`;
// A row ending at the separator (or its dash) is a bare label awaiting
// continuation. Keep the two source rows separate for literal citations.
const GERMAN_INLINE_STAFF_LABEL = `(?:${GERMAN_STAFF_LABEL.source}|${GERMAN_LECTURER_LABEL}|${TEACHING_ROLE})(?:${STAFF_SEPARATOR}$)?`;
// Both "Responsible" and "Lecturer" guard their own rows. Do not consume
// the tail of a different field (e.g. "module") on the preceding row.
const LECTURER_LABEL = /Lecturer(?:s|\(s\))?/;
const STAFF_GROUP = /(?:Teaching|Academic)\s+(?:staff|teams?|assistants?)\b/;
const STAFF_LABEL = String.raw`(?:${GERMAN_INLINE_STAFF_LABEL}|Responsible(?:[ \t]+lecturer)?|${LECTURER_LABEL.source}|${STAFF_GROUP.source}|Module[ \t]+responsible)`;
const TEACHING_ACTIVITY =
  /(?:module|course|lectures?|exercises?|tutorials?|labs?|seminars?|practicals?)/;
const ACTIVITY =
  /(?:labs?|laboratory|exercises?|practicals?|seminars?|exam|Praktikum|Übungen|Klausur)/;
// Use the same activity vocabulary for teaching conditions and staff
// attributions. A German verb can also govern a loanword such as Workshop.
const DELIVERY_SUBJECT = new RegExp(
  String.raw`(?<!\p{L})(?:${TEACHING_ACTIVITY.source}|${ACTIVITY.source}|class(?:es)?|sessions?|workshops?|laboratories|instruction|teaching|Modul|Kurs|Vorlesung(?:en)?|(?:Lehr)?Veranstaltung(?:en)?|Unterricht|Seminar(?:e)?|Praktika|Tutori(?:um|en)|Übung)(?!\p{L})`,
  "iu",
);
// A role or attribution can start a private block in any section. Match the
// introduction, never the shape or number of names that follow it.
// Label modifiers belong to the same physical cell. A predicate has
// a verb to anchor it, so its article and modifiers may wrap independently.
function staffRole(space: RegExp) {
  return String.raw`(?:(?:the|an?|our)${space.source})?(?:(?:responsible|guest|visiting|lead|module|course|seminar|lecture|lab)${space.source}){0,3}(?:${STAFF_GROUP.source}|teachers?|professors?|coordinators?|lecturers?|instructors?|supervisors?|convenors?|leaders?)\b`;
}
const STAFF_ROLE = staffRole(/[ \t]+/);
const PREDICATE_ROLE = staffRole(/\s+/);
// A role may specify its scope before the value separator. Recognize
// that whole introduction even when the scope wraps under another field.
const ROLE_SCOPE = String.raw`(?:\s+(?:for|of|in)\s+(?:(?:the|this|these|our)\s+)?(?:${DELIVERY_SUBJECT.source}|charge))?`;
// A PDF can leave just a space between the parenthesized role and its value.
const PARENTHESIZED_ROLE = String.raw`\(\s*(?:${STAFF_LABEL}|${STAFF_ROLE})\s*\)(?:\s*[:：\p{Dash}]|(?=[ \t]+\S)|$)`;
// In a separate column the role may be followed directly by its value.
const ROLE_ASSIGNMENT = String.raw`${STAFF_ROLE}${ROLE_SCOPE}(?:\s+(?:is|are)\b|\s*[:：\p{Dash}]|$)|^${STAFF_ROLE}(?=\s)`;
// Clocks, dates and abbreviations can precede an agent, even when they
// include punctuation. Do not treat arbitrary field separators as adjuncts.
const SCHEDULE_DOT =
  /(?<=\b(?:am|on)\s(?:\d{1,2}|\p{L}{2,5})|\b\d{1,2}\.\s?(?:\d{1,2}|\p{L}{2,5})|\b\d{1,2}(?:st|nd|rd|th)?\s\p{L}{3,4}|\b(?:[ap]\.m|[sc]\.t|ca))\.|(?<=\b\d{1,2})\.(?=\s+\p{L})|(?<=\b\p{L}{3,4})\.(?=\s+\d)/iu;
const INTERNAL_PUNCTUATION =
  /(?<=\d):(?=\s*\d{2}(?:[ap]m)?\b)|(?<=\d|(?<!\p{L})\p{L}|(?<!\p{L})[bcdfghjklmnpqrstvwxyz]{2,5}|\d\.\s\p{L}{2,4})\.|(?<=(?<!\p{L})\p{L}{2,4})\.(?=\s+(?:\d|by\b|von\b|durch\b))/iu;
const ADJUNCT = String.raw`(?:(?:[^.!?;:]|${SCHEDULE_DOT.source}|(?!${SCHEDULE_DOT.source})(?:${INTERNAL_PUNCTUATION.source}))*?\s)?`;
const STAFF_ATTRIBUTION = String.raw`(?:(?:the\s+)?(?:${DELIVERY_SUBJECT.source}|students)\s+)?(?:(?:is|are)\s+)?(?:taught|delivered|held|led|supervised|coordinated|given|run)\s+${ADJUNCT}by\b`;
const GERMAN_TEACHING_VERB =
  /(?:hält|halten|gibt|geben|betreut|leitet|koordiniert|unterrichtet)/;
const RESOURCES =
  /(?:materials?|(?:text|work)?books?|readings?|Unterlagen|(?:Lehr)?(?:materialien|bücher(?:n)?))/;
const TITLE_ABBREVIATION = /(?:Prof|Dr|Dipl|Ing)/;
// Each dot in an initial, title or dotted compound belongs to the
// name, including the last dot before a row or page boundary. Keep
// sentence punctuation outside the span so completed topics survive.
// After a split, the last component may lose its final stop. A single
// initial still connects. For a longer bare component require a comma
// or a capitalized abbreviation, to avoid swallowing "... data. They ...".
// Bind the last component at a word boundary. Punctuation between it
// and the predicate is outside the token, even if a PDF row ends there.
const QUALIFICATION_DOT = String.raw`(?<=(?<![\p{L}\p{M}]|\p{L}['’])\p{L}{2,4})\.(?=\s+\p{L}(?:(?![\p{L}\p{M}])|\p{L}{1,3}\.))|(?<=(?:,\s\p{L}|(?<![\p{L}\p{M}]|\p{L}['’])(?-i:\p{Lu}))\p{L}{1,3})\.(?=\s+\p{L}{2,4}(?![\p{L}\p{M}]))`;
const PERSON_DOT = String.raw`(?<=(?<![\p{L}\p{M}]|\p{L}['’])(?:\p{L}|${TITLE_ABBREVIATION.source})|\.[\s\p{Dash}]?\p{L}{1,5})\.|${QUALIFICATION_DOT}|\.(?=\p{Dash}?\p{L})`;
const PERSON_SPAN = `(?:[^.!?;:]|${PERSON_DOT})+?`;
// A companion in a scheduled teaching activity can identify its teacher.
// A clause introducing course resources has a different object.
const COMPANION = String.raw`mit\s+(?!(?:(?:den|deutschen|englischen)\s+)?${RESOURCES.source}\b)${PERSON_SPAN}\bstatt`;
// In a teaching assignment the agent precedes the final participle. It
// may be on another row, beyond an adverbial or missing from the PDF.
const GERMAN_PASSIVE = String.raw`(?:(?:wird|werden|wurde|wurden)\s+${ADJUNCT}(?:von|durch)|finde[tn]\s+${ADJUNCT}(?:unter\s+(?:der\s+)?Leitung\s+von|${COMPANION}))`;
const GERMAN_ATTRIBUTION = String.raw`(?:(?:das|die|der)\s+)?(?:${DELIVERY_SUBJECT.source}|Studierenden?)\s+(?:${GERMAN_TEACHING_VERB.source}|${GERMAN_PASSIVE})\b`;
// The predicate may be separated from its subject by another heading.
// Require a teaching participle so that "Von Datenmodellen ..." survives.
const PASSIVE_AGENT = String.raw`(?:von|durch)\s+(?<passive>${PERSON_SPAN})\s+(?:gehalten|geleitet|betreut|unterrichtet|veranstaltet|durchgeführt|angeboten)\b`;
const PASSIVE_TAIL = String.raw`(?:^|(?<=[.!?]\s))${PASSIVE_AGENT}`;
// Bind the introductory subject to the same verbs with or without a
// page break. An explicit medium or activity can qualify the verb.
const ACTIVE_MEDIUM = String.raw`(?:teaches|unterrichtet)\s+(?:in|auf)\s+\p{L}+`;
const ACTIVE_DELIVERY = String.raw`(?:${GERMAN_TEACHING_VERB.source}|teaches|delivers|leads|supervises)\s+${ADJUNCT}(?=${DELIVERY_SUBJECT.source}\b)|(?:führt|führen)\s+${ADJUNCT}${DELIVERY_SUBJECT.source}\s+durch\b`;
// Either side of a role assignment can contain the person. Redact from
// the subject boundary even when the subject itself wraps across rows.
// A pair's value is a possible subject in its own right. Search from
// its left edge too, before either the pair or its parent is projected.
const SUBJECT_START = String.raw`(?:^|(?<=[.!?]\s)|(?<=[:：;])\s*)`;
const PREDICATE_SEPARATOR = String.raw`(?:\s+|\s*[:：;]\s*)`;
function staffPredicate(stop = "") {
  return String.raw`${SUBJECT_START}(?!(?:(?:the|this)\s+)?(?:module|course|class|lecture)\s+teaches\b|(?:the|these|no|some|all|our|any)\s+(?:\p{L}+\s+)?lectures\b)(?<agent>${PERSON_SPAN})${stop}${PREDICATE_SEPARATOR}(?:${ACTIVE_MEDIUM}|${ACTIVE_DELIVERY}|(?:is|are)\s+(?:${PREDICATE_ROLE}|teaching\b)|(?:ist|sind)\s+(?:(?:der|die|das)\s+)?${GERMAN_INLINE_STAFF_LABEL}\b|teaches\b|(?:will|shall|can)\s+teach\b|lectures\s+(?:on|in)\b)`;
}
const STAFF_PREDICATE = staffPredicate();
// Apply the same role and predicate grammar to intact rows and to the
// attribution scan across columns, headings and physical page breaks.
const STAFF_CLAUSE = String.raw`${STAFF_PREDICATE}|${PASSIVE_TAIL}|(?<!\w)(?:${ROLE_ASSIGNMENT}|${STAFF_ATTRIBUTION}|${GERMAN_ATTRIBUTION})`;
const NOMINAL_ATTRIBUTION = String.raw`(?:^|(?<=[.!?]\s))(?:(?:the|die|das|der)\s+)?${DELIVERY_SUBJECT.source}\s+(?:by|von)\b`;
const EMBEDDED_ROLE = String.raw`(?:\(\s*|(?<=[:：;|\p{Dash}])\s*)${STAFF_LABEL}(?=\s)`;
const STAFF_FIELD = new RegExp(String.raw`^${STAFF_LABEL}\s*[:：]?$`, "iu");
const RESPONSIBLE_LECTURER_HEADING = /^Responsible\s+lecturer\s*:?$/i;
const GERMAN_LANGUAGE_HEADING =
  /^(?:Unterrichts|Lehr)sprache(?:\s*:\s*|\s*$|\s+(?=Deutsch\b|Englisch\b|GER\b|ENG\b))/i;
const GERMAN_TEACHING_METHODS = /^Lehr-\s+und\s+Lernformen(?=$|[\s:])\s*:?\s*/i;
const TEACHING_HEADING =
  /^(?:Teaching and(?: learning methods)?|Forms of teaching|Lehr- und Lernformen)$/i;
const GERMAN_CONTENTS_AND_OUTCOMES =
  /^Inhalte\s+und\s+Qualifikationsziele(?=$|[\s:])\s*:?\s*/i;
const GERMAN_CREDITS =
  /^Leistungspunkte(?:\s+und\s+Noten)?(?=$|[\s:])\s*:?\s*/i;
const GERMAN_FREQUENCY = /^Häufigkeit\s+des\s+Moduls(?=$|[\s:])\s*:?\s*/i;
const PERIOD_HEADING =
  /^(?:Frequency of the|Module\s+frequency|Häufigkeit\s+des\s+Moduls)$/i;
const ACADEMIC_HEADING =
  /^(?:Contents?|Qualification\b|Inhalte\b|Qualifikationsziele)/i;
const PERIOD_QUALIFIER =
  /^(?:except|unless|but\s+only|außer|ausgenommen|jedoch\s+nur)\b/iu;
const MODULE_ACTION =
  /(?:The module (?:covers|includes|introduces)|Das Modul (?:vermittelt|behandelt|umfasst))/;
const ACADEMIC_SUBJECT = new RegExp(
  String.raw`(?:(?:the\s+)?students?|(?:die\s+)?Studierende[nr]?|${MODULE_ACTION.source.replaceAll(" ", String.raw`\s+`)})\b`,
  "i",
);
const CONDITIONAL_OUTCOME = new RegExp(
  String.raw`,\s+${ACADEMIC_SUBJECT.source}`,
  "i",
);
const NEXT_TOPIC = new RegExp(String.raw`\n${ACADEMIC_SUBJECT.source}`, "i");

// Date punctuation cannot end a sentence. Only a separate calendar
// clause can be withheld: the subject of an exercise keeps its condition
// even when the subject and condition occupy different physical pages.
function calendarRanges(reading: string) {
  // A list or range can supply the month and year just once. A day
  // followed by another day in the same clause is still an ordinal.
  const day = /(?:0?[1-9]|[12]\d|3[01])\./;
  const boundaries = new RegExp(
    String.raw`\b${day.source}(?:\s*(?:\p{L}+\.?|\d{1,2}\.)\s*\d{4}\b|\s*\p{L}+(?=[.!?])|(?=[^.!?]*\b${day.source}))|[.!?](?=\s|$)|$`,
    "gu",
  );
  const ranges: { start: number; end: number }[] = [];
  let start = 0;
  for (const boundary of reading.matchAll(boundaries)) {
    if (boundary[0].length > 1) continue;
    const end = boundary.index + boundary[0].length;
    const clause = reading.slice(start, end);
    if (PERIOD_QUALIFIER.test(clause) && !CONDITIONAL_OUTCOME.test(clause)) {
      const topic = clause.search(NEXT_TOPIC);
      ranges.push({ start, end: topic >= 0 ? start + topic : end });
    }
    start = end;
    while (start < reading.length && /\s/u.test(reading.charAt(start))) start++;
  }
  return ranges;
}

const LANGUAGE_QUALIFIER =
  /\b(?:not|never|if|when|unless|except|depending\s+on|subject\s+to|(?:upon|on)\s+request|nicht|kein(?:e|en|er|es|em)?|weder|je\s+nach|nach\s+Bedarf|auf\s+(?:Anfrage|Wunsch)|falls|sofern|wenn|vorausgesetzt|abhängig\s+von)\b/i;
const LANGUAGE_DECLARATION =
  /\b(?:(?:the|die)\s+)?(?:language\s+of\s+instruction|teaching\s+language|Unterrichtssprache|Lehrsprache)\b/i;
const LANGUAGE_START = new RegExp(
  String.raw`${LANGUAGE_DECLARATION.source}|^Language(?=\s*:)`,
  "gim",
);
const LANGUAGE_CONDITION = new RegExp(
  String.raw`^(?:(?:only|nur)\s+)?(?:${LANGUAGE_QUALIFIER.source}|otherwise\b|alternatively\b|instead\b|sonst\b|andernfalls\b|alternativ\b)`,
  "im",
);
// In a two-column row the second half of the heading can precede the
// language in the value column, even when the verb falls outside the page.
const LANGUAGE_PREFIX = new RegExp(
  String.raw`^(?:\s*:\s*|(?:\s+(?:for|of)\s+(?:the\s+)?${TEACHING_ACTIVITY.source}(?:\s+and\s+${TEACHING_ACTIVITY.source})?)?(?:\s+(?:ist|is|(?:may|can)\s+be)\s+(?:learning methods\s+)?|\nlearning methods\s+))`,
  "i",
);
const LANGUAGE_TOKEN = /(?:Deutsch|Englisch|English|German|GER|ENG)\b/;
const LANGUAGE_SEPARATOR = /(?:[,/]|\b(?:und|oder|and|or)\b)/i;
const OPEN_LIST = new RegExp(`${LANGUAGE_SEPARATOR.source}$`, "i");
const LIST_CONTINUATION = new RegExp(`^${LANGUAGE_SEPARATOR.source}`, "i");
const LANGUAGE_LIST = String.raw`${LANGUAGE_TOKEN.source}(?:\s*${LANGUAGE_SEPARATOR.source}\s*${LANGUAGE_TOKEN.source})*`;
const POSSIBLE_LANGUAGE_LIST = new RegExp(
  String.raw`^\p{L}+(?:\s*${LANGUAGE_SEPARATOR.source}\s*\p{L}+)*\.?$`,
  "iu",
);
const LANGUAGE_VALUE = new RegExp(`^${LANGUAGE_LIST}`, "i");
// This certifies only the current row. A following line may still be staff.
const GUARDED_LANGUAGE_FIELD = new RegExp(
  String.raw`^(?:(?:Language|${LANGUAGE_DECLARATION.source})\s*:\s*|${LANGUAGE_DECLARATION.source}\s+(?:ist|is)\s+)${LANGUAGE_LIST}\.?$`,
  "i",
);
// A condition inside a private list must also be self-contained. In
// particular "if requested by ..." cannot vouch for a following name.
const GUARDED_CONDITION = new RegExp(
  String.raw`^(?:(?:only )?if (?:requested|(?:enough|\d+) (?:participants|students) (?:agree|speak ${LANGUAGE_TOKEN.source}))|(?:nur )?wenn genügend (?:Teilnehmende ${LANGUAGE_TOKEN.source} sprechen|Anfragen vorliegen))\.$`,
  "i",
);

// Capitalised German nouns inside staff lists are indistinguishable from
// names by shape alone. Require a complete phrase of known academic terms.
const TOPIC =
  /(?:Entwurfsmuster|Testverfahren|Datenmodelle|Algorithmen|Datenstrukturen)/;
const ACTIVITY_CONDITION = new RegExp(
  String.raw`,\s+(?:(?:the|die|das)\s+)?${ACTIVITY.source}\b`,
  "i",
);
const ACADEMIC_TOPICS = new RegExp(
  String.raw`^${TOPIC.source}(?:, ${TOPIC.source})* und ${TOPIC.source}\.$`,
);
const PRACTICAL_WORK = new RegExp(
  String.raw`^Im Praktikum werden ${TOPIC.source} (?:geprüft|getestet|analysiert|entwickelt)\.$`,
);

// Within a staff block even a complete sentence about the module can name
// its teacher. Account for the whole predicate, object and optional method.
const STUDY_OBJECT = `(?:${TOPIC.source}|Modelle|Ergebnisse|Kompetenzen|data (?:structures|models)|algorithms|design patterns|models|results|skills)`;
const STUDY_ACTION =
  /(?:entwerfen|testen|prüfen|validieren|analysieren|entwickeln|design|test|validate|analyse|develop|study)/;
const STUDENT_WORK = new RegExp(
  `^(?:(?:Die )?Studierenden?|(?:The )?Students) (?:${STUDY_ACTION.source}(?: (?:und|and) ${STUDY_ACTION.source})? (?:(?:die|the) )?${STUDY_OBJECT}|lernen durch ${ACTIVITY.source}|learn by (?:doing|practising|experimenting))\\.$`,
  "i",
);
const MODULE_TOPIC = new RegExp(
  `^(?:(?:Thema|Topic): |(?:Unterricht|Vorlesung|Übungen) über |${MODULE_ACTION.source} )${STUDY_OBJECT}(?: durch ${ACTIVITY.source})?\\.$`,
  "i",
);
// A year can qualify an exercise inside a guarded block. A free-form
// "from" complement cannot: it may be the name of the contributor.
const DATED_WORK = new RegExp(
  String.raw`^(?:(?:(?:Die )?Studierenden?|(?:The )?Students) ${STUDY_ACTION.source}|${MODULE_ACTION.source}) (?:${STUDY_OBJECT}|data|Daten) (?:from|von|aus dem Jahr) \d{4}\.$`,
  "i",
);
const GERMAN_NOTICE =
  /^(?:Only\s)?the\sGerman\s(?:text|version)(?:\sof\s(?:this|the)\s(?:module\s)?description(?:\sas\spart\sof\sthe\sstudy\sregulations)?)?(?:\salone)?\s(?:takes\sprecedence|is\slegally\sbinding)\.$/i;

const OUTCOME = new RegExp(
  `^(?:${STUDY_OBJECT} ${STUDY_ACTION.source}|Analyse von ${STUDY_OBJECT})\\.$`,
  "i",
);
const OFFERING =
  /^The module is offered (?:every|each) (?:(?:winter|summer) )?(?:semester|term)\.$/i;
const STUDENT_OUTCOME =
  /^Students (?:(?:can|are able to) (?:compare|design|evaluate|implement|test)|acquire) (?:[a-z]+ )+[a-z]+\.(?:\nobjectives They can (?:justify|evaluate|explain) (?:[a-z]+ )+[a-z]+\.)?$/;
// The parser also recognizes headings nested in staff lists. A structural
// reset requires a complete, independently verifiable academic field. In
// particular, neither teaching nor frequency labels prove a boundary.
function endsStaffSection(heading: string, lines: readonly string[]) {
  const [value] = lines;
  if (/^Frequency of the$/i.test(heading))
    return (
      !!value &&
      OFFERING.test(value) &&
      lines.length === 2 &&
      lines[1] === "module"
    );
  if (/^Qualification(?: (?:goals|objectives|objec-))?$/i.test(heading)) {
    const text = lines.join("\n").replace(/\ntives and /, " and ");
    return (
      STUDENT_OUTCOME.test(text) && !/\b(?:by|from|with|von)\b/i.test(text)
    );
  }
  if (!value || lines.length !== 1) return false;
  if (
    /^Contents?$/i.test(heading) &&
    /^An? (?:[a-z]+ ){0,3}(?:experiment|project|exercise|seminar|laboratory)\.$/.test(
      value,
    )
  )
    return true;
  if (/^Modulnummer$/i.test(heading))
    return /^(?=.*\d)[A-Z0-9][A-Z0-9.-]*$/i.test(value);
  if (
    /^(?:Leistungspunkte(?: und Noten)?|Credit(?:s| points) and(?: grades)?)$/i.test(
      heading,
    )
  )
    return /^(?:(?:Klausurdauer: \d+ Minuten\. )?Das Modul ergibt )?\d+(?:[.,]\d+)? (?:Leistungspunkte|credit points|ECTS|CP)(?: can be earned(?: through the module)?)?\.?$/i.test(
      value,
    );
  if (/^(?:Arbeitsaufwand|Workload)$/i.test(heading))
    return /^\d+ (?:Stunden|hours)\.?$/i.test(value);
  return (
    /^(?:Inhalte(?: und Qualifikationsziele)?|Qualifikationsziele|Contents?)$/i.test(
      heading,
    ) &&
    (STUDENT_WORK.test(value) ||
      MODULE_TOPIC.test(value) ||
      OUTCOME.test(value))
  );
}

const TEACHING_STATEMENT = new RegExp(
  String.raw`^(?:The module (?:comprises|includes) \d+ SWS ${TEACHING_ACTIVITY.source}\. )?(?:and learning )?${LANGUAGE_DECLARATION.source}(?: (?:of|for) (?:the )?${TEACHING_ACTIVITY.source}(?: and ${TEACHING_ACTIVITY.source})*)?(?: (?:is|may be)(?:\nlearning methods)?|\nlearning methods) ${LANGUAGE_LIST}\.$`,
  "iu",
);

const ENGLISH_CODE_HEADING = /^Module\s+(?:number|code)\s*:?$/i;
const CODE_HEADING = /^(?:Modulnummer|Module\s+(?:number|code))\s*:?$/i;
const INLINE_CODE = /^Module\s+(?:number|code)(?:\s*[:：]\s*|\s+)(.+)$/i;
// A new identification, credit or period row ends an earlier prose section.
// Use a capture of the original prefix, never a reconstructed citation.
const BEFORE_IDENTITY =
  /^((?:(?!(?:Module[ \t]+(?:number|code)(?=[ \t:：])|(?:Credit points(?: and grades)?|ECTS|Semester|Frequency)[ \t]*[:：]))[^\n]+(?:\n|$))*)/i;

const ENGLISH_TITLE_HEADING = /^Module\s+name\s*:?$/i;
// When an attribution crosses the title cell, title case alone cannot
// distinguish a person from a course. Require a complete academic noun
// phrase, including its head, before checking the next subject separately.
const INLINE_TITLE = /^Module\s+name\s*[:：]\s*(.+)$/i;
const ACADEMIC_TITLE_VALUE = new RegExp(
  String.raw`^(?:(?-i:\p{Lu}\p{Ll}+(?:al|ic|ed|ive|ary|ory|ent|ant))\s+)+(?:${STUDY_OBJECT}|systems?)$`,
  "iu",
);
const TERM = /(?:Winter|Summer)(?: semester)?/i;
const TERM_VALUE = new RegExp(`^${TERM.source}$`, "i");
const CREDIT_CELL = /(?:Credit points|ECTS):\s*\d+(?:[.,]\d+)?/i;
const COMPLETE_CREDIT_CELL = new RegExp(`^${CREDIT_CELL.source}$`, "i");
const TITLE_HEADING = /^(?:Modulname|Module\s+name)\s*:?$/i;
const ACADEMIC_MODULE_TITLE =
  /^(?:\p{Lu}\p{Ll}+modul|(?:\p{Lu}\p{Ll}+(?:es|er|e) )?Modul)(?: [IVX]+)?$/u;

// Label and value may be represented by a pair or by a heading and
// its first row. Both layouts need exactly the same lexical evidence.
function academicTitleCell(line: string, heading?: string) {
  const title =
    INLINE_TITLE.exec(line)?.[1] ??
    (heading && TITLE_HEADING.test(heading) ? line : undefined);
  return (
    !!title &&
    (ACADEMIC_MODULE_TITLE.test(title) || ACADEMIC_TITLE_VALUE.test(title))
  );
}

// After one independently verified field, an adjacent different heading
// can still introduce a private continuation. Require the complete value
// of the new field, including every row. Language labels alone never reset.
function independentFollowUp(
  heading: string,
  lines: readonly string[],
  previousHeading: string | null,
) {
  const [first] = lines;
  if (!first) return false;
  if (/^Frequency of the$/i.test(heading))
    return (
      lines.length === 2 &&
      lines[1] === "module" &&
      OFFERING.test(scrubPiiText(first).text)
    );
  if (TEACHING_HEADING.test(heading))
    return (
      TEACHING_STATEMENT.test(lines.join("\n")) ||
      lines.every(
        (line) =>
          line.match(ACTIVITY)?.[0] === line ||
          GUARDED_LANGUAGE_FIELD.test(line) ||
          TEACHING_STATEMENT.test(line) ||
          /^The module (?:includes|requires) (?:[a-z-]+ ){0,3}(?:work|exercises|practice)\.$/.test(
            line,
          ),
      )
    );
  if (/^Contents?$/i.test(heading))
    return lines.every(
      (line) =>
        endsStaffSection(heading, [line]) ||
        // An enumerated syllabus or a sentence about its organization.
        // Free prose and arbitrary capitalized words are not a boundary.
        /^(?:[A-Z][a-z-]+(?: [a-z-]+)*, (?:[a-z-]+,? )+and (?:[a-z-]+ )*[a-z-]+|(?:The module (?:includes|covers|introduces)|Contents of the module include) (?:[a-z-]+,? )*[a-z-]+|contents are (?:arranged|organized|grouped) by [a-z-]+)\.$/.test(
          line,
        ),
    );
  if (lines.length !== 1) return false;
  if (
    /^Voraussetzungen für die (?:Teilnahme|Vergabe von Leistungspunkten)$/i.test(
      heading,
    )
  )
    return /^(?:\p{Lu}\p{Ll}+(?:ik|wissenschaften?)|Klausur|Praktikum)$/u.test(
      first,
    );
  if (/^Verwendbarkeit$/i.test(heading))
    return /^(?:Wahl)?Pflichtbereich$/i.test(first);
  if (/^Dauer des Moduls$/i.test(heading))
    return /^(?:Ein|Zwei|\d+) Semester\.?$/i.test(first);
  if (
    /^Modulnummer$/i.test(previousHeading ?? "") &&
    /^Modulname$/i.test(heading)
  )
    // A module code does not authenticate arbitrary title text. Within
    // a staff list require the whole value to denote an academic module.
    return ACADEMIC_MODULE_TITLE.test(first);
  if (PERIOD_HEADING.test(heading))
    return (
      OFFERING.test(first) ||
      /^(?:(?:Winter|Summer) semester|(?:Das Modul wird )?(?:jedes |im )?(?:Winter|Sommer)semester(?: angeboten)?)\.?$/i.test(
        first,
      )
    );
  return false;
}

const LANGUAGE_REQUEST = new RegExp(
  String.raw`^${LANGUAGE_TOKEN.source} (?:auf (?:Anfrage|Wunsch)|(?:on|upon) request)\.$`,
  "i",
);

// The same local vocabulary can raise a doubt in prose. Only a dedicated
// field can use it to establish a further language.
let languageNames: Map<string, string> | undefined;
function localizedLanguages() {
  if (!languageNames) {
    languageNames = new Map<string, string>();
    const letters = "abcdefghijklmnopqrstuvwxyz";
    for (const locale of ["en", "de"]) {
      const names = new Intl.DisplayNames(locale, {
        type: "language",
        fallback: "none",
      });
      for (const first of letters) {
        for (const last of letters) {
          const name = names.of(first + last);
          if (name) languageNames.set(name.toLowerCase(), first + last);
        }
      }
    }
  }
  return languageNames;
}

function dedicatedLanguage(value: string) {
  const word = /^(\p{L}+)\.?$/u.exec(value)?.[1];
  if (word && localizedLanguages().has(word.toLowerCase())) return word;
}

const MODAL = /(?:will|would|may|might|can|could)/;
const PASSIVE_USE = String.raw`(?:is|${MODAL.source}\s+(?:also\s+)?be)\s+(?:also\s+)?used`;
const GUARDED_SUBSTITUTION = new RegExp(
  String.raw`^(\p{L}+)\s+${PASSIVE_USE}\s+(?:on|upon) request\.$`,
  "iu",
);

// Inside a staff list, require the entire substitute clause to be accounted
// for, including a known language as its subject.
function guardedSubstitution(line: string) {
  const subject = GUARDED_SUBSTITUTION.exec(line)?.[1];
  return !!subject && !!dedicatedLanguage(subject);
}

function mentionsLanguage(text: string) {
  if (/\b(?:GER|ENG)\b/i.test(text)) return true;
  const names = localizedLanguages();
  const words = text.toLowerCase().match(/[\p{L}\p{M}-]+/gu) ?? [];
  return words.some(
    (word, i) =>
      names.has(word) || (i > 0 && names.has(`${words[i - 1]} ${word}`)),
  );
}

// In an explicit example the last dotted token can still be an abbreviation,
// irrespective of its length. Distinguish an independent subject and predicate
// about examples from an introduction to the following declaration.
const EXAMPLE_MARKER =
  /\b(?:examples?|illustrations?|the following|Beispiele?)\b/i;
const EXAMPLE_ACTIVITY =
  /^(?:the )?(?:examples?|illustrations?) (?:uses?|shows?|includes?) (?:an?|the) \p{L}+$/iu;
const ACTIVITY_LIST = new RegExp(
  String.raw`^(?:the )?${ACTIVITY.source} (?:uses?|includes?) \p{L}+(?:, \p{L}+)+$`,
  "iu",
);
function endsInAbbreviation(text: string) {
  if (
    /(?:^|[^\p{L}])(?:\p{L}\.\s*\p{L}|bspw|min|etc|ex|vgl|zB)\.$/iu.test(text)
  )
    return true;
  if (!text.endsWith(".")) return false;
  // Walk back over successive dotted words to the clause introducing
  // them. A complete intervening sentence breaks the chain.
  const clauses = text.slice(0, -1).split(/[!?]/).at(-1)?.split(".") ?? [];
  let clause = clauses.pop()?.trim() ?? "";
  while (clauses.length && /^\p{L}+$/u.test(clause))
    clause = clauses.pop()?.trim() ?? "";
  const word = /(?<!\p{L})\p{L}+$/u.exec(clause);
  if (!word || EXAMPLE_ACTIVITY.test(clause)) return false;
  const intro = clause.slice(0, word.index).trimEnd();
  if (EXAMPLE_MARKER.test(intro)) return true;
  return (
    /^\p{L}{1,5}\.$/u.test(text) ||
    (/[,;:\p{Dash}]$/u.test(intro) && !ACTIVITY_LIST.test(clause))
  );
}
function openLead(before: string) {
  const tail = before.trimEnd();
  const lead = LANGUAGE_CONDITION.exec(before);
  // A measured duration can close a separate activity on the preceding row.
  if (!lead && /\d\s*min\.\n$/i.test(before)) return;
  if (endsInAbbreviation(tail)) return 0;
  if (lead && !/[.!?]$/.test(tail)) return lead.index;
}

// A label inside a sentence can be part of a question, example or condition.
// Require a real boundary before it, preserving the whole lead-in otherwise.
function startsStatement(
  heading: string | null,
  before: string,
  labelled: boolean,
) {
  if (!before.trim() || /[.!?]\s+$/.test(before)) return true;
  if (/(?:^|\n)Module (?:number|code|name):[^\n]+\n$/i.test(before))
    return true;
  // An inline key-value row can follow the value of the previous PDF field.
  // Require an isolated numeric row, not an unfinished prose introduction.
  if (
    labelled &&
    heading &&
    (GERMAN_CREDITS.test(heading) ||
      /^(?:Credits and grades|Credit points\b)/i.test(heading)) &&
    /^\d+(?:[.,]\d+)?(?: +\p{L}+){0,2}\n$/u.test(before) &&
    !LANGUAGE_QUALIFIER.test(before)
  )
    return true;
  // The left column wraps "Forms of teaching and learning".
  return (
    /^Forms of teaching$/i.test(heading ?? "") &&
    /(?:^|[.!?]\s+)and learning\s+$/i.test(before)
  );
}

// The predicate can establish an alternative even when neither the subject
// nor the target is a known language. Require a complete independent mode
// change before discounting a switch in the same teaching block.
const DELIVERY_CHANGE =
  /^(?:it|(?:the )?(?:lab|course|instruction|teaching)) (?:switches|changes) to (?:online|distance|in-person) (?:delivery|learning|teaching)(?: (?:if|when) (?:enroll?ment|attendance) is (?:low|high))?\.$/i;
const LANGUAGE_SWITCH =
  /\b(?:(?:replac|substitut)(?:e[sd]?|ing)|umgestellt|ersetzt)\b/i;
const TEACHING_MEDIUM =
  /\b(?:language|medium)\s+of\s+(?:teaching|instruction|delivery)\b/i;
const DELIVERY_CONDITION = new RegExp(
  String.raw`${LANGUAGE_QUALIFIER.source}|\b(?:bei\s+Bedarf|as\s+(?:needed|required|necessary))\b`,
  "i",
);

// Exclude only the scheduling phrase. Another prepositional phrase in
// the same sentence may still introduce a medium outside the vocabulary.
const VENUE_OR_MODE =
  /\b(?:(?:in|im)\s+(?:the\s+(?:lab|laboratory|lecture hall)|(?:the\s+)?(?:building|room|hall|lecture hall|Raum|Hörsaal)\s+[A-Z]*\d+[A-Z]*)|im\s+Online-?format)(?=\s|[.,;!?]|$)/gi;
const SCHEDULED_ACTIVITY = new RegExp(
  String.raw`^[^.!?]+,\s+(?:the\s+)?${DELIVERY_SUBJECT.source}(?:\s+sessions?)?\s+(?:takes?\s+place|(?:is|are)\s+held)\s+(?:in|on)\s+[^.!?]+\.?$`,
  "iu",
);
const months = new Set<string>();
for (const locale of ["en", "de"]) {
  const format = new Intl.DateTimeFormat(locale, {
    month: "long",
    timeZone: "UTC",
  });
  for (let month = 0; month < 12; month++)
    months.add(format.format(Date.UTC(2000, month)).toLowerCase());
}

function possibleMedium(sentence: string) {
  const text = sentence
    .replace(VENUE_OR_MODE, "")
    .replace(/\bauf\s+(?:Anfrage|Wunsch)\b/gi, "");
  for (const [, word] of text.matchAll(/\b(?:in|im|auf)\s+(\p{L}+)/giu)) {
    if (word && !months.has(word.toLowerCase())) return true;
  }
  return false;
}

function conditionalMedium(sentence: string) {
  return (
    DELIVERY_SUBJECT.test(sentence) &&
    DELIVERY_CONDITION.test(sentence) &&
    possibleMedium(sentence)
  );
}

function specifiesTeachingMedium(text: string) {
  // Word order varies, particularly with fronted conditions and passives.
  return text.split(/[.!?]/).some((sentence) => {
    if (LANGUAGE_SWITCH.test(sentence) || TEACHING_MEDIUM.test(sentence))
      return true;
    return (
      (/\b(?:switch(?:es|ed|ing)?|chang(?:e[sd]?|ing))\b/i.test(sentence) &&
        /\b(?:to|into|from)\b/i.test(sentence)) ||
      (/\b(?:teach(?:es|ing)?|taught|conducted|delivered|held|offered)\b/i.test(
        sentence,
      ) &&
        possibleMedium(sentence)) ||
      (/\b(?:wechsel[tn]?|Unterricht|unterrichtet|gelehrt|gehalten|angeboten)\b/i.test(
        sentence,
      ) &&
        (/\bzu\b/i.test(sentence) || possibleMedium(sentence)))
    );
  });
}
const SUBSTITUTE_USE = new RegExp(
  String.raw`(?:^|[.!?]\s+)((?:[\p{L}\p{M}’'-]+\s+){1,3})(?:${PASSIVE_USE}|(?:wird|kann)\s+[^.!?]*?verwendet)\b`,
  "giu",
);

// A time adjunct can precede either the negation or the verb. Restrict
// the noun after a negated medium to teaching activities, so that e.g.
// the absence of English materials does not qualify the declaration.
const TEMPORAL_LEAD =
  /^(?:in|im|during|for|this|on)\s+(?:the\s+)?(?:winter|summer|spring|autumn|fall|Sommer)(?:\s*(?:semester|term))?,?\s+/i;
const NEGATED_MEDIUM = new RegExp(
  String.raw`^(?:no|kein(?:e|en|er|es|em)?)\s+(\p{L}+)(?:\s+${DELIVERY_SUBJECT.source})?(?=\s+(?:in|im|during|for|this|on)\b|[.!?]?$)`,
  "iu",
);
// A closed alternative can survive inside a guarded teaching section.
// Only this anchored form may release a full row, never its continuation.
const MEDIUM_STATUS =
  /(?:optional|möglich|possible|ausgeschlossen|excluded|unavailable|(?:eine|an) Alternative)/;
const MEDIUM_ADVERB = /(?:auch|ebenfalls|also|alternativ)/;
const MEDIUM_PREDICATE = String.raw`(?:entfällt|(?:(?:ist|is)\s+)?(?:${MEDIUM_ADVERB.source}\s+)?${MEDIUM_STATUS.source}|(?:als|as an) Alternative)`;
const ALTERNATIVE_MEDIUM = new RegExp(
  String.raw`^(?:${MEDIUM_ADVERB.source}\s+)?(\p{L}+)\s+${MEDIUM_PREDICATE}\b`,
  "iu",
);
const CLOSED_ALTERNATIVE = new RegExp(
  String.raw`^${LANGUAGE_TOKEN.source} ${MEDIUM_PREDICATE}\.$`,
  "iu",
);
// A schedule can state the teaching medium directly. Match a language,
// never a room, date or reference to course materials.
// A PDF can clip the end of a schedule. A competing medium already
// attached to the activity calls for review even if the verb is incomplete.
const SCHEDULED_ACTIVITY_VERB =
  /\b(?:finde[tn]|takes?\s+place|is|are|ist|sind)\b/i;
// A determiner or modifier can introduce the second noun of a shared
// subject. A previous activity with its own predicate cannot do so.
const JOINT_SUBJECT = new RegExp(
  String.raw`^(?:,\s*|\s+(?:and|und|sowie|as\s+well\s+as|together\s+with|zusammen\s+mit)\s+)(?:(?!${SCHEDULED_ACTIVITY_VERB.source})[\p{L}\p{M}-]+\s+){0,3}$`,
  "iu",
);
// Bind each medium to its own activity or resource. A new activity
// (including a resumed teaching verb) ends the scope of the resource.
const MEDIUM_CONTEXT = new RegExp(
  String.raw`(?<!\p{L})((?:${DELIVERY_SUBJECT.source}\s+)?${RESOURCES.source})(?!\p{L})(?:\s+(?:for|für|zum)\s+(?:(?:the|die|den|das)\s+)?${DELIVERY_SUBJECT.source})?|${DELIVERY_SUBJECT.source}|\b(?:finde[tn]|takes?\s+place|taught|conducted|delivered|held|unterrichtet|gelehrt)\b`,
  "giu",
);
// Inspect every prepositional phrase and every member of its list. Time
// and venue adjuncts may occur on either side of the actual medium.
const SCHEDULED_MEDIUM = new RegExp(
  String.raw`\b(?:auf|in)\s+(\p{L}+(?:\s*${LANGUAGE_SEPARATOR.source}\s*(?!(?:auf|in)\b)\p{L}+)*)(?:\s+(Sprache))?(?![\p{L}\p{M}-]|\s+${RESOURCES.source}\b)`,
  "giu",
);

function sameMedium(medium: string, declared?: string) {
  if (!declared) return false;
  const left = medium.toLowerCase(),
    right = declared.toLowerCase();
  if (left === right) return true;
  const names = localizedLanguages();
  return names.has(left) && names.get(left) === names.get(right);
}

function teachingAlternative(rest: string, declared?: string) {
  if (DELIVERY_CHANGE.test(rest)) return false;
  if (/^(?:or|oder)\b/i.test(rest)) return true;
  // An optional exercise or a reference to English materials does not
  // change the medium. Require the language itself as the subject.
  const clause = rest.replace(TEMPORAL_LEAD, "");
  if (DELIVERY_SUBJECT.test(clause) && SCHEDULED_ACTIVITY_VERB.test(clause)) {
    const subjects = clause.matchAll(MEDIUM_CONTEXT);
    let next = subjects.next();
    let resource = false;
    let adjunct = false;
    let teachingList = false;
    let previousEnd = 0;
    for (const phrase of clause.matchAll(SCHEDULED_MEDIUM)) {
      while (!next.done && next.value.index < phrase.index) {
        const prefix = clause.slice(0, next.value.index);
        // A joint subject shares its medium. A prepositional resource
        // adjunct owns only its immediate complement, never a later one.
        // Carry the shared subject from noun to noun. A separate
        // predicate breaks the enumeration, however many resources follow.
        const material = !!next.value[1];
        teachingList =
          !material ||
          (teachingList && JOINT_SUBJECT.test(prefix.slice(previousEnd)));
        previousEnd = next.value.index + next.value[0].length;
        resource = material && !teachingList;
        adjunct =
          resource &&
          /\b(?:with|using|mit|trotz)\s+(?:\p{L}+\s+){0,2}$/iu.test(prefix);
        if (
          adjunct &&
          (/\b(?:deutsch|englisch|französisch)(?:en|er|em|e)?\s+$/iu.test(
            prefix,
          ) ||
            !/^\s*$/.test(
              clause.slice(
                next.value.index + next.value[0].length,
                phrase.index,
              ),
            ))
        )
          resource = false;
        next = subjects.next();
      }
      if (resource) {
        if (adjunct) resource = false;
        continue;
      }
      const [, list, adjective] = phrase;
      for (const item of list?.split(LANGUAGE_SEPARATOR) ?? []) {
        const medium = adjective
          ? item.trim().replace(/er$/i, "")
          : item.trim();
        if (mentionsLanguage(medium) && !sameMedium(medium, declared))
          return true;
      }
    }
  }
  const subject =
    NEGATED_MEDIUM.exec(clause)?.[1] ??
    /^entfällt\s+(\p{L}+)[.!?]?$/iu.exec(clause)?.[1] ??
    /^(?:optional|bei Bedarf)(?: auch)?\s+(\p{L}+)[.!?]?$/iu.exec(
      clause,
    )?.[1] ??
    ALTERNATIVE_MEDIUM.exec(clause)?.[1];
  if (subject && mentionsLanguage(subject)) return true;
  if (conditionalMedium(rest) || specifiesTeachingMedium(rest)) return true;
  // Only the subject needs a case check. A multiword activity such as
  // "The lab will be used ..." is independent of the language declaration.
  for (const [, subject] of rest.matchAll(SUBSTITUTE_USE)) {
    if (subject && !/\s\p{Ll}/u.test(subject)) return true;
  }
  // Resolve an explicit alternative even in a sentence of its own.
  const alternative =
    /\b(?:it|sie)\s+(?:switches|changes|wechselt|(?:may|can)\s+(?:also\s+)?be|is|ist)\b/i;
  const qualified = LANGUAGE_QUALIFIER.test(rest);
  if (alternative.test(rest) && qualified) return true;
  if (LANGUAGE_CONDITION.exec(rest)?.index === 0) {
    // Both clauses matter. A language modifying "materials" alone does
    // not make an independent lab condition a teaching alternative.
    return (
      !(
        ACTIVITY_CONDITION.test(rest) ||
        (SCHEDULED_ACTIVITY.test(rest) && !possibleMedium(rest))
      ) || mentionsLanguage(rest.replace(/\p{L}+(?=\s+materials\b)/giu, ""))
    );
  }
  return (
    mentionsLanguage(rest) &&
    (alternative.test(rest) ||
      qualified ||
      /\b(?:used|taught|instead|wechselt|unterrichtet|verwendet|stattdessen)\b/i.test(
        rest,
      ))
  );
}

// Keep each relevant sentence at its own offsets, even on one page.
function alternativeRanges(
  text: string,
  base = 0,
  dedicated = false,
  declared?: string,
) {
  // Keep ordinals, abbreviated weekdays and clock suffixes inside
  // the schedule. Cite the original punctuation, including internal dots.
  const sentences = new RegExp(
    String.raw`\S.*?(?:(?:[!?]|(?!${SCHEDULE_DOT.source})\.)(?=\s|$)|$)`,
    "gisu",
  );
  return Array.from(text.matchAll(sentences))
    .filter(([sentence], index, matches) => {
      // Another bare value without its own heading does not establish
      // an independent field. Keep it as a possible alternative.
      if (
        dedicated &&
        (LIST_CONTINUATION.test(sentence) ||
          POSSIBLE_LANGUAGE_LIST.test(sentence))
      )
        return true;
      if (teachingAlternative(sentence, declared)) return true;
      // Two successive switches describe the change together.
      const next = matches[index + 1]?.[0];
      return (
        next &&
        DELIVERY_CHANGE.test(sentence) &&
        !DELIVERY_CHANGE.test(next) &&
        specifiesTeachingMedium(next)
      );
    })
    .map((match) => ({
      startOffset: base + match.index,
      endOffset: base + match.index + match[0].length,
    }));
}

function selectLanguages(
  heading: string | null,
  text: string,
  nextHeading?: string | null,
  previousHeading?: string | null,
  adjacent?: { previous: string | undefined; next: string | undefined },
) {
  let previousLabel = 0;
  const starts = Array.from(text.matchAll(LANGUAGE_START), (match) => {
    const before = text.slice(previousLabel, match.index);
    const lead = openLead(before);
    const afterLabel = match.index + match[0].length;
    const labelled = /^\s*:/.test(text.slice(afterLabel));
    const qualified =
      lead !== undefined || !startsStatement(heading, before, labelled);
    const startOffset = qualified
      ? previousLabel + (lead ?? before.length - before.trimStart().length)
      : match.index;
    previousLabel = afterLabel;
    return { startOffset, afterLabel, qualified };
  });
  if (
    heading &&
    GERMAN_LANGUAGE_HEADING.test(heading) &&
    starts[0]?.startOffset !== 0
  )
    starts.unshift({ startOffset: 0, afterLabel: 0, qualified: false });

  // The parser puts a dedicated field in its own section. A neighbouring
  // teaching block can qualify it from either side. Select the condition
  // in its own block so its offsets never include the intervening heading.
  if (!starts.length) {
    const beforeField = GERMAN_LANGUAGE_HEADING.test(nextHeading ?? "");
    if (beforeField) {
      const lead = openLead(text);
      if (lead !== undefined)
        return [{ startOffset: lead, endOffset: text.trimEnd().length }];
    }
    if (
      TEACHING_HEADING.test(heading ?? "") &&
      (beforeField || GERMAN_LANGUAGE_HEADING.test(previousHeading ?? ""))
    ) {
      const field = beforeField ? adjacent?.next : adjacent?.previous;
      return alternativeRanges(
        text,
        0,
        false,
        field?.trim().replace(/\.$/, ""),
      );
    }
    return [];
  }

  return starts.flatMap(({ startOffset, afterLabel, qualified }, index) => {
    const body = text
      .slice(afterLabel, starts[index + 1]?.startOffset)
      .trimEnd();
    const prefix =
      afterLabel === startOffset
        ? /^\s*/.exec(body)?.[0]
        : LANGUAGE_PREFIX.exec(body)?.[0];
    if (
      !qualified &&
      prefix !== undefined &&
      !LANGUAGE_QUALIFIER.test(prefix)
    ) {
      const raw = body.slice(prefix.length);
      const dedicated = afterLabel === startOffset || prefix.includes(":");
      const basic = LANGUAGE_VALUE.exec(raw)?.[0];
      const token =
        basic ??
        (dedicated
          ? dedicatedLanguage(raw.split(/\.\s/, 1)[0] ?? "")
          : undefined);
      // An alternative describes possible teaching arrangements. Only the
      // complete declaration is evidence, not either language individually.
      if (
        !token ||
        /\b(?:may|can)\s+be\b/i.test(prefix) ||
        /\b(?:or|oder)\b/i.test(token)
      )
        return { startOffset, endOffset: afterLabel + body.length };
      const start = afterLabel + prefix.length;
      const end = start + token.length;
      const suffix = body.slice(prefix.length + token.length);
      const stop = /^\s*\.(?=\s|$)/.exec(suffix);
      if (!suffix || stop) {
        const endOffset = end + (stop?.[0].length ?? 0);
        const rest = suffix.slice(endOffset - end);
        const leading =
          index === 0
            ? alternativeRanges(text.slice(0, startOffset), 0, false, token)
            : [];
        const trailing = alternativeRanges(rest, endOffset, dedicated, token);
        if (leading.length || trailing.length)
          return [...leading, { startOffset, endOffset }, ...trailing];
        // A localized name alone cannot vouch for unclassified prose.
        if (!basic && rest.trim() && !STUDENT_WORK.test(rest.trim()))
          return { startOffset, endOffset: afterLabel + body.length };
        return {
          startOffset,
          endOffset,
          value: {
            startOffset: start,
            endOffset: end,
            conjunction: /\bund\b/gi,
          },
        };
      }
    }
    return { startOffset, endOffset: afterLabel + body.length };
  });
}

/**
 * Deterministic extraction and PII removal profile for Technische Universität
 * Dresden (Fakultät Informatik) module PDFs (`FU-08`, `DOMINIO.md` §5.2).
 *
 * - Drops PDF `/Author` metadata automatically (`parsePdfDocument`) and strips
 *   staff sections and labels in both languages before saving any fragment.
 * - Preserves `GER`, `ENG` and `GER / ENG` (as well as `German` / `English` in
 *   `Teaching and learning methods`) as structured data (AR-12) without
 *   filtering out German-taught modules.
 * - Preserves the legal notice stating that only the German version of the
 *   module description is legally binding (via `includeSectionFragments: true`).
 * - Stores exact credits (`6 credit points` -> `6` CP; `6 ECTS` -> `6` ECTS).
 */
export const tuDresdenExtractionProfile: ConnectorExtractionProfile = {
  profileId: TU_DRESDEN_CONNECTOR_ID,
  version: TU_DRESDEN_PROFILE_VERSION,
  format: "pdf",
  // A full stop alone could end an abbreviation. Require the frequency
  // sentence and the isolated label tail, with no trailing continuation.
  pdfPeriodEvidence: {
    heading: PERIOD_HEADING,
    continuation: { opening: PERIOD_QUALIFIER, calendarRanges },
    splitHeading: /^Frequency of the$/,
    valuePattern:
      /^(The module is offered [^.\n]+ (?:semesters?|terms?)\.)\nmodule$/,
    supplementaryStart: ({ text, headingOnPage }) => {
      if (!headingOnPage) return 0;
      // The value may wrap beside the second half of the label. Start
      // supplementary evidence after its sentence, even on a later row.
      const boundary = /(?:^|\n)module(?:\n|$)/.exec(text) ?? /\.\n/.exec(text);
      return boundary ? boundary.index + boundary[0].length : text.length;
    },
  },
  sectionHeadingPatterns: [
    GERMAN_STAFF_HEADING,
    // A standalone label starts a new cell even when the previous page
    // ended with a code. Keep inline key/value pairs on their own path.
    ENGLISH_TITLE_HEADING,
    ENGLISH_CODE_HEADING,
    /^Modul(?:nummer|name)(?=$|[\s:])\s*:?\s*/i,
    GERMAN_CONTENTS_AND_OUTCOMES,
    /^Inhalte(?:\s*:?$|\s*:\s*|\s+(?=[A-ZÄÖÜ]))/,
    /^Qualifikationsziele(?=$|[\s:])\s*:?\s*/i,
    GERMAN_TEACHING_METHODS,
    GERMAN_LANGUAGE_HEADING,
    /^Voraussetzungen\s+für\s+die\s+(?:Teilnahme|Vergabe\s+von\s+Leistungspunkten)(?=$|[\s:])\s*:?\s*/i,
    /^Verwendbarkeit(?=$|[\s:])\s*:?\s*/i,
    GERMAN_CREDITS,
    GERMAN_FREQUENCY,
    /^Arbeitsaufwand(?=$|[\s:])\s*:?\s*/i,
    /^Dauer\s+des\s+Moduls(?=$|[\s:])\s*:?\s*/i,
    // Alternate two-column form. Require the opening words of the value when
    // the left-hand label is split, to avoid taking prose as a new section.
    /^Qualification\s+goals(?:\s*:?$|\s*:\s*|\s+)/i,
    /^Qualification\s+(?=Students\b)/,
    /^contents\s+(?=Contents of the module\b)/,
    /^Contents(?:\s*:?$|\s*:\s*|\s+(?=The module\b))/,
    /^Forms of teaching(?:\s*:?$|\s+(?=The module\b))/,
    /^Requirements for(?:\s*:?$|\s+(?=[A-Z]))/,
    /^usability\s+(?=The module\b)/,
    /^Conditions for\s+(?=The credit points\b)/,
    /^Credits and grades(?:\s*:?$|\s*:\s*|\s+(?=[A-Z\d]))/,
    /^Frequency of the\s+(?=The module is offered\b)/,
    /^Duration of the\s+(?=The module\b)/,
    /^Qualification\s+objectives(?:\s*:?$|\s*:\s*|\s+)/i,
    /^Qualification\s+objec-(?:\s*:?$|\s+)/i,
    /^Content(?:\s*:?$|\s*:\s*|\s+(?=[A-Z]))/,
    /^Teaching\s+and\s+learning\s+methods(?:\s*:?$|\s*:\s*|\s+)/i,
    /^Teaching\s+and(?:\s*:?$|\s+)/i,
    /^Prerequisites\s+for\s+participation(?:\s*:?$|\s*:\s*|\s+)/i,
    /^Prerequisites\s+for(?:\s*:?$|\s+)/i,
    /^Applicability(?:\s*:?$|\s*:\s*|\s+)/i,
    /^Requirements\s+for\s+earning\s+credit\s+points(?:\s*:?$|\s*:\s*|\s+)/i,
    /^Requirements\s+for(?:\s*:?$|\s+)/i,
    /^Credit\s+points\s+and\s+grades(?:\s*:?$|\s*:\s*|\s+)/i,
    /^Credit\s+points\s+and(?:\s*:?$|\s+)/i,
    /^Module\s+frequency(?:\s*:?$|\s*:\s*|\s+)/i,
    /^Workload(?:\s*:?$|\s*:\s*|\s+)/i,
    /^Module\s+duration(?:\s*:?$|\s*:\s*|\s+)/i,
    RESPONSIBLE_LECTURER_HEADING,
  ],
  isPdfTopic: (heading, line, _beforeTopicEnd, previousLine) => {
    if (!previousLine || !STAFF_FIELD.test(line)) return false;
    // Inside teaching lists, retain independently proven academic rows
    // without releasing later names, even under a reprinted heading.
    if (TEACHING_HEADING.test(heading)) return true;
    if (!ACADEMIC_HEADING.test(heading)) return false;
    // A standalone directory after a completed sentence is a private
    // section. In interrupted prose a bare role still needs the inline
    // guard and review, including when a full stop ends an abbreviation.
    return !(
      RESPONSIBLE_LECTURER_HEADING.test(line) &&
      /[.!?]$/.test(previousLine) &&
      !endsInAbbreviation(previousLine)
    );
  },
  pii: {
    // Staff lists can continue under a reprinted heading. Within the list
    // retain only independent academic sentences and language conditions.
    continueInlineAcrossPages: true,
    pdfStaffNotice: GERMAN_NOTICE,
    pdfStaffBoundary: endsStaffSection,
    pdfStaffFollowUp: independentFollowUp,
    pdfStaffHeadingGroups: [
      /^(?:Contents?|Inhalte(?: und Qualifikationsziele)?)$/i,
      /^(?:Qualification(?: goals| objectives| objec-)?|Qualifikationsziele)$/i,
      /^(?:Leistungspunkte(?: und Noten)?|Credit(?:s| points) and grades)$/i,
      /^(?:Arbeitsaufwand|Workload)$/i,
      PERIOD_HEADING,
    ],
    pdfGuardedTeachingField: {
      heading: TEACHING_HEADING,
      value: new RegExp(
        [LANGUAGE_REQUEST.source, CLOSED_ALTERNATIVE.source].join("|"),
        "iu",
      ),
    },
    pdfHiddenLanguage: (line) =>
      !GERMAN_NOTICE.test(line) &&
      (mentionsLanguage(line) ||
        LANGUAGE_DECLARATION.test(line) ||
        LANGUAGE_CONDITION.test(line)),
    pdfTrackContactSpans: true,
    pdfLanguageHeadingGroups: [TEACHING_HEADING, GERMAN_LANGUAGE_HEADING],
    pdfGuardedLanguageField: {
      heading: GERMAN_LANGUAGE_HEADING,
      value: new RegExp(`^${LANGUAGE_LIST}\\.?$`, "i"),
    },
    pdfNameLabels: [
      new RegExp(String.raw`^${STAFF_LABEL}(?=$|[\s:：\p{Dash}])`, "iu"),
    ],
    pdfStaffAttribution: new RegExp(STAFF_CLAUSE, "iu"),
    pdfStaffReferences: {
      honorific: new RegExp(
        String.raw`(?<!\p{L})(?:${TITLE_ABBREVIATION.source}\.(?:\s*\p{Dash}\s*${TITLE_ABBREVIATION.source}\.)*(?:\s+|$))+`,
        "giu",
      ),
      // A stop before the verb is ambiguous. Only the reference pass
      // can corroborate that reading with a second, credited occurrence.
      subject: new RegExp(
        `${staffPredicate(String.raw`(?<stop>\.)?`)}|\\b${PASSIVE_AGENT}`,
        "gimu",
      ),
      label: new RegExp(
        String.raw`^(?:${PREDICATE_ROLE}|${STAFF_LABEL})(?:\s*[:：]\s*|\s+)|\b${STAFF_ATTRIBUTION}\s+`,
        "imu",
      ),
      source: /\b(?:by|from|with|von|durch|mit|aus\s+dem\s+Jahr)\s+$/iu,
    },
    pdfStaffCell:
      /^(?:Modul(?:nummer|name)|Module\s+(?:name|number|code|frequency|duration)|Credit(?:s| points)(?: and(?: grades)?)?|Leistungspunkte(?: und Noten)?|ECTS|Semester|Frequency(?: of the)?|Häufigkeit des Moduls|Arbeitsaufwand|Workload|Dauer des Moduls)(?=$|\s*[:：])/iu,
    pdfStaffInterruption(line, heading, previous) {
      // A column break can insert another field in the middle of a
      // predicate. Even an interrupted identifier can break that scan.
      if (
        INLINE_CODE.test(line) ||
        (heading && CODE_HEADING.test(heading)) ||
        (previous && INLINE_CODE.exec(previous)?.[1] === line) ||
        academicTitleCell(line, heading) ||
        /^(?:Credit points(?: and grades)?|ECTS|Module frequency|Semester|Frequency)\s*[:：]/i.test(
          line,
        )
      )
        return true;
      if (!heading) return false;
      if (PERIOD_HEADING.test(heading))
        return TERM_VALUE.test(line) || OFFERING.test(line);
      return (
        /^(?:Leistungspunkte|Credits?|Arbeitsaufwand|Workload)\b/i.test(
          heading,
        ) && endsStaffSection(heading, [line])
      );
    },
    pdfStaffPair(line, heading) {
      // Only a complete typed cell can precede a separate subject.
      const id =
        INLINE_CODE.exec(line)?.[1] ??
        (heading && CODE_HEADING.test(heading) ? line : undefined);
      if (id) return endsStaffSection("Modulnummer", [id]) ? "code" : null;
      const term =
        /^(?:Module frequency|Semester|Frequency):\s*(.+)$/i.exec(line)?.[1] ??
        (heading && PERIOD_HEADING.test(heading) ? line : undefined);
      if (term && TERM_VALUE.test(term)) return "period";
      if (COMPLETE_CREDIT_CELL.test(line)) return "credits";
      return academicTitleCell(line, heading) ? "title" : null;
    },
    pdfTitleHeading: TITLE_HEADING,
    pdfInlineNameSuffix: new RegExp(
      String.raw`${PARENTHESIZED_ROLE}|${EMBEDDED_ROLE}|(?:die|der)\s+${GERMAN_INLINE_STAFF_LABEL}\s+(?:ist|sind)\b|${STAFF_CLAUSE}|${NOMINAL_ATTRIBUTION}|(?<![\p{L}\p{M}\p{N}])${STAFF_LABEL}(?:\s*[:：\p{Dash}]|$)|(?<=[.!?;|]\s)${STAFF_LABEL}(?=\s)`,
      "iu",
    ),
    pdfAcademicContinuation: {
      heading: ACADEMIC_HEADING,
      subject: new RegExp(`^${ACADEMIC_SUBJECT.source}`, "i"),
      ordinalList: /\b\d{1,2}\.,\s+(?:(?:und|oder)\s+)?\d{1,2}\./i,
    },
    pdfAcademicPrefix: (line) =>
      DATED_WORK.test(line) ||
      ACADEMIC_TOPICS.test(line) ||
      PRACTICAL_WORK.test(line) ||
      GUARDED_LANGUAGE_FIELD.test(line) ||
      GUARDED_CONDITION.test(line) ||
      guardedSubstitution(line) ||
      STUDENT_WORK.test(line) ||
      MODULE_TOPIC.test(line) ||
      GERMAN_NOTICE.test(line),
    pdfEmbeddedNamePrefix: /\b(?:(?:Prof|Dr|Dipl|Ing)\.|Professor(?:in)?\b)/i,
    pdfLanguageLine: (heading, line, inLanguageSection) =>
      (heading !== null && GERMAN_LANGUAGE_HEADING.test(heading)) ||
      (heading !== null &&
        TEACHING_HEADING.test(heading) &&
        DELIVERY_SUBJECT.test(line)) ||
      /^Language\s*:/im.test(line) ||
      ((LANGUAGE_CONDITION.test(line) ||
        endsInAbbreviation(line) ||
        EXAMPLE_MARKER.test(line)) &&
        (inLanguageSection || !heading || TEACHING_HEADING.test(heading))) ||
      LANGUAGE_DECLARATION.test(line),
    sectionHeadingPatterns: [
      /^Responsible\s+lecturer\b/i,
      GERMAN_STAFF_HEADING,
    ],
    inlineLabelPatterns: [
      /^Responsible(?:\s+lecturer)?$/i,
      new RegExp(`^${LECTURER_LABEL.source}$`, "i"),
      /^Module\s+responsible$/i,
      new RegExp(`^${GERMAN_INLINE_STAFF_LABEL}$`, "iu"),
    ],
    inlineLinePatterns: [
      /^Responsible\s+(?!lecturer\s*[:：]?$)\S/i,
      /^lecturer(?:\s+\S*@|\s*$)/,
      new RegExp(String.raw`^${GERMAN_INLINE_STAFF_LABEL}\s+[^\s:：]`, "iu"),
    ],
    personalUrlPatterns: [
      /https?:\/\/tu-dresden\.de\/[^\s"'<>)]*(?:mitarbeiter|staff|professur\/[^\s"'<>)]*\/team)[^\s"'<>)]*/i,
    ],
  },
  fields: {
    code: [
      {
        sectionHeadingPattern: CODE_HEADING,
        pdfInlineCode: INLINE_CODE,
      },
      { labelPattern: /^Module\s+number$/i },
      { labelPattern: /^Module\s+code$/i },
      {
        labelPattern: /^Module\s+(?:number|code)\s+\S/i,
        valuePattern: /^Module\s+(?:number|code)\s+(.+)$/i,
      },
    ],
    title: [
      {
        sectionHeadingPattern: /^Modulname$/i,
        // A complete syllabus statement remains supplementary evidence.
        // It cannot displace a separately attested title.
        valuePattern: new RegExp(
          `^(?!(?:${STUDENT_WORK.source}|${MODULE_TOPIC.source}))([\\s\\S]+)$`,
          "i",
        ),
      },
      {
        sectionHeadingPattern: ENGLISH_TITLE_HEADING,
        valuePattern: ACADEMIC_MODULE_TITLE,
      },
      { labelPattern: /^Module\s+name$/i },
      {
        labelPattern: /^Module\s+name\s+[^:\s]/i,
        matchWholeLine: true,
        valuePattern: /^Module\s+name\s+(.+)$/i,
      },
    ],
    credits: [
      {
        sectionHeadingPattern: GERMAN_CREDITS,
        creditEvidence: "unit_bound",
        defaultCreditSystem: "CP",
      },
      {
        labelPattern: /^Credit\s+points$/i,
        creditEvidence: "unit_bound_or_bare_number",
        defaultCreditSystem: "CP",
      },
      {
        labelPattern: /^Credit\s+points\s+and\s+grades$/i,
        creditEvidence: "unit_bound",
        defaultCreditSystem: "CP",
      },
      {
        sectionHeadingPattern:
          /^(?:Credits and grades|Credit\s+points(?:\s+and(?:\s+grades)?)?)\b/i,
        creditEvidence: "unit_bound",
        defaultCreditSystem: "CP",
      },
      {
        labelPattern: /^ECTS$/i,
        creditEvidence: "unit_bound_or_bare_number",
        defaultCreditSystem: "ECTS",
      },
    ],
    period: [
      {
        sectionHeadingPattern: PERIOD_HEADING,
        // A trailing, complete credit pair belongs to its own cell. Keep
        // all text for any other continuation, especially exceptions.
        valuePattern: new RegExp(
          String.raw`^(${TERM.source})\n${CREDIT_CELL.source}$|^[\s\S]+$`,
          "i",
        ),
      },
      { labelPattern: /^(?:Module\s+frequency|Semester|Frequency)$/i },
    ],
    learningOutcomes: [
      {
        valuePattern: BEFORE_IDENTITY,
        sectionHeadingPattern: /^Qualifikationsziele$/i,
      },
      {
        valuePattern: BEFORE_IDENTITY,
        sectionHeadingPattern: GERMAN_CONTENTS_AND_OUTCOMES,
      },
      {
        valuePattern: BEFORE_IDENTITY,
        sectionHeadingPattern:
          /^Qualification(?:$|\s+goals\b|\s+objec(?:tives|-)?\b)/i,
      },
      { labelPattern: /^Qualification\s+objectives$/i },
    ],
    contents: [
      { valuePattern: BEFORE_IDENTITY, sectionHeadingPattern: /^Inhalte$/i },
      {
        valuePattern: BEFORE_IDENTITY,
        sectionHeadingPattern: GERMAN_CONTENTS_AND_OUTCOMES,
      },
      { valuePattern: BEFORE_IDENTITY, sectionHeadingPattern: /^Contents?\b/i },
      { labelPattern: /^Content$/i },
    ],
  },
  selectPdfLanguageDeclarations: {
    // Only list separators and qualifications tie two dedicated fields
    // together. The stricter staff-list vocabulary is for redaction only.
    startsNewField(previous, next) {
      if (!GERMAN_LANGUAGE_HEADING.test(next.heading ?? "")) return false;
      return (
        !OPEN_LIST.test(previous.text) &&
        !LIST_CONTINUATION.test(next.text) &&
        LANGUAGE_CONDITION.exec(next.text)?.index !== 0
      );
    },
    select: selectLanguages,
  },
  criticalFields: ["code", "title", "credits", "contents"],
  includeSectionFragments: true,
};

async function normalizeTuDresdenPdf(bytes: Uint8Array) {
  try {
    const profile = tuDresdenExtractionProfile;
    const parsed = await parsePdfDocument(bytes, profile);
    const sanitized = sanitizeDocumentPii(
      parsed,
      profile.pii,
      undefined,
      profile.pdfPeriodEvidence?.heading,
    );
    const { document } = sanitized;
    // Hash the same sanitized projection used for extraction.
    const text = document.pages.flatMap((page) => page.lines).join("\n");
    // If sanitization withheld every row, hashing the raw bytes instead
    // would turn a staff or metadata change into a new academic fingerprint.
    // A genuinely empty or unreadable file still has no text projection.
    if (!text && !parsed.sections.some((section) => section.lines.length))
      return null;
    return {
      text,
      partial: Boolean(
        !text ||
          sanitized.interruptedPdfContact ||
          document.ambiguousNameBoundary ||
          checkPdfPeriodEvidence(
            parsed,
            document,
            profile,
            sanitized.pdfLanguageSources?.sections,
          )?.partial ||
          (profile.selectPdfLanguageDeclarations &&
            resolvePdfLanguages(
              parsed,
              sanitized,
              profile.selectPdfLanguageDeclarations,
            ).reasons.has("unlocatable_evidence")),
      ),
    };
  } catch {
    return null;
  }
}

export const tuDresdenConnector: SourceConnector<
  typeof TU_DRESDEN_CONNECTOR_ID
> = createConfigurableConnector({
  id: TU_DRESDEN_CONNECTOR_ID,
  format: "pdf",
  defaultMinIntervalSeconds: TU_DRESDEN_MIN_INTERVAL_SECONDS,
  defaultBaseUrl: TU_DRESDEN_DEFAULT_BASE_URL,
  legalNoticeUrl: TU_DRESDEN_LEGAL_NOTICE_URL,
  normalizer: {
    version: TU_DRESDEN_NORMALIZER_VERSION,
    normalize: async ({ bytes }) =>
      (await normalizeTuDresdenPdf(bytes))?.text ?? null,
    normalizeForCapture: ({ bytes }) => normalizeTuDresdenPdf(bytes),
  },
  extractionProfile: tuDresdenExtractionProfile,
});

export type TuDresdenErasmusModuleEntry = {
  code: string;
  title: string;
  credits: string | null;
  level: string | null;
  /** Exact language tokens from the Erasmus list (`["GER"]`, `["ENG"]`, `["GER", "ENG"]`). */
  languages: string[];
  guideUrl: string;
};

export type DiscoverTuDresdenGuidesInput = PoliteHttpOptions & {
  baseUrl?: string;
  incomingUrl?: string;
  /** Directory URL containing module PDFs (`<code >.pdf`). */
  modulePdfBaseUrl?: string;
};

export type DiscoverTuDresdenGuidesResult =
  | {
      outcome: "ok";
      incomingUrl: string;
      listPdfUrls: string[];
      modules: TuDresdenErasmusModuleEntry[];
      droppedMetadataCount: number;
    }
  | {
      outcome: "robots_disallowed" | "reserved" | "failed";
      incomingUrl: string;
      listPdfUrls: string[];
      modules: [];
      droppedMetadataCount: 0;
      errorCode: string;
    };

const TUD_MODULE_CODE_PATTERN = /\b(INF-\d{2}-[A-Za-z]+-[A-Za-z0-9-]+)\b/;
const TUD_LANG_CODE_PATTERN = /\b(GER\s*\/\s*ENG|ENG\s*\/\s*GER|GER|ENG)\b/i;
const TUD_LEVEL_PATTERN = /\b(Bachelor\s*,\s*Master|Bachelor|Master)\b/i;
const TUD_BILINGUAL_LIST_HEADER =
  /\bModule\s+Code\s+Responsible\s+Lecturer\s+ECTS\b/i;
const TUD_CODE_FIRST_LIST_HEADER =
  /\bModule\s+Code\s+(?:Module\s+)?Title\s+ECTS\b/i;

/** Builds the public module PDF URL for a TU Dresden module code. */
export function buildTuDresdenModulePdfUrl(input: {
  modulePdfBaseUrl?: string;
  code: string;
}): string {
  const base = (
    input.modulePdfBaseUrl ??
    `${TU_DRESDEN_DEFAULT_BASE_URL}/ressourcen/dateien/studium/modulbeschreibungen/inf-25/en`
  ).replace(/\/+$/, "");
  return `${base}/${encodeURIComponent(input.code.trim())}.pdf`;
}

/** Parses `/internationales/incoming` HTML to find semester Erasmus module list PDFs. */
export function parseTuDresdenIncomingHtml(
  htmlText: string,
  incomingUrl: string = `${TU_DRESDEN_DEFAULT_BASE_URL}/internationales/incoming`,
): string[] {
  const root = parse(htmlText, { comment: false });
  const urls: string[] = [];
  const seen = new Set<string>();

  for (const anchor of root.querySelectorAll("a[href]")) {
    const href = anchor.getAttribute("href")?.trim();
    if (!href || !/\.pdf(?:[?#]|$)/i.test(href)) continue;
    let resolved: string;
    try {
      resolved = new URL(href, incomingUrl).href;
    } catch {
      continue;
    }
    const text = normalizeLine(anchor.text);
    const isErasmusList =
      /erasmusmodule/i.test(resolved) ||
      /erasmus\s+module/i.test(text) ||
      /(?:bachelor|master).*(?:module|erasmus)/i.test(text);
    if (!isErasmusList || seen.has(resolved)) continue;
    seen.add(resolved);
    urls.push(resolved);
  }

  return urls;
}

function parseLanguageTokens(raw: string): string[] {
  return raw
    .split("/")
    .map((token) => token.trim().toUpperCase())
    .filter((token) => token === "GER" || token === "ENG");
}

const tuDresdenListProfile: ConnectorExtractionProfile = {
  profileId: "tu-dresden-erasmus-list-internal",
  version: "1.0.0",
  format: "pdf",
  pii: {
    inlineLabelPatterns: [/^Responsible\s+Lecturer$/i],
  },
  fields: {},
};

/**
 * Parses a TU Dresden Erasmus module list PDF (`Bachelor` or `Master`),
 * dropping PDF `/Author` metadata and the `Responsible Lecturer` column
 * (`FU-08`, `DOMINIO.md` §5.2) so lecturer names never leave this function.
 */
export async function parseTuDresdenErasmusListPdf(
  pdfBytes: Uint8Array,
  options: { modulePdfBaseUrl?: string } = {},
): Promise<{
  modules: TuDresdenErasmusModuleEntry[];
  droppedMetadataCount: number;
}> {
  const parsed = await parsePdfDocument(pdfBytes, tuDresdenListProfile);
  const { document } = sanitizeDocumentPii(parsed, tuDresdenListProfile.pii);

  const modules: TuDresdenErasmusModuleEntry[] = [];
  const seenCodes = new Set<string>();
  const titleBeforeCode = document.pages.some((page) =>
    page.lines.some((line) => TUD_BILINGUAL_LIST_HEADER.test(line)),
  );
  const titleAfterCode =
    !titleBeforeCode &&
    document.pages.some((page) =>
      page.lines.some((line) => TUD_CODE_FIRST_LIST_HEADER.test(line)),
    );

  for (const page of document.pages) {
    for (const rawLine of page.lines) {
      const codeMatch = TUD_MODULE_CODE_PATTERN.exec(rawLine);
      if (!codeMatch?.[1]) continue;
      const code = codeMatch[1];
      if (seenCodes.has(code)) continue;

      const afterCode = rawLine.slice(codeMatch.index + code.length).trim();
      const langMatch = TUD_LANG_CODE_PATTERN.exec(afterCode);
      const languages = langMatch?.[1] ? parseLanguageTokens(langMatch[1]) : [];

      const beforeLang = langMatch
        ? afterCode.slice(0, langMatch.index).trim()
        : afterCode;

      const levelMatch = TUD_LEVEL_PATTERN.exec(beforeLang);
      const level = levelMatch?.[1] ? normalizeLine(levelMatch[1]) : null;
      const beforeLevel = levelMatch
        ? beforeLang.slice(0, levelMatch.index).trim()
        : beforeLang;

      const creditsMatch = /\b(\d+(?:[.,]\d+)?)\s*(?:ECTS|CP)?\s*$/i.exec(
        beforeLevel,
      );
      const credits = creditsMatch?.[1]?.replace(",", ".") ?? null;
      // In the bilingual list, everything between the code and ECTS is staff.
      // Only read the title from a column order established by the header.
      const titleRaw = titleBeforeCode
        ? rawLine.slice(0, codeMatch.index).trim()
        : titleAfterCode && creditsMatch && levelMatch
          ? beforeLevel.slice(0, creditsMatch.index).trim()
          : "";

      // Also strip any pipe-delimited trailing column just in case a fixture uses `|`.
      const titleClean = scrubPiiText(
        normalizeLine(titleRaw.split("|")[0]?.replace(/[-–—|]+$/, "") ?? ""),
        tuDresdenExtractionProfile.pii,
      ).text;

      seenCodes.add(code);
      modules.push({
        code,
        title: titleClean || code,
        credits,
        level,
        languages,
        guideUrl: buildTuDresdenModulePdfUrl({
          modulePdfBaseUrl: options.modulePdfBaseUrl,
          code,
        }),
      });
    }
  }

  return {
    modules,
    droppedMetadataCount: parsed.droppedMetadataCount,
  };
}

/** Discovers TU Dresden Erasmus module PDFs via `/internationales/incoming` + list PDFs. */
export async function discoverTuDresdenGuides(
  input: DiscoverTuDresdenGuidesInput = {},
): Promise<DiscoverTuDresdenGuidesResult> {
  const base = (input.baseUrl ?? TU_DRESDEN_DEFAULT_BASE_URL).replace(
    /\/+$/,
    "",
  );
  const incomingUrl = input.incomingUrl ?? `${base}/internationales/incoming`;
  const minIntervalSeconds = Math.max(
    TU_DRESDEN_MIN_INTERVAL_SECONDS,
    input.minIntervalSeconds ?? TU_DRESDEN_MIN_INTERVAL_SECONDS,
  );
  const shared: PoliteHttpOptions = { ...input, minIntervalSeconds };

  const incomingRes = await politeHttpRequest({
    ...shared,
    url: incomingUrl,
    method: "GET",
  });
  if (incomingRes.outcome !== "ok") {
    return {
      outcome: incomingRes.outcome,
      incomingUrl,
      listPdfUrls: [],
      modules: [],
      droppedMetadataCount: 0,
      errorCode: incomingRes.errorCode,
    };
  }

  const html = decodeHtmlBytes(
    incomingRes.bytes,
    incomingRes.contentType,
    "utf-8",
  );
  const listPdfUrls = parseTuDresdenIncomingHtml(html, incomingRes.finalUrl);
  const modules: TuDresdenErasmusModuleEntry[] = [];
  const seenCodes = new Set<string>();
  let droppedMetadataCount = 0;

  for (const listUrl of listPdfUrls) {
    const pdfRes = await politeHttpRequest({
      ...shared,
      url: listUrl,
      method: "GET",
    });
    if (pdfRes.outcome !== "ok") continue;
    const parsed = await parseTuDresdenErasmusListPdf(pdfRes.bytes, {
      modulePdfBaseUrl: input.modulePdfBaseUrl,
    });
    droppedMetadataCount += parsed.droppedMetadataCount;
    for (const mod of parsed.modules) {
      if (seenCodes.has(mod.code)) continue;
      seenCodes.add(mod.code);
      modules.push(mod);
    }
  }

  return {
    outcome: "ok",
    incomingUrl: incomingRes.finalUrl,
    listPdfUrls,
    modules,
    droppedMetadataCount,
  };
}
