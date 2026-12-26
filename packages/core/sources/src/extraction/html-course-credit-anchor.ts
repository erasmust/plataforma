import { HTMLElement, NodeType } from "node-html-parser";
import { type DefaultTreeAdapterTypes, html, parse } from "parse5";
import type { HtmlCreditRule } from "./html-credit-declarations.ts";
import {
  agreeHtmlCreditValues,
  parseHtmlCreditValue,
} from "./html-credit-values.ts";
import { normalizePiiLabel } from "./pii.ts";
import type {
  ConnectorExtractionProfile,
  KeyValuePair,
  StructuredSection,
} from "./types.ts";

type Element = DefaultTreeAdapterTypes.Element;

// Only layout breaks inside a single semantic label may split its words.
// A new heading, cell or independent block always starts a fresh reading.
const semanticLabel = /^(?:caption|dt|figcaption|h[1-6]|legend|td|th)$/;
const layoutBreak = /^(?:br|div|p)$/;
const declarationBoundary =
  /^(?:address|article|aside|blockquote|dd|footer|header|hr|li|main|nav|pre|section|table|tr)$/;

function startsLabel(element: Element | HTMLElement, tag: string) {
  if (semanticLabel.test(tag)) return true;
  const role =
    element instanceof HTMLElement
      ? element.getAttribute("role")
      : element.attrs.find(({ name }) => name === "role")?.value;
  return !!role && /^(?:heading|caption)$/i.test(role.trim());
}

// Keep the end anchor to detect a declaration preceded by introductory prose.
function labelSuffixes(rules: readonly HtmlCreditRule[]) {
  return rules.flatMap(({ labelPattern }) =>
    labelPattern
      ? [new RegExp(labelPattern.source.replace(/^\^/, ""), labelPattern.flags)]
      : [],
  );
}

function hasCreditDeclaration(parts: string[], suffixes: RegExp[]) {
  // A wrapper can start a label or split it mid-word. Keep both readings
  // without enumerating every possible placement of spaces.
  const boundaries = new Set<number>();
  let text = "";
  for (const part of parts) {
    boundaries.add(text.length);
    text += part.trim();
  }
  const hasAmount = /\d/.test(text);
  let start = 0;
  for (const { index, 0: separator } of text.matchAll(/[:：=–—\d-]+|$/g)) {
    // A standalone label may govern the next block. Never reinterpret a
    // trailing unit after a number (e.g. "Note: 5 CFU") as a second label.
    if (!separator && start) break;
    // Drop punctuation introducing the amount, keeping closing brackets
    // that belong to a profile label such as "Credits (CFU / ECTS)".
    let end = index;
    while (
      end > start &&
      /[\s\p{Ps}\p{Pi}\p{Po}\p{Sm}]/u.test(text.charAt(end - 1))
    )
      end--;
    while (start < end && /\s/.test(text.charAt(start))) start++;
    const label = text.slice(start, end);
    for (const pattern of suffixes) {
      const match = pattern.exec(label);
      if (!match) continue;
      if (!match.index) return true;
      // Embedded mentions in prose need an amount or a dangling separator.
      if (
        (hasAmount ||
          (separator && index + separator.length === text.length)) &&
        (boundaries.has(start + match.index) ||
          /\W/.test(label.charAt(match.index - 1)))
      )
        return true;
    }
    start = index + separator.length;
  }
  return false;
}

