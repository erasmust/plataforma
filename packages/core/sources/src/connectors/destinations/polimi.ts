import { HTMLElement, parse } from "node-html-parser";
import {
  isPlaceholder,
  projectHtmlEvidence,
} from "../../extraction/extractor.ts";
import {
  explicitLanguageList,
  isMaterialNote,
} from "../../extraction/html-declarations.ts";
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
export const POLIMI_NORMALIZER_VERSION = "polimi-scheda-html-norm@1.2.18";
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

const LANGUAGE_LABEL =
  /^(?:language(?:\s+of\s+instruction)?|teaching\s+language)\b/i;
const INTERNATIONALIZATION =
  /^information\s+in\s+english\s+to\s+support\s+internationalization\b/i;

// A print stamp after a complete sentence is not part of the offer.
const OFFER_FOOTER = new RegExp(
  `\\.\\s+${POLIMI_INLINE_FOOTER_DATE_PATTERN.source}$`,
  "i",
);

function parsePolimiLanguages(text: string, label: string) {
  if (!INTERNATIONALIZATION.test(label)) return explicitLanguageList(text);
  const offers = text
    .trim()
    .replace(OFFER_FOOTER, ".")
    .replace(/\s+/g, " ")
    .replace(/\.$/, "")
    .split(/\. +/)
    .filter((sentence) => !isMaterialNote(sentence));
  if (!offers.length) return undefined;
  if (offers.length !== 1) return null;
  const match = /^course offered in ([^.()]+?)(?: *\(([^()]+)\))?$/i.exec(
    offers[0] ?? "",
  );
  if (!match?.[1] || (match[2] && !isMaterialNote(match[2]))) return null;
  return explicitLanguageList(match[1]);
}

const COURSE_LABEL = /^course$/i;
const CODE_LABEL = /^(?:id\s+code|course\s+code|code)$/i;
const CODE_SELECTOR = "[data-field='code'], .course-code";
const TITLE_LABEL = /^(?:course\s+title|title)$/i;
const COURSE_PREFIX = /^(\d{5,8})\s*[-–—]\s*/;

function identityValueIssue(value: string) {
  if (isPlaceholder(value, polimiExtractionProfile.placeholderPatterns))
    return "placeholder";
  if (/(?:…|\.{3})$/.test(value)) return "truncated_value";
  return null;
}

const DUAL_CREDIT_LABEL = /^credits?\s*\(cfu\s*\/\s*ects\)$/i;
const CREDIT_LABEL = /^(?:cfu|credits?(?:\s*\(cfu\))?)$/i;
const LEARNING_OUTCOMES_HEADING = /^expected\s+learning\s+outcomes?\b/i;
const LEARNING_OUTCOMES_LABEL = /^expected\s+learning\s+outcomes?$/i;
const CONTENTS_HEADING = /^(?:topics|goals|programme|syllabus)\b/i;
const CONTENTS_LABEL = /^(?:topics|goals)$/i;
const ACADEMIC_HEADINGS = [
  LEARNING_OUTCOMES_HEADING,
  CONTENTS_HEADING,
  LANGUAGE_LABEL,
  INTERNATIONALIZATION,
];

function rowLabels(row: HTMLElement) {
  return row.children
    .filter((node) => node.tagName === "TH" || node.tagName === "TD")
    .map((node) => normalizePiiLabel(normalizeLine(node.text)).toLowerCase());
}

// Formatting can wrap a single value but cannot establish a second one.
// Check the original tree: removing a heading or a contact can otherwise
// turn a shared cell into what appears to be a clean record.
function singleProgrammeValue(cell: HTMLElement): boolean {
  let node = cell;
  while (node.children.length) {
    const child = node.children[0];
    if (
      !child ||
      node.children.length !== 1 ||
      !/^(?:A|SPAN|B|I|STRONG|EM|U|SMALL|DIV|P)$/.test(child.tagName) ||
      child.getAttribute("role")?.toLowerCase() === "heading" ||
      /^(?:mailto|tel):/i.test(child.getAttribute("href")?.trim() ?? "") ||
      node.childNodes.some((part) => part !== child && normalizeLine(part.text))
    )
      return false;
    node = child;
  }
  return Boolean(normalizeLine(node.text));
}

type ProgrammeColumns = {
  programme: number;
  course: number;
  semester: number;
  width: number;
};

function programmeColumns(values: string[]): ProgrammeColumns | undefined {
  const programme = values.indexOf("programme");
  const course = values.indexOf("course");
  const semester = values.indexOf("semester");
  if (course < 0 || programme < 0 || values.length !== (semester < 0 ? 2 : 3))
    return;
  return { programme, course, semester, width: values.length };
}

function numberedCourse(values: string[], columns: ProgrammeColumns) {
  const course = values[columns.course] ?? "";
  return (
    values.length === columns.width &&
    COURSE_PREFIX.test(course) &&
    /\p{L}/u.test(course.replace(COURSE_PREFIX, "")) &&
    (columns.semester < 0 ||
      /^semester\s+\d+$/i.test(values[columns.semester] ?? ""))
  );
}

function programmeStaffLabel(value: string) {
  return (
    isTeachingLabel(value) ||
    /^(?:(?:course|teaching)\s+)?(?:staff|faculty|contacts?|tutors?)\b/i.test(
      value.trim(),
    )
  );
}

