import type { Db } from "@ea/db";
import { parse } from "node-html-parser";
import { parse as parseHtml, serialize } from "parse5";
import { describe, expect, it, vi } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { computeFingerprints, sha256Hex } from "../../normalizer.ts";
import { HostRateLimiter } from "../../rate-limiter.ts";
import {
  type CaptureRecord,
  getLatestContentCapture,
  getSourceById,
  type SourceRecord,
} from "../../repository.ts";
import { RobotsCache } from "../../robots.ts";
import {
  parsePolimiManifestoHtml,
  polimiConnector,
  polimiExtractionProfile,
  polimiHtmlNormalizer,
} from "./polimi.ts";

vi.mock("../../repository.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../repository.ts")>()),
  getSourceById: vi.fn(),
  getLatestContentCapture: vi.fn(),
}));

const row = (label: string, value: string) =>
  `<tr><td>${label}</td><td>${value}</td></tr>`;
const course = (value: string) => row("Course", value);
const fourCells = (a: string, b: string, c: string, d: string) =>
  `<tr><td>${a}</td><td>${b}</td><td>${c}</td><td>${d}</td></tr>`;
const contact = "012345 - START<br>Lectu<br>rer(s): STAFFMARK<br>END";
const plans = `<table><tr><th>Programme</th><th>Course</th></tr>
  ${row("Plan A", "045678 - OTHER MODULE")}
  ${row("Plan B", "012345 - OTHER LABEL")}</table>`;
const staff = row("Lecturers: Titolare (Co-titolari)", "STAFFMARK");
const directory =
  '<a href="/RicercaPerDocentiPublic.do?key=PRIVATE">STAFFMARK</a>';

const topics = "<h2>Topics</h2><p>Synthetic models.</p>";
const outcomes = "<h2>Expected learning outcomes</h2><p>Build a model.</p>";

function card(rows: string, body: string, before = "") {
  const html = `<!doctype html><html><body>${before}
    <table class="BoxInfoCard">${rows}
      ${row("Cfu", "5.00")}${row("Teaching language", "English")}
    </table>${body}</body></html>`;
  return {
    bytes: Buffer.from(html),
    contentType: "text/html; charset=utf-8",
    url: "https://fixture.invalid/",
  };
}

function guide(rows: string, after = "", before = "") {
  return card(rows, after + topics + outcomes, before);
}

const mixedCredits = fourCells(
  "Credits (CFU / ECTS)",
  "8.00",
  "Lecturer(s)",
  "STAFFMARK",
);

const table = (body: string) => `<table class="BoxInfoCard">${body}</table>`;
const cell = (text: string) => `<tr><td>${text}</td></tr>`;
const middle = (method: string) => `A lecturer presents Method ${method}.`;
const privateBreak = '<a href="/RicercaPerDocentiPublic.do"><br></a>';
const definition = (body: string) =>
  `<dt>Expected learning outcomes</dt><dd>${body}</dd>`;
const hiddenDefinition = (method: string) =>
  `<dl>${definition(table(cell(middle(method))))}</dl>`;
const outcomeLabel = "Expected learning outcomes";
const titledTable = (body: string) =>
  table(`<tr><td class="TitleInfoCard">Other</td></tr>${body}`);
const inlineOutcome = (value: string) =>
  titledTable(cell(`${outcomeLabel}: ${value}`));

function sectionGuide(heading: string, body: string, extra = "") {
  const control = heading === "Topics" ? outcomes : topics;
  return card(
    course("012345 - FIRST") + staff,
    `${control}<table class="BodyInfoCard"><tr><td class="TitleInfoCard">${heading}</td></tr></table>
     ${body}<h2>Other</h2>${extra}`,
  );
}

describe("FU-09 · section continuity", () => {
  const first = course("012345 - FIRST");
  it("only flags an inline gap between surviving words in supplementary text", async () => {
    const body = (separator: string) =>
      card(
        first,
        `${topics}<h2>Other</h2><p>Start${separator}End</p>${directory}`,
      );
    const intact = body("<br>");
    const result = await extractDocument(intact, {
      ...polimiExtractionProfile,
      includeSectionFragments: true,
    });
    expect(result.qualityReport.needsReview).toBe(false);
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(intact))?.partial,
    ).toBe(false);
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(body(privateBreak)))
        ?.partial,
    ).toBe(true);
  });
  it.each([
    privateBreak,
    '<span class="lecturers"><br/></span>',
    '<span class="lecturers">&nbsp;</span>',
    '<span class="lecturers"> </span>',
    '<span class="lecturers"><wbr></span>',
    '<hr class="lecturers">',
  ])("rejects a citation across a removed separator %s", async (separator) => {
    const body = `<p>Start${separator}End</p>`;
    const input = card(
      first,
      `${topics}<h2>Expected learning outcomes</h2>${body}`,
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields.learningOutcomes).toBeNull();
    expect(result.qualityReport.reasons).toContain(
      "doubtful:learningOutcomes:unlocatable_evidence",
    );
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
    ).toBe(true);
    const supplementary = card(first, `${topics}<h2>Other</h2>${body}`);
    const other = await extractDocument(supplementary, {
      ...polimiExtractionProfile,
      includeSectionFragments: true,
    });
    expect(other.fragments.some((f) => f.locator.section === "Other")).toBe(
      false,
    );
    expect(other.fields.contents).toBe("Synthetic models.");
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(supplementary))
        ?.partial,
    ).toBe(true);
  });

  it.each([
    ["definition", hiddenDefinition("A")],
    ["group", `<dl><div>${definition(table(cell(middle("A"))))}</div></dl>`],
    [
      "group without DD",
      `<dl><div><dt>Expected learning outcomes</dt>${table(cell(middle("A")))}</div></dl>`,
    ],
    [
      "second DD",
      `<dl>${definition("First.")}<dd>${table(cell(middle("A")))}</dd></dl>`,
    ],
    ["removed list", `<dl class="lecturers">${definition("STAFFMARK")}</dl>`],
    [
      "row header",
      table(
        cell(
          `<div class="row_header">Expected learning outcomes</div>${middle("A")}`,
        ),
      ),
    ],
    ["inline", `<p>Expected learning outcomes: ${directory}</p>`],
    ["inline div", `<div>Expected learning outcomes: ${directory}</div>`],
    ["definition break", `<dl>${definition(`Start${privateBreak}End`)}</dl>`],
    [
      "definition word break",
      `<dl>${definition('Start<span class="lecturers"><wbr></span>End')}</dl>`,
    ],
  ])("reports a removed or interrupted outcome in %s", async (_, body) => {
    const input = card(first, body + topics);
    const result = await extractDocument(input, {
      ...polimiExtractionProfile,
      includeSectionFragments: true,
    });
    expect(result.qualityReport.reasons).toContain(
      "doubtful:learningOutcomes:unlocatable_evidence",
    );
    expect(result.fields.learningOutcomes).toBeNull();
    expect(result.fields.contents).toBe("Synthetic models.");
    expect(result.fragments.some((f) => f.field === "learningOutcomes")).toBe(
      false,
    );
    const projection = await polimiHtmlNormalizer.normalizeForCapture?.(input);
    expect(projection?.partial).toBe(true);
    expect(JSON.stringify([result, projection])).not.toMatch(
      /STAFFMARK|PRIVATE|Method A/,
    );
  });

  it.each([
    "<ul><li>Expected learning outcomes: Intact.</li></ul>",
    "<div><p>Expected learning outcomes: Intact.</p></div>",
    "<dl><dt>Lecturer(s)</dt><dd>STAFFMARK</dd><dt>Expected learning outcomes</dt><dd>Intact.</dd></dl>",
  ])("locates an intact labelled value in %s", async (body) => {
    const input = card(first + staff, body + topics);
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields.learningOutcomes).toBe("Intact.");
    expect(result.qualityReport.needsReview).toBe(false);
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
    ).toBe(false);
    expect(JSON.stringify(result)).not.toContain("STAFFMARK");
  });

  it.each([
    `<dl>${definition("Start<br>End")}</dl>`,
    `<dl><div>${definition("Start<br>End")}</div></dl>`,
    "<dl><div><dt>Expected learning outcomes</dt><p>Start<br>End</p></div></dl>",
    '<h2>Expected learning outcomes</h2><p>Start<a href="/public"><br></a>End</p>',
  ])("retains intact outcomes next to staff in %s", async (body) => {
    const input = card(first + staff, body + topics);
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields.learningOutcomes).toBe("Start\nEnd");
    expect(result.qualityReport.needsReview).toBe(false);
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
    ).toBe(false);
  });

  for (const [heading, field, other] of [
    ["Topics", "contents", "learningOutcomes"],
    ["Expected learning outcomes", "learningOutcomes", "contents"],
  ] as const) {
    const separate = (text: string) => table(cell(text));
    const parts = (text: string) => ["Start.", text, "End."];
    it.each([
      ["three tables", parts(middle("A")).map(separate).join("")],
      ["whole table", table(parts(middle("A")).map(cell).join(""))],
      ["one row", table(cell("Start.") + staff + cell("End."))],
      ["first", `${separate(middle("A"))}<p>End.</p>`],
      ["last", `<p>Start.</p>${separate(middle("A"))}`],
      ["plan between paragraphs", `<p>Start.</p>${plans}<p>End.</p>`],
      ["selector", `<p>Start.${directory}End.</p>`],
      ["break", `<p>Start${privateBreak}End</p>`],
      ["text", "<p>Start. hidden@example.invalid End.</p>"],
    ])(
      `withholds interrupted ${heading} (%s) even with a fallback`,
      async (_, body) => {
        const input = sectionGuide(
          heading,
          body,
          table(row(heading, "Fallback.")),
        );
        const result = await extractDocument(input, {
          ...polimiExtractionProfile,
          includeSectionFragments: true,
        });
        expect(result.fields[field]).toBeNull();
        expect(result.fields[other]).toBe(
          heading === "Topics" ? "Build a model." : "Synthetic models.",
        );
        expect(result.fields).toMatchObject({
          title: "FIRST",
          code: "012345",
          credits: { value: "5.00", system: "CFU" },
        });
        expect(result.qualityReport.needsReview).toBe(true);
        expect(result.qualityReport.reasons).toContain(
          `doubtful:${field}:unlocatable_evidence`,
        );
        expect(
          result.fragments.some(
            (f) => f.field === field || f.locator.section === heading,
          ),
        ).toBe(false);
        const projection =
          await polimiHtmlNormalizer.normalizeForCapture?.(input);
        expect(projection?.partial).toBe(true);
        expect(JSON.stringify([result, projection])).not.toMatch(
          /STAFFMARK|PRIVATE|hidden@|Method A/,
        );
      },
    );

    it(`keeps intact ${heading} across tables after a header with staff`, async () => {
      const lines = parts("Clean.");
      const input = sectionGuide(heading, lines.map(separate).join("") + plans);
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields[field]).toBe(lines.join("\n"));
      expect(result.fragments.find((f) => f.field === field)?.text).toBe(
        lines.join("\n"),
      );
      expect(result.qualityReport.needsReview).toBe(false);
      expect(
        (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
      ).toBe(false);
    });
  }

  it("checks both fields when an entire heading disappears between two blocks", async () => {
    const input = card(
      course("012345 - FIRST"),
      `${topics}<h2 class="lecturers">Expected learning outcomes</h2><p>Build a model.</p>`,
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields.contents).toBeNull();
    expect(result.fields.learningOutcomes).toBeNull();
    expect(result.qualityReport.reasons).toEqual(
      expect.arrayContaining([
        "doubtful:contents:unlocatable_evidence",
        "doubtful:learningOutcomes:unlocatable_evidence",
      ]),
    );
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
    ).toBe(true);
  });

  it("does not promote a joined value through another field's label rule", async () => {
    const input = sectionGuide(
      "Topics",
      table(row("Period", `Start.${directory}End.`)),
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields.period).toBeNull();
    expect(result.fields.contents).toBeNull();
    expect(result.fragments.some((f) => f.text.includes("Start."))).toBe(false);
  });

  it("reports a labelled outcome lost with a private row", async () => {
    const input = card(
      course("012345 - FIRST"),
      table(row("Expected learning outcomes", middle("A"))) + topics,
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields.contents).toBe("Synthetic models.");
    expect(result.fields.code).toBe("012345");
    expect(result.qualityReport.reasons).toContain(
      "doubtful:learningOutcomes:unlocatable_evidence",
    );
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
    ).toBe(true);
  });

  it("preserves an intact labelled row beside header staff, but rejects a cut inside its value", async () => {
    for (const cut of [false, true]) {
      const input = card(
        course("012345 - FIRST") +
          staff +
          row("Topics", `Start.${cut ? directory : ""}End.`),
        outcomes,
      );
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields.contents).toBe(cut ? null : "Start.End.");
      expect(result.qualityReport.needsReview).toBe(cut);
      expect(
        (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
      ).toBe(cut);
    }
  });
});

