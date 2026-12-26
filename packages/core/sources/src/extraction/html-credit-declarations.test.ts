import { describe, expect, it } from "vitest";
import { isPlaceholder } from "./extractor.ts";
import {
  type HtmlCreditRule,
  resolveHtmlCreditDeclarations,
} from "./html-credit-declarations.ts";
import { parseHtmlDocument } from "./html-parser.ts";
import { sanitizeDocumentPii } from "./pii.ts";
import type { ConnectorExtractionProfile } from "./types.ts";

const single = {
  defaultCreditSystem: "ECTS",
  htmlCreditFormat: "single",
} as const;
const units = /\b(?:credits?|hp|h[oö]gskolepo[aä]ng|ects|cfu)\b/i;
const rules: HtmlCreditRule[] = [
  { ...single, labelPattern: /^credits?$/i },
  { ...single, labelPattern: /^ects credits?$/i },
  { ...single, sectionHeadingPattern: /^ects credits?$/i },
  { ...single, selector: "[data-field=credits]" },
  {
    ...single,
    htmlCreditFormat: "unit_required",
    selector: ".annotation",
    creditMarker: units,
  },
];
const titles: HtmlCreditRule[] = [
  { ...single, labelPattern: /^credits?$/i, defaultCreditSystem: "hp" },
  { ...single, selector: "[data-field=credits]", defaultCreditSystem: "hp" },
  {
    sectionHeadingPattern: /^course syllabus$/i,
    htmlCreditFormat: "unit_required",
    defaultCreditSystem: "hp",
    creditMarker: units,
    titleEvidence: {
      selector: ".primary-title",
      labelPattern: /^course title$/i,
      translatedCreditMarker: /\bh[oö]gskolepo[aä]ng\b/i,
    },
  },
];
const rows: HtmlCreditRule[] = [
  { ...single, labelPattern: /^Cfu$/i, defaultCreditSystem: "CFU" },
  {
    labelPattern: /^Credits \(CFU \/ ECTS\)$/i,
    defaultCreditSystem: "CFU",
    htmlCreditFormat: "equal_pair",
  },
  {
    ...single,
    labelPattern: /^Number of ECTS credits$/i,
    htmlCreditFormat: "with_workload",
  },
  { ...single, labelPattern: /^Total ECTS points$/i },
];

const pair = (text: string, label = "Credits") =>
  `<dl><dt>${label}</dt><dd>${text}</dd></dl>`;
const section = (text: string) => `<h2>ECTS Credits</h2>${text}`;
const title = (text: string) =>
  `<h1>COURSE SYLLABUS</h1>Synthetic Web, ${text}`;
const details = "<h2>Details</h2><p>Course title: Synthetic Web</p>";
const row = (label: string, text: string) =>
  `<table><tr><td>${label}</td><td>${text}</td></tr></table>`;
const annotation = (text: string) => `<span class="annotation">${text}</span>`;
const marked = (text: string) => `<span data-field="credits">${text}</span>`;

function fixture(
  body: string,
  overrides: Partial<ConnectorExtractionProfile> = {},
) {
  const profile: ConnectorExtractionProfile = {
    format: "html",
    version: "1",
    profileId: "synthetic",
    fields: {},
    originalHtmlAnchors: true,
    ...overrides,
  };
  const parsed = parseHtmlDocument(
    Buffer.from(`<main>${body}<h2>Content</h2><p>Synthetic topics.</p></main>`),
    profile,
    "text/html; charset=utf-8",
  );
  const { document } = sanitizeDocumentPii(parsed.document, profile.pii);
  const resolve = (mapping = rules) =>
    resolveHtmlCreditDeclarations(document, mapping, parsed, isPlaceholder);
  return { resolve, document, parsed };
}

function select(body: string, mapping = rules) {
  const { resolve, document } = fixture(body);
  const result = resolve(mapping);
  for (const { text, locator } of result.citations) {
    expect(locator.selector).toBeTruthy();
    expect(locator.endOffset - locator.startOffset).toBe(text.length);
    if (locator.section !== null || locator.startOffset > 0) {
      expect(
        document.sections.some(
          (s) =>
            s.heading === locator.section &&
            s.text.slice(locator.startOffset, locator.endOffset) === text,
        ),
      ).toBe(true);
    }
  }
  return { ...result, quotes: result.citations.map((c) => c.text) };
}

