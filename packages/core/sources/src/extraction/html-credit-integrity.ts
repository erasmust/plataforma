import { type HTMLElement, type Node, NodeType } from "node-html-parser";
import { detectExplicitCreditSystem } from "./credits.ts";
import type { HtmlCreditRule } from "./html-credit-declarations.ts";
import {
  isReviewableHtmlCredit,
  parseHtmlCreditValue,
} from "./html-credit-values.ts";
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
  profile?: Partial<Pick<ConnectorExtractionProfile, "pii" | "fields">>;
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
  field?: "credit" | "independent" | "continuation" | "guardedTitle";
  titleAnchor?: HTMLElement;
  privateField?: "amount" | "other";
  labelled: boolean;
  metadata: boolean;
  ownership?: "local" | "mixed" | "outside";
  contributors: readonly Node[];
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

function whollyInside(nodes: readonly Node[], blocks: ReadonlySet<Node>) {
  return (
    blocks.size > 0 &&
    nodes.every((node) => !node.text.trim() || hasAncestor(node, blocks))
  );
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

// A discarded copy can stand alone. A leading operator or a detached unit
// still needs the neighbouring-line check, even inside a marked field.
function discardedCredit(text: string) {
  if (
    !isReviewableHtmlCredit(text) &&
    (BEFORE.test(text) || startsContinuation(text, false))
  )
    return;
  return /^\d/.test(text) ? "amount" : "other";
}

// A detached unit can be discarded with its amount only if both lines
// exhaust one private field. A shared staff container is not a field.
function splitPrivateCopy(
  lines: readonly Line[],
  index: number,
  copies: ReadonlyMap<Node, string>,
) {
  const amount = lines[index - 1];
  const unit = lines[index];
  if (
    amount?.privateField !== "amount" ||
    !unit ||
    amount.section !== unit.section ||
    amount.ownership !== "local" ||
    unit.ownership !== "local"
  )
    return false;
  const nodes = [...amount.contributors, ...unit.contributors];
  let field = nodes.find((node) => node.text.trim())?.parentNode;
  while (field && !copies.has(field)) field = field.parentNode;
  return (
    !!field &&
    copies.get(field) === `${amount.text}\n${unit.text}` &&
    whollyInside(nodes, new Set([field]))
  );
}

// A trailing word such as "A" in a title or a leading "and" in prose
// is not by itself an operator. A standalone operator can span lines.
function opensOperand(text: string) {
  if (text.endsWith("(")) return true;
  const operator = BEFORE.exec(text);
  return (
    !!operator &&
    (!operator.index ||
      !/\p{L}/u.test(operator[0]) ||
      /\d/.test(text) ||
      !!detectExplicitCreditSystem(text))
  );
}

function followsOperand(text: string) {
  const suffix = text.replace(/^\)+\s*/, "");
  if (/^[.,]\d/.test(suffix)) return true;
  const first = /^(?:\p{L}+|.)/u.exec(suffix)?.[0];
  return (
    !!first &&
    BEFORE.test(first) &&
    (!/^\p{L}/u.test(first) ||
      /^\p{L}+\s*(?:$|[\d(\p{Sm}\p{Pd}])/u.test(suffix))
  );
}

function numericProse(text: string, rules: readonly HtmlCreditRule[]) {
  return (
    /^\d/.test(text) &&
    /\p{L}/u.test(text) &&
    !rules.some((rule) => matches(rule.creditMarker, text))
  );
}

// A word operator can prefix numeric metadata. Only prose after the
// number distinguishes that case from a quantity or a detached unit.
function numericDescription(text: string, rules: readonly HtmlCreditRule[]) {
  const suffix = text.replace(/^\p{L}+\s*/u, "");
  if (!numericProse(suffix, rules)) return;
  const rest = suffix.replace(/^\d+(?:[.,]\d+)?\s*/, "");
  if (/^\p{L}/u.test(rest) && !startsContinuation(rest, false)) return rest;
}

function lexicalTitlePart(text: string) {
  return (
    /^\p{L}/u.test(text) &&
    !/[\p{N}\p{Sm}\p{Pd}…·*/&()]/u.test(text) &&
    !startsContinuation(text, false) &&
    !BEFORE.test(text)
  );
}

// A word operator can be the first part of the course name. Only the
// profile's guarded title may disambiguate it, and only for the whole run.
// Keep an amount, sign or credit unit on either side under review.
function inlineTitleAnchor(
  line: Line,
  label: string,
  value: string,
  rule: HtmlCreditRule,
  profile: Scope["profile"],
  selectorText: (node: HTMLElement) => string,
  description?: string,
) {
  const css = rule.titleEvidence?.selector;
  const lexicalLabel = description
    ? lexicalTitlePart(description)
    : /^\p{L}+$/u.test(label);
  if (
    !css ||
    !lexicalLabel ||
    !lexicalTitlePart(value) ||
    matches(rule.creditMarker, line.text)
  )
    return;
  const node = line.nodes
    .find((part) => part.text.trim())
    ?.parentNode?.closest(css);
  if (
    node &&
    whollyInside(line.nodes, new Set([node])) &&
    selectorText(node) === line.text &&
    profile?.fields?.title?.some(
      ({ selector }) =>
        typeof selector === "object" &&
        node.matches(selector.css) &&
        selector.accepts(node),
    )
  )
    return node;
}

// A pair already has a left boundary. Inspect only the credit marker
// and the opposite edge there, e.g. a trailing sign before a removal.
function titleOperand(line: Line, rule: HtmlCreditRule) {
  const { text } = line;
  const end = BEFORE.exec(text);
  return (
    matches(rule.creditMarker, text) ||
    (!line.field &&
      !line.titleAnchor &&
      followsOperand(text) &&
      !/^\p{L}+$/u.test(text)) ||
    text.endsWith("(") ||
    (!!end &&
      (!/\p{L}/u.test(end[0]) ||
        (end.index > 0 && !/\p{L}/u.test(text.slice(0, end.index)))))
  );
}

// Inventory protection also covers names and metadata. Only a credit field
// or a loose fragment at a protected boundary can supply an operand. The
// right edge may begin with a closing parenthesis outside the inventory.
function operandEdge(line: Line, previous?: Line) {
  if (line.field === "independent" || line.field === "guardedTitle")
    return false;
  return line.evidence || !!previous?.evidence;
}

function lostOperand(lines: readonly Line[], staffBlocks: ReadonlySet<Node>) {
  let before: Line | undefined;
  let section: Section | undefined;
  let removed = false;
  let looseStaffFragment = false;
  for (const line of lines) {
    if (line.ownership !== "local" || line.section !== section) {
      before = undefined;
      removed = false;
      looseStaffFragment = false;
      section = line.section;
      if (line.ownership !== "local") continue;
    }
    if (line.privateField) {
      if (line.privateField === "amount") {
        if (before && operandEdge(before) && opensOperand(before.text))
          return true;
        removed = true;
      }
      continue;
    }
    if (looseStaffFragment && line.titleAnchor) return true;
    // A guarded word label can be a complete name or an explanation
    // inside a sum. Keep the removed edge pending until its next local
    // neighbour resolves that ambiguity, even across a detached closure.
    if (removed && line.field === "guardedTitle") {
      before = line;
      continue;
    }
    if (removed && !line.field && /^\)+$/.test(line.text)) continue;
    // At the start of the section the removed amount may itself be the
    // only left operand. A loose sign still continues it, even before
    // the first retained title or credit enters the inventory.
    if (
      removed &&
      ((line.field === "continuation" && operandEdge(line, before)) ||
        (line.field !== "independent" && followsOperand(line.text)))
    )
      return true;
    // A discarded contact cannot separate an operand from its continuation.
    // Unlike a validated private copy, loose signs or amounts in that block
    // cannot be disambiguated by the title that moves up after removal.
    if (whollyInside(line.contributors, staffBlocks)) {
      const { text } = scrubPiiText(line.text);
      if (text && !lexicalTitlePart(text)) looseStaffFragment = true;
      if (operandEdge(line) && opensOperand(line.text)) before = line;
      continue;
    }
    looseStaffFragment = false;
    removed = false;
    before = line;
  }
  return false;
}