describe("FU-09 · the same label paths before and after redaction", () => {
  const first = course("012345 - FIRST");
  const fallback = table(row(outcomeLabel, "Fallback."));
  const layouts: [string, (value: string) => string][] = [
    ["TitleInfoCard", inlineOutcome],
    [
      "TitleInfoCard in the same row",
      (value) =>
        table(
          `<tr><td class="TitleInfoCard">Other</td><td>${outcomeLabel}: ${value}</td></tr>`,
        ),
    ],
    [
      "TitleInfoCard with wrapped lines",
      (value) => titledTable(cell(`<p><b>${outcomeLabel}</b>: ${value}</p>`)),
    ],
    [
      "loose text beside a heading",
      (value) => `<div><h2>Other</h2>${outcomeLabel}: ${value}</div>`,
    ],
    [
      "inline block",
      (value) => `<section><p>${outcomeLabel}: ${value}</p></section>`,
    ],
    ["definition", (value) => `<dl>${definition(value)}</dl>`],
    [
      "group without DD",
      (value) => `<dl><div><dt>${outcomeLabel}</dt>${value}</div></dl>`,
    ],
    ["unlabelled DD", (value) => `<dl><dd>${outcomeLabel}: ${value}</dd></dl>`],
    ["ordinary pair", (value) => table(row(outcomeLabel, value))],
    [
      "second pair",
      (value) => table(fourCells("Other", "Value", outcomeLabel, value)),
    ],
    [
      "single cell",
      (value) =>
        table(cell(`<div class="row_header">${outcomeLabel}</div>${value}`)),
    ],
  ];
  it.each(["Topics", "Goals"])(
    "checks the inline %s label independently of intact outcomes",
    async (label) => {
      const render = (value: string) => titledTable(cell(`${label}: ${value}`));
      const intact = card(first, render("Clean.") + outcomes);
      const control = await extractDocument(intact, polimiExtractionProfile);
      expect(control.fields.contents).toBe("Clean.");
      expect(control.qualityReport.needsReview).toBe(false);
      const input = card(
        first,
        render(middle("B")) + table(row(label, "Fallback.")) + outcomes,
      );
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields.contents).toBeNull();
      expect(result.fields.learningOutcomes).toBe("Build a model.");
      expect(result.qualityReport.reasons).toContain(
        "doubtful:contents:unlocatable_evidence",
      );
      expect(
        (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
      ).toBe(true);
    },
  );

  it("keeps plan rows out of both label passes even beside a custom heading", async () => {
    const plan = titledTable(
      row("Programme", "Course") + cell(`${outcomeLabel}: Plan only.`),
    );
    const input = card(first + staff, plan + topics);
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields.contents).toBe("Synthetic models.");
    expect(result.fields.learningOutcomes).toBeNull();
    expect(result.qualityReport.needsReview).toBe(false);
    expect(JSON.stringify(result)).not.toContain("Plan only.");
    const projection = await polimiHtmlNormalizer.normalizeForCapture?.(input);
    expect(projection?.text).toContain("Plan only.");
    expect(projection?.partial).toBe(false);
  });

  it.each(layouts)(
    "checks %s without losing clean labels or promoting an alternative",
    async (_, layout) => {
      const intact = card(first + staff, layout("Methods.") + topics);
      const control = await extractDocument(intact, polimiExtractionProfile);
      expect(control.fields.learningOutcomes).toBe("Methods.");
      const citation = control.fragments.find(
        (f) => f.field === "learningOutcomes",
      );
      expect(citation?.text).toBe("Methods.");
      expect(citation?.locator.selector).toBeTruthy();
      expect(control.qualityReport.needsReview).toBe(false);
      expect(
        (await polimiHtmlNormalizer.normalizeForCapture?.(intact))?.partial,
      ).toBe(false);
      // The role filter applies to table rows. In other layouts exercise the
      // selector removal path, without changing what the privacy filters accept.
      const raw = layout(middle("A"));
      const hidden = raw.startsWith("<table")
        ? raw
        : `<div class="lecturers">${raw}</div>`;
      for (const extra of ["", fallback]) {
        const input = card(first, hidden + extra + topics);
        const result = await extractDocument(input, {
          ...polimiExtractionProfile,
          includeSectionFragments: true,
        });
        expect(result.fields).toMatchObject({
          code: "012345",
          title: "FIRST",
          credits: { value: "5.00", system: "CFU" },
          contents: "Synthetic models.",
          learningOutcomes: null,
        });
        expect(result.qualityReport.reasons).toContain(
          "doubtful:learningOutcomes:unlocatable_evidence",
        );
        expect(result.qualityReport.needsReview).toBe(true);
        expect(
          result.fragments.some((f) => f.field === "learningOutcomes"),
        ).toBe(false);
        const projected =
          await polimiHtmlNormalizer.normalizeForCapture?.(input);
        expect(projected?.partial).toBe(true);
        expect(JSON.stringify([result, projected])).not.toContain("Method A");
      }
    },
  );
});

describe("FU-09 · literal marginal punctuation in clean sections", () => {
  const first = course("012345 - FIRST");
  const bulletLines = ["- Ejemplo uno", "Otra cosa;", "Una tercera,"];
  const expectedBullets = bulletLines.join("\n");
  const brBody = bulletLines.join("<br>");
  const listBody = `<ul>${bulletLines.map((line) => `<li>${line}</li>`).join("")}</ul>`;
  const paragraphBody = bulletLines.map((line) => `<p>${line}</p>`).join("");

  const separateTitleCard = (heading: string, content: string) =>
    `<table class="BodyInfoCard"><tr><td class="TitleInfoCard">${heading}</td></tr></table>${table(cell(content))}`;
  const sameTableTitleCard = (heading: string, content: string) =>
    table(`<tr><td class="TitleInfoCard">${heading}</td></tr>${cell(content)}`);
  const headingBlock = (heading: string, content: string) =>
    `<h2>${heading}</h2>${content}`;

  for (const [heading, field, control] of [
    ["Topics", "contents", outcomes],
    ["Expected learning outcomes", "learningOutcomes", topics],
  ] as const) {
    it.each([
      ["TitleInfoCard + br cell", separateTitleCard(heading, brBody)],
      [
        "same-table TitleInfoCard + br cell",
        sameTableTitleCard(heading, brBody),
      ],
      ["TitleInfoCard + ul inside cell", separateTitleCard(heading, listBody)],
      [
        "TitleInfoCard + p inside cell",
        separateTitleCard(heading, paragraphBody),
      ],
      ["h2 + p with br", headingBlock(heading, `<p>${brBody}</p>`)],
      ["h2 + ul list", headingBlock(heading, listBody)],
      ["h2 + paragraphs", headingBlock(heading, paragraphBody)],
    ])(
      `preserves literal punctuation in clean ${heading} (%s)`,
      async (_, body) => {
        const input = card(first + staff, control + body);
        const result = await extractDocument(input, {
          ...polimiExtractionProfile,
          includeSectionFragments: true,
        });
        expect(result.fields[field]).toBe(expectedBullets);
        expect(result.qualityReport.needsReview).toBe(false);
        expect(result.qualityReport.reasons).toEqual([]);
        const fragment = result.fragments.find((f) => f.field === field);
        expect(fragment?.text).toBe(expectedBullets);
        const section = result.document.sections.find(
          (s) => s.heading === heading,
        );
        expect(
          section?.text.slice(
            fragment?.locator.startOffset,
            fragment?.locator.endOffset,
          ),
        ).toBe(expectedBullets);
        const projection =
          await polimiHtmlNormalizer.normalizeForCapture?.(input);
        expect(projection?.partial).toBe(false);
        expect(projection?.text).toContain(expectedBullets);
        expect(JSON.stringify([result, projection])).not.toContain("STAFFMARK");
      },
    );

    it.each([
      [
        "DOM directory link",
        separateTitleCard(
          heading,
          `- Ejemplo uno${directory}<br>Otra cosa;<br>Una tercera,`,
        ),
      ],
      [
        "removed br separator",
        separateTitleCard(
          heading,
          `- Ejemplo uno${privateBreak}Otra cosa;<br>Una tercera,`,
        ),
      ],
      [
        "staff row inside card",
        table(
          `<tr><td class="TitleInfoCard">${heading}</td></tr>${cell("- Ejemplo uno")}${staff}${cell("Otra cosa;<br>Una tercera,")}`,
        ),
      ],
      [
        "teaching sentence row inside card",
        table(
          `<tr><td class="TitleInfoCard">${heading}</td></tr>${cell("- Ejemplo uno")}${cell(middle("A"))}${cell("Otra cosa;<br>Una tercera,")}`,
        ),
      ],
      [
        "email line in paragraph",
        `<h2>${heading}</h2><p>- Ejemplo uno<br>hidden@example.invalid<br>Una tercera,</p>`,
      ],
      [
        "inline email in bullet",
        `<h2>${heading}</h2><p>- Ejemplo uno hidden@example.invalid;<br>Una tercera,</p>`,
      ],
      [
        "phone in paragraph",
        `<h2>${heading}</h2><p>- Ejemplo uno<br>Tel: +34 91 555 12 34;<br>Una tercera,</p>`,
      ],
      [
        "plain personal URL in paragraph",
        `<h2>${heading}</h2><p>- Ejemplo uno<br>See /RicercaPerDocentiPublic.do?key=PRIVATE;<br>Una tercera,</p>`,
      ],
      [
        "inline staff line in paragraph",
        `<h2>${heading}</h2><p>- Ejemplo uno<br>Lecturer(s): STAFFMARK<br>Una tercera,</p>`,
      ],
    ])(
      `still withholds ${heading} with marginal punctuation when cut by %s`,
      async (_, body) => {
        const input = card(first + staff, control + body);
        const result = await extractDocument(input, {
          ...polimiExtractionProfile,
          includeSectionFragments: true,
        });
        expect(result.fields[field]).toBeNull();
        expect(result.qualityReport.needsReview).toBe(true);
        expect(result.qualityReport.reasons).toContain(
          `doubtful:${field}:unlocatable_evidence`,
        );
        expect(
          result.fragments.some(
            (f) => f.field === field || f.locator.section === heading,
          ),
        ).toBe(false);
        const projection =
          await polimiHtmlNormalizer.normalizeForCapture?.(input);
        expect(projection?.partial).toBe(true);
        expect(JSON.stringify([result, projection])).not.toMatch(
          /STAFFMARK|PRIVATE|hidden@|555 12 34|Method A/,
        );
      },
    );
  }

  it("keeps both Goals and bulleted Topics without truncating contents", async () => {
    const input = card(
      first + staff,
      `${separateTitleCard("Goals", "Core goals.")}${separateTitleCard("Topics", brBody)}${separateTitleCard("Expected learning outcomes", brBody)}`,
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.fields.contents).toBe(`Core goals.\n\n${expectedBullets}`);
    expect(result.fields.learningOutcomes).toBe(expectedBullets);
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
    ).toBe(false);
  });

  it("preserves clean technical brackets and dividers inside intact sections", async () => {
    const technical = [
      "- Functions f() and arrays a[];",
      "---",
      "Complexity /",
    ];
    const expected = technical.join("\n");
    const input = card(
      first + staff,
      `${outcomes}${separateTitleCard("Topics", technical.join("<br>"))}`,
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.fields.contents).toBe(expected);
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
    ).toBe(false);
  });

  it.each([
    [
      "table row pair",
      table(row("Expected learning outcomes", brBody)),
      expectedBullets,
    ],
    ["definition list pair", `<dl>${definition(brBody)}</dl>`, expectedBullets],
    [
      "inline label inside TitleInfoCard table",
      inlineOutcome("- Ejemplo uno;"),
      "- Ejemplo uno;",
    ],
  ])(
    "preserves clean marginal punctuation in labelled %s and rejects PII cuts",
    async (_, intactBody, expected) => {
      const intact = card(first + staff, intactBody + topics);
      const clean = await extractDocument(intact, polimiExtractionProfile);
      expect(clean.qualityReport.needsReview).toBe(false);
      expect(clean.fields.learningOutcomes).toBe(expected);
      expect(
        clean.fragments.find((f) => f.field === "learningOutcomes")?.text,
      ).toBe(expected);
      expect(
        (await polimiHtmlNormalizer.normalizeForCapture?.(intact))?.partial,
      ).toBe(false);

      const cutHtml = intactBody.replace(
        "- Ejemplo uno",
        "- Ejemplo uno hidden@example.invalid",
      );
      const cut = await extractDocument(
        card(first + staff, cutHtml + topics),
        polimiExtractionProfile,
      );
      expect(cut.qualityReport.needsReview).toBe(true);
      expect(cut.qualityReport.reasons).toContain(
        "doubtful:learningOutcomes:unlocatable_evidence",
      );
      expect(cut.fields.learningOutcomes).toBeNull();
      expect(JSON.stringify(cut)).not.toContain("hidden@");
      expect(
        (
          await polimiHtmlNormalizer.normalizeForCapture?.(
            card(first + staff, cutHtml + topics),
          )
        )?.partial,
      ).toBe(true);
    },
  );

  it("preserves clean bulleted Topics inside the metadata table beside staff", async () => {
    const input = card(first + staff + row("Topics", brBody), outcomes);
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.fields.contents).toBe(expectedBullets);
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
    ).toBe(false);
  });

  it("keeps 1.2.0 multiline title coverage and identity guards untouched alongside bulleted sections", async () => {
    const enDashTitle = card(
      staff + course("012345 - ALGORITHMS –<br>MODULE A"),
      separateTitleCard("Topics", brBody) +
        separateTitleCard("Expected learning outcomes", brBody),
    );
    const enDashResult = await extractDocument(
      enDashTitle,
      polimiExtractionProfile,
    );
    expect(enDashResult.qualityReport.needsReview).toBe(false);
    expect(enDashResult.fields).toMatchObject({
      code: "012345",
      title: "ALGORITHMS – MODULE A",
      credits: { value: "5.00", system: "CFU" },
      contents: expectedBullets,
      learningOutcomes: expectedBullets,
    });
    expect(enDashResult.fragments.find((f) => f.field === "title")?.text).toBe(
      "ALGORITHMS –\nMODULE A",
    );
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(enDashTitle))?.partial,
    ).toBe(false);

    const separateTitle = card(
      staff +
        row("ID Code", "012345") +
        row("Course Title", "DISTRIBUTED<br>SYSTEMS"),
      separateTitleCard("Topics", brBody) +
        separateTitleCard("Expected learning outcomes", brBody),
    );
    const separateResult = await extractDocument(
      separateTitle,
      polimiExtractionProfile,
    );
    expect(separateResult.qualityReport.needsReview).toBe(false);
    expect(separateResult.fields).toMatchObject({
      code: "012345",
      title: "DISTRIBUTED\nSYSTEMS",
      contents: expectedBullets,
      learningOutcomes: expectedBullets,
    });
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(separateTitle))
        ?.partial,
    ).toBe(false);

    for (const rows of [
      row("ID Code", "012345") + row("Course Title", "PART-<br>IAL"),
      row("ID Code", "012345") +
        row(
          "Course Title",
          'FIRST<br><span class="lecturers">STAFFMARK</span>',
        ),
      course("012345 - FIRST<br>Lecturer(s): STAFFMARK"),
    ]) {
      const input = card(
        rows,
        separateTitleCard("Topics", brBody) +
          separateTitleCard("Expected learning outcomes", brBody),
      );
      const cut = await extractDocument(input, polimiExtractionProfile);
      expect(cut.qualityReport.needsReview).toBe(true);
      expect(cut.fields.title).toBeNull();
      expect(cut.fragments.some((f) => f.field === "title")).toBe(false);
      expect(JSON.stringify(cut)).not.toContain("STAFFMARK");
      expect(
        (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
      ).toBe(true);
    }
  });

  it("preserves clean marginal punctuation in headings but rejects PII in headings", async () => {
    const intact = card(
      first + staff,
      `${topics}${separateTitleCard("Expected learning outcomes -", brBody)}`,
    );
    const clean = await extractDocument(intact, polimiExtractionProfile);
    expect(clean.qualityReport.needsReview).toBe(false);
    expect(clean.fields.learningOutcomes).toBe(expectedBullets);
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(intact))?.partial,
    ).toBe(false);

    const cut = card(
      first + staff,
      `${topics}<h2>Expected learning outcomes hidden@example.invalid</h2><p>${brBody}</p>`,
    );
    const redacted = await extractDocument(cut, polimiExtractionProfile);
    expect(redacted.qualityReport.needsReview).toBe(true);
    expect(redacted.qualityReport.reasons).toContain(
      "doubtful:learningOutcomes:unlocatable_evidence",
    );
    expect(redacted.fields.learningOutcomes).toBeNull();
    expect(JSON.stringify(redacted)).not.toContain("hidden@");
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(cut))?.partial,
    ).toBe(true);
  });

  it("keeps non-FU-09 profiles on their existing tidyAfterScrub behavior", async () => {
    const otherProfile = {
      profileId: "synthetic-other-html",
      version: "1.0.0",
      format: "html" as const,
      fields: {
        contents: [{ sectionHeadingPattern: /^topics$/i }],
      },
    };
    const input = {
      bytes: Buffer.from(
        `<!doctype html><html><body><h2>Topics</h2><p>${brBody}</p></body></html>`,
      ),
      contentType: "text/html; charset=utf-8",
    };
    const result = await extractDocument(input, otherProfile);
    expect(result.fields.contents).toBe("Ejemplo uno\nOtra cosa\nUna tercera");
  });
});

