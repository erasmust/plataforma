import { type HTMLElement, type Node, NodeType, parse } from "node-html-parser";
import { describe, expect, it } from "vitest";
import {
  type HtmlCreditRule,
  resolveHtmlCreditDeclarations,
} from "./html-credit-declarations.ts";
import {
  captureHtmlCreditIntegrity,
  type HtmlCreditObservations,
} from "./html-credit-integrity.ts";
import { parseHtmlDocument } from "./html-parser.ts";

const single = {
  defaultCreditSystem: "ECTS",
  htmlCreditFormat: "single",
} as const;
const rules: HtmlCreditRule[] = [
  { ...single, labelPattern: /^weight$/gi },
  { ...single, sectionHeadingPattern: /^load$/i },
  { ...single, selector: ".amount" },
  { ...single, selector: ".note", creditMarker: /\bpoints\b/gi },
  {
    ...single,
    sectionHeadingPattern: /^outline$/i,
    creditMarker: /\bpoints\b/i,
    titleEvidence: {
      selector: ".title",
      labelPattern: /^module$/i,
      translatedCreditMarker: /\bunits\b/i,
    },
  },
];

const field = (value: string, label = "Weight") =>
  `<dl><dt>${label}</dt><dd>${value}</dd></dl>`;
const amount = '<span class="amount">5</span>';
const other = field("5");
const row = (cells: string) => `<tr><th>Weight</th>${cells}</tr>`;

function textNodes(node: Node): Node[] {
  return node.nodeType === NodeType.TEXT_NODE
    ? [node]
    : node.childNodes.flatMap(textNodes);
}

// Fixture events only. The real visitor owns grouping, heading levels, pair
// recognition and rendering. A three-cell row deliberately has no pair.
function emit(root: HTMLElement, observations: HtmlCreditObservations) {
  const { ids, observeLine, observePair, omitProgrammes } = observations;
  const section = (heading: string | null, path: string[]) => ({
    heading,
    path,
    id: String(ids.size),
    lines: [] as string[],
  });
  let current = section(null, []);
  ids.set(null, current.id);
  for (const node of root.querySelectorAll("h1,h2,p,dd,tr")) {
    if (omitProgrammes && node.closest(".plan")) continue;
    if (!node.text.trim()) continue;
    if (node.tagName.startsWith("H")) {
      const parent = node.tagName === "H2" ? current.path.slice(0, 1) : [];
      current = section(node.text, [...parent, node.text]);
      ids.set(node, current.id);
      continue;
    }
    const cells =
      node.tagName === "TR"
        ? node.children.map((cell) => ({ node: cell, text: cell.text }))
        : undefined;
    const term = node.tagName === "DD" ? node.previousElementSibling : null;
    current.lines.push(
      term
        ? `${term.text}: ${node.text}`
        : (cells?.map((cell) => cell.text).join(" | ") ?? node.text),
    );
    observeLine(
      current,
      node.tagName === "P" ? textNodes(node) : [node],
      cells,
    );
    if (cells && (cells.length === 2 || node.hasAttribute("data-pairs"))) {
      for (let i = 0; i < cells.length; i += 2) {
        const label = cells[i];
        const value = cells[i + 1];
        if (label && value)
          observePair(null, value.node, label.text, value.text);
      }
    }
    if (term) observePair(null, node, term.text, node.text);
  }
}

function interrupted(
  body: string,
  remove = ".cut",
  mapping = rules,
  outside = "",
) {
  const root = parse(`<main>${body}</main>${outside}`);
  const scopedRoot = root.querySelector("main");
  if (!scopedRoot) throw new Error("Missing test scope");
  const programmeTables = new Set(scopedRoot.querySelectorAll(".plan"));
  const check = captureHtmlCreditIntegrity(
    {
      scopedRoot,
      programmeTables,
      profile: { pii: { inlineLabelPatterns: [/^email$/i] } },
    },
    mapping,
    (observations) => emit(scopedRoot, observations),
    (node) => node.structuredText,
  );
  for (const node of root.querySelectorAll(remove)) node.remove();
  return check();
}

