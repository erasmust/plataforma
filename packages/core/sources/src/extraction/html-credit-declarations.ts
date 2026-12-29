import { detectExplicitCreditSystem } from "./credits.ts";
import {
  agreeHtmlCreditValues,
  isReviewableHtmlCredit,
  parseHtmlCreditValue,
} from "./html-credit-values.ts";
import { normalizeLine } from "./text.ts";
import type {
  ConnectorExtractionProfile,
  FieldExtractionRule,
  FragmentLocator,
  HtmlCreditOptions,
  KeyValuePair,
  ParsedHtmlResult,
  SelectorMatch,
  StructuredDocument,
  StructuredSection,
} from "./types.ts";

export type HtmlCreditRule = Pick<
  FieldExtractionRule,
  "labelPattern" | "sectionHeadingPattern" | "selector" | "defaultCreditSystem"
> &
  HtmlCreditOptions & {
    /** Restrict corroborating title labels to the course's own metadata. */
    titleEvidence?: HtmlCreditOptions["titleEvidence"] & {
      acceptsLabelPath?: (headings: readonly string[]) => boolean;
      excludedMetadata?: (
        query: HtmlSource["querySelectorAll"],
        includes: (selector: string) => boolean,
      ) => (selector: string) => boolean;
    };
  };

/** A profile must opt in with a complete format for every credit rule. */
export function htmlCreditRules(profile: ConnectorExtractionProfile) {
  const rules = profile.fields.credits;
  if (
    profile.format !== "html" ||
    !rules?.some((rule) => rule.htmlCreditFormat)
  )
    return undefined;
  if (!rules.every((rule): rule is HtmlCreditRule => !!rule.htmlCreditFormat))
    throw new Error("Missing HTML credit format");
  return rules;
}

type HtmlSource = Pick<ParsedHtmlResult, "document" | "querySelectorAll">;
type TitleContext = {
  html: HtmlSource;
  index: number;
  clean: ReadonlyMap<string, StructuredSection>;
  hasCreditField: boolean;
  scope: TitleScope;
  isPlaceholder: (text: string) => boolean;
};
type Citation = { text: string; locator: FragmentLocator };
type Span = {
  rule: HtmlCreditRule;
  start: number;
  end: number;
  selector: string | null;
  selectorOnly?: boolean;
  pair?: KeyValuePair;
  /** Original blocks for link checks, even when citing the enclosing heading. */
  titleSources?: string[];
};

function matches(pattern: RegExp | undefined, text: string) {
  if (!pattern) return false;
  pattern.lastIndex = 0;
  return pattern.test(text);
}

function* ancestorsOf(selector: string) {
  let end = selector.lastIndexOf(" > ");
  while (end > 0) {
    yield selector.slice(0, end);
    end = selector.lastIndexOf(" > ", end - 1);
  }
}

// Without a verified offset the first and last possible placements must
// agree, including when a line of prose happens to look like a table row.
function pairOffset(
  section: StructuredSection,
  pair: KeyValuePair,
  from: number,
  reverse: boolean,
) {
  if (pair.valueOffset !== undefined) return pair.valueOffset;
  const { text } = section;
  const find = (at: number) =>
    reverse ? text.lastIndexOf(pair.label, at) : text.indexOf(pair.label, at);
  let index = find(from);
  while (index >= 0 && pair.label) {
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
          (!reverse || end <= from) &&
          text.startsWith(separator + pair.value, after) &&
          (end === text.length ||
            text[end] === "\n" ||
            text.startsWith(" | ", end) ||
            text.startsWith(": ", end))
        )
          return start;
      }
    }
    if (reverse && !index) break;
    index = find(index + (reverse ? -1 : 1));
  }
  return -1;
}

function labeledSpans(
  section: StructuredSection,
  rules: readonly HtmlCreditRule[],
) {
  const spans: Span[] = [];
  let from = 0;
  const pairs = creditPairs(section, rules);
  for (const pair of pairs) {
    const rule = rules.find((r) => matches(r.labelPattern, pair.label));
    if (!rule) continue;
    const start = pairOffset(section, pair, from, false);
    if (
      !Number.isInteger(start) ||
      start < from ||
      !section.text.startsWith(pair.value, start)
    )
      return null;
    const end = start + pair.value.length;
    spans.push({ rule, start, end, selector: pair.selector, pair });
    from = end;
  }
  let limit = section.text.length;
  for (let i = pairs.length - 1; i >= 0; i--) {
    const pair = pairs[i];
    if (!pair) return null;
    const start = pairOffset(section, pair, limit, true);
    if (start !== spans[i]?.start) return null;
    limit = start;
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
  separated: boolean,
) {
  if (end < text.length && text[end] !== "\n") return false;
  if (!start || separated) return true;
  const separateLine = text[start - 1] === "\n";
  if (separateLine) {
    const previous = text.slice(
      text.lastIndexOf("\n", start - 2) + 1,
      start - 1,
    );
    return !TRAILING_OPERATOR.test(previous);
  }
  if (!rule.creditMarker || text[start - 1] !== " ") return false;
  const prefix = text
    .slice(text.lastIndexOf("\n", start - 1) + 1, start)
    .trimEnd();
  return (
    !matches(rule.creditMarker, prefix) &&
    !/[\d.,:]$/.test(prefix) &&
    !TRAILING_OPERATOR.test(prefix)
  );
}

// Match in both directions. The selector only supplies node-relative offsets,
// so the first and last possible placements in the clean stream must agree.
// Monotone cursors avoid rescanning the document for each annotation.
function placements(
  text: string,
  rule: HtmlCreditRule,
  hits: SelectorMatch[],
  labeled: ReadonlyMap<number, Span>,
  reverse: boolean,
  separated: ReadonlySet<number>,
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
    for (;;) {
      start = find(literal);
      if (start < 0) return null;
      cursor = advance(start, literal.length);
      const pair = labeled.get(start);
      if (!pair || pair.end - pair.start !== literal.length) {
        if (
          !completeHit(
            text,
            start,
            start + literal.length,
            rule,
            separated.has(start),
          )
        )
          return null;
        break;
      }
      // Only a known, disjoint labelled node can be excluded. A colon
      // alone never tells us which occurrence the selector belongs to.
      if (!hit.selector || !pair.selector) return null;
      if (
        hit.selector === pair.selector ||
        hit.selector.startsWith(`${pair.selector} > `)
      ) {
        if (
          pair.rule.defaultCreditSystem !== rule.defaultCreditSystem ||
          pair.rule.htmlCreditFormat !== rule.htmlCreditFormat
        )
          return null;
        break;
      }
      if (pair.selector.startsWith(`${hit.selector} > `)) return null;
    }
    starts.push(start);
  }
  return reverse ? starts.reverse() : starts;
}

