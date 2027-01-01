import { HTMLElement, type Node, NodeType, parse } from "node-html-parser";
import { originalHtmlSelectors } from "./html-anchors.ts";
import {
  type CourseCreditRow,
  courseCreditHeadingsInterrupted,
  courseCreditScope,
  proveCourseCreditAnchor,
} from "./html-course-credit-anchor.ts";
import { htmlCreditRules } from "./html-credit-declarations.ts";
import {
  captureHtmlCreditIntegrity,
  type HtmlCreditObservations,
} from "./html-credit-integrity.ts";
import { parseHtmlCreditValue } from "./html-credit-values.ts";
import {
  isBoundedPeriodBody,
  isCitableLanguageSubdivision,
  isMaterialNote,
} from "./html-declarations.ts";
import {
  isBarePiiLabel,
  isInlinePiiLine,
  isWrappedNamePart,
  normalizePiiLabel,
  scrubPiiText,
} from "./pii.ts";
import { normalizeLine } from "./text.ts";
import type {
  ConnectorExtractionProfile,
  ExtractedFieldName,
  GuardedHtmlSelector,
  HtmlTextAnchor,
  KeyValuePair,
  ParsedHtmlResult,
  PiiProfileRules,
  QualityIssue,
  RawHtmlSectionAnchors,
  SelectorMatch,
  SoleCredit,
  StructuredDocument,
  StructuredSection,
} from "./types.ts";

export type { ParsedHtmlResult, SelectorMatch } from "./types.ts";

const HEADING_TAGS = new Set(["H1", "H2", "H3", "H4", "H5", "H6"]);
const BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DD",
  "DIV",
  "DL",
  "DT",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
  "TBODY",
  "TD",
  "TFOOT",
  "TH",
  "THEAD",
  "TR",
  "UL",
]);

const NOISE_TAGS = ["script", "style", "noscript", "template", "svg", "iframe"];
const AUTHOR_METADATA = new Set(["author", "dc.creator", "article:author"]);
const CONTACT_PAIR_LABELS = [
  /^(?:(?:tel(?:[eé]fono)?|tfno|tlf|ext)\.?|m[oó]vil|fax|extensi[oó]n)(?: de contacto)?$/iu,
  /^(?:(?:mobile |contact )?phone(?: number)?|mobile)$/iu,
  /^(?:(?:correo(?: electr[oó]nico)?|e-?mail)(?: de contacto)?|contacto)$/iu,
];

export const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_INLINE_IMAGE_DOCUMENT_BYTES = 8 * 1024 * 1024;
export const MAX_HTML_DEPTH = 128;

const CHARSET_FROM_HEADER = /charset\s*=\s*["']?([a-z0-9._-]+)["']?/i;
const META_CHARSET = /<meta[^>]+charset\s*=\s*["']?([a-z0-9._-]+)["']?/i;

function normalizeEncodingLabel(
  raw: string | null | undefined,
): "utf-8" | "iso-8859-1" | "windows-1252" | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  if (lower === "utf-8" || lower === "utf8") return "utf-8";
  if (
    lower === "iso-8859-1" ||
    lower === "iso_8859-1" ||
    lower === "latin1" ||
    lower === "latin-1" ||
    lower === "l1"
  ) {
    return "iso-8859-1";
  }
  if (
    lower === "windows-1252" ||
    lower === "cp1252" ||
    lower === "x-cp1252" ||
    lower === "win-1252"
  ) {
    return "windows-1252";
  }
  return null;
}

/** Decodes HTML bytes honoring Content-Type charset, <meta charset> or profile fallback. */
export function decodeHtmlBytes(
  bytes: Uint8Array,
  contentType?: string | null,
  defaultEncoding: "utf-8" | "iso-8859-1" | "windows-1252" = "utf-8",
): string {
  const fromHeader = normalizeEncodingLabel(
    contentType ? CHARSET_FROM_HEADER.exec(contentType)?.[1] : null,
  );
  if (fromHeader) {
    return new TextDecoder(fromHeader).decode(bytes);
  }

  // Peek at the ASCII prefix (first 2 KiB) to honor <meta charset="...">
  // before choosing the final decoder.
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 2048));
  const fromMeta = normalizeEncodingLabel(META_CHARSET.exec(head)?.[1]);
  const encoding = fromMeta ?? defaultEncoding;
  return new TextDecoder(encoding).decode(bytes);
}

function shouldExcludeLine(line: string, patterns?: RegExp[]): boolean {
  if (!line) return true;
  if (!patterns || patterns.length === 0) return false;
  return patterns.some((re) => {
    re.lastIndex = 0;
    return re.test(line);
  });
}

function matchesAny(text: string, patterns?: RegExp[]): boolean {
  if (!patterns || patterns.length === 0) return false;
  return patterns.some((re) => {
    re.lastIndex = 0;
    return re.test(text);
  });
}

function assertHtmlDepth(root: HTMLElement): void {
  const pending = [{ element: root, depth: 0 }];
  while (pending.length > 0) {
    const next = pending.pop();
    if (!next) break;
    const { element, depth } = next;
    if (depth > MAX_HTML_DEPTH) {
      throw new RangeError("HTML extraction depth limit exceeded");
    }
    for (const child of element.childNodes) {
      if (child.nodeType === NodeType.ELEMENT_NODE) {
        pending.push({ element: child as HTMLElement, depth: depth + 1 });
      }
    }
  }
}

function headingLevel(element: HTMLElement, custom: ReadonlySet<HTMLElement>) {
  if (HEADING_TAGS.has(element.tagName))
    return Number(element.tagName.slice(1));
  return custom.has(element) ? 2 : null;
}

// A DIV can group a private record or an independently labelled block. Its
// closing tag alone cannot end the scope of a language declaration.
function headingScope(
  heading: HTMLElement,
  root: HTMLElement,
  purpose: "block" | "section" = "block",
): HTMLElement {
  let child = heading;
  for (
    let parent = child.parentNode;
    parent && parent !== root;
    parent = parent.parentNode
  ) {
    if (["SECTION", "ARTICLE", "ASIDE", "MAIN"].includes(parent.tagName))
      return parent;
    if (
      purpose === "block" &&
      parent.tagName === "DIV" &&
      parent.childNodes.some(
        (node) =>
          node !== child &&
          (node.nodeType === NodeType.ELEMENT_NODE || normalizeLine(node.text)),
      )
    )
      return parent;
    child = parent;
  }
  return root;
}

function isChapter(node: HTMLElement, root: HTMLElement) {
  return (
    node !== root && ["SECTION", "ARTICLE", "ASIDE"].includes(node.tagName)
  );
}

const ACADEMIC_SECTIONS = [
  "languages",
  "contents",
  "learningOutcomes",
] as const;
type AcademicSection = (typeof ACADEMIC_SECTIONS)[number];

function matchesAcademicField(
  profile: ConnectorExtractionProfile,
  field: AcademicSection,
  title: string,
  pattern: "sectionHeadingPattern" | "labelPattern" = "sectionHeadingPattern",
) {
  return profile.fields[field]?.some(
    (rule) => rule[pattern]?.exec(title)?.[0] === title,
  );
}

type HeadingBlock = {
  level: number;
  scope: HTMLElement;
  block: HTMLElement;
  customTable?: boolean;
};

// A flattened section can include the next chapter. Skip only formatting
// whitespace between a heading or definition term and its own value.
function attachedElement(label: HTMLElement) {
  const next = label.nextSibling;
  if (next?.nodeType === NodeType.TEXT_NODE && normalizeLine(next.text))
    return null;
  return label.nextElementSibling;
}

const NESTED_FIELD = "h1,h2,h3,h4,h5,h6,section,article,aside,main,table,dl";
const DECORATION = "[hidden],[aria-hidden=true]";

// Keep citation text untouched. A decorative glyph carries no evidence,
// and hidden words cannot establish a public field or its value.
function hasHiddenText(node: HTMLElement) {
  return (
    node.closest(DECORATION) ||
    node
      .querySelectorAll(DECORATION)
      .some((item) => /[\p{L}\p{N}]/u.test(item.text))
  );
}

function isFieldLabel(value: string, profile: ConnectorExtractionProfile) {
  const label = normalizePiiLabel(value.split(/[:：]/u, 1)[0] ?? "");
  return Object.values(profile.fields).some((rules) =>
    rules.some(({ labelPattern }) => labelPattern?.test(label)),
  );
}

function localScalar(node: HTMLElement, profile: ConnectorExtractionProfile) {
  if (
    node.closest(DECORATION) ||
    node.querySelector(`${NESTED_FIELD},.row_header,${DECORATION}`)
  )
    return "";
  const lines = extractInlineLinesFromElement(
    node,
    profile.excludeLinePatterns,
  );
  const value = lines[0];
  if (!value || lines.length !== 1 || !/[\p{L}\p{N}]/u.test(value)) return "";
  if (
    isFieldLabel(value, profile) ||
    isInlinePiiLine(value, profile.pii?.inlineLabelPatterns) ||
    scrubPiiText(value, profile.pii).text !== value
  )
    return "";
  return value;
}

function provesLanguage(
  profile: ConnectorExtractionProfile,
  value: string,
  label: string,
) {
  return (
    !!value &&
    typeof profile.collectLanguageEvidence === "function" &&
    !!profile.collectLanguageEvidence(value, label)
  );
}

// Read exactly the attached body with the ordinary section reader. Its
// pairs include inline fields, definitions, row headers and vertical rows.
// A skipped empty slot must never move another value under this heading.
function attachedFieldValue(
  walk: HtmlWalk,
  body: HTMLElement,
  field: AcademicSection | undefined,
) {
  const { profile, staffBlocks } = walk;
  if (!staffBlocks || hasHiddenText(body)) return "";
  let needsPair = false;
  if (body.tagName === "TABLE") {
    const [row, extra] = tableRows(body);
    if (!row || extra) return "";
    const cells = rowCells(row);
    if (cells.length === 1 && cells[0]?.tagName === "TD") {
      needsPair = !!body.querySelector(".row_header");
    } else {
      if (cells.length !== 2 || !isKeyValuePairRow(cells)) return "";
      needsPair = true;
    }
  } else if (body.tagName === "DL") {
    const [term, extra] = body.querySelectorAll("dt");
    if (
      !term ||
      extra ||
      body.querySelectorAll("dd").length !== 1 ||
      attachedElement(term)?.tagName !== "DD"
    )
      return "";
    needsPair = true;
  } else if (
    (body.tagName !== "TD" && !VALUE_CONTAINER_TAGS.has(body.tagName)) ||
    body.classList.contains("row_header") ||
    body.querySelector(".row_header")
  )
    return "";

  const [section] = readHtmlSections(
    { ...walk, scopedRoot: body, selectorFor: () => null },
    new Set(),
    {},
  );
  if (!section) return "";
  const [pair, other] = section.pairs;
  const labelled =
    field &&
    pair &&
    !other &&
    section.lines.length === 1 &&
    matchesAcademicField(profile, field, pair.label, "labelPattern");
  if (needsPair && !labelled) return "";
  const value = labelled ? pair.value : section.text;
  // A second field or a split staff label is not a paragraph of prose.
  for (const { kind } of staffBlocks.fields.read(
    structuredLines(value),
    profile.pii?.inlineLabelPatterns,
  ))
    if (kind !== "text") return "";
  if (scrubPiiText(value, profile.pii).text !== value) return "";
  return value;
}

// A separately labelled block can have any rank. Within the same block
// the rank still distinguishes peers from subordinate headings.
function isAcademicPeer(
  walk: HtmlWalk,
  previous: HeadingBlock | null,
  node: HTMLElement,
  title: string,
  level: number,
) {
  const { profile, scopedRoot } = walk;
  if (
    node.closest("table,dl") ||
    hasHiddenText(node) ||
    (previous &&
      level > previous.level &&
      headingScope(node, scopedRoot) === previous.block)
  )
    return false;
  const attached = attachedElement(node);
  if (!attached) return false;
  // A wrapper is transparent only if it contains this one block and no
  // other text. Never look through a chapter or across sibling blocks.
  let body: HTMLElement = attached;
  while (body.tagName === "DIV" && body.children.length === 1) {
    const child = body.firstElementChild;
    if (
      !child ||
      !["DIV", "TABLE", "DL"].includes(child.tagName) ||
      body.childNodes.some(
        (sibling) => sibling !== child && normalizeLine(sibling.text),
      )
    )
      break;
    body = child;
  }
  // A custom selector can depend on the wrapper itself. Use the headings
  // matched from the document root before projecting this smaller scope.
  const headings = walk.staffBlocks?.headings;
  if (
    body.querySelector(NESTED_FIELD) ||
    (headings?.size &&
      body.querySelectorAll("*").some((child) => headings.has(child)))
  )
    return false;
  const field = ACADEMIC_SECTIONS.find((name) =>
    matchesAcademicField(profile, name, title),
  );
  const method = profile.pii?.htmlTeachingMethod?.method.test(title);
  if (field || method) {
    const value = attachedFieldValue(walk, body, field);
    if (field === "languages") return provesLanguage(profile, value, title);
    if (/\p{L}/u.test(value)) return true;
  }

  // Indexed topic tables and adjacent custom tables need a data row
  // of their own. Labelled metadata must prove its identity separately.
  if (body.tagName !== "TABLE") return false;
  const adjacent =
    previous?.customTable &&
    !HEADING_TAGS.has(node.tagName) &&
    node.parentNode?.previousElementSibling === previous.block;
  if (!field && !method && (!adjacent || isFieldLabel(title, profile)))
    return false;
  const [first, second] = tableRows(body);
  if (!first) return false;
  const cells = rowCells(first);
  if (isHorizontalHeaderRow(first)) {
    // A header names a column. Only its corresponding cell can prove
    // the topic, never another column or the column names themselves.
    const column = cells.findIndex(
      (cell) => normalizeLine(cell.text) === title,
    );
    const value = second && rowCells(second)[column];
    return (
      !!value &&
      value.tagName === "TD" &&
      /\p{L}/u.test(attachedFieldValue(walk, value, field))
    );
  }
  const [key, value] = cells;
  return (
    !!key &&
    !!value &&
    key.tagName === "TD" &&
    value.tagName === "TD" &&
    !!localScalar(key, profile) &&
    /\p{L}/u.test(attachedFieldValue(walk, value, field))
  );
}

// Only an initial code and a complete second identifying field in the
// same record can restart extraction. A period cannot corroborate itself.
function startsCourseRecord(
  node: HTMLElement,
  profile: ConnectorExtractionProfile,
) {
  if (node.tagName !== "DL" && node.tagName !== "TABLE") return false;
  if (node.parentNode?.closest("table, dl") || node.querySelector(NESTED_FIELD))
    return false;
  // Keep the physical slots, including empty cells. A later row group
  // or a value outside the term's own wrapper cannot fill a missing slot.
  const list = node.tagName === "DL";
  const fields = list
    ? node.querySelectorAll("dt").map((term) => [term, attachedElement(term)])
    : tableRows(node).map(rowCells);
  const group = fields[0]?.[0]?.parentNode?.parentNode;
  const creditRules = htmlCreditRules(profile);
  for (const [index, [key, cell, extra]] of fields.entries()) {
    if (!key || key.closest(DECORATION) || key.querySelector(DECORATION))
      return false;
    if (list) {
      // The definition reader only descends through DIV groups.
      let parent = key.parentNode;
      while (parent?.tagName === "DIV") parent = parent.parentNode;
      if (parent !== node) return false;
    } else if (key.parentNode?.parentNode !== group) return false;
    const label = normalizeLine(key.text);
    const code = profile.fields.code?.some(({ labelPattern }) =>
      labelPattern?.test(label),
    );
    const credit = creditRules?.find(({ labelPattern }) =>
      labelPattern?.test(label),
    );
    const language = matchesAcademicField(
      profile,
      "languages",
      label,
      "labelPattern",
    );
    if (!code && index === 0) return false;
    if (!code && !credit && !language) continue;
    const value =
      !extra && cell?.tagName === (list ? "DD" : "TD")
        ? localScalar(cell, profile)
        : "";
    if (code) {
      if (index !== 0 || !/^[\p{L}\p{N}]+(?:[._-][\p{L}\p{N}]+)*$/u.test(value))
        return false;
      continue;
    }
    if (
      credit &&
      parseHtmlCreditValue(
        value,
        credit.defaultCreditSystem,
        credit.htmlCreditFormat,
      ).ok
    )
      return true;
    if (language && provesLanguage(profile, value, label)) return true;
  }
  return false;
}

/** Redacts heading ranges in document order, including across nested wrappers. */
function stripHeadingRanges(
  root: HTMLElement,
  customHeadings: ReadonlySet<HTMLElement>,
  privateRange: (
    element: HTMLElement,
    title: string,
    level: number,
    insidePrivateRange: boolean,
  ) => HTMLElement | "heading" | null,
  policy?:
    | {
        staffWalk: HtmlWalk;
      }
    | {
        isAcademicPeer: (
          element: HTMLElement,
          title: string,
          level: number,
        ) => boolean;
        programmeTables?: ReadonlySet<HTMLElement>;
        incompleteProgrammes?: ReadonlySet<HTMLElement>;
        onWithheldProgramme: () => void;
        isPeriodBlock: (node: HTMLElement) => boolean;
      },
): number {
  const options = policy && "isPeriodBlock" in policy ? policy : undefined;
  const staffWalk =
    policy && "staffWalk" in policy ? policy.staffWalk : undefined;
  const staffProfile = staffWalk?.profile;
  const headedSections = staffProfile ? new Set<HTMLElement>() : undefined;
  let blocked: (HeadingBlock & { ownsSection?: boolean }) | null = null;
  let possibleContinuation = false;
  let dropped = 0;

  const visit = (parent: HTMLElement): boolean => {
    let keepParent = blocked === null && !possibleContinuation;
    parent.childNodes = parent.childNodes.filter((node) => {
      if (node.nodeType !== NodeType.ELEMENT_NODE) {
        return blocked === null && !possibleContinuation;
      }

      const element = node as HTMLElement;
      if (options?.programmeTables?.has(element)) {
        if (blocked !== null) options.onWithheldProgramme();
        else {
          keepParent = true;
          // A heading in the final row can introduce free text outside the
          // table. The confirmed rows do not release that continuation.
          possibleContinuation ||= !!options.incompleteProgrammes?.has(element);
        }
        return blocked === null;
      }
      // The period can share a wrapper with another, still private heading.
      if (possibleContinuation && options?.isPeriodBlock(element))
        possibleContinuation = false;
      if (
        staffProfile &&
        !blocked?.ownsSection &&
        (blocked || possibleContinuation) &&
        startsCourseRecord(element, staffProfile)
      ) {
        blocked = null;
        possibleContinuation = false;
      }
      const level = headingLevel(element, customHeadings);
      if (level !== null) {
        const title = normalizeLine(element.text);
        if (title) {
          if (staffWalk) {
            // A staff chapter owns all descendants. Else only a proven public
            // heading can end the range, even after its container closes.
            if (blocked?.ownsSection) return false;
            if (blocked || possibleContinuation) {
              if (element.closest("table, dl")) return false;
              if (isAcademicPeer(staffWalk, blocked, element, title, level)) {
                blocked = null;
                possibleContinuation = false;
              }
            }
          } else {
            possibleContinuation = false;
            if (
              blocked &&
              (level <= blocked.level ||
                options?.isAcademicPeer(element, title, level))
            )
              blocked = null;
          }
          const scope = privateRange(
            element,
            title,
            level,
            blocked !== null || possibleContinuation,
          );
          if (scope === "heading") {
            dropped++;
            // Keep the boundary. Removing the node would let the leaf-block
            // reader collapse a following paragraph into its parent selector.
            element.childNodes = [];
            return blocked === null;
          }
          if (headedSections) {
            const section = headingScope(element, root, "section");
            if (scope) {
              blocked = {
                level,
                scope: section,
                block: headingScope(element, root),
                customTable:
                  customHeadings.has(element) &&
                  element.nextElementSibling?.tagName === "TABLE",
                ownsSection:
                  isChapter(section, root) && !headedSections.has(section),
              };
            }
            if (!element.closest("table, dl")) headedSections.add(section);
          } else if (!blocked && scope)
            blocked = { level, scope, block: scope };
          if (blocked !== null) dropped++;
        }
        if (blocked !== null || (staffProfile && possibleContinuation))
          return false;
      } else if (!visit(element)) {
        return false;
      }
      keepParent = true;
      return true;
    });
    if (parent === blocked?.scope) {
      blocked = null;
      // Only a new heading or independently verified structure can separate
      // a subsequent value from a staff entry split across containers.
      possibleContinuation = !!policy;
    }
    return keepParent;
  };

  visit(root);
  return dropped;
}

function rowCells(row: HTMLElement): HTMLElement[] {
  return row.childNodes.filter(
    (node): node is HTMLElement =>
      node.nodeType === NodeType.ELEMENT_NODE &&
      ((node as HTMLElement).tagName === "TH" ||
        (node as HTMLElement).tagName === "TD"),
  );
}

function tableRows(table: HTMLElement): HTMLElement[] {
  return table
    .querySelectorAll("tr")
    .filter((row) => row.closest("table") === table);
}

