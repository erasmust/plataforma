import { detectExplicitCreditSystem } from "./credits.ts";
import {
  agreeHtmlCreditValues,
  type HtmlCreditFormat,
  parseHtmlCreditValue,
} from "./html-credit-values.ts";
import type { ParsedHtmlResult, SelectorMatch } from "./html-parser.ts";
import { normalizeLine } from "./text.ts";
import type {
  FieldExtractionRule,
  FragmentLocator,
  KeyValuePair,
  StructuredDocument,
  StructuredSection,
} from "./types.ts";

export type HtmlCreditRule = Pick<
  FieldExtractionRule,
  "labelPattern" | "sectionHeadingPattern" | "selector" | "defaultCreditSystem"
> & {
  htmlCreditFormat: HtmlCreditFormat;
  /** Gate a mixed annotation or a "Title, amount" line. Never capture just a number. */
  creditMarker?: RegExp;
};

type Citation = { text: string; locator: FragmentLocator };
type Span = {
  rule: HtmlCreditRule;
  start: number;
  end: number;
  selector: string | null;
  selectorOnly?: boolean;
};

function matches(pattern: RegExp | undefined, text: string) {
  if (!pattern) return false;
  pattern.lastIndex = 0;
  return pattern.test(text);
}

// Legacy profiles lack valueOffset. Only accept the complete serialized pair,
// advancing past previous rows even when the literal is repeated.
function pairOffset(
  section: StructuredSection,
  pair: KeyValuePair,
  from: number,
) {
  if (pair.valueOffset !== undefined) return pair.valueOffset;
  const { text } = section;
  let index = text.indexOf(pair.label, from);
  while (index >= 0) {
    const after = index + pair.label.length;
    if (
      !index ||
      text[index - 1] === "\n" ||
      text.slice(index - 3, index) === " | "
    ) {
      for (const separator of [": ", " | ", "\n"]) {
        const start = after + separator.length;
        const end = start + pair.value.length;
        if (
          text.startsWith(separator + pair.value, after) &&
          (end === text.length ||
            text[end] === "\n" ||
            text.startsWith(" | ", end) ||
            text.startsWith(": ", end))
        )
          return start;
      }
    }
    index = text.indexOf(pair.label, index + 1);
  }
  return -1;
}

function labeledSpans(
  section: StructuredSection,
  rules: readonly HtmlCreditRule[],
) {
  const spans: Span[] = [];
  let from = 0;
  for (const pair of section.pairs) {
    const rule = rules.find((r) => matches(r.labelPattern, pair.label));
    if (!rule) continue;
    const start = pairOffset(section, pair, from);
    if (start < from || !section.text.startsWith(pair.value, start))
      return null;
    const end = start + pair.value.length;
    spans.push({ rule, start, end, selector: pair.selector });
    from = end;
  }
  return spans;
}

// The selector may isolate just the final operand, or leave its sign outside
// the node. Only a mixed annotation can follow other metadata on its line.
function completeHit(
  text: string,
  start: number,
  end: number,
  rule: HtmlCreditRule,
) {
  if (end < text.length && text[end] !== "\n") return false;
  if (!start || text[start - 1] === "\n") return true;
  if (!rule.creditMarker || text[start - 1] !== " ") return false;
  const prefix = text
    .slice(text.lastIndexOf("\n", start - 1) + 1, start)
    .trimEnd();
  return (
    !matches(rule.creditMarker, prefix) &&
    !/(?:[\d.,+\-−–—‑‒/=&±~≈<>≤≥]|\b(?:or|and|to))$/i.test(prefix)
  );
}