// Compare complete values with their own profile rules. Wrappers may
// split a label, but must never join two operands into one number.
function agreesWithRows(
  parts: string[],
  rules: readonly HtmlCreditRule[],
  rows: KeyValuePair[],
) {
  const index = parts.findIndex((text) => /[:：=]/.test(text));
  const part = parts[index];
  if (!part) return false;
  const split = part.search(/[:：=]/);
  const label = [...parts.slice(0, index), part.slice(0, split)]
    .map((text) => text.trim())
    .join("");
  const value = [part.slice(split + 1), ...parts.slice(index + 1)];
  const parseValue = (key: string, raw: string) => {
    const rule = rules.find(({ labelPattern }) => labelPattern?.test(key));
    return (
      rule &&
      parseHtmlCreditValue(raw, rule.defaultCreditSystem, rule.htmlCreditFormat)
    );
  };
  const heading = parseValue(label, value.join(""));
  const spaced = parseValue(label, value.join(" "));
  if (!heading || !spaced || !agreeHtmlCreditValues([heading, spaced]).ok)
    return false;
  return rows.every((pair) => {
    const row = parseValue(pair.label, pair.value);
    return row && agreeHtmlCreditValues([row, heading]).ok;
  });
}

function elements(node: Element) {
  return node.childNodes.filter(
    (child): child is Element => "tagName" in child,
  );
}

// Only read a single structural label. Nested grids and literal controls
// cannot supply a course title or a programme column.
function labelText(
  element: Element,
  excluded: (node: Element) => boolean,
  lineBreak = " ",
) {
  const pending: (DefaultTreeAdapterTypes.ChildNode | string)[] =
    element.childNodes.toReversed();
  let text = "";
  for (let child = pending.pop(); child; child = pending.pop()) {
    if (typeof child === "string") text += child;
    else if ("value" in child) text += child.value;
    else if ("tagName" in child) {
      if (
        declarationBoundary.test(child.tagName) ||
        startsLabel(child, child.tagName) ||
        excluded(child)
      )
        return;
      if (lineBreak === "\n" && child.tagName === "wbr") text += lineBreak;
      else if (layoutBreak.test(child.tagName)) {
        text += lineBreak;
        // A block ending mid-cell also separates its digits from the next run.
        if (lineBreak === "\n" && child.tagName !== "br")
          pending.push(lineBreak);
      }
      for (const part of child.childNodes.toReversed()) pending.push(part);
    }
  }
  if (lineBreak !== "\n") return text.trim();
  // Keep one break for code inspection even when the markup is indented.
  return text
    .trim()
    .replace(/\s+/g, (space) => (space.includes("\n") ? "\n" : space));
}

const numberedTitle = /^\d+\s*[-–—]\s*\p{L}/u;
type CourseRules = NonNullable<ConnectorExtractionProfile["htmlCourseRows"]>;
type ProgrammeOwner = "foreign" | "foreignWithCredits" | "local" | "uncertain";

