import type { HTMLElement, Node } from "node-html-parser";
import { detectExplicitCreditSystem } from "./credits.ts";
import type { HtmlCreditRule } from "./html-credit-declarations.ts";
import { isReviewableHtmlCredit } from "./html-credit-values.ts";
import {
  isBarePiiLabel,
  normalizePiiLabel,
  scrubPiiText,
  sumPiiBreakdown,
} from "./pii.ts";
import type { ConnectorExtractionProfile, StructuredSection } from "./types.ts";

type Scope = {
  scopedRoot: HTMLElement;
  programmeTables?: ReadonlySet<HTMLElement>;
  profile?: Pick<ConnectorExtractionProfile, "pii">;
};

type Section = Pick<StructuredSection, "id" | "heading" | "path" | "lines">;
type Cell = { node: HTMLElement; text: string };

/**
 * Options for readHtmlSections. Notify immediately after each lines.push,
 * before its observePair calls. Supply the contributing text nodes for inline
 * lines, [child] for loose text, [dd] (or its loose group) for definitions,
 * and [row] plus the original readRowCells result for tables, even without
 * pairs. In extractInlineLinesFromElement, pass textNodes to onLine at
 * flush, before resetting the buffer. A parent can span unrelated lines.
 */
export type HtmlCreditObservations = {
  omitProgrammes: true;
  ids: Map<HTMLElement | null, string>;
  observeLine: (
    section: Section,
    nodes: readonly Node[],
    cells?: readonly Cell[],
  ) => void;
  observePair: (
    selector: string | null,
    source: HTMLElement,
    label: string,
    value: string,
  ) => void;
};

type Line = {
  section: Section;
  nodes: readonly Node[];
  text: string;
  evidence: boolean;
  labelled: boolean;
  metadata: boolean;
  uncovered?: Set<HTMLElement>;
  academic?: Cell[];
};

function matches(pattern: RegExp | undefined, text: string) {
  if (!pattern) return false;
  pattern.lastIndex = 0;
  return pattern.test(text);
}

function hasAncestor(node: Node, elements: ReadonlySet<Node>) {
  for (let current: Node | null = node; current; current = current.parentNode) {
    if (elements.has(current)) return true;
  }
  return false;
}

function independentContact({ text, nodes }: Line) {
  const clean = scrubPiiText(text);
  if (!clean.text && sumPiiBreakdown(clean.breakdown)) return true;
  return (
    /^[+\d\s().-]+$/.test(text) &&
    /\d/.test(text) &&
    nodes.every(
      (node) =>
        !node.text.trim() ||
        /^tel:/i.test(
          node.parentNode?.closest("a[href]")?.getAttribute("href") ?? "",
        ),
    )
  );
}

// These boundaries only protect neighbouring material against removal.
// No amount, unit or citation is inferred from an unlabelled line.
const BEFORE = /(?:[\p{Sm}\p{Pd}…·*/&]|\b(?:or|and|to|bis|oder|und|a|x))$/iu;
const AFTER =
  /^(?:[\d.,\p{Sm}\p{Pd}…·*/&(]|(?:or|and|to|bis|oder|und|a|x|credits?|points?|hours?|units?)\b)/iu;

function continuation(line: Line) {
  const word = /^\p{L}+/u.exec(line.text)?.[0];
  return (
    (AFTER.test(line.text) ||
      (!!word &&
        ((!line.metadata && word === line.text) ||
          !!detectExplicitCreditSystem(word)))) &&
    !independentContact(line)
  );
}

function prefix(line: Line, next: Line) {
  return (
    BEFORE.test(line.text) ||
    (!line.labelled &&
      !next.labelled &&
      (/^[\d., ]+$/.test(line.text) ||
        /^[\p{Sm}\p{Pd}]\s*\d/u.test(line.text) ||
        isReviewableHtmlCredit(line.text)) &&
      !independentContact(line))
  );
}

type Token = string | Node | HtmlCreditRule | null;

function selectorInventory(
  { scopedRoot, programmeTables }: Scope,
  rules: readonly HtmlCreditRule[],
  selectorText: (node: HTMLElement) => string,
) {
  const tokens: Token[] = [];
  const selected = new Set<Node>();
  const other = new Set<Node>();
  const titles = new Map<HtmlCreditRule, Set<Node>>();
  for (const rule of rules) {
    if (rule.titleEvidence?.selector) {
      const hits = scopedRoot.querySelectorAll(rule.titleEvidence.selector);
      titles.set(
        rule,
        new Set(
          hits.filter(
            (node) => !programmeTables || !hasAncestor(node, programmeTables),
          ),
        ),
      );
    }
    const { selector } = rule;
    if (!selector) continue;
    const css = typeof selector === "string" ? selector : selector.css;
    for (const node of scopedRoot.querySelectorAll(css)) {
      if (programmeTables && hasAncestor(node, programmeTables)) continue;
      if (typeof selector !== "string" && !selector.accepts(node)) continue;
      const text = selectorText(node);
      if (!text) continue;
      if (rule.creditMarker && !matches(rule.creditMarker, text)) {
        other.add(node);
        continue;
      }
      tokens.push(rule, node, text);
      if (typeof selector !== "string" && selector.citePreviousHeading)
        tokens.push(node.previousElementSibling);
      selected.add(node);
      const container = node.closest("tr,dd,dl > div");
      if (container) selected.add(container);
    }
  }

  return { tokens, selected, titles, other };
}

// A structured staff field may be removed alongside an intact academic
// pair. Compare the other cells individually so no sign or unit can vanish
// with a changed row separator. Never drop an unlabelled neighbouring cell.
function academicRow(
  cells: readonly Cell[],
  pii: ConnectorExtractionProfile["pii"],
) {
  const labels = pii?.inlineLabelPatterns;
  if (!pii?.htmlStructuredInlineFields || !labels?.length) return;
  const retained: Cell[] = [];
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (!cell) continue;
    const header = cell.node.querySelector(".row_header");
    if (
      header &&
      isBarePiiLabel(header.text, labels) &&
      !cell.text
        .split("\n")
        .slice(1 + header.querySelectorAll("br").length)
        .some((line) => AFTER.test(line) || detectExplicitCreditSystem(line))
    )
      continue;
    if (!header && i % 2 === 0 && isBarePiiLabel(cell.text, labels)) {
      const value = cells[i + 1];
      if (
        value &&
        cell.node.nextElementSibling === value.node &&
        !value.node.querySelector(".row_header") &&
        !value.text
          .split("\n")
          .some((line) => AFTER.test(line) || detectExplicitCreditSystem(line))
      )
        i++;
      continue;
    }
    retained.push(cell);
  }
  return retained;
}