describe("source order and literal evidence", () => {
  it.each([
    [
      pair("10", "ECTS credits") + section("10.0 ECTS"),
      ["10", "10.0 ECTS"],
      "10",
    ],
    [
      `${section("10.00 ECTS")}<h2>Summary</h2>${pair("010")}`,
      ["10.00 ECTS", "010"],
      "10.00",
    ],
    [
      marked("10.0") + pair("10", "ECTS credits") + annotation("10 credits"),
      ["10.0", "10", "10 credits"],
      "10.0",
    ],
    [pair("10.00") + pair("10.00"), ["10.00", "10.00"], "10.00"],
    [pair("10") + marked("10") + marked("10"), ["10", "10", "10"], "10"],
    [section(pair("10", "ECTS credits")), ["10"], "10"],
  ] as const)(
    "retains all equivalent declarations in %s",
    (body, quotes, value) => {
      const result = select(body);
      expect(result.credits).toEqual({ raw: quotes[0], value, system: "ECTS" });
      expect(result.reason).toBeNull();
      expect(result.quotes).toEqual(quotes);
    },
  );
  it("uses the verified position even for identical cells and a preceding unrelated occurrence", () => {
    const body =
      "<p>Example: 5</p><table><tr><td>Credits</td><td>5</td><td>Credits</td><td>5</td></tr></table>";
    for (const overrides of [{}, { periodEvidence: {} }]) {
      const { resolve, document } = fixture(body, overrides);
      const { citations } = resolve();
      const text = document.sections[0]?.text;
      expect(citations.map((c) => c.locator.startOffset)).toEqual([
        text?.indexOf("5", 11),
        text?.lastIndexOf("5"),
      ]);
    }
  });
  it("filters a mixed annotation without extracting a numeric suffix", () => {
    const result = select(
      "<p>" +
        annotation("SYN01") +
        " " +
        annotation("Summer semester") +
        " " +
        annotation("4,50 credits") +
        "</p>",
    );
    expect(result.credits).toEqual({
      raw: "4,50 credits",
      value: "4.50",
      system: "ECTS",
    });
    expect(result.citations).toMatchObject([
      {
        text: "4,50 credits",
        locator: { section: null, startOffset: 0, endOffset: 12 },
      },
    ]);
  });
  it("allows indentation between annotation nodes", () => {
    const body = `<h1>SYN</h1><p>
        ${annotation("SYN01")}
        ${annotation("Summer semester")}
        ${annotation("5 credits")}
      </p>`;
    expect(select(body)).toMatchObject({
      credits: { value: "5" },
      quotes: ["5 credits"],
    });
  });
  it("locates the exact pair after scrubbing a different field", () => {
    const body = `<p>Other: sample@example.invalid</p>${pair("5")}`;
    expect(select(body)).toMatchObject({
      credits: { value: "5" },
      quotes: ["5"],
    });
  });
  it("recognizes both title languages, including direct text and decimal commas", () => {
    const result = select(
      title("7,50 hp") +
        "<p>Fiction, 7.5 högskolepoäng</p><p>Valid From: Jan 18, 2027</p>" +
        details,
      titles,
    );
    expect(result.credits).toEqual({
      value: "7.50",
      system: "hp",
      raw: "7,50 hp",
    });
    expect(result.quotes).toEqual(["7,50 hp", "7.5 högskolepoäng"]);
  });
  it("keeps a split title and a decimal-comma row distinct", () => {
    const body = `${title("7.5")}<p>credits</p>${pair("7,50 hp")}${details}`;
    expect(select(body, titles)).toMatchObject({
      credits: { raw: "7.5\ncredits", value: "7.5", system: "hp" },
      quotes: ["7.5\ncredits", "7,50 hp"],
    });
  });
  it("preserves the label of a single-header table cell", () => {
    const body =
      '<table><tr><td><div class="row_header">Total ECTS points</div><div>4</div></td></tr></table>';
    expect(select(body, rows)).toMatchObject({
      credits: { value: "4" },
      quotes: ["4"],
    });
  });
  it("keeps missing evidence distinct from a doubtful declaration", () => {
    expect(
      select(`${annotation("Summer semester")}<p>Example: 10 ECTS</p>`),
    ).toMatchObject({ credits: null, reason: null, quotes: [] });
    expect(select(pair("NA.") + pair("10"))).toMatchObject({
      credits: null,
      reason: "placeholder",
      quotes: [],
    });
  });
});

