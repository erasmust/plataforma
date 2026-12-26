import { parse } from "node-html-parser";
import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { computeFingerprints } from "../../normalizer.ts";
import { brnoFitConnector, brnoFitExtractionProfile } from "./brno-fit.ts";

const item = (text: string) =>
  `<span class="b-detail__annot-item">${text}</span> `;
const summary = (items: string) =>
  `<div class="b-detail__summary"><p class="b-detail__annot">${items}</p></div>`;
const year = item("Acad. year 2026/2027");
const period = item("Winter semester");
const credits = item("5 credits");
const codeRow = (label: string, value: string) =>
  `<table><tr><th>${label}</th><td>${value}</td></tr></table>`;
const dedicated = (value: string, attribute = 'data-field="code"') =>
  `${codeRow("Credits", "5 credits")}<span ${attribute}>${value}</span>`;

function card(
  body: string,
  syllabus = "<h2>Syllabus</h2><p>Graph traversal and invariants.</p>",
) {
  return {
    bytes: Buffer.from(`<html><body><main><h1>Synthetic Graphs</h1>${body}
      ${syllabus}</main></body></html>`),
    contentType: "text/html; charset=utf-8",
    url: "https://fixture.invalid/",
  };
}

async function extract(body: string) {
  const input = card(body);
  const result = await extractDocument(input, brnoFitExtractionProfile);
  const quotes = result.fragments.filter((f) => f.field === "code");
  return { ...result, quotes, input };
}