function stripPiiDlChildren(
  container: HTMLElement,
  patterns: RegExp[],
  isGroupDiv: boolean,
  structuredFields?: StructuredFields,
  excludeLinePatterns?: RegExp[],
): number {
  let dropped = 0;
  let privateTerm = false;

  container.childNodes = container.childNodes.filter((node) => {
    if (node.nodeType === NodeType.TEXT_NODE) {
      if (isGroupDiv && privateTerm) {
        if (normalizeLine(node.text)) dropped++;
        return false;
      }
      return true;
    }
    if (node.nodeType !== NodeType.ELEMENT_NODE) return true;

    const item = node as HTMLElement;
    const tag = item.tagName.toUpperCase();
    if (tag === "DIV") {
      privateTerm = false;
      dropped += stripPiiDlChildren(
        item,
        patterns,
        true,
        structuredFields,
        excludeLinePatterns,
      );
      return item.childNodes.some((child) =>
        child.nodeType === NodeType.ELEMENT_NODE
          ? true
          : child.nodeType === NodeType.TEXT_NODE &&
            normalizeLine(child.text).length > 0,
      );
    }
    if (tag === "DT") {
      const fields = structuredFields?.classify(
        item,
        patterns,
        excludeLinePatterns,
      );
      privateTerm =
        fields?.privateField ??
        isInlinePiiLine(normalizePiiLabel(item.text), patterns);
      return !privateTerm || Boolean(fields?.hasAcademic);
    }
    if (tag === "DD") {
      if (privateTerm) {
        if (normalizeLine(item.text)) dropped++;
        if (structuredFields?.protectStaffLists) {
          structuredFields.recordStaffEnd(item, item, true);
          return true;
        }
        return false;
      }
      return true;
    }
    if (isGroupDiv && privateTerm) {
      if (normalizeLine(item.text)) dropped++;
      return false;
    }
    return true;
  });

  return dropped;
}

function nameParagraphText(text: string) {
  return text
    .replace(/[\s\p{Cf}\p{Default_Ignorable_Code_Point}]+/gu, " ")
    .trim();
}

// Only a complete label can start a private field. An isolated prefix may
// belong to a course topic and must not consume the next paragraph.
function joinNameLabelParagraphs(first: HTMLElement, patterns: RegExp[]) {
  const previous: { node: HTMLElement; text: string }[] = [];
  for (const node of first.parentNode?.childNodes ?? []) {
    if (!(node instanceof HTMLElement) && !nameParagraphText(node.text))
      continue;
    if (!(node instanceof HTMLElement) || node.tagName !== "P") {
      previous.length = 0;
      continue;
    }
    const text = nameParagraphText(node.text);
    if (!text) continue;
    // Same 80-character label bound as isInlinePiiLine plus the boundary.
    const tail = text.slice(0, 81);
    let prefix = "";
    let start = previous.length;
    for (let i = start - 1; i >= 0; i--) {
      const part = previous[i]?.text;
      if (!part || part.length + prefix.length >= 80) break;
      prefix = part + prefix;
      // The role itself must extend into this paragraph, not just its value.
      const candidate = prefix + tail;
      if (
        patterns.some(
          (role) => (role.exec(candidate)?.[0].length ?? 0) > prefix.length,
        )
      )
        start = i;
    }
    const parts = previous.splice(start);
    for (const part of parts.reverse()) {
      node.prepend(...part.node.childNodes);
    }
    previous.push({
      node,
      text: parts.length ? nameParagraphText(node.text) : text,
    });
  }
}

function isTeachingSentence(node: HTMLElement, role: string, rest: string) {
  const first = node.firstChild;
  if (
    first?.nodeType !== NodeType.TEXT_NODE ||
    /[\r\n]/u.test(node.text.trim()) ||
    !/^\p{L}+$/u.test(role) ||
    !/^ \p{Ll}{2,}(?: \p{Ll}+)* \p{Ll}{2,}[.!?]$/u.test(rest)
  )
    return false;

  // A suffix alone is never evidence of a predicate.
  const verb =
    /^ (?:explains|presents|introduces|discusses|demonstrates|teaches|covers|describes|illustrates|shows|compares|evaluates|motivates|analy[sz]es|defines|derives|applies|reviews|examines|summari[sz]es|proves)(?= )/u.exec(
      rest,
    )?.[0];
  if (node.childNodes.length === 1)
    return (
      !!verb ||
      / (?:a|an|the|and|or|of|for|in|with|to|on|one|two|three|four|five|six|seven|eight|nine|ten|several|multiple) /u.test(
        rest,
      )
    );

  // Emphasis can format the object, but the role and predicate must still
  // be contiguous plain text. Breaks and joined labels delimit staff fields.
  return (
    !!verb &&
    nameParagraphText(first.text).startsWith(role + verb) &&
    node.children.length > 0 &&
    node.children.every(
      (child) =>
        /^(?:EM|STRONG|I|B)$/.test(child.tagName) &&
        child.children.length === 0,
    )
  );
}

function startsNameParagraph(node: HTMLElement, text: string, roles: RegExp[]) {
  for (const pattern of roles) {
    const role = pattern.exec(text)?.[0];
    if (role && !isTeachingSentence(node, role, text.slice(role.length)))
      return true;
  }
  return false;
}

// A final qualification may lack a comma or full stop. Recognize degrees
// written in capitals before considering an acronym in the next paragraph.
function endsWithQualification(line: string) {
  return /[\s,;(](?:ph\.?d|dphil|[mb]\.?sc|[mb]\.?eng|[mb]\.?ed|ll\.?[mbd]|mba|md|mph|jd|dds|dmd|dvm|p\.?m\.?p|prof(?:\.?ssa)?|dott(?:\.?ssa)?|arch|dr|ing)\.?\)?$/iu.test(
    line.replace(/\)[.,;:]$/u, ")"),
  );
}