// Neither a unit hierarchy nor a numbered title is evidence on its own.
// Check both original rows before either can corroborate the other.
function cleanProgrammeData(row: HTMLElement, values: string[]) {
  return (
    row.children.every((node) => node.tagName === "TD") &&
    !polimiExtractionProfile.pii?.sectionSelectors?.some(
      (selector) => row.matches(selector) || row.querySelector(selector),
    ) &&
    !values.some((value) =>
      /[:：]|\b(?:staff|contacts?|tutors?|members?|coordinators?)\b/i.test(
        value,
      ),
    ) &&
    polimiExtractionProfile.htmlCourseRows?.containsContact(
      values.join("\n"),
    ) === false
  );
}

function headingLevel(title: HTMLElement) {
  const level = Number(title.getAttribute("aria-level"));
  return Number.isSafeInteger(level) && level > 0
    ? level
    : Number(title.tagName.slice(1)) || 2;
}

// A referenced label can itself supply a name instead of visible text.
// Follow its contents, not another chain of ID references.
function programmeLabelName(label: HTMLElement): string {
  const aria = label.getAttribute("aria-label");
  if (aria?.trim()) return aria;
  if (label.tagName === "IMG" && label.hasAttribute("alt"))
    return label.getAttribute("alt") ?? "";
  const content = label.childNodes
    .map((child) =>
      child instanceof HTMLElement ? programmeLabelName(child) : child.text,
    )
    .join(" ")
    .trim();
  return content || label.getAttribute("title") || "";
}

function referencedStaffName(root: HTMLElement, references: string[][]) {
  if (!references.length) return false;
  // IDs need not be CSS identifiers. Index the whole original, including
  // labels after the table, but compose each element's name in IDREF order.
  const wanted = new Set(references.flat());
  const labels = new Map<string, { text: string; name: string }>();
  for (const label of root.querySelectorAll("[id]")) {
    const id = label.getAttribute("id");
    if (!id || !wanted.has(id)) continue;
    const text = label.text;
    const name = programmeLabelName(label);
    if (programmeStaffLabel(text) || programmeStaffLabel(name)) return true;
    if (!labels.has(id)) labels.set(id, { text, name });
  }
  return references.some(
    (ids) =>
      programmeStaffLabel(ids.map((id) => labels.get(id)?.text).join(" ")) ||
      programmeStaffLabel(ids.map((id) => labels.get(id)?.name).join(" ")),
  );
}

// Inspect the original outline before name removal can consume a staff
// heading and its first value. A section's own plan heading may close a
// sibling staff block of equal or lower rank, subject to proof in the grid.
function programmeScope(table: HTMLElement) {
  const section = "section,article,aside,main,table";
  const headings = "h1,h2,h3,h4,h5,h6,[role=heading]";
  const references: string[][] = [];
  let level = Infinity;
  let planHeading = false;
  let needsPlan = false;
  for (let node: HTMLElement | null = table; node; node = node.parentNode) {
    const planLevel =
      planHeading && node.matches("section,article") ? level : Infinity;
    if (node.matches(section)) {
      level = Infinity;
      planHeading = false;
    }
    if (programmeStaffLabel(node.getAttribute("aria-label") ?? ""))
      return "staff";
    const ids = node.getAttribute("aria-labelledby")?.trim();
    if (ids) references.push(ids.split(/\s+/));
    if (
      node.tagName === "TABLE" &&
      node.children.some(
        (child) =>
          child.tagName === "CAPTION" && programmeStaffLabel(child.text),
      )
    )
      return "staff";
    const parent = node.parentNode;
    if (!parent) {
      if (referencedStaffName(node, references)) return "staff";
      break;
    }
    const scope = parent.closest(section);
    const siblings = parent.children;
    for (let i = siblings.indexOf(node) - 1; i >= 0; i--) {
      const sibling = siblings[i];
      if (!sibling || sibling.matches(section)) continue;
      const titles = (
        sibling.matches(headings)
          ? [sibling]
          : sibling.querySelectorAll(headings)
      )
        .filter((title) => title.closest(section) === scope)
        .map((title) => ({
          rank: headingLevel(title),
          text: normalizeLine(title.text),
        }))
        .filter(({ text }) => text);
      // A staff subsection belongs to a separately headed academic block.
      // Unlabelled wrappers alone do not establish that boundary.
      const first = titles[0];
      const outer =
        node.tagName === "DIV" &&
        sibling.tagName === "DIV" &&
        first &&
        ACADEMIC_HEADINGS.some((pattern) => pattern.test(first.text))
          ? first.rank
          : Infinity;
      for (const { rank, text } of titles.reverse()) {
        if (rank > outer || rank >= level) continue;
        if (programmeStaffLabel(text)) {
          if (rank < planLevel) return "staff";
          needsPlan = true;
        }
        planHeading = /^(?:(?:study\s+)?plans?|programmes?)\s*[:：]?$/i.test(
          text,
        );
        level = rank;
      }
    }
  }
  return needsPlan ? "plan" : "open";
}