describe("FU-09 · equal sanitized fingerprints", () => {
  const first = course("012345 - FIRST");
  const other = course("045678 - SECOND<br>Lecturer(s) STAFFMARK");
  const clean = guide(first);
  const mixed = guide(first + other);
  const credits = guide(first + mixedCredits);
  const continuous = sectionGuide("Topics", "<p>Start.</p><p>End.</p>");
  const cut = (method: string) =>
    sectionGuide(
      "Topics",
      `<p>Start.</p>${table(cell(middle(method)))}<p>End.</p>`,
    );
  const cutA = cut("A");
  const cutB = cut("B");
  const flat = card(
    first,
    `${topics}<h2>Expected learning outcomes</h2><p>StartEnd</p>`,
  );
  const joined = card(
    first,
    `${topics}<h2>Expected learning outcomes</h2><p>Start${privateBreak}End</p>`,
  );
  const hiddenA = card(first, hiddenDefinition("A") + topics);
  const hiddenB = card(first, hiddenDefinition("B") + topics);
  const bare = card(first, topics);
  const titledA = card(first, inlineOutcome(middle("A")) + topics);
  const titledB = card(first, inlineOutcome(middle("B")) + topics);
  const bulletedClean = sectionGuide(
    "Topics",
    "<p>- Ejemplo uno<br>Otra cosa;<br>Una tercera,</p>",
  );
  const bulletedEmailCut = sectionGuide(
    "Topics",
    "<p>- Ejemplo uno<br>hidden@example.invalid<br>Otra cosa;<br>Una tercera,</p>",
  );

  it.each([
    ["second code added", clean, mixed, "failed"],
    ["second code removed", mixed, clean, "failed"],
    ["credits concealed", clean, credits, "failed"],
    ["credits restored", credits, clean, "failed"],
    ["two ambiguous originals", mixed, credits, "failed"],
    ["block removed", continuous, cutA, "failed"],
    ["block restored", cutA, continuous, "failed"],
    ["hidden block changed", cutA, cutB, "failed"],
    ["separator removed", flat, joined, "failed"],
    ["separator restored", joined, flat, "failed"],
    ["hidden definition changed", hiddenA, hiddenB, "failed"],
    ["titled table removed", titledA, bare, "failed"],
    ["titled table restored", bare, titledA, "failed"],
    ["hidden inline outcome changed", titledA, titledB, "failed"],
    ["bulleted email cut added", bulletedClean, bulletedEmailCut, "failed"],
    ["bulleted email cut removed", bulletedEmailCut, bulletedClean, "failed"],
    [
      "bulleted print date only",
      sectionGuide(
        "Topics",
        "<p>- Ejemplo uno<br>Otra cosa;<br>Una tercera,</p>",
        "<p>Print date: 01/01/2026</p>",
      ),
      sectionGuide(
        "Topics",
        "<p>- Ejemplo uno<br>Otra cosa;<br>Una tercera,</p>",
        "<p>Print date: 02/01/2026</p>",
      ),
      "unchanged",
    ],
    [
      "print date only",
      guide(first + staff, "<p>Print date: 01/01/2026</p>"),
      guide(first + staff, "<p>Print date: 02/01/2026</p>"),
      "unchanged",
    ],
  ] as const)(
    "checks both sides of the comparison for %s",
    async (_, previous, next, outcome) => {
      const src = {
        id: "synthetic-source",
        url: next.url,
        status: "active",
        tdmReservation: "unknown",
        minIntervalSeconds: 5,
      } as SourceRecord;
      vi.mocked(getSourceById).mockResolvedValue(src);
      const prior = await computeFingerprints(previous, polimiHtmlNormalizer);
      const current = await computeFingerprints(next, polimiHtmlNormalizer);
      expect(current.fileSha256).not.toBe(prior.fileSha256);
      expect(current.normalizedTextSha256).toBe(prior.normalizedTextSha256);
      vi.mocked(getLatestContentCapture).mockResolvedValue({
        ...prior,
        id: "previous",
        fileKey: "captures/previous",
      } as CaptureRecord);
      const attempt = vi.fn();
      const result = await polimiConnector.fetch(src, {
        db: {
          insert: () => ({ values: attempt }),
          update: () => ({ set: () => ({ where: vi.fn() }) }),
        } as unknown as Db,
        files: { put: vi.fn(), get: vi.fn(), exists: vi.fn() },
        lookupAddresses: async () => ["93.184.216.34"],
        robotsCache: new RobotsCache(),
        rateLimiter: new HostRateLimiter({ sleep: async () => {} }),
        fetchFn: async (url) =>
          String(url).endsWith("/robots.txt")
            ? new Response(null, { status: 404 })
            : new Response(next.bytes.toString(), {
                headers: { "content-type": next.contentType },
              }),
      });
      expect(result).toMatchObject({
        outcome,
        storedNewCapture: false,
        captureId: outcome === "failed" ? null : "previous",
      });
      if (outcome === "failed")
        expect(attempt).toHaveBeenCalledWith(
          expect.objectContaining({ errorCode: "GUIDE_TEXT_INDETERMINATE" }),
        );
      for (const [input, fingerprint] of [
        [previous, prior],
        [next, current],
      ] as const) {
        const projection = await polimiHtmlNormalizer.normalize(input);
        expect(projection).not.toMatch(/STAFFMARK|045678|8\.00/);
        expect(fingerprint.normalizedTextSha256).toBe(
          sha256Hex(projection ?? ""),
        );
        expect(fingerprint.normalizerVersion).toBe(
          polimiHtmlNormalizer.version +
            ([
              mixed,
              credits,
              cutA,
              cutB,
              joined,
              hiddenA,
              hiddenB,
              titledA,
              titledB,
              bulletedEmailCut,
            ].includes(input)
              ? "+partial"
              : ""),
        );
      }
    },
  );
});