describe("independent title evidence", () => {
  const heading = "<h1>Course syllabus</h1>";
  const primary = (line: string) => `<p class="primary-title">${line}</p>`;

  it("does not derive title authority from a heading and marker rule", () => {
    const body = heading + primary("Synthetic Web, 7.5 hp") + details;
    expect(
      select(body, [
        {
          ...single,
          sectionHeadingPattern: /^course syllabus$/i,
          creditMarker: units,
          defaultCreditSystem: "hp",
        },
      ]),
    ).toMatchObject({ credits: null, quotes: [] });
  });
  it.each(["For illustrative purposes, 8 hp", "Synthetic Subject, 7,25 hp"])(
    "requires a separate title anchor for %s",
    (line) => {
      const body = `${heading}<p>${line}</p>`;
      expect(select(body, titles)).toMatchObject({ credits: null, quotes: [] });
      expect(select(body + details, titles)).toMatchObject({
        credits: null,
        quotes: [],
      });
    },
  );
  it("uses a designated header alone and retains the original decimal", () => {
    const body = heading + primary("Synthetic Subject, 7,25 hp");
    const result = select(body, titles);
    expect(result.credits).toEqual({
      value: "7.25",
      system: "hp",
      raw: "7,25 hp",
    });
    expect(result.quotes).toEqual(["7,25 hp"]);
    expect(result.citations[0]?.locator.startOffset).toBe(
      "Synthetic Subject, ".length,
    );
    expect(result.citations[0]?.locator.selector).toBe(
      fixture(body).parsed.querySelectorAll(".primary-title")[0]?.selector,
    );
  });
  it.each(["", "<p>Valid From: Jan 18, 2027</p>"])(
    "keeps a dedicated field even when metadata contains commas: %s",
    (metadata) => {
      const body = heading + metadata + pair("7,50 hp") + details;
      expect(select(body, titles)).toMatchObject({
        credits: { value: "7.50", system: "hp", raw: "7,50 hp" },
        quotes: ["7,50 hp"],
      });
    },
  );
  it("takes the complete suffix after an explicit title containing a comma", () => {
    const body = `${heading}<p>Topics, II, 7,50 / 10 credits</p>
      <h2>Details</h2>${pair("Topics, II", "Course title")}`;
    expect(select(body, titles)).toMatchObject({
      credits: null,
      reason: "credit_range",
      quotes: ["7,50 / 10 credits"],
    });
  });
  it("keeps a continuation within the marked title node", () => {
    const body = heading + primary("Synthetic Subject, 7.5 hp<br>+ 5 hp");
    expect(select(body, titles)).toMatchObject({
      credits: null,
      quotes: ["7.5 hp\n+ 5 hp"],
    });
  });
  it("withholds uncorroborated adjacent text with the same shape as a translation", () => {
    const body = `${title("7.5 hp")}<p>Some example, 8 hp</p>${details}`;
    expect(select(body, titles)).toMatchObject({
      credits: null,
      reason: "unlocatable_evidence",
      quotes: [],
    });
  });
  it("retains a contradiction for the same explicit title", () => {
    const body = `${title("7.5 hp")}<p>Synthetic Web, 8 hp</p>${details}`;
    expect(select(body, titles)).toMatchObject({
      credits: null,
      reason: "conflicting_values",
      quotes: ["7.5 hp", "8 hp"],
    });
  });
  it.each([
    heading + primary("N/A, 7.5 hp"),
    `${heading}<p>N/A, 7.5 hp</p>${pair("N/A", "Course title")}`,
    `${title("7.5 hp")}<h1>Another course</h1>${details}`,
    title("7.5 hp") + details + pair("Different", "Course title"),
    title("7.5 hp") +
      "<h2>Details</h2>" +
      pair("Synthetic Web test@example.invalid", "Course title"),
    `${title("7.5 hp")}<h2>Example</h2>${primary("Synthetic Web, 7.5 hp")}`,
    `${title("7.5 hp")}<h2 class="primary-title">Synthetic Web, 7.5 hp</h2>`,
    `${title("7.5 hp")}<p>Example</p>${primary("Synthetic Web, 7.5 hp")}`,
    `${heading}<p>Introduction</p><p>Synthetic Web, 7.5 hp</p>${details}`,
  ])("cannot borrow a title for %s", (body) => {
    expect(select(body, titles)).toMatchObject({ credits: null, quotes: [] });
  });
  it.each([
    "<p>Background text.</p><p>Other, 9 hp</p>",
    "<p>Example: Other, 9 hp</p>",
    "<p>Valid From: Jan 18, 2027</p><p>Other, 9 hp</p>",
    "<h2>Examples</h2><p>Synthetic Web, 9 hp</p>",
  ])("bounds the bilingual header before %s", (tail) => {
    const body = heading + primary("Synthetic Web, 7,50 credits") + tail;
    const result = select(body, titles);
    expect(result.credits).toEqual({
      value: "7.50",
      system: "hp",
      raw: "7,50 credits",
    });
    expect(result.quotes).toEqual(["7,50 credits"]);
  });
  it("keeps a second conflicting declaration in the marked header", () => {
    const body =
      heading +
      primary("Synthetic Web, 7.5 credits") +
      "<p>Fiction, 10 högskolepoäng</p><p>Other, 9 hp</p>";
    expect(select(body, titles)).toMatchObject({
      credits: null,
      reason: "conflicting_values",
      quotes: ["7.5 credits", "10 högskolepoäng"],
    });
  });
});