// A column heading may govern more than one body, but the identity of
// an individual course never carries over into the next row group.
function rowOwner(
  cells: string[],
  columns: { course: number; credits: number },
  previous: ProgrammeOwner,
  rules: CourseRules,
  courseCode: string | undefined,
  fields: ConnectorExtractionProfile["fields"],
): ProgrammeOwner {
  const identity = (key: string) =>
    rules.labels.some((pattern) => pattern.test(key));
  const annotation = (key: string) =>
    rules.annotationLabels?.some((pattern) => pattern.test(key)) ||
    Object.values(fields).some((entries) =>
      entries.some(({ labelPattern }) => labelPattern?.exec(key)?.[0] === key),
    );
  // Labelled pairs keep their own order even when the grid columns swap.
  // Only a complete row of such pairs can continue the previous record.
  const first = normalizePiiLabel(cells[0] ?? "");
  const pairs = identity(first) || annotation(first);
  const subjects = new Set<string>();
  let hasCredits = false;
  let hasTitle = false;
  if (!pairs) {
    // An incomplete grid record ends the previous exclusion. Only an
    // intact prefix can establish a foreign identity.
    const record = cells[columns.course] ?? "";
    const { codes, multiple } = rules.inspectCodes(record);
    const code = codes[0];
    if (
      !code ||
      multiple ||
      !numberedTitle.test(record) ||
      !record.startsWith(code)
    )
      return "uncertain";
    subjects.add(code);
    hasCredits = !!cells[columns.credits];
  }
  for (let i = 0; i < cells.length; i += 2) {
    const key = normalizePiiLabel(cells[i] ?? "");
    const value = cells[i + 1] ?? "";
    if (!identity(key)) {
      if (!pairs) continue;
      if (
        !annotation(key) ||
        !value ||
        rules.inspectCodes(value).codes.length ||
        numberedTitle.test(value.replace(/\s+/g, ""))
      )
        return "uncertain";
      if (rules.creditLabels.some((pattern) => pattern.test(key)))
        hasCredits = true;
      continue;
    }
    if (!value) return "uncertain";
    const { codes, multiple } = rules.inspectCodes(value, key);
    if (multiple) return "uncertain";
    const rule = fields.code?.find(({ labelPattern }) =>
      labelPattern?.test(key),
    );
    // A standalone title can carry a year without changing the ID.
    if (!rule) {
      hasTitle = true;
      continue;
    }
    // A code reconstructed across a break can veto, never prove ownership.
    const literal = rule.valuePattern
      ? rule.valuePattern.exec(value)?.[1]
      : value;
    if (!codes[0] || codes[0] !== literal) return "uncertain";
    if (rule.valuePattern && !/\p{L}/u.test(value)) return "uncertain";
    subjects.add(codes[0]);
  }
  if (subjects.size) {
    if (!courseCode || subjects.size !== 1 || subjects.has(courseCode))
      return "local";
    return hasCredits ? "foreignWithCredits" : "foreign";
  }
  // A title can complete an explicit ID. Once credits have been declared,
  // a title without a fresh ID may start a different course.
  if (hasTitle && previous === "foreignWithCredits") return "uncertain";
  if (hasCredits && previous === "foreign") return "foreignWithCredits";
  return previous;
}

// A horizontal rule is a declaration boundary inside a value, but an
// otherwise empty presentation row carries no new subject.
function emptySeparator(
  cells: Element[],
  excluded: (node: Element) => boolean,
) {
  return cells.every(
    (cell) =>
      !excluded(cell) &&
      cell.childNodes.every((child) => {
        if ("value" in child) return !child.value.trim();
        return (
          !("tagName" in child) ||
          (/^(?:br|hr)$/.test(child.tagName) && !excluded(child))
        );
      }),
  );
}

// A plan owns its caption and column headings. A body can also contain
// independent course pairs, even before the grid or in the same row group.
// Only an explicit foreign identity can take subsequent pairs out of scope.
function markInertProgramme(
  table: Element,
  profile: ConnectorExtractionProfile,
  courseCode: string | undefined,
  excluded: (node: Element) => boolean,
  ignored: WeakSet<Element>,
) {
  const rules = profile.htmlCourseRows;
  if (!rules || !table.sourceCodeLocation?.endTag) return;
  const headings: Element[] = [];
  const foreignRows: Element[] = [];
  const columns = { course: -1, credits: -1 };
  for (const group of elements(table)) {
    if (!/^(?:thead|tbody|tfoot)$/.test(group.tagName) || excluded(group))
      continue;
    let owner: ProgrammeOwner = "uncertain";
    for (const row of elements(group)) {
      if (row.tagName !== "tr" || excluded(row)) continue;
      const cells = elements(row);
      if (emptySeparator(cells, excluded)) continue;
      const header = new HTMLElement("tr", {});
      const labels: string[] = [];
      for (const cell of cells) {
        const label = excluded(cell)
          ? undefined
          : labelText(cell, excluded, "\n");
        if (label === undefined) break;
        labels.push(label);
        const column = new HTMLElement(cell.tagName, {});
        column.textContent = label;
        header.appendChild(column);
      }
      if (labels.length !== cells.length) {
        owner = "uncertain";
        continue;
      }
      if (rules.isProgrammeHeader(header)) {
        headings.push(row);
        columns.course = labels.findIndex((key) =>
          rules.labels.some((pattern) => pattern.test(normalizePiiLabel(key))),
        );
        columns.credits = labels.findIndex((key) =>
          rules.creditLabels.some((pattern) =>
            pattern.test(normalizePiiLabel(key)),
          ),
        );
        owner = "uncertain";
        continue;
      }
      owner = rowOwner(
        labels,
        columns,
        owner,
        rules,
        courseCode,
        profile.fields,
      );
      if (owner === "foreign" || owner === "foreignWithCredits")
        foreignRows.push(row);
    }
  }
  if (!headings.length) return;
  for (const child of elements(table))
    if (child.tagName === "caption") ignored.add(child);
  for (const row of headings) ignored.add(row);
  for (const row of foreignRows) ignored.add(row);
}