function placeHits(
  text: string,
  rule: HtmlCreditRule,
  hits: SelectorMatch[],
  labeled: ReadonlyMap<number, Span>,
  sections: readonly StructuredSection[],
  bySection: Map<StructuredSection, Span[]>,
  separated: ReadonlySet<number>,
) {
  const starts = placements(text, rule, hits, labeled, false, separated);
  const last = placements(text, rule, hits, labeled, true, separated);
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

function fieldSpans(
  sections: readonly StructuredSection[],
  rules: readonly HtmlCreditRule[],
  html: HtmlSource,
  scope: TitleScope,
) {
  const bySection = new Map<StructuredSection, Span[]>();
  const labeled = new Map<number, Span>();
  const separated = new Set<number>();
  let base = 0;
  for (const section of sections) {
    const spans = labeledSpans(section, rules);
    if (!spans) return null;
    for (const span of spans) labeled.set(base + span.start, span);
    // A verified, separately marked title can repeat a selector's exact
    // literal. Exclude that known occurrence just like a disjoint label.
    if (scope?.root?.id === section.id && scope.title.titleEvidence) {
      const marked = markedTitle(
        section,
        scope.title.titleEvidence,
        html,
        scope,
      );
      const first = section.lines[0];
      if (marked && first) {
        const comma = titleComma(first, scope.title);
        const start = first.length - first.slice(comma + 1).trimStart().length;
        if (comma > 0)
          labeled.set(base + start, {
            start,
            end: first.length,
            selector: marked.selector,
            rule: scope.title,
          });
      }
    }
    if (scope) {
      let offset = base;
      for (const line of section.lines) {
        offset += line.length + 1;
        if (scope.outside(section, line)) separated.add(offset);
      }
    }
    bySection.set(section, spans);
    base += section.text.length + 1;
  }
  if (!rules.some((rule) => rule.selector)) return bySection;
  const text = sections.map((s) => s.text).join("\n");
  // Headings are outside the body stream even if a body line repeats them.
  const headings = new Set(
    html.document.sections.filter((s) => s.heading).map((s) => s.selector),
  );
  for (const rule of rules) {
    if (!rule.selector) continue;
    const hits = html
      .querySelectorAll(rule.selector)
      .filter(
        (hit) => !rule.creditMarker || matches(rule.creditMarker, hit.text),
      );
    if (
      scope &&
      hits.every((hit) => hit.selector && !scope.includes(hit.selector))
    )
      continue;
    for (const hit of hits) {
      if (!hit.text || !hit.selector || headings.has(hit.selector)) return null;
      for (const parent of ancestorsOf(hit.selector)) {
        if (headings.has(parent)) return null;
      }
    }
    if (!placeHits(text, rule, hits, labeled, sections, bySection, separated))
      return null;
  }
  return bySection;
}

// A selector match has no section id. A later example with the same text
// must not lend its selector to the first line of the course.
function markedTitle(
  section: StructuredSection,
  evidence: NonNullable<HtmlCreditRule["titleEvidence"]>,
  html: HtmlSource,
  scope: TitleScope,
) {
  const { selector } = evidence;
  if (!selector) return undefined;
  const hits = html
    .querySelectorAll(selector)
    .filter((hit) => !scope || !hit.selector || scope.includes(hit.selector));
  const [hit] = hits;
  if (!hit) return undefined;
  const path = hit.selector;
  if (!path) return null;
  const nodes = html.querySelectorAll(`h1,h2,h3,h4,h5,h6,${selector}`);
  const index = nodes.findIndex((node) => node.selector === hit.selector);
  if (hits.length > 1) {
    if (!scope || !evidence.acceptsLabelPath) return null;
    // A later heading may introduce a bibliographic copy. Keep the veto
    // for a second candidate in the header or another metadata section.
    const copies = new Set(hits.slice(1).map((other) => other.selector));
    const sections = new Map(
      html.document.sections.map((s) => [s.selector, s]),
    );
    let foreign = false;
    for (const node of nodes.slice(index + 1)) {
      const next = sections.get(node.selector);
      if (next?.heading)
        foreign = !evidence.acceptsLabelPath(
          next.path.slice(section.path.length),
        );
      if (copies.has(node.selector) && !foreign) return null;
    }
  }
  if (
    !section.selector ||
    nodes[index - 1]?.selector !== section.selector ||
    html.document.sections.some(
      (s) =>
        s.heading &&
        s.selector &&
        (s.selector === path || path.startsWith(`${s.selector} > `)),
    ) ||
    !section.text.startsWith(hit.text) ||
    (!evidence.blocks && section.text.lastIndexOf(hit.text) !== 0) ||
    (hit.text !== section.text && section.text[hit.text.length] !== "\n")
  )
    return null;
  return hit;
}

type TitleBlock = {
  end: number;
  selector: string | null;
  translated: boolean;
};

function enclosingScope(selector: string, scopes: ReadonlySet<string | null>) {
  for (const parent of ancestorsOf(selector)) {
    if (scopes.has(parent)) return parent;
  }
}

type TitleScope = ReturnType<typeof titleScope>;

function titleScope(html: HtmlSource, rules: readonly HtmlCreditRule[]) {
  const title = rules.find((rule) => rule.titleEvidence?.blocks);
  const blocks = title?.titleEvidence?.blocks;
  if (!title || !blocks) return;
  const query = html.querySelectorAll;
  const scopes = new Set(query(blocks.scope).map((hit) => hit.selector));
  const isolated = new Set(
    query(blocks.independent).map((hit) => hit.selector),
  );
  const independent = (path: string) =>
    isolated.has(path) || !!enclosingScope(path, isolated);
  const root = html.document.sections.find(
    (section) =>
      section.selector &&
      !independent(section.selector) &&
      matches(title.sectionHeadingPattern, section.heading ?? ""),
  );
  const owner = root?.selector
    ? enclosingScope(root.selector, scopes)
    : undefined;
  const local = (path: string) =>
    !independent(path) &&
    !scopes.has(path) &&
    enclosingScope(path, scopes) === owner;
  const excludedMetadata = title.titleEvidence?.excludedMetadata?.(
    query,
    local,
  );
  const includes = (path: string) => local(path) && !excludedMetadata?.(path);
  const captions = new Map<string, string>();
  if (excludedMetadata) {
    for (const { selector, text } of query("table > caption")) {
      const table = selector && ancestorsOf(selector).next().value;
      if (table && excludedMetadata(table)) captions.set(table, text);
    }
  }

  // Index boundaries in DOM order. The first excluded line stops an
  // expansion even when the heading and selected field remain in scope.
  const excluded = new Map<string | null, Set<string>>();
  const headings = new Set(
    html.document.sections.filter((s) => s.heading).map((s) => s.selector),
  );
  let current: string | null = null;
  for (const { selector, text } of query(
    `h1,h2,h3,h4,h5,h6,${blocks.scope},${blocks.independent},${blocks.selector}`,
  )) {
    if (headings.has(selector)) {
      current = selector;
      continue;
    }
    if (
      !selector ||
      includes(selector) ||
      selector === owner ||
      owner?.startsWith(`${selector} > `)
    )
      continue;
    const boundaries = excluded.get(current) ?? new Set<string>();
    boundaries.add(text.split("\n", 1)[0] ?? "");
    excluded.set(current, boundaries);
  }
  function outside(section: StructuredSection, line: string) {
    if (!excluded.get(section.heading ? section.selector : null)?.has(line))
      return false;
    // A note on a mixed line can echo a separate, real operand. Require
    // uniqueness even among substrings before excluding a complete line.
    const start = section.text.indexOf(line);
    return start >= 0 && start === section.text.lastIndexOf(line) ? true : null;
  }
  // Captions disappear from the section stream. Use the anchored pair's
  // offset, since a public declaration can have exactly the same row text.
  function limitFor(section: StructuredSection) {
    const rows = new Set<number>();
    if (captions.size) {
      for (const {
        selector,
        labelSelector,
        label,
        valueOffset,
      } of section.pairs) {
        if (!selector || !labelSelector || valueOffset === undefined) continue;
        const row = valueOffset - label.length - 2;
        if (row <= 0 || !section.text.startsWith(`\n${label}: `, row - 1))
          continue;
        for (const parent of ancestorsOf(selector)) {
          if (
            captions.has(parent) &&
            labelSelector.startsWith(`${parent} > `)
          ) {
            rows.add(row);
            break;
          }
        }
      }
    }
    return (from: number, end: number) => {
      let offset = from;
      while (offset < end) {
        if (rows.has(offset + 1)) return offset;
        const stop = section.text.indexOf("\n", offset + 1);
        const next = stop < 0 ? end : stop;
        const boundary = outside(section, section.text.slice(offset + 1, next));
        if (boundary === null) return null;
        if (boundary) return offset;
        offset = next;
      }
      return end;
    };
  }
  const mixed = new Set<string>();
  for (const path of [...isolated, ...scopes]) {
    if (!path) continue;
    for (const ancestor of ancestorsOf(path)) mixed.add(ancestor);
  }
  return { root, title, includes, limitFor, mixed, outside, captions };
}

// A language applies down the tree until any new lang (even an empty
// one). An inline wrapper can replace it only for the text it encloses.
function titleLanguage(
  query: HtmlSource["querySelectorAll"],
  translated: string,
  blocks: ReadonlySet<string | null>,
) {
  const translations = new Set(query(translated).map((hit) => hit.selector));
  const languages = new Set<string>();
  const wrappers = new Map<string, Map<string, boolean>>();
  for (const hit of query("[lang]")) {
    if (!hit.selector) continue;
    languages.add(hit.selector);
    if (blocks.has(hit.selector)) continue;
    for (const parent of ancestorsOf(hit.selector)) {
      if (!blocks.has(parent)) continue;
      const byText = wrappers.get(parent) ?? new Map<string, boolean>();
      byText.set(hit.text, translations.has(hit.selector));
      wrappers.set(parent, byText);
      break;
    }
  }
  return (path: string | null, text: string, line: string) => {
    if (!path) return false;
    const wrappersHere = wrappers.get(path);
    const override = wrappersHere?.get(line) ?? wrappersHere?.get(text);
    if (override !== undefined) return override;
    const nearest = languages.has(path)
      ? path
      : enclosingScope(path, languages);
    return !!nearest && translations.has(nearest);
  };
}

// Follow the section stream in order, accounting for text between elements.
// A loose line can contradict a title but cannot supply a detached unit.
// Only leaf blocks can bind several lines into one wrapped declaration.
function titleBlocks(
  section: StructuredSection,
  evidence: NonNullable<HtmlCreditRule["titleEvidence"]>,
  query: HtmlSource["querySelectorAll"],
  scope: TitleScope,
) {
  const { blocks } = evidence;
  if (!blocks || !scope) return undefined;
  const headings = "h1,h2,h3,h4,h5,h6";
  const boundary = "dl,table";
  const boundaries = new Set(query(boundary).map((hit) => hit.selector));
  const nodes = query(
    [
      headings,
      boundary,
      blocks.scope,
      blocks.independent,
      blocks.selector,
      evidence.selector,
    ]
      .filter(Boolean)
      .join(","),
  );
  const heading = nodes.findIndex((hit) => hit.selector === section.selector);
  if (heading < 0 || !section.selector) return null;
  if (
    enclosingScope(section.selector, boundaries) ||
    !scope.includes(section.selector)
  )
    return null;
  const translated = titleLanguage(
    query,
    blocks.translated,
    new Set(nodes.map((node) => node.selector)),
  );
  const result = new Map<number, TitleBlock>();
  const containers: { selector: string; end: number }[] = [];
  const { text } = section;
  let offset = 0;
  const headingParent = ancestorsOf(section.selector).next().value;
  const add = (literal: string, selector: string | null) => {
    const end = offset + literal.length;
    // Index every start so that a second declaration after a br can also
    // use its original block without scanning preceding declarations.
    while (offset < end) {
      const newline = text.indexOf("\n", offset);
      const line = text.slice(offset, newline < 0 ? text.length : newline);
      result.set(offset, {
        end,
        selector,
        translated: translated(
          selector ?? headingParent ?? null,
          literal,
          line,
        ),
      });
      offset = newline < 0 ? text.length : newline + 1;
    }
  };
  const headingPaths = new Set(query(headings).map((hit) => hit.selector));
  // The table visitor serializes rows only. Align an excluded table to
  // those rows before testing a loose line against its first occurrence.
  if (scope.captions.size) {
    for (const [index, node] of nodes.entries()) {
      const caption = node.selector && scope.captions.get(node.selector);
      if (caption && node.text.startsWith(`${caption}\n`))
        nodes[index] = { ...node, text: node.text.slice(caption.length + 1) };
    }
  }
  let i = heading + 1;
  while (offset < text.length) {
    const node = nodes[i];
    if (node && !node.selector) return null;
    const path = node?.selector;
    if (path?.startsWith(`${section.selector} > `)) return null;
    while (containers.length && (containers.at(-1)?.end ?? 0) <= offset)
      containers.pop();
    const parent = containers.at(-1);
    const newline = text.indexOf("\n", offset);
    const line = text.slice(offset, newline < 0 ? text.length : newline);
    if (!line) return null;
    if (offset && !line.includes(",") && !CONTINUATION.test(line)) break;
    if (
      !node ||
      !path ||
      headingPaths.has(path) ||
      (node.text !== line && !node.text.startsWith(`${line}\n`))
    ) {
      add(line, parent?.selector ?? null);
      continue;
    }
    if (boundaries.has(path) || !scope.includes(path)) {
      // When an illustration echoes a preceding loose line, the DOM guard
      // rules out the reverse order. Require a common block and an exact
      // end anchor before attributing the leading copy to that block.
      const after = offset + line.length + 1;
      if (text.startsWith(node.text, after)) {
        if (
          !parent ||
          !path.startsWith(`${parent.selector} > `) ||
          after + node.text.length !== parent.end
        )
          return null;
        add(line, parent.selector);
      }
      break;
    }
    const end = offset + node.text.length;
    const child = nodes[++i];
    if (child?.selector?.startsWith(`${path} > `)) {
      // Text before the first nested block can itself contain several
      // lines separated by br. Keep that run together, excluding the child.
      const boundary = node.text.indexOf(`\n${child.text}`);
      if (boundary > 0 && !node.text.startsWith(child.text)) {
        const run = node.text.slice(0, boundary);
        if (!text.startsWith(run, offset)) return null;
        add(run, path);
      }
      containers.push({ selector: path, end });
      continue;
    }
    if (
      !text.startsWith(node.text, offset) ||
      (end < text.length && text[end] !== "\n")
    )
      return null;
    add(node.text, path);
  }
  return result;
}

// An unlabelled comma can belong to the title. Only step over alphabetic
// title clauses, never an amount, sign, operator, unit or decimal separator.
function titleComma(line: string, rule: HtmlCreditRule, title?: string) {
  if (title && line.startsWith(`${title},`)) return title.length;
  let comma = line.indexOf(",");
  while (comma > 0) {
    const next = line.indexOf(",", comma + 1);
    if (next < 0) break;
    const clause = line.slice(comma + 1, next).trim();
    if (
      !/^\p{L}+(?: \p{L}+)*$/u.test(clause) ||
      matches(rule.creditMarker, clause) ||
      CONTINUATION.test(clause)
    )
      break;
    comma = next;
  }
  return comma;
}

// Scope the independent label to this heading and its child sections.
// Compare the parsed and clean pairs so a redaction cannot create a match.
function labeledTitle(
  { html, index, clean }: TitleContext,
  rule: HtmlCreditRule,
  scope: TitleScope,
) {
  const originals = html.document.sections;
  const root = originals[index];
  if (!root || !rule.labelPattern) return undefined;
  const labels = [rule];
  let title: string | undefined;
  for (let i = index; i < originals.length; i++) {
    const source = originals[i];
    if (!source || (i > index && source.path.length <= root.path.length)) break;
    if (
      rule.titleEvidence?.acceptsLabelPath?.(
        source.path.slice(root.path.length),
      ) === false
    )
      continue;
    if (!creditPairs(source, labels).length) continue;
    const section = clean.get(source.id);
    if (!section || !intactPairs(source, section, labels)) return null;
    const spans = labeledSpans(section, labels);
    if (!spans) return null;
    for (const { pair } of spans) {
      if (!pair?.selector) return null;
      if (scope && !scope.includes(pair.selector)) continue;
      if (
        scope &&
        pair.labelSelector &&
        (!scope.includes(pair.labelSelector) ||
          scope.mixed.has(pair.labelSelector))
      )
        return null;
      if (title !== undefined && pair.value !== title) return null;
      title = pair.value;
    }
  }
  return title;
}

function headingSpans(
  section: StructuredSection,
  rule: HtmlCreditRule,
  pairs: Span[],
  context: TitleContext,
) {
  if (rule.creditMarker || rule.titleEvidence)
    return titleSpans(section, rule, pairs, context);
  const { text, selector } = section;
  const spans: Span[] = [];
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

function titleSpans(
  section: StructuredSection,
  rule: HtmlCreditRule,
  pairs: Span[],
  context: TitleContext,
) {
  const evidence = rule.titleEvidence;
  const first = section.lines[0];
  if (!evidence || !first?.includes(",")) return [];
  if (
    context.scope &&
    section.selector &&
    !context.scope.includes(section.selector)
  )
    return [];
  const query = context.html.querySelectorAll;
  const { scope } = context;
  const marked = markedTitle(section, evidence, context.html, scope);
  const title = labeledTitle(
    context,
    {
      ...rule,
      labelPattern: evidence.labelPattern,
    },
    scope,
  );
  if (marked === null || title === null) return null;
  if (!marked && !title) return [];
  // Metadata may contain commas too. A mismatch is a contradiction only
  // when the selector also designates this line as the title.
  if (title && !first.startsWith(`${title},`)) return marked ? null : [];
  const blocks = titleBlocks(section, evidence, query, scope);
  if (blocks === null) return null;
  if (
    blocks &&
    (!blocks.has(0) || (marked && blocks.get(0)?.selector !== marked.selector))
  )
    return null;

  // Continue only across contiguous declarations. Never resume after
  // metadata, prose or a structural boundary.
  const { text, selector } = section;
  const spans: Span[] = [];
  const limit = pairs[0]?.start ?? text.length;
  let offset = 0;
  let primary = title;
  while (offset < limit && (blocks || spans.length < 2)) {
    const block = blocks?.get(offset);
    if (blocks && !block) break;
    const newline = text.indexOf("\n", offset);
    const end = newline < 0 ? text.length : newline;
    if (end > limit) break;
    const line = text.slice(offset, end);
    const comma = titleComma(line, rule, primary);
    const name = line.slice(0, comma);
    if (
      comma <= 0 ||
      !/\p{L}/u.test(name) ||
      (offset && name.includes(":") && name !== primary && !block?.translated)
    )
      break;
    const suffix = line.slice(comma + 1).trimStart();
    const start = end - suffix.length;
    const localEnd = blocks ? (block?.end ?? end) : limit;
    let through = extend(text, end, Math.min(localEnd, limit));
    // A neighbouring operand is still a reason for review. A detached
    // unit, however, can never turn an incomplete amount into a value.
    let next = blocks?.get(through + 1);
    let sources = block?.selector ? [block.selector] : undefined;
    while (
      next &&
      next.end <= limit &&
      startsOperand(
        text.slice(through + 1, next.end).split("\n", 1)[0] ?? "",
        rule,
      )
    ) {
      const extended = extend(text, through, next.end);
      if (extended === through) return null;
      through = extended;
      if (next.selector) sources?.push(next.selector);
      else sources = undefined;
      next = blocks?.get(through + 1);
    }
    const amount = text.slice(start, through);
    if (!matches(rule.creditMarker, amount)) {
      if (
        blocks &&
        (offset || context.hasCreditField) &&
        (/^[\d., ]+$/.test(suffix) ||
          ((!offset || name === primary || block?.translated) &&
            (!suffix || CONTINUATION.test(suffix))))
      )
        return null;
      break;
    }
    if (context.isPlaceholder(name)) return null;
    if (
      offset &&
      name !== primary &&
      !matches(evidence.translatedCreditMarker, amount)
    )
      return null;
    const source =
      !offset && marked && marked.text.length >= through
        ? marked.selector
        : selector;
    primary ??= name;
    spans.push({
      rule,
      start,
      end: through,
      selector: source,
      titleSources: sources,
    });
    offset = through + 1;
  }
  if (marked && spans.length && marked.text.length > offset - 1) return null;
  return spans;
}

const TRAILING_OPERATOR =
  /(?:[\p{Sm}\p{Pd}…·*/&]|\b(?:or|and|to|bis|oder|und|a|x))$/iu;
const CONTINUATION =
  /^(?:[\d.,\p{Sm}\p{Pd}…·*/&(]|(?:or|and|to|bis|oder|und|a|x)\b)/iu;

function startsOperand(text: string, rule: HtmlCreditRule) {
  if (
    /^\d/.test(text) &&
    /\p{L}/u.test(text) &&
    !matches(rule.creditMarker, text)
  )
    return false;
  return (
    CONTINUATION.test(text) &&
    (!/^\p{L}/u.test(text) || /^\p{L}+\s*(?:$|[\d\p{Sm}\p{Pd}])/u.test(text))
  );
}

function couldContinue(line: string) {
  if (CONTINUATION.test(line)) return true;
  const word = /^\p{L}+/u.exec(line)?.[0];
  if (!word) return false;
  return (
    line === word ||
    /^(?:credits?|points?|hours?|units?)$/i.test(word) ||
    !!detectExplicitCreditSystem(word)
  );
}

function extend(
  text: string,
  end: number,
  limit: number,
  field?: HtmlCreditRule,
) {
  const initial = end;
  while (end < limit && text[end] === "\n") {
    const next = text.indexOf("\n", end + 1);
    const stop = next < 0 ? text.length : next;
    const line = text.slice(end + 1, stop);
    if (stop > limit || !couldContinue(line)) break;
    if (
      field &&
      end > initial &&
      !startsOperand(line, field) &&
      !matches(field.creditMarker, line)
    )
      break;
    end = stop;
  }
  return end;
}

// A section's selector can point to its first paragraph. For expansions
// require a unique literal inside an actual ancestor of the selected node.
function expansionLocator(query: ParsedHtmlResult["querySelectorAll"]) {
  const cache = new Map<string, Map<string | null, string>>();
  return (span: Span, text: string) => {
    if (!span.selector) return null;
    const { selector, defaultCreditSystem, htmlCreditFormat } = span.rule;
    // A row or definition can only be extended for review, and only from a
    // verified start. A standalone unit in the next block proves no value.
    const valid = parseHtmlCreditValue(
      text,
      defaultCreditSystem,
      htmlCreditFormat,
    ).ok;
    if (span.pair && (valid || span.pair.valueOffset === undefined))
      return null;
    if (selector && typeof selector !== "string") return null;
    // A successful expansion must stay in the same paragraph across a
    // line break. A shared container alone may contain unrelated blocks.
    const css = span.pair
      ? "*:has(> dl, > table)"
      : valid
        ? `p:has(> ${selector}):has(> br)`
        : `*:has(> ${selector})`;
    let parents = cache.get(css);
    if (!parents) {
      parents = new Map(query(css).map((hit) => [hit.selector, hit.text]));
      cache.set(css, parents);
    }
    for (const parent of ancestorsOf(span.selector)) {
      const source = parents.get(parent);
      if (source !== undefined) {
        if (valid) return source === text ? parent : null;
        const index = source.indexOf(text);
        return index >= 0 && index === source.lastIndexOf(text) ? parent : null;
      }
      if (!span.pair) break;
    }
    return null;
  };
}

function cite(
  section: StructuredSection,
  span: Span,
  end: number,
  locate: ReturnType<typeof expansionLocator>,
): Citation | null {
  const { start } = span;
  const local = span.selectorOnly && end === span.end;
  const text = section.text.slice(start, end);
  if (!text || text !== text.trim()) return null;
  const selector =
    (span.selectorOnly || span.pair) && end !== span.end
      ? locate(span, text)
      : span.selector;
  if (!selector || selector.includes("#")) return null;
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
        (!pair.htmlValueAnchor || clean.valueOffset !== undefined) &&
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
  context: TitleContext,
) {
  const heading = rules.find(
    (r) =>
      matches(r.sectionHeadingPattern, original.heading ?? "") ||
      matches(r.sectionHeadingPattern, section.heading ?? ""),
  );
  // A separately selected credit is also a declaration, not a trailing
  // operand of the title. Keep its own citation and compare both values.
  const pairs = heading?.titleEvidence?.blocks
    ? selected.toSorted((a, b) => a.start - b.start)
    : selected.filter((span) => span.pair);
  if (!intactPairs(original, section, rules)) return null;
  const body = heading ? headingSpans(section, heading, pairs, context) : [];
  if (!body) return null;
  const spans = [...selected, ...body]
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

// Multi-field rows may also carry independent metadata. Require the exact
// neighbouring pair and its verified value position. An operator or a unit
// serialized as a label must never delimit an academic field.
function independentPeers(
  section: StructuredSection,
  original: StructuredSection,
  spans: Span[],
  completeCourse: () => boolean,
) {
  // A digit normally continues the amount. Only a complete credit can
  // delimit a profile's literal ordinal on its own verified row.
  const ordinals = new Map<
    string,
    NonNullable<HtmlCreditRule["ordinalPeer"]>
  >();
  for (const { pair, rule, start } of spans) {
    if (
      rule.ordinalPeer &&
      pair?.selector &&
      matches(rule.ordinalPeer.creditLabel, pair.label) &&
      pair.valueOffset === start &&
      parseHtmlCreditValue(
        pair.value,
        rule.defaultCreditSystem,
        rule.htmlCreditFormat,
      ).ok
    )
      ordinals.set(pair.selector, rule.ordinalPeer);
  }
  const intactOrdinals = new Set<string>();
  if (ordinals.size) {
    for (const { selector, label, value, htmlValueAnchor } of original.pairs) {
      if (!selector || !htmlValueAnchor) continue;
      const peer = ordinals.get(selector);
      if (peer?.label === label && peer.value === value)
        intactOrdinals.add(selector);
    }
  }
  const fields: { start: number; end: number }[] = [];
  for (const { label, value, valueOffset, selector } of section.pairs) {
    if (
      !selector ||
      valueOffset === undefined ||
      !/^\p{L}+(?: \p{L}+)*$/u.test(label) ||
      CONTINUATION.test(label) ||
      /\b(?:credits?|points?|hours?|units?)\b/i.test(`${label} ${value}`) ||
      detectExplicitCreditSystem(`${label} ${value}`)
    )
      continue;
    if (
      !/^\p{L}+(?:[ -]\p{L}+)*(?: \d+)?$/u.test(value) ||
      CONTINUATION.test(value)
    ) {
      const peer = ordinals.get(selector);
      if (
        peer?.label !== label ||
        peer.value !== value ||
        !intactOrdinals.has(selector)
      )
        continue;
    }
    for (const separator of [" | ", "\n"]) {
      const start = valueOffset - separator.length - label.length;
      if (
        start >= 0 &&
        section.text.startsWith(label + separator + value, start)
      ) {
        fields.push({ start, end: valueOffset + value.length });
        break;
      }
    }
  }
  // Accept a chain only if verified pairs cover the entire remainder of
  // the row. A further operand after a metadata field is still ambiguous.
  const starts = new Set<number>();
  const ends = new Set<number>();
  const { text } = section;
  fields.sort((a, b) => a.start - b.start);
  for (const { start, end } of fields) {
    if (
      !start ||
      text[start - 1] === "\n" ||
      (ends.has(start - 3) && text.startsWith(" | ", start - 3))
    )
      ends.add(end);
  }
  for (const { start, end } of fields.reverse()) {
    if (
      end === text.length ||
      text[end] === "\n" ||
      (starts.has(end + 3) && text.startsWith(" | ", end))
    )
      starts.add(start);
  }
  const peers = { starts, ends };

  // FU-09 can bound a period and its peers by two complete declarations.
  // Never seed the general row walks with a credit or bridge a partial card.
  const [left, right] = spans;
  const ordinal = left?.selector && ordinals.get(left.selector);
  if (
    !ordinal ||
    spans.length !== 2 ||
    !left?.pair ||
    !right?.pair ||
    left.selector !== right.selector ||
    !spans.some(({ rule }) => rule.htmlCreditFormat === "equal_pair") ||
    original.text !== text ||
    original.pairs.length !== section.pairs.length
  )
    return peers;
  const first = section.pairs.indexOf(left.pair);
  const last = section.pairs.indexOf(right.pair);
  const lineIndex = original.pairs[first]?.htmlValueAnchor?.lineIndex;
  if (
    lineIndex === undefined ||
    !section.pairs
      .slice(first + 1, last)
      .some(
        (pair) =>
          pair.label === ordinal.label && pair.selector === left.selector,
      ) ||
    !spans.every(
      ({ pair, start, rule }) =>
        pair?.valueOffset === start &&
        parseHtmlCreditValue(
          pair.value,
          rule.defaultCreditSystem,
          rule.htmlCreditFormat,
        ).ok,
    ) ||
    !completeCourse()
  )
    return peers;

  // The selector is shared. Match each original column to its own clean
  // offset, including metadata with a more specific value-cell selector.
  const line = original.lines[lineIndex];
  const base = original.lines
    .slice(0, lineIndex)
    .reduce((sum, item) => sum + item.length + 1, 0);
  const independent = new Set(fields.map(({ start }) => start));
  const labels = new Set<string>();
  const gap = " | ";
  let column = left.start - base - left.pair.label.length - gap.length;
  for (let i = first; i <= last; i++) {
    const pair = section.pairs[i];
    const source = original.pairs[i];
    const anchor = source?.htmlValueAnchor;
    if (
      !pair ||
      !source ||
      !anchor ||
      column < 0 ||
      anchor.lineIndex !== lineIndex ||
      anchor.column !== column + pair.label.length + gap.length ||
      pair.valueOffset !== base + anchor.column ||
      pair.selector !== source.selector ||
      pair.labelSelector !== source.labelSelector ||
      pair.label !== source.label ||
      pair.value !== source.value ||
      labels.has(pair.label.toLowerCase()) ||
      (i !== first && i !== last && !independent.has(base + column)) ||
      !line?.startsWith(
        pair.label + gap + pair.value + (i === last ? "" : gap),
        column,
      )
    )
      return peers;
    labels.add(pair.label.toLowerCase());
    column = anchor.column + pair.value.length + gap.length;
  }
  starts.add(left.end + gap.length);
  ends.add(right.start - right.pair.label.length - 2 * gap.length);
  return peers;
}

function sectionCitations(
  section: StructuredSection,
  spans: Span[],
  locate: ReturnType<typeof expansionLocator>,
  original: StructuredSection,
  html: ParsedHtmlResult,
  document: StructuredDocument,
  scope: TitleScope,
) {
  const declarations = [];
  const bound = scope?.limitFor(section);
  const peers = spans.some(({ pair }) => pair)
    ? independentPeers(
        section,
        original,
        spans,
        () =>
          html.checkCourseRows?.(document) === null &&
          html.checkCourseSections?.(document).partial === false,
      )
    : undefined;
  for (const [index, span] of spans.entries()) {
    const next = spans[index + 1];
    const limit = next?.start ?? section.text.length;
    if (span.end > limit) return null;
    if (
      span.selectorOnly &&
      section.text[span.start - 1] === "\n" &&
      spans[index - 1]?.end !== span.start - 1
    ) {
      const start = section.text.lastIndexOf("\n", span.start - 2) + 1;
      const previous = section.text.slice(start, span.start - 1);
      if (
        !scope?.outside(section, previous) &&
        (/^[\d., ]+$/.test(previous) || isReviewableHtmlCredit(previous))
      )
        return null;
    }
    if (span.pair) {
      // A self-labelled cell uses a newline inside the cell. The parser
      // separates cells with a colon in two-cell rows and pipes otherwise.
      for (const gap of [" | ", ": "]) {
        for (const separator of [" | ", "\n"]) {
          const prefix = gap + span.pair.label + separator;
          const before = span.start - prefix.length;
          if (
            before >= 0 &&
            section.text.startsWith(prefix, before) &&
            !peers?.ends.has(before) &&
            spans[index - 1]?.end !== before
          )
            return null;
        }
        if (
          section.text.startsWith(gap, span.end) &&
          !peers?.starts.has(span.end + gap.length) &&
          (!next?.pair ||
            ![" | ", "\n"].some(
              (separator) =>
                section.text.slice(span.end, limit) ===
                gap + next.pair?.label + separator,
            ))
        )
          return null;
      }
    }
    // A verified field starting the next row is not a one-word unit.
    let end =
      span.rule.titleEvidence ||
      (span.rule.selfLabeledCell && peers?.starts.has(span.end + 1))
        ? span.end
        : extend(section.text, span.end, limit, scope?.title);
    if (bound && end > span.end) {
      const bounded = bound(span.end, end);
      if (bounded === null) return null;
      end = bounded;
    }
    const citation = cite(section, span, end, locate);
    if (!citation) return null;
    declarations.push({
      citation,
      rule: span.rule,
      titleSources: span.titleSources,
    });
  }
  return declarations;
}

function collect(
  document: StructuredDocument,
  html: HtmlSource,
  rules: readonly HtmlCreditRule[],
  selected: Map<StructuredSection, Span[]>,
  scope: TitleScope,
  isPlaceholder: (text: string) => boolean,
) {
  const all = [];
  const locate = expansionLocator(html.querySelectorAll);
  // Label and selector rules can also match examples. Within the syllabus
  // heading they must establish the same provenance as the title itself.
  if (scope) {
    for (const [section, fields] of selected) {
      for (const { pair } of fields) {
        if (
          pair?.labelSelector &&
          pair.labelSelector !== pair.selector &&
          scope.includes(pair.labelSelector) &&
          scope.mixed.has(pair.labelSelector)
        )
          return null;
      }
      selected.set(
        section,
        fields.filter(
          ({ selector, pair }) =>
            (!selector || scope.includes(selector)) &&
            (!pair?.labelSelector || scope.includes(pair.labelSelector)),
        ),
      );
    }
  }
  const hasCreditField = Array.from(selected.values()).some(
    (spans) => spans.length,
  );
  const clean = new Map(
    document.sections.map((section) => [section.id, section]),
  );
  for (const [index, original] of html.document.sections.entries()) {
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
      {
        html,
        index,
        clean,
        isPlaceholder,
        hasCreditField,
        scope,
      },
    );
    const declarations =
      spans &&
      sectionCitations(section, spans, locate, original, html, document, scope);
    if (!declarations) return null;

    for (const declaration of declarations) all.push(declaration);
  }
  return all;
}

const damaged = {
  credits: null,
  reason: "unlocatable_evidence",
  citations: [],
} as const;

// Check every source block, including operands quoted under a common
// heading. Only a heading without block anchors needs the numeric fallback.
function linkedEvidence(
  declarations: readonly {
    citation: Citation;
    rule: HtmlCreditRule;
    titleSources?: string[];
  }[],
  query: ParsedHtmlResult["querySelectorAll"],
) {
  const links = query("a[href]").filter(({ text }) => /\d/.test(text));
  if (!links.length) return false;
  const paths = new Set<string>();
  const ancestors = new Set<string>();
  const numbers = new Set<string>();
  for (const { selector, text } of links) {
    if (!selector) return true;
    paths.add(selector);
    for (const number of text.match(/\d+/g) ?? []) numbers.add(number);
    for (const parent of ancestorsOf(selector)) ancestors.add(parent);
  }
  const linked = (path: string | null) => {
    if (!path || ancestors.has(path) || paths.has(path)) return true;
    for (const parent of ancestorsOf(path)) {
      if (paths.has(parent)) return true;
    }
    return false;
  };
  return declarations.some(
    ({ citation: { text, locator }, rule, titleSources }) => {
      if (titleSources) return titleSources.some(linked);
      return (
        linked(locator.selector) ||
        (rule.sectionHeadingPattern &&
          text.match(/\d+/g)?.some((number) => numbers.has(number)))
      );
    },
  );
}

// Keep the literal intact. Only the validation copy joins wrapped operators
// and units. Every additional number needs its own explicit academic unit.
function reviewableOperands(text: string) {
  const parts = text.replace(/\n/g, " ").split(/ (?:[+−–—/-]|or|and|to) /i);
  if (parts.length === 1) {
    const [first, ...rest] = text.split("\n");
    if (!first || !rest.length) return false;
    return isReviewableHtmlCredit(`${first}\n${rest.join(" ")}`);
  }
  return parts.every(
    (part) =>
      /^\d+(?:[.,]\d+)? \p{L}+$/u.test(part) && isReviewableHtmlCredit(part),
  );
}

/**
 * Call after the course identity and interruption guards, before first-match
 * extraction. Parsed text is used only to veto cuts. Never use valuePattern
 * to shorten a declaration or to recover a missing value.
 */
export function resolveHtmlCreditDeclarations(
  document: StructuredDocument,
  rules: readonly HtmlCreditRule[],
  html: HtmlSource & {
    /** A pre-sanitization DOM guard detected a lost or interrupted declaration. */
    creditEvidenceInterrupted?: boolean;
    hasCreditIdentity?: ParsedHtmlResult["hasCreditIdentity"];
  },
  isPlaceholder: (text: string) => boolean,
) {
  if (html.creditEvidenceInterrupted) return damaged;
  const scope = titleScope(html, rules);
  const selected = fieldSpans(document.sections, rules, html, scope);
  if (!selected) return damaged;
  const all = collect(document, html, rules, selected, scope, isPlaceholder);
  if (!all) return damaged;
  if (!all.length) return { credits: null, reason: null, citations: [] };
  if (
    html.hasCreditIdentity?.(
      document,
      all.length === 1 ? all[0]?.citation : undefined,
    ) === false
  )
    return damaged;
  const citations = all.map(({ citation }) => citation);
  const checkedContributors =
    html.creditEvidenceInterrupted === false && !!scope;
  if (!checkedContributors && linkedEvidence(all, html.querySelectorAll))
    return damaged;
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
  const reviewable = citations.every(
    ({ text }) =>
      isReviewableHtmlCredit(text) ||
      (checkedContributors && reviewableOperands(text)),
  );
  if (
    checkedContributors &&
    !reviewable &&
    citations.some(({ text }) => text.split("\n", 3).length === 3)
  )
    return damaged;
  return {
    credits: null,
    reason: result.reason,
    citations:
      result.reason === "non_positive_credits" || !reviewable ? [] : citations,
  };
}