function inventory(
  scope: Scope,
  rules: readonly HtmlCreditRule[],
  read: (observations: HtmlCreditObservations) => void,
  selectorText: (node: HTMLElement) => string,
) {
  const { tokens, selected, titles, other } = selectorInventory(
    scope,
    rules,
    selectorText,
  );
  const ids = new Map<HTMLElement | null, string>();
  const lines: Line[] = [];
  const labelledTitles = new Set<Section>();
  const ancestors: Section[] = [];
  const creditLabel = (label: string) =>
    rules.some((rule) => matches(rule.labelPattern, label));
  read({
    omitProgrammes: true,
    ids,
    observeLine(section, nodes, cells) {
      const text = section.lines.at(-1) ?? "";
      if (section !== lines.at(-1)?.section) {
        ancestors.length = section.path.length;
        ancestors.push(section);
      }
      let uncovered: Set<HTMLElement> | undefined;
      // A labelled row can survive as text only. Require an actual pair
      // anchored at its value cell before trusting any fallback declaration.
      if (cells && cells.length > 2) {
        for (const [index, cell] of cells.entries()) {
          const value = cells[index + 1];
          if (value && creditLabel(normalizePiiLabel(cell.text))) {
            uncovered ??= new Set();
            uncovered.add(value.node);
          }
        }
      }
      lines.push({
        section,
        text,
        nodes,
        uncovered,
        academic: cells && academicRow(cells, scope.profile?.pii),
        evidence:
          selected.size > 0 &&
          nodes.some((node) => hasAncestor(node, selected)),
        labelled: false,
        metadata:
          isBarePiiLabel(text, scope.profile?.pii?.inlineLabelPatterns) ||
          (other.size > 0 &&
            nodes.every(
              (node) => !node.text.trim() || hasAncestor(node, other),
            )),
      });
    },
    observePair(_selector, source, label, value) {
      const line = lines.at(-1);
      if (!line) throw new Error("Missing HTML line for credit observation");
      line.labelled = true;
      if (creditLabel(label)) {
        line.uncovered?.delete(source);
      } else {
        // Empty headings still scope their child labels but emit no lines.
        const depth = line.section.path.findLastIndex((parent) =>
          rules.some(
            (rule) =>
              matches(rule.titleEvidence?.labelPattern, label) &&
              matches(rule.sectionHeadingPattern, parent),
          ),
        );
        if (depth < 0) return;
        const title = ancestors[depth + 1];
        if (title && title.heading === line.section.path[depth])
          labelledTitles.add(title);
      }
      line.evidence = true;
      tokens.push(source, label, value);
    },
  });
  const headings = new Map(Array.from(ids, ([node, id]) => [id, node]));
  if (!protectLines(lines, rules, titles, labelledTitles, headings))
    return null;
  for (const { evidence, section, nodes, text, uncovered, academic } of lines) {
    if (uncovered?.size) return null;
    if (!evidence) continue;
    if (
      rules.some((rule) =>
        matches(rule.sectionHeadingPattern, section.heading ?? ""),
      )
    )
      tokens.push(headings.get(section.id) ?? null, section.heading);
    if (academic) {
      for (const cell of academic) tokens.push(cell.node, cell.text);
    } else tokens.push(text);
    for (const node of nodes) tokens.push(node);
  }
  return tokens;
}