// Capture the original section chain. A facts subsection does not sever
// the link to its course header, and siblings never own the table.
export function courseCreditScope(
  course: {
    courseCode: string | undefined;
    creditTable: HTMLElement | undefined;
    programmeTables: ReadonlySet<HTMLElement>;
  },
  profile: ConnectorExtractionProfile,
  noise: readonly string[],
) {
  const owners = new Set(["section", "article", "aside"]);
  const rules = profile.htmlCourseRows;
  const excluded = [
    ...noise.filter((tag) => tag !== "noscript"),
    ...(profile.excludeSelectors ?? []).filter((css) => css !== "header"),
    ...(profile.pii?.sectionSelectors ?? []),
  ];
  const selectors = excluded.join(",");
  function titleCodes(title: string | undefined) {
    return rules && title && numberedTitle.test(title)
      ? rules.inspectCodes(title).codes
      : [];
  }
  // An accessible name establishes a boundary only when its referenced
  // heading belongs to this section and identifies the original course.
  function labelledCourse(section: HTMLElement) {
    const label = section.getAttribute("aria-labelledby")?.trim();
    const code = course.courseCode;
    if (!label || !code) return false;
    const ids = new Set(label.split(/\s+/));
    const outside = `${selectors},noscript,table`;
    return section
      .querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]")
      .some((heading) => {
        const id = heading.getAttribute("id");
        if (
          !id ||
          !ids.has(id) ||
          heading.closest("section,article,aside") !== section ||
          heading.closest(outside) ||
          heading.querySelector(outside)
        )
          return false;
        const codes = titleCodes(heading.text.trim());
        return codes.length === 1 && codes[0] === code;
      });
  }
  const sections = new Map<number, boolean>();
  let local = true;
  for (
    let node = course.creditTable?.parentNode;
    node;
    node = node.parentNode
  ) {
    const tag = node.rawTagName?.toLowerCase();
    if (!owners.has(tag)) continue;
    // Beyond the card, a matching accessible name owns this section's
    // header only. It does not reopen the scope for wider containers.
    const labelled = labelledCourse(node);
    sections.set(node.range[0], local || labelled);
    if (tag !== "section" || labelled) local = false;
  }
  function headingCourse(element: Element) {
    if (!rules || !course.courseCode) return;
    const subjects = new Set<string>();
    const pending = elements(element);
    for (let child = pending.pop(); child; child = pending.pop()) {
      if (outsideLabel(child) || declarationBoundary.test(child.tagName))
        continue;
      if (
        !/^h[1-6]$/.test(child.tagName) &&
        !child.attrs.some(
          ({ name, value }) => name === "role" && value === "heading",
        )
      ) {
        for (const part of elements(child)) pending.push(part);
        continue;
      }
      const codes = titleCodes(labelText(child, outsideLabel));
      if (codes.includes(course.courseCode)) return course.courseCode;
      for (const code of codes) subjects.add(code);
    }
    return subjects.size === 1 ? [...subjects][0] : undefined;
  }
  const programmes = new Set(
    [...course.programmeTables].map((table) => table.range[0]),
  );
  function outsideLabel(element: Element) {
    // Alternative content may contradict the card, but it cannot change
    // ownership of the surrounding header.
    return element.tagName === "noscript" || isExcluded(element);
  }
  function isExcluded(element: Element) {
    const tag = element.tagName;
    // Neither raw text nor RCDATA is an academic declaration. The normal
    // extraction tree masks literal controls before looking for labels.
    if (
      html.hasUnescapedText(tag, false) ||
      tag === "textarea" ||
      tag === "title"
    )
      return true;
    if (!element.attrs.length) return excluded.includes(tag);
    // FU-09 uses element-local selectors. Apply them even inside noscript,
    // where the extraction parser sees only a single raw text node.
    const node = new HTMLElement(tag, {});
    node.setAttributes(
      Object.fromEntries(element.attrs.map(({ name, value }) => [name, value])),
    );
    return node.matches(selectors);
  }
  const inertGrid = new WeakSet<Element>();
  function ignores(element: Element, tag: string, extra?: Extra) {
    if (isExcluded(element)) return true;
    const start = element.sourceCodeLocation?.startTag?.startOffset;
    if (extra === "inert") {
      if (inertGrid.has(element)) return true;
      if (tag === "table")
        markInertProgramme(
          element,
          profile,
          course.courseCode,
          outsideLabel,
          inertGrid,
        );
    } else if (
      extra &&
      tag === "table" &&
      start !== undefined &&
      programmes.has(start)
    )
      return true;
    const code =
      extra && (tag === "header" || owners.has(tag))
        ? headingCourse(element)
        : undefined;
    if (code && code !== course.courseCode) return true;
    if (tag === "header") {
      let parent = element.parentNode;
      while (parent && "tagName" in parent) {
        if (owners.has(parent.tagName)) break;
        parent = parent.parentNode;
      }
      const owner = parent?.sourceCodeLocation?.startOffset;
      if (owner === undefined || !sections.has(owner)) return true;
      if (!sections.get(owner) && !code) return true;
    }
    return false;
  }
  return { hasSection: sections.size > 0, ignores };
}

