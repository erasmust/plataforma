import { parse } from "node-html-parser";
import { parse as parseHtml5, serialize } from "parse5";
import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import type { ExtractionOutput } from "../../extraction/types.ts";
import { bergenExtractionProfile } from "./bergen.ts";
import { aghConnector, aghExtractionProfile } from "./sylabus-pl.ts";

const htmlInput = (html: string) => ({
  bytes: new TextEncoder().encode(`<main>${html}</main>`),
  contentType: "text/html; charset=utf-8",
});

const bergenGuide = (declarations: string) =>
  htmlInput(`
    <h1>Synthetic guide</h1>
    <dl><dt>Course code</dt><dd>SYN01</dd><dt>ECTS credits</dt><dd>4</dd></dl>
    ${declarations}
    <h2>Objectives and Content</h2><p>Compare search algorithms.</p>
  `);

const structural = (...positions: number[]) =>
  ["body", ...positions.map((position) => `:nth-child(${position})`)].join(
    " > ",
  );

function evidenceFor(
  extraction: ExtractionOutput,
  field: "period" | "languages",
) {
  return extraction.fragments
    .filter((fragment) => fragment.field === field)
    .map(({ text, locator }) => {
      const { section, selector, startOffset, endOffset } = locator;
      expect(locator.page).toBeNull();
      const body = extraction.document.sections.find(
        ({ heading }) => heading === section,
      )?.text;
      expect(body?.slice(startOffset, endOffset)).toBe(text);
      return { text, section, selector };
    });
}

function expectOriginalNode(
  input: ReturnType<typeof htmlInput>,
  selector: string | null | undefined,
  id: string,
) {
  const original = parse(
    serialize(
      parseHtml5(new TextDecoder().decode(input.bytes), {
        scriptingEnabled: false,
      }),
    ),
  );
  expect(selector).toMatch(/^body(?: > :nth-child\(\d+\))+$/);
  const matches = original.querySelectorAll(selector ?? "");
  expect(matches.map((node) => node.getAttribute("id"))).toEqual([id]);
}

