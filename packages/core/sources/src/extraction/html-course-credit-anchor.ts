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

// Bind a header to the nearest enclosing course section before any
// removals. A document-level header has no such owner.
export function courseCreditScope(
  course: {
    creditTable: HTMLElement | undefined;
    programmeTables: ReadonlySet<HTMLElement>;
  },
  profile: ConnectorExtractionProfile,
  noise: readonly string[],
) {
  const owners = ["section", "article", "aside"];
  const section = course.creditTable?.closest(owners.join(","))?.range[0];
  const programmes = new Set(
    [...course.programmeTables].map((table) => table.range[0]),
  );
  const excluded = [
    ...noise.filter((tag) => tag !== "noscript"),
    ...(profile.excludeSelectors ?? []).filter((css) => css !== "header"),
    ...(profile.pii?.sectionSelectors ?? []),
  ];
  const selectors = excluded.join(",");
  function ignores(element: Element, tag: string, extra?: Extra) {
    // Neither raw text nor RCDATA is an academic declaration. The normal
    // extraction tree masks literal controls before looking for labels.
    if (
      html.hasUnescapedText(tag, false) ||
      tag === "textarea" ||
      tag === "title"
    )
      return true;
    const start = element.sourceCodeLocation?.startTag?.startOffset;
    if (extra === "header" && start !== undefined && programmes.has(start))
      return true;
    if (tag === "header") {
      let parent = element.parentNode;
      while (parent && "tagName" in parent) {
        if (owners.includes(parent.tagName)) break;
        parent = parent.parentNode;
      }
      if (
        section === undefined ||
        parent?.sourceCodeLocation?.startOffset !== section
      )
        return true;
    }
    if (!element.attrs.length) return excluded.includes(tag);
    // FU-09 uses element-local selectors. Apply them even inside noscript,
    // where the extraction parser sees only a single raw text node.
    const node = new HTMLElement(tag, {});
    node.setAttributes(
      Object.fromEntries(element.attrs.map(({ name, value }) => [name, value])),
    );
    return node.matches(selectors);
  }
  return { section, ignores };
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
    (coverage.section !== undefined && /<header\b/i.test(source)) ||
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