describe("FU-09 · course title evidence", () => {
  for (const [kind, separator] of [
    ["BR", "<br>"],
    ["LF", "\n"],
    ["CRLF", "\r\n"],
  ] as const) {
    it.each([false, true])(
      `cites the whole ${kind} title with a literal range and the original row (plans %s)`,
      async (withPlans) => {
        const input = guide(
          staff + course(`012345 - SYNTHETIC${separator}MODELS`),
          withPlans ? plans : "",
          `<h1>Generic page</h1><table class="lecturers">${staff}</table>`,
        );
        const result = await extractDocument(input, polimiExtractionProfile);
        expect(result.fields).toMatchObject({
          code: "012345",
          title: "SYNTHETIC MODELS",
          credits: { value: "5.00", system: "CFU" },
          languages: ["English"],
          contents: "Synthetic models.",
          learningOutcomes: "Build a model.",
        });
        expect(result.qualityReport.needsReview).toBe(false);
        const fingerprint = await computeFingerprints(
          input,
          polimiHtmlNormalizer,
        );
        expect(fingerprint.normalizerVersion).toBe(
          polimiHtmlNormalizer.version,
        );
        const dom = parse(serialize(parseHtml(input.bytes.toString())));
        const section = result.document.sections.find((s) =>
          s.pairs.some((p) => p.label === "Course"),
        );
        const citations = result.fragments.filter(
          (f) => f.field === "code" || f.field === "title",
        );
        expect(citations.map((f) => f.text)).toEqual([
          "012345",
          "SYNTHETIC\nMODELS",
        ]);
        for (const { locator, text } of citations) {
          expect(
            section?.text.slice(locator.startOffset, locator.endOffset),
          ).toBe(text);
          const hits = dom.querySelectorAll(locator.selector ?? "missing");
          expect(hits).toHaveLength(1);
          expect(hits[0]?.querySelector("td")?.text).toBe("Course");
        }
        expect(JSON.stringify(result)).not.toContain("STAFFMARK");
      },
    );
  }

  it.each([
    course("012345 - FIRST<br>045678 - SECOND"),
    course("012345 - FIRST<br>045<br>678 - SECOND"),
    course("012345 - FIRST") +
      row(
        "Other",
        '<span class="course-code">045<br>678</span> Lecturer(s) STAFFMARK',
      ),
    course("012345 - FIRST") +
      fourCells("Course", "045678 - SECOND", "Programme", "SAMPLE"),
    course("012345 - FIRST") +
      "<tr><td>Course</td><td>045678 - SECOND</td><td>Programme</td></tr>",
    course("012345 - FIRST<br>045 <br>678 - SECOND"),
    course("012345 - FIRST\r\n04\r\n56\r\n78 - SECOND"),
    course("012345 - FIRST") +
      course("045678 - SECOND<br>Lecturer(s) STAFFMARK"),
    course("012345 - FIRST") +
      fourCells(
        "Period",
        "First",
        "Course",
        "045678 - SECOND<br>Lecturer(s) STAFFMARK",
      ),
    course("012345 - FIRST") +
      course("045<br>678 - SECOND<br>Lecturer(s) STAFFMARK"),
    course(
      '012345 - START<br>OTHER <span class="course-code">045678</span> END',
    ),
    course('012345 - START<br>OTHER <span data-field="code">045678</span> END'),
    course("012345 - FIRST") + row("ID Code", "045678"),
    course("012345 - FIRST<br>045678<br>SECOND"),
    course("012345 - FIRST<br>OTHER 045678 SECOND"),
    course("012345 - 012345"),
    row("ID Code", "012345 / 045678") + row("Course Title", "FIRST"),
    course("012345 - FIRST<br>045678 - SECOND<br>Lecturer(s): STAFFMARK"),
    row("ID Code", "012345<br>045678") + row("Course Title", "FIRST"),
    row("ID Code", "012345<br>045<br>678") + row("Course Title", "FIRST"),
    row("ID Code", "012345") +
      row("ID Code", "04567<br>8<br>Lecturer(s) STAFFMARK"),
    row("ID Code", "012345") +
      row("ID Code", "01234<br>5<br>Lecturer(s) STAFFMARK") +
      course("045678 - SECOND"),
    course(`012345 - FIRST<br>045678 - SECOND ${directory}`),
    course("012345 - FIRST") + course("045678 - SECOND"),
  ])("blocks mixed course evidence in %s", async (rows) => {
    const result = await extractDocument(guide(rows), polimiExtractionProfile);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:code:multiple_course_codes",
    );
    expect(result.fragments).toEqual([]);
    expect(result.fields.code).toBeNull();
    expect(result.fields.title).toBeNull();
    expect(JSON.stringify(result)).not.toContain("STAFFMARK");
    const projection = await polimiHtmlNormalizer.normalize(guide(rows));
    expect(projection).not.toContain("STAFFMARK");
  });

  it.each([
    mixedCredits,
    fourCells("Lectu<br>rer(s)", "STAFFMARK", "Credits (CFU / ECTS)", "8.00"),
    row("Credits (CFU / ECTS)", '8.00<span class="lecturers">STAFFMARK</span>'),
  ])(
    "withholds credits when redaction changes a candidate in %s",
    async (entry) => {
      const input = guide(course("012345 - FIRST") + entry);
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:credits:conflicting_values",
      );
      expect(result.fields.credits).toBeNull();
      expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
      expect(JSON.stringify(result)).not.toContain("STAFFMARK");
      const fingerprint = await computeFingerprints(
        input,
        polimiHtmlNormalizer,
      );
      expect(fingerprint.normalizerVersion).toBe(
        `${polimiHtmlNormalizer.version}+partial`,
      );
    },
  );

  it.each([
    row("Group", "Lecturer(s)") + row("A", "STAFFMARK"),
    row("Group", "Lectu<br>rer(s)") + row("A", "STAFFMARK"),
    row("Group", 'Lectu<span class="lecturers">removed</span>rer(s)') +
      row("A", "STAFFMARK"),
    row("Group", "Lecturer(s) in charge") + row("A", "STAFFMARK"),
    row("Group", "Main lecturer") + row("A", "STAFFMARK"),
    row("Group", "Lecturer(s) 12345") + row("A", "STAFFMARK"),
    row("Docente", "Group") + row("STAFFMARK", "A"),
    "<tr><td>Programme</td><td>Lecturer(s)</td><td>Course</td></tr><tr><td>A</td><td>STAFFMARK</td><td>045678 - OTHER</td></tr>",
  ])(
    "discards the whole teaching table with td headings in %s",
    async (table) => {
      const rows = course("012345 - GOOD<br>ONE");
      const input = guide(
        rows,
        `<h2>Topics</h2><table>${table}${row("Private group", "STAFFMARK2")}</table>`,
      );
      const result = await extractDocument(input, polimiExtractionProfile);
      const projection = await polimiHtmlNormalizer.normalize(input);
      expect(JSON.stringify([result, projection])).not.toMatch(
        /STAFFMARK|Private group|045678/,
      );
      expect(result.fields).toMatchObject({
        title: "GOOD ONE",
        contents: "Synthetic models.",
      });
      // Only a recognised plan is outside the first Topics block. Otherwise
      // the entire block was withheld, even though a second one is intact.
      const plan = table.includes("Programme");
      expect(result.qualityReport.needsReview).toBe(!plan);
      expect(result.qualityReport.reasons).toEqual(
        plan ? [] : ["doubtful:contents:unlocatable_evidence"],
      );
      expect(
        (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
      ).toBe(!plan);
      expect(projection).toBe(
        await polimiHtmlNormalizer.normalize(guide(rows, "<h2>Topics</h2>")),
      );
    },
  );

  it("does not select higher-priority credits from a second pair in another table", async () => {
    const input = guide(
      course("012345 - GOOD<br>ONE"),
      `<table>${fourCells("Other", "Plan", "Credits (CFU / ECTS)", "8.00")}</table>`,
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.fields.credits).toBeNull();
    expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
  });

  it("checks a second credit pair before accepting an unrelated course table", async () => {
    const input = guide(
      "",
      `<h2>Other programmes</h2><table>${course("045678 - OTHER<br>PLAN")}</table>`,
    );
    input.bytes = Buffer.from(
      input.bytes
        .toString()
        .replace(
          row("Cfu", "5.00"),
          fourCells("Period", "Spring", "Cfu", "5.00"),
        ),
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.fields.title).toBeNull();
    expect(result.fields.code).toBeNull();
  });

  it("cites the second pair in the same course table", async () => {
    const input = guide(
      fourCells("Period", "First", "Course", "012345 - GOOD<br>ONE"),
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.fields.title).toBe("GOOD ONE");
    const locator = result.fragments.find((f) => f.field === "title")?.locator;
    expect(locator?.startOffset).toBe(
      "Period | First | Course | 012345 - ".length,
    );
    expect(
      result.document.sections[0]?.text.slice(
        locator?.startOffset,
        locator?.endOffset,
      ),
    ).toBe("GOOD\nONE");
  });

  it.each([
    `<h2>Programme</h2>${plans}`,
    `<h2>Topics</h2>${plans}`,
    `<h2>Expected learning outcomes</h2>${plans}`,
    `<h2>Programme</h2>${plans.replace("045678 - OTHER MODULE", contact)}`,
    "<h2>Programme</h2>" +
      plans.replace("045678 - OTHER MODULE", contact).replaceAll("th>", "td>"),
  ])("keeps plans only in the sanitized projection for %s", async (after) => {
    const input = guide(course("012345 - GOOD<br>ONE"), after);
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields.contents).toBe("Synthetic models.");
    expect(result.fields.learningOutcomes).toBe("Build a model.");
    expect(result.fields.title).toBe("GOOD ONE");
    expect(JSON.stringify(result)).not.toMatch(
      /STAFFMARK|Plan A|Plan B|OTHER MODULE|OTHER LABEL/,
    );
    const projection = await polimiHtmlNormalizer.normalize(input);
    expect(projection).toContain("Plan B: 012345 - OTHER LABEL");
    expect(projection).not.toContain("STAFFMARK");
  });

  it.each([
    fourCells("Period", "First", "Course", contact),
    fourCells("Period", "First", "Teaching language", contact),
    row("Lectu<br>rer(s)", "STAFFMARK"),
    row("Lectu", "rer(s) STAFFMARK"),
    row("Other", 'Lectu<span class="lecturers">removed</span>rer(s) STAFFMARK'),
  ])(
    "removes wrapped contacts before selecting table fields in %s",
    async (entry) => {
      const input = guide(
        course("012345 - GOOD<br>ONE"),
        `<h2>Topics</h2><table>${entry}</table>`,
      );
      const result = await extractDocument(input, polimiExtractionProfile);
      const projection = await polimiHtmlNormalizer.normalize(input);
      expect(JSON.stringify([result, projection])).not.toContain("STAFFMARK");
      expect(result.fields.contents).toBe("Synthetic models.");
    },
  );

  it.each([
    course("012345 - FIRST") + course("012345 - SECOND"),
    row("ID Code", "012<br>345") + row("Course Title", "FIRST"),
    course("012345 - START<textarea>Lecturer(s): STAFFMARK</textarea>END"),
    course("012345 - START<h1>Generic heading</h1>END"),
    course("012345 - START<script>discard()</script>END"),
    course("012345 - FIRST") + row("Course Title", "SECOND"),
    course("012345 -"),
    course("012345 -<br>PARTIAL"),
    course("012345<br>- PARTIAL"),
    course("012345 - PART-<br>IAL"),
    course("012345 - START<br>PARTIAL…"),
    course("012345 - START<br>PARTIAL..."),
    course(
      "012345 - START<br>Lecturers: Titolare (Co-titolari)<br>STAFFMARK<br>END",
    ),
    course("012345 - START<br>Lecturer(s): STAFFMARK<br>END"),
    course(`012345 - START<br>${directory}<br>END`),
    course(`012345 - START ${directory} END`),
    course("012345 - START staffmark@example.invalid END"),
    course("012345 - START Phone: 000 000 000 END"),
    "",
  ])("withholds ambiguous or truncated titles in %s", async (rows) => {
    const input = guide(rows, plans, "<h1>Generic page</h1>");
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.fields.title).toBeNull();
    expect(result.fragments.some((f) => f.field === "title")).toBe(false);
    const normalized = await polimiHtmlNormalizer.normalize(input);
    expect(normalized).toContain("Plan A: 045678 - OTHER MODULE");
    expect(JSON.stringify([result, normalized])).not.toMatch(
      /STAFFMARK|PRIVATE|RicercaPerDocenti|000 000 000/i,
    );
  });

  it.each([
    ["", course("045678 - OTHER<br>PLAN")],
    [row("ID Code", "012345"), row("Title", "OTHER PLAN")],
    [row("Course Title", "FIRST"), row("ID Code", "045678")],
    [
      row("Course Title", "FIRST"),
      '<tr><td class="course-code">045678</td></tr>',
    ],
  ])(
    "rejects identity fields taken from another table after %s",
    async (rows, otherRows) => {
      const result = await extractDocument(
        guide(rows, `<h2>Other programmes</h2><table>${otherRows}</table>`),
        polimiExtractionProfile,
      );
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.fields.code).toBeNull();
      expect(result.fields.title).toBeNull();
      expect(
        result.fragments.some((f) => f.field === "code" || f.field === "title"),
      ).toBe(false);
    },
  );

  it.each(["th", "td"])(
    "withholds the data beneath a split lecturer column in %s",
    async (tag) => {
      const header = ["Programme", "Course", "Lectu<br>rer(s)"]
        .map((label) => `<${tag}>${label}</${tag}>`)
        .join("");
      const input = guide(
        course("012345 - GOOD<br>ONE"),
        `<h2>Programme</h2><table><tr>${header}</tr>
       <tr><td>Plan A</td><td>045678 - OTHER</td><td>STAFFMARK</td></tr></table>`,
      );
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields.title).toBe("GOOD ONE");
      const normalized = await polimiHtmlNormalizer.normalize(input);
      expect(normalized).toContain("Cfu: 5.00");
      expect(JSON.stringify([result, normalized])).not.toContain("STAFFMARK");
    },
  );

  it("recognizes programme column headings in reverse order", async () => {
    const input = guide(
      course("012345 - FIRST<br>MODULE"),
      `<table><tr><th>Course</th><th>Programme</th></tr>
       <tr><td class="course-code">045678</td><td>OTHER PLAN</td></tr></table>`,
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields).toMatchObject({
      code: "012345",
      title: "FIRST MODULE",
    });
    expect(result.qualityReport.needsReview).toBe(false);
  });

  it("does not use a marked code inside another programme's row", async () => {
    const input = guide(
      course("012345 – FIRST<br>MODULE"),
      plans.replace("045678", '<span class="course-code">045678</span>'),
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields).toMatchObject({
      code: "012345",
      title: "FIRST MODULE",
    });
    expect(result.qualityReport.needsReview).toBe(false);
  });

  it("requires the same original row with and without script parsing", async () => {
    const input = guide(
      course("012345 - FIRST<br>MODULE"),
      "",
      "<noscript><table></noscript>",
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:code:unlocatable_evidence",
    );
    expect(result.fields.credits?.value).toBe("5.00");
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.fields.title).toBeNull();
    expect(result.fragments.some((f) => f.field === "title")).toBe(false);
  });

  it.each([
    "012345 - START Phone: 000<br>000 000 END",
    "012345 - START<br>Lectu<br>rer(s): STAFFMARK<br>END",
    "012345 - START<br>STAFFMARK [at] example.<br>invalid END",
    "012345 - START\r\nLecturer(s)\r\nSTAFFMARK\r\nEND",
    "012345 - START staffmark@<br>example.invalid END",
    "012345 - START<br>Lecturer(s) STAFFMARK<br>END",
  ])("withholds a row containing a wrapped contact in %s", async (value) => {
    const result = await extractDocument(
      guide(course(value)),
      polimiExtractionProfile,
    );

    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.fields.title).toBeNull();
    expect(result.fragments.some((f) => f.field === "title")).toBe(false);
    expect(JSON.stringify(result)).not.toMatch(
      /STAFFMARK|000|example\.invalid/i,
    );
    expect(result.pii.totalRemoved).toBeGreaterThan(0);
    const normalized = await polimiHtmlNormalizer.normalize(
      guide(course(value)),
    );
    expect(normalized).toContain("Cfu: 5.00");
    expect(normalized).not.toMatch(/STAFFMARK|000|example\.invalid/i);
  });

  it("keeps the separate fields, original offsets and normalizer version", async () => {
    const input = guide(
      row("Note", "SYNTHETIC MODELS") +
        row("ID Code", "012345") +
        row("Course Title", "SYNTHETIC MODELS"),
      plans,
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields).toMatchObject({
      code: "012345",
      title: "SYNTHETIC MODELS",
    });
    expect(result.qualityReport.needsReview).toBe(false);
    expect(
      result.fragments.find((f) => f.field === "title")?.locator.startOffset,
    ).toBe(result.document.sections[0]?.text.lastIndexOf("SYNTHETIC MODELS"));
    expect(polimiHtmlNormalizer.version).toBe("polimi-scheda-html-norm@1.2.19");
    expect(result.extractorVersion).toBe(
      "rules@1.0.0+polimi-scheda-html@1.2.19",
    );
  });

  it("preserves the AR-13 projection of intact rows", async () => {
    const input = guide(staff + course("012345 - START<br>END"));
    expect(await polimiHtmlNormalizer.normalize(input)).toBe(
      [
        "Course: 012345 - START",
        "END",
        "Cfu: 5.00",
        "Teaching language: English",
        "Topics",
        "Synthetic models.",
        "Expected learning outcomes",
        "Build a model.",
        '[{"field":"languages","value":"English","reasons":[],"citations":["English"]}]',
      ].join("\n"),
    );
  });
});