describe("Bergen field evidence", () => {
  it("preserves the section fallback for an unlocatable FU-05 code value", async () => {
    const extraction = await extractDocument(
      htmlInput(`
        <h3>Synthetic guide</h3><dl><dt>Course code</dt>
        <noscript></dl></noscript><dd>SYN01</dd></dl>
      `),
      bergenExtractionProfile,
    );
    expect(extraction.extractorVersion).toBe(
      "rules@1.0.0+bergen-uib-html@1.4.2",
    );
    expect(extraction.fields.code).toBe("SYN01");
    expect(
      extraction.fragments.find(({ field }) => field === "code"),
    ).toMatchObject({
      text: "SYN01",
      locator: { section: "Synthetic guide", selector: structural(1, 1) },
    });
  });

  it.each([
    [
      "the head moves a decoy into the body in only one scripting mode",
      "<head><noscript><img></noscript></head>",
      "<dl><dt>Semester</dt><dd>Spring</dd></dl><dl><dt>Other</dt><dd>Autumn</dd></dl>",
    ],
    [
      "HTML recovery drops the declaration node",
      "<head></head>",
      "<select><dl><dt>Semester</dt><dd>Spring</dd></dl></select>",
    ],
  ])("abstains when %s", async (_reason, head, body) => {
    const extraction = await extractDocument(
      {
        bytes: new TextEncoder().encode(
          `<html>${head}<body><main><h1>Test</h1>${body}</main></body></html>`,
        ),
        contentType: "text/html; charset=utf-8",
      },
      bergenExtractionProfile,
    );
    expect(extraction.fields.period).toBeNull();
    expect(extraction.qualityReport.needsReview).toBe(true);
    expect(extraction.qualityReport.reasons).toContain(
      "doubtful:period:unlocatable_evidence",
    );
    const evidence = evidenceFor(extraction, "period");
    expect(evidence).toEqual([
      { text: "Spring", section: "Test", selector: null },
    ]);
  });

  it("preserves evidence when noscript does not affect the anchor", async () => {
    const input = {
      bytes: new TextEncoder().encode(
        '<html><head><noscript><meta name="topic" content="course"></noscript></head><body><main><h1>Test</h1><dl><dt>Semester</dt><dd id="claim">Spring</dd></dl></main></body></html>',
      ),
      contentType: "text/html; charset=utf-8",
    };
    const extraction = await extractDocument(input, bergenExtractionProfile);
    expect(extraction.fields.period).toBe("Spring");
    expectOriginalNode(
      input,
      evidenceFor(extraction, "period")[0]?.selector,
      "claim",
    );
  });

  it("keeps a requested language in review with a literal citation", async () => {
    const extraction = await extractDocument(
      bergenGuide(`
        <dl><dt>Teaching language</dt><dd id="language">English, Norwegian if requested</dd></dl>
      `),
      bergenExtractionProfile,
    );

    expect(extraction.extractorVersion).toContain("bergen-uib-html@1.4.2");
    expect(extraction.fields.languages).toEqual([]);
    expect(extraction.qualityReport.needsReview).toBe(true);
    expect(extraction.qualityReport.reasons).toEqual([
      "doubtful:languages:conditional_language",
    ]);
    expect(evidenceFor(extraction, "languages")).toEqual([
      {
        text: "English, Norwegian if requested",
        section: "Synthetic guide",
        selector: structural(1, 3, 2),
      },
    ]);
  });

  it.each([
    ["Irregular. Autumn if enough students register.", true],
    ["Spring", false],
  ])(
    "retains both semester declarations when the section says %s",
    async (instruction, conditional) => {
      const extraction = await extractDocument(
        bergenGuide(`
        <dl><dt>Teaching semesters</dt><dd id="summary">Autumn</dd></dl>
        <h2 id="instruction">Semester of Instruction</h2><p>${instruction}</p>
      `),
        bergenExtractionProfile,
      );

      expect(extraction.fields.period).toBeNull();
      expect(extraction.qualityReport.needsReview).toBe(true);
      expect(extraction.qualityReport.reasons).toEqual([
        "doubtful:period:conflicting_values",
        ...(conditional ? ["doubtful:period:conditional_period"] : []),
      ]);
      expect(evidenceFor(extraction, "period")).toEqual([
        {
          text: "Autumn",
          section: "Synthetic guide",
          selector: structural(1, 3, 2),
        },
        {
          text: instruction,
          section: "Semester of Instruction",
          selector: structural(1, 4),
        },
      ]);
    },
  );

  it("keeps agreeing semesters and unconditional languages as declared", async () => {
    const extraction = await extractDocument(
      bergenGuide(`
        <dl>
          <dt>Teaching semesters</dt><dd id="summary">Autumn</dd>
          <dt>Teaching language</dt><dd>English, Norwegian</dd>
        </dl>
        <h2 id="instruction">Semester of Instruction</h2><p>autumn</p>
        <h2>Assessment Semester</h2><p>Spring</p>
      `),
      bergenExtractionProfile,
    );

    expect(extraction.fields.period).toBe("Autumn");
    expect(extraction.fields.languages).toEqual(["English", "Norwegian"]);
    expect(extraction.qualityReport.needsReview).toBe(false);
    expect(evidenceFor(extraction, "period")).toEqual([
      {
        text: "Autumn",
        section: "Synthetic guide",
        selector: structural(1, 3, 2),
      },
      {
        text: "autumn",
        section: "Semester of Instruction",
        selector: structural(1, 4),
      },
    ]);
  });

  it("locates each semester claim inside its own labeled value", async () => {
    const extraction = await extractDocument(
      bergenGuide(`
        <dl>
          <dt>Teaching semesters</dt><dd id="summary">Autumn if scheduled</dd>
          <dt>Semester of Instruction</dt><dd id="instruction">Autumn</dd>
        </dl>
      `),
      bergenExtractionProfile,
    );

    expect(extraction.fields.period).toBeNull();
    expect(extraction.qualityReport.reasons).toContain(
      "doubtful:period:conflicting_values",
    );
    const instruction = extraction.fragments.find(
      ({ locator }) => locator.selector === structural(1, 3, 4),
    );
    const section = extraction.document.sections.find(
      ({ heading }) => heading === "Synthetic guide",
    );
    const declaration = "Semester of Instruction: Autumn";
    expect(instruction?.locator.startOffset).toBe(
      (section?.text.indexOf(declaration) ?? -1) +
        declaration.indexOf("Autumn"),
    );
  });

  it("withholds a conditional semester even without a summary declaration", async () => {
    const extraction = await extractDocument(
      bergenGuide(`
        <h2 id="instruction">Semester of Instruction</h2><p>Spring if scheduled.</p>
      `),
      bergenExtractionProfile,
    );

    expect(extraction.fields.period).toBeNull();
    expect(extraction.qualityReport.needsReview).toBe(true);
    expect(extraction.qualityReport.reasons).toEqual([
      "doubtful:period:conditional_period",
    ]);
    expect(evidenceFor(extraction, "period")).toEqual([
      {
        text: "Spring if scheduled.",
        section: "Semester of Instruction",
        selector: structural(1, 3),
      },
    ]);
  });

  it("does not infer a teaching semester from the URL or assessment period", async () => {
    const extraction = await extractDocument(
      {
        ...bergenGuide("<h2>Assessment Semester</h2><p>Spring</p>"),
        sourceUrl: "https://university.test/courses/syn01?start_semester=2027V",
      },
      bergenExtractionProfile,
    );

    expect(extraction.fields.period).toBeNull();
    expect(extraction.qualityReport.missingFields).toContain("period");
    expect(evidenceFor(extraction, "period")).toEqual([]);
  });

  it("preserves a conditional heading and uses a selector free of source attributes", async () => {
    const input = bergenGuide(`
      <dl><dt>Teaching semesters</dt><dd>TBD</dd></dl>
      <div id="parent@example.test">
        <h2 id="synthetic@example.test">Semester of Instruction (if scheduled)</h2>
        <p>Spring</p>
      </div>
    `);
    const extraction = await extractDocument(input, bergenExtractionProfile);
    expect(extraction.fields.period).toBeNull();
    expect(extraction.qualityReport.reasons).toContain(
      "doubtful:period:conditional_period",
    );
    const evidence = evidenceFor(extraction, "period");
    expect(evidence.map(({ text }) => text)).toEqual(["TBD", "Spring"]);
    expectOriginalNode(input, evidence[1]?.selector, "synthetic@example.test");
    expect(JSON.stringify(extraction)).not.toContain("example.test");
  });

  it("keeps a negative season declaration in review", async () => {
    const extraction = await extractDocument(
      bergenGuide(
        "<h2>Semester of Instruction</h2><p>Not offered in Autumn</p>",
      ),
      bergenExtractionProfile,
    );
    expect(extraction.fields.period).toBeNull();
    expect(extraction.qualityReport.reasons).toContain(
      "doubtful:period:conditional_period",
    );
    expect(evidenceFor(extraction, "period").map(({ text }) => text)).toEqual([
      "Not offered in Autumn",
    ]);
  });

  it.each([
    ["<dl><dt>Semester</dt><dd>Autumn</dd></dl>", ["Autumn"]],
    [
      "<table><tr><td>Semester</td><td>Autumn</td><td>Teaching semesters</td><td>Autumn</td></tr></table>",
      ["Autumn", "Autumn"],
    ],
  ])(
    "counts only the explicit declarations when the heading wraps %s",
    async (body, citations) => {
      const extraction = await extractDocument(
        bergenGuide(`<h2>Semester of Instruction</h2>${body}`),
        bergenExtractionProfile,
      );
      expect(extraction.fields.period).toBe("Autumn");
      expect(extraction.qualityReport.needsReview).toBe(false);
      expect(evidenceFor(extraction, "period").map(({ text }) => text)).toEqual(
        citations,
      );
    },
  );

  it.each([
    ["Autumn", "Autumn.", true],
    ["Autumn, Spring", "Spring and Autumn.", true],
    ["Autumn / Spring", "Spring; Autumn", true],
    ["Autumn & Spring", "Spring\nAutumn", true],
    ["Autumn", "Autumn and Spring", false],
    ["Autumn", "Fall", false],
    ["Autumn", "Autumn 2030", false],
    ["Autumn, Spring", "Autumn–Spring", false],
  ])(
    "compares %s and %s without inferring seasons",
    async (summary, detail, agree) => {
      const extraction = await extractDocument(
        bergenGuide(
          `<dl><dt>Teaching semesters</dt><dd>${summary}</dd></dl><h2>Semester of Instruction</h2><p>${detail}</p>`,
        ),
        bergenExtractionProfile,
      );
      expect(extraction.fields.period).toBe(agree ? summary : null);
      expect(extraction.qualityReport.needsReview).toBe(!agree);
      expect(evidenceFor(extraction, "period").map(({ text }) => text)).toEqual(
        [summary, detail],
      );
    },
  );

  it.each([
    ["<p id=claim>Teaching semesters:Autumn</p>", "Teaching semesters:"],
    [
      "<table><tr><td>Other</td><td>Autumn</td><td>Teaching semesters</td><td id=claim>Autumn</td></tr></table>",
      "Teaching semesters | ",
    ],
    [
      "<table><tr><td>Other</td><td>Autumn synthetic@example.test</td><td>Teaching semesters</td><td id=claim>Autumn</td></tr></table>",
      "Teaching semesters | ",
    ],
  ])(
    "locates the declared value rather than earlier prose in %s",
    async (markup, prefix) => {
      const input = bergenGuide(
        `<p>Autumn is referenced here.</p><p>synthetic@example.test</p>${markup}`,
      );
      const extraction = await extractDocument(input, bergenExtractionProfile);
      expect(extraction.fields.period).toBe("Autumn");
      const period = extraction.fragments.find(
        ({ field }) => field === "period",
      );
      const section = extraction.document.sections[0]?.text ?? "";
      expect(period?.locator.startOffset).toBe(
        section.indexOf(prefix) + prefix.length,
      );
      expectOriginalNode(input, period?.locator.selector, "claim");
    },
  );

  it.each(["Norwegian if requested", "Norwegian on request"])(
    "keeps an independent language qualification in the detail %s",
    async (detail) => {
      const extraction = await extractDocument(
        bergenGuide(
          `<dl><dt>Teaching language</dt><dd>Norwegian</dd></dl><h2>Language of Instruction</h2><p>${detail}</p>`,
        ),
        bergenExtractionProfile,
      );
      expect(extraction.fields.languages).toEqual([]);
      expect(extraction.qualityReport.reasons).toContain(
        "doubtful:languages:conditional_language",
      );
      expect(
        evidenceFor(extraction, "languages").map(({ text }) => text),
      ).toEqual(["Norwegian", detail]);
    },
  );

  it("compares languages as sets while keeping both original citations", async () => {
    const extraction = await extractDocument(
      bergenGuide(
        "<dl><dt>Teaching language</dt><dd>Norwegian, English</dd></dl><h2>Language of Instruction</h2><p>English / Norwegian</p>",
      ),
      bergenExtractionProfile,
    );
    expect(extraction.fields.languages).toEqual(["Norwegian", "English"]);
    expect(extraction.qualityReport.needsReview).toBe(false);
    expect(
      evidenceFor(extraction, "languages").map(({ text }) => text),
    ).toEqual(["Norwegian, English", "English / Norwegian"]);
  });

  it("keeps independent repeated citations for the persistence layer to batch", async () => {
    const count = 11_000;
    const input = bergenGuide(
      `<dl>${"<dt>Teaching semesters</dt><dd>Autumn</dd>".repeat(count)}</dl>`,
    );
    const extraction = await extractDocument(input, bergenExtractionProfile);
    const periods = extraction.fragments.filter(
      ({ field }) => field === "period",
    );
    expect(extraction.fields.period).toBe("Autumn");
    expect(periods).toHaveLength(count);
    expect(
      new Set(periods.map(({ locator }) => locator.startOffset)).size,
    ).toBe(count);
  });
});