// Only inside an explicit staff field. A title can be abbreviated on
// its own or after a qualifier, before the next part of the name.
function hasTitle(line: string, afterQualification: boolean) {
  // After a qualified entry, a sentence-case phrase with a bare acronym
  // can resume the syllabus. A standalone or punctuated title cannot.
  if (
    afterQualification &&
    /^(?:(?:Advanced|Graph|Network|Data|Computer|Numerical|Distributed|Database|Software|Linear|Statistical|Mathematical|Machine learning) )?(?:[Mm]odels|[Aa]lgorithms|[Nn]etworks|[Ss]ystems|[Mm]ethods|[Pp]rotocols|[Tt]heory|[Tt]ransforms|[Ss]tructures|[Dd]atabases) \(\p{Lu}{3,}\)\.?$/u.test(
      line,
    )
  )
    return false;
  // Punctuation outside a parenthetical qualifier belongs to the entry.
  // Match its structure independently of the spelling of the degree.
  const qualifier = /[,;]?\s*\(([\p{L}\p{M}. -]+)\)[.,;:]?$/u.exec(line);
  if (
    qualifier &&
    /[\p{Lu}.]/u.test(qualifier[1] ?? "") &&
    (qualifier.index === 0 || isWrappedNamePart(line.slice(0, qualifier.index)))
  )
    return true;
  return (
    /[,;]\s*\p{Lu}\p{L}*(?:\.\p{L}+)*\.$/u.test(line) ||
    /^(?:[\p{L}\p{M}’'-]+ )*[\p{L}\p{M}’'-]+\.(?=.)/u.test(line) ||
    /^[\p{L}\p{M}’'-]+\.$/u.test(line)
  );
}

function isNameBlock(node: HTMLElement | null) {
  return node?.tagName === "P" || node?.tagName === "DIV";
}

// A numbered entry can move the rest of a staff field from the paragraph
// pass to the structural walk. Carry the same qualification context with it.
function nameContinuation() {
  let afterQualification = false;
  const privateSuffixes = new Set<string>();
  return (line: string, required: boolean) => {
    if (!line) return true;
    if (!required && /^(?:Topic|Argomento)\s*:\s*\S/iu.test(line)) return false;
    const suffix = /\(([\p{Lu}.]{2,})\)[.,;:]?$/u
      .exec(line)?.[1]
      ?.replaceAll(".", "");
    const qualified =
      endsWithQualification(line) || (!!suffix && privateSuffixes.has(suffix));
    if (
      !required &&
      !isWrappedNamePart(line) &&
      !qualified &&
      !hasTitle(line, afterQualification)
    )
      return false;
    if (suffix) privateSuffixes.add(suffix);
    afterQualification = qualified || !!suffix;
    return true;
  };
}

// A name label can be a heading between two academic paragraphs. Remove the
// field before reading heading ranges, including surnames wrapped in extra P's.
function stripHtmlNames(
  root: HTMLElement,
  patterns?: RegExp[],
  roles?: RegExp[],
  structuredFields?: StructuredFields,
  followedLabels?: RegExp[],
) {
  let dropped = 0;
  let ambiguous = false;
  if (!patterns?.length) return { dropped, ambiguous };
  const read = roles ? nameParagraphText : normalizeLine;
  for (const label of root.querySelectorAll("h1,h2,h3,h4,h5,h6,p")) {
    const text = read(label.text);
    if (
      !isInlinePiiLine(text, patterns) &&
      !(
        roles &&
        label.tagName === "P" &&
        startsNameParagraph(label, text, roles)
      )
    )
      continue;
    // Removing it here would hide whose name goes on in the next block.
    if (isInlinePiiLine(text, followedLabels)) continue;
    let node = label.nextElementSibling;
    let awaitingValue = isBarePiiLabel(
      roles ? text.replace(/[–—/-]$/, "") : text,
      patterns,
    );
    if (awaitingValue && !isNameBlock(node)) continue;
    // Keep the position, never the text, until the structural walk. Even a
    // filled role can start a list outside this paragraph or its wrapper.
    const staffParagraph =
      roles && label.tagName === "P" && structuredFields?.protectStaffLists;
    if (!staffParagraph) label.remove();
    dropped++;
    // A filled heading ends at the heading boundary. Paragraphs can wrap.
    if (!awaitingValue && label.tagName !== "P") continue;
    const endsInIndex = staffParagraph && ROLE_INDEX.test(text);
    if (endsInIndex) node = null;
    const continuation = roles ? nameContinuation() : undefined;
    while (node && isNameBlock(node)) {
      if (node.querySelector("h1,h2,h3,h4,h5,h6,table")) break;
      const line = read(node.text);
      // Leave the entire first entry (including a split index) for the
      // same corroboration check as all subsequent entries.
      if (staffParagraph) {
        const lines = extractInlineLinesFromElement(node);
        const first = lines[0] ?? "";
        if (
          LIST_INDEX.test(first) ||
          NUMBERING.test(first) ||
          structuredFields.read(lines).next().value?.kind === "academic"
        )
          break;
      }
      if (
        continuation
          ? !continuation(line, awaitingValue)
          : !awaitingValue && !isWrappedNamePart(line)
      )
        break;
      if (!awaitingValue) ambiguous = true;
      const next = node.nextElementSibling;
      node.remove();
      node = next;
      if (line) awaitingValue = false;
    }
    if (staffParagraph)
      structuredFields.recordStaffEnd(
        label,
        label,
        true,
        endsInIndex ? "index" : awaitingValue ? "bare" : "entry",
        continuation,
      );
  }
  return { dropped, ambiguous };
}

function isRowHeader(node: HTMLElement): boolean {
  const scope = node.getAttribute("scope")?.trim().toLowerCase();
  return scope === "row" || scope === "rowgroup";
}

function isColumnScope(node: HTMLElement): boolean {
  return /^col(?:group)?$/iu.test(node.getAttribute("scope")?.trim() ?? "");
}

function isKeyValuePairRow(cells: readonly HTMLElement[]): boolean {
  return (
    cells.length >= 2 &&
    cells.length % 2 === 0 &&
    cells.every((cell, index) =>
      index % 2 === 0
        ? cell.tagName === "TD" ||
          (cell.tagName === "TH" && !isColumnScope(cell))
        : cell.tagName === "TD",
    ) &&
    cells.every((cell) => cell.querySelector(".row_header") === null)
  );
}

function isVerticalThTdRow(cells: readonly HTMLElement[]): boolean {
  return (
    isKeyValuePairRow(cells) && cells.some((cell) => cell.tagName === "TH")
  );
}

function isHorizontalHeaderRow(row: HTMLElement): boolean {
  const cells = rowCells(row);
  if (cells.some(isColumnScope)) return true;
  if (cells.length < 2 || isVerticalThTdRow(cells)) return false;
  return (
    row.parentNode?.tagName === "THEAD" ||
    cells.some((cell) => cell.tagName === "TH")
  );
}

function hasHorizontalHeaderRow(table: HTMLElement): boolean {
  return tableRows(table).some((row) => isHorizontalHeaderRow(row));
}

type StructuredField = {
  start: number;
  end: number;
  kind: "academic" | "staff" | "bareStaff" | "text";
};

type StructuredFields = ReturnType<typeof structuredFieldReader>;

function structuredLines(text: string): string[] {
  return text
    .split("\n")
    .map((part) => part.trim())
    .filter(Boolean);
}

function structuredFieldReader(
  academicLabels: RegExp[],
  contents: ConnectorExtractionProfile["fields"]["contents"],
  staffListEvidence: "previous" | "section" | undefined,
  inlineValues?: RegExp[],
  teaching?: NonNullable<
    ConnectorExtractionProfile["pii"]
  >["htmlTeachingMethod"],
  resumeAfterStaff?: (line: string, nodes?: readonly Node[]) => boolean,
) {
  const protectStaffLists = staffListEvidence !== undefined;
  const hours = /^hours$/i;
  const academic = [
    ...academicLabels,
    hours,
    /^form\s+of\s+verification$/i,
    /^(?:course\s+)?assessment(?:\s+(?:methods?|criteria))?$/i,
  ];
  const compiled = new Map<RegExp, RegExp>();

  // Match at a line boundary only. Multiline anchors delimit complete labels
  // while the profile's whitespace can span any number of breaks. Never build
  // or retry successively longer prefixes of an unrecognized paragraph.
  function matchEnd(
    patterns: RegExp[] | undefined,
    text: string,
    start: number,
  ) {
    let end = start;
    for (const pattern of patterns ?? []) {
      let matcher = compiled.get(pattern);
      if (!matcher) {
        matcher = new RegExp(
          pattern.source,
          `${pattern.flags.replace(/[gmy]/g, "")}my`,
        );
        compiled.set(pattern, matcher);
      }
      matcher.lastIndex = start;
      if (matcher.test(text)) end = Math.max(end, matcher.lastIndex);
    }
    return end;
  }

  function* read(
    lines: string[],
    staff?: RegExp[],
    entries?: readonly { nodes: Node[] }[],
  ): Generator<StructuredField> {
    // Let an anchored label end before an inline value. Keep the colon in
    // the matching copy so a label cannot extend through it into the value.
    const parts = lines.map((line) => line.replace(/ ?([:：])/, "\n$1"));
    const text = parts.join("\n");
    let offset = 0;
    let inStaff = false;
    for (let start = 0; start < lines.length; ) {
      const label = matchEnd(staff, text, offset);
      const matched = label > offset ? label : matchEnd(academic, text, offset);
      const isAcademic = matched > label;
      // A bare role takes precedence over value patterns that could consume
      // the next academic field as a space-separated name.
      let limit =
        matched > offset ? matched : matchEnd(inlineValues, text, offset);
      // An independently labelled academic field ends the current value,
      // even when the source separates both fields with a single break.
      if (
        protectStaffLists &&
        matched === offset &&
        limit > offset &&
        start + 1 < parts.length
      ) {
        const line = parts[start] ?? "";
        const next = offset + line.length + 1;
        if (
          (matchEnd(academic, text, next) > next ||
            (teaching?.method.test(line) &&
              teaching.topic.test(parts[start + 1] ?? "") &&
              start + 2 === parts.length)) &&
          matchEnd(inlineValues, line, 0) === 0
        )
          limit = offset;
      }
      const isStaff = !isAcademic && limit > offset;
      let end = start;
      do {
        offset += (parts[end]?.length ?? 0) + 1;
        end++;
      } while (end < lines.length && offset < limit);
      let kind: StructuredField["kind"] = "text";
      if (isAcademic) {
        if (
          !inStaff ||
          resumeAfterStaff?.(lines[start] ?? "", entries?.[start]?.nodes)
        ) {
          kind = "academic";
          inStaff = false;
        }
      } else if (isStaff) {
        inStaff = !!resumeAfterStaff;
        // A complete compound label also matches an inline role prefix.
        // Only a label covering the entire field can claim the next value.
        const original = normalizePiiLabel(lines.slice(start, end).join(" "));
        kind =
          matchEnd(staff, original, 0) === original.length
            ? "bareStaff"
            : "staff";
      }
      yield { start, end, kind };
      start = end;
    }
  }

  function classify(
    element: HTMLElement,
    patterns: RegExp[],
    exclude?: RegExp[],
  ) {
    const lines = extractInlineLinesFromElement(element, exclude).flatMap(
      structuredLines,
    );
    let privateField = false;
    let hasAcademic = false;
    let hoursWithInlineStaff = false;
    let bare = lines.length > 0;
    for (const { start, end, kind } of read(lines, patterns)) {
      if (kind !== "bareStaff") bare = false;
      if (kind === "academic") {
        privateField = false;
        hasAcademic = true;
      } else if (kind !== "text") {
        privateField = true;
        hoursWithInlineStaff =
          kind === "staff" &&
          start === 1 &&
          end === lines.length &&
          hours.test(lines[0] ?? "") &&
          /[:：]\s*\S/u.test(lines[end - 1] ?? "");
      }
    }
    return { privateField, hasAcademic, bare, hoursWithInlineStaff };
  }

  const isContentsHeading = (heading: HTMLElement) =>
    contents?.some((rule) =>
      rule.sectionHeadingPattern?.test(normalizeLine(heading.text)),
    ) ?? false;

  // Keep the exact position of a removed field until the inline pass. A
  // container can have empty rows or a separate academic field after it.
  const staffEnds = new Map<
    HTMLElement,
    {
      state: "bare" | "index" | "entry";
      remove: boolean;
      continuation?: ReturnType<typeof nameContinuation>;
    }
  >();
  return {
    recordStaffEnd(
      node: HTMLElement,
      value: HTMLElement,
      remove: boolean,
      state: "bare" | "index" | "entry" = LIST_INDEX.test(
        normalizeLine(value.text),
      )
        ? "index"
        : "entry",
      continuation?: ReturnType<typeof nameContinuation>,
    ) {
      staffEnds.set(node, { state, remove, continuation });
      if (remove) node.childNodes = [];
    },
    staffEnds,
    read,
    classify,
    isContentsHeading,
    teaching,
    protectStaffLists,
    staffListEvidence,
    ambiguousNameBoundary: false,
  };
}

// A numeric value may start a new academic field. Only a unique association
// within this table can end a contact span. Never use source IDs in a citation.
function academicColumnCells(root: HTMLElement, academicLabels: RegExp[]) {
  const result = new WeakSet<HTMLElement>();
  const values = root.querySelectorAll("td[headers], th[headers]");
  if (!values.length) return result;
  // Resolve before any contact columns disappear. Removing a duplicate
  // ID must never make the remaining ID appear unambiguous.
  const ids = new Map<string, HTMLElement | null>();
  for (const cell of root.querySelectorAll("[id]")) {
    const id = cell.getAttribute("id");
    if (!id) continue;
    ids.set(id, ids.has(id) ? null : cell);
  }
  for (const value of values) {
    const table = value.closest("table");
    const refs = value.getAttribute("headers")?.trim();
    if (
      table &&
      refs?.split(/\s+/u).every((ref) => {
        const header = ids.get(ref);
        if (
          header?.tagName !== "TH" ||
          header.closest("table") !== table ||
          isRowHeader(header)
        )
          return false;
        const label = normalizePiiLabel(normalizeLine(header.text));
        return (
          matchesAny(label, academicLabels) &&
          !isBarePiiLabel(label, CONTACT_PAIR_LABELS)
        );
      })
    )
      result.add(value);
  }
  return result;
}

// A number can be split into several adjacent cells, including THs and
// empty padding. Stop at a new label so its academic value stays intact.
function contactValueCells(
  cells: ReturnType<typeof readRowCells>,
  start: number,
  academicCells?: WeakSet<HTMLElement>,
): HTMLElement[] {
  const first = cells[start];
  if (!first) return [];
  const result = [first.node];
  const isNumberPart = (text: string) => /^[+\d().\s-]+$/u.test(text);
  if (isNumberPart(first.text)) {
    for (let i = start + 1; i < cells.length; i++) {
      const part = cells[i];
      if (!part || !isNumberPart(part.text) || academicCells?.has(part.node))
        break;
      result.push(part.node);
    }
  }
  return result;
}

// Use the very cells that will produce evidence. Empty or excluded cells do
// not prevent a pair, and TH vs TD is not a reliable distinction in SIGMA.
function stripContactCells(
  row: HTMLElement,
  exclude?: RegExp[],
  academicLabels?: RegExp[],
  academicCells?: WeakSet<HTMLElement>,
): number {
  const cells = readRowCells(row, exclude);
  const privateCells = new Set<HTMLElement>();
  for (const [index, cell] of cells.entries()) {
    const header = cell.node
      .querySelectorAll(".row_header")
      .find((element) =>
        isBarePiiLabel(normalizeLine(element.text), CONTACT_PAIR_LABELS),
      );
    if (
      !header &&
      !cell.lines.some((line) => isInlinePiiLine(line, CONTACT_PAIR_LABELS))
    )
      continue;
    privateCells.add(cell.node);
    // A subheading followed by its value already fills this cell. Do not
    // remove a neighbouring academic pair in that case.
    if (!isBarePiiLabel(cell.text, CONTACT_PAIR_LABELS)) continue;
    const next = cells[index + 1];
    if (!next) continue;
    // An empty value still occupies its physical slot. Do not consume the
    // next academic label. A numeric value after empty padding is private.
    if (
      cell.node.nextElementSibling !== next.node &&
      matchesAny(normalizePiiLabel(next.text), academicLabels)
    )
      continue;
    for (const node of contactValueCells(cells, index + 1, academicCells))
      privateCells.add(node);
  }
  for (const node of privateCells) node.remove();
  return privateCells.size;
}

function stripPiiLabeledGroups(
  root: HTMLElement,
  patterns?: RegExp[],
  stripContactPairs = false,
  exclude?: RegExp[],
  academicLabels?: RegExp[],
  academicCells?: WeakSet<HTMLElement>,
  structuredFields?: StructuredFields,
): number {
  const definitionPatterns = stripContactPairs
    ? [...(patterns ?? []), ...CONTACT_PAIR_LABELS]
    : patterns;
  if (!definitionPatterns?.length) return 0;
  let dropped = 0;
  for (const list of root.querySelectorAll("dl")) {
    dropped += stripPiiDlChildren(
      list,
      definitionPatterns,
      false,
      structuredFields,
      exclude,
    );
  }
  const horizontalTables = new WeakSet<HTMLElement>();
  if (structuredFields) {
    for (const table of root.querySelectorAll("table")) {
      if (hasHorizontalHeaderRow(table)) horizontalTables.add(table);
    }
  }
  // Process nested tables before inspecting their containing cells.
  const rows = root.querySelectorAll("tr");
  if (stripContactPairs) rows.reverse();
  for (const row of rows) {
    if (!row.parentNode) continue;
    if (stripContactPairs)
      dropped += stripContactCells(row, exclude, academicLabels, academicCells);
    const cells = rowCells(row);
    const label = cells[0];
    if (!structuredFields) {
      if (
        cells.length === 2 &&
        cells[1]?.tagName === "TD" &&
        ((label?.tagName === "TH" &&
          isInlinePiiLine(normalizePiiLabel(label.text), patterns)) ||
          (label?.tagName === "TD" && isBarePiiLabel(label.text, patterns)))
      ) {
        row.remove();
        dropped++;
      }
      continue;
    }
    if (!isKeyValuePairRow(cells)) continue;
    const table = row.closest("table");
    if (cells.length >= 4 && table && horizontalTables.has(table)) continue;
    const privateCells: HTMLElement[] = [];
    for (let i = 0; i < cells.length; i += 2) {
      const keyCell = cells[i];
      const valueCell = cells[i + 1];
      if (!keyCell || !valueCell) continue;
      const fields = structuredFields.classify(
        keyCell,
        definitionPatterns,
        exclude,
      );
      // A TD with its own value is not a key for the adjacent cell.
      if (keyCell.tagName === "TH" ? fields.privateField : fields.bare) {
        if (!fields.hasAcademic) privateCells.push(keyCell);
        privateCells.push(valueCell);
        dropped++;
      }
    }
    const entireRow = privateCells.length === cells.length;
    const last = privateCells.at(-1);
    // Academic pairs in the same row do not end a numbered staff list.
    if (structuredFields.protectStaffLists && last) {
      structuredFields.recordStaffEnd(row, last, entireRow);
      if (entireRow) continue;
    }
    if (entireRow) row.remove();
    else for (const cell of privateCells) cell.remove();
  }
  return dropped;
}

function buildElementSelector(el: HTMLElement, useIds = true): string {
  const parts: string[] = [];
  let current: HTMLElement | null = el;
  while (current?.tagName) {
    const tag = current.tagName.toLowerCase();
    const id = current.getAttribute("id")?.trim();
    if (useIds && id) {
      parts.unshift(`${tag}#${id}`);
      break;
    }
    const parent = current.parentNode as HTMLElement | null;
    if (parent?.childNodes) {
      const sameTagSiblings = parent.childNodes.filter(
        (n) =>
          n.nodeType === NodeType.ELEMENT_NODE &&
          (n as HTMLElement).tagName === current?.tagName,
      );
      if (sameTagSiblings.length > 1) {
        const idx = sameTagSiblings.indexOf(current) + 1;
        parts.unshift(`${tag}:nth-of-type(${idx})`);
      } else {
        parts.unshift(tag);
      }
    } else {
      parts.unshift(tag);
    }
    current = parent?.tagName ? parent : null;
  }
  return parts.join(" > ");
}

type InlineTextObserver = {
  line: (
    text: string,
    nodes: Node[],
    block: HTMLElement,
    afterBreak: boolean,
    inList: boolean,
  ) => void;
  heading: (element: HTMLElement) => void;
  groupFields?: boolean;
  enterBlock?: (element: HTMLElement) => void;
  leaveBlock?: (element: HTMLElement) => void;
};

const FIELD_TAGS = new Set(["TH", "TD", "DT", "DD", ...HEADING_TAGS]);

function extractInlineLinesFromElement(
  el: HTMLElement,
  excludeLinePatterns?: RegExp[],
  observer?: InlineTextObserver,
  customHeadings?: ReadonlySet<HTMLElement>,
  onLine?: (
    block: HTMLElement,
    list: HTMLElement | null,
    nodes: readonly Node[],
  ) => void,
): string[] {
  const rawLines: string[] = [];
  let buffer = "";
  let textNodes: Node[] = [];

  const flush = (
    block: HTMLElement,
    list: HTMLElement | null,
    afterBreak = false,
  ) => {
    const cleaned = normalizeLine(buffer);
    buffer = "";
    if (cleaned && !shouldExcludeLine(cleaned, excludeLinePatterns)) {
      if (observer)
        observer.line(cleaned, textNodes, block, afterBreak, list !== null);
      else {
        rawLines.push(cleaned);
        onLine?.(block, list, textNodes);
      }
    }
    textNodes = [];
  };

  const walk = (node: Node, block: HTMLElement, list: HTMLElement | null) => {
    if (node.nodeType === NodeType.TEXT_NODE) {
      buffer += node.text;
      if (observer || onLine) textNodes.push(node);
      return;
    }
    if (node.nodeType !== NodeType.ELEMENT_NODE) return;

    const element = node as HTMLElement;
    const tag = element.tagName ?? "";
    if (tag === "BR") {
      flush(block, list, true);
      return;
    }

    // Inside a field, subblocks delimit lines, just as in classify(). Keep
    // their text nodes in the same scope so a wrapped label is redacted whole.
    const customHeading = customHeadings?.has(element);
    const isBlock =
      BLOCK_TAGS.has(tag) || (observer?.groupFields && customHeading);
    const insideField =
      observer?.groupFields &&
      (FIELD_TAGS.has(block.tagName) || customHeadings?.has(block));
    const boundary =
      isBlock && (!insideField || tag === "TABLE" || tag === "DL");
    if (isBlock) flush(block, list, false);
    if (!insideField && (HEADING_TAGS.has(tag) || customHeading)) {
      observer?.heading(element);
    }

    if (tag === "TR" && !observer) {
      const values = readRowCells(element, excludeLinePatterns).map(
        ({ text }) => text,
      );
      const line = formatRow(values);
      if (!shouldExcludeLine(line, excludeLinePatterns)) {
        rawLines.push(line);
        onLine?.(element, null, [element]);
      }
      return;
    }

    if (boundary) observer?.enterBlock?.(element);
    const childBlock = boundary ? element : block;
    const childList = tag === "UL" || tag === "OL" ? element : list;
    for (const child of node.childNodes) walk(child, childBlock, childList);
    if (isBlock) {
      flush(childBlock, childList, false);
      if (boundary) observer?.leaveBlock?.(element);
    }
  };

  walk(el, el, null);
  flush(el, null, false);
  return rawLines;
}

const VALUE_CONTAINER_TAGS = new Set([
  "ADDRESS",
  "BLOCKQUOTE",
  "DIV",
  "FIGCAPTION",
  "OL",
  "P",
  "PRE",
  "UL",
]);

const BOUNDARY_ONLY_TAGS = new Set([
  "ARTICLE",
  "ASIDE",
  "DD",
  "DL",
  "DT",
  "FOOTER",
  "HEADER",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "SECTION",
  "TABLE",
  "TBODY",
  "TD",
  "TFOOT",
  "TH",
  "THEAD",
  "TR",
  "UL",
]);

function containsAnyNode(
  ancestor: HTMLElement,
  nodes?: ReadonlySet<HTMLElement>,
): boolean {
  if (!nodes?.size) return false;
  for (const target of nodes) {
    let current: HTMLElement | null = target;
    while (current) {
      if (current === ancestor) return true;
      current =
        current.parentNode?.nodeType === NodeType.ELEMENT_NODE
          ? (current.parentNode as HTMLElement)
          : null;
    }
  }
  return false;
}

function canBeValueBlock(
  element: HTMLElement,
  customHeadings?: ReadonlySet<HTMLElement>,
): boolean {
  if (!VALUE_CONTAINER_TAGS.has(element.tagName)) return false;
  if (element.classList.contains("row_header")) return false;
  if (element.querySelector("h1,h2,h3,h4,h5,h6,table,dl") !== null)
    return false;
  return !containsAnyNode(element, customHeadings);
}

// Keep the direct subblock boundary even when a cell is read as one field
// to match wrapped labels. A BR or an inline wrapper never ends a value.
function cellSubblock(block: HTMLElement, node?: Node) {
  if (block.tagName !== "TD") return null;
  let parent = node?.parentNode;
  while (parent && parent !== block && parent.parentNode !== block) {
    parent = parent.parentNode;
  }
  return parent?.tagName === "DIV" || parent?.tagName === "P" ? parent : null;
}

// Parse the same index in a cell, after a staff role and before a value.
// Normalized whitespace can also represent a layout break around a dot.
const INDEX_DIGITS = String.raw`(?:\(\s*)?\d+(?:\s*\.\s*\d+)*\s*`;
const LIST_INDEX = new RegExp(`^(?:${INDEX_DIGITS}[.)]?|[.()])$`, "u");
const INDEX_CONTINUATION = new RegExp(`^\\.\\s*${INDEX_DIGITS}[.)]?$`, "u");
const ROLE_INDEX = new RegExp(`(?:^|[:：,;/\\s–—-])${INDEX_DIGITS}[.)]?$`, "u");
const NUMBERING = new RegExp(`^${INDEX_DIGITS}(?:[.)]\\s*|\\s+)`, "u");

// Index and text may occupy separate cells. Both have to pass the same
// independent check. Adjacent row numbers alone cannot establish a topic.
function numberedCellTopic(block: HTMLElement) {
  if (block.tagName !== "TD" || block.parentNode?.tagName !== "TR") return;
  const [index, value, extra] = rowCells(block.parentNode);
  if (!index || !value || extra || !LIST_INDEX.test(normalizeLine(index.text)))
    return;
  return normalizeLine(value.text);
}

/** Opt-in structural inline redaction for `<br>`-split values and empty-field boundaries. */
function stripStructuredPiiInlineText(
  root: HTMLElement,
  structuredFields: StructuredFields,
  patterns?: RegExp[],
  excludeLinePatterns?: RegExp[],
  customHeadings?: ReadonlySet<HTMLElement>,
): number {
  let dropped = 0;
  let privateBlock: HTMLElement | null = null;
  let privateContainer: HTMLElement | null = null;
  let pendingValueBlock: HTMLElement | null = null;
  let bareLabelBlock: HTMLElement | null = null;
  let awaitingParent: HTMLElement | null = null;
  let inContents = false;
  const publicTopics = new Set<string>();
  const pendingTopics: { topic: string; nodes: Node[] }[] = [];
  let afterStaffEntry = false;
  let continueName: ReturnType<typeof nameContinuation> | undefined;
  let afterMethod = false;
  // An index can span any number of lines, cells or sibling blocks. Defer
  // those nodes together with the value, never as independent topics.
  let pendingIndex: Node[] | null = null;
  const privateNodes = new Set<Node>();
  const parents = new Set<HTMLElement>();

  const clearState = () => {
    privateBlock = null;
    privateContainer = null;
    pendingValueBlock = null;
    bareLabelBlock = null;
    awaitingParent = null;
    afterMethod = false;
    afterStaffEntry = false;
    continueName = undefined;
    discardIndex();
  };

  const redactNodes = (nodes: Node[]) => {
    for (const node of nodes) {
      if (privateNodes.has(node)) continue;
      privateNodes.add(node);
      if (node.parentNode) parents.add(node.parentNode);
    }
  };

  const discardIndex = () => {
    if (pendingIndex?.length) {
      redactNodes(pendingIndex);
      structuredFields.ambiguousNameBoundary = true;
    }
    pendingIndex = null;
  };

  // Resolve only the deferred lines. They stay private during the walk, so
  // neither a repeated entry nor another section can corroborate them.
  const finishSection = () => {
    for (const { topic, nodes } of pendingTopics) {
      if (publicTopics.has(topic)) continue;
      redactNodes(nodes);
      structuredFields.ambiguousNameBoundary = true;
    }
    pendingTopics.length = 0;
    publicTopics.clear();
  };

  let buffered: {
    text: string;
    nodes: Node[];
    block: HTMLElement;
    subblock: HTMLElement | null;
    afterBreak: boolean;
    inList: boolean;
  }[] = [];

  const processLine = (
    kind: StructuredField["kind"],
    text: string,
    nodes: Node[],
    block: HTMLElement,
    hasMoreInBlock: boolean,
    standaloneTopic: boolean,
    listEntry: boolean,
  ) => {
    if (kind === "academic") {
      clearState();
      return;
    }
    if (kind !== "text") {
      redactNodes(nodes);
      dropped++;
      // A list may start on the label line or outside its layout wrapper.
      afterStaffEntry = structuredFields.protectStaffLists;
      continueName = undefined;
      discardIndex();
      if (afterStaffEntry && ROLE_INDEX.test(text)) pendingIndex = [];
      pendingValueBlock = null;
      awaitingParent = null;
      bareLabelBlock = null;
      privateBlock = hasMoreInBlock ? block : null;
      if (kind === "bareStaff" && !hasMoreInBlock) {
        bareLabelBlock = block;
        awaitingParent = block;
      }
      return;
    }
    const inPrivateSpan =
      privateContainer !== null ||
      block === privateBlock ||
      pendingValueBlock !== null ||
      (awaitingParent !== null && block === awaitingParent);
    if (!inPrivateSpan) {
      if (
        inContents &&
        block.tagName === "P" &&
        !customHeadings?.has(block) &&
        (structuredFields.staffListEvidence !== "previous" || standaloneTopic)
      ) {
        publicTopics.add(
          structuredFields.protectStaffLists
            ? text.replace(NUMBERING, "")
            : text,
        );
      }
      return;
    }
    afterStaffEntry = structuredFields.protectStaffLists;
    if (listEntry) {
      // Keep consecutive numbered paragraphs in the same private list, even
      // when one entry can be independently verified as academic.
      if (
        LIST_INDEX.test(text) ||
        (pendingIndex && INDEX_CONTINUATION.test(text))
      ) {
        pendingIndex ??= [];
        for (const node of nodes) pendingIndex.push(node);
      } else {
        // Only the index may be new. Corroborate the entire value against
        // an independent paragraph of this contents section.
        const endsIndexParagraph =
          pendingIndex && block.tagName === "P" && !hasMoreInBlock;
        const topic = endsIndexParagraph
          ? text.replace(/^\.\s*/u, "").replace(NUMBERING, "")
          : standaloneTopic && NUMBERING.test(text)
            ? text.replace(NUMBERING, "")
            : numberedCellTopic(block);
        const entryNodes = pendingIndex ? pendingIndex.concat(nodes) : nodes;
        pendingIndex = null;
        // FU-09 requires a prior public paragraph. Never let a private
        // sibling, a later paragraph or another section validate this entry.
        if (
          !inContents ||
          !topic ||
          !/\p{L}\s+\p{L}/u.test(topic) ||
          (structuredFields.staffListEvidence === "previous" &&
            !publicTopics.has(topic))
        ) {
          structuredFields.ambiguousNameBoundary = true;
          redactNodes(entryNodes);
        } else if (structuredFields.staffListEvidence === "section") {
          pendingTopics.push({ topic, nodes: entryNodes });
        }
      }
    } else {
      redactNodes(nodes);
    }
    if (pendingValueBlock) {
      privateContainer = pendingValueBlock;
      pendingValueBlock = null;
    } else if (awaitingParent && block === awaitingParent) {
      awaitingParent = null;
      bareLabelBlock = null;
      privateBlock = hasMoreInBlock ? block : null;
    }
  };

  const flushBuffered = () => {
    if (buffered.length === 0) return;
    const entries = buffered;
    buffered = [];
    // A trailing BR ends a label paragraph but denotes an empty value in a DIV.
    const hasMoreInBlock = (index: number) => {
      const entry = entries[index];
      return (
        index < entries.length - 1 ||
        (entry?.afterBreak === true && entry.block.tagName !== "P")
      );
    };
    const lines = entries.map((entry) => entry.text);
    let valueSubblock: HTMLElement | null = null;
    for (const { start, end, kind } of structuredFields.read(
      lines,
      patterns,
      entries,
    )) {
      const first = entries[start];
      if (!first) continue;
      // Wrapping a list entry in a different container does not end the list.
      const listEntry =
        structuredFields.protectStaffLists &&
        (first.inList ||
          NUMBERING.test(first.text) ||
          LIST_INDEX.test(first.text) ||
          pendingIndex !== null);
      // FU-09 can wrap a name in either kind of block in any section.
      // Only the evidence for retaining a numbered topic depends on Topics.
      let continuation = afterStaffEntry && listEntry;
      if (
        afterStaffEntry &&
        structuredFields.staffListEvidence === "previous" &&
        isNameBlock(first.block)
      ) {
        continueName ??= nameContinuation();
        continuation = continueName(first.text, listEntry);
      }
      afterStaffEntry = false;
      // A numbered child cannot narrow a private wrapper to just that child.
      if (
        continuation &&
        (structuredFields.staffListEvidence === "section" ||
          (!privateContainer && !pendingValueBlock))
      )
        pendingValueBlock = first.block;
      // FU-09 also checks the public side of the match. A single line
      // inside a larger paragraph cannot corroborate a later entry.
      const separateParagraph =
        (continuation || structuredFields.staffListEvidence === "previous") &&
        first.block.tagName === "P" &&
        lines.length === 1;
      const afterValue =
        valueSubblock !== null &&
        first.subblock !== null &&
        first.subblock !== valueSubblock &&
        first.subblock !== entries[end]?.subblock;
      const nodes =
        end === start + 1
          ? first.nodes
          : entries.slice(start, end).flatMap((entry) => entry.nodes);
      const teaching = structuredFields.teaching;
      const attribution = afterMethod && teaching?.attribution.exec(first.text);
      afterMethod = kind === "text" && !!teaching?.method.test(first.text);
      processLine(
        attribution
          ? attribution[0] === first.text
            ? "bareStaff"
            : "staff"
          : kind,
        end === start + 1 ? first.text : lines.slice(start, end).join(" "),
        nodes,
        first.block,
        hasMoreInBlock(end - 1),
        separateParagraph || afterValue,
        listEntry,
      );
      valueSubblock =
        kind === "staff" || (kind === "text" && privateBlock === first.block)
          ? (entries[end - 1]?.subblock ?? null)
          : null;
    }
  };

  extractInlineLinesFromElement(
    root,
    excludeLinePatterns,
    {
      groupFields: true,
      heading: (element) => {
        flushBuffered();
        finishSection();
        clearState();
        inContents = structuredFields.isContentsHeading(element);
      },
      enterBlock: (element) => {
        flushBuffered();
        privateBlock = null;
        if (privateContainer || pendingValueBlock) return;
        if (awaitingParent && element.parentNode === awaitingParent) {
          awaitingParent = null;
          bareLabelBlock = null;
          if (canBeValueBlock(element, customHeadings)) {
            pendingValueBlock = element;
          }
        }
      },
      leaveBlock: (element) => {
        flushBuffered();
        const end = structuredFields.staffEnds.get(element);
        if (end) {
          afterStaffEntry = true;
          continueName = end.continuation;
          discardIndex();
          if (end.state === "index") pendingIndex = [];
          if (end.state === "bare") bareLabelBlock = element;
        }
        if (privateBlock === element) privateBlock = null;
        if (privateContainer === element) privateContainer = null;
        if (pendingValueBlock === element) pendingValueBlock = null;
        if (bareLabelBlock === element) {
          bareLabelBlock = null;
          awaitingParent =
            !BOUNDARY_ONLY_TAGS.has(element.tagName) &&
            element.parentNode?.nodeType === NodeType.ELEMENT_NODE
              ? (element.parentNode as HTMLElement)
              : null;
        } else if (awaitingParent === element) {
          awaitingParent = null;
        }
      },
      line: (text, nodes, block, afterBreak, inList) => {
        if (buffered.length > 0 && buffered[0]?.block !== block) {
          flushBuffered();
        }
        const subblock = cellSubblock(block, nodes[0]);
        for (const part of structuredLines(text)) {
          buffered.push({
            text: part,
            nodes,
            block,
            subblock,
            afterBreak,
            inList,
          });
        }
      },
    },
    customHeadings,
  );
  flushBuffered();
  discardIndex();
  finishSection();
  for (const [node, end] of structuredFields.staffEnds) {
    if (end.remove) node.remove();
  }
  // removeChild filters all siblings. Filter once even for long lists of values.
  for (const parent of parents) {
    parent.childNodes = parent.childNodes.filter(
      (node) => !privateNodes.has(node),
    );
  }
  return dropped;
}

/** Redact source text before a field selector can select only a wrapped value. */
function stripPiiInlineText(
  root: HTMLElement,
  patterns?: RegExp[],
  excludeLinePatterns?: RegExp[],
  linePatterns?: RegExp[],
  customHeadings?: ReadonlySet<HTMLElement>,
  structuredFields?: StructuredFields,
): number {
  if (!patterns?.length && !linePatterns?.length) return 0;
  if (structuredFields) {
    return stripStructuredPiiInlineText(
      root,
      structuredFields,
      patterns,
      excludeLinePatterns,
      customHeadings,
    );
  }
  let dropped = 0;
  let awaitingValue = false;
  const privateNodes = new Set<Node>();
  extractInlineLinesFromElement(
    root,
    excludeLinePatterns,
    {
      heading: () => {
        awaitingValue = false;
      },
      line: (text, nodes) => {
        for (const line of text.split("\n")) {
          if (!line.trim()) continue;
          const lineMatched = matchesAny(line, linePatterns);
          const labeled = !lineMatched && isInlinePiiLine(line, patterns);
          if (lineMatched || labeled || awaitingValue) {
            for (const node of nodes) privateNodes.add(node);
          }
          if (lineMatched) {
            dropped++;
            awaitingValue = false;
          } else if (labeled) {
            dropped++;
            awaitingValue = isBarePiiLabel(line, patterns);
          } else {
            awaitingValue = false;
          }
        }
      },
    },
    customHeadings,
  );
  for (const node of privateNodes) node.parentNode?.removeChild(node);
  return dropped;
}

// A staff line that already has a value ends at its own block. The rest of the
// name can follow in another one, where nothing says it belongs to a person.
function stripWrappedNames(
  root: HTMLElement,
  { pii: rules, fields, excludeLinePatterns }: ConnectorExtractionProfile,
) {
  const wrapped = rules?.htmlWrappedName;
  const labels = rules?.inlineLabelPatterns;
  let ambiguous = false;
  let dropped = 0;
  if (!wrapped || !labels) return { dropped, ambiguous };
  const academicLabels = Object.values(fields).flatMap((selectors) =>
    selectors.flatMap(({ labelPattern }) => labelPattern ?? []),
  );
  // The whole term, which can take more than one line. Read once.
  const fieldTerms = new Map<HTMLElement, boolean>();
  const namesField = (term: HTMLElement | null) => {
    if (!term) return false;
    let known = fieldTerms.get(term);
    if (known === undefined) {
      const text = normalizeLine(term.structuredText.replace(/\s+/g, " "));
      known = matchesAny(text.replace(/\s*:$/, ""), academicLabels);
      fieldTerms.set(term, known);
    }
    return known;
  };
  const privateNodes = new Set<Node>();
  let state: "label" | "name" | null = null;
  let labelBlock: HTMLElement | null = null;
  // Lines withheld since a label that can open a list, or null outside one.
  let listed: number | null = null;
  let labelCell: HTMLElement | null = null;
  const list = wrapped.list;
  extractInlineLinesFromElement(root, excludeLinePatterns, {
    heading: () => {},
    line: (line, nodes, block) => {
      const labeled = isInlinePiiLine(line, labels);
      const matched = labeled || matchesAny(line, rules.inlineLinePatterns);
      const opensList =
        matched && !!list && (!labeled || isInlinePiiLine(line, list.labels));
      // The whole line goes, and a topic can go with it.
      if (opensList) ambiguous = true;
      const cell = block.closest("td,th");
      // Cells have their own rules, except for a list that goes on in its own
      // cell or in a table below it.
      const followsList =
        listed !== null && (labelCell === null || cell === labelCell);
      if (
        (listed !== null || block.closest("table")) &&
        !opensList &&
        !followsList
      ) {
        state = null;
        listed = null;
      } else if (matched) {
        state = isBarePiiLabel(line, labels) ? "label" : "name";
        labelBlock = block;
        if (opensList) {
          // A speaker inside a table below the list does not close the list.
          if (!followsList) labelCell = cell;
          listed = 0;
        }
      } else if (state === "label") state = "name";
      else if (state === "name") {
        if (
          // A topic in a table below the list can be the session of a speaker.
          (listed === null
            ? wrapped.independent(line)
            : cell === labelCell && list?.ends(line)) ||
          // A term that names a field, and not any other: it can be a surname.
          namesField(block.closest("dt"))
        ) {
          state = null;
          listed = null;
          return;
        }
        ambiguous = true;
        // Its own rules decide what hangs from a heading: without it, the text
        // below would read as part of the section.
        const sameHeading = list && block === labelBlock;
        const otherHeading =
          !sameHeading && block.closest("h1,h2,h3,h4,h5,h6") !== null;
        const goesOn =
          list && listed !== null
            ? listed++ < list.maxLines || list.mayBePerson(line)
            : wrapped.mayBeName(line);
        if (otherHeading || !goesOn) {
          state = null;
          listed = null;
          return;
        }
        for (const node of nodes) privateNodes.add(node);
        dropped++;
      }
    },
  });
  // removeChild filters all siblings. Filter once even for a long list.
  for (const parent of new Set([...privateNodes].map((n) => n.parentNode))) {
    if (parent)
      parent.childNodes = parent.childNodes.filter(
        (node) => !privateNodes.has(node),
      );
  }
  return { dropped, ambiguous };
}

function readRowCells(row: HTMLElement, excludeLinePatterns?: RegExp[]) {
  return rowCells(row)
    .map((node) => {
      const lines = extractInlineLinesFromElement(node, excludeLinePatterns);
      return { node, lines, text: lines.join("\n") };
    })
    .filter(({ text }) => text.length > 0);
}

// readRowCells omits empty cells. During the original inventory only, a
// trailing staff label with a physically empty value still leaves all
// preceding complete pairs anchored. A three-cell row alone is insufficient.
function endsWithEmptyStaffPair(
  row: HTMLElement,
  cells: ReturnType<typeof readRowCells>,
  profile: ConnectorExtractionProfile,
) {
  const last = cells.at(-1);
  if (
    !last ||
    !profile.pii?.htmlStructuredInlineFields ||
    !isBarePiiLabel(last.text, profile.pii.inlineLabelPatterns)
  )
    return false;
  const original = rowCells(row);
  return (
    original.length === cells.length + 1 &&
    isKeyValuePairRow(original) &&
    cells.every(({ node }, i) => original[i] === node) &&
    original.at(-1)?.text.trim() === ""
  );
}

function formatRow(values: string[]): string {
  return values.length === 2
    ? `${normalizePiiLabel(values[0] ?? "")}: ${values[1]}`
    : values.join(" | ");
}

// Each standalone pair must occupy its own line in both readings.
// The same ID or amount in an unrelated note cannot prove the offset.
function standaloneCourseRow(
  original: StructuredSection[],
  clean: StructuredDocument,
  selector: string | null,
  text: string,
  startOffset: number | undefined,
) {
  if (!selector || startOffset === undefined) return false;
  const endOffset = startOffset + text.length;
  for (const section of original) {
    const pair = section.pairs.find((p) => p.selector === selector);
    const anchor = pair?.htmlValueAnchor;
    if (!pair || !anchor || pair.value !== text) continue;
    const line = `${pair.label}: ${text}`;
    const start = startOffset - anchor.column;
    const retained = clean.sections.find((s) => s.id === section.id);
    return Boolean(
      anchor.column === pair.label.length + 2 &&
        section.lines[anchor.lineIndex] === line &&
        retained &&
        start >= 0 &&
        retained.text.slice(start, endOffset) === line &&
        (start === 0 || retained.text[start - 1] === "\n") &&
        (endOffset === retained.text.length ||
          retained.text[endOffset] === "\n"),
    );
  }
  return false;
}

// Compare the entire original row, including text that a later DOM or PII
// pass may remove. Only sanitized pairs are used for academic fields.
function captureCourseRows(
  root: HTMLElement,
  selectorFor: (node: HTMLElement) => string | null,
  rules: NonNullable<ConnectorExtractionProfile["htmlCourseRows"]>,
  periodRules: ConnectorExtractionProfile["fields"]["period"],
) {
  const originals = new Map<string, string>();
  const privateRows = new Set<HTMLElement>();
  const rows = root.querySelectorAll("tr");
  const programmeHeaders = new Set(rows.filter(rules.isProgrammeHeader));
  const programmeTables = new Set<HTMLElement>();
  const privateTables = rules.teachingTables(rows);
  for (const header of programmeHeaders) {
    const table = header.closest("table");
    if (table) programmeTables.add(table);
  }
  // Classify before the privacy passes can change column positions or
  // erase a heading. A caption preceding the grid is not a plan record.
  const incompleteProgrammes = new Set<HTMLElement>();
  for (const table of programmeTables) {
    const members = tableRows(table);
    const headers = members.filter((row) => programmeHeaders.has(row));
    // Omit the whole teaching grid. A declared period column is lost
    // evidence for AR-13 even if the course card itself is complete.
    if (
      privateTables.has(table) &&
      headers.every((row) => rules.teachingTables([row]).has(table))
    ) {
      if (
        headers.some((row) =>
          rowCells(row).some((cell) => {
            const label = normalizePiiLabel(normalizeLine(cell.text));
            return periodRules?.some(({ labelPattern }) =>
              labelPattern?.test(label),
            );
          }),
        )
      )
        incompleteProgrammes.add(table);
      continue;
    }
    const records = rules.programmeRecords(members);
    let inGrid = false;
    for (const row of members) {
      inGrid ||= programmeHeaders.has(row);
      if (records.has(row)) continue;
      privateRows.add(row);
      if (inGrid) incompleteProgrammes.add(table);
    }
  }
  const creditRows = new Map<string, string>();
  let simpleRows = true;
  const displacedPeriods = new Set<HTMLElement>();
  let displacedCredits = false;
  let creditRow: CourseCreditRow | undefined;
  let incompleteCredits = false;
  const tables = new Set<HTMLElement>();
  const codes = new Set<string>();
  // Whole identifiers and possible digit runs are different comparisons.
  // Neither a selector nor a reconstructed value can supply a missing ID.
  const identifiers = new Set<string>();
  let ambiguous = false;
  let multipleCodes = false;
  const recordCodes = (text: string, label?: string) => {
    const key = rules.codeKey(text, label);
    if (key) identifiers.add(key);
    else if (!label) ambiguous = true;
    const result = rules.inspectCodes(text, label);
    multipleCodes ||= result.multiple || identifiers.size > 1;
    for (const code of result.codes) codes.add(code);
  };
  // The selector fallback can also disappear with an entire private row.
  const recordSelectors = (scope: HTMLElement, excludeLines?: RegExp[]) => {
    for (const node of scope.querySelectorAll(rules.codeSelector)) {
      const table = node.closest("table");
      if (table && programmeTables.has(table)) continue;
      recordCodes(extractInlineLinesFromElement(node, excludeLines).join("\n"));
    }
  };
  recordSelectors(root);
  for (const row of rows) {
    const table = row.closest("table");
    const cells = readRowCells(row).map(({ node, text }) => ({
      node,
      text: text.split("\n").map(normalizeLine).join("\n"),
    }));
    // A contact can appear in any column, including a programme or a
    // non-identity pair. Withhold the row without shifting its other cells.
    if (rules.containsContact(cells.map((cell) => cell.text).join("\n"))) {
      privateRows.add(row);
      // Hiding only the header would leave an unlabeled column of names.
      if (
        table &&
        (programmeHeaders.has(row) ||
          row.parentNode?.tagName === "THEAD" ||
          cells.every(({ node }) => node.tagName === "TH"))
      )
        privateTables.add(table);
    }
    if (!table || programmeTables.has(table)) continue;

    const selector = selectorFor(row);
    // Both serializations omit empty cells. Check the original nodes before
    // any removal, including the metadata that can delimit an amount.
    const physical = rowCells(row);
    const displaced = cells.some(
      ({ node }, index) =>
        physical[index] !== node ||
        (selector &&
          selectorFor(node) !== `${selector} > :nth-child(${index + 1})`),
    );
    if (displaced) {
      // A single gap can move a real label into a value slot. Inspect both
      // parities for vetoes only. A period belongs to its own table.
      for (const { text } of cells) {
        const label = normalizePiiLabel(text);
        if (matchesAny(label, rules.labels)) ambiguous = true;
        if (matchesAny(label, rules.creditLabels)) displacedCredits = true;
        if (periodRules?.some(({ labelPattern }) => labelPattern?.test(label)))
          displacedPeriods.add(table);
      }
    }
    for (let index = 0; index < cells.length; index += 2) {
      const key = cells[index];
      if (!key) continue;
      const label = normalizePiiLabel(key.text);
      const anchor = `${selector}|${label}`;
      const value = cells[index + 1];
      const credit = matchesAny(label, rules.creditLabels);
      if (!credit && !matchesAny(label, rules.labels)) continue;
      // Only a separate, absolute two-cell row can stand on a labelled ID
      // alone. A compacted, spanning or mixed row needs the full identity.
      simpleRows &&= Boolean(
        selector &&
          !displaced &&
          cells.length === 2 &&
          physical.length === 2 &&
          row.children.length === 2 &&
          value?.node.tagName === "TD" &&
          !row.closest("[hidden]") &&
          !row.querySelector("[colspan], [headers], [hidden]"),
      );
      if (credit) {
        tables.add(table);
        if (!value || privateRows.has(row) || creditRows.has(anchor))
          incompleteCredits = true;
        else {
          creditRows.set(anchor, value.text);
          if (!selector && cells.length === 2)
            creditRow = { table, row, label: key.node, value: value.node };
        }
        continue;
      }
      tables.add(table);
      if (!value) {
        ambiguous = true;
        continue;
      }
      // Remember conflicting codes before privacy guards remove any rows.
      recordCodes(value.text, label);

      if (
        // Masked literal controls and headings break continuity.
        value.node
          .querySelectorAll("*")
          .some(
            (node) =>
              !/^(?:BR|SPAN|B|I|STRONG|EM|SUB|SUP|U|SMALL)$/.test(node.tagName),
          ) ||
        originals.has(anchor) ||
        privateRows.has(row)
      ) {
        ambiguous = true;
        continue;
      }
      // Retain even a null path for comparison. Only the independently
      // proved relative credit can use it, never a code or title citation.
      originals.set(anchor, value.text);
    }
  }
  const creditTable = tables.size === 1 ? [...tables][0] : undefined;
  // A span in a preceding row can shift even two adjacent cells. Inspect
  // it before that row can disappear with a private contact.
  const simpleCard = Boolean(
    simpleRows &&
      creditTable &&
      creditRows.size === 1 &&
      !incompleteCredits &&
      !creditTable.querySelector("[rowspan]"),
  );
  const checkIdentity = (
    pairs: KeyValuePair[],
    requireSelector: boolean,
    proveRows?: (id: KeyValuePair) => boolean,
  ): QualityIssue | null => {
    if (multipleCodes || codes.size > 1)
      return { field: "code", reason: "multiple_course_codes" };
    const identity = pairs.filter((pair) =>
      matchesAny(pair.label, rules.labels),
    );
    if (
      ambiguous ||
      identity.length !== originals.size ||
      identity.some(
        (pair) =>
          (requireSelector && !pair.selector) ||
          pair.valueOffset === undefined ||
          originals.get(`${pair.selector}|${pair.label}`) !== pair.value,
      )
    )
      return { field: "code", reason: "unlocatable_evidence" };
    // Keep the title issue for the card and AR-13. Only the exact citation
    // from the single original credit row can use this narrower proof.
    const [id] = identity;
    return rules.validate(
      identity,
      Boolean(simpleCard && identity.length === 1 && id && proveRows?.(id)),
    );
  };
  const checkCourseRows = (clean: StructuredDocument): QualityIssue | null => {
    if (multipleCodes || codes.size > 1)
      return { field: "code", reason: "multiple_course_codes" };
    const pairs = clean.sections.flatMap((section) => section.pairs);
    const credits = pairs.filter((pair) =>
      matchesAny(pair.label, rules.creditLabels),
    );
    // Missing or changed evidence must not silently promote a fallback.
    if (
      tables.size > 1 ||
      incompleteCredits ||
      credits.length !== creditRows.size ||
      credits.some(
        (pair) =>
          creditRows.get(`${pair.selector}|${pair.label}`) !== pair.value,
      )
    )
      return { field: "credits", reason: "conflicting_values" };
    return checkIdentity(pairs, true);
  };
  const displacedPeriod = [...tables].some((table) =>
    displacedPeriods.has(table),
  );
  return {
    checkCourseRows,
    recordSelectors,
    checkIdentity,
    displacedPeriod,
    interruptedCredits: displacedCredits || displacedPeriod,
    courseCode: !multipleCodes && codes.size === 1 ? [...codes][0] : undefined,
    creditTable,
    creditRow:
      !incompleteCredits && creditRows.size === 1 && tables.size === 1
        ? creditRow
        : undefined,
    privateRows,
    privateTables,
    programmeTables,
    incompleteProgrammes,
  };
}

type HtmlWalk = {
  staffBlocks?: {
    fields: StructuredFields;
    headings: ReadonlySet<HTMLElement>;
  };
  scopedRoot: HTMLElement;
  privateElements?: ReadonlySet<HTMLElement>;
  profile: ConnectorExtractionProfile;
  originalSelector: ((node: HTMLElement) => string | null | undefined) | null;
  selectorFor: (node: HTMLElement) => string | null;
  programmeTables?: ReadonlySet<HTMLElement>;
  incompleteProgrammes?: ReadonlySet<HTMLElement>;
  independentHeadings: Set<HTMLElement>;
  languageScope?: (
    heading: HTMLElement,
    title: string,
  ) => HTMLElement | undefined;
};

type InspectPair<T> = (
  selector: string | null,
  node: HTMLElement,
  label: string,
  value: string,
  labelSelector: string | null,
  nodes?: readonly Node[],
) => T;
type ObservePair = InspectPair<void>;

function customHeadings({ scopedRoot, profile }: HtmlWalk) {
  return new Set(
    (profile.headingSelectors ?? []).flatMap((selector) =>
      scopedRoot.querySelectorAll(selector),
    ),
  );
}

// The language pass runs after staff removal. Remember only the enclosing
// language blocks, never the private heading or its values.
function trackLanguageSubdivisions(walk: HtmlWalk) {
  const { profile, languageScope, scopedRoot } = walk;
  const patterns = profile.pii?.htmlAmbiguousLanguageStaffHeadings;
  if (!patterns?.length || !languageScope) return;
  const scopes = new Map<HTMLElement, HeadingBlock>();
  return (node: HTMLElement, title: string, level: number, staff: boolean) => {
    // Only a peer in the same section can end its outermost language offer.
    // A nested section cannot close the offer around it.
    const section = headingScope(node, scopedRoot, "section");
    const active = scopes.get(section);
    if (!staff) {
      if (active && !isAcademicPeer(walk, active, node, title, level))
        return false;
      if (languageScope(node, title)) {
        if (!active || level <= active.level)
          scopes.set(section, {
            level,
            scope: section,
            block: headingScope(node, scopedRoot),
          });
      } else scopes.delete(section);
      return false;
    }
    if (!matchesAny(title, patterns)) return false;
    for (let parent = node.parentNode; parent; parent = parent.parentNode) {
      const enclosing = scopes.get(parent);
      if (enclosing && (enclosing.level < level || section !== enclosing.scope))
        return true;
    }
    return false;
  };
}

// Check every heading before a table or definition list can flatten it into
// prose. A range rejected here is absent from selectors, fragments and AR-13.
function stripUnverifiedLanguageRanges(
  walk: HtmlWalk,
  headings: ReadonlySet<HTMLElement>,
) {
  const { profile, scopedRoot, programmeTables, languageScope } = walk;
  const coverage = {
    dropped: 0,
    language: false,
    programme: Boolean(walk.incompleteProgrammes?.size),
  };
  const parseLanguage = profile.collectLanguageEvidence;
  if (!languageScope || typeof parseLanguage !== "function") return coverage;
  const ids = new Map<HTMLElement | null, string>();
  const sections = readHtmlSections(walk, headings, {
    ids,
    omitProgrammes: true,
  });
  const byId = new Map(sections.map((section) => [section.id, section]));
  const periodBlocks = new Set(
    sections.flatMap((section) =>
      profile.periodEvidence &&
      !section.heading &&
      section.selector &&
      isBoundedPeriodBody(section, profile.fields.period)
        ? [section.selector]
        : [],
    ),
  );
  let language: HeadingBlock | undefined;
  const independentChapter = (
    node: HTMLElement,
    title: string,
    level: number,
  ) =>
    !!(
      language &&
      profile.pii?.htmlSemanticSections &&
      ids.has(node) &&
      isAcademicPeer(walk, language, node, title, level) &&
      !languageScope(node, title)
    );
  coverage.dropped = stripHeadingRanges(
    scopedRoot,
    headings,
    (node, title, level) => {
      const section = byId.get(ids.get(node) ?? "");
      // A heading flattened into a row cannot close a private range or
      // establish an independent public section.
      if (section && (!language || level <= language.level)) {
        const scope = languageScope(node, title);
        language = scope
          ? { level, scope, block: headingScope(node, scopedRoot) }
          : undefined;
        return null;
      }
      if (!language) return null;
      if (independentChapter(node, title, level)) {
        walk.independentHeadings.add(node);
        language = undefined;
        return null;
      }
      if (section && isCitableLanguageSubdivision(title, section.text))
        return null;

      // Outside the local block require separate evidence of independence.
      // Inside the same semantic section an unknown subdivision may still
      // qualify the offer even if it is in a different editorial wrapper.
      let sameSection = false;
      for (let parent = node.parentNode; parent; parent = parent.parentNode) {
        if (parent === language.block) {
          coverage.language = true;
          return headingScope(node, scopedRoot);
        }
        if (parent === language.scope) sameSection = true;
      }
      if (section) {
        const scope = languageScope(node, title);
        if (scope) {
          language = { level, scope, block: headingScope(node, scopedRoot) };
          const exact = matchesAcademicField(profile, "languages", title);
          if (exact && parseLanguage(section.text, title)) {
            if (sameSection) walk.independentHeadings.add(node);
            return null;
          }
          coverage.language = true;
          return language.block;
        }
        // The preflight omits registered plans. Any remaining body is not
        // vouched for by the plan's column structure.
        if (
          (programmeTables?.size &&
            !section.text &&
            /^(?:study )?plans?$/i.test(title)) ||
          (/^(?:course )?materials$/i.test(title) &&
            isMaterialNote(normalizeLine(section.text).replace(/\.$/, "")))
        ) {
          if (sameSection) walk.independentHeadings.add(node);
          return null;
        }
        // A complete, independently labelled period can stand without its
        // free heading. Never use that heading as a locator or as evidence.
        if (
          profile.periodEvidence &&
          isBoundedPeriodBody(section, profile.fields.period)
        ) {
          if (sameSection) walk.independentHeadings.add(node);
          return "heading";
        }
      }
      if (sameSection) coverage.language = true;
      return headingScope(node, scopedRoot);
    },
    {
      programmeTables,
      isAcademicPeer: independentChapter,
      incompleteProgrammes: walk.incompleteProgrammes,
      isPeriodBlock: (node) =>
        periodBlocks.size > 0 && periodBlocks.has(walk.selectorFor(node) ?? ""),
      onWithheldProgramme: () => {
        coverage.programme = true;
      },
    },
  );
  return coverage;
}

// Compare multiplicities, not just selectors. Several declarations can share
// one paragraph. Do not retain any of the original values in the inventory.
function capturePeriodAnchors(walk: HtmlWalk) {
  const { profile } = walk;
  if (!walk.languageScope || !profile.periodEvidence) return;
  const labels = profile.fields.period?.flatMap(({ labelPattern }) =>
    labelPattern ? [labelPattern] : [],
  );
  const remaining = new Map<string | null, number>();
  readHtmlSections(walk, customHeadings(walk), {
    observePair: (selector, _node, label) => {
      if (matchesAny(label, labels))
        remaining.set(selector, (remaining.get(selector) ?? 0) + 1);
    },
  });
  return (sections: StructuredSection[]) => {
    for (const section of sections) {
      for (const { label, selector } of section.pairs) {
        const count = remaining.get(selector);
        if (!count || !matchesAny(label, labels)) continue;
        if (count === 1) remaining.delete(selector);
        else remaining.set(selector, count - 1);
      }
    }
    return remaining.size > 0;
  };
}

// FU-09 removes rows, tables and inline nodes before building sections.
// Compare node identities under each actual heading. Heading strings alone
// cannot disambiguate a repeated heading that disappears altogether.
function captureCourseSections(walk: HtmlWalk, displacedPeriod: boolean) {
  const { scopedRoot: root, profile, programmeTables } = walk;
  // A staff node can also interrupt a period inside an otherwise intact
  // cell. Compare the labelled value before and after both removal passes.
  const targets = ["contents", "learningOutcomes", "period"] as const;
  const fieldFor = (
    text: string,
    key: "labelPattern" | "sectionHeadingPattern",
  ) =>
    targets.find((field) =>
      profile.fields[field]?.some((rule) => rule[key]?.test(text)),
    );
  const ids = new Map<HTMLElement | null, string>();
  type Group = {
    heading: string | null;
    nodes: Node[];
    textCount: number;
    planAfter?: number;
  };
  const snapshot = (headings: ReadonlyMap<HTMLElement | null, string>) => {
    const groups = new Map<HTMLElement | null, Group>();
    let group: Group = { heading: null, nodes: [], textCount: 0 };
    groups.set(null, group);
    const visit = (node: Node) => {
      if (node.nodeType === NodeType.TEXT_NODE) {
        // Even a single space can be the only separator between two words.
        group.nodes.push(node);
        if (normalizeLine(node.text)) group.textCount++;
        return;
      }
      const el = node as HTMLElement;
      if (programmeTables?.has(el)) {
        // A trailing plan is independent. A plan between paragraphs is a gap.
        if (group.textCount) group.planAfter ??= group.textCount;
        return;
      }
      if (headings.has(el)) {
        const heading = normalizeLine(el.text);
        if (heading) {
          group = { heading, nodes: [], textCount: 0 };
          groups.set(el, group);
          return;
        }
      }
      if (
        el.tagName === "BR" ||
        el.tagName === "WBR" ||
        BLOCK_TAGS.has(el.tagName)
      )
        group.nodes.push(el);
      for (const child of node.childNodes) visit(child);
    };
    visit(root);
    return groups;
  };
  // A label can disappear with its value. Inventory each candidate by its
  // original value container, independently of any neighbouring staff row.
  const labelled = new Map<
    string,
    { field: ExtractedFieldName; value: string | null; breaks: HTMLElement[] }
  >();
  // FU-09 can remove an entire language row with a contact in any cell.
  // Track only its original value anchor, never the withdrawn text.
  const languageRules =
    typeof profile.collectLanguageEvidence === "function"
      ? profile.fields.languages
      : undefined;
  const isLanguageLabel = (label: string) =>
    languageRules?.some(({ labelPattern }) => labelPattern?.test(label));
  const languageCells = new Set<string | null>();
  const remember: ObservePair = (selector, node, label, value) => {
    if (
      (node.tagName === "TD" || node.tagName === "TH") &&
      isLanguageLabel(label)
    ) {
      languageCells.add(selector);
      return;
    }
    const field = fieldFor(label, "labelPattern");
    if (!field || !value) return;
    const key = `${selector}|${label}`;
    labelled.set(key, {
      field,
      value: labelled.has(key) ? null : value,
      breaks: node.querySelectorAll("br, wbr, hr"),
    });
  };
  // Use the extraction visitor for both headings and pairs. The first pass
  // only records evidence for comparison and never returns raw sections.
  const originalIds = new Map<HTMLElement | null, string>();
  readHtmlSections(walk, customHeadings(walk), {
    ids: originalIds,
    observePair: remember,
  });
  const original = snapshot(originalIds);
  const check = (
    parsed: StructuredSection[],
    clean: StructuredDocument,
    withheldProgramme: boolean,
  ) => {
    const fields = new Set<ExtractedFieldName>();
    if (displacedPeriod) fields.add("period");
    const interrupted = new Set<string>();
    const withheld = new Set<string>();
    const mark = (heading: string | null, id?: string) => {
      if (id) interrupted.add(id);
      // Some value rows have no label cell: their heading scopes the table.
      if (
        heading &&
        languageRules?.some(({ sectionHeadingPattern }) =>
          sectionHeadingPattern?.test(heading),
        )
      )
        fields.add("languages");
      const field = heading && fieldFor(heading, "sectionHeadingPattern");
      if (field) {
        fields.add(field);
        if (id) withheld.add(id);
      }
    };
    const remaining = snapshot(ids);
    for (const [node, group] of remaining) {
      if (!original.has(node)) mark(group.heading, ids.get(node));
    }
    const retainedNodes = new Set(
      [...remaining.values()].flatMap((group) => group.nodes),
    );
    let lostSeparator = false;
    for (const [node, { heading, nodes, textCount, planAfter }] of original) {
      const kept = remaining.get(node);
      if (
        kept?.heading !== heading ||
        (planAfter !== undefined && planAfter < textCount) ||
        kept.nodes.length !== nodes.length ||
        nodes.some((n, i) => kept.nodes[i] !== n)
      ) {
        // A supplementary quote may join two words even if another, unrelated
        // staff entry was also removed. A retained block or break separates them.
        let previousText = -1;
        for (const [index, part] of nodes.entries()) {
          if (!retainedNodes.has(part)) continue;
          if (
            part.nodeType === NodeType.TEXT_NODE &&
            normalizeLine(part.text)
          ) {
            if (previousText >= 0 && index > previousText + 1)
              lostSeparator = true;
            previousText = index;
          } else previousText = -1;
        }
        mark(heading, ids.get(node));
        if (kept) mark(kept.heading, ids.get(node));
      }
    }
    // Text-level redaction runs after the DOM pass. Section IDs survive it.
    const retained = new Map(clean.sections.map((s) => [s.id, s]));
    for (const section of parsed) {
      const safe = retained.get(section.id);
      if (section.text !== safe?.text || section.heading !== safe.heading) {
        mark(section.heading, section.id);
        if (safe) mark(safe.heading, section.id);
      }
    }
    const missing = new Map(labelled);
    const missingLanguages = new Set(languageCells);
    for (const section of clean.sections) {
      for (const pair of section.pairs) {
        if (pair.selector && isLanguageLabel(pair.label))
          missingLanguages.delete(pair.selector);
        const field = fieldFor(pair.label, "labelPattern");
        if (!field) continue;
        const key = `${pair.selector}|${pair.label}`;
        const source = missing.get(key);
        if (
          pair.selector &&
          source?.value === pair.value &&
          source.breaks.every((node) => retainedNodes.has(node))
        )
          missing.delete(key);
        else fields.add(field);
      }
    }
    for (const { field } of missing.values()) fields.add(field);
    if (missingLanguages.size) fields.add("languages");
    const evidence = {
      ...clean,
      sections: clean.sections.filter((s) => !withheld.has(s.id)),
    };
    return {
      interrupted,
      fields,
      evidence,
      partial:
        withheldProgramme ||
        lostSeparator ||
        fields.size > 0 ||
        !!clean.ambiguousNameBoundary,
    };
  };
  return { ids, check };
}

// A THEAD may contain a complete horizontal contact record yet also label
// private columns below it. Protect a separately labelled pair, never the
// entire row. Other cells still need their own evidence of public scope.
function labeledPublicCells(
  row: HTMLElement,
  labels: RegExp[],
  isPublicValue?: (text: string) => boolean,
  linked?: ReadonlySet<HTMLElement>,
): HTMLElement[] {
  const [key, ...others] = readRowCells(row);
  const values = others.filter(({ node }) => !linked?.has(node));
  if (
    key?.node.tagName !== "TH" ||
    linked?.has(key.node) ||
    !values.length ||
    !matchesAny(normalizePiiLabel(key.text), labels) ||
    isBarePiiLabel(key.text, CONTACT_PAIR_LABELS)
  )
    return [];
  const label = key.text.normalize("NFKC");
  if (label.includes("@") || label.replace(/\P{N}/gu, "").length >= 6)
    return [];
  const [value] = values;
  if (!value || values.length !== 1) return [key.node];
  return isPublicValue?.(value.text.normalize("NFKC"))
    ? [key.node, value.node]
    : [key.node];
}

// A cell can belong to a different header than its visual neighbour.
// Follow explicit references in this table only. If a private ID is
// duplicated, a second public header cannot make the association safe.
function privateTableValues(rows: HTMLElement[], patterns: RegExp[]) {
  const dependents = new Map<string, HTMLElement[]>();
  const privateIds = new Set<string>();
  for (const row of rows) {
    for (const cell of rowCells(row)) {
      const id = cell.getAttribute("id");
      if (id) {
        const label = normalizeLine(cell.text);
        if (
          matchesAny(label, patterns) ||
          isBarePiiLabel(label, CONTACT_PAIR_LABELS)
        ) {
          privateIds.add(id);
        }
      }
      const refs = cell.getAttribute("headers")?.trim();
      if (!refs) continue;
      for (const ref of refs.split(/\s+/u)) {
        const values = dependents.get(ref);
        if (values) values.push(cell);
        else dependents.set(ref, [cell]);
      }
    }
  }
  const hidden = new Set<HTMLElement>();
  // Set iteration visits newly added IDs once, including header aliases
  // and cycles, without recursively following untrusted markup.
  for (const id of privateIds) {
    for (const value of dependents.get(id) ?? []) {
      hidden.add(value);
      const next = value.getAttribute("id");
      if (next) privateIds.add(next);
    }
  }
  return hidden;
}

// The first TH of a table reads as a column heading. When it labels its own row,
// clear the pair before that reading takes the label and leaves the name.
function stripNameRows(root: HTMLElement, labels?: RegExp[]) {
  let dropped = 0;
  if (!labels?.length) return dropped;
  for (const row of root.querySelectorAll("tr")) {
    const cells = rowCells(row);
    if (!isVerticalThTdRow(cells)) continue;
    for (const [index, cell] of cells.entries()) {
      if (index % 2 || !isBarePiiLabel(normalizeLine(cell.text), labels))
        continue;
      cell.set_content("");
      cells[index + 1]?.set_content("");
      dropped++;
    }
  }
  return dropped;
}

function stripPiiTableColumns(
  root: HTMLElement,
  columnPatterns?: RegExp[],
  nameLabels?: RegExp[],
  academicLabels?: RegExp[],
  stripContactColumns = false,
  academicCells?: WeakSet<HTMLElement>,
  teachingRows?: PiiProfileRules["htmlTeachingRows"],
  structuredFields?: StructuredFields,
  excludeLinePatterns?: RegExp[],
): number {
  if (!columnPatterns || columnPatterns.length === 0) return 0;
  const rowLabels = [
    ...(academicLabels ?? []),
    ...(teachingRows?.labels ?? []),
  ];
  let droppedCount = 0;

  for (const table of root.querySelectorAll("table")) {
    const rows = tableRows(table);
    const linked = stripContactColumns
      ? privateTableValues(rows, columnPatterns)
      : undefined;
    const headers = rows.filter((row) => {
      if (row.parentNode?.tagName !== "THEAD") return false;
      return !(structuredFields && isVerticalThTdRow(rowCells(row)));
    });
    const firstHeader = rows.find((row) => {
      const cells = rowCells(row);
      if (structuredFields && isVerticalThTdRow(cells)) {
        return false;
      }
      return cells.some((cell) => cell.tagName === "TH");
    });
    const headerRows = new Set(
      headers.length ? headers : firstHeader ? [firstHeader] : [],
    );
    // TD-only headers may follow a spanning caption. A leading name label
    // could also introduce a key-value record: hide its value in either case.
    if (nameLabels?.length) {
      for (const row of rows) {
        const cells = rowCells(row);
        if (cells.length < 2 || !cells.every((c) => c.tagName === "TD"))
          continue;
        for (const [idx, cell] of cells.entries()) {
          if (!matchesAny(normalizeLine(cell.text), nameLabels)) continue;
          if (idx % 2 === 0 && cells.length % 2 === 0) {
            // This can be one of several key/value pairs in a single row.
            // Retain the column positions until the grid below is built.
            cells[idx + 1]?.set_content("");
            droppedCount++;
          }
          headerRows.add(row);
        }
      }
    }
    if (headerRows.size === 0 && !linked?.size) continue;

    const cells: {
      node: HTMLElement;
      start: number;
      end: number;
      header: boolean;
    }[] = [];
    const mixedHeaders = new Set<HTMLElement>();
    const mixedHours = new Set<number>();
    const piiColumns = new Set<number>();
    const implicitColumns = new Set<number>();
    let group: HTMLElement | null = null;
    const occupiedUntil = new Map<number, number>();

    rows.forEach((row, rowIndex) => {
      if (row.parentNode !== group) {
        group = row.parentNode;
        occupiedUntil.clear();
      }
      const header = headerRows.has(row);
      const nodes = rowCells(row);
      // Infer columns structurally. A year or ordinal in another header
      // says nothing about which column contains personal data.
      const contactHeadings =
        stripContactColumns &&
        header &&
        rows.length > 1 &&
        (row.parentNode?.tagName === "THEAD" ||
          nodes.every((node) => node.tagName === "TH"));
      // A horizontal value may itself be styled as a column heading.
      // Clear it in place so row and column spans stay intact.
      const horizontal = new Set<HTMLElement>();
      if (contactHeadings) {
        const visible = readRowCells(row);
        for (const [index, cell] of visible.entries()) {
          // Explicit row pairs are handled by stripContactCells.
          if (
            isRowHeader(cell.node) ||
            !isBarePiiLabel(cell.text, CONTACT_PAIR_LABELS)
          )
            continue;
          const adjacent = visible[index + 1];
          if (!adjacent) continue;
          const label = normalizePiiLabel(adjacent.text).replace(
            /\s+\d{1,4}(?:[/–-]\d{1,4})?$/u,
            "",
          );
          // A contact may wrap or include text after the number. Preserve
          // independently labelled academic columns, including dated ones.
          if (
            !matchesAny(label, academicLabels) &&
            (adjacent.node.tagName === "TD" ||
              adjacent.text.includes("@") ||
              adjacent.lines.some(
                (line) =>
                  /^[+\d().\s-]+$/u.test(line) ||
                  line.replace(/\D/g, "").length >= 6,
              ))
          ) {
            const values = contactValueCells(visible, index + 1, academicCells);
            // A leading pair can follow empty alignment cells. Keep those
            // cells in the physical grid, but only count visible labels here.
            const value = values.map((n) => n.text).join("");
            if (
              index === 0 &&
              !cell.node.getAttribute("scope")?.trim() &&
              (value.includes("@") ||
                value.normalize("NFKC").replace(/\P{N}/gu, "").length >= 6)
            ) {
              horizontal.add(cell.node);
            }
            for (const node of values) {
              node.set_content("");
              droppedCount++;
            }
          }
        }
      }
      let column = 0;
      for (const node of nodes) {
        while ((occupiedUntil.get(column) ?? 0) > rowIndex) column++;
        const start = column;
        const end = start + cellSpan(node, "colspan");
        const rowSpan = cellSpan(node, "rowspan");
        const fields =
          header && structuredFields
            ? structuredFields.classify(
                node,
                columnPatterns,
                excludeLinePatterns,
              )
            : undefined;
        const matchesColumnHeader =
          fields?.privateField ??
          (header && matchesAny(normalizeLine(node.text), columnPatterns));
        // Keep the earlier academic text for inline redaction, but still
        // remove all values governed by a final staff field.
        if (fields?.privateField && fields.hasAcademic) mixedHeaders.add(node);
        if (
          fields?.hoursWithInlineStaff &&
          headerRows.size === 1 &&
          end === start + 1 &&
          rowSpan === 1
        )
          mixedHours.add(start);
        const privateHeader =
          header &&
          (matchesColumnHeader ||
            (stripContactColumns &&
              ((contactHeadings && !isRowHeader(node)) ||
                /^col(?:group)?$/iu.test(
                  node.getAttribute("scope")?.trim() ?? "",
                )) &&
              isBarePiiLabel(normalizeLine(node.text), CONTACT_PAIR_LABELS)));
        if (privateHeader || rowSpan !== 1) {
          for (; column < end; column++) {
            if (privateHeader)
              (horizontal.has(node) ? implicitColumns : piiColumns).add(column);
            if (rowSpan !== 1) {
              occupiedUntil.set(
                column,
                Math.max(
                  occupiedUntil.get(column) ?? 0,
                  rowSpan === 0 ? rows.length : rowIndex + rowSpan,
                ),
              );
            }
          }
        }
        cells.push({ node, start, end, header });
        column = end;
      }
    });

    if (!piiColumns.size && !implicitColumns.size && !linked?.size) continue;
    // Classify before deleting any cells. A neighbouring numeric fragment
    // must not disappear before the rest of the same row is examined.
    const labeled = new Set(
      implicitColumns.size
        ? rows.flatMap((row) =>
            headerRows.has(row)
              ? []
              : labeledPublicCells(row, rowLabels, teachingRows?.value, linked),
          )
        : [],
    );
    for (const { node, start, end, header } of cells) {
      if (linked?.has(node)) {
        if (normalizeLine(node.text)) droppedCount++;
        node.set_content("");
        continue;
      }
      // Recognized academic keys below a TD-only name row aren't values.
      if (
        nameLabels?.length &&
        !header &&
        start === 0 &&
        end === 1 &&
        matchesAny(normalizePiiLabel(node.text), academicLabels)
      )
        continue;
      let privateCell = false;
      for (let column = start; column < end && !privateCell; column++) {
        privateCell =
          piiColumns.has(column) ||
          (implicitColumns.has(column) && !labeled.has(node));
      }
      if (!privateCell || mixedHeaders.has(node)) continue;
      // A self-contained staff annotation can share a heading with Hours.
      // Only a plain hours count under that single heading is unambiguous.
      if (
        !header &&
        mixedHours.has(start) &&
        end === start + 1 &&
        node.tagName === "TD" &&
        !node.hasAttribute("headers") &&
        node.childNodes.length === 1 &&
        node.firstChild?.nodeType === NodeType.TEXT_NODE &&
        /^\d{1,3}$/u.test(node.text.trim())
      )
        continue;
      if (!header && normalizeLine(node.text)) droppedCount++;
      node.remove();
    }
  }

  return droppedCount;
}

function cellSpan(cell: HTMLElement, attribute: "colspan" | "rowspan"): number {
  const raw = cell.getAttribute(attribute)?.trim() ?? "";
  const parsed = Number(/^\+?\d+/.exec(raw)?.[0] ?? 1);
  return attribute === "colspan"
    ? Math.max(1, Math.min(parsed, 1_000))
    : Math.min(parsed, 65_534);
}

function extractInlineKeyValue(
  line: string,
  section: string | null,
  selector: string | null,
): KeyValuePair | null {
  const colonIdx = line.indexOf(":");
  if (colonIdx <= 0 || colonIdx > 80) return null;
  const label = line.slice(0, colonIdx).trim();
  const value = line.slice(colonIdx + 1).trim();
  if (!label || !value) return null;
  // Avoid false positives on URLs (e.g. "https://...")
  if (value.startsWith("//")) return null;
  return { label, value, page: null, section, selector };
}

// FU-03. Recognize the label independently of the presence or safety of
// its value. An empty suffix is an unqualified declaration.
function fitLanguageSuffix(line: string, patterns: RegExp[] | undefined) {
  for (const pattern of patterns ?? []) {
    pattern.lastIndex = 0;
    const prefix = pattern.exec(line)?.[0];
    if (!prefix) continue;
    const suffix = line.slice(prefix.length).split(/[:：]/, 1)[0]?.trim() ?? "";
    if (!/^contacts?\b/i.test(suffix)) return suffix;
  }
}

function fitStaffBoundary(
  line: string,
  cut: boolean,
  academicLabels: RegExp[],
  languageLabels: RegExp[] | undefined,
): "academic" | "staff" | "uncertainLanguage" {
  const pair = cut ? null : extractInlineKeyValue(line, null, null);
  const complete = pair && /[\p{L}\p{N}]/u.test(pair.value);
  const suffix = fitLanguageSuffix(line, languageLabels);
  if (suffix !== undefined) {
    if (!complete) return "uncertainLanguage";
    if (!suffix) return "academic";
    const qualifier = /^\((.+)\)$/.exec(suffix)?.[1] ?? suffix;
    return isCitableLanguageSubdivision(qualifier, pair.value)
      ? "academic"
      : "uncertainLanguage";
  }
  // Name, short name and title can describe the person.
  if (!complete || /^(?:short\s+name|name|title)$/i.test(pair.label))
    return "staff";
  return academicLabels.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.exec(pair.label)?.[0] === pair.label;
  })
    ? "academic"
    : "staff";
}

