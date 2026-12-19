import { parse } from "node-html-parser";
import { parse as parseHtml, serialize } from "parse5";
import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { polimiExtractionProfile, polimiHtmlNormalizer } from "./polimi.ts";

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

function guide(rows: string, after = "", before = "") {
  const html = `<!doctype html><html><body>${before}
    <table class="BoxInfoCard">${rows}
      ${row("Cfu", "5.00")}${row("Teaching language", "English")}
    </table>${after}<h2>Topics</h2><p>Synthetic models.</p>
    <h2>Expected learning outcomes</h2><p>Build a model.</p></body></html>`;
  return {
    bytes: Buffer.from(html),
    contentType: "text/html; charset=utf-8",
    url: "https://fixture.invalid/",
  };
}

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
    expect(polimiHtmlNormalizer.version).toBe("polimi-scheda-html-norm@1.2.0");
    expect(result.extractorVersion).toBe(
      "rules@1.0.0+polimi-scheda-html@1.2.0",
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
      ].join("\n"),
    );
  });
});