describe("AGH field evidence", () => {
  it.each(["", "SYNTHETIC STAFF VALUE"])(
    "reads Period after a staff block with lecturer value %j",
    async (lecturer) => {
      const input = htmlInput(`
        <h1>Synthetic guide</h1>
        <div class="head-teachers"><div>Lecturer</div><div>${lecturer}</div></div>
        <table>
          <tr><td id="period"><div class="row_header">Period</div><div>Semester 3</div></td></tr>
          <tr><td>Course coordinator</td><td>SYNTHETIC COORDINATOR VALUE</td></tr>
        </table>
      `);
      const extraction = await extractDocument(input, aghExtractionProfile);
      const normalized = await aghConnector.normalizer.normalize({
        ...input,
        url: "https://university.test/synthetic.html",
      });

      expect(extraction.extractorVersion).toContain("agh-sylabus-html@1.4.2");
      expect(aghConnector.normalizer.version).toBe(
        "agh-sylabus-html-norm@1.3.1",
      );
      expect(extraction.fields.period).toBe("Semester 3");
      expect(evidenceFor(extraction, "period")).toEqual([
        {
          text: "Semester 3",
          section: "Synthetic guide",
          selector: structural(1, 3, 1, 1, 1),
        },
      ]);
      expect(extraction.pii.breakdown.sections).toBeGreaterThan(0);
      expect(normalized).toContain("Period\nSemester 3");
      expect(normalized).not.toMatch(/lecturer|SYNTHETIC .* VALUE/i);
      expect(JSON.stringify(extraction)).not.toMatch(
        /lecturer|SYNTHETIC .* VALUE/i,
      );
    },
  );

  it("leaves Period missing when the table supplies no value", async () => {
    const extraction = await extractDocument(
      htmlInput(`
        <h1>Synthetic guide</h1>
        <div class="head-teachers"><div>Lecturer</div><div></div></div>
        <table><tr><td><div class="row_header">Period</div></td></tr></table>
        <h2>Program content</h2><p>Builds on work from Semester 3.</p>
      `),
      aghExtractionProfile,
    );

    expect(extraction.fields.period).toBeNull();
    expect(extraction.qualityReport.missingFields).toContain("period");
    expect(evidenceFor(extraction, "period")).toEqual([]);
  });

  it.each(["Semester 3", "Semester 4"])(
    "keeps both explicit periods when the second says %s",
    async (second) => {
      const input = htmlInput(`
      <h1>Synthetic guide</h1>
      <div class="head-teachers"><div>Lecturer</div></div>
      <div>
        <p>Prerequisite: Semester 3.</p>
        <table><tr><td id="first@example.test"><div class="row_header">Period</div><div>Semester 3</div></td></tr></table>
        <table><tr><td id="second"><div class="row_header">Period</div><div>${second}</div></td></tr></table>
      </div>
      <div><table><tr><td>Other</td></tr></table></div>
    `);
      const extraction = await extractDocument(input, aghExtractionProfile);
      expect(extraction.fields.period).toBe(
        second === "Semester 3" ? second : null,
      );
      expect(
        extraction.qualityReport.reasons.includes(
          "doubtful:period:conflicting_values",
        ),
      ).toBe(second !== "Semester 3");
      const evidence = evidenceFor(extraction, "period");
      expect(evidence.map(({ text }) => text)).toEqual(["Semester 3", second]);
      expectOriginalNode(input, evidence[0]?.selector, "first@example.test");
      expectOriginalNode(input, evidence[1]?.selector, "second");
      const first = extraction.fragments.find(
        ({ field }) => field === "period",
      );
      const section = extraction.document.sections[0]?.text ?? "";
      expect(first?.locator.startOffset).toBe(
        section.indexOf("Period\n") + "Period\n".length,
      );
      expect(JSON.stringify(extraction)).not.toContain("first@example.test");
    },
  );
});