type CourseCreditScope = ReturnType<typeof courseCreditScope>;
type Extra = "inert" | "header";
type Evidence = {
  parts: string[];
  element?: HTMLElement;
  tag?: string;
  extra?: Extra;
  interrupted?: boolean;
};

type CreditReading =
  | { original: CourseCreditRow; scriptingEnabled: boolean }
  | { rows: KeyValuePair[]; source: string; retained?: Set<number> };

function includeElement(
  reading: CreditReading,
  element: Element | HTMLElement,
  tag: string,
  extra: Extra | undefined,
  coverage: CourseCreditScope,
) {
  if (element instanceof HTMLElement) {
    if ("original" in reading) return false;
    reading.retained?.add(element.range[0]);
    return true;
  }
  if ("original" in reading) {
    // The fallback checks the original cell against its literal separately.
    return (
      !(reading.scriptingEnabled && extra === "inert") &&
      !sameElement(element, reading.original.label) &&
      !coverage.ignores(element, tag, extra)
    );
  }
  // An extra reading below a removed ancestor is outside academic scope.
  if (extra) return !coverage.ignores(element, tag, extra);
  const start = element.sourceCodeLocation?.startTag?.startOffset;
  return (
    tag === "html" ||
    tag === "body" ||
    start === undefined ||
    reading.retained?.has(start)
  );
}