// Match in both directions. The selector only supplies node-relative offsets,
// so the first and last possible placements in the clean stream must agree.
// Monotone cursors avoid rescanning the document for each annotation.
function placements(
  text: string,
  rule: HtmlCreditRule,
  hits: SelectorMatch[],
  reverse: boolean,
) {
  const starts: number[] = [];
  let cursor = reverse ? text.length : 0;
  const find = reverse
    ? (literal: string) =>
        cursor < literal.length
          ? -1
          : text.lastIndexOf(literal, cursor - literal.length)
    : (literal: string) => text.indexOf(literal, cursor);
  const advance = reverse
    ? (start: number) => start
    : (start: number, size: number) => start + size;
  for (const hit of reverse ? hits.toReversed() : hits) {
    const literal = hit.text;
    let start: number;
    // A serialized label already has its own pair and section offsets.
    do {
      start = find(literal);
      if (start < 0) return null;
      cursor = advance(start, literal.length);
    } while (start >= 2 && text.slice(start - 2, start) === ": ");
    // A clipped hit must veto the match. Skipping it would let an unrelated
    // example later in the document stand in for the selected node.
    if (!completeHit(text, start, start + literal.length, rule)) return null;
    starts.push(start);
  }
  return reverse ? starts.reverse() : starts;
}

function placeHits(
  text: string,
  rule: HtmlCreditRule,
  hits: SelectorMatch[],
  sections: readonly StructuredSection[],
  bySection: Map<StructuredSection, Span[]>,
) {
  const starts = placements(text, rule, hits, false);
  const last = placements(text, rule, hits, true);
  if (!starts || !last || starts.some((start, i) => start !== last[i]))
    return false;
  let base = 0;
  let index = 0;
  for (const section of sections) {
    const limit = base + section.text.length;
    let start = starts[index];
    while (start !== undefined && start < limit) {
      const hit = hits[index];
      if (!hit || start + hit.text.length > limit) return false;
      const spans = bySection.get(section) ?? [];
      spans.push({
        rule,
        start: start - base,
        end: start - base + hit.text.length,
        selector: hit.selector,
        selectorOnly: true,
      });
      bySection.set(section, spans);
      start = starts[++index];
    }
    base = limit + 1;
  }
  return true;
}

function selectorSpans(
  sections: readonly StructuredSection[],
  rules: readonly HtmlCreditRule[],
  query: ParsedHtmlResult["querySelectorAll"],
) {
  const bySection = new Map<StructuredSection, Span[]>();
  if (!rules.some((rule) => rule.selector)) return bySection;
  const text = sections.map((s) => s.text).join("\n");
  for (const rule of rules) {
    if (!rule.selector) continue;
    const hits = query(rule.selector).filter(
      (hit) => !rule.creditMarker || matches(rule.creditMarker, hit.text),
    );
    if (hits.some((hit) => !hit.text)) return null;
    if (!placeHits(text, rule, hits, sections, bySection)) return null;
  }
  return bySection;
}

function headingSpans(
  section: StructuredSection,
  rule: HtmlCreditRule,
  pairs: Span[],
) {
  const { text, selector } = section;
  const spans: Span[] = [];
  if (!rule.creditMarker) {
    // A heading can introduce a free value, labelled rows, or both.
    let start = 0;
    for (const pair of pairs) {
      const row = text.lastIndexOf("\n", pair.start - 1) + 1;
      if (row > start) spans.push({ rule, start, end: row - 1, selector });
      const next = text.indexOf("\n", pair.end);
      start = next < 0 ? text.length : next + 1;
    }
    if (start < text.length)
      spans.push({ rule, start, end: text.length, selector });
    return spans;
  }

  return titleSpans(section, rule, pairs);
}

function titleSpans(
  section: StructuredSection,
  rule: HtmlCreditRule,
  pairs: Span[],
) {
  const { text, selector } = section;
  const spans: Span[] = [];
  let offset = 0;
  let pairIndex = 0;
  for (const line of section.lines) {
    const end = offset + line.length;
    while ((pairs[pairIndex]?.end ?? Infinity) <= offset) pairIndex++;
    const nextPair = pairs[pairIndex]?.start ?? text.length;
    const comma = line.indexOf(",");
    const suffix = line.slice(comma + 1).trimStart();
    if (end <= nextPair && comma > 0 && /\p{L}/u.test(line.slice(0, comma))) {
      const start = end - suffix.length;
      const through = extend(text, end, nextPair);
      if (matches(rule.creditMarker, text.slice(start, through))) {
        spans.push({ rule, start, end, selector });
      }
    }
    offset = end + 1;
  }
  return spans;
}