describe("I1-11 · Brno FIT course code evidence", () => {
  describe.each(["Teacher", "Teachers"])("vertical %s rows", (role) => {
    it.each(["isolated", "mixed"])(
      "removes staff from %s tables without changing academic evidence",
      async (kind) => {
        const { normalizer } = brnoFitConnector;
        const clean = dedicated("SYN_A");
        const baseline = await computeFingerprints(card(clean), normalizer);
        const files = new Set<string>();
        for (const name of ["FictitiousStaffA", "Fictitious Staff Béta"]) {
          const staff = codeRow(role, `<b>${name}</b>`);
          const body =
            kind === "mixed"
              ? (staff + clean).replace("</table><table>", "")
              : staff + clean;
          const { input, ...result } = await extract(body);
          const projection = await normalizer.normalizeForCapture?.(input);
          expect(
            JSON.stringify([
              result,
              projection,
              await normalizer.normalize(input),
            ]),
          ).not.toContain("Fictitious");
          expect(result.fields).toMatchObject({
            code: "SYN_A",
            credits: { raw: "5 credits", value: "5", system: "ECTS" },
          });
          for (const field of ["code", "credits"]) {
            expect(
              result.fragments
                .filter((f) => f.field === field)
                .map((f) => f.text),
            ).toEqual([field === "code" ? "SYN_A" : "5 credits"]);
          }
          const fp = await computeFingerprints(input, normalizer);
          files.add(fp.fileSha256);
          expect(fp.normalizerVersion).toBe(normalizer.version);
          expect(fp.normalizedTextSha256).toBe(baseline.normalizedTextSha256);
        }
        expect(files.size).toBe(2);
      },
    );
  });

  it.each([
    ...["Course Guarantor", "Course Coordinator", "Lecturer", "Instructor"].map(
      (role) => codeRow(role, "<b>NAME</b>"),
    ),
    "<table><tbody><tr><th>Lecturers</th><td>NAME</td></tr><tr><th>Instructor</th><td>NAME</td></tr></tbody></table>",
    '<p><a href="/person/12345/.en"><strong>NAME</strong></a></p>',
    '<p><a href="https://fixture.invalid/person/12345/.en">NAME</a></p>',
    '<p><a href="/person%2F12345/.en">NAME</a></p>',
    '<p><a href="MAILTO:hidden@example.invalid">NAME</a></p>',
    '<p><a href="tel:+0000000000">NAME</a></p>',
  ])(
    "removes isolated staff evidence before projection #%#",
    async (markup) => {
      const { normalizer } = brnoFitConnector;
      const body = dedicated("SYN_A") + codeRow("Semester", "Winter");
      const clean = await computeFingerprints(card(body), normalizer);
      for (const name of ["SyntheticStaff", "Synthetic Staff Béto"]) {
        const { input, ...result } = await extract(
          markup.replaceAll("NAME", name) + body,
        );
        const text = await normalizer.normalize(input);
        expect(JSON.stringify([result, text])).not.toMatch(
          /SyntheticStaff|Synthetic Staff|person\/12345/,
        );
        expect(result.fields).toMatchObject({
          code: "SYN_A",
          credits: { raw: "5 credits" },
          period: "Winter",
        });
        expect(result.fields.contents).toContain("Graph traversal");
        const fp = await computeFingerprints(input, normalizer);
        expect(fp.fileSha256).not.toBe(clean.fileSha256);
        expect(fp.normalizerVersion).toBe(normalizer.version);
        expect(fp.normalizedTextSha256).toBe(clean.normalizedTextSha256);
      }
    },
  );

  it("still removes a teacher following a bare label", async () => {
    const { input, ...result } = await extract(
      `<p>Lecturer</p><p>HiddenStaff</p>${dedicated("SYN_A")}`,
    );
    expect(JSON.stringify(result)).not.toContain("HiddenStaff");
    expect(await brnoFitConnector.normalizer.normalize(input)).not.toContain(
      "HiddenStaff",
    );
  });

  it("keeps academic rows and unrelated links following a staff pair", async () => {
    const { input, ...result } = await extract(`<table>
      <tr><th>Lecturer</th><td>HiddenStaff</td></tr>
      <tr><th>Abbr.</th><td><a href="/study/course/01">SYN_A</a></td></tr>
      <tr><th>Credits</th><td>5 credits</td></tr>
    </table>`);
    expect(result.fields.code).toBe("SYN_A");
    expect(result.fields.credits?.raw).toBe("5 credits");
    expect(JSON.stringify(result)).not.toContain("HiddenStaff");
    expect(await brnoFitConnector.normalizer.normalize(input)).not.toContain(
      "HiddenStaff",
    );
  });

  it.each([
    '<a href="/person/12345/.en"> + 2</a>',
    '<span class="course-code"> + 2<span class="course-staff">HiddenStaff</span></span>',
  ])(
    "still withholds credits when removal changes their own value #%#",
    async (removed) => {
      const result = await extract(codeRow("Credits", `5${removed}`));
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.reasons).toContain(
        "doubtful:credits:unlocatable_evidence",
      );
      const projection =
        await brnoFitConnector.normalizer.normalizeForCapture?.(result.input);
      expect(projection?.partial).toBe(true);
      expect(projection?.text).not.toMatch(/HiddenStaff|\+ 2|person\/12345/);
    },
  );

  it.each([
    "Acad. year 9 example",
    "Acad. year 2026",
    "Acad. year 2026/27",
    "Acad. year 2026/20270",
    "Acad. year 2026/2027 example",
    "Example Acad. year 2026/2027",
  ])("requires the entire academic year slot for %s", async (label) => {
    const body = summary(item("Bachelor") + item(label) + period + credits);
    const result = await extract(body);
    expect(result.fields.code).toBeNull();
    expect(result.quotes).toEqual([]);
    expect(result.qualityReport.reasons).toEqual(["missing:code"]);
    expect(result.fields.period).toBe("Winter semester");
    expect(result.fields.credits?.raw).toBe("5 credits");
    const plain = body.replace('class="b-detail__annot"', "");
    const { normalizer } = brnoFitConnector;
    expect(await normalizer.normalize(result.input)).toBe(
      await normalizer.normalize(card(plain)),
    );
  });

  it("keeps a labelled code when the summary year has trailing prose", async () => {
    const result = await extract(
      summary(
        item("SYN-B") + item("Acad. year 2026/2027 example") + period + credits,
      ) + codeRow("Abbr.", "SYN-A"),
    );
    expect(result.fields.code).toBe("SYN-A");
    expect(result.quotes.map((f) => f.text)).toEqual(["SYN-A"]);
    expect(result.qualityReport.needsReview).toBe(false);
  });

  it.each([
    item("Bachelor") + period + credits,
    item("SYN-42") + year + period + credits,
    summary(item("SYN-42") + period + credits),
    summary(year + item("SYN-42") + period + credits),
    summary(item("SYN-42") + item("Other") + period + credits),
    summary(item("SYN-42") + year + item("Other") + credits),
    summary(item("SYN-42") + year + period + item("Other")) + credits,
    summary(`Level ${item("SYN-42")}${year}${period}${credits}`),
  ])("withholds unproven annotations #%#", async (body) => {
    const result = await extract(body);
    expect(result.fields.code).toBeNull();
    expect(result.quotes).toEqual([]);
    expect(result.qualityReport.reasons).toEqual(["missing:code"]);
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.fields.credits?.raw).toBe("5 credits");
    expect(result.fields.contents).toContain("Graph traversal");
  });

  it("withholds both the ambiguous slot and displaced credit evidence", async () => {
    const result = await extract(
      summary(item("SYN-42") + year + period + credits + item("Other")),
    );
    expect(result.fields.code).toBeNull();
    expect(result.quotes).toEqual([]);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.reasons).toEqual([
      "missing:code",
      "missing:credits",
      "doubtful:credits:unlocatable_evidence",
    ]);
  });

  it("distinguishes the summary slot from the same unlabelled text in AR-13", async () => {
    const body = summary(item("SYN-42") + year + period + credits);
    const plain = body.replace('class="b-detail__annot"', "");
    const { normalizer } = brnoFitConnector;
    expect((await extract(plain)).fields.code).toBeNull();
    const a = await computeFingerprints(card(body), normalizer);
    const b = await computeFingerprints(card(plain), normalizer);
    expect(a.normalizerVersion).toBe(normalizer.version);
    expect(b.normalizerVersion).toBe(normalizer.version);
    expect(a.normalizedTextSha256).not.toBe(b.normalizedTextSha256);
  });

  it.each(['data-field="code"', 'class="course-abbr"', 'class="course-code"'])(
    "detects loss of %s without tracking paths or staff in AR-13",
    async (attribute) => {
      const { normalizer } = brnoFitConnector;
      const body = dedicated("SYN_A", attribute);
      const plain = dedicated("SYN_A", "");
      const result = await extract(body);
      expect(result.fields.code).toBe("SYN_A");
      expect(result.quotes.map((f) => f.text)).toEqual(["SYN_A"]);
      expect((await extract(plain)).fields.code).toBeNull();
      const a = await computeFingerprints(result.input, normalizer);
      const b = await computeFingerprints(card(plain), normalizer);
      expect(a.normalizerVersion).toBe(normalizer.version);
      expect(b.normalizerVersion).toBe(normalizer.version);
      expect(a.normalizedTextSha256).not.toBe(b.normalizedTextSha256);
      for (const name of ["SyntheticStaffA", "SyntheticStaffB"]) {
        const moved = card(
          `<div class="course-staff">${name}</div><section>${dedicated("SYN_A", `${attribute} id="${name}"`)}</section>`,
        );
        const fp = await computeFingerprints(moved, normalizer);
        expect(fp.fileSha256).not.toBe(a.fileSha256);
        expect(fp.normalizedTextSha256).toBe(a.normalizedTextSha256);
        expect(fp.normalizerVersion).toBe(normalizer.version);
        expect(await normalizer.normalize(moved)).not.toContain(name);
      }
    },
  );

  it("tracks which visible value is selected without copying it into the marker", async () => {
    const { normalizer } = brnoFitConnector;
    const first = `${dedicated("SYN_A")}<span>SYN_B</span>`;
    const second = `${dedicated("SYN_A", "")}<span data-field="code">SYN_B</span>`;
    expect((await extract(first)).fields.code).toBe("SYN_A");
    expect((await extract(second)).fields.code).toBe("SYN_B");
    const a = await normalizer.normalize(card(first));
    const b = await normalizer.normalize(card(second));
    expect(a).not.toBe(b);
    for (const text of [a, b]) {
      expect(text?.match(/SYN_[AB]/g)).toEqual(["SYN_A", "SYN_B"]);
      expect(text).not.toMatch(/data-field|nth-child|nth-of-type/);
    }
  });

  it("does not promote a redacted selector or a placeholder to code evidence", async () => {
    const { normalizer } = brnoFitConnector;
    for (const value of ["Lecturer: SyntheticStaff", "TBD"]) {
      const result = await extract(dedicated(value));
      expect(result.fields.code).toBeNull();
      const text = await normalizer.normalize(result.input);
      expect(text).toBeTruthy();
      expect(text).not.toContain("SyntheticStaff");
      expect(text).toBe(await normalizer.normalize(card(dedicated(value, ""))));
    }
  });

  describe.each([
    'data-field="code"',
    'class="course-abbr"',
    'class="course-code"',
  ])("literal evidence for %s", (attribute) => {
    it.each([
      'SYN_<span class="course-staff">HiddenStaff</span>A',
      'SYN_<a href="/person/12345/.en">HiddenStaff</a>A',
      'SYN_A<span class="course-staff"></span>',
      '<span class="course-teachers">HiddenStaff</span>',
      "hidden@example.invalid SYN_A",
      "SYN_A hidden@example.invalid",
      "<div>SYN_</div><div>A</div>",
      " SYN_A",
    ])(
      "rejects damaged or unanchored code despite a repetition #%#",
      async (value) => {
        const { normalizer } = brnoFitConnector;
        const body = `<p>Reference SYN_A</p>${dedicated(value, attribute)}`;
        const { input, ...result } = await extract(body);
        expect(result.fields.code).toBeNull();
        expect(result.quotes).toEqual([]);
        expect(result.qualityReport.reasons).toContain("missing:code");
        expect(result.fields.credits?.raw).toBe("5 credits");
        const projection = await normalizer.normalizeForCapture?.(input);
        expect(projection?.partial).toBe(true);
        expect(projection?.text).not.toContain("dedicatedCode");
        expect(JSON.stringify([result, projection])).not.toMatch(
          /HiddenStaff|example\.invalid|person\/12345/,
        );
      },
    );

    it("anchors the exact interval on the original node after staff removal", async () => {
      const result = await extract(
        `<span class="course-staff">HiddenStaff</span><span>SYN_A</span>${dedicated("<b>SYN_A</b>", attribute)}`,
      );
      expect(result.fields.code).toBe("SYN_A");
      expect(result.quotes).toHaveLength(1);
      const [quote] = result.quotes;
      if (!quote) throw new Error("Missing code citation");
      const { selector, startOffset, endOffset } = quote.locator;
      const original = parse(result.input.bytes.toString());
      const nodes = original.querySelectorAll(selector ?? "");
      expect(nodes).toHaveLength(1);
      expect(nodes[0]).toBe(
        original.querySelector(
          "[data-field='code'], .course-abbr, .course-code",
        ),
      );
      expect(nodes[0]?.text.slice(startOffset, endOffset)).toBe("SYN_A");
    });
  });

  it("keeps only independent declarations and their conflict veto after damage", async () => {
    const damaged = 'SYN_<span class="course-staff">HiddenStaff</span>B';
    const body = codeRow("Abbr.", "SYN_A") + dedicated(damaged);
    const result = await extract(body);
    expect(result.fields.code).toBe("SYN_A");
    expect(result.quotes.map(({ text }) => text)).toEqual(["SYN_A"]);
    const projection = await brnoFitConnector.normalizer.normalizeForCapture?.(
      result.input,
    );
    expect(projection?.partial).toBe(true);
    expect(projection?.text).not.toMatch(/dedicatedCode|multipleCourseCodes/);
    const conflict = await extract(
      `${body}<span class="course-code">SYN_C</span>`,
    );
    expect(conflict.qualityReport.reasons).toContain(
      "doubtful:code:multiple_course_codes",
    );
    expect(conflict.fragments).toEqual([]);
  });

  it("cannot recover a damaged selector through its enclosing label", async () => {
    const result = await extract(
      codeRow(
        "Abbr.",
        '<span class="course-code">SYN_<span class="course-staff">HiddenStaff</span>B</span>',
      ) + credits,
    );
    expect(result.fields.code).toBeNull();
    expect(result.quotes).toEqual([]);
    expect(
      (await brnoFitConnector.normalizer.normalizeForCapture?.(result.input))
        ?.partial,
    ).toBe(true);
  });

  describe.each([
    ["table", (value: string) => codeRow("Abbr.", value)],
    ["paragraph", (value: string) => `<p>Abbr.: ${value}</p>`],
    [
      "definition",
      (value: string) => `<dl><dt>Code</dt><dd>${value}</dd></dl>`,
    ],
  ] as const)("labelled code in a %s", (_, label) => {
    it.each([
      '<span data-field="code">ZZ<span class="course-staff">NAME</span></span>',
      '<span class="course-staff"><span class="course-code">NAME</span></span>',
      '<a href="/person/12345/.en"><span class="course-abbr">NAME</span></a>',
      '<a href="/person/12345/.en">NAME</a>',
      '<span class="course-staff">NAME</span>',
      " NAME@example.invalid ",
      '<a href="mailto:hidden@example.invalid">NAME</a>',
      '<a href="tel:+0000000000">NAME</a>',
      '<a href="/person/12345/.en" title="NAME"></a>',
      '<span class="course-staff" title="NAME"></span>',
    ])(
      "withholds the interrupted pair despite external repetitions #%#",
      async (gap) => {
        const { normalizer } = brnoFitConnector;
        const fingerprints = [];
        for (const name of ["FictitiousA", "FictitiousB"]) {
          const body =
            codeRow("Credits", "4,50 credits") +
            "<p>Reference ZX_A</p>" +
            label(`ZX_${gap.replace("NAME", name)}A`);
          const { input, ...result } = await extract(body);
          const projection = await normalizer.normalizeForCapture?.(input);
          expect(result.fields.code).toBeNull();
          expect(result.quotes).toEqual([]);
          expect(result.qualityReport.reasons).toContain("missing:code");
          expect(result.fields.credits?.value).toBe("4.50");
          expect(projection?.partial).toBe(true);
          expect(projection?.text.match(/ZX_A/g)).toEqual(["ZX_A"]);
          expect(JSON.stringify([result, projection])).not.toMatch(
            /Fictitious|example\.invalid|person\/12345|dedicatedCode|multipleCourseCodes/,
          );
          fingerprints.push(await computeFingerprints(input, normalizer));
        }
        const [a, b] = fingerprints;
        expect(a?.fileSha256).not.toBe(b?.fileSha256);
        expect(a?.normalizerVersion).toBe(`${normalizer.version}+partial`);
        expect(b?.normalizedTextSha256).toBe(a?.normalizedTextSha256);
      },
    );

    it("anchors the independent label after an identical reference and a damaged pair", async () => {
      const damaged = label('ZX_<a href="/person/12345/.en">HiddenStaff</a>A');
      const intact = label('<b id="intact">ZX_B</b>')
        .replace("<table>", "<table><tbody>")
        .replace("</table>", "</tbody></table>");
      const body = `${codeRow("Credits", "5 credits")}<div><p>Reference ZX_B</p>${damaged}${intact}</div>`;
      const result = await extract(body);
      expect(result.fields.code).toBe("ZX_B");
      expect(result.quotes).toHaveLength(1);
      const [quote] = result.quotes;
      if (!quote) throw new Error("Missing independent citation");
      const { selector, startOffset, endOffset } = quote.locator;
      const original = parse(result.input.bytes.toString());
      const nodes = original.querySelectorAll(selector ?? "");
      expect(nodes).toHaveLength(1);
      const [node] = nodes;
      expect(node).toBe(original.querySelector("#intact")?.parentNode);
      expect(node?.text.endsWith(quote.text)).toBe(true);
      const section = result.document.sections.find(
        (s) => s.heading === quote.locator.section,
      );
      expect(startOffset).toBe(section?.text.lastIndexOf("ZX_B"));
      expect(section?.text.slice(startOffset, endOffset)).toBe("ZX_B");
      const projection =
        await brnoFitConnector.normalizer.normalizeForCapture?.(result.input);
      expect(projection?.partial).toBe(true);
      expect(projection?.text).not.toMatch(
        /multipleCourseCodes|ZX_A|HiddenStaff/,
      );
      const conflict = await extract(body + label("ZX_C"));
      expect(conflict.qualityReport.reasons).toContain(
        "doubtful:code:multiple_course_codes",
      );
      expect(conflict.fragments).toEqual([]);
    });

    it("retains a separate selector when the enclosing pair loses a nested selector", async () => {
      const damaged = label(
        'ZX_<span class="course-code">ZZ<span class="course-staff">HiddenStaff</span></span>A',
      );
      const result = await extract(damaged + dedicated("ZX_B"));
      expect(result.fields.code).toBe("ZX_B");
      expect(result.quotes.map((quote) => quote.text)).toEqual(["ZX_B"]);
      const projection =
        await brnoFitConnector.normalizer.normalizeForCapture?.(result.input);
      expect(projection?.partial).toBe(true);
      expect(projection?.text).toContain("dedicatedCode");
      expect(projection?.text).not.toMatch(
        /multipleCourseCodes|ZX_A|HiddenStaff/,
      );
    });
  });

  it.each(["?help=/person/", "#see/person/", "?help=tel:", "#see:mailto:"])(
    "keeps the original academic link when only its query or fragment mentions a contact %s",
    async (suffix) => {
      const body = (tail: string) =>
        `<table><tbody><tr><th>Abbr.</th><td><a href="/study/course/01${tail}">ZX_A</a></td></tr></tbody></table>` +
        credits;
      const clean = await extract(body(""));
      const linked = await extract(body(suffix));
      expect(clean.quotes.map((f) => f.text)).toEqual(["ZX_A"]);
      expect(linked.fields.code).toBe("ZX_A");
      expect(linked.quotes).toEqual(clean.quotes);
      const quote = linked.quotes[0];
      if (!quote) throw new Error("Missing code citation");
      const { selector, section, startOffset, endOffset } = quote.locator;
      const original = parse(linked.input.bytes.toString());
      expect(
        original.querySelectorAll(selector ?? "").map((node) => node.text),
      ).toEqual(["ZX_A"]);
      const cited = linked.document.sections.find((s) => s.heading === section);
      expect(cited?.text.slice(startOffset, endOffset)).toBe("ZX_A");
      const { normalizer } = brnoFitConnector;
      const baseline = await normalizer.normalizeForCapture?.(clean.input);
      expect(baseline?.partial).toBe(false);
      expect(await normalizer.normalizeForCapture?.(linked.input)).toEqual(
        baseline,
      );
      const fp = await computeFingerprints(linked.input, normalizer);
      expect(fp.normalizerVersion).toBe(normalizer.version);
      expect(fp.normalizedTextSha256).toBe(
        (await computeFingerprints(clean.input, normalizer))
          .normalizedTextSha256,
      );
    },
  );

  it.each([
    "person/901/.en?next=/study/course/01",
    "/%70erson/901/.en#/study/course/01",
    "../%50eRson%2F901/.en",
    "https://fixture.invalid/p&#101;rson/901/.en?next=/study/course/01",
    "MaIlT&#111;&#58;hidden@fixture.invalid",
    "TeL:+0000000000",
  ])(
    "excludes a private address independently of its suffix #%#",
    async (href) => {
      const { normalizer } = brnoFitConnector;
      const clean = dedicated("ZX_A");
      const baseline = await computeFingerprints(card(clean), normalizer);
      for (const name of ["FictitiousA", "FictitiousB"]) {
        const { input, ...result } = await extract(
          `<p><a href="${href}">${name}</a></p>${clean}`,
        );
        const projection = await normalizer.normalizeForCapture?.(input);
        expect(JSON.stringify([result, projection])).not.toContain(name);
        expect(result.fields.code).toBe("ZX_A");
        expect(result.fields.credits?.value).toBe("5");
        const fp = await computeFingerprints(input, normalizer);
        expect(fp.fileSha256).not.toBe(baseline.fileSha256);
        expect(fp.normalizedTextSha256).toBe(baseline.normalizedTextSha256);
        expect(fp.normalizerVersion).toBe(normalizer.version);
      }
    },
  );

  it("does not recover interrupted prose through an abstract selector", async () => {
    const input = card(
      dedicated("ZX_A") +
        '<div class="b-detail__abstract">Determine sub<a href="/person/12345/.en">HiddenStaff</a>sets precisely.</div>',
      "",
    );
    const result = await extractDocument(input, brnoFitExtractionProfile);
    expect(result.fields.contents).toBeNull();
    expect(result.qualityReport.reasons).toContain("missing:contents");
    expect(JSON.stringify(result)).not.toMatch(/HiddenStaff|subsets precisely/);
    expect(
      (await brnoFitConnector.normalizer.normalizeForCapture?.(input))?.partial,
    ).toBe(true);
  });

  it.each([
    (value: string) => `<h2>Learning objectives</h2><p>${value}</p>`,
    (value: string) => codeRow("Learning objectives", value),
  ])(
    "does not splice a learning outcome across a removed link #%#",
    async (outcome) => {
      const { normalizer } = brnoFitConnector;
      const sentence = "Determine subsets precisely.";
      const clean = await extract(dedicated("ZX_A") + outcome(sentence));
      expect(clean.fields.learningOutcomes).toBe(sentence);
      const damaged = await extract(
        dedicated("ZX_A") +
          outcome(
            'Determine sub<a href="/person/12345/.en">HiddenStaff</a>sets precisely.',
          ),
      );
      const projection = await normalizer.normalizeForCapture?.(damaged.input);
      expect(damaged.fields.code).toBe("ZX_A");
      expect(damaged.fields.credits?.value).toBe("5");
      expect(damaged.fields.learningOutcomes).toBeNull();
      expect(
        damaged.fragments.some((f) => f.field === "learningOutcomes"),
      ).toBe(false);
      expect(projection?.partial).toBe(true);
      expect(JSON.stringify([damaged.document, projection])).not.toMatch(
        /HiddenStaff|subsets precisely/,
      );
    },
  );

  it("keeps damaged coverage partial without fingerprinting the contact", async () => {
    const { normalizer } = brnoFitConnector;
    const damaged = (name: string) =>
      card(dedicated(`SYN_A ${name}@example.invalid`));
    const a = await computeFingerprints(damaged("first"), normalizer);
    const b = await computeFingerprints(damaged("second"), normalizer);
    expect(a.normalizerVersion).toBe(`${normalizer.version}+partial`);
    expect(b.normalizerVersion).toBe(a.normalizerVersion);
    expect(b.fileSha256).not.toBe(a.fileSha256);
    expect(b.normalizedTextSha256).toBe(a.normalizedTextSha256);
    expect(await normalizer.normalize(damaged("second"))).not.toContain(
      "example.invalid",
    );
  });

  it.each([
    "Abbreviation",
    "Abbr.",
    "Abbr",
    "Course code",
    "Code",
    "Short name",
  ])("keeps the literal %s despite unrelated metadata", async (label) => {
    const result = await extract(
      item("Bachelor") + period + credits + codeRow(label, "ZZ-SYN-A"),
    );
    expect(result.fields.code).toBe("ZZ-SYN-A");
    expect(result.quotes.map((f) => f.text)).toEqual(["ZZ-SYN-A"]);
    expect(result.fields.period).toBe("Winter semester");
    expect(result.fields.credits?.raw).toBe("5 credits");
    expect(result.qualityReport.needsReview).toBe(false);
  });

  it.each(["IALe", "0A7"])(
    "cites the original summary slot for %s",
    async (code) => {
      const result = await extract(
        summary(item(code) + year + period + credits),
      );
      expect(result.qualityReport.needsReview).toBe(false);
      expect(result.fields.code).toBe(code);
      expect(result.quotes.map((f) => f.text)).toEqual([code]);
      const selector = result.quotes[0]?.locator.selector;
      expect(selector).toBeTruthy();
      const original = parse(result.input.bytes.toString());
      expect(
        original.querySelectorAll(selector ?? "").map((el) => el.text),
      ).toEqual([code]);
      expect(result.fields.period).toBe("Winter semester");
      expect(result.fields.credits?.raw).toBe("5 credits");
    },
  );

  it.each([
    `<div data-field="code">ZZ-SYN-B</div>${period}${credits}`,
    summary(item("ZZ-SYN-B") + year + period + credits),
  ])("withholds different evidenced codes #%#", async (body) => {
    const result = await extract(body + codeRow("Abbreviation", "ZZ-SYN-A"));
    expect(result.qualityReport.reasons).toContain(
      "doubtful:code:multiple_course_codes",
    );
    expect(result.fields.code).toBeNull();
    expect(result.fragments).toEqual([]);
    const text = await brnoFitConnector.normalizer.normalize(result.input);
    // Both literals remain in the visible document, neither is code evidence.
    expect(text?.match(/ZZ-SYN-[AB]/g)?.sort()).toEqual([
      "ZZ-SYN-A",
      "ZZ-SYN-B",
    ]);
  });

  it.each(["before", "inside"])(
    "cannot promote a code by removing staff data %s the slot",
    async (position) => {
      const staff = '<span class="course-staff">HiddenSyntheticStaff</span>';
      const candidate =
        position === "before"
          ? staff + item("SYN-42")
          : item("SYN-42 hidden@example.invalid");
      const result = await extract(
        summary(candidate + year + period + credits),
      );
      expect(result.qualityReport.reasons).toContain("missing:code");
      expect(result.quotes).toEqual([]);
      expect(JSON.stringify(result.document)).not.toContain(
        "HiddenSyntheticStaff",
      );
      const normalized = await brnoFitConnector.normalizer.normalize(
        result.input,
      );
      expect(normalized).toBeTruthy();
      expect(normalized).not.toContain("HiddenSyntheticStaff");
      expect(normalized).not.toContain("hidden@example.invalid");
      expect(JSON.stringify(result.document)).not.toContain(
        "hidden@example.invalid",
      );
    },
  );
});
