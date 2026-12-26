import { parse } from "node-html-parser";
import { parse as parseHtml, serialize } from "parse5";
import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { jonkopingConnector } from "./jonkoping.ts";

const { extractionProfile, normalizer } = jonkopingConnector;
const subject = "Graph Models, Level II";
const heading = "Course syllabus";
const example = "<p>Group project, 3 hp</p>";
const marked = (name = subject) =>
  `<p class="huvudBenamning">${name}, 6 hp</p>`;
const labelled = (name = subject) =>
  `<dl><dt>Course title</dt><dd>${name}</dd></dl>`;
const credits = "<dl><dt>Credits</dt><dd>6 hp</dd></dl>";

async function inspect(body: string, title = heading) {
  const html = `<!doctype html><html><body><main>
    <h1>${title}</h1>${body}${credits}
    <h2>Details</h2><p>Course code: SYN401</p>
    <h2>Content</h2><p>Directed graphs.</p></main></body></html>`;
  const input = {
    bytes: Buffer.from(html),
    contentType: "text/html; charset=utf-8",
    url: "https://fixture.invalid/syllabus",
  };
  const result = await extractDocument(input, extractionProfile);
  const quotes = result.fragments.filter(({ field }) => field === "title");
  // Original CSS paths include browser-inserted elements such as tbody.
  return { result, quotes, root: parse(serialize(parseHtml(html))), input };
}

function expectMissing({
  result,
  quotes,
}: Awaited<ReturnType<typeof inspect>>) {
  expect(result.fields.title).toBeNull();
  expect(quotes).toEqual([]);
  expect(result.qualityReport.missingFields).toContain("title");
  expect(result.qualityReport.needsReview).toBe(true);
}

function expectLocated(
  { result, quotes, root }: Awaited<ReturnType<typeof inspect>>,
  selector: string,
) {
  expect(result.fields.title).toBe(subject);
  expect(quotes.map(({ text }) => text)).toEqual([subject]);
  const locator = quotes[0]?.locator;
  if (!locator?.selector) throw new Error("Missing original title selector");
  const matches = root.querySelectorAll(locator.selector);
  expect(matches).toHaveLength(1);
  expect(matches[0] === root.querySelector(selector)).toBe(true);
  expect(matches[0]?.text.slice(locator.startOffset, locator.endOffset)).toBe(
    subject,
  );
}

describe("FU-04 · course title evidence", () => {
  it.each([
    "",
    example,
    `<aside>${example}</aside>`,
    `<blockquote>${example}</blockquote>`,
    "<div><span>Coursework, 3 credits</span></div>",
    `<p>Course code: SYN401</p>${example}`,
    "<p>Modeller, 6 högskolepoäng</p>",
    "<h2>Course literature</h2><p>Title: Graphs, 3 hp</p>",
  ])(
    "keeps independent credits without promoting %s to a title",
    async (body) => {
      const observed = await inspect(body);
      expect(observed.result.fields.credits).toEqual({
        value: "6",
        system: "hp",
        raw: "6 hp",
      });
      expect(
        observed.result.fragments
          .filter((f) => f.field === "credits")
          .map((f) => f.text),
      ).toEqual(["6 hp"]);
      expectMissing(observed);
    },
  );

  it.each([
    [marked(), ".huvudBenamning"],
    [example + marked(), ".huvudBenamning"],
    [labelled(), "dd"],
    [example + labelled(), "dd"],
    [`<h2>Metadata</h2><p>Course code: SYN401</p>${labelled()}`, "dd"],
    [`<p>${subject}, 6 hp</p><h2>Metadata</h2>${labelled()}`, "dd"],
    [`<p>Course title: ${subject}</p>`, "p"],
    [`<table><tr><th>Course title</th><td>${subject}</td></tr></table>`, "td"],
    [
      `<p><span class="huvudBenamning">${subject}, 6 credits</span></p>`,
      "span",
    ],
  ])("cites the original title element in %s", async (body, selector) => {
    expectLocated(await inspect(body), selector);
  });

  it("uses the course heading when it identifies the subject", async () => {
    expectLocated(await inspect("", subject), "h1");
  });

  it.each([
    `<aside><h2>${heading}</h2>${marked()}</aside>`,
    `<blockquote>${labelled()}</blockquote>`,
    `<section>${marked()}</section>`,
    `<div role="note">${labelled()}</div>`,
    `<div lang="sv-SE">${marked()}</div>`,
    labelled('<span role="note">Other</span>'),
    marked('<span lang="sv">Modeller</span>'),
    "<dl><dt>Course title</dt><dd>Graphs</dd><dd>Models</dd></dl>",
    '<p class="huvudBenamning">Graphs  and Models, 6 hp</p>',
    "<p>Course title: Course</p>",
    '<p class="huvudBenamning">Graphs, 6</p><aside>hp</aside>',
    `<p>See <span class="huvudBenamning">${subject}, 6 hp</span></p>`,
    `<h2>Course literature</h2>${labelled()}`,
    `<h2>Course literature</h2>${marked()}`,
    `<h1>${subject}</h1>`,
    marked() + marked("Other"),
    labelled() + labelled("Other"),
    marked() + labelled("Other"),
  ])("withholds ambiguous or unrelated evidence in %s", async (body) => {
    expectMissing(await inspect(body));
  });

  it("ignores independent labels and translated headings around a real title", async () => {
    const body = `<aside>${labelled("Other")}</aside>
      <p lang="sv" class="huvudBenamning">Modeller, 6 hp</p>
      ${marked()}<h2>Course literature</h2>${labelled("Book")}`;
    expectLocated(await inspect(body), "main > p:not([lang])");
  });

  it("withholds conflicting primary headings and labelled titles", async () => {
    expectMissing(await inspect(labelled("Other"), subject));
  });

  it("does not borrow a title from a removed staff block", async () => {
    const staff = '<p class="examiner">Fictional marker, 3 hp</p>';
    const observed = await inspect(staff + marked());
    expectLocated(observed, ".huvudBenamning");
    const projection = await normalizer.normalize(observed.input);
    expect(projection).toBeTruthy();
    expect(JSON.stringify([observed.result, projection])).not.toContain(
      "Fictional marker",
    );
  });
});
