import type { HTMLElement } from "node-html-parser";
import { type DefaultTreeAdapterTypes, html, parse } from "parse5";
import type { HtmlCreditRule } from "./html-credit-declarations.ts";
import { normalizePiiLabel } from "./pii.ts";
import type { KeyValuePair } from "./types.ts";

type Element = DefaultTreeAdapterTypes.Element;

// Only layout breaks inside a single semantic label may split its words.
// A new heading, cell or independent block always starts a fresh reading.
const semanticLabel = /^(?:caption|dt|figcaption|h[1-6]|legend|td|th)$/;
const layoutBreak = /^(?:br|div|p)$/;
const declarationBoundary =
  /^(?:address|article|aside|blockquote|dd|footer|header|hr|li|main|nav|pre|section|table|tr)$/;

function startsLabel(element: Element) {
  return (
    semanticLabel.test(element.tagName) ||
    element.attrs.some(
      ({ name, value }) =>
        name === "role" && /^(?:heading|caption)$/i.test(value.trim()),
    )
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
  const line: string[] = [];

  // Keep the profile's end anchor so introductory prose can precede a
  // declaration. These readings can only veto the fallback, never prove it.
  const suffixes = rules.flatMap(({ labelPattern }) =>
    labelPattern
      ? [new RegExp(labelPattern.source.replace(/^\^/, ""), labelPattern.flags)]
      : [],
  );
  function finish(parts: string[]) {
    if (parts.length && hasCreditDeclaration(parts, suffixes)) invalid = true;
    parts.length = 0;
  }

  function visit(
    node: Element | DefaultTreeAdapterTypes.Document,
    inBody: boolean,
    scope?: string[],
  ): string {
    if (path.length > maxDepth) {
      invalid = true;
      return "";
    }
    let ordinal = 0;
    let text = "";
    for (const child of node.childNodes) {
      if ("tagName" in child) {
        const label = startsLabel(child);
        const boundary = label || declarationBoundary.test(child.tagName);
        const layout = layoutBreak.test(child.tagName);
        // Inline labels still participate in their surrounding line.
        let inner = boundary ? undefined : scope;
        if (label || (!scope && child.tagName === "label")) inner = [];
        if (boundary || layout) finish(line);
        if (boundary && scope) finish(scope);
        path.push(++ordinal);
        text += visit(
          child,
          inBody ||
            (child.tagName === "body" && child.namespaceURI === html.NS.HTML),
          inner,
        );
        path.pop();
        if (boundary || layout) finish(line);
        if (inner && inner !== scope) finish(inner);
      } else if (
        "value" in child &&
        !(scriptingEnabled && node.nodeName === "noscript")
      ) {
        text += child.value;
        // The original label cell is checked separately against the row.
        if (
          node.nodeName !== "script" &&
          node.nodeName !== "style" &&
          !("tagName" in node && sameElement(node, original.label))
        ) {
          line.push(child.value);
          scope?.push(child.value);
        }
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
  finish(line);
  if (invalid || labels !== 1 || !candidate || counts.get(candidate) !== 1)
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