describe("I1-11 · credit integrity before DOM redaction", () => {
  it.each([
    field('<span class="cut">−</span>5'),
    field('5<span class="cut"> CFU</span>'),
    field('5<span class="cut"> + 2</span>'),
    field('5<span class="cut"> observer@example.invalid</span>'),
    '<dl><dt class="cut">Weight</dt><dd>5</dd></dl>',
    '<p class="cut"><span class="amount">5</span></p>',
    `<p><b class="cut">−</b>${amount}</p>`,
    `<p>${amount}<b class="cut"> ECTS</b></p>`,
    `<p class="cut">2 ×</p><p>${amount}</p>`,
    `<p class="cut">2</p><p>${amount}</p>`,
    `<p class="cut">+ 5</p><p>${amount}</p>`,
    `<p>${amount}</p><p class="cut">CP</p>`,
    '<p><span class="note">5 <b class="cut">points</b></span></p>',
    '<p class="cut"><span class="note">5 points</span></p>',
    `${field("5")}<p class="cut">+ 2 ECTS</p>`,
    `${field("5")}<p>+</p><p class="cut">2</p>`,
    `${field("5")}<p class="cut">/</p>`,
    `${field("5")}<p class="cut"><a href="tel:5550100">+ 5 ECTS</a></p>`,
    '<h1 class="cut">Load</h1><p>5</p>',
    '<h1>Load</h1><p class="cut">5</p>',
    '<h1>Load</h1><p>5</p><p class="cut">or 3</p>',
    '<h1>Outline</h1><p class="title cut">Graphs, 5 points</p>',
    '<h1>Outline</h1><p class="title">Graphs, <b class="cut">−</b>5 points</p>',
    '<h1>Outline</h1><p class="title">Graphs,</p><p class="cut">5 points</p>',
    '<h1>Outline</h1><p class="title">Graphs, 5 points</p><p class="cut">Graphe, 3 units</p>',
    `<h1>Outline</h1><p class="cut">Graphs, 5 points</p><h2>Details</h2>${field("Graphs", "Module")}`,
    `<h1>Outline</h1><p>Graphs, 5 points</p><h2>Details</h2>${field('<span class="cut">Graphs</span>', "Module")}`,
  ])("rejects loss in either order for %s", (source) => {
    expect(interrupted(other + source)).toBe(true);
    expect(interrupted(source + other)).toBe(true);
  });

  it.each(["first", "last"])(
    "cannot replace the %s identical occurrence",
    (which) => {
      for (const item of [other, `<p>${amount}</p>`, "<h1>Load</h1><p>5</p>"]) {
        const wrap = `<div class="cut">${item}</div>`;
        expect(interrupted(which === "first" ? wrap + item : item + wrap)).toBe(
          true,
        );
      }
    },
  );

  it("detects selector reassignment even when count and text agree", () => {
    const selector = "p:first-child";
    expect(
      interrupted('<p class="cut">5</p><p>5</p>', ".cut", [
        { ...single, selector },
      ]),
    ).toBe(true);
  });

  it("checks a guarded selector against its original neighbour", () => {
    const selector = {
      css: ".amount",
      accepts: (node: HTMLElement) =>
        node.previousElementSibling?.text === "Label",
      citePreviousHeading: true,
    };
    expect(
      interrupted(
        `<p><b>Label</b><b class="cut">Label</b>${amount}</p>`,
        ".cut",
        [{ ...single, selector }],
      ),
    ).toBe(true);
  });

  it.each([
    '<p class="cut">Contact: observer@example.invalid</p>',
    '<p class="cut"><a href="tel:5550100">555 0100</a></p>',
    '<p class="note cut">observer@example.invalid</p>',
    '<p class="note cut">English</p>',
    '<p class="cut">Email</p>',
    field('<b class="cut">observer@example.invalid</b>', "Contact"),
    '<table><tr class="cut"><td>Contact</td><td>observer@example.invalid</td></tr></table>',
    '<h1>Topics</h1><p class="cut">5 points</p>',
    '<h1>Topics</h1><p class="title cut">Graphs, 5 points</p>',
    '<table class="plan cut"><tr><td>Weight</td><td class="amount">4</td><td>CFU</td></tr></table>',
  ])("ignores an independent removal in %s", (source) => {
    expect(interrupted(source + other)).toBe(false);
    expect(interrupted(other + source)).toBe(false);
  });

  it("ignores declarations outside the root and a plan's selectors", () => {
    expect(
      interrupted(
        other,
        ".cut",
        rules,
        `<aside class="cut">${amount}${other}</aside>`,
      ),
    ).toBe(false);
    expect(
      interrupted(
        `<table class="plan cut">${row('<td class="amount">4</td>')}</table>${other}`,
      ),
    ).toBe(false);
  });

  it("preserves intact evidence including repeated headings and unrelated contacts", () => {
    const contactPair = `<div class="cut">${field("observer@example.invalid", "Contact")}</div>`;
    expect(
      interrupted(
        `<h1>Outline</h1>${contactPair}<h2>Info</h2>${field("Graphs", "Module")}${other}`,
      ),
    ).toBe(false);
    expect(
      interrupted(
        `<h1>Load</h1><p>5</p>${field('<b class="cut">observer@example.invalid</b>', "Contact")}`,
      ),
    ).toBe(false);
    expect(
      interrupted(
        `<h1>Outline</h1><p class="cut">Examples include 5 points.</p><h1>Topics</h1>${other}`,
      ),
    ).toBe(false);
    const contact = '<p class="cut">observer@example.invalid</p>';
    const title = '<h1>Outline</h1><p class="title">Graphs, 5 points</p>';
    expect(
      interrupted(
        `${title}<div class="cut">${field("Example, 5 points", "Note")}</div>${other}`,
      ),
    ).toBe(false);
    expect(
      interrupted(
        `${title}${contact}<h2>Details</h2>${field("Graphs", "Module")}`,
      ),
    ).toBe(false);
    expect(
      interrupted(`<h1>Load</h1><p>5</p>${contact}<h1>Load</h1><p>5</p>`),
    ).toBe(false);
    expect(
      interrupted(`<p>${amount}</p>${contact}<p>${amount}</p>${other}${other}`),
    ).toBe(false);
  });

  it("does not interpret a declaration or prose without a matching rule", () => {
    expect(
      interrupted(`<h1>Examples</h1><p class="cut">5 ECTS</p>${other}`),
    ).toBe(false);
    expect(
      interrupted(`<p class="cut">Weight: 3</p>${other}`, ".cut", []),
    ).toBe(false);
    expect(
      interrupted(`${other}<p class="cut">Examples include 5 points.</p>`),
    ).toBe(false);
  });

  it("keeps explicit units and signs outside a mixed selector's marker", () => {
    for (const text of ["CFU", "−", "2 ECTS"]) {
      expect(interrupted(`${other}<p class="note cut">${text}</p>`)).toBe(true);
    }
  });
});