// FU-03. Record the original boundaries without retaining private text.
// Runs detect joins across a removed block. An inline removal can also
// erase a leading or trailing condition without joining two surviving words.
function capturePrivateGaps(
  walk: HtmlWalk,
  headings: ReadonlySet<HTMLElement>,
  embedded: { nodes: Set<Node>; lines: number; language: boolean },
  languageLabels: RegExp[] | undefined,
  resumeAfterStaff: (line: string, cut: boolean) => boolean,
) {
  const { scopedRoot, profile, privateElements } = walk;
  const noise = [...NOISE_TAGS, ...(profile.excludeSelectors ?? [])];
  const excluded = new Set(scopedRoot.querySelectorAll(noise.join(", ")));
  const privateNodes = new Set(privateElements);
  const sections = profile.pii?.sectionSelectors;
  if (sections?.length)
    for (const node of scopedRoot.querySelectorAll(sections.join(", ")))
      privateNodes.add(node);
  const inlinePatterns = profile.pii?.inlineLinePatterns;
  if (!privateNodes.size && !excluded.size && !inlinePatterns?.length) return;
  const runs = new WeakMap<Node, number>();
  const damaged = new WeakSet<Node>();
  const interruptedParagraph = new WeakSet<Node>();
  // A language heading governs all its paragraphs up to the next heading.
  // A removed paragraph may qualify a value on either side of it.
  const languageHeadings = profile.fields.languages?.flatMap(
    ({ sectionHeadingPattern }) =>
      sectionHeadingPattern ? [sectionHeadingPattern] : [],
  );
  const proseHeadings = [
    ...(profile.fields.learningOutcomes ?? []),
    ...(profile.fields.contents ?? []),
  ].flatMap(({ sectionHeadingPattern }) =>
    sectionHeadingPattern ? [sectionHeadingPattern] : [],
  );
  let prose:
    | { heading: HTMLElement; intactLine: boolean; lostLine: boolean }
    | undefined;
  const declarations = new WeakMap<Node, { lostText: boolean }>();
  let declaration: { lostText: boolean } | undefined;
  let lostText = false;
  const originalLine: Node[] = [];
  const paragraph: Node[] = [];
  const starts: number[] = [];
  let lineStart = 0;
  let paragraphCut = false;
  let cut = false;
  let continuation: "embedded" | "standalone" | undefined;
  let hiddenRole = false;
  function finishParagraph(end: number) {
    const finished = paragraph.splice(0, end);
    if (paragraphCut)
      for (const node of finished) interruptedParagraph.add(node);
    starts.length = 0;
    paragraphCut = false;
    lineStart = 0;
  }
  function damageAncestors(node: Node) {
    for (
      let parent = node.parentNode;
      parent && !damaged.has(parent);
      parent = parent.parentNode
    )
      damaged.add(parent);
  }
  // A node boundary or BR can split the role or precede its colon.
  // Look back through the label only (same bound as isInlinePiiLine).
  function wrappedRoleStart(index: number, part: string, independent: boolean) {
    const colon = part.search(/[:：]/);
    if (colon < 0 || colon > 80) return;
    let tail = part.slice(0, colon + 1);
    let previous = starts.length - 1;
    let start = lineStart;
    for (let i = index - 1; i >= 0 && tail.length <= 81; i--) {
      if (i < start) start = starts[previous--] ?? 0;
      const node = paragraph[i];
      if (!node) break;
      const prefix = normalizeLine(node.text);
      for (const candidate of [prefix + tail, `${prefix} ${tail}`]) {
        if (
          inlinePatterns?.some((pattern) => {
            const match = pattern.exec(candidate);
            return (
              match &&
              match.index < prefix.length &&
              match.index + match[0].length === candidate.length
            );
          })
        ) {
          // A compound label standing on its own belongs to the structured pass.
          if (
            independent &&
            (start === lineStart ||
              (i === start &&
                isBarePiiLabel(candidate, profile.pii?.inlineLabelPatterns)))
          )
            return;
          return start;
        }
      }
      if (/[:：]/.test(prefix)) break;
      tail = prefix + tail;
    }
  }
  function flush(softBreak = false) {
    const line = paragraph.slice(lineStart);
    // A removal can erase any part of the label. Inspect up to the original
    // colon and keep only a veto. Only surviving nodes below can end a
    // staff attribution or supply a value.
    if (cut && !embedded.language) {
      let label = "";
      for (const node of originalLine) {
        const text = node.text;
        const end = text.search(/[:：]/);
        label += end < 0 ? text : text.slice(0, end);
        if (end >= 0) break;
      }
      embedded.language =
        fitLanguageSuffix(normalizeLine(label), languageLabels) !== undefined;
    }
    originalLine.length = 0;
    // Test both literal text and inline boundaries. Markup can split a role
    // or insert it in the middle of a word. A standalone role is handled by
    // the structured pass, including its continuation on the following line.
    if (hiddenRole && !line.length && !continuation) {
      // The label occupied its own line. Keep the preceding declaration
      // intact even if the private element itself will be removed.
      continuation = "standalone";
      cut = false;
    } else if (inlinePatterns?.length && line.length) {
      const parts = line.map((node) => node.text);
      const literal = normalizeLine(parts.join(""));
      // BR can wrap both the first value and any subsequent names. Only
      // an independent academic field or a block ends that attribution.
      if (continuation && resumeAfterStaff(literal, cut)) {
        continuation = undefined;
        finishParagraph(lineStart);
      }
      const independent = isInlinePiiLine(
        literal,
        profile.pii?.inlineLabelPatterns,
      );
      let wrapped: number | undefined;
      for (const [index, part] of parts.entries()) {
        wrapped = wrappedRoleStart(lineStart + index, part, independent);
        if (wrapped !== undefined) break;
      }
      if (
        continuation ||
        hiddenRole ||
        wrapped !== undefined ||
        (!independent &&
          (matchesAny(literal, inlinePatterns) ||
            matchesAny(normalizeLine(parts.join(" ")), inlinePatterns)))
      ) {
        if (!continuation)
          embedded.language ||= matchesAny(literal, languageHeadings);
        continuation ??= "embedded";
        for (const node of wrapped === undefined
          ? line
          : paragraph.slice(wrapped)) {
          embedded.nodes.add(node);
          damageAncestors(node);
        }
        if (continuation === "embedded") {
          embedded.lines++;
          embedded.language ||= !!declaration;
          cut = true;
          lostText = true;
        }
      }
      // The extractor cites a headed objective or syllabus as a whole.
      // Withhold its heading if other lines would become a partial quote.
      if (prose && continuation !== "standalone") {
        if (continuation) prose.lostLine = true;
        else prose.intactLine = true;
        if (prose.lostLine && prose.intactLine) damaged.add(prose.heading);
      }
    }
    hiddenRole = false;
    if (cut) {
      for (const node of line) damaged.add(node);
      // A qualifier can wrap at BR. An explicit role on its own line
      // identifies an independent contact instead of an offer condition.
      const independent = isBarePiiLabel(
        normalizeLine(line.map((node) => node.text).join("")),
        profile.pii?.inlineLabelPatterns,
      );
      paragraphCut ||= !independent;
      if (declaration && lostText && !independent) declaration.lostText = true;
    }
    if (!softBreak) {
      continuation = undefined;
      finishParagraph(paragraph.length);
    } else if (line.length) starts.push(lineStart);
    lineStart = paragraph.length;
    cut = false;
    lostText = false;
  }
  let run = 0;
  function visit(node: Node) {
    if (node.nodeType === NodeType.TEXT_NODE) {
      originalLine.push(node);
      runs.set(node, run);
      if (node.text.trim()) {
        paragraph.push(node);
        if (declaration) declarations.set(node, declaration);
      }
      return;
    }
    const element = node as HTMLElement;
    const tag = element.tagName;
    if (tag === "BR") return flush(true);
    const heading = HEADING_TAGS.has(tag) || headings.has(element);
    const boundary = BLOCK_TAGS.has(tag) || heading;
    if (boundary) flush();
    if (heading) {
      declaration = undefined;
      prose = undefined;
    }
    if (privateNodes.has(element) || excluded.has(element)) {
      run++;
      cut = !boundary;
      if (cut) originalLine.push(node);
      // The private element pass may remove the role itself before the
      // structured reader sees the remaining lines.
      if (!boundary && privateNodes.has(element))
        hiddenRole ||= matchesAny(normalizeLine(node.text), inlinePatterns);
      if (declaration && privateNodes.has(element)) {
        const text = normalizeLine(node.text);
        if (text && !isInlinePiiLine(text, profile.pii?.inlineLabelPatterns)) {
          if (boundary) declaration.lostText = true;
          else lostText = true;
        }
      }
      damageAncestors(node);
    } else for (const child of node.childNodes) visit(child);
    if (boundary) flush();
    if (heading && matchesAny(normalizeLine(node.text), languageHeadings))
      declaration = { lostText: false };
    if (heading && matchesAny(normalizeLine(node.text), proseHeadings))
      prose = { heading: element, intactLine: false, lostLine: false };
  }
  visit(scopedRoot);
  flush();
  return (nodes: readonly Node[], scope: "language" | "line" | "join") => {
    let first: number | undefined;
    for (const node of nodes) {
      if (scope !== "join" && damaged.has(node)) return true;
      if (
        scope === "language" &&
        (interruptedParagraph.has(node) || declarations.get(node)?.lostText)
      )
        return true;
      if (!node.text.trim()) continue;
      const current = runs.get(node);
      first ??= current;
      if (current !== first) return true;
    }
    return false;
  };
}

