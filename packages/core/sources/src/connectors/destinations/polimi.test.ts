import { parse } from "node-html-parser";
import { parse as parseHtml, serialize } from "parse5";
import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { polimiExtractionProfile, polimiHtmlNormalizer } from "./polimi.ts";

const row = (label: string, value: string) =>
  `<tr><td>${label}</td><td>${value}</td></tr>`;
const course = (value: string) => row("Course", value);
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
    course("012345 - FIRST") + course("045678 - SECOND"),
  ])("blocks mixed course evidence in %s", async (rows) => {
    const result = await extractDocument(guide(rows), polimiExtractionProfile);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:code:multiple_course_codes",
    );
    expect(result.fragments).toEqual([]);
    expect(result.fields.code).toBeNull();
    expect(result.fields.title).toBeNull();
  });

  it.each([
    course("012345 - FIRST") + course("012345 - SECOND"),
    course("012345 - FIRST") + row("Course Title", "SECOND"),
    course("012345 -"),
    course("012345 -<br>PARTIAL"),
    course("012345 - PART-<br>IAL"),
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
    expect(polimiHtmlNormalizer.version).toBe("polimi-scheda-html-norm@1.1.0");
    expect(result.extractorVersion).toBe(
      "rules@1.0.0+polimi-scheda-html@1.2.0",
    );
  });
});