describe("FU-09 · manifesto header colspan and td header redaction", () => {
  const link = (code: string, content = "") =>
    `<a href="/manifesti/manifesti/controller/ManifestoPublic.do?EVN_DETTAGLIO_RIGA_MANIFESTO=evento&amp;codDescr=${code}">${content}</a>`;
  const body =
    fourCells(
      "012345",
      `${link("012345")}SYNTHETIC SYSTEMS`,
      "5.0",
      "STAFFMARK ONE",
    ) + fourCells("045678", link("045678"), "6.0", "STAFFMARK TWO");
  const spanned = (tag: "th" | "td") =>
    `<tr><${tag} colspan="2">Course info</${tag}><${tag}>CFU</${tag}><${tag}>Lecturer(s)</${tag}></tr>`;
  const teacherBeforeCredits = fourCells(
    "Code",
    "Course Title",
    "Lecturer(s)",
    "CFU",
  );
  const control = fourCells(
    "067890",
    link("067890", "CONTROL MODULE"),
    "STAFFMARK CONTROL",
    "6.00 CFU",
  );
  const controlGuide = {
    code: "067890",
    title: "CONTROL MODULE",
    credits: "6.00 CFU",
  };

  it.each([
    '<tr><th colspan="4">Semester</th></tr>',
    '<tr><th colspan="4">Course</th></tr>',
    '<tr><th>Period</th><th colspan="3">CFU</th></tr>',
    "<tr><th>Semester</th></tr>",
    fourCells("Code", "Course Title", "", "CFU"),
  ])(
    "keeps the private column across a section %s until a new full header",
    (section) => {
      const header = fourCells("Lecturer(s)", "Code", "Course Title", "CFU");
      const before = fourCells(
        "STAFFMARK",
        "012345",
        link("012345", "FIRST"),
        "5.00",
      );
      const missing = fourCells(
        "STAFFMARK",
        "",
        link("023456", "NO CODE"),
        "7.00",
      );
      const numeric = fourCells(
        "999999",
        "",
        link("034567", "NO CODE"),
        "7.00",
      );
      const displaced = fourCells(
        "",
        "STAFFMARK",
        link("056789", "NO CODE"),
        "7.00",
      );
      const after = fourCells(
        "STAFFMARK",
        "045678",
        link("045678", "SECOND"),
        "4.50",
      );
      const parsed = parsePolimiManifestoHtml(
        `<table>${header}${before}${section}${missing}${numeric}${displaced}${after}${teacherBeforeCredits}${control}</table>`,
      );
      expect.soft(JSON.stringify(parsed)).not.toMatch(/STAFFMARK|999999/);
      expect.soft(parsed.droppedTeacherCells).toBe(5);
      expect(parsed.guides).toMatchObject([
        { code: "012345", title: "FIRST", credits: "5.00" },
        { code: "045678", title: "SECOND", credits: "4.50" },
        controlGuide,
      ]);
    },
  );

  it("keeps bare CFU after a section and ignores links in the private column", () => {
    const section = '<tr><th colspan="4">Semester</th></tr>';
    const hidden = fourCells("012345", "", link("012345", "STAFFMARK"), "5.00");
    const intact = fourCells(
      "045678",
      link("045678", "SECOND"),
      "STAFFMARK",
      "4.50",
    );
    const parsed = parsePolimiManifestoHtml(
      `<table>${teacherBeforeCredits}${control}${section}${hidden}${intact}</table>`,
    );
    expect(parsed.guides).toMatchObject([
      controlGuide,
      { code: "045678", title: "SECOND", credits: "4.50" },
    ]);
  });

  it.each([
    ["th header with colspan=2", spanned("th")],
    ["td header with colspan=2", spanned("td")],
    [
      "td header without colspan",
      fourCells("Code", "Course Title", "CFU", "Lecturer(s)"),
    ],
  ] as const)(
    "drops Lecturer(s) under a %s without promoting staff to title or losing credits",
    (_, header) => {
      const parsed = parsePolimiManifestoHtml(
        `<table>${header}${body}</table>`,
      );
      expect(parsed.guides).toEqual([
        {
          code: "012345",
          title: "SYNTHETIC SYSTEMS",
          credits: "5.0",
          period: null,
          guideUrl:
            "https://onlineservices.polimi.it/manifesti/manifesti/controller/ManifestoPublic.do?EVN_DETTAGLIO_RIGA_MANIFESTO=evento&codDescr=012345",
        },
      ]);
      expect(parsed.droppedTeacherCells).toBe(2);
      expect(parsed.skippedBlockedLinks).toBe(0);
      expect(JSON.stringify(parsed)).not.toContain("STAFFMARK");
    },
  );

  it.each([
    ["no trailing cell", ""],
    ["a trailing empty cell", "<td></td>"],
  ])(
    "does not promote staff to title when an image link is beside the code with %s",
    (_, trailingCell) => {
      const parsed = parsePolimiManifestoHtml(
        `<table>${teacherBeforeCredits}<tr>
          <td>012345${link("012345", '<img src="guide.png" alt="">')}</td>
          <td>STAFFMARK</td><td>5.00</td>${trailingCell}
        </tr>${control}</table>`,
      );
      expect.soft(JSON.stringify(parsed)).not.toContain("STAFFMARK");
      expect(parsed.guides).toMatchObject([controlGuide]);
    },
  );

  it.each([
    ["td", "empty", ""],
    ["td", "zero-width space", "\u200b"],
    ["th", "zero-width space", "\u200b"],
  ])(
    "omits an ambiguous icon-only title under a %s header with a %s staff cell",
    (tag, _, staffCell) => {
      const header = `<tr><${tag}>Code</${tag}><${tag}>Course Title</${tag}>
        <${tag}>CFU</${tag}><${tag}>Lecturer(s)</${tag}></tr>`;
      const ambiguous = fourCells(
        "012345",
        `${link("012345", '<img src="guide.png" alt="">')}STAFFMARK`,
        "5.00",
        staffCell,
      );
      const intact = fourCells(
        controlGuide.code,
        link(controlGuide.code, controlGuide.title),
        controlGuide.credits,
        staffCell,
      );
      const parsed = parsePolimiManifestoHtml(
        `<table>${header}${ambiguous}${intact}</table>`,
      );
      expect.soft(JSON.stringify(parsed)).not.toContain("STAFFMARK");
      expect(parsed.guides).toMatchObject([controlGuide]);
    },
  );

  it("never rediscovers nested guide links in a removed lecturer cell", () => {
    const privateTable = `<table><tr><td>123456</td><td>${link("123456", "STAFFMARK")}</td><td>6</td></tr></table>`;
    const row = fourCells(
      "012345",
      link("012345", "SYNTHETIC SYSTEMS"),
      privateTable,
      "5.00",
    );
    const parsed = parsePolimiManifestoHtml(
      `<table>${teacherBeforeCredits}${row}${control}</table>`,
    );
    expect(JSON.stringify(parsed)).not.toContain("STAFFMARK");
    expect(parsed.guides).toMatchObject([
      { code: "012345", title: "SYNTHETIC SYSTEMS", credits: "5.00" },
      controlGuide,
    ]);
  });

  it.each([
    [
      "period before credits",
      "<td>Period</td><td>CFU</td>",
      "<td>2</td><td>5,00</td>",
    ],
    ["empty spacer after staff", "<td>CFU</td>", "<td></td><td>5,00</td>"],
    [
      "credit-like staff text before a spacer",
      "<td>CFU</td>",
      "<td></td><td>5,00</td>",
      "2 CFU",
    ],
  ])(
    "selects only the credit column with %s",
    (_, head, tail, staff = "STAFFMARK") => {
      const parsed =
        parsePolimiManifestoHtml(`<table><tr><td>Code</td><td>Course Title</td><td>Lecturer(s)</td>${head}</tr>
      <tr><td>012345</td><td>${link("012345", "SYNTHETIC SYSTEMS")}</td><td>${staff}</td>${tail}</tr></table>`);
      expect(JSON.stringify(parsed)).not.toContain("STAFFMARK");
      expect(parsed.guides).toMatchObject([
        { code: "012345", title: "SYNTHETIC SYSTEMS", credits: "5,00" },
      ]);
    },
  );

  it("retains credits in both rows covered by a lecturer rowspan", () => {
    const header = fourCells("Code", "Course Title", "CFU", "Lecturer(s)");
    const parsed = parsePolimiManifestoHtml(
      `<table>${header}<tr>
        <td>012345</td><td>${link("012345", "FIRST MODULE")}</td>
        <td>6.00</td><td rowspan="2">STAFFMARK</td>
      </tr><tr>
        <td>045678</td><td>${link("045678", "SECOND MODULE")}</td><td>5.00</td>
      </tr></table>`,
    );
    expect(JSON.stringify(parsed)).not.toContain("STAFFMARK");
    expect(parsed.guides).toMatchObject([
      { code: "012345", title: "FIRST MODULE", credits: "6.00" },
      { code: "045678", title: "SECOND MODULE", credits: "5.00" },
    ]);
  });

  it.each([
    '<td colspan="3">2 CFU</td>',
    "<td>2 CFU</td>",
    "<td>5.00 CFU</td>",
  ])("never promotes the staff cell %s to credits", (staffCell) => {
    const parsed = parsePolimiManifestoHtml(
      `<table>${teacherBeforeCredits}<tr><td>012345</td><td>${link("012345", "SYNTHETIC SYSTEMS")}</td>${staffCell}</tr>${control}</table>`,
    );
    expect(parsed.guides).toMatchObject([
      { code: "012345", title: "SYNTHETIC SYSTEMS", credits: null },
      controlGuide,
    ]);
    expect(JSON.stringify(parsed)).not.toContain("STAFFMARK");
  });

  it("does not recover a credit-like staff value when a trailing period is missing", () => {
    const parsed = parsePolimiManifestoHtml(
      `<table><tr><th>Code</th><th>Course Title</th><th>CFU</th><th>Lecturer(s)</th><th>Period</th></tr>
      <tr><td>012345</td><td>${link("012345", "SYNTHETIC SYSTEMS")}</td><td></td><td>2 CFU</td></tr></table>`,
    );
    expect(parsed.guides).toMatchObject([
      { code: "012345", title: "SYNTHETIC SYSTEMS", credits: null },
    ]);
  });

  it.each([
    ["empty staff cell", "<td></td><td>5.00 CFU</td>"],
    [
      "extra empty cell before staff",
      "<td></td><td>STAFFMARK</td><td>5.00 CFU</td>",
    ],
  ])("retains a linked title and explicit credits with an %s", (_, cells) => {
    const parsed = parsePolimiManifestoHtml(
      `<table>${teacherBeforeCredits}<tr>
        <td>012345</td><td>${link("012345", "SYNTHETIC SYSTEMS")}</td>${cells}
      </tr>${control}</table>`,
    );
    expect(parsed.guides).toMatchObject([
      { code: "012345", title: "SYNTHETIC SYSTEMS", credits: "5.00 CFU" },
      controlGuide,
    ]);
    expect(JSON.stringify(parsed)).not.toContain("STAFFMARK");
  });
});