describe("I1-11 · row coverage", () => {
  const complete = row("<td>5</td>");
  const split = row('<td>5</td><td class="cut">CFU</td>');

  it("checks each value cell even if a different pair survives in the same row", () => {
    const paired =
      '<tr data-pairs><td>Weight</td><td>5</td><td class="cut">Weight</td><td class="cut">5</td></tr>';
    expect(interrupted(`<table>${paired}</table>`, ".absent")).toBe(false);
    expect(interrupted(`<table>${paired}</table>`)).toBe(true);
    const compound =
      '<tr data-pairs><td>Weight</td><td>5</td><td class="cut">+</td><td class="cut">2 ECTS</td></tr>';
    expect(interrupted(`<table>${compound}</table>`, ".absent")).toBe(false);
    expect(interrupted(`<table>${compound}</table>`)).toBe(true);
  });

  it("requires a pair for the labelled multi-cell row, even before removal", () => {
    const html = `<table>${split}</table>`;
    const { document } = parseHtmlDocument(Buffer.from(html), {
      format: "html",
      fields: {},
      profileId: "synthetic",
      version: "1",
    });
    expect(document.sections[0]).toMatchObject({
      text: "Weight | 5 | CFU",
      pairs: [],
    });
    expect(interrupted(html, ".absent")).toBe(true);
    expect(interrupted(other + html)).toBe(true);
    expect(interrupted(html + other, "tr")).toBe(true);
  });

  it("never substitutes a remaining row, operand or unit", () => {
    for (const tail of [
      '<tr class="cut"><td>or</td><td>2 ECTS</td></tr>',
      '<tr class="cut"><td>CFU</td></tr>',
      '<tr class="cut"><td>Weight</td><td>5</td></tr>',
    ])
      expect(interrupted(`<table>${complete}${tail}</table>`)).toBe(true);
    expect(interrupted(`<table>${complete}${complete}</table>`)).toBe(false);
  });

  it("feeds only the interruption flag to the resolver", () => {
    const creditEvidenceInterrupted = interrupted(
      `${other}<table>${split}</table>`,
    );
    const parsed = parseHtmlDocument(Buffer.from(other), {
      format: "html",
      fields: {},
      profileId: "synthetic",
      version: "1",
    });
    expect(
      resolveHtmlCreditDeclarations(
        parsed.document,
        rules,
        { ...parsed, creditEvidenceInterrupted },
        () => false,
      ),
    ).toEqual({
      credits: null,
      reason: "unlocatable_evidence",
      citations: [],
    });
  });
});