describe("complete declarations", () => {
  it.each([
    [pair("5") + pair("3", "ECTS credits"), rules, ["5", "3"]],
    [
      `${section("<p>5 ECTS</p>")}<h2>Summary</h2>${pair("3")}`,
      rules,
      ["5 ECTS", "3"],
    ],
    [pair("5") + section("3 ECTS"), rules, ["5", "3 ECTS"]],
    [section("<p>5 ECTS</p><p>+ 3 ECTS</p>"), rules, ["5 ECTS\n+ 3 ECTS"]],
    [pair("5<br>+ 3 ECTS"), rules, ["5\n+ 3 ECTS"]],
    [
      `${title("7.5")}<p>+ 2 hp</p>${pair("7.5")}${details}`,
      titles,
      ["7.5\n+ 2 hp", "7.5"],
    ],
    [annotation("5 / 6 credits"), rules, ["5 / 6 credits"]],
    [
      annotation("5 credits") + annotation("6 credits"),
      rules,
      ["5 credits", "6 credits"],
    ],
    [
      title("7.5 credits") + pair("10") + details,
      titles,
      ["7.5 credits", "10"],
    ],
    [
      `${title("7.5 credits")}<p>+ 2.5 hp</p>${details}`,
      titles,
      ["7.5 credits\n+ 2.5 hp"],
    ],
    [title("7,5 / 10 credits") + details, titles, ["7,5 / 10 credits"]],
    [title("7.5 credits + 2.5 hp") + details, titles, ["7.5 credits + 2.5 hp"]],
    [
      `${title("7.5 credits")}<p>Synthetic, 10 högskolepoäng</p>${details}`,
      titles,
      ["7.5 credits", "10 högskolepoäng"],
    ],
    [`${marked("7.5")}<div>Credits: 10 hp</div>`, titles, ["7.5", "10 hp"]],
    [pair("7.5 hp") + marked("10"), titles, ["7.5 hp", "10"]],
    [marked("7.5 hp / 10 hp"), titles, ["7.5 hp / 10 hp"]],
    [row("Cfu", "5.00") + row("Cfu", "3.00"), rows, ["5.00", "3.00"]],
    [
      row("Total ECTS points", "4") + row("Total ECTS points", "6"),
      rows,
      ["4", "6"],
    ],
  ] as const)(
    "never quotes just the preferred declaration in %s",
    (body, mapping, quotes) => {
      const result = select(body, mapping);
      expect(result.credits).toBeNull();
      expect(result.reason).toBeTruthy();
      expect(result.quotes).toEqual(quotes);
    },
  );

  it.each([
    "5.0 / 10.0",
    "5.0 + 3.0",
    "5 – 10",
    "5 ECTS or 10 ECTS",
    "5 ECTS / hp",
    "5 hp",
  ])("retains the disputed literal %s", (raw) => {
    expect(select(pair(raw))).toMatchObject({ credits: null, quotes: [raw] });
  });
  it.each([
    ["Credits (CFU / ECTS)", "5.0 / 5.00", "5.0", "CFU"],
    ["Cfu", "3.50 CFU", "3.50", "CFU"],
    ["Number of ECTS credits", "6 ECTS (150 hours)", "6", "ECTS"],
    ["Total ECTS points", "4,25", "4.25", "ECTS"],
  ])("applies the format of %s", (label, raw, value, system) => {
    expect(select(row(label, raw), rows)).toMatchObject({
      credits: { raw, value, system },
      quotes: [raw],
    });
  });
  it.each([
    ["Credits (CFU / ECTS)", "5.0 / 10.0"],
    ["Credits (CFU / ECTS)", "5.0 ECTS"],
    ["Credits (CFU / ECTS)", "5.0 + 3.0"],
    ["Cfu", "5.0 / 5.00"],
    ["Number of ECTS credits", "3 ECTS + 2 ECTS"],
    ["Number of ECTS credits", "150 hours"],
    ["Number of ECTS credits", "4 CFU"],
    ["Total ECTS points", "4 / 6"],
  ])("rejects %s with %s", (label, raw) => {
    expect(select(row(label, raw), rows)).toMatchObject({
      credits: null,
      reason: expect.any(String),
      quotes: [raw],
    });
  });
});