describe("FU-09 · split and multi-paragraph staff labels", () => {
  const first = course("012345 - FIRST");
  it.each<[string, string, string?]>([
    ["Other", "<p>Alter</p>"],
    ["Topics", "<div>Alter</div>"],
    ["Goals", "<div><div>Alter</div></div>"],
    ["Topics", "<div><p>Alter</p></div>"],
    ["Other", "<div><p>Alter.</p></div>"],
    ["Topics", "<div>Alter (PhD)</div>"],
    ["Other", "<div><em>Alter</em></div>", "div"],
  ])(
    "keeps a staff list private across %s and %s",
    async (heading, part, tag = "p") => {
      const makeInput = (staff: string) =>
        card(
          first,
          `${heading === "Topics" ? "" : topics}<h2>${heading}</h2><p>Graph theory.</p>${staff}<p>Algorithm analysis.</p><p>1. New subject.</p>${outcomes}`,
        );
      const control = makeInput("");
      const clean = await polimiHtmlNormalizer.normalizeForCapture?.(control);
      const baseline = await computeFingerprints(control, polimiHtmlNormalizer);
      expect(clean?.partial).toBe(false);
      expect(clean?.text).toContain("Algorithm analysis.");
      expect(clean?.text).toContain("1. New subject.");
      const hashes = [];
      for (const mark of ["Alter", "Novus"]) {
        const input = makeInput(
          `<${tag}>Lecturer</${tag}><${tag}>1. Fictus</${tag}>${part.replace("Alter", mark)}<${tag}>2. Fictus Tertius.</${tag}>`,
        );
        const result = await extractDocument(input, {
          ...polimiExtractionProfile,
          includeSectionFragments: true,
        });
        const projection =
          await polimiHtmlNormalizer.normalizeForCapture?.(input);
        const fingerprint = await computeFingerprints(
          input,
          polimiHtmlNormalizer,
        );
        hashes.push(fingerprint.fileSha256);
        expect
          .soft(
            JSON.stringify([
              result.document.sections,
              result.fields,
              result.fragments,
            ]),
          )
          .not.toMatch(/Lecturer|Fictus|Alter|Novus|Tertius/);
        expect.soft(result.fields.learningOutcomes).toBe("Build a model.");
        expect.soft(result.qualityReport.needsReview).toBe(true);
        expect
          .soft(await polimiHtmlNormalizer.normalize(input))
          .toBe(clean?.text);
        expect.soft(projection).toEqual({ text: clean?.text, partial: true });
        expect
          .soft(fingerprint.normalizedTextSha256)
          .toBe(baseline.normalizedTextSha256);
        expect
          .soft(fingerprint.normalizerVersion)
          .toBe(`${polimiHtmlNormalizer.version}+partial`);
      }
      expect(hashes[0]).not.toBe(hashes[1]);
    },
  );

  it.each([
    ["<p>Introduction.<br>Graph theory.</p>", false],
    ["<p>Graph theory.<br>Introduction.</p>", false],
    ["<div><p>Graph <em>theory.</em></p></div>", true],
  ] as const)(
    "checks the whole prior Topics paragraph in %s",
    async (prior, keep) => {
      const input = card(
        first,
        `${topics}${prior}<p>Lecturer</p><p>1. Graph theory.</p><p>2. Fictus Alter.</p><p>Algorithm analysis.</p>${outcomes}`,
      );
      const result = await extractDocument(input, polimiExtractionProfile);
      const projection =
        await polimiHtmlNormalizer.normalizeForCapture?.(input);
      for (const text of [
        result.document.sections.find((s) => s.heading === "Topics")?.text,
        projection?.text,
      ]) {
        expect.soft(text).toContain("Graph theory.");
        expect.soft(text?.includes("1. Graph theory.")).toBe(keep);
        expect.soft(text).not.toContain("Fictus");
        expect.soft(text).toContain("Algorithm analysis.");
      }
      expect(projection?.partial).toBe(true);
    },
  );

  it.each([
    ["Analysis of synthetic models.", true],
    ["Analysis of synthetic models and graphs.", false],
    ["Algorithm analysis.", false],
    ["Marker person of faculty and department.", false],
  ] as const)(
    "checks the entire numbered paragraph after a role: %s",
    async (line, keep) => {
      const numbered = `1. ${line}`;
      const input = card(
        first,
        `${topics}<p>Analysis of synthetic models.</p><p>Intro.<br>Lecturer<br></p><p>${numbered}</p><p>Algorithm analysis.</p>${outcomes}`,
      );
      const result = await extractDocument(input, polimiExtractionProfile);
      const projection =
        await polimiHtmlNormalizer.normalizeForCapture?.(input);
      for (const text of [
        result.document.sections.find((s) => s.heading === "Topics")?.text,
        await polimiHtmlNormalizer.normalize(input),
        projection?.text,
      ]) {
        expect(text).toContain("Algorithm analysis.");
        expect(text).not.toContain("Lecturer");
        expect(text?.includes(numbered)).toBe(keep);
      }
      expect(result.fields.contents).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      expect(projection?.partial).toBe(true);
    },
  );

  it.each<[string, string, string?, string?]>([
    ["two paragraphs", "<p>1. Fictus Uno.</p><p>2. Fictus Alter.</p>"],
    [
      "three compact entries",
      "<p>1.Fictus Uno.</p><p>2.Fictus Alter.</p><p>3.Fictus Tertius.</p>",
    ],
    [
      "divs and wrappers",
      "<div>1. Fictus Uno.</div><div><p>2. Fictus Alter.</p></div><div>3. Fictus Tertius.</div>",
    ],
    [
      "a private wrapper with a trailing value",
      "<div><p>1. Fictus Uno.</p><p>2. Fictus Alter.</p><p>Fictus Tertius.</p></div>",
    ],
    [
      "a corroborated first entry",
      "<p>1. Synthetic models.</p><p>2. Fictus Alter.</p>",
      "1. Synthetic models.",
    ],
    [
      "a corroborated middle entry",
      "<p>1. Fictus Uno.</p><p>2. Synthetic models.</p><p>3. Fictus Alter.</p>",
      "2. Synthetic models.",
    ],
    [
      "a standalone role",
      "<p>1. Fictus Uno.</p><p>2. Fictus Alter.</p>",
      "",
      "<p>Lecturer</p>",
    ],
    [
      "a role with an inline value",
      "<p>1. Fictus Secundus</p><p>2. Fictus Tertius</p>",
      "",
      "<p>Lecturer: Fictus Primus</p>",
    ],
    [
      "a separate index after a line break",
      "<p>1.</p><p>Fictus Primus</p><p>2. Fictus Tertius</p>",
    ],
    [
      "a corroborated first entry after a standalone role",
      "<p>1. Synthetic models.</p><p>2. Fictus Alter.</p>",
      "1. Synthetic models.",
      "<p>Lecturer</p>",
    ],
    [
      "a corroborated split index between private entries",
      "<p>1. Fictus Uno.</p><p>2.</p><p>Synthetic models.</p><p>3. Fictus Alter.</p>",
      "2.\nSynthetic models.",
      "<p>Lecturer: Fictus Primus</p>",
    ],
    [
      "a split role followed by split digits and private echoes",
      "<p>1</p><p>. 2.</p><p>Fictus Alter.</p><p>2. Fictus Alter.</p>",
      "",
      "<p>Lectu</p><p>rer</p>",
    ],
    [
      "an index ending the role paragraph",
      "<p>Fictus Alter.</p><p>2.Fictus Tertius.</p>",
      "",
      "<p>Lecturer: 1.</p>",
    ],
    [
      "a standalone role and a wrapped private continuation",
      "<div><p>1. Synthetic models.</p><p>2. Fictus Alter.</p><p>Fictus Tertius.</p></div>",
      "1. Synthetic models.",
      "<p>Lecturer</p>",
    ],
    [
      "a surname wrapped after the first numbered value",
      "<p>1. Fictus</p><p>Primus</p><p>2. Fictus Alter.</p>",
      "",
      "<p>Lecturer</p>",
    ],
    [
      "staff paragraphs inside a table cell",
      "<table><tr><td><p>Lecturer: Fictus Primus</p><p>1.</p><p>Fictus Alter.</p><p>2. Fictus Tertius.</p></td></tr></table>",
      "",
      "",
    ],
    [
      "an ordered list and a wrapped continuation",
      "<ol><li>Fictus Uno.</li><li>Fictus Alter.</li></ol><div><p>3.Fictus Tertius.</p></div>",
      "",
      "<p>Lecturer: Fictus Primus</p>",
    ],
    [
      "a private value echoed in numbered paragraphs",
      "<p>1. Fictus Alter.</p><p>2. Fictus Alter.</p><p>3. Synthetic models.</p>",
      "3. Synthetic models.",
      "<p>Lecturer</p><p>Fictus Alter.</p>",
    ],
    [
      "matches outside the section or after the list",
      "<p>1. Fictus Alter.</p><p>2. Graph theory.</p><p>3. Algorithm analysis.</p>",
    ],
  ])(
    "keeps numbered staff private across %s",
    async (_, entries, retained, role = "<p>Intro.<br>Lecturer<br></p>") => {
      const hashes = [];
      const forbidden =
        /Lecturer|Fictus|Uno|Alter|Novus|Primus|Secundus|Tertius/;
      const original = role + entries;
      for (const markup of [
        original,
        original.replace(/Fictus|Alter/g, "Novus"),
      ]) {
        const input = card(
          first,
          `<h2>Other</h2><p>Graph theory.</p>${topics}${markup}<p>Algorithm analysis.</p><p>1. Graph theory.</p>${outcomes}`,
        );
        const result = await extractDocument(input, {
          ...polimiExtractionProfile,
          includeSectionFragments: true,
        });
        const projection =
          await polimiHtmlNormalizer.normalizeForCapture?.(input);
        const fingerprint = await computeFingerprints(
          input,
          polimiHtmlNormalizer,
        );
        hashes.push(fingerprint);
        expect(JSON.stringify([result.fields, result.fragments])).not.toMatch(
          forbidden,
        );
        for (const text of [
          result.document.sections.find((s) => s.heading === "Topics")?.text,
          await polimiHtmlNormalizer.normalize(input),
          projection?.text,
        ]) {
          expect.soft(text).not.toMatch(forbidden);
          expect
            .soft(text)
            .not.toMatch(/2\. Graph theory|3\. Algorithm analysis/);
          expect.soft(text).toContain("Synthetic models.");
          if (retained) expect.soft(text).toContain(retained);
          expect.soft(text).toContain("Algorithm analysis.");
          expect.soft(text).toContain("1. Graph theory.");
        }
        expect(result.fields.contents).toBeNull();
        expect(result.fragments.some((f) => f.field === "contents")).toBe(
          false,
        );
        expect(result.fields.learningOutcomes).toBe("Build a model.");
        expect(result.qualityReport.needsReview).toBe(true);
        expect(projection?.partial).toBe(true);
        expect(fingerprint.normalizerVersion).toBe(
          `${polimiHtmlNormalizer.version}+partial`,
        );
      }
      expect(hashes[0]?.fileSha256).not.toBe(hashes[1]?.fileSha256);
      expect(hashes[0]?.normalizedTextSha256).toBe(
        hashes[1]?.normalizedTextSha256,
      );
    },
  );

  it.each([
    ["<p>Lecturer</p>", "<p>Hours: 30</p>"],
    ["<p>Lecturer: Fictus</p>", "<p>Assessment: Written exam</p>"],
    ["<p>Intro.<br>Lecturer<br></p><p>1.</p>", "<h2>Programme</h2>"],
  ])("ends the list after %s at %s", async (role, boundary) => {
    const input = card(
      first,
      `${topics}${role}${boundary}<p>1. New subject.</p>${outcomes}`,
    );
    const result = await extractDocument(input, polimiExtractionProfile);
    for (const text of [
      result.document.sections.map((s) => s.text).join("\n"),
      (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.text,
    ]) {
      expect(text).toContain("1. New subject.");
      expect(text).not.toMatch(/Lecturer|Fictus|^1\.$/m);
      if (boundary.includes("Hours")) expect(text).toContain("30");
      if (boundary.includes("Assessment"))
        expect(text).toContain("Written exam");
    }
  });

  const label = "Lecturer(s)";
  const paragraphSplits = Array.from(
    { length: label.length - 1 },
    (_, index) => {
      const position = index + 1;
      const left = label.slice(0, position);
      const right = label.slice(position);
      return [
        `Lecturer(s) label split at position ${position} (${left}|${right})`,
        `<p>${left}</p><p>${right}: STAFFMARK</p><p>Algorithm analysis.</p>`,
        /STAFFMARK|Lectu|rer\(s\)/i,
        ["Synthetic models.", "Algorithm analysis."],
      ] as const;
    },
  );

  it.each([
    [
      "br-split Lecturer(s) paragraph",
      "<p>Lectu<br>rer(s): MARCADOR</p><p>Algorithm analysis.</p>",
      /MARCADOR|STAFFMARK|Lectu|rer\(s\)/i,
      ["Synthetic models.", "Algorithm analysis."],
    ],
    [
      "multi-paragraph Lecturer(s) values",
      "<p>Lecturer(s)</p><p>UNO</p><p>DOS</p>",
      /\b(?:UNO|DOS)\b|STAFFMARK|Lecturer\(s\)/i,
      ["Synthetic models."],
    ],
    ...paragraphSplits,
  ] as const)(
    "removes %s in Topics from sections, fields, fragments and AR-13 while preserving unambiguous academic data",
    async (_, injected, forbidden, retainedTopics) => {
      const input = card(first + staff, `${topics}${injected}${outcomes}`);
      const result = await extractDocument(input, {
        ...polimiExtractionProfile,
        includeSectionFragments: true,
      });
      const normalized = await polimiHtmlNormalizer.normalize(input);
      const projection =
        await polimiHtmlNormalizer.normalizeForCapture?.(input);
      const fingerprint = await computeFingerprints(
        input,
        polimiHtmlNormalizer,
      );
      const sectionsText = result.document.sections
        .map((s) =>
          [
            s.heading ?? "",
            s.path.join(" > "),
            s.text,
            ...s.pairs.map((p) => `${p.label}: ${p.value}`),
          ].join("\n"),
        )
        .join("\n\n");

      expect(normalized).not.toBeNull();
      expect(projection?.text).toBeTypeOf("string");
      for (const [name, surface] of Object.entries({
        sectionsText,
        fields: JSON.stringify(result.fields),
        fragments: JSON.stringify(result.fragments),
        normalized,
        projection: projection?.text,
      })) {
        expect.soft(surface, name).not.toMatch(forbidden);
      }
      expect.soft(projection?.partial).toBe(true);
      expect
        .soft(fingerprint.normalizerVersion)
        .toBe(`${polimiHtmlNormalizer.version}+partial`);

      expect(result.fields).toMatchObject({
        code: "012345",
        title: "FIRST",
        credits: { value: "5.00", system: "CFU" },
        languages: ["English"],
        contents: null,
        learningOutcomes: "Build a model.",
      });
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:contents:unlocatable_evidence",
      );
      expect(
        result.fragments.some(
          (f) => f.field === "contents" || f.locator.section === "Topics",
        ),
      ).toBe(false);
      expect(
        result.fragments.find((f) => f.field === "learningOutcomes")?.text,
      ).toBe("Build a model.");
      expect(
        result.document.sections.find(
          (s) => s.heading === "Expected learning outcomes",
        )?.text,
      ).toBe("Build a model.");
      const topicsText = result.document.sections.find(
        (s) => s.heading === "Topics",
      )?.text;
      for (const expected of retainedTopics) {
        expect(topicsText).toContain(expected);
        expect(projection?.text).toContain(expected);
      }
      expect(projection?.text).toContain("Build a model.");
      expect(projection?.text).toContain("Cfu: 5.00");
    },
  );

  const staffLayouts = [
    ["two values", (right, mark) => `<p>${right}</p><p>UNO</p><p>${mark}</p>`],
    [
      "inline value without a colon",
      (right, mark) => `<p>${right} ${mark}</p>`,
    ],
    [
      "empty paragraph in the label",
      (right, mark) => `<p></p><p>${right}</p><p>${mark}</p>`,
    ],
    [
      "second value with a title",
      (right, mark) => `<p>${right}</p><p>UNO</p><p>Dr. ${mark}</p>`,
    ],
  ] satisfies [string, (right: string, mark: string) => string][];

  it.each(
    paragraphSplits.flatMap(([name], index) =>
      staffLayouts.map(
        ([layout, paragraphs]) =>
          [name, layout, index + 1, paragraphs] as const,
      ),
    ),
  )(
    "redacts staff and keeps AR-13 stable for %s with %s",
    async (_, __, position, paragraphs) => {
      const makeInput = (secondValue: string) =>
        card(
          first,
          `${topics}<p>${label.slice(0, position)}</p>${paragraphs(label.slice(position), secondValue)}${outcomes}`,
        );
      const fingerprints = [];
      for (const secondValue of ["STAFFMARK", "OTHERMARK"]) {
        const input = makeInput(secondValue);
        const result = await extractDocument(input, {
          ...polimiExtractionProfile,
          includeSectionFragments: true,
        });
        const normalized = await polimiHtmlNormalizer.normalize(input);
        const projection =
          await polimiHtmlNormalizer.normalizeForCapture?.(input);
        const fingerprint = await computeFingerprints(
          input,
          polimiHtmlNormalizer,
        );
        fingerprints.push(fingerprint);

        const forbidden = /\b(?:UNO|STAFFMARK|OTHERMARK)\b|\bDr\./;
        expect
          .soft(JSON.stringify(result.document.sections))
          .not.toMatch(forbidden);
        expect.soft(JSON.stringify(result.fields)).not.toMatch(forbidden);
        expect.soft(JSON.stringify(result.fragments)).not.toMatch(forbidden);
        expect.soft(result.fields).toMatchObject({
          code: "012345",
          title: "FIRST",
          credits: { value: "5.00", system: "CFU" },
          learningOutcomes: "Build a model.",
        });
        expect.soft(normalized).toContain("Synthetic models.");
        expect.soft(normalized).toContain("Build a model.");
        expect.soft(normalized).not.toMatch(forbidden);
        expect.soft(projection?.text).not.toMatch(forbidden);
        expect.soft(projection?.partial).toBe(true);
        expect
          .soft(fingerprint.normalizerVersion)
          .toBe(`${polimiHtmlNormalizer.version}+partial`);
      }

      expect(fingerprints[0]?.fileSha256).not.toBe(fingerprints[1]?.fileSha256);
      expect(fingerprints[0]?.normalizedTextSha256).toBe(
        fingerprints[1]?.normalizedTextSha256,
      );
    },
  );

  it.each([
    ...["Lecturer(s)", "Lectu&shy;rer(s)"].map((label) => ({
      name: `teaching table with ${label}`,
      staffMarkup: (mark: string) =>
        `<table><tr><th>${label}</th><th>Activity</th></tr>${row(mark, "Lab")}</table><p>Algorithm analysis.</p>`,
    })),
    {
      name: "split label followed by two values including an architect",
      staffMarkup: (mark: string) =>
        `<p>Lectu</p><p>rer(s)</p><p>UNO</p><p>Arch. ${mark}</p><p>Algorithm analysis.</p>`,
    },
    ...[
      "Lecturer:",
      "Lecturer(s)",
      "Lectu</p><p>rer",
      "Lecturer<br>",
      "Lecturer\n",
      "<strong>Lecturer</strong>",
    ].map((role) => ({
      name: `explicit role ${role} with a sentence-shaped value`,
      staffMarkup: (mark: string) =>
        `<p>${role} compares ${mark.toLowerCase()} algorithms.</p><p>Algorithm analysis.</p>`,
    })),
    {
      name: "unmarked lowercase name ending in s",
      staffMarkup: (mark: string) =>
        `<p>Lecturer fictus ${mark.toLowerCase()}.</p><p>Algorithm analysis.</p>`,
    },
    ...["fictus", "fictates", "fictizes", "fictises", "fictifies"].map(
      (word) => ({
        name: `${word} with verb-like endings in lowercase staff`,
        staffMarkup: (mark: string) =>
          `<p>Lecturer ${word} ${mark === "STAFFMARK" ? "markerling" : "otherling"}.</p><p>Algorithm analysis.</p>`,
      }),
    ),
    {
      name: "emphasized role before a teaching verb",
      staffMarkup: (mark: string) =>
        `<p><em>Lecturer</em> presents ${mark.toLowerCase()} proofs.</p><p>Algorithm analysis.</p>`,
    },
    {
      name: "emphasized link without a teaching verb",
      staffMarkup: (mark: string) =>
        `<p>Lecturer fictus <em>and</em> ${mark.toLowerCase()}.</p><p>Algorithm analysis.</p>`,
    },
    {
      name: "successive credentials in parentheses",
      staffMarkup: (mark: string) =>
        `<p>Lecturer</p><p>STAFFMARK (PhD).</p><p>Fictus ${mark.toLowerCase()} (MBA).</p><p>Algorithm analysis.</p>`,
    },
    {
      name: "explicit topic following a professional qualification",
      staffMarkup: (mark: string) =>
        `<p>Lecturer</p><p>${mark} (PhD)</p><p>Topic: Advanced models (PMP)</p><p>Algorithm analysis.</p>`,
      afterStaff: "<p>Topic: Advanced models (PMP)</p>",
    },
    {
      name: "professional qualification without a prior occurrence",
      staffMarkup: (mark: string) =>
        `<p>Lecturer</p><p>Fictus (PhD)</p><p>Advanced ${mark === "STAFFMARK" ? "models" : "networks"} (PMP)</p><p>Algorithm analysis.</p>`,
    },
    {
      name: "repeated professional suffix on an apparent topic",
      staffMarkup: (mark: string) =>
        `<p>Lecturer</p><p>UNO (PhD)</p><p>Fictus (PMP)</p><p>${mark === "STAFFMARK" ? "Graph" : "Data"} Systems (PMP)</p><p>Algorithm analysis.</p>`,
    },
    {
      name: "advanced topic after a qualification",
      staffMarkup: (mark: string) =>
        `<p>Lecturer</p><p>${mark} (PhD)</p><p>Advanced models (ABC)</p><p>Algorithm analysis.</p>`,
      afterStaff: "<p>Advanced models (ABC)</p>",
    },
    {
      name: "academic noun in a qualified name",
      staffMarkup: (mark: string) =>
        `<p>Lecturer</p><p>UNO (PhD)</p><p>Fict${mark.toLowerCase()} Models (DDS)</p><p>Algorithm analysis.</p>`,
    },
    {
      name: "qualified name before two public topics",
      staffMarkup: (mark: string) =>
        `<p>Lecturer</p><p>UNO (PhD)</p><p>Fict${mark.toLowerCase()} (DDS)</p><p>Models (ABC)</p><p>Graph algorithms (FFT)</p><p>Algorithm analysis.</p>`,
      afterStaff: "<p>Models (ABC)</p><p>Graph algorithms (FFT)</p>",
    },
    {
      name: "single family name with qualification",
      staffMarkup: (mark: string) =>
        `<p>Lecturer</p><p>UNO (PhD)</p><p>Fict${mark.toLowerCase()} (DDS)</p><p>Algorithm analysis.</p>`,
    },
    {
      name: "successive qualifications without punctuation",
      staffMarkup: (mark: string) =>
        `<p>Lecturer</p><p>STAFFMARK (PhD)</p><p>Fictus ${mark.toLowerCase()} (LLM)</p><p>Algorithm analysis.</p>`,
    },
    {
      name: "qualified staff followed by two academic abbreviations",
      staffMarkup: (mark: string) =>
        `<p>Lecturer</p><p>UNO</p><p>${mark} (PhD)</p><p>Models (ABC)</p><p>Graph algorithms (FFT)</p><p>Algorithm analysis.</p>`,
      afterStaff: "<p>Models (ABC)</p><p>Graph algorithms (FFT)</p>",
    },
    {
      name: "qualified staff followed by an acronym in a topic",
      staffMarkup: (mark: string) =>
        `<p>Lecturer</p><p>STAFFMARK</p><p>${mark} (PhD)</p><p>Graph algorithms (FFT).</p><p>Algorithm analysis.</p>`,
      afterStaff: "<p>Graph algorithms (FFT).</p>",
    },
    {
      name: "qualified staff followed by a parenthetical topic",
      staffMarkup: (mark: string) =>
        `<p>Lecturer</p><p>UNO</p><p>${mark} (PhD).</p><p>Sorting algorithms (advanced).</p><p>Algorithm analysis.</p>`,
      afterStaff: "<p>Sorting algorithms (advanced).</p>",
    },
    ...[
      ", Ph.D.",
      " M.Sc.",
      ", Prof.",
      "; PhD.",
      " PhD.",
      " PhD",
      ", MSc",
      ", dott.",
      " (PhD.)",
      " (Ph.D.)",
      " (PhD).",
      " (M.Sc.).",
      " (DPhil).",
      " (MBA).",
      " (MD).",
      ", (PhD).",
      ", prof.ssa",
    ].map((suffix) => ({
      name: `staff continuation with a trailing qualification ${suffix}`,
      staffMarkup: (mark: string) =>
        `<p>Lectu</p><p>rer(s)</p><p>UNO</p><p>${mark}${suffix}</p><p>Sorting, searching.</p><p>Algorithm analysis.</p>`,
      afterStaff: "<p>Sorting, searching.</p>",
    })),
  ])(
    "redacts $name in Topics without fingerprinting staff",
    async (testCase) => {
      const { staffMarkup } = testCase;
      const neighbor = "Algorithm analysis.";
      const makeInput = (markup: string) =>
        card(first, `${topics}${markup}${outcomes}`);
      const controlInput = makeInput(
        `${"afterStaff" in testCase ? testCase.afterStaff : ""}<p>${neighbor}</p>`,
      );
      const control = await polimiHtmlNormalizer.normalize(controlInput);
      expect(control).toBeTypeOf("string");
      expect(control).toContain(neighbor);
      const controlFingerprint = await computeFingerprints(
        controlInput,
        polimiHtmlNormalizer,
      );
      expect(controlFingerprint.normalizerVersion).toBe(
        polimiHtmlNormalizer.version,
      );

      const fingerprints = [];
      for (const mark of ["STAFFMARK", "OTHERMARK"]) {
        const input = makeInput(staffMarkup(mark));
        const result = await extractDocument(input, {
          ...polimiExtractionProfile,
          includeSectionFragments: true,
        });
        const normalized = await polimiHtmlNormalizer.normalize(input);
        const projection =
          await polimiHtmlNormalizer.normalizeForCapture?.(input);
        const fingerprint = await computeFingerprints(
          input,
          polimiHtmlNormalizer,
        );
        fingerprints.push(fingerprint);

        for (const [name, surface] of Object.entries({
          sections: JSON.stringify(result.document.sections),
          fields: JSON.stringify(result.fields),
          fragments: JSON.stringify(result.fragments),
          normalized,
          projection: projection?.text,
        })) {
          expect
            .soft(surface, `${mark} in ${name}`)
            .not.toMatch(
              /STAFFMARK|OTHERMARK|markerling|otherling|\bPhD\b|\bUNO\b|\bArch\.|Lectu|rer\(s\)|\bLab\b|Activity/i,
            );
        }

        const topicsText = result.document.sections.find(
          (section) => section.heading === "Topics",
        )?.text;
        expect.soft(topicsText).toContain("Synthetic models.");
        expect.soft(topicsText).toContain(neighbor);
        if ("afterStaff" in testCase)
          expect.soft(topicsText).toContain(
            parse(testCase.afterStaff)
              .querySelectorAll("p")
              .map((p) => p.text)
              .join("\n"),
          );
        expect.soft(result.fields.learningOutcomes).toBe("Build a model.");
        const contents = result.fragments.find((f) => f.field === "contents");
        expect.soft(result.fields.contents).toBeNull();
        expect.soft(contents).toBeUndefined();
        expect.soft(result.qualityReport.needsReview).toBe(true);
        expect.soft(normalized).toBe(control);
        expect.soft(projection).toEqual({ text: control, partial: true });
        expect
          .soft(fingerprint.normalizedTextSha256)
          .toBe(controlFingerprint.normalizedTextSha256);
        expect
          .soft(fingerprint.normalizerVersion)
          .toBe(`${polimiHtmlNormalizer.version}+partial`);
      }

      expect(fingerprints[0]?.fileSha256).not.toBe(fingerprints[1]?.fileSha256);
    },
  );

  it.each([
    ["single-letter prefix", "L", "", "Graph theory"],
    ["quantified subject", "Graph theory", "", "Lecturer presents two proofs."],
    [
      "quantifier in inline emphasis",
      "Graph theory",
      "",
      "Lecturer presents two proofs.",
      "Lecturer presents <em>two</em> proofs.",
    ],
    ["short sentence", "Graph theory", "", "Lecturer explains sorting."],
    ["comparison", "Graph theory", "", "Lecturer compares sorting algorithms."],
    [
      "motivation",
      "Graph theory",
      "",
      "Lecturer motivates sorting algorithms.",
    ],
    ["different verb", "Graph theory", "", "Lecturer evaluates graph models."],
    [
      "teaching verb",
      "Graph theory",
      "",
      "Lecturer explains sorting algorithms.",
    ],
    ["near match", "Lec", "", "ture notes on graph theory"],
    [
      "near match across an empty paragraph",
      "Lec",
      "<p></p>",
      "ture notes on graph theory",
    ],
    [
      "academic sentence with lecturer",
      "Synthetic models.",
      "",
      "Lecturer presents a proof.",
    ],
  ])(
    "preserves legitimate Topics text with a %s",
    async (_, prefix, gap, topic, markup = topic) => {
      const input = card(
        first,
        `<h2>Topics</h2><p>${prefix}</p>${gap}<p>${markup}</p>${outcomes}`,
      );
      const result = await extractDocument(input, {
        ...polimiExtractionProfile,
        includeSectionFragments: true,
      });

      const topicsText = result.document.sections.find(
        (section) => section.heading === "Topics",
      )?.text;
      expect.soft(topicsText).toContain(topic);
      const normalized = await polimiHtmlNormalizer.normalize(input);
      const projection =
        await polimiHtmlNormalizer.normalizeForCapture?.(input);
      expect.soft(normalized).toContain(topic);
      expect.soft(projection?.text).toContain(topic);
      expect.soft(result.fields.contents).toContain(topic);
      expect
        .soft(result.fragments.find((f) => f.field === "contents")?.text)
        .toContain(topic);
      expect.soft(result.fields.learningOutcomes).toBe("Build a model.");
      expect(projection?.partial).toBe(false);
    },
  );
});

