import { parse } from "node-html-parser";
import { parse as parseHtml, serialize } from "parse5";
import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { computeFingerprints, sha256Hex } from "../../normalizer.ts";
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

async function inspect(body: string, title = heading, creditField = credits) {
  const html = `<!doctype html><html><body><main>
    <h1>${title}</h1>${body}${creditField}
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
  name = subject,
) {
  expect(result.fields.title).toBe(name);
  expect(quotes.map(({ text }) => text)).toEqual([name]);
  const locator = quotes[0]?.locator;
  if (!locator?.selector) throw new Error("Missing original title selector");
  const matches = root.querySelectorAll(locator.selector);
  expect(matches).toHaveLength(1);
  expect(matches[0] === root.querySelector(selector)).toBe(true);
  expect(matches[0]?.text.slice(locator.startOffset, locator.endOffset)).toBe(
    name,
  );
}

async function expectPublicCredit(
  { result, root, input }: Awaited<ReturnType<typeof inspect>>,
  selector: string,
) {
  expect(result.fields.credits).toEqual({
    value: "6",
    raw: "6 hp",
    system: "hp",
  });
  const quotes = result.fragments.filter((f) => f.field === "credits");
  expect(quotes.map(({ text }) => text)).toEqual(["6 hp"]);
  const locator = quotes[0]?.locator;
  if (!locator?.selector) throw new Error("Missing original credit selector");
  const nodes = root.querySelectorAll(locator.selector);
  expect(nodes).toHaveLength(1);
  expect(nodes[0] === root.querySelector(selector)).toBe(true);
  const source = locator.section
    ? result.document.sections.find((s) => s.heading === locator.section)
    : nodes[0];
  expect(source?.text.slice(locator.startOffset, locator.endOffset)).toBe(
    "6 hp",
  );
  const projection = await normalizer.normalizeForCapture?.(input);
  expect(projection?.partial).toBe(false);
  return projection?.text;
}

describe("FU-04 · course title evidence", () => {
  const firstLine = `<p>${subject}, 9 hp</p>`;
  const code = "<p>Course code: SYN401</p>";
  const literature = "<h2>Course literature</h2>";
  const inline = `<span class="huvudBenamning">${subject}</span>`;
  const publicTitle = `<p class="huvudBenamning">${subject}</p>`;
  const bareAmount = '<p class="course-credits">6</p>';
  const removedOperand = '<p class="course-credits examiner">+ 2 hp</p>';
  const splitCopy = '<p class="course-credits examiner">6<br>hp</p>';

  it.each([
    ["<p>+ (</p>", "<br>hp", "<p>)</p>"],
    ["<p>(</p>", "<br>hp", "<p>)</p>"],
    ["<p>+</p>", "<br>hp", ""],
    ['<p>+</p><p class="course-credits examiner">9 hp</p>', "<br>hp", ""],
    ["<p>+</p>", "", ""],
    ["<p>+</p>", " hp", ""],
    ["", "<br>hp", "<p>.5 hp</p>"],
    ["", "<br>hp", "<p>) + 2 hp</p>"],
  ])(
    "marks a removed operand between %s and its remaining context (%s, %s) as partial",
    async (before, unit, after) => {
      const body = publicTitle + credits + before;
      const empty = await inspect(body + after, heading, "");
      const fingerprints = [];
      for (const amount of ["2", "8"]) {
        const operand = `<p class="course-credits examiner">${amount}${unit}</p>`;
        const observed = await inspect(body + operand + after, heading, "");
        expectLocated(observed, ".huvudBenamning");
        const { result, input } = observed;
        expect(result.fields.code).toBe("SYN401");
        expect(result.pii.totalRemoved).toBeGreaterThan(0);
        expect(result.document.sections.map((s) => s.text)).toEqual(
          empty.result.document.sections.map((s) => s.text),
        );
        expect(result.fields.credits).toBeNull();
        expect(result.fragments.filter((f) => f.field === "credits")).toEqual(
          [],
        );
        const fp = await computeFingerprints(input, normalizer);
        expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
        expect(result.qualityReport.reasons).toContain(
          "doubtful:credits:unlocatable_evidence",
        );
        const projection = await normalizer.normalizeForCapture?.(input);
        expect(projection?.partial).toBe(true);
        expect(projection?.text).not.toContain('"field":"credits"');
        expect(fp.normalizedTextSha256).toBe(sha256Hex(projection?.text ?? ""));
        fingerprints.push(fp);
      }
      expect(fingerprints[0]?.fileSha256).not.toBe(fingerprints[1]?.fileSha256);
      expect(fingerprints[0]?.normalizedTextSha256).toBe(
        fingerprints[1]?.normalizedTextSha256,
      );
    },
  );

  const beforeCut = publicTitle + credits;
  it.each([
    [beforeCut, "<p>) + 2 hp: extra component</p>", true],
    [beforeCut, "<p>+ 2 hp: extra component</p>", false],
    [beforeCut, "<p>and 2 hp: extra component</p>", false],
    [beforeCut, "<p>and: extra component</p>", false],
    [beforeCut, "<p>.5 hp: extra component</p>", false],
    ['<p class="huvudBenamning">+</p>', credits, true],
    ['<p class="huvudBenamning">(</p>', `<p>)</p>${credits}`, true],
  ] as const)(
    "detects the removed operand between %s and %s even with field markup",
    async (before, after, acceptsClean) => {
      const clean = await inspect(before + after, heading, "");
      if (acceptsClean) await expectPublicCredit(clean, "dd");
      else {
        expect(clean.result.fields.credits).toBeNull();
        expect(clean.result.qualityReport.reasons).toContain(
          "doubtful:credits:unparseable_credits",
        );
      }
      const baseline = await computeFingerprints(clean.input, normalizer);
      expect(baseline.normalizerVersion).toBe(normalizer.version);
      const operand = '<p class="course-credits examiner">8<br>hp</p>';
      const { result, input } = await inspect(
        before + operand + after,
        heading,
        "",
      );
      expect(result.pii.totalRemoved).toBeGreaterThan(0);
      expect(result.document.sections.map((s) => s.text)).toEqual(
        clean.result.document.sections.map((s) => s.text),
      );
      expect(result.fields.title).toBe(clean.result.fields.title);
      expect(result.fields.credits).toBeNull();
      expect(result.fragments.filter((f) => f.field === "credits")).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:credits:unlocatable_evidence",
      );
      const projection = await normalizer.normalizeForCapture?.(input);
      expect(projection?.partial).toBe(true);
      expect(projection?.text).not.toMatch(/8|"field":"credits"/);
      const fp = await computeFingerprints(input, normalizer);
      expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
      expect(fp.fileSha256).not.toBe(baseline.fileSha256);
      expect(fp.normalizedTextSha256).toBe(sha256Hex(projection?.text ?? ""));
    },
  );

  it.each([
    "<aside><p>+ 2 hp: extra component</p></aside>",
    "<dl><dt>) + 2 hp</dt><dd>extra component</dd></dl>",
    "<table><tr><th>) + 2 hp</th><td>extra component</td></tr></table>",
  ])("respects the independent HTML boundary of %s", async (tail) => {
    const clean = await inspect(beforeCut + tail, heading, "");
    const observed = await inspect(beforeCut + splitCopy + tail, heading, "");
    expect(await expectPublicCredit(observed, "dl:first-of-type dd")).toBe(
      await expectPublicCredit(clean, "dl:first-of-type dd"),
    );
  });

  it.each([
    "<p>(+ 2 hp)</p>",
    "<aside><p>+</p></aside>",
    "<p>Other information</p><p>+</p>",
    "<p>A separate note</p>",
  ])(
    "does not attach a discarded copy to an independent expression in %s",
    async (tail) => {
      const body = publicTitle + credits;
      const clean = await inspect(body + tail, heading, "");
      const observed = await inspect(body + splitCopy + tail, heading, "");
      expect(observed.result.fields.credits).toEqual(
        clean.result.fields.credits,
      );
      expect(await normalizer.normalizeForCapture?.(observed.input)).toEqual({
        text: await normalizer.normalize(clean.input),
        partial: false,
      });
    },
  );

  it.each([
    ["Networks A", ""],
    [subject, "<dl><dt>A topic</dt><dd>Graphs</dd></dl>"],
  ])(
    "keeps the public credit when a title or label contains an operator word (%s, %s)",
    async (name, label) => {
      const title = `<p class="huvudBenamning">${name}</p>`;
      const observed = await inspect(title + splitCopy + label);
      expect(observed.result.fields.title).toBe(name);
      await expectPublicCredit(observed, "dl:last-of-type dd");
    },
  );

  it.each([
    ["and: extra component", "<p>+ 2 hp</p>"],
    ["and: extra component", "<p>+</p><p>2 hp</p>"],
    ["and: extra component", "<p>) + 2 hp</p>"],
    ["Or: optional module", "<p>)</p><p>− 3 hp</p>"],
    ["A: Synthetic Graphs", "<p>+ 2 hp: component</p>"],
  ] as const)(
    "keeps the cut across the marked explanation %s before %s",
    async (name, tail) => {
      const body = `<p class="huvudBenamning">${name}</p>${tail}`;
      const clean = await inspect(body);
      const projection = await expectPublicCredit(clean, "dd");
      const baseline = await computeFingerprints(clean.input, normalizer);
      for (const copy of ["8 hp", "8<br>hp"]) {
        const observed = await inspect(
          `<p class="course-credits examiner">${copy}</p>${body}`,
        );
        const { result, input } = observed;
        expect(result.fields.title).toBe(name);
        expect(observed.quotes.map(({ text }) => text)).toEqual([name]);
        expect(result.pii.totalRemoved).toBeGreaterThan(0);
        expect(result.document.sections.map((s) => s.text)).toEqual(
          clean.result.document.sections.map((s) => s.text),
        );
        expect(result.fields.credits).toBeNull();
        expect(result.fragments.filter((f) => f.field === "credits")).toEqual(
          [],
        );
        expect(result.qualityReport.reasons).toContain(
          "doubtful:credits:unlocatable_evidence",
        );
        expect(await normalizer.normalizeForCapture?.(input)).toEqual({
          text: projection,
          partial: true,
        });
        const fp = await computeFingerprints(input, normalizer);
        expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
        expect(fp.normalizedTextSha256).toBe(baseline.normalizedTextSha256);
        expect(fp.fileSha256).not.toBe(baseline.fileSha256);
      }
    },
  );

  const contact =
    '<p class="examiner">Synthetic Reviewer audit-synth@example.invalid</p>';
  const numericTitle = "A 2027 cohort: Graphs";
  const numericParagraph = `<p class="huvudBenamning">${numericTitle}</p>`;
  const wholeCopy = '<p class="course-credits examiner">8 hp</p>';

  it.each([
    numericParagraph,
    '<p><span class="huvudBenamning">A <em>2027 cohort</em>: Graphs</span></p>',
  ])(
    "keeps both original citations after a separate contact before %s",
    async (title) => {
      const clean = await inspect(title);
      const projection = await expectPublicCredit(clean, "dd");
      const baseline = await computeFingerprints(clean.input, normalizer);
      for (const prefix of [
        contact,
        contact + wholeCopy,
        wholeCopy + contact,
        contact + splitCopy,
        splitCopy + contact,
      ]) {
        const observed = await inspect(prefix + title);
        const { result, input } = observed;
        expectLocated(observed, ".huvudBenamning", numericTitle);
        expect(result.pii.totalRemoved).toBeGreaterThan(0);
        expect(JSON.stringify(result)).not.toMatch(
          /Synthetic Reviewer|audit-synth|8 hp/,
        );
        expect(await expectPublicCredit(observed, "dd")).toBe(projection);
        expect(result.qualityReport.reasons).toEqual([]);
        const fp = await computeFingerprints(input, normalizer);
        expect(fp.fileSha256).not.toBe(baseline.fileSha256);
        expect(fp.normalizedTextSha256).toBe(baseline.normalizedTextSha256);
        expect(fp.normalizerVersion).toBe(normalizer.version);
      }
    },
  );

  it.each([
    '<p class="huvudBenamning">and: extra component</p><p>+ 2 hp</p>',
    '<p class="huvudBenamning">and: extra component</p><p>)</p><p>+</p><p>2 hp</p>',
    `${numericParagraph}<p>+ 2 hp</p>`,
    `<p>+ 2 hp</p>${numericParagraph}`,
    `<p>)</p><p>+</p><p>2 hp</p>${numericParagraph}`,
    '<p class="huvudBenamning">A 2027: Graphs</p>',
    '<p><span class="huvudBenamning">A 2027 cohort</span>: Graphs</p>',
    '<p><span class="huvudBenamning">A</span>: Graphs</p>',
  ])(
    "does not let a removed contact settle a possible cut before %s",
    async (body) => {
      const clean = await inspect(body);
      const baseline = await computeFingerprints(clean.input, normalizer);
      for (const prefix of [
        wholeCopy + contact,
        contact + splitCopy,
        splitCopy + contact,
      ]) {
        const observed = await inspect(prefix + body);
        const { result, input } = observed;
        if (clean.result.fields.title === null) expectMissing(observed);
        expect(result.fields.credits).toBeNull();
        expect(result.fragments.filter((f) => f.field === "credits")).toEqual(
          [],
        );
        expect(result.qualityReport.reasons).toContain(
          "doubtful:credits:unlocatable_evidence",
        );
        const fp = await computeFingerprints(input, normalizer);
        expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
        expect(fp.normalizedTextSha256).toBe(baseline.normalizedTextSha256);
      }
    },
  );

  it.each(["8 hp", "8<br>hp", "+ 2 hp"])(
    "keeps loose staff material %s under review before a numeric title",
    async (value) => {
      const { result, input } = await inspect(
        `<p class="examiner">${value}</p>${numericParagraph}`,
      );
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.reasons).toContain(
        "doubtful:credits:unlocatable_evidence",
      );
      expect(
        (await computeFingerprints(input, normalizer)).normalizerVersion,
      ).toBe(`${normalizer.version}+partial`);
    },
  );

  const independentFields = [
    ...[
      "A 2027 cohort: Graphs",
      "And 2027 cohorts: Graphs",
      "A 2027 cohort",
      "A (Synthetic Graphs)",
    ].map(
      (name) => [name, "", `<p class="huvudBenamning">${name}</p>`] as const,
    ),
    ...[
      "<aside><p>+ 2 hp</p></aside>",
      "<h2>Notes</h2><p>+ 2 hp</p>",
      "<dl><dt>+ 2 hp</dt><dd>extra component</dd></dl>",
      "<p>Independent note</p><p>+ 2 hp</p>",
    ].map(
      (tail) =>
        [
          "A: Synthetic Graphs",
          "",
          `<p class="huvudBenamning">A: Synthetic Graphs</p>${tail}`,
        ] as const,
    ),
    [
      "A: Synthetic Graphs",
      "",
      '<p class="huvudBenamning">A: Synthetic Graphs</p>',
    ],
    [
      "X: Synthetic Graphs",
      "",
      '<p><span class="huvudBenamning">X: <em>Synthetic Graphs</em></span></p>',
    ],
    ["Networks 2 A", '<p class="huvudBenamning">Networks 2 A</p>', ""],
    ["Networks 2 A", labelled("Networks 2 A"), ""],
    ["Networks 2, A", labelled("Networks 2, A"), ""],
    ["Networks 2 A", "<p>Networks 2 A</p>", labelled("Networks 2 A")],
    ["A", '<p class="huvudBenamning">A</p>', ""],
    [
      "A",
      '<dl><dt>Group</dt><dd>Graphs</dd></dl><p class="huvudBenamning">A</p>',
      "",
    ],
    [subject, publicTitle, "<dl><dt>A 2027 cohort</dt><dd>Graphs</dd></dl>"],
    [subject, publicTitle, "<p>A 2027 cohort: Graphs</p>"],
  ] as const;

  it.each(
    independentFields.flatMap(([name, title, metadata]) =>
      ["6 hp", "8 hp", "6<br>hp", "8<br>hp"].map((copy) => ({
        name,
        title,
        metadata,
        copy,
      })),
    ),
  )(
    "keeps the public credit across $copy between $title and $metadata",
    async ({ name, title, metadata, copy }) => {
      const clean = await inspect(title + metadata);
      const selector = "dl:last-of-type dd";
      const projection = await expectPublicCredit(clean, selector);
      const baseline = await computeFingerprints(clean.input, normalizer);
      const observed = await inspect(
        `${title}<p class="course-credits examiner">${copy}</p>${metadata}`,
      );
      const { result, input } = observed;
      expect(result.fields.title).toBe(name);
      expect(observed.quotes.map(({ text }) => text)).toEqual([name]);
      expect(result.pii.totalRemoved).toBeGreaterThan(0);
      const visible = (document: typeof result.document) =>
        document.sections.map(({ text, pairs }) => ({
          text,
          pairs: pairs.map(({ label, value }) => [label, value]),
        }));
      expect(visible(result.document)).toEqual(visible(clean.result.document));
      expect(await expectPublicCredit(observed, selector)).toBe(projection);
      expect(result.qualityReport.reasons).toEqual([]);
      const fp = await computeFingerprints(input, normalizer);
      expect(fp.fileSha256).not.toBe(baseline.fileSha256);
      expect(fp.normalizedTextSha256).toBe(baseline.normalizedTextSha256);
      expect(fp.normalizerVersion).toBe(normalizer.version);
    },
  );

  it.each([
    ["+ 2 hp: extra component", true],
    [") + 2 hp: extra component", true],
    ["and 2 hp: extra component", true],
    [".5 hp: extra component", true],
    ["+ 2 hp", true],
    ["and 2 hp", true],
    ["A 2", true],
    ["and 2 hours: extra component", true],
    ["and (2)", true],
    ["and (hp)", true],
    ["and (hours)", true],
    ["A: + 2", true],
    ["A: 2", true],
    ["A: hp", true],
    ["A: hours", true],
    ["A: Synthetic 2 + 3", true],
    ["A: Synthetic Graphs, 6 hp", true],
    ["A: Synthetic Graphs +", false],
    ["Graphs: 2 hp +", false],
    ["2.5 and", false],
    ["2 hp +", false],
  ] as const)(
    "keeps a removed operand next to an ambiguous marked name (%s, removed first %s) partial",
    async (name, removedFirst) => {
      const title = `<p class="huvudBenamning">${name}</p>`;
      const clean = await inspect(title);
      expect(clean.result.fields.credits?.value).toBe("6");
      const baseline = await computeFingerprints(clean.input, normalizer);
      expect(baseline.normalizerVersion).toBe(normalizer.version);
      const copy = '<p class="course-credits examiner">8<br>hp</p>';
      const { result, input } = await inspect(
        removedFirst ? copy + title : title + copy,
      );
      expect(result.pii.totalRemoved).toBeGreaterThan(0);
      expect(result.document.sections.map((s) => s.text)).toEqual(
        clean.result.document.sections.map((s) => s.text),
      );
      expect(result.fields.credits).toBeNull();
      expect(result.fragments.filter((f) => f.field === "credits")).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:credits:unlocatable_evidence",
      );
      const projection = await normalizer.normalizeForCapture?.(input);
      expect(projection?.partial).toBe(true);
      expect(projection?.text).not.toMatch(/8|"field":"credits"/);
      const fp = await computeFingerprints(input, normalizer);
      expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
      expect(fp.fileSha256).not.toBe(baseline.fileSha256);
    },
  );

  it.each([
    '<p class="huvudBenamning">A: Synthetic Graphs</p><p class="huvudBenamning">Other</p>',
    '<p><span class="huvudBenamning">A</span>: Synthetic Graphs</p>',
    '<p class="huvudBenamning">A 2027 cohort</p><p class="huvudBenamning">Other</p>',
    '<p><span class="huvudBenamning">A</span> (Synthetic Graphs)</p>',
  ])("requires a unique whole title to disambiguate %s", async (body) => {
    const observed = await inspect(splitCopy + body);
    expectMissing(observed);
    expect(observed.result.fields.credits).toBeNull();
    expect(observed.result.qualityReport.reasons).toContain(
      "doubtful:credits:unlocatable_evidence",
    );
    const fp = await computeFingerprints(observed.input, normalizer);
    expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
  });

  it.each([
    [publicTitle + credits, removedOperand],
    [
      publicTitle + credits,
      '<p class="examiner"><span class="course-credits">+ 2 hp</span></p>',
    ],
    [
      publicTitle + credits,
      '<dl class="examiner"><dt>Credits</dt><dd>+ 2 hp</dd></dl>',
    ],
    [marked().replace("6 hp", "7,25 hp"), removedOperand],
    [publicTitle + bareAmount, '<p class="examiner course-credits">hp</p>'],
    [publicTitle + bareAmount, '<p class="examiner course-credits">CFU</p>'],
    [
      publicTitle + credits,
      '<div class="examiner"><p class="course-credits">6</p><p class="course-credits">hp</p></div>',
    ],
    [
      publicTitle + credits,
      '<div class="course-credits examiner"><p data-field="course-code">6</p><p>hp</p></div>',
    ],
    [
      publicTitle + credits,
      '<div class="course-credits examiner"><p class="course-code">6</p><p>hp</p></div>',
    ],
    [
      publicTitle + credits,
      '<div class="course-credits examiner"><p>6</p><p class="course-credits">hp</p></div>',
    ],
    [
      publicTitle + credits,
      '<p class="course-credits examiner">6<br>+ 2 hp</p>',
    ],
    [publicTitle + credits, splitCopy + removedOperand],
  ])(
    "withholds a cut credit in %s even when the removed part is marked as %s",
    async (body, removed) => {
      const observed = await inspect(body + removed, heading, "");
      expectLocated(observed, ".huvudBenamning");
      const { result, input } = observed;
      expect(result.fields.code).toBe("SYN401");
      expect(result.fields.credits).toBeNull();
      expect(result.fragments.filter((f) => f.field === "credits")).toEqual([]);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:credits:unlocatable_evidence",
      );
      const clean = await inspect(body, heading, "");
      expect(clean.result.fields.credits).not.toBeNull();
      expect(result.document.sections.map((s) => s.text)).toEqual(
        clean.result.document.sections.map((s) => s.text),
      );
      const projection = await normalizer.normalizeForCapture?.(input);
      expect(projection?.partial).toBe(true);
      expect(projection?.text).not.toMatch(/\+ 2 hp|CFU|"field":"credits"/);
      if (body.endsWith(bareAmount))
        expect(projection?.text).not.toContain("hp");
      const fp = await computeFingerprints(input, normalizer);
      expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
      expect(fp.normalizedTextSha256).toBe(sha256Hex(projection?.text ?? ""));
    },
  );

  const selectedCredit = '<p class="course-credits">6 hp</p>';
  const creditTable = (caption: string, value: string) =>
    `<table><caption>${caption}</caption><tr><th>Credits</th><td>${value}</td></tr></table>`;

  it.each([
    [credits, "dd", "6 hp"],
    [credits, "dd", "8 hp"],
    [selectedCredit, "main > .course-credits", selectedCredit],
  ])(
    "ends %s at its public node %s before a bibliographic credit of %s",
    async (field, selector, copy) => {
      const observed = await inspect(
        publicTitle + field + creditTable("Reading list", copy),
        heading,
        "",
      );
      expectLocated(observed, ".huvudBenamning");
      await expectPublicCredit(observed, selector);
      expect(observed.result.qualityReport.reasons).toEqual([]);
    },
  );

  it("compares public declarations on both sides of an excluded table", async () => {
    const observed = await inspect(
      publicTitle +
        credits +
        creditTable("Reading list", "6 hp") +
        creditTable("Metadata", "8 hp"),
      heading,
      "",
    );
    expect(observed.result.fields.credits).toBeNull();
    expect(observed.result.qualityReport.reasons).toContain(
      "doubtful:credits:conflicting_values",
    );
    expect(
      observed.result.fragments
        .filter((f) => f.field === "credits")
        .map((f) => f.text),
    ).toEqual(["6 hp", "8 hp"]);
  });

  it("does not borrow a flattened label from a wrapper around a reading list", async () => {
    const observed = await inspect(
      `${firstLine}<div><div role="heading">Reading list</div><p>Course title: ${subject}</p></div>`,
      heading,
      "",
    );
    expectMissing(observed);
    expect(observed.result.fields.credits).toBeNull();
  });

  it("resumes metadata at a peer heading inside a neutral wrapper", async () => {
    const section = `<div role="heading">Reading list</div>${labelled("Book")}
      <div><h2>Metadata</h2>${code}${labelled()}</div>`;
    const observed = await inspect(firstLine + section, heading, "");
    expectLocated(observed, "div > dl dd");
    expect(observed.result.fields.credits?.raw).toBe("9 hp");
  });

  it("stops a marked amount before the first row of a captioned bibliography", async () => {
    const observed = await inspect(
      `${marked()}<table><caption>Course literature</caption><tr><td>${marked("Book")}</td></tr></table>`,
      heading,
      "",
    );
    expectLocated(observed, "main > p");
    await expectPublicCredit(observed, "main > p");
  });

  it("keeps a marked name after a discarded staff block ending in a role", async () => {
    const observed = await inspect(
      `<p class="examiner">Examiner:</p><p class="huvudBenamning">${subject}</p>`,
    );
    expectLocated(observed, ".huvudBenamning");
    await expectPublicCredit(observed, "dd");
  });

  it.each([
    splitCopy,
    '<div class="examiner"><p class="course-credits">6<br>hp</p></div>',
    '<div class="examiner"><div class="course-credits"><p>6</p><p>hp</p></div></div>',
    '<div class="examiner"><div class="course-credits"><span>6</span><br><span>hp</span></div></div>',
    '<div class="examiner"><p data-field="credits">8,5<br>högskolepoäng</p></div>',
    '<dl class="examiner"><dt>Credits</dt><dd>6 hp</dd></dl>',
    '<dl data-section="contact"><dt>Credits</dt><dd>8 hp</dd></dl>',
    '<p class="course-credits examiner">6 hp</p>',
    '<p class="examiner">Credits: 6 hp</p>',
    `<div class="course-responsible">${credits}</div>`,
    `<div class="examiner">${labelled("Fictional Marker")}</div>`,
    `<div class="examiner">${labelled("A Fictional Marker")}</div>`,
    '<p class="examiner"><span class="huvudBenamning">Fictional Marker X</span></p>',
    '<p class="examiner"><span class="huvudBenamning">Fictional Marker, 9 hp</span></p>',
  ])(
    "cites only the independent public declaration around %s",
    async (staff) => {
      const title = `<p class="huvudBenamning">${subject}</p>`;
      const clean = await inspect(title + credits, heading, "");
      const original = await expectPublicCredit(clean, "dd");
      const baseline = await computeFingerprints(clean.input, normalizer);
      for (const body of [staff + title + credits, title + credits + staff]) {
        const observed = await inspect(body, heading, "");
        expectLocated(observed, "main > p.huvudBenamning");
        expect(
          await expectPublicCredit(
            observed,
            "main > dl:not([class]):not([data-section]) dd",
          ),
        ).toBe(original);
        const fp = await computeFingerprints(observed.input, normalizer);
        expect(fp.fileSha256).not.toBe(baseline.fileSha256);
        expect(fp.normalizedTextSha256).toBe(baseline.normalizedTextSha256);
        expect(fp.normalizerVersion).toBe(normalizer.version);
        expect(observed.result.pii.totalRemoved).toBeGreaterThan(0);
        expect(observed.result.qualityReport.reasons).toEqual([]);
      }
      const alone = await inspect(`${staff}${title}<p>6 hp</p>`, heading, "");
      expect(alone.result.fields.credits).toBeNull();
      expect(
        alone.result.fragments.filter((f) => f.field === "credits"),
      ).toEqual([]);
    },
  );

  it("keeps both public citations around a removed split copy", async () => {
    const observed = await inspect(publicTitle + credits + splitCopy);
    const clean = await inspect(publicTitle + credits);
    const { result, root } = observed;
    expect(result.qualityReport.reasons).toEqual([]);
    expect(result.fields.credits?.raw).toBe("6 hp");
    const quotes = result.fragments.filter((f) => f.field === "credits");
    expect(quotes.map((f) => f.text)).toEqual(["6 hp", "6 hp"]);
    const fields = root.querySelectorAll("dd");
    for (const [index, { locator, text }] of quotes.entries()) {
      if (!locator.selector) throw new Error("Missing credit selector");
      const nodes = root.querySelectorAll(locator.selector);
      expect(nodes).toHaveLength(1);
      expect(nodes[0] === fields[index]).toBe(true);
      const section = result.document.sections.find(
        (s) => s.heading === locator.section,
      );
      expect(section?.text.slice(locator.startOffset, locator.endOffset)).toBe(
        text,
      );
    }
    expect(quotes[0]?.locator.startOffset).not.toBe(
      quotes[1]?.locator.startOffset,
    );
    expect(await normalizer.normalizeForCapture?.(observed.input)).toEqual({
      text: await normalizer.normalize(clean.input),
      partial: false,
    });
  });

  it.each([marked(), marked("Other").replace("6 hp", "9 hp")])(
    "keeps the original marked credit before a bibliographic copy %s",
    async (copy) => {
      const observed = await inspect(marked() + literature + copy, heading, "");
      expectLocated(observed, "main > p:first-of-type");
      await expectPublicCredit(observed, "main > p:first-of-type");
      expect(observed.result.qualityReport.reasons).toEqual([]);
    },
  );

  it.each([
    `${publicTitle}${splitCopy}<p>− 2 hp</p>`,
    `${publicTitle}${splitCopy}<p>.5 hp</p>`,
    `${publicTitle}${splitCopy}<p>) + 3 hp</p>`,
    `${publicTitle}<p>+ (</p>${splitCopy}<p>)</p>`,
    `${marked().replace("6 hp", "6 hp<br>+")}${splitCopy}`,
    `${marked().replace("6 hp", "6 hp +")}${splitCopy}`,
    `${labelled("Graphs, 6 hp +")}${splitCopy}`,
    `${labelled("Graphs, (")}${splitCopy}<p>)</p>`,
    `${labelled("Graphs, Level II, (")}${splitCopy}<p>)</p>`,
    `${credits}<p class="huvudBenamning">+</p>${splitCopy}`,
    `${splitCopy}<p>+</p>${selectedCredit}`,
    `${credits}<p>+</p>${splitCopy}`,
    `${credits}<p>+</p><p class="examiner">2</p>`,
    `${credits}<p class="course-credits">6 <span class="examiner">2</span> hp</p>`,
    '<dl><dt>Credits</dt><dd>6 hp<span class="examiner"> + 2 hp</span></dd></dl>',
    '<p class="course-credits">6 <span class="examiner">hp</span></p>',
    `${credits}<p class="examiner">+ 2 hp</p>`,
    '<p class="huvudBenamning">Graphs, 6 hp<span class="examiner"> + 2 hp</span></p>',
  ])(
    "never substitutes a separate copy for interrupted evidence in %s",
    async (body) => {
      const observed = await inspect(body);
      expect(observed.result.fields.credits).toBeNull();
      expect(
        observed.result.fragments.filter((f) => f.field === "credits"),
      ).toEqual([]);
      expect(observed.result.qualityReport.reasons).toContain(
        "doubtful:credits:unlocatable_evidence",
      );
      const projection = await normalizer.normalizeForCapture?.(observed.input);
      expect(projection?.partial).toBe(true);
      expect(projection?.text).not.toContain("+ 2 hp");
    },
  );

  it.each(["", "<p>Fictional Marker</p>"])(
    "keeps independent credits after a removed marked staff value with copy %s",
    async (copy) => {
      const role =
        '<div><span>Examiner:</span></div><p class="huvudBenamning">Fictional Marker</p>';
      const observed = await inspect(role + credits + copy, heading, "");
      expectMissing(observed);
      expect(observed.result.qualityReport.reasons).toEqual(["missing:title"]);
      const projection = await expectPublicCredit(observed, "dd");
      const clean = await inspect(credits + copy, heading, "");
      expect(projection).toBe(await normalizer.normalize(clean.input));
      expect(JSON.stringify(observed.result.fragments)).not.toContain(
        "Fictional Marker",
      );
      expect(observed.result.pii.totalRemoved).toBeGreaterThan(0);
    },
  );

  const semanticSections = [
    (name: string) =>
      `<div role="heading" aria-level="2">${name}</div>${code}${labelled()}`,
    (name: string) =>
      `<fieldset><legend>${name}</legend>${code}${labelled()}</fieldset>`,
    (name: string) => `<table><caption>${name}</caption>
      <tr><th>Course code</th><td>SYN401</td></tr>
      <tr><th>Course title</th><td>${subject}</td></tr></table>`,
  ];

  it.each(semanticSections)(
    "checks semantic metadata scope %s",
    async (render) => {
      const observed = await inspect(
        firstLine + render("Course literature"),
        heading,
        "",
      );
      expectMissing(observed);
      expect(observed.result.fields.credits).toBeNull();
      expect(
        observed.result.fragments.filter((f) => f.field === "credits"),
      ).toEqual([]);
      const valid = await inspect(firstLine + render("Identity"), heading, "");
      expectLocated(valid, "dd, tr:last-child td");
      expect(valid.result.fields.credits?.raw).toBe("9 hp");
      expect(valid.result.qualityReport.reasons).toEqual([]);
    },
  );

  it("keeps a nested ARIA heading subordinate and resets at a peer", async () => {
    const section = `<div role="heading" aria-level="2">Course literature</div>
      <div role="heading" aria-level="3">Identity</div>${labelled("Book")}`;
    const observed = await inspect(
      `${firstLine}${section}<h2>Metadata</h2>${labelled()}`,
      heading,
      "",
    );
    expectLocated(observed, "dl:last-of-type dd");
    expect(observed.result.fields.credits?.raw).toBe("9 hp");
  });

  it.each([
    '<div role="heading">Reading list</div><p class="course-credits">8 hp</p>',
    `<fieldset><legend>Course literature</legend>${credits}</fieldset>`,
    "<table><caption>Course literature</caption><tr><th>Credits</th><td>8 hp</td></tr></table>",
  ])("rejects explicit bibliographic credits inside %s", async (body) => {
    const observed = await inspect(body, heading, "");
    expect(observed.result.fields.credits).toBeNull();
    expect(
      observed.result.fragments.filter((f) => f.field === "credits"),
    ).toEqual([]);
  });

  it.each([
    '<p data-field="course-code">SYN402</p>',
    "<dl><dt>Course code</dt><dd>SYN402</dd></dl>",
  ])(
    "withholds projected evidence for conflicting codes in %s",
    async (extra) => {
      const observed = await inspect(marked() + extra);
      expect(observed.result.qualityReport.reasons).toContain(
        "doubtful:code:multiple_course_codes",
      );
      expect(observed.result.fragments).toEqual([]);
      const projection = await normalizer.normalizeForCapture?.(observed.input);
      expect(projection?.partial).toBe(true);
      expect(projection?.text).not.toContain('"field":"credits"');
      expect(projection?.text).not.toContain(JSON.stringify(subject));
      const fp = await computeFingerprints(observed.input, normalizer);
      expect(fp.normalizerVersion).toBe(`${normalizer.version}+partial`);
      const plain = await inspect(`${marked()}<p>SYN402</p>`);
      const original = await computeFingerprints(plain.input, normalizer);
      expect(fp.normalizedTextSha256).not.toBe(original.normalizedTextSha256);
    },
  );

  it.each([
    '<p class="course-code">syn401</p>',
    '<p class="course-code">N/A</p>',
    '<p class="course-code examiner">SYN402</p>',
  ])("keeps a single valid identity alongside %s", async (extra) => {
    const observed = await inspect(marked() + extra);
    expectLocated(observed, ".huvudBenamning");
    const projection = await normalizer.normalizeForCapture?.(observed.input);
    expect(projection?.partial).toBe(false);
    expect(projection?.text).toContain(JSON.stringify(subject));
    expect(projection?.text).not.toContain("SYN402");
  });

  it.each([
    literature + code + labelled(),
    `${literature}<h3>Identity</h3>${labelled()}`,
    `${literature}<p>Course title: ${subject}</p>`,
    `<h2>Reading list</h2>${labelled()}`,
    `<h2>Metadata</h2><h3>Course literature</h3>${code}${labelled()}`,
  ])("does not corroborate a first-line amount from %s", async (section) => {
    const observed = await inspect(firstLine + section, heading, "");
    expectMissing(observed);
    expect(observed.result.fields.credits).toBeNull();
    expect(
      observed.result.fragments.filter((f) => f.field === "credits"),
    ).toEqual([]);
  });

  it("does not take a book title from a section repeating the course code", async () => {
    const observed = await inspect(literature + code + labelled());
    expectMissing(observed);
    expect(observed.result.fields.credits?.raw).toBe("6 hp");
  });

  it("keeps the independent credit and ignores the matching bibliographic label", async () => {
    const observed = await inspect(
      firstLine + credits + literature + labelled(),
      heading,
      "",
    );
    expectMissing(observed);
    expect(
      observed.result.fragments
        .filter((f) => f.field === "credits")
        .map((f) => f.text),
    ).toEqual(["6 hp"]);
    expect(observed.result.fields.credits?.raw).toBe("6 hp");
  });

  it("resolves the actual title and compares its amount with a separate declaration", async () => {
    const observed = await inspect(
      marked() +
        credits.replace("6 hp", "9 hp") +
        literature +
        code +
        labelled("A book"),
      heading,
      "",
    );
    expectLocated(observed, ".huvudBenamning");
    expect(observed.result.qualityReport.reasons).toContain(
      "doubtful:credits:conflicting_values",
    );
    expect(
      observed.result.fragments
        .filter((f) => f.field === "credits")
        .map((f) => f.text),
    ).toEqual(["6 hp", "9 hp"]);
  });

  it.each(["Details", "Identity", "Metadata"])(
    "corroborates the first line from %s",
    async (section) => {
      const observed = await inspect(
        `${firstLine}<h2>${section}</h2>${labelled()}`,
        heading,
        "",
      );
      expectLocated(observed, "dd");
      expect(observed.result.fields.credits?.raw).toBe("9 hp");
      expect(observed.result.qualityReport.needsReview).toBe(false);
    },
  );

  it.each([
    `<div>${inline} as a reading suggestion.</div>`,
    `<div>See <em>${inline}</em></div>`,
    `<div><em>${inline} in the list</em></div>`,
    `See ${inline}`,
    `<strong>${inline}</strong> is a book.`,
  ])("rejects a marker embedded in prose in %s", async (body) => {
    expectMissing(await inspect(body));
  });

  it.each([inline, `<div><strong>${inline}</strong></div>`])(
    "accepts a full inline title in %s",
    async (body) => {
      expectLocated(await inspect(body), "span");
    },
  );

  it("fingerprints the cited title independently of explicit credits, DOM positions and removed staff", async () => {
    const plain = `<p>${subject}</p>`;
    const title = `<p class="huvudBenamning">${subject}</p>`;
    const fingerprint = async (body: string, valid: boolean) => {
      const observed = await inspect(body);
      if (valid) expectLocated(observed, ".huvudBenamning");
      else expectMissing(observed);
      expect(observed.result.fields.credits?.raw).toBe("6 hp");
      const projection = await normalizer.normalize(observed.input);
      const fp = await computeFingerprints(observed.input, normalizer);
      expect(fp.normalizerVersion).toBe(normalizer.version);
      expect(fp.normalizedTextSha256).toBe(sha256Hex(projection ?? ""));
      expect(projection).not.toMatch(
        /huvudBenamning|nth-|Fictional marker|example\.invalid/,
      );
      return fp.normalizedTextSha256;
    };
    const actual = await fingerprint(title, true);
    expect(await fingerprint(plain, false)).not.toBe(actual);
    expect(await fingerprint(`<p></p><div>${title}</div>`, true)).toBe(actual);
    for (const id of ["one", "two"]) {
      const staff = `<p class="examiner">Fictional marker ${id}@example.invalid</p>`;
      expect(await fingerprint(staff + title, true)).toBe(actual);
    }
  });

  it("distinguishes different credited titles in otherwise identical text", async () => {
    const project = async (first: boolean) => {
      const marker = ' class="huvudBenamning"';
      const observed = await inspect(
        `<p${first ? marker : ""}>Graphs</p><p${first ? "" : marker}>Models</p>`,
      );
      expect(observed.result.fields.title).toBe(first ? "Graphs" : "Models");
      return normalizer.normalize(observed.input);
    };
    expect(await project(true)).not.toBe(await project(false));
  });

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
