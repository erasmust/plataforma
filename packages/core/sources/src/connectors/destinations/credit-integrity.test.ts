import { parse } from "node-html-parser";
import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import type { ConnectorExtractionProfile } from "../../extraction/types.ts";
import { bergenExtractionProfile } from "./bergen.ts";
import { jonkopingExtractionProfile } from "./jonkoping.ts";

const contact = "office@example.invalid";
const ects = (value: string) =>
  `<dl><dt>ECTS credits</dt><dd>${value}</dd></dl>`;
const amount = ects("6 ECTS");
const selected = '<span class="course-credits">4.5 hp</span>';
const title = "Synthetic Networks, 4,50 hp";
const markedTitle = `<p class="huvudBenamning">${title}</p>`;

async function guide(profile: ConnectorExtractionProfile, body: string) {
  const html = `<html><body><main>${body}
    <h2>Details</h2><p>Course code: SYN01</p>
    <h2>Content</h2><p>Graph traversal.</p></main></body></html>`;
  const result = await extractDocument(
    { bytes: Buffer.from(html), contentType: "text/html; charset=utf-8" },
    profile,
  );
  const quotes = result.fragments.filter(({ field }) => field === "credits");
  if (body.includes(contact))
    expect(result.pii.totalRemoved).toBeGreaterThan(0);
  expect(JSON.stringify(quotes)).not.toContain(contact);
  return { ...result, quotes, html };
}

const bergen = (body: string) =>
  guide(bergenExtractionProfile, `<h1>Synthetic Networks</h1>${body}`);
const syllabus = (body: string) =>
  guide(jonkopingExtractionProfile, `<h1>COURSE SYLLABUS</h1>${body}`);

type Guide = Awaited<ReturnType<typeof guide>>;

function expectWithheld({ fields, qualityReport, quotes }: Guide) {
  expect({
    credits: fields.credits,
    needsReview: qualityReport.needsReview,
    quotes: quotes.map(({ text }) => text),
  }).toEqual({ credits: null, needsReview: true, quotes: [] });
  expect(qualityReport.missingFields).toContain("credits");
}

function expectLocated(result: Guide, heading: string | null, raw: string) {
  expect(result.qualityReport.needsReview).toBe(false);
  expect(result.quotes.map(({ text }) => text)).toEqual([raw]);
  for (const { locator } of result.quotes) {
    expect(locator.section).toBe(heading);
    if (!locator.selector) throw new Error("Missing credit selector");
    const node = parse(result.html).querySelector(locator.selector);
    expect(node, locator.selector).not.toBeNull();
    const section = result.document.sections.find((s) => s.heading === heading);
    if (locator.selector !== section?.selector)
      expect(node?.text).toContain(raw);
    const source = heading ? section : node;
    expect(source?.text.slice(locator.startOffset, locator.endOffset)).toBe(
      raw,
    );
  }
}