// FU-03. The enclosing label is a separate declaration from a nested
// dedicated selector. Check the original value cell (or the text nodes of
// this particular line) even when a different occurrence has the same text.
function captureCodePairs(walk: HtmlWalk) {
  const { profile } = walk;
  const academicLabels = Object.values(profile.fields).flatMap((rules) =>
    rules.flatMap((rule) => (rule.labelPattern ? [rule.labelPattern] : [])),
  );
  const languageLabels = profile.fields.languages?.flatMap(
    ({ labelPattern }) => (labelPattern ? [labelPattern] : []),
  );
  const creditLabels = profile.fields.credits?.flatMap(({ labelPattern }) =>
    labelPattern ? [labelPattern] : [],
  );
  const labels = profile.fields.code?.flatMap(({ labelPattern }) =>
    labelPattern ? [labelPattern] : [],
  );
  const headings = customHeadings(walk);
  const embedded = { nodes: new Set<Node>(), lines: 0, language: false };
  let interrupted = false;
  let languageInterrupted = false;
  // Both the original inline walk and the structured staff pass can discard
  // a declaration. Losing a possible qualifier vetoes even a separate offer.
  function resumeAfterStaff(line: string, cut: boolean) {
    const boundary = fitStaffBoundary(
      line,
      cut,
      academicLabels,
      languageLabels,
    );
    if (boundary === "uncertainLanguage") {
      languageInterrupted = true;
      interrupted = true;
    }
    return boundary === "academic";
  }
  const crossesGap = capturePrivateGaps(
    walk,
    headings,
    embedded,
    languageLabels,
    resumeAfterStaff,
  );
  const originals = new Map<
    Node,
    {
      label: string;
      value: string;
      labelSelector: string;
      selector: string;
      markup?: string;
      nodes?: readonly Node[];
    }
  >();
  readHtmlSections(walk, headings, {
    observePair(selector, source, label, value, labelSelector, nodes) {
      if (!matchesAny(label, labels)) return;
      const literal = nodes
        ? nodes.map((node) => node.text).join("")
        : source.text;
      if (!selector || !labelSelector || !literal.trimEnd().endsWith(value)) {
        interrupted = true;
        return;
      }
      originals.set(nodes?.[0] ?? source, {
        label,
        value,
        selector,
        labelSelector,
        ...(nodes ? { nodes } : { markup: source.innerHTML }),
      });
    },
  });
  const acceptLine = (nodes: readonly Node[], language = false) => {
    if (!crossesGap?.(nodes, language ? "language" : "line")) return true;
    interrupted = true;
    languageInterrupted ||= language;
    return false;
  };
  const acceptElement = (source: HTMLElement, credit = false) => {
    if (!crossesGap || source.childNodes.length === 0) return true;
    if (!credit) return acceptLine([source]);
    // The credit inventory independently vetoes lost suffixes while keeping
    // the surviving amount in the partial text fingerprint.
    let intact = true;
    extractInlineLinesFromElement(
      source,
      profile.excludeLinePatterns,
      undefined,
      undefined,
      (_block, _list, parts) => {
        if (crossesGap(parts, "join")) intact = false;
      },
    );
    interrupted ||= !intact;
    return intact;
  };
  const accept: InspectPair<boolean> = (
    selector,
    source,
    label,
    value,
    labelSelector,
    nodes,
  ) => {
    if (
      !matchesAny(
        normalizePiiLabel(scrubPiiText(label, profile.pii).text),
        labels,
      )
    ) {
      if (nodes || acceptElement(source, matchesAny(label, creditLabels)))
        return true;
      languageInterrupted ||= matchesAny(label, languageLabels);
      return false;
    }
    const key = nodes?.[0] ?? source;
    const before = originals.get(key);
    if (
      before &&
      before.selector === selector &&
      before.labelSelector === labelSelector &&
      before.label === label &&
      before.value === value &&
      scrubPiiText(value, profile.pii).text === value &&
      !value.includes("\n") &&
      !isInlinePiiLine(value, profile.pii?.inlineLabelPatterns) &&
      (nodes
        ? before.nodes?.length === nodes.length &&
          nodes.every((node, i) => node === before.nodes?.[i])
        : before.markup === source.innerHTML)
    ) {
      originals.delete(key);
      return true;
    }
    interrupted = true;
    return false;
  };
  return {
    accept,
    acceptLine,
    acceptElement,
    // A redacted line must not expose the rest of the staff attribution.
    resumeAfterStaff(line: string, nodes?: readonly Node[]) {
      return resumeAfterStaff(line, !!nodes && !!crossesGap?.(nodes, "line"));
    },
    redactEmbedded() {
      const parents = new Set<HTMLElement>();
      for (const node of embedded.nodes)
        if (node.parentNode) parents.add(node.parentNode);
      for (const parent of parents)
        parent.childNodes = parent.childNodes.filter(
          (node) => !embedded.nodes.has(node),
        );
      return embedded.lines;
    },
    languageInterrupted: () => languageInterrupted || embedded.language,
    interrupted: () =>
      interrupted ||
      embedded.language ||
      embedded.lines > 0 ||
      originals.size > 0,
  };
}