// Both original-tree readings check lines as well as semantic labels.
// Relative recovery needs uniqueness even for an equal amount. For stable
// rows the original tree can only veto evidence missing from the clean tree.
function competingDeclaration(
  root: HTMLElement | DefaultTreeAdapterTypes.Document,
  rules: readonly HtmlCreditRule[],
  maxDepth: number,
  reading: CreditReading,
  coverage: CourseCreditScope,
) {
  const suffixes = labelSuffixes(rules);
  const line: Evidence | undefined =
    root instanceof HTMLElement ? undefined : { parts: [] };
  function append(evidence: Evidence, text: string, extra?: Extra) {
    evidence.parts.push(text);
    if (extra && text.trim() && evidence.extra !== "inert")
      evidence.extra = extra;
  }
  function conflict({ parts, element, tag, extra, interrupted }: Evidence) {
    if (!parts.length) return false;
    if ("original" in reading) return hasCreditDeclaration(parts, suffixes);
    if (!element && !extra) return false;
    // Bare keys in a table or definition list belong to the pair resolver.
    const key =
      element &&
      (tag === "dt" ||
        ((tag === "td" || tag === "th") && element.nextElementSibling)) &&
      rules.some((rule) =>
        rule.labelPattern?.test(normalizePiiLabel(parts.join(""))),
      );
    return (
      !key &&
      hasCreditDeclaration(parts, suffixes) &&
      (extra === "inert" ||
        interrupted ||
        (element &&
          reading.source.slice(...element.range) !== element.outerHTML) ||
        !agreesWithRows(parts, rules, reading.rows))
    );
  }
  function finish(evidence: Evidence) {
    const interrupted = conflict(evidence);
    evidence.parts.length = 0;
    evidence.extra = undefined;
    evidence.interrupted = false;
    return interrupted;
  }

  function visit(
    node: HTMLElement | Element | DefaultTreeAdapterTypes.Document,
    depth: number,
    extra?: Extra,
    scope?: Evidence,
  ): boolean {
    if (depth > maxDepth) return true;
    for (const child of node.childNodes) {
      if (child instanceof HTMLElement || "tagName" in child) {
        const tag = child.tagName.toLowerCase();
        const origin =
          tag === "noscript"
            ? "inert"
            : (extra ?? (tag === "header" ? "header" : undefined));
        if (!includeElement(reading, child, tag, origin, coverage)) {
          if (extra && line) {
            line.interrupted = true;
            if (scope) scope.interrupted = true;
          }
          continue;
        }
        const label = startsLabel(child, tag);
        const boundary = label || declarationBoundary.test(tag);
        const breakLine = boundary || layoutBreak.test(tag);
        if (breakLine && line && finish(line)) return true;
        if (boundary && scope && finish(scope)) return true;
        let inner = boundary ? undefined : scope;
        if (label || (!scope && tag === "label"))
          inner = {
            parts: [],
            element: child instanceof HTMLElement ? child : undefined,
            tag,
          };
        if (visit(child, depth + 1, origin, inner)) return true;
        if (breakLine && line && finish(line)) return true;
        if (inner && inner !== scope && conflict(inner)) return true;
      } else if (line || scope) {
        const text =
          "value" in child
            ? child.value
            : "nodeType" in child && child.nodeType === NodeType.TEXT_NODE
              ? child.text
              : undefined;
        if (text === undefined) continue;
        if (scope) append(scope, text, extra);
        // Inline labels can also be part of the surrounding line. A
        // semantic heading owns its layout breaks for value comparison.
        if (line && ("original" in reading || !scope || scope.tag === "label"))
          append(line, text, extra);
      }
    }
    return false;
  }
  return visit(root, 0) || !!(line && conflict(line));
}

/** FU-09 only. Heading and caption text need not appear in section lines. */
export function courseCreditHeadingsInterrupted(
  root: HTMLElement,
  source: string,
  sections: readonly StructuredSection[],
  rules: readonly HtmlCreditRule[],
  maxDepth: number,
  coverage: CourseCreditScope,
) {
  const rows = sections.flatMap(({ pairs }) =>
    pairs.filter(
      (pair) =>
        pair.selector &&
        pair.htmlValueAnchor &&
        rules.some((rule) => rule.labelPattern?.test(pair.label)),
    ),
  );
  if (!rows.length) return false;
  const retained =
    (coverage.hasSection && /<header\b/i.test(source)) ||
    /<noscript\b[^>]*>\s*(?!<\/noscript\s*>)\S/i.test(source)
      ? new Set<number>()
      : undefined;
  const reading = { rows, source, retained };
  if (competingDeclaration(root, rules, maxDepth, reading, coverage))
    return true;
  if (!retained) return false;
  const inert = parse(source, {
    scriptingEnabled: false,
    sourceCodeLocationInfo: true,
  });
  return competingDeclaration(inert, rules, maxDepth, reading, coverage);
}