// A programme is not a trusted subtree. Keep only complete records under
// the original column layout and independently labelled annotations. A
// free-standing name, a new header or a shared cell proves neither.
function programmeRecords(rows: readonly HTMLElement[]) {
  const records = new Set<HTMLElement>();
  const table = rows[0]?.closest("table");
  const scope = table && programmeScope(table);
  if (scope === "staff") return records;
  let needsPlan = scope === "plan";
  const labels = Object.values(polimiExtractionProfile.fields).flatMap(
    (rules) => rules.flatMap(({ labelPattern }) => labelPattern ?? []),
  );
  const annotation = (label: string) =>
    /^note$/i.test(label) ||
    labels.some((pattern) => pattern.exec(label)?.[0] === label);
  let columns: ProgrammeColumns | undefined;
  let awaitingValue = false;
  let firstRecord = -1;
  let pendingUnit: { row: HTMLElement; hierarchical: boolean } | undefined;
  let requiredCourse: "complete" | "labelled" | undefined;
  // After a break in the grid, a repeated annotation no longer identifies
  // an independent value. Do not select one of several possible matches.
  let interrupted = false;
  const recovered = new Map<string, HTMLElement>();
  const recordAnnotation = (label: string, row: HTMLElement) => {
    if (interrupted) {
      const previous = recovered.get(label);
      if (previous) {
        records.delete(previous);
        return;
      }
      recovered.set(label, row);
    }
    records.add(row);
  };
  for (const [index, { cells, width }] of layoutManifestoRows(rows).entries()) {
    const row = rows[index];
    if (!row) continue;
    const visible = cells.filter(({ node }) => normalizeLine(node.text));
    const ownWidth = cells.reduce((n, c) => n + c.end - c.start, 0);
    if (!visible.length) {
      // Presentation has no value and cannot end a pending private range.
      if (
        width === ownWidth &&
        cells.every(({ rowEnd }) => rowEnd === index + 1) &&
        row
          .querySelectorAll("*")
          .every(
            (node) =>
              /^(?:TD|TH|BR|HR|DIV|P|SPAN|B|I|STRONG|EM|U|SMALL)$/.test(
                node.tagName,
              ) && !node.hasAttribute("role"),
          )
      )
        records.add(row);
      else interrupted = true;
      continue;
    }
    const intact =
      width === cells.length &&
      cells.every(
        ({ node, start, end, rowEnd }, i) =>
          start === i &&
          end === i + 1 &&
          rowEnd === index + 1 &&
          singleProgrammeValue(node),
      );
    const values = rowLabels(row);
    const header = intact && programmeColumns(values);
    if (header) {
      columns = header;
      firstRecord = index + 1;
      pendingUnit = undefined;
      awaitingValue = false;
      interrupted = false;
      recovered.clear();
      records.add(row);
      continue;
    }
    if (!columns) continue;
    const numbered = numberedCourse(values, columns);
    const completeCourse =
      !awaitingValue &&
      intact &&
      numbered &&
      !interrupted &&
      cells[columns.course]?.node.tagName === "TD" &&
      (columns.semester < 0 || cells[columns.semester]?.node.tagName === "TD");
    const programmeColumn = columns.programme;
    const programme = values[programmeColumn] ?? "";
    const facultyUnit =
      !pendingUnit &&
      completeCourse &&
      /^faculty\s+of\s+\S/i.test(programme) &&
      cleanProgrammeData(row, values);
    // A standalone heading can label the following row, even when that
    // row would normally be read as a separate annotation.
    const pending: boolean = awaitingValue;
    const cell = visible.length === 1 ? visible[0]?.node : undefined;
    const heading = cell?.querySelector("h1,h2,h3,h4,h5,h6,[role=heading]");
    awaitingValue =
      !!cell &&
      (heading
        ? normalizeLine(cell.text) === normalizeLine(heading.text)
        : !pending && width === ownWidth && singleProgrammeValue(cell));
    // Adjacent elements can concatenate a role and a group without a space.
    // A contact within a numbered title is still local to that course.
    const title = numbered ? columns.course : -1;
    const embeddedStaff =
      !intact &&
      cells.some(
        ({ node }, i) =>
          i !== title &&
          node
            .querySelectorAll("*")
            .some((part) => programmeStaffLabel(part.text)),
      );
    // Staff scope outlives the first value. A fresh header identifies
    // columns, but a free-form note cannot prove that courses have resumed.
    if (
      values.some(
        (value, i) =>
          !(facultyUnit && i === programmeColumn) && programmeStaffLabel(value),
      ) ||
      embeddedStaff ||
      (cells.length > 1 && cells.every(({ node }) => node.tagName === "TH")) ||
      row.parentNode?.tagName === "THEAD" ||
      cells.some(
        ({ node }) =>
          node.getAttribute("scope") === "col" ||
          node.getAttribute("role") === "columnheader",
      )
    ) {
      columns = undefined;
      requiredCourse = "complete";
      continue;
    }
    // A later unit or a repeated header after staff cannot establish the
    // unit's public status. Still check the next course independently.
    if (facultyUnit) {
      pendingUnit = {
        row,
        hierarchical:
          !requiredCourse &&
          index === firstRecord &&
          /\S\s+[-–—]\s+\S/.test(programme.replace(/^faculty\s+of\s+/i, "")),
      };
      requiredCourse = "labelled";
      continue;
    }
    // The section title alone cannot release an annotation or a numbered
    // group. Require the same clean, labelled course that confirms a unit.
    if (needsPlan || requiredCourse) {
      // A labelled note neither proves resumption nor changes the new
      // columns. Withhold it while waiting for an intact course record.
      if (
        intact &&
        values.length === 2 &&
        values[0] === "note" &&
        cells[1]?.node.tagName === "TD"
      ) {
        requiredCourse = "labelled";
        continue;
      }
      if (
        !completeCourse ||
        !cleanProgrammeData(row, values) ||
        ((needsPlan || requiredCourse === "labelled") &&
          !/^programme\s+\S/i.test(programme)) ||
        (pendingUnit && pendingUnit.row.parentNode !== row.parentNode)
      ) {
        columns = undefined;
        continue;
      }
      // Only an adjacent course corroborates the unit. Across a note or
      // presentation row the course still stands on its own.
      if (pendingUnit?.hierarchical && pendingUnit.row === rows[index - 1])
        records.add(pendingUnit.row);
      needsPlan = false;
      pendingUnit = undefined;
      requiredCourse = undefined;
    }
    if (!pending && intact && values.length === 1) {
      const pair = /^([^:：]+)[:：]\s*\S/.exec(values[0] ?? "");
      if (pair?.[1] && annotation(pair[1].trim())) {
        recordAnnotation(pair[1].trim(), row);
        awaitingValue = false;
      }
    } else if (!pending && intact) {
      if (completeCourse) records.add(row);
      else if (
        values.length === 2 &&
        cells[1]?.node.tagName === "TD" &&
        values[0] &&
        annotation(values[0])
      )
        recordAnnotation(values[0], row);
    }
    // A numbered course with a contact inside its title loses that row,
    // but does not relabel the other courses in the same grid.
    if (records.has(row) || numbered) continue;
    // Unknown TD-only columns can be a new header too. Never carry the
    // previous course position into the next grid.
    if (
      !pending &&
      intact &&
      visible.length > 1 &&
      cells.every(({ node }) => node.tagName === "TD")
    )
      columns = undefined;
    interrupted = true;
  }
  return needsPlan ? new Set<HTMLElement>() : records;
}