// FU-03. Record node identity before even technical removals. A surviving
// element may have lost a descendant, including one with no visible text.
function captureLiteralCodes(
  root: HTMLElement,
  css: string,
  profile: ConnectorExtractionProfile,
  selectorFor: (node: HTMLElement) => string | null,
) {
  const original = new Map<HTMLElement, string>();
  for (const node of root.querySelectorAll(css)) {
    original.set(node, node.innerHTML);
  }
  return (scope: HTMLElement) => {
    const remaining = scope.querySelectorAll(css);
    let interrupted = original.size !== remaining.length;
    for (const node of remaining) {
      const lines = extractInlineLinesFromElement(
        node,
        profile.excludeLinePatterns,
      );
      const [text] = lines;
      // The direct code rule cites [0, text.length) on the original node.
      // Neither trimming a prefix nor joining lines preserves that interval.
      if (
        original.get(node) === node.innerHTML &&
        selectorFor(node) &&
        lines.length === 1 &&
        text &&
        node.text.slice(0, text.length) === text &&
        scrubPiiText(text, profile.pii).text === text &&
        !isInlinePiiLine(text, profile.pii?.inlineLabelPatterns)
      )
        continue;
      interrupted = true;
      // A labelled parent must not recover a recomposed value either.
      node.set_content("");
    }
    original.clear();
    return interrupted;
  };
}

/**
 * Deterministically parses HTML into structured sections while stripping
 * technical noise, `<meta name="author">`, declared PII selectors, and
 * declared PII table columns before any text is read.
 */