describe("integrity", () => {
  it.each([
    `<p>−<br>${annotation("5 credits")}</p>`,
    `<p>2 × ${annotation("5 credits")}</p>`,
    `<p>2 ÷<br>${annotation("5 credits")}</p>`,
    `<p>2 ·<br>${annotation("5 credits")}</p>`,
    `<p>2<br>${marked("5")}</p>`,
    `<p>2 ECTS<br>${marked("5")}</p>`,
    `<p>${marked("5")}<br>· 2</p>`,
    `<p>2 or<br>${marked("5")}</p>`,
    `<p>${annotation("5 credits")}<br>∼ 8 credits</p>`,
    `<p>${marked("5")}<br>CP</p>`,
    `<p>${marked("5")}<br>LP</p>`,
    `<p>${marked("5")}<br>CATS</p>`,
    `<p>${marked("5")}<br>units</p>`,
    `${pair("5")}<p>credit points</p>`,
    `${pair("5")}<p>× 2</p>`,
    row("Credits", "5") + row("or", "2 ECTS"),
    row("Credits", "5") + row("CP", "2"),
  ])("never asserts a separated operand or drops a unit in %s", (body) => {
    expect(select(body)).toMatchObject({
      credits: null,
      reason: expect.any(String),
    });
  });
  it.each(["+", "or", "×", "CFU"])(
    "does not discard a trailing %s cell in a labelled row",
    (operator) => {
      const body = section(
        `<table><tr><td>Credits</td><td>5</td><td>${operator}</td><td>2 ECTS</td></tr></table>`,
      );
      for (const options of [{}, { periodEvidence: {} }]) {
        expect(fixture(body, options).resolve()).toMatchObject({
          credits: null,
          reason: expect.any(String),
          citations: [],
        });
      }
    },
  );
  it("does not borrow a later example for a selector after a colon", () => {
    for (const prefix of ["Other: ", "Other: test@example.invalid "]) {
      const body = `<p>${prefix}${annotation("5 credits")}<br>+ 2 credits</p>`;
      expect(select(`${body}<h2>Example</h2><p>5 credits</p>`)).toMatchObject({
        credits: null,
        reason: "unlocatable_evidence",
        quotes: [],
      });
    }
  });
  it("does not assign a selector in the heading to an identical body line", () => {
    const body = `<h1>${annotation("5 credits")}</h1><p>5 credits</p>`;
    expect(select(body)).toMatchObject({
      credits: null,
      reason: "unlocatable_evidence",
      quotes: [],
    });
  });
  it("does not drop an earlier expression from the same labelled row", () => {
    const body =
      "<table><tr><td>+</td><td>2 ECTS</td><td>Credits</td><td>5</td></tr></table>";
    for (const options of [{}, { periodEvidence: {} }]) {
      expect(fixture(body, options).resolve()).toMatchObject({
        credits: null,
        reason: "unlocatable_evidence",
        citations: [],
      });
    }
  });
  it("does not reconstruct a lost position from a previously anchored pair", () => {
    const { document, resolve } = fixture(pair("5"), { periodEvidence: {} });
    const value = document.sections[0]?.pairs[0];
    if (!value) throw new Error("Missing synthetic pair");
    delete value.valueOffset;
    expect(resolve()).toMatchObject({
      credits: null,
      reason: "unlocatable_evidence",
      citations: [],
    });
  });
  it("requires a verified offset when prose mimics a pair on either side", () => {
    const example = "<p>Illustration | Credits | 5</p>";
    for (const body of [example + pair("5"), pair("5") + example]) {
      expect(select(body)).toMatchObject({
        credits: null,
        reason: "unlocatable_evidence",
        quotes: [],
      });
    }
    const body = `<p>Other: observer@example.invalid</p>${example}${pair("5")}<p>+ 2 ECTS</p>`;
    const { document, resolve } = fixture(body, { periodEvidence: {} });
    const startOffset = document.sections[0]?.text.indexOf("5\n+ 2 ECTS");
    expect(resolve()).toMatchObject({
      credits: null,
      citations: [{ text: "5\n+ 2 ECTS", locator: { startOffset } }],
    });
  });
  it("counts a labelled and selected value once at its actual position", () => {
    const body = pair(marked("5"));
    for (const options of [{}, { periodEvidence: {} }]) {
      const { document, resolve } = fixture(body, options);
      expect(resolve()).toMatchObject({
        credits: { value: "5" },
        citations: [
          {
            text: "5",
            locator: {
              startOffset: 9,
              selector: document.sections[0]?.pairs[0]?.selector,
            },
          },
        ],
      });
    }
  });
  it("does not cite an unrelated paragraph for an extended selector", () => {
    const { parsed, resolve } = fixture(
      `<p>Summary</p><p>${marked("5")}<br>ECTS</p>`,
    );
    const [, parent] = parsed.querySelectorAll("main > p");
    const result = resolve();
    expect(result).toMatchObject({
      credits: { value: "5" },
      citations: [
        {
          text: "5\nECTS",
          locator: { selector: parent?.selector, startOffset: 8 },
        },
      ],
    });
  });
  it.each([
    `<p>${marked("5")}</p><p>ECTS</p>`,
    `<div>${marked("5")}<p>ECTS</p></div>`,
  ])(
    "does not source a missing unit from a sibling paragraph in %s",
    (body) => {
      expect(select(body)).toMatchObject({
        credits: null,
        reason: "unlocatable_evidence",
        quotes: [],
      });
    },
  );
  it.each([
    `${pair("5 ECTS")}<p><a href="tel:5550100">555 0100</a></p>`,
    `${pair("5 ECTS")}<p>5550100</p>`,
    `${pair("5 ECTS")}<p>+ 5550100</p>`,
    pair("5 ECTS<br>555 0100"),
    section("<p>5 ECTS</p><p>555-0100</p>"),
    pair("555 0100"),
    pair("5 ECTS + 5550100"),
    pair('5 ECTS + <a href="tel:5550100">5550100 ECTS</a>'),
    pair('<a href="tel:5550100">5550100</a>'),
    pair('5 + <a href="tel:5550100">5550100</a>'),
    `${pair("5 ECTS")}<p>555 / 0100</p>`,
  ])("never returns unrelated numeric evidence from %s", (body) => {
    const result = select(body);
    expect(result).toMatchObject({
      credits: null,
      reason: expect.any(String),
      quotes: [],
    });
    expect(JSON.stringify(result)).not.toContain("555");
  });
  it("does not confuse an unrelated link with a labelled value", () => {
    const body = `${pair("5 ECTS")}<h2>Index</h2><a href="/page/5">5</a>`;
    expect(select(body)).toMatchObject({
      credits: { value: "5" },
      quotes: ["5 ECTS"],
    });
  });
  it.each([
    `<p>−${annotation("5 credits")}</p>`,
    `<p>−${annotation("5 credits")}</p><h2>Example</h2><p>5 credits</p>`,
    `<p>5 / ${annotation("6 credits")}</p>`,
    `<p>${marked("5")} + 2</p>`,
  ])(
    "rejects selector boundaries that drop signs or operands in %s",
    (body) => {
      expect(select(body)).toMatchObject({
        credits: null,
        reason: "unlocatable_evidence",
        quotes: [],
      });
    },
  );
  it("honors the DOM interruption flag even if the remaining text is valid", () => {
    const { document, parsed } = fixture(
      pair('5<span class="private">MARK</span>'),
      {
        pii: { sectionSelectors: [".private"] },
      },
    );
    expect(
      resolveHtmlCreditDeclarations(
        document,
        rules,
        { ...parsed, creditEvidenceInterrupted: true },
        isPlaceholder,
      ),
    ).toEqual({
      credits: null,
      reason: "unlocatable_evidence",
      citations: [],
    });
  });
  it("does not reassign an ambiguous selector to the first identical line", () => {
    expect(select(`<p>5 credits</p>${annotation("5 credits")}`)).toMatchObject({
      credits: null,
      reason: "unlocatable_evidence",
      quotes: [],
    });
  });
  it("uses the position of neighboring hits to locate repeated selector text", () => {
    const body = `${annotation("5 credits")}${annotation("5.0 credits")}<h2>Example</h2><p>5 credits</p>`;
    expect(select(body)).toMatchObject({
      credits: { raw: "5 credits", value: "5" },
      quotes: ["5 credits", "5.0 credits"],
    });
  });
  it("does not exclude a numerical continuation just outside the selector", () => {
    const body = `${annotation("5 credits")}${annotation("5.0 credits")}<p>5 credits</p>`;
    expect(select(body)).toMatchObject({
      credits: null,
      reason: "unparseable_credits",
      quotes: ["5 credits", "5.0 credits\n5 credits"],
    });
  });
  it("requires the whole declaration to survive even if a different section agrees", () => {
    const body = `${pair("5")}<h2>Summary</h2>${pair("5<br>test@example.invalid")}`;
    expect(select(body)).toMatchObject({
      credits: null,
      reason: "unlocatable_evidence",
      quotes: [],
    });
  });
  it.each([
    row("Number of ECTS credits", "−4 ECTS"),
    annotation("−5 credits"),
    title("−7.5 hp") + details,
  ])("does not lose the negative sign in %s", (body) => {
    expect(select(body, [...rows, ...rules, ...titles])).toMatchObject({
      credits: null,
      reason: "non_positive_credits",
      quotes: [],
    });
  });
  it.each([
    pair("-7"),
    section("-7 ECTS"),
    annotation("-5 credits"),
    pair("5 /"),
    pair("5 test@example.invalid"),
    marked("5 test@example.invalid"),
    section("5 test@example.invalid"),
  ])("never promotes the cleaned remainder of %s", (body) => {
    const result = select(pair("5") + body);
    expect(result).toMatchObject({
      credits: null,
      reason: "unlocatable_evidence",
      quotes: [],
    });
    expect(JSON.stringify(result)).not.toContain("example.invalid");
  });
  it("withholds the whole set when a locator no longer cites the declaration", () => {
    const { resolve, document } = fixture(pair("5") + pair("3"), {
      periodEvidence: {},
    });
    const second = document.sections[0]?.pairs[1];
    if (!second) throw new Error("Missing synthetic pair");
    second.valueOffset = 0;
    expect(resolve()).toEqual({
      credits: null,
      reason: "unlocatable_evidence",
      citations: [],
    });
  });
  it("does not return an attribute or unstructured text as credit evidence", () => {
    expect(
      select('<span data-field="credits" id="synthetic">5 STAFFMARK</span>'),
    ).toMatchObject({ credits: null, quotes: [] });
  });
});