function protectLines(
  lines: Line[],
  rules: readonly HtmlCreditRule[],
  titles: ReadonlyMap<HtmlCreditRule, Set<Node>>,
  labelledTitles: ReadonlySet<Section>,
  headings: ReadonlyMap<string, HTMLElement | null>,
) {
  let previous: Line | undefined;
  let firstIsolated: Line | undefined;
  let title = false;
  let heading: HtmlCreditRule | undefined;
  for (const line of lines) {
    const { section, text } = line;
    const sameSection = previous?.section === section;
    if (!sameSection) {
      heading = rules.find((rule) =>
        matches(rule.sectionHeadingPattern, section.heading ?? ""),
      );
      title = false;
      firstIsolated = undefined;
    }
    // Independent illustrations can repeat the title or a unit. Retain
    // their own explicit fields, but do not protect them as title suffixes.
    const blocks = heading?.titleEvidence?.blocks;
    if (
      blocks &&
      line.nodes.some(
        (node) =>
          node.text.trim() &&
          (node.parentNode?.closest(blocks.independent) ||
            node.parentNode?.closest(blocks.scope) !==
              headings.get(section.id)?.closest(blocks.scope)),
      )
    ) {
      if (title) firstIsolated = line;
      title = false;
      previous = line;
      continue;
    }
    // An illustration followed by its own first line could be mistaken
    // for a leading declaration in the same flattened container.
    if (firstIsolated?.text === text) return false;
    firstIsolated = undefined;
    if (heading) {
      if (heading.titleEvidence || heading.creditMarker) {
        // A subtitle containing a colon also produces an inline pair. Its
        // credit suffix still needs the same before/after privacy check.
        const subtitle =
          !!heading.titleEvidence?.blocks && /,\s*[\d\p{Sm}\p{Pd}]/u.test(text);
        if (!sameSection) {
          const marked = titles.get(heading);
          // A loose text node can precede an identical selected paragraph
          // without appearing in querySelectorAll. Check actual contributors.
          if (
            heading.titleEvidence?.blocks &&
            marked?.size &&
            text.includes(",") &&
            !line.nodes.every(
              (node) => !node.text.trim() || hasAncestor(node, marked),
            )
          )
            return false;
          title =
            (labelledTitles.has(section) &&
              (!line.labelled || subtitle) &&
              !independentContact(line)) ||
            (!!marked && line.nodes.some((node) => hasAncestor(node, marked)));
        } else {
          title =
            title &&
            (!line.labelled || subtitle) &&
            (subtitle ||
              matches(heading.creditMarker, text) ||
              matches(heading.titleEvidence?.translatedCreditMarker, text) ||
              continuation(line));
        }
        if (title) line.evidence = true;
      } else if (
        !line.labelled &&
        !line.metadata &&
        !independentContact(line)
      ) {
        line.evidence = true;
      }
    }
    if (previous && sameSection) {
      if (line.evidence && prefix(previous, line)) previous.evidence = true;
      if (previous.evidence && !line.evidence && continuation(line))
        line.evidence = true;
    }
    previous = line;
  }
  return true;
}

/**
 * Capture on the scoped academic DOM before privacy edits. Run the returned
 * check once on that same tree after removals, using the same visitor options
 * and selector text as extraction. Only its boolean belongs on ParsedHtmlResult.
 *
 * const check = captureHtmlCreditIntegrity(walk, rules,
 *   options => readHtmlSections(walk, customHeadings(walk), options),
 *   node => extractInlineLinesFromElement(node, profile.excludeLinePatterns)
 *     .join("\n").trim());
 */
export function captureHtmlCreditIntegrity(
  scope: Scope,
  rules: readonly HtmlCreditRule[],
  read: (observations: HtmlCreditObservations) => void,
  selectorText: (node: HTMLElement) => string,
) {
  const snapshot = () => inventory(scope, rules, read, selectorText);
  let before = rules.length ? snapshot() : [];
  return () => {
    const original = before;
    before = null;
    if (!original) return true;
    const after = rules.length ? snapshot() : [];
    return (
      !after ||
      original.length !== after.length ||
      original.some((token, index) => token !== after[index])
    );
  };
}