export function parseHtmlDocument(
  bytes: Uint8Array,
  profile: ConnectorExtractionProfile,
  contentType?: string | null,
  collectLanguageAnchors = false,
  purpose: "extract" | "normalize" = "extract",
): ParsedHtmlResult {
  // Keep the original capture intact. Latin-1 maps bytes one-to-one, including
  // for UTF-8 documents. Only omit the payload, never the node or its alt text.
  let input = bytes;
  if (
    profile.compactInlineImages &&
    bytes.byteLength > MAX_HTML_BYTES &&
    bytes.byteLength <= MAX_INLINE_IMAGE_DOCUMENT_BYTES
  ) {
    const compact = Buffer.from(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength,
    )
      .toString("latin1")
      .replace(
        /(<img\s+(?:(?:alt|title|class|height|width)\s*=\s*(?:"[^"<>]{0,512}"|'[^'<>]{0,512}')\s+){0,4}src\s*=\s*(["'])data:image\/(?:jpeg|png);base64,)[a-z0-9+/]+={0,2}\2/gi,
        "$1$2",
      );
    input = Buffer.from(compact, "latin1");
  }
  if (input.byteLength > MAX_HTML_BYTES) {
    throw new RangeError("HTML extraction byte limit exceeded");
  }
  const html = decodeHtmlBytes(
    input,
    contentType,
    profile.defaultEncoding ?? "utf-8",
  );
  const originalAnchors = profile.originalHtmlAnchors
    ? originalHtmlSelectors(html, MAX_HTML_DEPTH, true)
    : null;
  const fullDom = parse(originalAnchors?.extractionSource ?? html, {
    comment: false,
  });
  assertHtmlDepth(fullDom);
  const creditRules = htmlCreditRules(profile);
  const collectDeclarations =
    profile.periodEvidence || profile.collectLanguageEvidence || creditRules;
  const originalSelector =
    originalAnchors?.selectorFor ??
    (collectDeclarations || collectLanguageAnchors
      ? originalHtmlSelectors(html, MAX_HTML_DEPTH).selectorFor
      : null);
  const locateElement = originalSelector ?? buildElementSelector;
  const selectorFor = (node: HTMLElement) => locateElement(node) ?? null;
  const guard = profile.pii?.htmlPrivateElements;
  const privateElements = guard
    ? new Set(fullDom.querySelectorAll(guard.css).filter(guard.accepts))
    : undefined;
  const codeRoot = profile.htmlLiteralCodeSelector
    ? (fullDom.querySelector("body") ?? fullDom)
    : undefined;
  const codePairs = codeRoot
    ? captureCodePairs({
        scopedRoot: codeRoot,
        privateElements,
        profile,
        selectorFor,
        originalSelector,
        independentHeadings: new Set(),
      })
    : undefined;
  const checkCodes =
    codeRoot && profile.htmlLiteralCodeSelector
      ? captureLiteralCodes(
          codeRoot,
          profile.htmlLiteralCodeSelector,
          profile,
          selectorFor,
        )
      : undefined;
  const courseRows = profile.htmlCourseRows
    ? captureCourseRows(
        fullDom,
        selectorFor,
        profile.htmlCourseRows,
        profile.fields.period,
      )
    : undefined;
  const creditScope =
    courseRows && courseCreditScope(courseRows, profile, NOISE_TAGS);
  const textAnchors = collectLanguageAnchors
    ? new Map<string, RawHtmlSectionAnchors>()
    : undefined;

  // Count and discard personal metadata tags (never persisted).
  let droppedMetadataCount = 0;
  for (const meta of fullDom.querySelectorAll("meta")) {
    const isAuthor = ["name", "property"].some((attribute) =>
      AUTHOR_METADATA.has(
        meta.getAttribute(attribute)?.trim().toLowerCase() ?? "",
      ),
    );
    if (!isAuthor) continue;
    const content = meta.getAttribute("content")?.trim() ?? "";
    if (content.length > 0) droppedMetadataCount++;
    meta.remove();
  }

  // Remove non-content elements across the document.
  for (const tag of NOISE_TAGS) {
    for (const el of fullDom.querySelectorAll(tag)) {
      el.remove();
    }
  }

  const scopedRoot = profile.rootSelector
    ? fullDom.querySelector(profile.rootSelector)
    : (fullDom.querySelector("body") ?? fullDom);

  if (!scopedRoot) {
    return {
      document: {
        format: "html",
        pages: [],
        sections: [],
        droppedMetadataCount,
        droppedPiiSectionsCount: 0,
        droppedPiiTableColumnsCount: 0,
      },
      querySelectorAll: () => [],
    };
  }

  const nameRoles = profile.pii?.joinSplitNameLabels
    ? profile.pii.sectionHeadingPatterns
    : undefined;
  if (nameRoles?.length && profile.pii?.htmlNameLabels?.length) {
    for (const first of scopedRoot.querySelectorAll("p:first-of-type")) {
      joinNameLabelParagraphs(first, nameRoles);
    }
  }

  // Redacting a heading can make unrelated blocks appear adjacent. Preserve
  // the original anchors, never the text, and require the node to survive.
  type Anchor = { target: HTMLElement; path: string | null };
  const anchors = new Map<GuardedHtmlSelector, WeakMap<HTMLElement, Anchor>>();
  for (const rule of Object.values(profile.fields).flat()) {
    const selector = rule?.selector;
    if (!selector || typeof selector === "string") continue;
    const original = new WeakMap<HTMLElement, Anchor>();
    for (const node of scopedRoot.querySelectorAll(selector.css)) {
      if (selector.accepts(node)) {
        // Original IDs can themselves contain personal data.
        const target = selector.citePreviousHeading
          ? node.previousElementSibling
          : node;
        if (!target) continue;
        if (
          target !== node &&
          originalAnchors &&
          locateElement(node) === undefined
        )
          continue;
        const anchor = originalSelector
          ? originalSelector(target)
          : buildElementSelector(target, false);
        if (anchor !== undefined || !originalAnchors) {
          original.set(node, { target, path: anchor ?? null });
        }
      }
    }
    anchors.set(selector, original);
  }

  // Strip technical non-PII noise selectors.
  for (const selector of profile.excludeSelectors ?? []) {
    for (const el of scopedRoot.querySelectorAll(selector)) {
      el.remove();
    }
  }

  const languagePatterns = profile.fields.languages?.flatMap(
    ({ sectionHeadingPattern }) =>
      sectionHeadingPattern ? [sectionHeadingPattern] : [],
  );
  const walk: HtmlWalk = {
    scopedRoot,
    privateElements,
    profile,
    originalSelector,
    selectorFor,
    programmeTables: courseRows?.programmeTables,
    incompleteProgrammes: courseRows?.incompleteProgrammes,
    independentHeadings: new Set(),
    languageScope:
      typeof profile.collectLanguageEvidence === "function"
        ? (heading, title) => {
            // Redaction can expose a previously obscured language label.
            if (
              !matchesAny(title, languagePatterns) &&
              !matchesAny(
                scrubPiiText(title, profile.pii).text,
                languagePatterns,
              )
            )
              return undefined;
            return headingScope(heading, scopedRoot, "section");
          }
        : undefined,
  };
  const checkCredits =
    creditRules &&
    captureHtmlCreditIntegrity(
      walk,
      creditRules,
      (options) => readHtmlSections(walk, customHeadings(walk), options),
      (node) =>
        extractInlineLinesFromElement(node, profile.excludeLinePatterns)
          .join("\n")
          .trim(),
    );
  const missingPeriod = capturePeriodAnchors(walk);
  const courseSections = courseRows
    ? captureCourseSections(walk, courseRows.displacedPeriod)
    : undefined;

  // Layer 1 PII removal: strip declared PII selectors completely before reading text.
  let droppedPiiSectionsCount = 0;
  if (courseRows && profile.htmlCourseRows) {
    // A later teaching grid must not redact columns of an earlier plan.
    // Prune rejected rows first, then recheck the surviving original rows
    // both here and after selector removal, before column sanitisation.
    for (const table of courseRows.incompleteProgrammes) {
      if (!courseRows.privateTables.has(table)) continue;
      const members = tableRows(table);
      const kept = members.filter((row) => !courseRows.privateRows.has(row));
      if (
        !kept.some(profile.htmlCourseRows.isProgrammeHeader) ||
        profile.htmlCourseRows.teachingTables(kept).has(table)
      )
        continue;
      for (const row of members) {
        if (!courseRows.privateRows.has(row)) continue;
        row.remove();
        droppedPiiSectionsCount++;
      }
      courseRows.privateTables.delete(table);
    }
  }
  const embeddedZones = codePairs?.redactEmbedded() ?? 0;
  for (const el of privateElements ?? []) {
    el.remove();
    droppedPiiSectionsCount++;
  }
  for (const selector of profile.pii?.sectionSelectors ?? []) {
    for (const el of scopedRoot.querySelectorAll(selector)) {
      el.remove();
      droppedPiiSectionsCount++;
    }
  }

  // Removing nested nodes can make a column heading legible. Inspect it
  // again before later guards remove the heading or individual cells.
  if (courseRows && profile.htmlCourseRows) {
    for (const table of profile.htmlCourseRows.teachingTables(
      scopedRoot.querySelectorAll("tr"),
    ))
      courseRows.privateTables.add(table);
  }

  // Collect connector-declared semantic headings (e.g. .b-detail__subtitle, td.TitleInfoCard).
  const customHeadingSet = customHeadings(walk);

  // Layer 1 PII removal: strip declared PII table columns before reading text.
  const academicLabels = Object.values(profile.fields).flatMap((rules) =>
    rules.flatMap((rule) => (rule.labelPattern ? [rule.labelPattern] : [])),
  );
  const academicCells = collectLanguageAnchors
    ? academicColumnCells(scopedRoot, academicLabels)
    : undefined;
  const structuredInlineFields = profile.pii?.htmlStructuredInlineFields
    ? structuredFieldReader(
        academicLabels,
        profile.fields.contents,
        profile.pii.htmlStaffLists
          ? "section"
          : nameRoles
            ? "previous"
            : undefined,
        profile.pii.inlineLinePatterns,
        profile.pii.htmlTeachingMethod,
        codePairs?.resumeAfterStaff,
      )
    : undefined;
  const droppedNameRows = stripNameRows(
    scopedRoot,
    profile.pii?.htmlRowNameLabels,
  );
  const droppedPiiTableColumnsCount = stripPiiTableColumns(
    scopedRoot,
    profile.pii?.tableColumnPatterns,
    profile.pii?.htmlNameLabels,
    academicLabels,
    collectLanguageAnchors,
    academicCells,
    profile.pii?.htmlTeachingRows,
    structuredInlineFields,
    profile.excludeLinePatterns,
  );
  const droppedNames = stripHtmlNames(
    scopedRoot,
    profile.pii?.htmlNameLabels,
    nameRoles,
    structuredInlineFields,
    profile.pii?.htmlWrappedName?.list?.labels,
  );
  const staffHeadings = profile.pii?.sectionHeadingPatterns;
  if (profile.pii?.htmlSemanticSections && structuredInlineFields)
    walk.staffBlocks = {
      fields: structuredInlineFields,
      headings: customHeadingSet,
    };
  const losesQualifier = trackLanguageSubdivisions(walk);
  let lostLanguageSubdivision = false;
  if (staffHeadings?.length)
    droppedPiiSectionsCount += stripHeadingRanges(
      scopedRoot,
      customHeadingSet,
      (element, title, level, insidePrivateRange) => {
        const staff = structuredInlineFields
          ? structuredInlineFields.classify(
              element,
              staffHeadings,
              profile.excludeLinePatterns,
            ).privateField
          : matchesAny(title, staffHeadings);
        if (losesQualifier && (staff || !insidePrivateRange))
          lostLanguageSubdivision ||= losesQualifier(
            element,
            title,
            level,
            staff,
          );
        return staff ? scopedRoot : null;
      },
      profile.pii?.htmlSemanticSections ? { staffWalk: walk } : undefined,
    );
  // Whole staff sections are already gone. Only loose lines are left.
  const wrappedNames = stripWrappedNames(scopedRoot, profile);
  const inlinePatterns = profile.pii?.inlineLabelPatterns;
  const inlineLinePatterns = profile.pii?.inlineLinePatterns;
  let droppedPiiInlineZonesCount =
    embeddedZones +
    wrappedNames.dropped +
    droppedNameRows +
    droppedNames.dropped +
    stripPiiLabeledGroups(
      scopedRoot,
      inlinePatterns,
      collectLanguageAnchors,
      profile.excludeLinePatterns,
      academicLabels,
      academicCells,
      structuredInlineFields,
    ) +
    stripPiiInlineText(
      scopedRoot,
      inlinePatterns,
      profile.excludeLinePatterns,
      inlineLinePatterns,
      customHeadingSet,
      structuredInlineFields,
    );

  let sectionsWithProgrammes: StructuredSection[] | undefined;
  if (courseRows && profile.htmlCourseRows) {
    // Let the standard privacy guards inspect the original table layout first.
    for (const table of courseRows.privateTables) {
      table.remove();
      droppedPiiSectionsCount++;
    }
    for (const row of scopedRoot.querySelectorAll("tr")) {
      // A removal can bring the two halves of a contact together.
      if (
        !courseRows.privateRows.has(row) &&
        !profile.htmlCourseRows.containsContact(
          readRowCells(row)
            .map((cell) => cell.text)
            .join("\n"),
        )
      )
        continue;
      row.remove();
      droppedPiiInlineZonesCount++;
    }
  }
  const withheld = stripUnverifiedLanguageRanges(walk, customHeadingSet);
  withheld.language ||= lostLanguageSubdivision;
  droppedPiiSectionsCount += withheld.dropped;
  if (courseRows) {
    // Save the general text before removing plans. Both purposes then use
    // the same DOM, sections and coverage checks for academic evidence.
    if (purpose === "normalize" && courseRows.programmeTables.size) {
      sectionsWithProgrammes = readHtmlSections(walk, customHeadingSet, {});
    }
    for (const table of courseRows.programmeTables) {
      if (!courseRows.privateTables.has(table)) table.remove();
    }
  }

  // A surviving selector can itself have lost part of its original code.
  courseRows?.recordSelectors(scopedRoot, profile.excludeLinePatterns);
  const selectorInterrupted = checkCodes?.(scopedRoot);
  const finalizedSections = readHtmlSections(walk, customHeadingSet, {
    acceptPair: codePairs?.accept,
    acceptLine: codePairs?.acceptLine,
    textAnchors,
    ids: courseSections?.ids,
    courseCredit: courseRows?.creditRow,
  });
  const codeEvidenceInterrupted =
    selectorInterrupted || codePairs?.interrupted();
  const creditEvidenceInterrupted =
    checkCredits?.() ||
    courseRows?.interruptedCredits ||
    Boolean(
      creditScope &&
        originalAnchors &&
        creditRules &&
        courseCreditHeadingsInterrupted(
          scopedRoot,
          html,
          finalizedSections,
          creditRules,
          MAX_HTML_DEPTH,
          creditScope,
        ),
    );
  const courseCreditAnchor =
    courseRows?.creditRow &&
    creditScope &&
    originalAnchors &&
    creditRules &&
    !creditEvidenceInterrupted &&
    /<noscript\b/i.test(html)
      ? proveCourseCreditAnchor(
          html,
          courseRows.creditRow,
          creditRules,
          MAX_HTML_DEPTH,
          creditScope,
        )
      : undefined;
  const ambiguousNameBoundary =
    wrappedNames.ambiguous ||
    droppedNames.ambiguous ||
    structuredInlineFields?.ambiguousNameBoundary;
  return {
    ...(checkCredits ? { creditEvidenceInterrupted } : {}),
    ...(checkCodes ? { codeEvidenceInterrupted } : {}),
    ...(courseCreditAnchor ? { courseCreditAnchor } : {}),
    ...(sectionsWithProgrammes ? { sectionsWithProgrammes } : {}),
    ...(textAnchors ? { textAnchors } : {}),
    ...(courseRows
      ? {
          checkCourseRows: courseRows.checkCourseRows,
          hasCreditIdentity: (clean: StructuredDocument, sole?: SoleCredit) =>
            courseRows.checkIdentity(
              clean.sections.flatMap((section) => section.pairs),
              !courseCreditAnchor,
              sole &&
                ((id) =>
                  standaloneCourseRow(
                    finalizedSections,
                    clean,
                    id.selector,
                    id.value,
                    id.valueOffset,
                  ) &&
                  standaloneCourseRow(
                    finalizedSections,
                    clean,
                    sole.locator.selector,
                    sole.text,
                    sole.locator.startOffset,
                  )),
            ) === null,
        }
      : {}),
    ...(courseSections
      ? {
          checkCourseSections: (clean: StructuredDocument) =>
            courseSections.check(finalizedSections, clean, withheld.programme),
        }
      : {}),
    document: {
      format: "html",
      pages: [],
      sections: finalizedSections,
      droppedMetadataCount,
      droppedPiiSectionsCount,
      droppedPiiTableColumnsCount,
      droppedPiiInlineZonesCount,
      ...(withheld.language || codePairs?.languageInterrupted()
        ? { withheldLanguageSubdivision: true }
        : {}),
      ...(missingPeriod?.(finalizedSections)
        ? { withheldPeriodDeclaration: true }
        : {}),
      ...(ambiguousNameBoundary ? { ambiguousNameBoundary: true } : {}),
    },
    querySelectorAll: (
      selector: string | GuardedHtmlSelector,
    ): SelectorMatch[] => {
      const matches: SelectorMatch[] = [];
      const css = typeof selector === "string" ? selector : selector.css;
      for (const node of scopedRoot.querySelectorAll(css)) {
        let anchor: string | null;
        if (typeof selector === "string") {
          const path = locateElement(node);
          if (originalAnchors && path === undefined) continue;
          anchor = path ?? null;
        } else {
          const original = anchors.get(selector)?.get(node);
          if (!original || !selector.accepts(node)) continue;
          // An identical heading before a removed one cannot stand in for it.
          anchor =
            selector.citePreviousHeading &&
            original.target !== node.previousElementSibling
              ? null
              : original.path;
        }
        if (codePairs && !codePairs.acceptElement(node)) continue;
        // A missing CSS path must not demote a validated course title to
        // an unrelated heading when the profile preserves text evidence.
        if (!anchor && !profile.originalHtmlAnchors) continue;
        const lines = extractInlineLinesFromElement(
          node,
          profile.excludeLinePatterns,
        );
        const text = lines.join("\n").trim();
        if (!text) continue;
        matches.push({
          text,
          selector: anchor,
          section: null,
        });
      }
      return matches;
    },
  };
}

function readHtmlSections(
  {
    scopedRoot,
    privateElements,
    profile,
    originalSelector,
    selectorFor,
    programmeTables,
    independentHeadings,
    languageScope,
  }: HtmlWalk,
  customHeadingSet: ReadonlySet<HTMLElement>,
  {
    textAnchors,
    ids,
    observePair,
    acceptPair,
    acceptLine,
    observeLine,
    omitProgrammes,
    courseCredit,
  }: {
    textAnchors?: Map<string, RawHtmlSectionAnchors>;
    ids?: Map<HTMLElement | null, string>;
    observePair?: ObservePair;
    acceptPair?: InspectPair<boolean>;
    acceptLine?: (nodes: readonly Node[], language?: boolean) => boolean;
    observeLine?: HtmlCreditObservations["observeLine"];
    omitProgrammes?: boolean;
    courseCredit?: CourseCreditRow;
  },
) {
  // Course identity and credit guards compare original row selectors. Opting
  // into language parsing must only switch the relevant pairs to cell anchors.
  const declarationLabels =
    typeof profile.collectLanguageEvidence === "function"
      ? profile.fields.languages?.flatMap(({ labelPattern }) =>
          labelPattern ? [labelPattern] : [],
        )
      : undefined;
  const fieldLabels = declarationLabels
    ? [
        ...Object.values(profile.fields).flatMap((rules) =>
          rules.flatMap(({ labelPattern }) =>
            labelPattern ? [labelPattern] : [],
          ),
        ),
        ...(profile.pii?.inlineLabelPatterns ?? []),
      ]
    : undefined;
  const creditRules = htmlCreditRules(profile);
  const cellCreditLabels = creditRules?.flatMap(
    ({ selfLabeledCell, labelPattern }) =>
      selfLabeledCell && labelPattern ? [labelPattern] : [],
  );
  const creditLabels = creditRules?.flatMap(({ labelPattern, titleEvidence }) =>
    [labelPattern, titleEvidence?.labelPattern].filter((p): p is RegExp => !!p),
  );
  const collectDeclarations = (label: string) =>
    profile.periodEvidence ||
    profile.collectLanguageEvidence === true ||
    matchesAny(label, declarationLabels);
  const isCodeLabel = (label: string) =>
    profile.htmlLiteralCodeSelector &&
    profile.fields.code?.some(({ labelPattern }) => labelPattern?.test(label));
  const languageRules = textAnchors ? (profile.fields.languages ?? []) : [];
  const languageLabels = languageRules.flatMap(({ labelPattern }) =>
    labelPattern ? [labelPattern] : [],
  );
  const languageHeadings = languageRules.flatMap(({ sectionHeadingPattern }) =>
    sectionHeadingPattern ? [sectionHeadingPattern] : [],
  );

  // Track ancestors of surviving custom headings so container/table visitors descend into them.
  const customHeadingAncestors = new Set<HTMLElement>();
  for (const headingEl of customHeadingSet) {
    let parent = headingEl.parentNode as HTMLElement | null;
    while (parent && parent !== scopedRoot) {
      customHeadingAncestors.add(parent);
      parent = parent.parentNode as HTMLElement | null;
    }
  }

  // Both passes use fresh state and the same section boundaries.
  const sections: StructuredSection[] = [];
  const headingStack: { level: number; title: string; scope?: HTMLElement }[] =
    [];

  let currentSection: StructuredSection | null = null;
  let languageContainer: HTMLElement | null = null;
  let sectionSeq = 0;

  const ensureSection = (
    heading: string | null,
    selector: string | null,
    path: string[],
  ): StructuredSection => {
    const sec: StructuredSection = {
      id: `s${sectionSeq++}`,
      heading,
      path: [...path],
      page: null,
      selector,
      lines: [],
      text: "",
      pairs: [],
    };
    sections.push(sec);
    currentSection = sec;
    return sec;
  };

  const getOrCreateDefaultSection = (selector: string | null) => {
    if (currentSection) return currentSection;
    const section = ensureSection(
      null,
      selector,
      headingStack.map((h) => h.title),
    );
    ids?.set(null, section.id);
    return section;
  };

  const sectionAnchors = (sec: StructuredSection) => {
    if (!textAnchors) return;
    const saved = textAnchors.get(sec.id) ?? {
      blocks: [],
      hasSectionLabel: false,
    };
    textAnchors.set(sec.id, saved);
    return saved;
  };
  const recordAnchor = (
    sec: StructuredSection,
    lineIndex: number,
    column: number,
    anchor: HtmlTextAnchor,
  ) => {
    sectionAnchors(sec)?.blocks.push({ lineIndex, column, ...anchor });
  };
  const nodeAnchor = (
    block: HTMLElement,
    list: HTMLElement | null,
  ): HtmlTextAnchor => {
    const selector = selectorFor(block);
    if (!list) return { selector, listSelector: null };
    let item: HTMLElement | null = block;
    while (item && item !== list && item.tagName !== "LI")
      item = item.parentNode;
    return {
      selector,
      listSelector: item && item !== list ? selectorFor(list) : null,
      itemSelector: item && item !== list ? selectorFor(item) : null,
    };
  };
  const isLanguageSection = (sec: StructuredSection) =>
    sec.path.some((title) => matchesAny(title, languageHeadings));
  const insideLanguageContainer = (node: HTMLElement) => {
    for (
      let ancestor: HTMLElement | null = node;
      ancestor;
      ancestor = ancestor.parentNode
    ) {
      if (ancestor === languageContainer) return true;
    }
    return false;
  };
  const recordLabeledLine = (sec: StructuredSection, node: HTMLElement) => {
    if (!languageContainer || !insideLanguageContainer(node)) return;
    const line = sec.lines.at(-1);
    if (!line) return;
    const anchor = { ...nodeAnchor(node, null), labeled: true };
    let column = 0;
    for (const part of line.split("\n")) {
      recordAnchor(sec, sec.lines.length - 1, column, anchor);
      column += part.length + 1;
    }
  };
  const recordLabeledPair = (
    sec: StructuredSection,
    parts: { text: string; selector: string | null; column: number }[],
  ) => {
    // Classification uses the full pair while citations keep their own spans.
    const labeledGroup = {};
    for (const { text, selector, column } of parts) {
      const anchor = {
        selector,
        listSelector: null,
        labeled: true,
        labeledGroup,
      };
      let start = column;
      for (const line of text.split("\n")) {
        recordAnchor(sec, sec.lines.length - 1, start, anchor);
        start += line.length + 1;
      }
    }
  };

  // Only the credit inventory examines neighbouring lines for continuations.
  // Keep the boundary, nodes and all label/value observations, but do not
  // interpret a separate name or code as part of the neighbouring amount.
  const boundaries = observeLine && profile.htmlCreditBoundaries;
  const addLine = (
    sec: StructuredSection,
    line: string,
    selector: string | null,
    source: HTMLElement,
    anchor?: HtmlTextAnchor,
    nodes?: readonly Node[],
    block?: HTMLElement,
  ) => {
    if (shouldExcludeLine(line, profile.excludeLinePatterns)) return;
    if (
      nodes &&
      acceptLine &&
      !acceptLine(
        nodes,
        sec.path.some((title) => matchesAny(title, declarationLabels)) ||
          matchesAny(line, declarationLabels),
      )
    )
      return;
    const independent =
      boundaries &&
      nodes?.every((node) => {
        if (!node.text.trim() || node.parentNode?.closest(boundaries.selector))
          return true;
        for (
          let parent = node.parentNode;
          privateElements && parent;
          parent = parent.parentNode
        )
          if (privateElements.has(parent)) return true;
        return false;
      });
    sec.lines.push(independent ? "" : line);
    observeLine?.(sec, nodes ?? [source]);
    if (anchor) recordAnchor(sec, sec.lines.length - 1, 0, anchor);
    const kv = extractInlineKeyValue(line, sec.heading, selector);
    if (kv) {
      const valueStart = line.indexOf(kv.value, line.indexOf(":") + 1);
      const owner = block && isCodeLabel(kv.label) ? block : source;
      addPair(
        sec,
        kv.label,
        kv.value,
        owner === source ? selector : selectorFor(owner),
        valueStart,
        undefined,
        owner,
        { anchor, nodes },
      );
    }
  };

  // All pairs refer to the last section line, including multiline table rows.
  const addPair = (
    sec: StructuredSection,
    label: string,
    value: string,
    selector: string | null,
    column: number,
    labelSelector: string | null = selector,
    source: HTMLElement,
    inline?: { anchor?: HtmlTextAnchor; nodes?: readonly Node[] },
    creditPeer = false,
    labelNode?: HTMLElement,
  ) => {
    if (observePair) {
      observePair(selector, source, label, value, labelSelector, inline?.nodes);
      return;
    }
    const valueNode = inline ? undefined : source;
    const lineAnchor = inline?.anchor;
    const isLanguage = matchesAny(label, languageLabels);
    const lineIndex = sec.lines.length - 1;
    const damagedLabel =
      labelNode &&
      acceptLine &&
      !acceptLine([labelNode], matchesAny(label, declarationLabels));
    if (
      damagedLabel ||
      (acceptPair &&
        !acceptPair(
          selector,
          source,
          label,
          value,
          labelSelector,
          inline?.nodes,
        ))
    ) {
      // Keep neighbouring columns at their original offsets until the normal
      // redaction pass remaps them. Never project a newly joined code.
      const line = sec.lines[lineIndex];
      if (line && column >= 0 && line.startsWith(value, column)) {
        const start = damagedLabel ? line.lastIndexOf(label, column - 1) : -1;
        const from = start < 0 ? column : start;
        sec.lines[lineIndex] =
          line.slice(0, from) +
          " ".repeat(column + value.length - from) +
          line.slice(column + value.length);
      }
      return;
    }
    const valueSelector = !isLanguage
      ? selector
      : lineAnchor
        ? lineAnchor.selector
        : valueNode
          ? selectorFor(valueNode)
          : selector;
    const anchorPair =
      isCodeLabel(label) ||
      collectDeclarations(label) ||
      matchesAny(label, creditLabels) ||
      isLanguage ||
      matchesAny(label, profile.htmlCourseRows?.labels);
    const preservePairLine = matchesAny(
      label,
      profile.pii?.preserveCleanHtmlPunctuation?.labelPatterns,
    );
    sec.pairs.push({
      label,
      value,
      page: null,
      section: sec.heading,
      selector: valueSelector,
      ...(anchorPair ? { labelSelector } : {}),
      ...(anchorPair || preservePairLine || creditPeer
        ? { htmlValueAnchor: { lineIndex, column } }
        : {}),
    });
    if (
      !isLanguage ||
      (isLanguageSection(sec) &&
        !lineAnchor &&
        (!valueNode || !insideLanguageContainer(valueNode)))
    )
      return;
    recordAnchor(
      sec,
      lineIndex,
      column,
      lineAnchor ?? {
        selector: valueSelector,
        listSelector: null,
      },
    );
    if (valueNode?.children.length) {
      const anchors: HtmlTextAnchor[] = [];
      const lines = extractInlineLinesFromElement(
        valueNode,
        profile.excludeLinePatterns,
        undefined,
        undefined,
        (block, list) => anchors.push(nodeAnchor(block, list)),
      );
      const firstValueLine = lines.length - value.split("\n").length;
      if (
        firstValueLine < 0 ||
        lines.slice(firstValueLine).join("\n") !== value
      )
        return;
      let nextColumn = column;
      for (const [index, anchor] of anchors.slice(firstValueLine).entries()) {
        recordAnchor(sec, lineIndex, nextColumn, anchor);
        nextColumn += (lines[firstValueLine + index]?.length ?? 0) + 1;
      }
    }
  };

  const visitElement = (el: HTMLElement) => {
    if (omitProgrammes && programmeTables?.has(el)) return;
    const tag = (el.tagName ?? "").toUpperCase();

    if (HEADING_TAGS.has(tag) || customHeadingSet.has(el)) {
      if (profile.originalHtmlAnchors && originalSelector?.(el) === undefined)
        return;
      const title = normalizeLine(el.text);
      // Separate just this verified block, even if its title was withheld.
      // Later reservations can still qualify the enclosing declaration.
      const independent = independentHeadings.has(el);
      if (independent) currentSection = null;
      if (!title) return;
      const level = HEADING_TAGS.has(tag)
        ? Number.parseInt(tag.slice(1), 10)
        : 2;
      while (
        headingStack.length > 0 &&
        (headingStack[headingStack.length - 1]?.level ?? 0) >= level
      ) {
        headingStack.pop();
      }
      if (
        acceptLine &&
        !acceptLine([el], matchesAny(title, declarationLabels))
      ) {
        // Keep the boundary. Its body must not extend the preceding section.
        currentSection = null;
        languageContainer = null;
        return;
      }
      if (matchesAny(title, languageHeadings)) {
        languageContainer = el.parentNode;
        // A wrapper used solely for the heading leaves the value in its siblings.
        while (
          languageContainer?.tagName === "DIV" &&
          languageContainer !== scopedRoot &&
          normalizeLine(languageContainer.text) === title
        )
          languageContainer = languageContainer.parentNode;
      } else if (
        !insideLanguageContainer(el) ||
        !headingStack.some(({ title }) => matchesAny(title, languageHeadings))
      ) {
        languageContainer = null;
      }
      const scope = languageScope?.(el, title);
      if (!independent || scope) headingStack.push({ level, title, scope });
      const section = ensureSection(
        title,
        selectorFor(el),
        independent ? [title] : headingStack.map((h) => h.title),
      );
      ids?.set(el, section.id);
      if (languageContainer) {
        const saved = sectionAnchors(section);
        if (saved) saved.withinSection = true;
      }
      return;
    }

    if (tag === "DL") {
      const sec = getOrCreateDefaultSection(selectorFor(el));
      const processDlItems = (container: HTMLElement, isGroupDiv: boolean) => {
        let pendingTerm: string | null = null;
        let termText = "";
        let termSelector: string | null = null;
        let termNode: HTMLElement | undefined;
        let sawDd = false;
        const looseLines: string[] = [];

        const appendDefinition = (
          label: string,
          value: string,
          node: HTMLElement,
        ) => {
          const selector = selectorFor(node);
          const split =
            insideLanguageContainer(node) && !matchesAny(label, languageLabels);
          const column = split ? termText.length + 1 : label.length + 2;
          sec.lines.push(
            split ? `${termText}\n${value}` : `${label}: ${value}`,
          );
          observeLine?.(sec, [node]);
          addPair(
            sec,
            label,
            value,
            selector,
            column,
            termSelector,
            node,
            undefined,
            false,
            termNode,
          );
          if (split) {
            recordLabeledPair(sec, [
              { text: termText, selector: termSelector, column: 0 },
              { text: value, selector, column },
            ]);
          }
        };

        // Some HTML5 <dl><div> wrappers (e.g. Drupal) place the value as bare text after <dt> without <dd>.
        const flushLoose = () => {
          if (isGroupDiv && pendingTerm && !sawDd && looseLines.length > 0) {
            const val = looseLines.join("\n").trim();
            if (val) appendDefinition(pendingTerm, val, container);
          }
          looseLines.length = 0;
        };

        for (const child of container.childNodes) {
          if (child.nodeType === NodeType.TEXT_NODE) {
            const cleaned = normalizeLine(child.text);
            if (cleaned && pendingTerm && isGroupDiv && !sawDd) {
              looseLines.push(cleaned);
            }
            continue;
          }
          if (child.nodeType !== NodeType.ELEMENT_NODE) continue;
          const childEl = child as HTMLElement;
          const childTag = childEl.tagName.toUpperCase();
          if (childTag === "DIV") {
            flushLoose();
            processDlItems(childEl, true);
            pendingTerm = null;
            termSelector = null;
            sawDd = false;
            continue;
          }
          if (childTag === "DT") {
            flushLoose();
            termText = normalizeLine(childEl.text);
            pendingTerm = normalizePiiLabel(termText);
            if (matchesAny(pendingTerm, languageHeadings)) {
              const saved = sectionAnchors(sec);
              if (saved) saved.hasSectionLabel = true;
            }
            termSelector = originalSelector?.(childEl) ?? null;
            termNode = childEl;
            sawDd = false;
          } else if (childTag === "DD") {
            sawDd = true;
            looseLines.length = 0;
            const valLines = extractInlineLinesFromElement(
              childEl,
              profile.excludeLinePatterns,
            );
            const val = valLines.join("\n").trim();
            if (pendingTerm && val) {
              appendDefinition(pendingTerm, val, childEl);
            } else {
              const sel = selectorFor(childEl);
              for (const line of valLines) {
                addLine(sec, line, sel, childEl);
              }
            }
          } else if (isGroupDiv && pendingTerm && !sawDd) {
            const extraLines = extractInlineLinesFromElement(
              childEl,
              profile.excludeLinePatterns,
            );
            looseLines.push(...extraLines);
          }
        }

        flushLoose();
      };

      processDlItems(el, false);
      return;
    }

    if (
      tag === "TABLE" &&
      (!customHeadingAncestors.has(el) || programmeTables?.has(el))
    ) {
      const sec = getOrCreateDefaultSection(selectorFor(el));
      const rows = tableRows(el);
      const tableHasHeaderTag = rows.some((r) =>
        rowCells(r).some((c) => c.tagName === "TH"),
      );
      const structuredAlternating =
        Boolean(profile.pii?.htmlStructuredInlineFields) &&
        !hasHorizontalHeaderRow(el);
      for (const row of rows) {
        const cells = readRowCells(row, profile.excludeLinePatterns);
        if (cells.length === 0) continue;
        const cellTexts = cells.map(({ text }) => text);
        const sel = selectorFor(row);
        const formatted = formatRow(cellTexts);
        if (shouldExcludeLine(formatted, profile.excludeLinePatterns)) continue;
        const scoped = insideLanguageContainer(row);
        const alternatingPairs =
          cells.length >= 4 &&
          cells.length % 2 === 0 &&
          (!tableHasHeaderTag ||
            (structuredAlternating &&
              isKeyValuePairRow(cells.map(({ node }) => node))) ||
            (scoped &&
              row.parentNode?.tagName !== "THEAD" &&
              cells.every(
                ({ node }, i) => i % 2 === 0 || node.tagName === "TD",
              ) &&
              (cells.every(
                ({ node }, i) => i % 2 === 1 || node.tagName === "TH",
              ) ||
                cells.some(
                  ({ text }, i) =>
                    i % 2 === 0 &&
                    matchesAny(normalizePiiLabel(text), languageLabels),
                ))));
        // Keep academic row serialization elsewhere, and keep source literals
        // in 1.7 separate so each can be cited with its own cell selector.
        const groupedRow = scoped && !alternatingPairs && cells.length > 2;
        // A summary cell may contain several headings and numeric lines.
        // Separate headed fields before the credit checks see a flattened row.
        const selfLabeledCredits =
          cellCreditLabels?.length &&
          cells.some(({ lines }) =>
            matchesAny(normalizePiiLabel(lines[0] ?? ""), cellCreditLabels),
          ) &&
          cells.every(({ node, lines }) => {
            const header = node.firstElementChild;
            return (
              header?.classList.contains("row_header") &&
              normalizeLine(header.text) === lines[0]
            );
          });
        const split =
          selfLabeledCredits ||
          groupedRow ||
          (scoped &&
            (cells.length === 2 || alternatingPairs) &&
            cells.some(
              ({ text }, i) =>
                i % 2 === 0 &&
                !matchesAny(normalizePiiLabel(text), languageLabels),
            ));
        const line = split ? cellTexts.join("\n") : formatted;
        const independent =
          boundaries &&
          cells.length === 2 &&
          cells[0] &&
          isBarePiiLabel(cells[0].text, boundaries.rowLabels);
        sec.lines.push(independent ? "" : line);
        observeLine?.(sec, [row], cells);
        // Plans contribute sanitized text to AR-13, never course evidence.
        if (programmeTables?.has(el)) continue;
        const pairStart = sec.pairs.length;
        let nextCellOffset = 0;
        const cellOffsets = cells.map(({ text }, index) => {
          const offset = nextCellOffset;
          nextCellOffset += split
            ? text.length + 1
            : cells.length === 2 && index === 0
              ? normalizePiiLabel(text).length + 2
              : text.length + 3;
          return offset;
        });
        const creditRow =
          cells.length > 2 &&
          creditLabels &&
          cells.some(({ text }) =>
            matchesAny(normalizePiiLabel(text), creditLabels),
          );
        if (
          cells.length === 2 ||
          alternatingPairs ||
          (observeLine &&
            creditRow &&
            endsWithEmptyStaffPair(row, cells, profile))
        ) {
          for (let i = 0; i < cells.length; i += 2) {
            const label = cells[i];
            const value = cells[i + 1];
            if (!label || !value) continue;
            const key = normalizePiiLabel(label.text);
            // Even in a mixed row an empty credit cannot borrow the next cell.
            if (
              selfLabeledCredits ||
              (matchesAny(key, cellCreditLabels) &&
                label.node.querySelector(".row_header"))
            )
              continue;
            const column = cellOffsets[i + 1] ?? -1;
            if (
              cells.length === 2 ||
              (label.text.length <= 60 && !label.text.includes("\n"))
            ) {
              // FU-09 compares the original row, including its credit label.
              const anchorCells =
                isCodeLabel(key) ||
                collectDeclarations(key) ||
                (!profile.htmlCourseRows && matchesAny(key, creditLabels));
              addPair(
                sec,
                key,
                value.text,
                anchorCells ? selectorFor(value.node) : sel,
                column,
                anchorCells ? selectorFor(label.node) : sel,
                value.node,
                undefined,
                creditRow,
                label.node,
              );
              if (
                courseCredit?.row === row &&
                courseCredit.table === el &&
                courseCredit.label === label.node &&
                courseCredit.value === value.node &&
                cells.length === 2
              )
                courseCredit.pair = sec.pairs.at(-1);
            }
            if (split && !matchesAny(key, languageLabels)) {
              recordLabeledPair(sec, [
                {
                  text: label.text,
                  selector: selectorFor(label.node),
                  column: cellOffsets[i] ?? -1,
                },
                { text: value.text, selector: selectorFor(value.node), column },
              ]);
            }
          }
        }

        if (groupedRow) {
          recordLabeledPair(
            sec,
            cells.map(({ text, node }, i) => ({
              text,
              selector: selectorFor(node),
              column: cellOffsets[i] ?? -1,
            })),
          );
        }
        // Also extract single-header labeled cells (e.g. <td><div class="row_header">Period</div><div>Semester 1</div></td>).
        for (const [index, cell] of cells.entries()) {
          const { node: cellNode, lines: cellLines } = cell;
          const headers = cellNode.querySelectorAll(".row_header");
          if (headers.length !== 1) continue;
          const headerEl = headers[0];
          if (!headerEl) continue;
          const headerText = normalizePiiLabel(normalizeLine(headerEl.text));
          if (!headerText || headerText.length > 80) continue;
          if (cellLines.length < 2) continue;
          const headerIdx = cellLines.findIndex(
            (l) => normalizePiiLabel(l) === headerText,
          );
          if (headerIdx === -1) continue;
          const val = cellLines
            .slice(headerIdx + 1)
            .join("\n")
            .trim();
          if (val) {
            const headerEnd = cellLines
              .slice(0, headerIdx + 1)
              .join("\n").length;
            const valueStart = cell.text.indexOf(val, headerEnd + 1);
            const cellOffset = cellOffsets[index];
            const column =
              valueStart >= 0 && cellOffset !== undefined
                ? cellOffset + valueStart
                : -1;
            addPair(
              sec,
              headerText,
              val,
              selectorFor(cellNode),
              column,
              selectorFor(headerEl),
              cellNode,
              undefined,
              false,
              headerEl,
            );
          }
        }
        if (
          !split &&
          !sec.pairs
            .slice(pairStart)
            .some(({ label }) => matchesAny(label, languageLabels))
        )
          recordLabeledLine(
            sec,
            cells.length === 1 && cells[0] ? cells[0].node : row,
          );
      }
      return;
    }

    // Leaf text blocks (p, li, pre, blockquote) or containers without nested headings/tables/dls.
    const hasStructuredDescendants =
      customHeadingAncestors.has(el) ||
      el.querySelector("h1, h2, h3, h4, h5, h6, table, dl") !== null;

    if (!hasStructuredDescendants && BLOCK_TAGS.has(tag)) {
      const sel = selectorFor(el);
      const anchors: HtmlTextAnchor[] = [];
      const blocks: HTMLElement[] = [];
      const lineNodes: (readonly Node[])[] = [];
      const inspectCode =
        profile.htmlLiteralCodeSelector && (observePair || acceptPair);
      const inLanguage = languageContainer && insideLanguageContainer(el);
      const lines = extractInlineLinesFromElement(
        el,
        profile.excludeLinePatterns,
        undefined,
        undefined,
        observeLine || inspectCode || inLanguage || declarationLabels
          ? (block, list, nodes) => {
              if (observeLine || inspectCode) lineNodes.push(nodes);
              if (observeLine) return;
              if (inLanguage) anchors.push(nodeAnchor(block, list));
              if (inspectCode || (!inLanguage && declarationLabels))
                blocks.push(block);
            }
          : undefined,
      );
      if (lines.length > 0) {
        const sec = getOrCreateDefaultSection(sel);
        let languagePair: KeyValuePair | undefined;
        for (const [index, line] of lines.entries()) {
          const before = sec.pairs.length;
          const previousLines = sec.lines.length;
          addLine(
            sec,
            line,
            sel,
            el,
            anchors[index],
            lineNodes[index],
            blocks[index],
          );
          if (!declarationLabels) continue;
          if (previousLines === sec.lines.length) {
            languagePair = undefined;
            continue;
          }
          // A colon in a wrapped condition does not start a new field.
          // Keep the original lines intact for the subsequent redaction pass.
          const pair = sec.pairs.length > before ? sec.pairs.at(-1) : undefined;
          if (pair && matchesAny(pair.label, declarationLabels)) {
            languagePair = pair;
          } else if (
            languagePair &&
            blocks[index] === blocks[index - 1] &&
            !matchesAny(pair?.label ?? line, fieldLabels)
          ) {
            languagePair.value += `\n${line}`;
          } else {
            languagePair = undefined;
          }
        }
      }
      return;
    }

    for (const child of el.childNodes) {
      if (child.nodeType === NodeType.ELEMENT_NODE) {
        visitElement(child as HTMLElement);
      } else if (child.nodeType === NodeType.TEXT_NODE) {
        const cleaned = normalizeLine(child.text);
        if (cleaned) {
          const sel = selectorFor(el);
          const sec = getOrCreateDefaultSection(sel);
          addLine(
            sec,
            cleaned,
            sel,
            el,
            languageContainer && insideLanguageContainer(el)
              ? nodeAnchor(el, null)
              : undefined,
            observeLine || profile.htmlLiteralCodeSelector
              ? [child]
              : undefined,
          );
        }
      }
    }
    if (languageScope) {
      const ended = headingStack.findIndex(({ scope }) => scope === el);
      if (ended >= 0) {
        headingStack.length = ended;
        currentSection = null;
      }
    }
  };

  visitElement(scopedRoot);
  if (observePair) return [];

  // Finalize section texts and drop completely empty non-heading sections.
  return sections
    .map((sec) => ({
      ...sec,
      text: sec.lines.join("\n"),
    }))
    .filter(
      (sec) =>
        sec.heading !== null ||
        sec.text.length > 0 ||
        textAnchors?.get(sec.id)?.hasSectionLabel,
    );
}
