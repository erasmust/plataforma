import { HTMLElement, NodeType } from "node-html-parser";
import { type DefaultTreeAdapterTypes, html, parse } from "parse5";
import type { HtmlCreditRule } from "./html-credit-declarations.ts";
import {
  agreeHtmlCreditValues,
  parseHtmlCreditValue,
} from "./html-credit-values.ts";
import { normalizePiiLabel } from "./pii.ts";
import type { KeyValuePair, StructuredSection } from "./types.ts";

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

type LabelScope = {
  parts: string[];
  element: HTMLElement | Element;
  tag: string;
  alternate: boolean;
};

type CreditReading =
  | { original: CourseCreditRow; scriptingEnabled: boolean }
  | { rows: KeyValuePair[]; source: string; retained?: Set<number> };

function includeElement(
  reading: CreditReading,
  element: Element | HTMLElement,
  tag: string,
  alternate: boolean,
) {
  if (tag === "script" || tag === "style") return false;
  if ("original" in reading) {
    // The fallback checks the original cell against its literal separately.
    return (
      !(reading.scriptingEnabled && alternate) &&
      !(element instanceof HTMLElement) &&
      !sameElement(element, reading.original.label)
    );
  }
  // A noscript below a removed ancestor is outside academic scope.
  if (!reading.retained) return true;
  if (element instanceof HTMLElement) {
    reading.retained.add(element.range[0]);
    return true;
  }
  const start = element.sourceCodeLocation?.startTag?.startOffset;
  return (
    alternate ||
    tag === "html" ||
    tag === "body" ||
    start === undefined ||
    reading.retained.has(start)
  );
}

// Both routes read the same semantic labels. Relative recovery additionally
// needs a unique declaration across all lines, even for an equal amount.
function competingDeclaration(
  root: HTMLElement | DefaultTreeAdapterTypes.Document,
  rules: readonly HtmlCreditRule[],
  maxDepth: number,
  reading: CreditReading,
) {
  const suffixes = labelSuffixes(rules);
  const line: string[] | undefined = "original" in reading ? [] : undefined;
  function conflict(parts: string[], scope?: LabelScope) {
    if (!scope || "original" in reading)
      return hasCreditDeclaration(parts, suffixes);
    const { element, tag, alternate } = scope;
    if (!(element instanceof HTMLElement))
      return alternate && hasCreditDeclaration(parts, suffixes);
    // Bare keys in a table or definition list belong to the pair resolver.
    const key =
      (tag === "dt" ||
        (/^(?:td|th)$/.test(tag) && element.nextElementSibling)) &&
      rules.some((rule) =>
        rule.labelPattern?.test(normalizePiiLabel(parts.join(""))),
      );
    return (
      !key &&
      hasCreditDeclaration(parts, suffixes) &&
      (reading.source.slice(...element.range) !== element.outerHTML ||
        !agreesWithRows(parts, rules, reading.rows))
    );
  }
  function finish(parts: string[], scope?: LabelScope) {
    const interrupted = parts.length > 0 && conflict(parts, scope);
    parts.length = 0;
    return interrupted;
  }

  function visit(
    node: HTMLElement | Element | DefaultTreeAdapterTypes.Document,
    depth: number,
    inNoscript: boolean,
    scope?: LabelScope,
  ): boolean {
    if (depth > maxDepth) return true;
    for (const child of node.childNodes) {
      if (child instanceof HTMLElement || "tagName" in child) {
        const tag = child.tagName.toLowerCase();
        const alternate = inNoscript || tag === "noscript";
        if (!includeElement(reading, child, tag, alternate)) continue;
        const label = startsLabel(child, tag);
        const boundary = label || declarationBoundary.test(tag);
        const breakLine = boundary || layoutBreak.test(tag);
        if (scope && alternate) scope.alternate = true;
        if (breakLine && line && finish(line)) return true;
        if (boundary && scope && finish(scope.parts, scope)) return true;
        let inner = boundary ? undefined : scope;
        if (label || (!scope && tag === "label"))
          inner = { parts: [], element: child, tag, alternate };
        if (visit(child, depth + 1, alternate, inner)) return true;
        if (breakLine && line && finish(line)) return true;
        if (inner && inner !== scope && finish(inner.parts, inner)) return true;
      } else if (scope || line) {
        const text =
          "value" in child
            ? child.value
            : "nodeType" in child && child.nodeType === NodeType.TEXT_NODE
              ? child.text
              : undefined;
        if (text !== undefined) {
          line?.push(text);
          scope?.parts.push(text);
        }
      }
    }
    return false;
  }
  return visit(root, 0, false) || !!(line && finish(line));
}

/** FU-09 only. Heading and caption text need not appear in section lines. */
export function courseCreditHeadingsInterrupted(
  root: HTMLElement,
  source: string,
  sections: readonly StructuredSection[],
  rules: readonly HtmlCreditRule[],
  maxDepth: number,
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
  // The surviving DOM excludes staff and programme tables. Only nonempty
  // noscript has an alternative reading missing from this tree.
  const retained = /<noscript\b[^>]*>\s*(?!<\/noscript\s*>)\S/i.test(source)
    ? new Set<number>()
    : undefined;
  const reading = { rows, source, retained };
  if (competingDeclaration(root, rules, maxDepth, reading)) return true;
  if (!retained) return false;
  const inert = parse(source, {
    scriptingEnabled: false,
    sourceCodeLocationInfo: true,
  });
  return competingDeclaration(inert, rules, maxDepth, reading);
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
    competingDeclaration(tree, rules, maxDepth, { original, scriptingEnabled })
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
  const active = inspect(source, true, original, pair, rules, maxDepth);
  if (!active) return;
  const inert = inspect(source, false, original, pair, rules, maxDepth);
  if (
    inert &&
    active.absolutePath !== inert.absolutePath &&
    active.selector === inert.selector &&
    active.positions.length === inert.positions.length &&
    active.positions.every((item, index) => item === inert.positions[index])
  )
    return { pair, selector: active.selector };
}