const TEACHING_ROLE = /lecturer|docent[ei]|titolar[ei]/i;

const POLIMI_LECTURER_SPLIT =
  "l\\s?e\\s?c\\s?t\\s?u\\s?r\\s?e\\s?r(?:\\s?\\(\\s?s\\s?\\)|\\s?s)?";
const POLIMI_TITOLARE_SPLIT = "t\\s?i\\s?t\\s?o\\s?l\\s?a\\s?r\\s?[ei]";
const POLIMI_COTITOLARI_SPLIT =
  "c\\s?o\\s?-?\\s?t\\s?i\\s?t\\s?o\\s?l\\s?a\\s?r\\s?[ei]";
const POLIMI_DOCENTE_SPLIT = "d\\s?o\\s?c\\s?e\\s?n\\s?t\\s?[ei]";

const POLIMI_STAFF_COLUMN_PATTERNS: RegExp[] = [
  new RegExp(`^${POLIMI_LECTURER_SPLIT}$`, "i"),
  new RegExp(`^${POLIMI_DOCENTE_SPLIT}$`, "i"),
  new RegExp(
    `^${POLIMI_TITOLARE_SPLIT}(?:\\s*\\(\\s*${POLIMI_COTITOLARI_SPLIT}\\s*\\))?$`,
    "i",
  ),
  new RegExp(`^${POLIMI_COTITOLARI_SPLIT}$`, "i"),
];

const POLIMI_STAFF_ROLES = [
  `${POLIMI_LECTURER_SPLIT}(?:\\s*:\\s*${POLIMI_TITOLARE_SPLIT}\\s*\\(\\s*${POLIMI_COTITOLARI_SPLIT}\\s*\\))?`,
  `${POLIMI_TITOLARE_SPLIT}(?:\\s*\\(\\s*${POLIMI_COTITOLARI_SPLIT}\\s*\\))?`,
  POLIMI_COTITOLARI_SPLIT,
  POLIMI_DOCENTE_SPLIT,
];
const POLIMI_STAFF_LABEL_PATTERNS = POLIMI_STAFF_ROLES.map(
  (role) => new RegExp(`^${role}$`, "i"),
);
// A closing parenthesis also delimits a role immediately followed by a value.
const POLIMI_STAFF_HEADING_PATTERNS = POLIMI_STAFF_ROLES.map(
  (role) => new RegExp(`^${role}(?:(?=$|[\\s:：/–—(-])|(?<=\\)))`, "i"),
);

function hasCourseNumber(text: string) {
  return /\d{5}/.test(text.replace(/\s+/g, ""));
}

// Breaks and invisible formatting can split a role in either a header or
// a value. Use the same comparison for both, without rewriting evidence.
function compactContactText(text: string) {
  return text
    .normalize("NFKC")
    .replace(/[\s\p{Cf}\p{Default_Ignorable_Code_Point}]+/gu, "");
}