export type CourseCreditRow = {
  table: HTMLElement;
  row: HTMLElement;
  label: HTMLElement;
  value: HTMLElement;
  pair?: KeyValuePair;
};

function sameElement(element: Element, original: HTMLElement) {
  const location = element.sourceCodeLocation;
  return (
    element.namespaceURI === html.NS.HTML &&
    element.tagName === original.rawTagName.toLowerCase() &&
    location?.startTag?.startOffset === original.range[0] &&
    location?.endTag?.endOffset === original.range[1]
  );
}

function literalCell(
  source: string,
  cell: Element,
  original: HTMLElement,
  literal: string,
) {
  const [text] = cell.childNodes;
  const [raw] = original.childNodes;
  const location = text?.sourceCodeLocation;
  return (
    cell.tagName === "td" &&
    !cell.attrs.length &&
    sameElement(cell, original) &&
    cell.childNodes.length === 1 &&
    text &&
    "value" in text &&
    text.value === literal &&
    original.childNodes.length === 1 &&
    raw &&
    location &&
    location.startOffset === raw.range[0] &&
    location.endOffset === raw.range[1] &&
    location.startOffset === cell.sourceCodeLocation?.startTag?.endOffset &&
    location.endOffset === cell.sourceCodeLocation?.endTag?.startOffset &&
    source.slice(location.startOffset, location.endOffset) === literal
  );
}