describe("DEF-04 · damaged HTML credit evidence", () => {
  it.each(["For illustrative purposes, 8 hp", "Synthetic Subject, 7,25 hp"])(
    "does not accept an uncorroborated title suffix in %s",
    async (line) => expectWithheld(await syllabus(`<p>${line}</p>`)),
  );

  it.each([
    `<p>−<br>${selected}</p>`,
    `<p>2 × ${selected}</p>`,
    `<p>${selected}<br>∼ 8 hp</p>`,
    '<p>Credits: 5 hp</p><p><a href="tel:5550100">555 0100</a></p>',
  ])("does not isolate a quantity or quote a contact in %s", async (body) => {
    expectWithheld(await syllabus(body));
  });

  it("quotes the complete conflicting unit across a line break in its original paragraph", async () => {
    const result = await syllabus(
      '<p>Summary</p><p><span class="course-credits">5</span><br>CP</p>',
    );
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.reasons).toContain(
      "doubtful:credits:conflicting_values",
    );
    expect(result.quotes).toMatchObject([
      {
        text: "5\nCP",
        locator: {
          section: "COURSE SYLLABUS",
          startOffset: 8,
          endOffset: 12,
        },
      },
    ]);
    const selector = result.quotes[0]?.locator.selector;
    expect(selector && parse(result.html).querySelector(selector)?.text).toBe(
      "5\nCP",
    );
  });

  it.each([
    [
      "a contact removal cuts off the second operand",
      ects(
        `6 ECTS<span class="contact-information"> + 2 ECTS ${contact}</span>`,
      ),
    ],
    [
      "a contact block takes a conflicting declaration with it",
      `<div class="contact-information"><p>${contact}</p>${ects("8 ECTS")}</div>${amount}`,
    ],
    [
      "scrubbing an email changes the credit value itself",
      ects(`6 ECTS ${contact}`),
    ],
    [
      "a three-cell declaration has no label-value pair",
      `<table><tr><th>ECTS credits</th><td>8</td><td>ECTS</td></tr></table>${amount}`,
    ],
  ])("withholds the surviving amount when %s", async (_, body) => {
    const result = await bergen(body);
    expectWithheld(result);
    expect(result.qualityReport.doubtfulFields).toContainEqual(
      expect.objectContaining({ field: "credits" }),
    );
  });

  it("does not place a selected operand at an earlier standalone example", async () => {
    const result = await guide(
      jonkopingExtractionProfile,
      `<h1>Example</h1><p>4.5 hp</p><h2>Allocation</h2><p>2 × ${selected}</p>`,
    );
    expectWithheld(result);
  });

  it("does not use a marked example to authenticate an earlier title", async () => {
    const result = await syllabus(
      `<p>${title}<span class="examiner"> ${contact}</span></p>
        <h2>Example</h2>${markedTitle}`,
    );
    expectWithheld(result);
  });

  it("does not infer hp from uncorroborated syllabus prose", async () => {
    expectWithheld(await syllabus("<p>For the laboratory alone, 4,50 hp</p>"));
  });
});

describe("DEF-04 · intact HTML credit evidence", () => {
  it("keeps a marked decimal title with a literal section offset", async () => {
    const result = await syllabus(
      '<p class="huvudBenamning">Synthetic Subject, 7,25 hp</p>',
    );
    expect(result.fields.credits).toEqual({
      value: "7.25",
      raw: "7,25 hp",
      system: "hp",
    });
    expectLocated(result, "COURSE SYLLABUS", "7,25 hp");
  });

  it("deduplicates the same value inside a definition after an unrelated removal", async () => {
    const result = await guide(
      jonkopingExtractionProfile,
      `<h1>Synthetic subject</h1><p class="examiner">${contact}</p><dl><dt>Credits</dt><dd>${selected}</dd></dl>`,
    );
    expectLocated(result, "Synthetic subject", "4.5 hp");
  });

  it.each([
    ["a marked header", `${markedTitle}<h2>Example</h2><p>${title}</p>`],
    [
      "an independent course title",
      `<p>${title}</p><h2>Identity</h2><p>Course title: Synthetic Networks</p>`,
    ],
  ])("locates the exact hp suffix with %s", async (_, body) => {
    const result = await syllabus(body);
    expect(result.fields.credits).toEqual({
      value: "4.50",
      system: "hp",
      raw: "4,50 hp",
    });
    expectLocated(result, "COURSE SYLLABUS", "4,50 hp");
  });

  it("keeps the original pair when an unrelated contact is removed", async () => {
    const result = await bergen(
      `${amount}<p class="contact-information">${contact}</p>`,
    );
    expect(result.fields.credits).toEqual({
      value: "6",
      system: "ECTS",
      raw: "6 ECTS",
    });
    expectLocated(result, "Synthetic Networks", "6 ECTS");
  });

  it("does not extend the selected value into an independent academic section", async () => {
    const result = await guide(
      jonkopingExtractionProfile,
      `<h1>Allocation</h1><p>${selected}</p><h2>Example</h2><p>+ 2 hp</p>`,
    );
    expect(result.fields.credits).toEqual({
      value: "4.5",
      system: "hp",
      raw: "4.5 hp",
    });
    expectLocated(result, null, "4.5 hp");
  });
});