const CONTINUATION =
  /^(?:[\d.,+\-−–—‑‒/=&±~≈<>≤≥(]|\b(?:or|and|to|credits?|ects|cfu|hp|h[oö]gskolepo[aä]ng|hours?)\b(?!\s*:))/i;

function extend(text: string, end: number, limit: number) {
  while (end < limit && text[end] === "\n") {
    const next = text.indexOf("\n", end + 1);
    const stop = next < 0 ? text.length : next;
    if (stop > limit || !CONTINUATION.test(text.slice(end + 1, stop))) break;
    end = stop;
  }
  return end;
}

function cite(
  section: StructuredSection,
  span: Span,
  end: number,
): Citation | null {
  const { start } = span;
  const local = span.selectorOnly && end === span.end;
  const selector =
    span.selectorOnly && !local ? section.selector : span.selector;
  if (!selector || selector.includes("#")) return null;
  const text = section.text.slice(start, end);
  if (!text || text !== text.trim()) return null;
  // A continuation outside the selected node cannot use that node's offsets.
  const startOffset = local ? 0 : start;
  return {
    text,
    locator: {
      page: section.page,
      section: local ? null : section.heading,
      selector,
      startOffset,
      endOffset: startOffset + text.length,
    },
  };
}

function creditPairs(
  section: StructuredSection,
  rules: readonly HtmlCreditRule[],
) {
  return section.pairs.filter(({ label }) =>
    rules.some((r) => matches(r.labelPattern, label)),
  );
}

function intactLines(
  original: StructuredSection,
  section: StructuredSection,
  spans: Span[],
  heading: HtmlCreditRule | undefined,
) {
  if (original.heading !== section.heading) return false;
  if (original.text === section.text) return true;
  // Whitespace between sibling annotations is normalized per line. A
  // removed line or edited continuation cannot be treated as indentation.
  const lines = original.text.split("\n").map(normalizeLine).filter(Boolean);
  if (lines.length !== section.lines.length) return false;
  let offset = 0;
  let index = 0;
  for (const [i, line] of section.lines.entries()) {
    const end = offset + line.length;
    while ((spans[index]?.end ?? Infinity) < offset) index++;
    if (lines[i] !== line) {
      // Only a separate, labelled metadata line may change. A title
      // block can contain several declarations without any labels.
      const colon = line.indexOf(":");
      if (
        heading ||
        (spans[index]?.start ?? Infinity) < end ||
        colon <= 0 ||
        !lines[i]?.startsWith(line.slice(0, colon + 1))
      )
        return false;
    }
    offset = end + 1;
  }
  return true;
}

function intactPairs(
  original: StructuredSection,
  section: StructuredSection,
  rules: readonly HtmlCreditRule[],
) {
  const before = creditPairs(original, rules);
  const after = creditPairs(section, rules);
  return (
    before.length === after.length &&
    before.every((pair, index) => {
      const clean = after[index];
      return (
        clean &&
        clean.selector === pair.selector &&
        clean.label === pair.label &&
        clean.value === pair.value
      );
    })
  );
}

function sectionSpans(
  original: StructuredSection,
  section: StructuredSection,
  rules: readonly HtmlCreditRule[],
  selected: Span[],
) {
  const heading = rules.find(
    (r) =>
      matches(r.sectionHeadingPattern, original.heading ?? "") ||
      matches(r.sectionHeadingPattern, section.heading ?? ""),
  );
  const pairs = labeledSpans(section, rules);
  if (!pairs || !intactPairs(original, section, rules)) return null;
  const spans = [
    ...pairs,
    ...selected,
    ...(heading ? headingSpans(section, heading, pairs) : []),
  ]
    .sort((a, b) => a.start - b.start)
    .filter(
      (span, i, all) =>
        span.start !== all[i - 1]?.start || span.end !== all[i - 1]?.end,
    );
  if (
    (spans.length || heading) &&
    !intactLines(original, section, spans, heading)
  )
    return null;
  return spans;
}

function sectionCitations(section: StructuredSection, spans: Span[]) {
  const declarations = [];
  for (const [index, span] of spans.entries()) {
    const limit = spans[index + 1]?.start ?? section.text.length;
    if (span.end > limit) return null;
    const end = extend(section.text, span.end, limit);
    const citation = cite(section, span, end);
    if (!citation) return null;
    declarations.push({ citation, rule: span.rule });
  }
  return declarations;
}

function collect(
  document: StructuredDocument,
  originals: StructuredSection[],
  rules: readonly HtmlCreditRule[],
  selected: Map<StructuredSection, Span[]>,
) {
  const all = [];
  const clean = new Map(
    document.sections.map((section) => [section.id, section]),
  );
  for (const original of originals) {
    const section = clean.get(original.id);
    if (!section) {
      if (
        rules.some((r) =>
          matches(r.sectionHeadingPattern, original.heading ?? ""),
        ) ||
        creditPairs(original, rules).length
      )
        return null;
      continue;
    }
    const spans = sectionSpans(
      original,
      section,
      rules,
      selected.get(section) ?? [],
    );
    const declarations = spans && sectionCitations(section, spans);
    if (!declarations) return null;

    for (const declaration of declarations) all.push(declaration);
  }
  return all;
}

// Never quote arbitrary prose from an invalid field as credit evidence.
function reviewable({ text }: Citation) {
  return (
    !/[<>@]/.test(text) &&
    (text.match(/\p{L}+/gu) ?? []).every(
      (word) =>
        /^(?:credits?|or|and|to|hours?)$/i.test(word) ||
        detectExplicitCreditSystem(word),
    )
  );
}

const damaged = {
  credits: null,
  reason: "unlocatable_evidence",
  citations: [],
} as const;

/**
 * Call after the course identity and interruption guards, before first-match
 * extraction. Parsed text is used only to veto cuts. Never use valuePattern
 * to shorten a declaration or to recover a missing value.
 */
export function resolveHtmlCreditDeclarations(
  document: StructuredDocument,
  rules: readonly HtmlCreditRule[],
  html: Pick<ParsedHtmlResult, "document" | "querySelectorAll"> & {
    /** A pre-sanitization DOM guard detected a lost or interrupted declaration. */
    creditEvidenceInterrupted?: boolean;
  },
  isPlaceholder: (text: string) => boolean,
) {
  if (html.creditEvidenceInterrupted) return damaged;
  const selected = selectorSpans(
    document.sections,
    rules,
    html.querySelectorAll,
  );
  if (!selected) return damaged;
  const all = collect(document, html.document.sections, rules, selected);
  if (!all) return damaged;
  if (!all.length) return { credits: null, reason: null, citations: [] };
  const citations = all.map(({ citation }) => citation);
  if (citations.some((citation) => isPlaceholder(citation.text)))
    return { credits: null, reason: "placeholder", citations: [] };
  const parsed = all.map(({ citation, rule }) =>
    parseHtmlCreditValue(
      citation.text,
      rule.defaultCreditSystem,
      rule.htmlCreditFormat,
    ),
  );
  const result = agreeHtmlCreditValues(parsed);
  if (result.ok) return { credits: result.credits, reason: null, citations };
  return {
    credits: null,
    reason: result.reason,
    citations:
      result.reason === "non_positive_credits" || !citations.every(reviewable)
        ? []
        : citations,
  };
}