function startsContinuation(text: string, allowBareWord: boolean) {
  const word = /^\p{L}+/u.exec(text)?.[0];
  return (
    AFTER.test(text) ||
    (!!word &&
      ((allowBareWord && word === text) || !!detectExplicitCreditSystem(word)))
  );
}

function continuation(line: Line) {
  return (
    startsContinuation(line.text, !line.metadata) && !independentContact(line)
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

// A heading inside an illustration does not reset the academic scope.
// Inline runs have text nodes, definitions and rows have element anchors.
function syllabusScope(
  root: HTMLElement,
  rules: readonly HtmlCreditRule[],
  profile: Scope["profile"],
) {
  const title = rules.find((rule) => rule.titleEvidence?.blocks);
  const blocks = title?.titleEvidence?.blocks;
  if (!title || !blocks) return;
  const heading = root
    .querySelectorAll("h1,h2,h3,h4,h5,h6")
    .find(
      (node) =>
        !node.closest(blocks.independent) &&
        matches(title.sectionHeadingPattern, node.text.trim()),
    );
  const owner = heading?.closest(blocks.scope) ?? null;
  const includes = (node: HTMLElement) =>
    !node.closest(blocks.independent) && node.closest(blocks.scope) === owner;
  const classify = (nodes: readonly Node[]): Line["ownership"] => {
    let local = false;
    let outside = false;
    for (const node of nodes) {
      if (!node.text.trim()) continue;
      const element =
        node.nodeType === NodeType.ELEMENT_NODE
          ? (node as HTMLElement)
          : node.parentNode;
      if (!element || !includes(element)) outside = true;
      else {
        local = true;
        if (
          element === node &&
          element.querySelector(`${blocks.independent},${blocks.scope}`)
        )
          outside = true;
      }
    }
    return outside ? (local ? "mixed" : "outside") : "local";
  };
  const fieldBoundaries = [
    "[data-field], [role], a, dl, table, fieldset",
    title.titleEvidence?.selector,
    ...(profile?.pii?.sectionSelectors ?? []),
    ...(profile?.fields?.code ?? []).map(({ selector }) =>
      typeof selector === "string" ? selector : selector?.css,
    ),
  ]
    .filter(Boolean)
    .join(", ");
  return { includes, classify, fieldBoundaries, title };
}

function numericLink(node: Node) {
  if (!/\d/.test(node.text)) return false;
  if (node.nodeType !== NodeType.ELEMENT_NODE)
    return !!node.parentNode?.closest("a[href]");
  const element = node as HTMLElement;
  return (
    !!element.closest("a[href]") ||
    element.querySelectorAll("a[href]").some((link) => /\d/.test(link.text))
  );
}

function selectorInventory(
  { scopedRoot, programmeTables, profile }: Scope,
  rules: readonly HtmlCreditRule[],
  selectorText: (node: HTMLElement) => string,
) {
  const ownership = syllabusScope(scopedRoot, rules, profile);
  // Only a whole, independently declared field inside a discarded block
  // is outside the inventory. Inline cuts and loose operands remain guarded.
  const staffBlocks = new Set(
    ownership
      ? profile?.pii?.sectionSelectors?.flatMap((css) =>
          scopedRoot
            .querySelectorAll(css)
            .filter((node) =>
              node.matches("p,div,dl,table,tr,section,article,fieldset"),
            ),
        )
      : [],
  );
  const privateSelectors = new Set<Node>();
  const privateCredits = new Set<Node>();
  const splitCopies = new Map<Node, string>();
  const discarded = (node: HTMLElement, credit = false) => {
    if (!staffBlocks.size || !hasAncestor(node, staffBlocks)) return false;
    privateSelectors.add(node);
    if (credit) privateCredits.add(node);
    return true;
  };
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
            (node) =>
              !discarded(node) &&
              (!programmeTables || !hasAncestor(node, programmeTables)),
          ),
        ),
      );
    }
    const { selector } = rule;
    if (!selector) continue;
    const css = typeof selector === "string" ? selector : selector.css;
    for (const node of scopedRoot.querySelectorAll(css)) {
      if (ownership && !ownership.includes(node)) continue;
      if (programmeTables && hasAncestor(node, programmeTables)) continue;
      if (typeof selector !== "string" && !selector.accepts(node)) continue;
      const text = selectorText(node);
      if (ownership && discarded(node, true)) {
        // Validate the entire selector before treating the unit as loose text.
        // Nested fields cannot supply either half of an independent copy.
        if (
          text.includes("\n") &&
          parseHtmlCreditValue(text, rule.defaultCreditSystem, "unit_required")
            .ok &&
          !node.querySelector(`${css}, ${ownership.fieldBoundaries}`)
        )
          splitCopies.set(node, text);
        continue;
      }
      if (!text) continue;
      if (rule.creditMarker && !matches(rule.creditMarker, text)) {
        other.add(node);
        continue;
      }
      tokens.push(rule, node, text);
      if (typeof selector !== "string" && selector.citePreviousHeading)
        tokens.push(node.previousElementSibling);
      selected.add(node);
      const container = node.closest(
        ownership ? "td,th,dd,dl > div" : "tr,dd,dl > div",
      );
      if (container) selected.add(container);
    }
  }

  return {
    tokens,
    selected,
    titles,
    other,
    ownership,
    staffBlocks,
    privateSelectors,
    privateCredits,
    splitCopies,
  };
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
  const {
    tokens,
    selected,
    titles,
    other,
    ownership,
    staffBlocks,
    privateSelectors,
    privateCredits,
    splitCopies,
  } = selectorInventory(scope, rules, selectorText);
  const ids = new Map<HTMLElement | null, string>();
  const observed: Line[] = [];
  const labelledTitles = new Map<Section, string | null>();
  const ancestors: Section[] = [];
  const creditLabel = (label: string) =>
    rules.some((rule) => matches(rule.labelPattern, label));
  read({
    omitProgrammes: true,
    ids,
    observeLine(section, nodes, cells) {
      const text = section.lines.at(-1) ?? "";
      if (section !== observed.at(-1)?.section) {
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
      // For a row with verified peers the other cells are not part of the
      // credit. Keep the row for the inventory, but scope links and notes to
      // the term, value and any explicitly selected cell.
      const fields =
        ownership &&
        cells?.filter(({ node }, index) => {
          if (selected.has(node)) return true;
          const term = cells[index - (index % 2)];
          if (!term) return false;
          const label = normalizePiiLabel(term.text);
          return (
            creditLabel(label) ||
            rules.some((rule) =>
              matches(rule.titleEvidence?.labelPattern, label),
            )
          );
        });
      const contributors = fields?.length
        ? fields.map(({ node }) => node)
        : nodes;
      const staffLabel = isBarePiiLabel(
        text,
        scope.profile?.pii?.inlineLabelPatterns,
      );
      let privateField: Line["privateField"];
      if (staffLabel && whollyInside(contributors, staffBlocks))
        privateField = "other";
      else if (whollyInside(contributors, privateSelectors))
        privateField = whollyInside(contributors, privateCredits)
          ? discardedCredit(text)
          : "other";
      const selectedCredit =
        selected.size > 0 &&
        contributors.some((node) => hasAncestor(node, selected));
      observed.push({
        section,
        text,
        nodes,
        privateField,
        ownership: ownership?.classify(contributors),
        contributors,
        uncovered,
        academic: cells && academicRow(cells, scope.profile?.pii),
        evidence: selectedCredit,
        field: selectedCredit ? "credit" : undefined,
        labelled: false,
        metadata:
          staffLabel ||
          (other.size > 0 &&
            nodes.every(
              (node) => !node.text.trim() || hasAncestor(node, other),
            )),
      });
    },
    observePair(_selector, source, label, value) {
      const line = observed.at(-1);
      if (!line) throw new Error("Missing HTML line for credit observation");
      if (
        whollyInside(line.contributors, staffBlocks) &&
        (creditLabel(label) ||
          rules.some((rule) =>
            matches(rule.titleEvidence?.labelPattern, label),
          ))
      ) {
        // Compare a possible fragment as loose text. Its label must neither
        // hide the operator nor make the private pair an academic source.
        line.privateField = creditLabel(label)
          ? discardedCredit(value)
          : "other";
        if (!line.privateField) line.text = value;
        return;
      }
      if (line.ownership === "outside") {
        if (ownership?.includes(source) && creditLabel(label))
          line.evidence = true;
        return;
      }
      line.labelled = true;
      if (creditLabel(label)) {
        line.field = "credit";
        line.uncovered?.delete(source);
      } else {
        // Only text runs infer a pair from a colon. Rows and definitions
        // have structural anchors even when their labels look like signs.
        if (
          ownership &&
          line.nodes.some((node) => node.nodeType === NodeType.TEXT_NODE) &&
          followsOperand(label)
        ) {
          // A numeric description establishes a pair boundary. If the
          // whole run is also the guarded name, inventory it even when a
          // removed contact will move it to the first line.
          const description = numericDescription(label, rules);
          if (!line.field)
            line.titleAnchor = inlineTitleAnchor(
              line,
              label,
              value,
              ownership.title,
              scope.profile,
              selectorText,
              description,
            );
          if (description) line.field ??= "independent";
          else line.field = "continuation";
        } else line.field ??= "independent";
        // Empty headings still scope their child labels but emit no lines.
        const depth = line.section.path.findLastIndex((parent, index) =>
          rules.some(
            (rule) =>
              matches(rule.titleEvidence?.labelPattern, label) &&
              matches(rule.sectionHeadingPattern, parent) &&
              rule.titleEvidence?.acceptsLabelPath?.(
                line.section.path.slice(index + 1),
              ) !== false,
          ),
        );
        if (depth < 0) return;
        const title = ancestors[depth + 1];
        if (title && title.heading === line.section.path[depth]) {
          const known = labelledTitles.get(title);
          labelledTitles.set(
            title,
            known === undefined || known === value ? value : null,
          );
        }
      }
      line.evidence = true;
      tokens.push(source, label, value);
    },
  });
  if (ownership) {
    for (const [index, line] of observed.entries()) {
      if (line.privateField) continue;
      if (splitCopies.size && splitPrivateCopy(observed, index, splitCopies)) {
        line.privateField = "other";
        continue;
      }
      // Only unpaired runs still need a prefix decision. A lexical
      // parenthesis or numeric description must belong to the same
      // guarded title, just like the value of an inferred pair.
      if (
        line.field ||
        line.ownership !== "local" ||
        !followsOperand(line.text)
      )
        continue;
      const word = /^\p{L}+/u.exec(line.text)?.[0];
      if (!word) continue;
      const description =
        numericDescription(line.text, rules) ??
        /^\s*\((.+)\)$/u.exec(line.text.slice(word.length))?.[1];
      if (!description) continue;
      line.titleAnchor = inlineTitleAnchor(
        line,
        word,
        description,
        ownership.title,
        scope.profile,
        selectorText,
      );
    }
  }
  const lines = observed.filter((line) => !line.privateField);
  const headings = new Map(Array.from(ids, ([node, id]) => [id, node]));
  if (!protectLines(lines, rules, titles, labelledTitles, headings, ownership))
    return null;
  if (ownership && lostOperand(observed, staffBlocks)) return null;
  for (const {
    evidence,
    titleAnchor,
    section,
    nodes,
    text,
    uncovered,
    academic,
    ownership: origin,
    contributors,
  } of lines) {
    if (origin === "outside") {
      if (evidence) return null;
      continue;
    }
    if (uncovered?.size) return null;
    if (!evidence) continue;
    if (titleAnchor) tokens.push(titleAnchor);
    // A numeric link in another paragraph can share the same parent selector.
    // Test only contributors, in both inventories, before losing their identity.
    if (origin === "mixed" || (ownership && contributors.some(numericLink)))
      return null;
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
  labelledTitles: ReadonlyMap<Section, string | null>,
  headings: ReadonlyMap<string, HTMLElement | null>,
  ownership: ReturnType<typeof syllabusScope>,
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
      const source = headings.get(section.id);
      if (ownership && source && !ownership.includes(source))
        heading = undefined;
      title = false;
      firstIsolated = undefined;
    }
    if (line.ownership === "outside") {
      if (
        !sameSection &&
        heading &&
        titles.get(heading)?.size &&
        text.includes(",")
      )
        return false;
      if (title) firstIsolated = line;
      title = false;
      previous = line;
      continue;
    }
    // An illustration followed by its own first line could be mistaken
    // for a leading declaration in the same flattened container.
    if (firstIsolated?.text === text) return false;
    firstIsolated = undefined;
    const prose = ownership && numericProse(text, rules);
    if (heading) {
      if (heading.titleEvidence || heading.creditMarker) {
        // A subtitle containing a colon also produces an inline pair. Its
        // credit suffix still needs the same before/after privacy check.
        const subtitle =
          !!heading.titleEvidence?.blocks && /,\s*[\d\p{Sm}\p{Pd}]/u.test(text);
        const marked = titles.get(heading);
        if (!sameSection) {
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
          // A marked name can move up when a standalone contact disappears.
          // Immediately after a bare staff label it is the value being
          // removed. Never start a credit continuation from that name.
          if (
            heading.titleEvidence?.blocks &&
            marked?.size &&
            !previous?.metadata &&
            !/\d/.test(text) &&
            !matches(heading.creditMarker, text) &&
            line.nodes.some((node) => hasAncestor(node, marked))
          )
            line.evidence = true;
          title =
            title &&
            (!line.labelled || subtitle) &&
            (subtitle ||
              matches(heading.creditMarker, text) ||
              matches(heading.titleEvidence?.translatedCreditMarker, text) ||
              (!prose && continuation(line)));
        }
        if (title) line.evidence = true;
        // A whole name can override an inferred inline pair. Leave both
        // edges of a possible calculation open for lostOperand.
        if (
          line.field !== "credit" &&
          (line.field !== "continuation" || line.titleAnchor) &&
          ((!sameSection && labelledTitles.get(section) === text) ||
            ((!sameSection || !previous?.evidence) &&
              marked &&
              whollyInside(line.nodes, marked)))
        ) {
          if (ownership && titleOperand(line, heading)) line.field = "credit";
          else if (line.titleAnchor) {
            line.field = "guardedTitle";
            line.evidence = true;
          } else if (/[\p{L}\p{N}]/u.test(text)) line.field = "independent";
        }
        // Titles may themselves declare credits after a comma, even if a
        // colon in the title produced an inline pair.
        if (
          line.field !== "continuation" &&
          line.evidence &&
          (title || line.labelled)
        ) {
          const comma = text.indexOf(",");
          if (
            subtitle ||
            /,\s*\(/.test(text) ||
            (comma >= 0 && matches(heading.creditMarker, text.slice(comma + 1)))
          )
            line.field = "credit";
        }
      } else if (
        !line.labelled &&
        !line.metadata &&
        !independentContact(line)
      ) {
        line.evidence = true;
      }
    }
    if (previous && sameSection && previous.ownership !== "outside") {
      if (line.evidence && prefix(previous, line)) previous.evidence = true;
      if (previous.evidence && !line.evidence && !prose && continuation(line))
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