// Count every occurrence of the positional suffix, even on unrelated rows.
// The path from body to the table may differ. The suffix alone must identify
// the same explicitly bounded row in both interpretations of the original.
function inspect(
  source: string,
  scriptingEnabled: boolean,
  original: CourseCreditRow,
  pair: KeyValuePair,
  rules: readonly HtmlCreditRule[],
  maxDepth: number,
  coverage: CourseCreditScope,
) {
  const tree = parse(source, {
    scriptingEnabled,
    sourceCodeLocationInfo: true,
  });
  const literals: (string | number)[] = [];
  const path: number[] = [];
  const counts = new Map<string, number>();
  let candidate: string | undefined;
  let absolutePath = "";
  let labels = 0;
  let invalid = false;

  function visit(
    node: Element | DefaultTreeAdapterTypes.Document,
    inBody: boolean,
  ): string {
    if (path.length > maxDepth) {
      invalid = true;
      return "";
    }
    let ordinal = 0;
    let text = "";
    for (const child of node.childNodes) {
      if ("tagName" in child) {
        path.push(++ordinal);
        text += visit(
          child,
          inBody ||
            (child.tagName === "body" && child.namespaceURI === html.NS.HTML),
        );
        path.pop();
      } else if (
        "value" in child &&
        !(scriptingEnabled && node.nodeName === "noscript")
      ) {
        text += child.value;
        if (!child.value.trim()) continue;
        const location = child.sourceCodeLocation;
        if (!location) invalid = true;
        else
          literals.push(location.startOffset, location.endOffset, child.value);
      }
    }
    if (!("tagName" in node)) return text;
    // A relative selector cannot be compared to absolute link ancestors.
    if (
      node.tagName === "a" &&
      node.attrs.some(({ name }) => name === "href") &&
      /\d/.test(text)
    )
      invalid = true;
    if (node.tagName === "td" || node.tagName === "th") {
      const label = normalizePiiLabel(text);
      if (rules.some((rule) => rule.labelPattern?.test(label))) labels++;
    }
    if (!inBody || node.tagName !== "tr") return text;
    const group = node.parentNode;
    if (!group || !("tagName" in group) || group.tagName !== "tbody")
      return text;
    const table = group.parentNode;
    if (!table || !("tagName" in table) || table.tagName !== "table")
      return text;
    const selector = `body table:nth-child(${path.at(-3)}) > tbody:nth-child(${path.at(-2)}) > tr:nth-child(${path.at(-1)})`;
    counts.set(selector, (counts.get(selector) ?? 0) + 1);
    if (!sameElement(node, original.row)) return text;
    const cells = node.childNodes.filter(
      (child): child is Element => "tagName" in child,
    );
    const [label, value] = cells;
    const tableLocation = table.sourceCodeLocation;
    const rowLocation = node.sourceCodeLocation;
    if (
      candidate ||
      !sameElement(table, original.table) ||
      group.namespaceURI !== html.NS.HTML ||
      !tableLocation?.startTag ||
      !tableLocation.endTag ||
      !rowLocation?.startTag ||
      !rowLocation.endTag ||
      tableLocation.startTag.endOffset > rowLocation.startTag.startOffset ||
      tableLocation.endTag.startOffset < rowLocation.endTag.endOffset ||
      node.attrs.length ||
      group.attrs.length ||
      table.attrs.some(({ name }) => name === "hidden") ||
      cells.length !== 2 ||
      !label ||
      !value ||
      !literalCell(source, label, original.label, pair.label) ||
      !literalCell(source, value, original.value, pair.value) ||
      source
        .slice(rowLocation.startTag.endOffset, original.label.range[0])
        .trim() ||
      source.slice(original.label.range[1], original.value.range[0]).trim() ||
      source
        .slice(original.value.range[1], rowLocation.endTag.startOffset)
        .trim()
    )
      invalid = true;
    else {
      candidate = selector;
      absolutePath = path.join(".");
      literals.push(
        tableLocation.startTag.endOffset,
        tableLocation.endTag.startOffset,
        group.sourceCodeLocation?.startTag?.startOffset ?? -1,
        group.sourceCodeLocation?.endTag?.endOffset ?? -1,
        rowLocation.startTag.endOffset,
        rowLocation.endTag.startOffset,
      );
    }
    return text;
  }
  visit(tree, false);
  if (invalid || labels !== 1 || !candidate || counts.get(candidate) !== 1)
    return;
  if (
    competingDeclaration(
      tree,
      rules,
      maxDepth,
      { original, scriptingEnabled },
      coverage,
    )
  )
    return;
  return { selector: candidate, absolutePath, positions: literals };
}

/** Reparse only a surviving FU-09 pair without a common absolute path. */
export function proveCourseCreditAnchor(
  source: string,
  original: CourseCreditRow,
  rules: readonly HtmlCreditRule[],
  maxDepth: number,
  coverage: CourseCreditScope,
) {
  const { pair } = original;
  if (
    !pair ||
    pair.selector !== null ||
    pair.labelSelector !== null ||
    !pair.htmlValueAnchor ||
    !rules.some(
      (rule) =>
        rule.htmlCreditFormat === "single" &&
        rule.labelPattern?.test(pair.label),
    )
  )
    return;
  const active = inspect(
    source,
    true,
    original,
    pair,
    rules,
    maxDepth,
    coverage,
  );
  if (!active) return;
  const inert = inspect(
    source,
    false,
    original,
    pair,
    rules,
    maxDepth,
    coverage,
  );
  if (
    inert &&
    active.absolutePath !== inert.absolutePath &&
    active.selector === inert.selector &&
    active.positions.length === inert.positions.length &&
    active.positions.every((item, index) => item === inert.positions[index])
  )
    return { pair, selector: active.selector };
}