describe("FU-09 · conditional language statements in Information in English", () => {
  const buildPolimiGuide = (languageBody: string) => ({
    bytes: Buffer.from(`<!doctype html><html><body>
      <table class="BoxInfoCard">
        ${course("054443 - SYNTHETIC LANGUAGE CHECK")}
        ${row("Cfu", "5.00")}
      </table>
      ${topics}${outcomes}
      <table class="BodyInfoCard"><tr><td class="TitleInfoCard">Information in English to support internationalization</td></tr></table>
      <table class="BoxInfoCard"><tr><td>${languageBody}</td></tr></table>
    </body></html>`),
    contentType: "text/html; charset=utf-8",
    url: "https://fixture.invalid/",
  });

  it.each([
    [
      "upon request clause",
      "Course offered in English upon request.",
      "Course offered in English upon request.",
    ],
    [
      "parenthetical if requested clause",
      "Course offered in Italian (English if requested).",
      "Course offered in Italian (English if requested).",
    ],
    [
      "enrolment threshold clause",
      "Course offered in English if enough students enrol.",
      "Course offered in English if enough students enrol.",
    ],
    [
      "leading condition before course offered in",
      "If enough students enrol, course offered in English.",
      "If enough students enrol, course offered in English.",
    ],
    [
      "line break before upon request",
      "Course offered in English<br/>upon request.",
      "Course offered in English\nupon request.",
    ],
    [
      "follow-up sentence with on request",
      "Course offered in Italian. English on request.",
      "Course offered in Italian. English on request.",
    ],
    [
      "comma-separated conditional adverb",
      "Course offered in English, conditionally.",
      "Course offered in English, conditionally.",
    ],
    [
      "comma-separated optional adverb",
      "Course offered in English, optionally.",
      "Course offered in English, optionally.",
    ],
    [
      "comma-separated provisional adverb",
      "Course offered in English, provisionally.",
      "Course offered in English, provisionally.",
    ],
    [
      "if required clause",
      "Course offered in English if required.",
      "Course offered in English if required.",
    ],
    [
      "if necessary clause",
      "Course offered in English, if necessary.",
      "Course offered in English, if necessary.",
    ],
    [
      "at request clause",
      "Course offered in English at request.",
      "Course offered in English at request.",
    ],
  ])(
    "flags %s for review with the full literal citation instead of asserting a language",
    async (_, htmlBody, expectedCitation) => {
      const result = await extractDocument(
        buildPolimiGuide(htmlBody),
        polimiExtractionProfile,
      );

      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.qualityReport.doubtfulFields).toContainEqual({
        field: "languages",
        reason: "conditional_language",
      });
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      const languageFragments = result.fragments.filter(
        (fragment) => fragment.field === "languages",
      );
      expect(languageFragments).toHaveLength(1);
      expect(languageFragments[0]?.text).toBe(expectedCitation);
    },
  );

  it.each([
    [
      "single unconditional language",
      "Course offered in English.",
      ["English"],
    ],
    [
      "line break inside unconditional sentence",
      "<div>Course offered in<br/>English</div>",
      ["English"],
    ],
    [
      "multiple unconditional languages",
      "Course offered in English and Italian.",
      ["English", "Italian"],
    ],
    [
      "innocuous follow-up sentence after unconditional language",
      "Course offered in English. Materials are available online.",
      ["English"],
    ],
    [
      "innocuous parenthetical after unconditional language",
      "Course offered in English (see syllabus).",
      ["English"],
    ],
  ])(
    "continues extracting %s without false review flags",
    async (_, htmlBody, expectedLanguages) => {
      const result = await extractDocument(
        buildPolimiGuide(htmlBody),
        polimiExtractionProfile,
      );

      expect(result.fields.languages).toEqual(expectedLanguages);
      expect(result.qualityReport.needsReview).toBe(false);
    },
  );

  it.each([
    "Course offered in English upon request.",
    "Course offered in English, conditionally.",
  ])(
    "flags conditional Information in English table row %j without dropping the condition",
    async (cellText) => {
      const input = {
        bytes: Buffer.from(`<!doctype html><html><body>
          <table class="BoxInfoCard">
            ${course("054443 - SYNTHETIC LANGUAGE ROW")}
            ${row("Cfu", "5.00")}
            ${row("Information in English to support internationalization", cellText)}
          </table>
          ${topics}${outcomes}
        </body></html>`),
        contentType: "text/html; charset=utf-8",
        url: "https://fixture.invalid/",
      };

      const result = await extractDocument(input, polimiExtractionProfile);

      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(
        result.fragments.find((fragment) => fragment.field === "languages")
          ?.text,
      ).toBe(cellText);
    },
  );

  it("extracts unconditional language from Information in English table row followed by innocuous prose", async () => {
    const input = {
      bytes: Buffer.from(`<!doctype html><html><body>
        <table class="BoxInfoCard">
          ${course("054443 - SYNTHETIC LANGUAGE ROW CLEAN")}
          ${row("Cfu", "5.00")}
          ${row("Information in English to support internationalization", "Course offered in English. Materials are available online.")}
        </table>
        ${topics}${outcomes}
      </body></html>`),
      contentType: "text/html; charset=utf-8",
      url: "https://fixture.invalid/",
    };

    const result = await extractDocument(input, polimiExtractionProfile);

    expect(result.fields.languages).toEqual(["English"]);
    expect(result.qualityReport.needsReview).toBe(false);
  });

  it.each([
    "English if required",
    "English, if necessary",
    "English at request",
  ])(
    "flags short conditional Teaching language row %j for review without asserting it",
    async (rawLanguage) => {
      const input = {
        bytes: Buffer.from(`<!doctype html><html><body>
          <table class="BoxInfoCard">
            ${course("054443 - SYNTHETIC TEACHING LANG")}
            ${row("Cfu", "5.00")}
            ${row("Teaching language", rawLanguage)}
          </table>
          ${topics}${outcomes}
        </body></html>`),
        contentType: "text/html; charset=utf-8",
        url: "https://fixture.invalid/",
      };

      const result = await extractDocument(input, polimiExtractionProfile);

      expect(result.fields.languages).toEqual([]);
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(
        result.fragments.find((fragment) => fragment.field === "languages")
          ?.text,
      ).toBe(rawLanguage);
    },
  );
});