function isTeachingLabel(label: string) {
  // A role embedded in a numbered course value makes the row private,
  // but does not turn the other courses in a plan into a staff directory.
  return (
    !COURSE_PREFIX.test(label) && TEACHING_ROLE.test(compactContactText(label))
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
  version: "1.2.18",
  collectLanguageEvidence: parsePolimiLanguages,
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
    sectionHeadingPatterns: [...POLIMI_STAFF_HEADING_PATTERNS],
    tableColumnPatterns: [...POLIMI_STAFF_COLUMN_PATTERNS],
    htmlNameLabels: [...POLIMI_STAFF_LABEL_PATTERNS],
    joinSplitNameLabels: true,
    inlineLabelPatterns: [...POLIMI_STAFF_LABEL_PATTERNS],
    htmlStructuredInlineFields: true,
    personalUrlPatterns: [
      /https?:\/\/[^\s"'<>)]*RicercaPerDocentiPublic\.do[^\s"'<>)]*/i,
      /\/[^\s"'<>)]*RicercaPerDocentiPublic\.do[^\s"'<>)]*/i,
    ],
    preserveCleanHtmlPunctuation: {
      sectionHeadingPatterns: [...ACADEMIC_HEADINGS],
      labelPatterns: [
        LEARNING_OUTCOMES_LABEL,
        CONTENTS_LABEL,
        LANGUAGE_LABEL,
        INTERNATIONALIZATION,
      ],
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
        htmlCreditFormat: "equal_pair",
        defaultCreditSystem: POLIMI_CREDIT_SYSTEM,
      },
      {
        labelPattern: CREDIT_LABEL,
        htmlCreditFormat: "single",
        ordinalPeer: {
          creditLabel: /^cfu$/i,
          label: "Period",
          value: "1st semester",
        },
        defaultCreditSystem: POLIMI_CREDIT_SYSTEM,
      },
    ],
    period: [{ labelPattern: /^(?:period|semester)$/i }],
    languages: [
      { labelPattern: LANGUAGE_LABEL, sectionHeadingPattern: LANGUAGE_LABEL },
      {
        sectionHeadingPattern: INTERNATIONALIZATION,
        labelPattern: INTERNATIONALIZATION,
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
    codeKey(value, label) {
      if (label && COURSE_LABEL.test(label))
        return COURSE_PREFIX.exec(value)?.[1];
      if (label && !CODE_LABEL.test(label)) return;
      if (value.includes("\n") || identityValueIssue(value)) return;
      return normalizeLine(value).toUpperCase();
    },
    creditLabels: [DUAL_CREDIT_LABEL, CREDIT_LABEL],
    annotationLabels: [
      /^(?:academic\s+year|school|course\s+type)$/i,
      /^(?:sustainable\s+development\s+goals|pre-requisites|assessment|bibliography|learning\s+format\(s\))$/i,
    ],
    teachingTables,
    programmeRecords,
    isProgrammeHeader(row) {
      const headings = rowLabels(row);
      const programme = headings.indexOf("programme");
      const course = headings.indexOf("course");
      // Alternating key/value rows can also contain both labels.
      return (
        programme >= 0 &&
        course >= 0 &&
        (programmeColumns(headings) !== undefined ||
          Math.abs(programme - course) === 1 ||
          (headings.some(isTeachingLabel) && !headings.some(hasCourseNumber)) ||
          row.children.every((node) => node.tagName === "TH"))
      );
    },
    containsContact(text) {
      // A break can occur between words or inside a role or address.
      const compact = compactContactText(text);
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
    validate(pairs, allowCodeOnly) {
      // A standalone CSS code can conflict with the header but cannot tie
      // an unrelated title to a course without a labelled row.
      const codes = new Set<string>();
      const titles: string[] = [];
      for (const { label, value } of pairs) {
        if (CODE_LABEL.test(label)) {
          if (value.includes("\n"))
            return { field: "code", reason: "unlocatable_evidence" };
          codes.add(normalizeLine(value).toUpperCase());
        } else if (COURSE_LABEL.test(label)) {
          const prefix = COURSE_PREFIX.exec(value);
          if (!prefix?.[1])
            return { field: "code", reason: "unlocatable_evidence" };
          codes.add(prefix[1]);
          const title = value.slice(prefix[0].length);
          if (!/\p{L}/u.test(title))
            return { field: "title", reason: "unlocatable_evidence" };
          titles.push(title);
        } else titles.push(value);
      }
      for (const [field, values] of [
        ["code", [...codes]],
        ["title", titles],
      ] as const) {
        if (!values.length) {
          // A damaged Course row already failed above. An absent title still
          // limits credit attribution and AR-13, but has no citation to lose.
          if (field === "title") {
            if (allowCodeOnly && pairs.length === 1) return null;
            return { field, reason: "missing" };
          }
          return { field, reason: "unlocatable_evidence" };
        }
        for (const value of values) {
          const reason = identityValueIssue(value);
          if (reason) return { field, reason };
        }
      }
      if (codes.size > 1)
        return { field: "code", reason: "multiple_course_codes" };
      return titles.length > 1
        ? { field: "title", reason: "conflicting_values" }
        : null;
    },
  },
};

function normalizePolimiText(text: string) {
  return text
    .replace(POLIMI_INLINE_FOOTER_DATE_PATTERN, "")
    .split("\n")
    .map((line) => normalizeLine(line))
    .filter(
      (line) =>
        line && !POLIMI_FOOTER_DATE_LINE_PATTERNS.some((re) => re.test(line)),
    )
    .join("\n");
}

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
    const general = parsed.sectionsWithProgrammes
      ? sanitizeDocumentPii(
          { ...parsed.document, sections: parsed.sectionsWithProgrammes },
          polimiExtractionProfile.pii,
        ).document
      : document;
    const text = normalizePolimiText(
      general.sections
        .map(({ heading, text }) => (heading ? `${heading}\n${text}` : text))
        .join("\n"),
    );
    const coverage = parsed.checkCourseSections?.(document);
    const projection = projectHtmlEvidence(
      text,
      document,
      polimiExtractionProfile,
      parsed,
      normalizePolimiText,
    );
    // Even an empty partial projection must not fall back to the file hash.
    const partial = Boolean(
      coverage?.partial ||
        projection.partial ||
        (!text && parsed.sectionsWithProgrammes),
    );
    return text || partial ? { text: projection.text, partial } : null;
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
  /\b(?:lecturer(?:\(s\)|s)?|docent[ei]|titolar[ei]|co-?titolar[ei])\b/i;

const MANIFESTO_TITLE_HEADER =
  /^(?:course\s+title|course|insegnamento|denominazione)$/i;
const MANIFESTO_CODE_HEADER =
  /^(?:id\s+code|course\s+code|code|cod\.?|codice)$/i;
const MANIFESTO_OTHER_HEADER =
  /^(?:cfu|ects|credits?(?:\s*\(cfu(?:\s*\/\s*ects)?\))?|period|periodo|semester|semestre|ssd)$/i;
const MANIFESTO_GUIDE_LINK =
  /SchedaPublic\.do|id_servizio=178|EVN_DETTAGLIO_RIGA_MANIFESTO/i;

type ManifestoCell = {
  node: HTMLElement;
  start: number;
  end: number;
  rowEnd: number;
};

type ManifestoHeaderState = {
  width: number;
  teacherCols: Set<number>;
  titleCols: Map<number, number>;
  codeCols: Set<number>;
  creditCols: Set<number>;
  identifiedCols: Set<number>;
};

function parseSpan(cell: HTMLElement, attr: "colspan" | "rowspan"): number {
  const parsed = Number(
    /^\+?\d+/.exec(cell.getAttribute(attr)?.trim() ?? "")?.[0] ?? 1,
  );
  if (!Number.isFinite(parsed)) return 1;
  return attr === "colspan"
    ? Math.max(1, Math.min(parsed, 1_000))
    : Math.max(0, Math.min(parsed, 65_534));
}

function isManifestoTeacherHeader(text: string): boolean {
  text = text.replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "");
  return (
    Boolean(text) &&
    !COURSE_PREFIX.test(text) &&
    (POLIMI_TEACHER_HEADER_PATTERN.test(text) || isTeachingLabel(text))
  );
}

function isManifestoHeaderLabel(label: string) {
  return (
    MANIFESTO_CODE_HEADER.test(label) ||
    MANIFESTO_TITLE_HEADER.test(label) ||
    MANIFESTO_OTHER_HEADER.test(label)
  );
}

function isManifestoGuideLink(anchor: HTMLElement): boolean {
  return MANIFESTO_GUIDE_LINK.test(anchor.getAttribute("href") ?? "");
}

function layoutManifestoRows(rows: readonly HTMLElement[]) {
  const placedRows: { cells: ManifestoCell[]; width: number }[] = [];
  const occupied = new Map<number, number>();
  const expiring = new Map<number, ManifestoCell[]>();
  let group: HTMLElement | null = null;
  for (const [rowIndex, row] of rows.entries()) {
    if (row.parentNode !== group) {
      group = row.parentNode;
      occupied.clear();
      expiring.clear();
    }
    // Count each span once, even at the right edge. Scanning every trailing
    // column on every row would multiply a large colspan by its rowspan.
    for (const { start, end } of expiring.get(rowIndex) ?? []) {
      for (let c = start; c < end; c++) {
        if (occupied.get(c) === rowIndex) occupied.delete(c);
      }
    }
    expiring.delete(rowIndex);
    let width = occupied.size;
    const direct = row
      .querySelectorAll("th, td")
      .filter((cell) => cell.parentNode === row);
    const placed: ManifestoCell[] = [];
    let col = 0;
    for (const node of direct) {
      while ((occupied.get(col) ?? 0) > rowIndex) col++;
      const start = col;
      const end = start + parseSpan(node, "colspan");
      width += end - start;
      const rowSpan = parseSpan(node, "rowspan");
      const rowEnd =
        rowSpan === 0 ? rows.length : rowIndex + Math.max(1, rowSpan);
      const cell = { node, start, end, rowEnd };
      if (rowEnd > rowIndex + 1) {
        const spans = expiring.get(rowEnd) ?? [];
        spans.push(cell);
        expiring.set(rowEnd, spans);
        for (let c = start; c < end; c++) {
          occupied.set(c, Math.max(occupied.get(c) ?? 0, rowEnd));
        }
      }
      placed.push(cell);
      col = end;
    }
    placedRows.push({ cells: placed, width });
  }
  return placedRows;
}

function classifyManifestoRow(
  row: HTMLElement,
  placed: readonly ManifestoCell[],
  rowIndex: number,
  headerRowSpanEnd: number,
  colspanCols: ReadonlySet<number>,
): "data" | "header" | "banner" {
  if (placed.length === 0) return "banner";
  if (
    row
      .querySelectorAll("a[href]")
      .some((a) => a.closest("tr") === row && isManifestoGuideLink(a))
  ) {
    return "data";
  }
  const texts = placed.map(({ node }) => normalizeLine(node.text));
  if (texts.some((t) => /^\d{5,8}$/.test(t) || COURSE_PREFIX.test(t))) {
    return "data";
  }
  const hasTeacher = texts.some(isManifestoTeacherHeader);
  const knownCount = texts.filter((t) =>
    isManifestoHeaderLabel(normalizePiiLabel(t)),
  ).length;
  const only = placed.length === 1 ? placed[0] : undefined;
  if (only && only.end - only.start > 1 && !hasTeacher) {
    return "banner";
  }
  if (row.parentNode?.tagName === "THEAD") return "header";
  if (
    placed.some(
      ({ node }) =>
        node.tagName === "TH" &&
        !/^row(?:group)?$/i.test(node.getAttribute("scope")?.trim() ?? ""),
    )
  ) {
    return "header";
  }
  if (hasTeacher || knownCount >= 2 || headerRowSpanEnd > rowIndex) {
    return "header";
  }
  if (
    colspanCols.size > 0 &&
    !texts.some((t) => /^\d{1,2}(?:[.,]\d+)?(?:\s*(?:cfu|ects))?$/i.test(t)) &&
    placed.some(({ node }) => normalizeLine(node.text).length > 0) &&
    placed.every(
      ({ node, start, end }) =>
        normalizeLine(node.text).length === 0 ||
        Array.from({ length: end - start }, (_, i) => start + i).every((c) =>
          colspanCols.has(c),
        ),
    )
  ) {
    return "header";
  }
  return "data";
}

function updateManifestoHeader(
  header: ManifestoHeaderState,
  placed: readonly ManifestoCell[],
  level: number,
): void {
  for (const { node, start, end } of placed) {
    if (end > header.width) header.width = end;
    const text = normalizeLine(node.text);
    const label = normalizePiiLabel(text);
    const teacher = isManifestoTeacherHeader(text);
    const title = !teacher && MANIFESTO_TITLE_HEADER.test(label);
    for (let c = start; c < end; c++) {
      if (teacher) {
        header.teacherCols.add(c);
        header.titleCols.delete(c);
        header.codeCols.delete(c);
        header.creditCols.delete(c);
        header.identifiedCols.add(c);
      } else if (!header.teacherCols.has(c)) {
        if (title) header.titleCols.set(c, level);
        else if (label) header.titleCols.delete(c);
        if (MANIFESTO_CODE_HEADER.test(label)) header.codeCols.add(c);
        else if (label) header.codeCols.delete(c);
        if (
          end === start + 1 &&
          (CREDIT_LABEL.test(label) ||
            DUAL_CREDIT_LABEL.test(label) ||
            /^ects$/i.test(label))
        )
          header.creditCols.add(c);
        else if (label) header.creditCols.delete(c);
        if (end === start + 1 && isManifestoHeaderLabel(label))
          header.identifiedCols.add(c);
        else if (label) header.identifiedCols.delete(c);
      }
    }
  }
}

// A section or a partial heading can add private columns, but cannot
// declassify a previous one. Validate the whole grid against its first row.
function acceptManifestoHeader(
  current: ManifestoHeaderState | null,
  candidate: ManifestoHeaderState,
  width: number,
) {
  if (
    !current?.teacherCols.size ||
    (candidate.width === width &&
      candidate.identifiedCols.size === width &&
      candidate.codeCols.size === 1 &&
      candidate.titleCols.size === 1)
  )
    return candidate;
  for (const column of candidate.teacherCols) {
    current.teacherCols.add(column);
    current.titleCols.delete(column);
    current.codeCols.delete(column);
    current.creditCols.delete(column);
  }
  return current;
}

// A single empty spacer between a staff column and the final CFU column
// does not shift any name into a public field. Reject all other shifts.
function creditAfterSpacer(
  cells: ManifestoCell[],
  header: ManifestoHeaderState,
) {
  const spacer = cells.at(-2);
  const last = cells.at(-1);
  if (
    !spacer ||
    !last ||
    cells.length !== header.width + 1 ||
    !cells.every(({ start, end }, i) => start === i && end === i + 1) ||
    !header.teacherCols.has(spacer.start - 1) ||
    !header.creditCols.has(spacer.start) ||
    header.creditCols.size !== 1 ||
    last.node.children.length
  )
    return null;
  const text = normalizeLine(last.node.text);
  const staff = cells.at(-3);
  const empty = (cell: ManifestoCell) =>
    !cell.node.children.length && !normalizeLine(cell.node.text);
  if (empty(spacer) && /^\d{1,2}(?:[.,]\d+)?$/.test(text)) return text;
  return (empty(spacer) || (staff && empty(staff))) &&
    /^\d{1,2}(?:[.,]\d+)?\s*(?:cfu|ects)$/i.test(text)
    ? text
    : null;
}

function cleanManifestoText(raw: string): string {
  if (!raw) return "";
  const scrubbed = scrubPiiText(raw, polimiExtractionProfile.pii);
  if (
    sumPiiBreakdown(scrubbed.breakdown) > 0 ||
    isManifestoTeacherHeader(raw)
  ) {
    return "";
  }
  return scrubbed.text;
}

function resolveManifestoTitle(
  surviving: readonly ManifestoCell[],
  header: ManifestoHeaderState | null,
  link: HTMLElement,
  linkCell: ManifestoCell,
  code: string,
  requireLinkedTitle: boolean,
): string {
  const linked = normalizeLine(link.text);
  const linkTitle = cleanManifestoText(linked);
  // Neither padding nor an icon identifies the adjacent text as a title.
  if (
    requireLinkedTitle &&
    (!/\p{L}/u.test(linkTitle) || linked !== normalizeLine(linkCell.node.text))
  )
    return "";
  if (linkTitle && linkTitle !== code && !/^\d{5,8}$/.test(linkTitle)) {
    return linkTitle;
  }

  if (header && header.titleCols.size > 0) {
    const maxLevel = Math.max(...header.titleCols.values());
    const deepest = new Set(
      [...header.titleCols.entries()]
        .filter(([, level]) => level === maxLevel)
        .map(([col]) => col),
    );
    const candidates: string[] = [];
    for (const cell of surviving) {
      const cols = Array.from(
        { length: cell.end - cell.start },
        (_, i) => cell.start + i,
      );
      if (!cols.some((c) => deepest.has(c))) continue;
      if (!cols.every((c) => header.titleCols.has(c))) return "";
      // A plain empty anchor can only identify text in its own cell.
      if (header.teacherCols.size && cell !== linkCell) return "";
      const text = cleanManifestoText(normalizeLine(cell.node.text));
      if (text && text !== code && !/^\d{5,8}$/.test(text)) {
        candidates.push(text);
      }
    }
    const distinct = new Set(candidates);
    return distinct.size === 1 ? (candidates[0] ?? "") : "";
  }

  const ownText = cleanManifestoText(normalizeLine(linkCell.node.text));
  if (ownText && ownText !== code && !/^\d{5,8}$/.test(ownText)) {
    return ownText;
  }
  return "";
}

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

  const guides: PolimiDiscoveredGuide[] = [];
  const seenUrls = new Set<string>();

  // The selector returns a snapshot, including tables in cells removed later.
  const privateTables = new WeakSet<HTMLElement>();
  for (const table of root.querySelectorAll("table")) {
    if (privateTables.has(table)) continue;
    const rows = table
      .querySelectorAll("tr")
      .filter((r) => r.closest("table") === table);
    const placedRows = layoutManifestoRows(rows);
    let header: ManifestoHeaderState | null = null;
    let pendingHeader: ManifestoHeaderState | null = null;
    let headerRowSpanEnd = 0;
    let colspanCols = new Set<number>();

    for (const [rowIndex, row] of rows.entries()) {
      const layout = placedRows[rowIndex];
      if (!layout) continue;
      const placed = layout.cells;
      const kind = classifyManifestoRow(
        row,
        placed,
        rowIndex,
        headerRowSpanEnd,
        colspanCols,
      );
      if (kind === "banner") continue;
      if (kind === "header") {
        pendingHeader ??= {
          width: 0,
          teacherCols: new Set(),
          titleCols: new Map(),
          codeCols: new Set(),
          creditCols: new Set(),
          identifiedCols: new Set(),
        };
        updateManifestoHeader(pendingHeader, placed, rowIndex);
        colspanCols = new Set<number>();
        for (const cell of placed) {
          headerRowSpanEnd = Math.max(headerRowSpanEnd, cell.rowEnd);
          if (cell.end - cell.start > 1) {
            for (let c = cell.start; c < cell.end; c++) colspanCols.add(c);
          }
        }
        continue;
      }

      if (pendingHeader) {
        header = acceptManifestoHeader(header, pendingHeader, layout.width);
        pendingHeader = null;
      }
      headerRowSpanEnd = 0;
      colspanCols = new Set<number>();

      const hasTeacherCols = (header?.teacherCols.size ?? 0) > 0;
      const minTeacherCol = hasTeacherCols
        ? Math.min(...(header?.teacherCols ?? []))
        : Number.POSITIVE_INFINITY;
      const shifted =
        hasTeacherCols && header !== null && layout.width !== header.width;

      const surviving: ManifestoCell[] = [];
      const spacerCredit =
        header && shifted ? creditAfterSpacer(placed, header) : null;
      for (const cell of placed) {
        const overlapsTeacher =
          (shifted && cell.end > Math.min(2, minTeacherCol)) ||
          (header !== null &&
            Array.from(
              { length: cell.end - cell.start },
              (_, i) => cell.start + i,
            ).some((c) => header?.teacherCols.has(c)));
        if (overlapsTeacher) {
          for (const nested of cell.node.querySelectorAll("table"))
            privateTables.add(nested);
          if (normalizeLine(cell.node.text)) droppedTeacherCells++;
          cell.node.remove();
          continue;
        }
        surviving.push(cell);
      }

      let linkMatch: { link: HTMLElement; cell: ManifestoCell } | null = null;
      for (const cell of surviving) {
        const found = cell.node
          .querySelectorAll("a[href]")
          .find((a) => a.closest("tr") === row && isManifestoGuideLink(a));
        if (found) {
          linkMatch = { link: found, cell };
          break;
        }
      }
      if (!linkMatch) continue;

      const href = linkMatch.link.getAttribute("href")?.trim();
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

      // A short or long row can put staff under the title header. Only
      // retain the intact code/title prefix when the guide link confirms
      // the entire title. A unit alone cannot disambiguate a staff cell.
      if (shifted) {
        const [codeCell, titleCell] = surviving;
        if (
          !codeCell ||
          !titleCell ||
          titleCell !== linkMatch.cell ||
          !header?.titleCols.has(titleCell.start)
        )
          continue;
        const code = cleanManifestoText(normalizeLine(codeCell.node.text));
        const linked = normalizeLine(linkMatch.link.text);
        const title = cleanManifestoText(linked);
        if (
          !/^\d{5,8}$/.test(code) ||
          !/\p{L}/u.test(title) ||
          linked !== normalizeLine(titleCell.node.text)
        )
          continue;
        const credits = spacerCredit;
        seenUrls.add(resolved);
        guides.push({ code, title, credits, period: null, guideUrl: resolved });
        continue;
      }

      const cells = surviving
        .map(({ node }) => cleanManifestoText(normalizeLine(node.text)))
        .filter(Boolean);
      // Never promote a neighbouring value when the declared code is missing.
      const codeCell = header?.codeCols.size
        ? surviving.find(
            ({ start, end }) =>
              end === start + 1 && header?.codeCols.has(start),
          )
        : undefined;
      const code = header?.codeCols.size
        ? cleanManifestoText(normalizeLine(codeCell?.node.text ?? ""))
        : (cells.find((c) => /^\d{5,8}$/.test(c)) ?? cells[0] ?? "");
      if (hasTeacherCols && !/^\d{5,8}$/.test(code)) continue;
      const creditCols = header?.creditCols;
      const creditCells = creditCols?.size
        ? surviving
            .filter(
              ({ start, end }) => end === start + 1 && creditCols.has(start),
            )
            .map(({ node }) => cleanManifestoText(normalizeLine(node.text)))
        : cells;
      const credits =
        creditCells.find(
          (c) =>
            c !== code && /^\d{1,2}(?:[.,]\d+)?(?:\s*(?:cfu|ects))?$/i.test(c),
        ) ?? null;
      const period =
        cells.find((c) =>
          /\b(?:1st|2nd)\s+sem(?:ester)?\b|\b(?:semester|semestre|annual)\b/i.test(
            c,
          ),
        ) ?? null;
      const title = resolveManifestoTitle(
        surviving,
        header,
        linkMatch.link,
        linkMatch.cell,
        code,
        hasTeacherCols &&
          (linkMatch.link.childNodes.length > 0 ||
            placed.some(({ node }) =>
              /^[\s\p{Cf}\p{Default_Ignorable_Code_Point}]*$/u.test(node.text),
            )),
      );

      if (!code || !title) continue;
      seenUrls.add(resolved);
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
