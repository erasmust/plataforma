import { describe, expect, it } from "vitest";
import {
  extractDocument,
  projectHtmlEvidence,
} from "../../extraction/extractor.ts";
import { parseHtmlDocument } from "../../extraction/html-parser.ts";
import { computeFingerprints } from "../../normalizer.ts";
import { polimiExtractionProfile, polimiHtmlNormalizer } from "./polimi.ts";

const row = (...cells: string[]) =>
  `<tr><td>${cells.join("</td><td>")}</td></tr>`;
const course = row("Course", "012345 - FIRST<br>MODULE");
const credit = row("Cfu", "5.00");
const shift = "<noscript><table></noscript>";
const programme = `<table><caption>Cfu: 8.00</caption><tr><th>Programme</th><th>Course</th></tr>${row("Plan A", "045678 - OTHER MODULE")}</table>`;
const planGrid = `<thead><tr><th>Programme</th><th>Course</th></tr></thead><tbody>${row("Plan B", "045678 - OTHER MODULE")}</tbody>`;
const inertPlan = (rows: string, caption = "Programme overview") =>
  `<section><header><noscript><table><caption>${caption}</caption>${rows}</table></noscript></header>`;
const ownFacts = `<tbody>${row("Course", "012345 - FIRST MODULE")}${row("Cfu", "8.00")}</tbody>`;
const foreignId = row("ID Code", "045678");
const datedTitle = row("Course Title", "OTHER MODULE 2026");
const planPairs = (pairs: string) =>
  inertPlan(
    `${planGrid}<tbody>${pairs}${row("Credits (CFU)", "8.00")}</tbody>`,
  );
const planRecord = (courseFirst: boolean, subject: string) =>
  courseFirst ? row(subject, "Plan B") : row("Plan B", subject);
function planWithRows(courseFirst: boolean, rows: string) {
  const headings = courseFirst
    ? "<th>Course</th><th>Programme</th>"
    : "<th>Programme</th><th>Course</th>";
  return inertPlan(`<thead><tr>${headings}</tr></thead><tbody>${rows}</tbody>`);
}
function planAfterForeign(subject: string, courseFirst = false) {
  return planWithRows(
    courseFirst,
    planRecord(courseFirst, "045678 - OTHER MODULE") +
      planRecord(courseFirst, subject) +
      row("Credits (CFU)", "8.00"),
  );
}
const courseType = row("Course Type", "Synthetic elective");
const academicYear = row("Academic Year", "2026/27");
const separator = row("", "<br>");
const matchingTitle = row("Course Title", "FIRST MODULE");
const foreignCredits = row("Credits (CFU / ECTS)", "8.0 / 8.00");
const competingCredits = row("Credits (CFU / ECTS)", "7.25 / 7.25");
const foreignRecord = (courseFirst: boolean) =>
  planRecord(courseFirst, "045678 - OTHER MODULE 2026");
function annotatedPlan(courseFirst: boolean, following: string) {
  return planWithRows(
    courseFirst,
    foreignRecord(courseFirst) + following + foreignCredits,
  );
}
const site =
  '<section aria-label="Site information"><header><h2>Site</h2><p>Cfu: 8.00</p></header>';
const ownSection =
  '<section aria-labelledby="own-title"><header><h2 id="own-title">012345 - FIRST MODULE</h2>';
const outerSection = (title: string, amount: string) =>
  `<section aria-labelledby="outer-title"><h2 id="outer-title">${title}</h2><header><p>Cfu: ${amount}</p></header>${ownSection}</header><section aria-label="Course facts">`;
const closeSections = "</section></section></section>";
const courseHeader = (amount: string) =>
  `<article aria-labelledby="course-title"><header><h2 id="course-title">012345 - FIRST MODULE</h2><p>Cfu: ${amount}</p></header><section aria-label="Course facts">`;

function guide({
  before = shift,
  identity = course,
  credits = credit,
  language = row("Teaching language", "English"),
  end = "</table>",
  after = "",
} = {}) {
  const html = `<!doctype html><html><body>${before}
    <table class="BoxInfoCard">${identity}
      ${credits}${language}
    ${end}${after}<h2>Topics</h2><p>Synthetic models.</p></body></html>`;
  return {
    bytes: Buffer.from(html),
    contentType: "text/html; charset=utf-8",
    url: "https://fixture.invalid/",
  };
}

describe("FU-09 · ordinal period in a mixed credit row", () => {
  const cfu = ["Cfu", "5.00"];
  const period = ["Period", "1st semester"];
  const language = ["Teaching language", "English"];
  const mixed = (credits: string, before = "") =>
    guide({
      before,
      identity: course + row("Note", "5.00"),
      credits,
      language: "",
    });

  describe.each(["", "<noscript></noscript>"])("prefix %j", (before) => {
    it.each([
      [row(...cfu, ...period), 47, false],
      [row(...period, ...cfu), 71, false],
      [row(...cfu, ...period, ...language), 47, true],
      [row(...period, ...cfu, ...language), 71, true],
    ] as const)(
      "cites the original credit pair in %s",
      async (html, start, hasLanguage) => {
        const input = mixed(html, before);
        const { fields, fragments, document } = await extractDocument(
          input,
          polimiExtractionProfile,
        );
        expect(fields).toMatchObject({
          code: "012345",
          title: "FIRST MODULE",
          period: "1st semester",
          credits: { value: "5.00", system: "CFU", raw: "5.00" },
        });
        expect(fields.languages).toEqual(hasLanguage ? ["English"] : []);
        const section = document.sections[0];
        const selector = `body > :nth-child(${before ? 2 : 1}) > :nth-child(1) > :nth-child(3)`;
        expect(section?.text.indexOf("5.00")).toBe(36);
        expect(section?.text.slice(start, start + 4)).toBe("5.00");
        expect(
          section?.pairs.find(({ label }) => label === "Cfu"),
        ).toMatchObject({
          selector,
          valueOffset: start,
        });
        expect(
          fragments.filter(({ field }) => field === "credits"),
        ).toMatchObject([
          {
            text: "5.00",
            locator: { selector, startOffset: start, endOffset: start + 4 },
          },
        ]);
        const capture = await polimiHtmlNormalizer.normalizeForCapture?.(input);
        expect(capture?.partial).toBe(false);
        expect(capture?.text).toContain('"field":"credits"');
        expect(capture?.text).toContain('"citations":["5.00"]');
        expect(await polimiHtmlNormalizer.normalize(input)).toBe(capture?.text);
      },
    );
  });

  it.each([
    row(...cfu, "Note", "1st semester"),
    row("Credits", "5.00", ...period),
    row(...cfu, "Period", "1 semester"),
    row(...cfu, "Period", "1st semester + 2 CFU"),
    row(...cfu, "Period", "1st semester;"),
    row(...cfu, "Period", "2 CFU"),
    row(...cfu, ...period, "+", "2 CFU"),
    row("+", "2 CFU", ...period, ...cfu),
    row("Cfu", "5.00 6.00", ...period),
    row("Cfu", "5.00 + 2.00", ...period),
    row("Cfu", '5.00<span class="lecturers">STAFFMARK</span>', ...period),
    row(
      ...cfu,
      "Period",
      '1st <span class="lecturers">STAFFMARK</span>semester',
    ),
  ])(
    "withholds the amount for an incomplete or ambiguous row %s",
    async (html) => {
      const input = mixed(html);
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields.credits).toBeNull();
      expect(
        result.fragments.filter(({ field }) => field === "credits"),
      ).toEqual([]);
      const capture = await polimiHtmlNormalizer.normalizeForCapture?.(input);
      expect(capture?.partial).toBe(true);
      expect(JSON.stringify([result, capture])).not.toContain("STAFFMARK");
    },
  );

  it.each([shift, `<noscript><table>${credit}</table></noscript>`])(
    "requires a stable selector and no competing inert credit with %s",
    async (before) => {
      const input = mixed(row(...cfu, ...period, ...language), before);
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields.credits).toBeNull();
      expect(
        result.fragments.filter(({ field }) => field === "credits"),
      ).toEqual([]);
      expect(
        (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
      ).toBe(true);
    },
  );

  it("keeps both citations when a separate declaration disagrees", async () => {
    const input = mixed(
      row(...cfu, ...period, ...language) +
        row("Credits (CFU / ECTS)", "6.00 / 6.00"),
    );
    const { fields, fragments, qualityReport } = await extractDocument(
      input,
      polimiExtractionProfile,
    );
    expect(fields.credits).toBeNull();
    expect(qualityReport.reasons).toContain(
      "doubtful:credits:conflicting_values",
    );
    expect(
      fragments
        .filter(({ field }) => field === "credits")
        .map(({ text }) => text),
    ).toEqual(["5.00", "6.00 / 6.00"]);
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
    ).toBe(false);
  });
});

describe.each(["", "<noscript></noscript>"])(
  "FU-09 · metadata between credit declarations with prefix %j",
  (before) => {
    const cfu = ["Cfu", "5.00"] as const;
    const period = ["Period", "1st semester"];
    const dual = ["Credits (CFU / ECTS)", "6.00 / 6.00"] as const;
    const chain = row(...cfu, ...period, ...dual);
    const fixture = (credits: string, identity = course) =>
      guide({
        before,
        identity: identity + row("Note", cfu[1]) + row("Note", dual[1]),
        credits,
        language: "",
      });

    it.each([
      [chain, 65, 119, 4],
      [row(...period, ...cfu, ...dual), 89, 119, 4],
      [row(...cfu, ...period) + row(...dual), 65, 116, 5],
      [row(...dual, ...period, ...cfu), 126, 82, 4],
      [row(...cfu, "Period", "Semester 1", ...dual), 65, 117, 4],
      [
        row(...cfu, "Teaching language", "English", ...period, ...dual),
        65,
        149,
        4,
      ],
    ] as const)(
      "retains both original conflicting citations in %s",
      async (html, singleStart, dualStart, dualRow) => {
        const input = fixture(html);
        const parsed = parseHtmlDocument(
          input.bytes,
          polimiExtractionProfile,
          input.contentType,
          true,
          "extract",
        );
        const { fields, fragments, document, qualityReport } =
          await extractDocument(input, polimiExtractionProfile);
        expect(parsed.checkCourseRows?.(document)).toBeNull();
        expect(parsed.creditEvidenceInterrupted).toBe(false);
        expect(fields).toMatchObject({
          code: "012345",
          title: "FIRST MODULE",
          credits: null,
        });
        const original = parsed.document.sections[0];
        const clean = document.sections[0];
        const expected = [
          { text: "5.00", start: singleStart, index: 4 },
          { text: dual[1], start: dualStart, index: dualRow },
        ].sort((a, b) => a.start - b.start);
        if (!original || original.pairs.length < 6)
          throw new Error("Missing original pairs");
        for (const pair of original.pairs.slice(3)) {
          const anchor = pair.htmlValueAnchor;
          if (!anchor) throw new Error("Missing original row anchor");
          const { lineIndex, column } = anchor;
          const offset = original.lines
            .slice(0, lineIndex)
            .reduce((sum, line) => sum + line.length + 1, column);
          expect(
            original.lines[lineIndex]?.slice(
              column,
              column + pair.value.length,
            ),
          ).toBe(pair.value);
          expect(clean?.pairs).toContainEqual(
            expect.objectContaining({
              label: pair.label,
              value: pair.value,
              selector: pair.selector,
              valueOffset: offset,
            }),
          );
          expect(clean?.text.slice(offset, offset + pair.value.length)).toBe(
            pair.value,
          );
        }
        expect(qualityReport.needsReview).toBe(true);
        expect(qualityReport.reasons).toContain(
          "doubtful:credits:conflicting_values",
        );
        expect(
          fragments.filter(({ field }) => field === "credits"),
        ).toMatchObject(
          expected.map(({ text, start, index }) => ({
            text,
            locator: {
              selector: `body > :nth-child(${before ? 2 : 1}) > :nth-child(1) > :nth-child(${index})`,
              startOffset: start,
              endOffset: start + text.length,
            },
          })),
        );
        const capture = await polimiHtmlNormalizer.normalizeForCapture?.(input);
        expect(capture?.partial).toBe(false);
        expect(capture?.text).toContain(
          JSON.stringify({
            field: "credits",
            credits: null,
            reason: "conflicting_values",
            citations: expected.map(({ text }) => text),
          }),
        );
        expect(await polimiHtmlNormalizer.normalize(input)).toBe(capture?.text);
      },
    );

    const agreement = row(...cfu, ...period, dual[0], "5.00 / 5.00");
    it("requires the same verified course for matching amounts", async () => {
      const input = fixture(agreement);
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields.credits).toEqual({
        value: "5.00",
        system: "CFU",
        raw: "5.00",
      });
      expect(
        result.fragments
          .filter(({ field }) => field === "credits")
          .map(({ text }) => text),
      ).toEqual(["5.00", "5.00 / 5.00"]);
      const complete = await computeFingerprints(input, polimiHtmlNormalizer);
      expect(complete.normalizerVersion).toBe(polimiHtmlNormalizer.version);
      const conflict = await computeFingerprints(
        fixture(chain),
        polimiHtmlNormalizer,
      );
      expect(conflict.normalizedTextSha256).not.toBe(
        complete.normalizedTextSha256,
      );
    });

    it.each(
      [
        row(...cfu, ...period, "+", "2 CFU", ...dual),
        row(...cfu, ...period, ...dual, "+", "2 CFU"),
        row("Cfu", "5.00 + 2.00", ...period, ...dual),
        row(...cfu, ...period, dual[0], "6.00 / 7.00"),
        row(...cfu, ...period, ...cfu),
        row(...cfu, ...period, ...period, ...dual),
        row(...cfu, "Note", "Semester 1", ...dual),
        row(...cfu, "Period", "2nd semester", ...dual),
        row(...cfu, ...period, "Note", "2 CFU", ...dual),
        row(
          ...cfu,
          "Period",
          '1st <span class="lecturers">STAFFMARK</span>semester',
          ...dual,
        ),
        row(...cfu, ...period, "Lecturer(s)", "STAFFMARK", ...dual),
        row(...cfu, "Period", "1st semester;", ...dual),
        row("Course", "045678 - OTHER MODULE") + chain,
        row("Course Title", "OTHER MODULE") + chain,
        row("Course Title", "OTHER MODULE") + agreement,
        `</table><table>${chain}`,
      ]
        .map((html) => fixture(html))
        .concat(
          fixture(chain, ""),
          fixture(agreement, ""),
          guide({
            before,
            credits: agreement,
            after:
              '<h2>Expected learning outcomes</h2><p>Start.<span class="lecturers">STAFFMARK</span>End.</p>',
          }),
        ),
    )("rejects interrupted or ambiguous evidence %#", async (input) => {
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields.credits).toBeNull();
      expect(
        result.fragments.filter(({ field }) => field === "credits"),
      ).toEqual([]);
      const capture = await polimiHtmlNormalizer.normalizeForCapture?.(input);
      expect(capture?.partial).toBe(true);
      expect(capture?.text).not.toContain('"field":"credits"');
      expect(JSON.stringify([result, capture])).not.toContain("STAFFMARK");
    });

    it("cannot substitute a different column under the same row selector", async () => {
      const input = fixture(chain);
      const { document } = await extractDocument(
        input,
        polimiExtractionProfile,
      );
      const parsed = parseHtmlDocument(
        input.bytes,
        polimiExtractionProfile,
        input.contentType,
        true,
        "extract",
      );
      const project = () =>
        projectHtmlEvidence("", document, polimiExtractionProfile, parsed);
      expect(project().partial).toBe(false);
      const pairs = parsed.document.sections[0]?.pairs.slice(3);
      if (pairs?.length !== 3) throw new Error("Missing credit row");
      for (const pair of pairs) {
        const anchor = pair.htmlValueAnchor;
        if (!anchor) throw new Error("Missing column");
        anchor.column++;
        expect(project()).toEqual({ text: "", partial: true });
        anchor.column--;
      }
    });
  },
);

describe("FU-09 · physical credit pairs and course identity", () => {
  const code = row("ID Code", "012345");
  const identity = code + matchingTitle;
  const cfu = ["Cfu", "5.00"] as const;
  const period = ["Period", "1st semester"] as const;
  const dual = "Credits (CFU / ECTS)";
  const gap = ["", "<br>"];

  async function withheld(input: ReturnType<typeof guide>) {
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields.credits).toBeNull();
    expect(result.fragments.filter((f) => f.field === "credits")).toEqual([]);
    expect(result.qualityReport.needsReview).toBe(true);
    const capture = await polimiHtmlNormalizer.normalizeForCapture?.(input);
    expect(capture?.partial).toBe(true);
    expect(capture?.text).not.toContain('"field":"credits"');
    return result;
  }

  describe("one labelled ID without a labelled title", () => {
    const before = "<h1>SOFTWARE ENGINEERING 2</h1>";
    const identity = "<tr><th>ID Code</th><td>054443</td></tr>";
    const amount = "<tr><th>Credits (CFU / ECTS)</th><td>5.0 / 5.00</td></tr>";

    it.each([
      [before, amount, "5.0", "5.0 / 5.00"],
      ["", credit, "5.00", "5.00"],
    ])(
      "cites only the intact credit row after %j",
      async (heading, credits, value, raw) => {
        const input = guide({
          before: heading,
          identity,
          credits: credits + row(...period),
        });
        const { fields, fragments, document, qualityReport } =
          await extractDocument(input, polimiExtractionProfile);
        expect(fields).toMatchObject({
          code: "054443",
          title: null,
          credits: { value, raw, system: "CFU" },
          period: period[1],
          languages: ["English"],
        });
        expect(qualityReport.needsReview).toBe(true);
        expect(qualityReport.reasons).toEqual(["missing:title"]);
        expect(qualityReport.doubtfulFields).toEqual([]);
        expect(fragments.some((f) => f.field === "title")).toBe(false);
        const quotes = fragments.filter((f) => f.field === "credits");
        expect(quotes.map((f) => f.text)).toEqual([raw]);
        for (const { locator } of quotes) {
          expect(locator.selector).toMatch(/:nth-child\(2\)$/);
          expect(
            document.sections.some(
              (s) =>
                s.text.slice(locator.startOffset, locator.endOffset) === raw,
            ),
          ).toBe(true);
        }
        expect(
          (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
        ).toBe(true);
      },
    );

    it.each([
      [row("Course", "054443 - ---"), "code:unlocatable_evidence"],
      [row("Course", "054443 - ..."), "title:unlocatable_evidence"],
      [identity + row("Title", "FIRST…"), "title:truncated_value"],
      [identity + matchingTitle + datedTitle, "title:conflicting_values"],
      [
        identity + row("Title", '<span class="lecturers">Removed</span>'),
        "code:unlocatable_evidence",
      ],
    ])("keeps the identity warning for %s", async (identity, issue) => {
      const { fields, fragments, qualityReport } = await withheld(
        guide({ before, identity, credits: amount }),
      );
      expect(fields.title).toBeNull();
      expect(fragments.some((f) => f.field === "title")).toBe(false);
      expect(qualityReport.reasons).toContain(`doubtful:${issue}`);
    });

    it.each([
      [identity + identity, amount],
      [identity + row("Course Title", ""), amount],
      [identity + row("Title", "FIRST…"), amount],
      [
        identity + row("Title", '<span class="lecturers">Removed</span>'),
        amount,
      ],
      [identity, row(...cfu, ...period)],
      [identity, row(...cfu, "Note", "Module")],
      [identity, row(...cfu, "", "")],
      [identity, row("Cfu", ...gap, cfu[1])],
      [identity, amount + credit],
      [identity, amount.replace("<td>", '<td colspan="2">')],
      [identity.replace("<td>", '<td rowspan="2">'), amount],
      [identity, `</table><table>${amount}`],
    ])("withholds unproven attribution %#", async (identity, credits) => {
      await withheld(guide({ before, identity, credits }));
    });

    it("does not extend the relative anchor fallback", async () => {
      await withheld(guide({ before: shift, identity }));
    });

    it.each([["ID Code", "054443"], cfu] as const)(
      "does not project a different column or an earlier note for %s",
      async (label, value) => {
        const input = guide({
          before: "",
          identity: row("Note", value) + identity,
        });
        const { document } = await extractDocument(
          input,
          polimiExtractionProfile,
        );
        const parsed = parseHtmlDocument(input.bytes, polimiExtractionProfile);
        const project = () =>
          projectHtmlEvidence("", document, polimiExtractionProfile, parsed);
        const section = document.sections[0];
        const pair = section?.pairs.find((p) => p.label === label);
        const anchor = parsed.document.sections[0]?.pairs.find(
          (p) => p.label === label,
        )?.htmlValueAnchor;
        if (!section || !pair || !anchor)
          throw new Error("Missing course pair");
        expect(pair.valueOffset).toBeGreaterThan(section.text.indexOf(value));
        anchor.column++;
        expect(project()).toEqual({ text: "", partial: true });
        anchor.column--;
        pair.valueOffset = section.text.indexOf(value);
        expect(project()).toEqual({ text: "", partial: true });
      },
    );

    it("does not accept a cell displaced by a previous row span", async () => {
      await withheld(
        guide({
          before,
          identity: `${identity}<tr><td rowspan="2">Note</td><td>Other</td></tr>`,
        }),
      );
    });
  });

  describe.each(['class="course-code"', 'data-field="code"'])(
    "original selector %s",
    (attribute) => {
      const opaque = row("ID Code", "SYN-A") + matchingTitle;
      const selector = (id: string) => `<span ${attribute}>${id}</span>`;
      const paired = [dual, "5.00 / 5.00"];
      it("keeps a withheld language qualifier under an identity veto", async () => {
        const sample = (marker: string) =>
          guide({
            before: "",
            identity: opaque,
            after: `<h2>Information in English to support internationalization</h2>
              <p>Course offered in English.</p>
              <h3>Unverified</h3><p>${selector(marker)}</p>`,
          });
        const input = sample("StaffMarkerA");
        const result = await withheld(input);
        expect(result.fields.languages).toEqual([]);
        expect(result.fragments).toEqual([]);
        expect(result.qualityReport.doubtfulFields).toEqual([
          { field: "code", reason: "multiple_course_codes" },
          { field: "languages", reason: "unlocatable_evidence" },
        ]);
        const text = await polimiHtmlNormalizer.normalize(input);
        expect(text).toContain("unlocatable_evidence");
        expect(JSON.stringify([result, text])).not.toContain("StaffMarker");
        const a = await computeFingerprints(input, polimiHtmlNormalizer);
        const b = await computeFingerprints(
          sample("StaffMarkerB"),
          polimiHtmlNormalizer,
        );
        expect(a.fileSha256).not.toBe(b.fileSha256);
        expect(a.normalizedTextSha256).toBe(b.normalizedTextSha256);
      });

      it("reports only independent evidence losses with a conflicting code", async () => {
        const staff = '<span class="lecturers">StaffMarker</span>';
        const sample = (gap: string) =>
          guide({
            before: selector("SYN-B"),
            identity: opaque,
            credits: credit + row("Period", `1st ${gap}semester`),
            after: `<h2>Expected learning outcomes</h2><p>Apply ${gap}models.</p>`,
          });
        const intact = await withheld(sample(""));
        expect(intact.qualityReport.doubtfulFields).toEqual([
          { field: "code", reason: "multiple_course_codes" },
        ]);
        const interrupted = await withheld(sample(staff));
        expect(interrupted.fragments).toEqual([]);
        expect(interrupted.qualityReport.doubtfulFields).toHaveLength(3);
        expect(interrupted.qualityReport.reasons).toEqual(
          expect.arrayContaining([
            "doubtful:code:multiple_course_codes",
            "doubtful:period:unlocatable_evidence",
            "doubtful:learningOutcomes:unlocatable_evidence",
          ]),
        );
        expect(JSON.stringify(interrupted)).not.toContain("StaffMarker");
      });

      it.each([
        [credit, false],
        [credit, true],
        [row(...cfu, ...period, ...paired), false],
        [row(...paired, ...period, ...cfu), true],
      ] as const)(
        "vetoes visible and removed conflicts %#",
        async (credits, first) => {
          for (const removed of [false, true]) {
            const extra = removed
              ? `<div class="lecturers">${selector("SYN-B")}</div>`
              : selector("SYN-B");
            const input = guide({
              before: first ? extra : "",
              after: first ? "" : extra,
              identity: opaque,
              credits,
            });
            const result = await withheld(input);
            expect(result.fragments).toEqual([]);
            expect(result.qualityReport.reasons).toContain(
              "doubtful:code:multiple_course_codes",
            );
            if (removed)
              expect(
                JSON.stringify([
                  result,
                  await polimiHtmlNormalizer.normalize(input),
                ]),
              ).not.toContain("SYN-B");
          }
        },
      );

      it("compares whole identifiers without requiring digits or exact case", async () => {
        const input = guide({ before: selector("syn-a"), identity: opaque });
        const result = await extractDocument(input, polimiExtractionProfile);
        expect(result.fields.credits?.value).toBe("5.00");
        expect(
          (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
        ).toBe(false);
      });

      it("rejects a withdrawn mismatch even with a relative credit anchor", async () => {
        await withheld(
          guide({
            before: shift,
            identity: opaque,
            after: `<div class="lecturers">${selector("SYN-B")}</div>`,
          }),
        );
      });

      it("checks the surviving selector even when its original code matched", async () => {
        await withheld(
          guide({
            before: selector('SYN-<span class="lecturers">A</span>'),
            identity: opaque,
          }),
        );
      });

      it("checks both selectors even when one matches the ID", async () => {
        const other = attribute.startsWith("class")
          ? 'data-field="code"'
          : 'class="course-code"';
        const input = guide({
          before: selector("SYN-A"),
          identity: opaque,
          after: `<div class="lecturers"><span ${other}>SYN-B</span></div>`,
        });
        const result = await withheld(input);
        expect(result.fragments).toEqual([]);
      });
    },
  );

  describe("period after inline staff removal", () => {
    const staff = '<span class="lecturers">ZzSyntheticStaff</span>';
    it.each([
      row(...cfu, "Period", `1st ${staff}semester`, dual, "5.00 / 5.00"),
      row("Semester", `1st ${staff}semester`) + credit,
    ])("does not cite a reconstructed value in %s", async (credits) => {
      const input = guide({ before: "", identity, credits });
      const result = await extractDocument(input, polimiExtractionProfile);
      const capture = await polimiHtmlNormalizer.normalizeForCapture?.(input);
      expect(result.fields.period).toBeNull();
      expect(result.fragments.some((f) => f.field === "period")).toBe(false);
      expect(result.qualityReport.reasons).toContain(
        "doubtful:period:unlocatable_evidence",
      );
      expect(capture?.partial).toBe(true);
      expect(JSON.stringify([result, capture])).not.toContain(
        "ZzSyntheticStaff",
      );
    });

    it("keeps the intact period next to a separate private row", async () => {
      const input = guide({
        before: "",
        credits: row(...period) + row("Lecturer(s)", staff) + credit,
      });
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields.period).toBe(period[1]);
      expect(
        result.fragments.filter((f) => f.field === "period").map((f) => f.text),
      ).toEqual([period[1]]);
    });
  });

  describe.each(["", "<noscript></noscript>"])("prefix %j", (before) => {
    it("does not infer a numeric format for a separately labelled code", async () => {
      const input = guide({
        before,
        identity: row("ID Code", "SYN-A") + matchingTitle,
      });
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields).toMatchObject({
        code: "SYN-A",
        title: "FIRST MODULE",
        credits: { value: "5.00", system: "CFU" },
      });
      expect(result.qualityReport.needsReview).toBe(false);
    });

    it("keeps a second physical code visible to the veto after an empty value", async () => {
      await withheld(
        guide({
          before,
          identity: identity + row("Note", "", "ID Code", "045678"),
        }),
      );
    });

    it("does not use a displaced period on a separate row of the card", async () => {
      const result = await withheld(
        guide({
          before,
          identity,
          credits: row("Period", ...gap, period[1]) + credit,
        }),
      );
      expect(result.fields.period).toBeNull();
    });

    it("marks the same clean text partial when the original amount moved", async () => {
      const intact = guide({ before, identity });
      const shifted = guide({
        before,
        identity,
        credits: row("Cfu", "", "", cfu[1]),
      });
      const original = await computeFingerprints(intact, polimiHtmlNormalizer);
      const damaged = await computeFingerprints(shifted, polimiHtmlNormalizer);
      expect(damaged.fileSha256).not.toBe(original.fileSha256);
      expect(damaged.normalizedTextSha256).toBe(original.normalizedTextSha256);
      expect(original.normalizerVersion).toBe(polimiHtmlNormalizer.version);
      expect(damaged.normalizerVersion).toBe(
        `${polimiHtmlNormalizer.version}+partial`,
      );
    });

    describe.each(["5.00 / 5.00", "6.00 / 6.00"])("dual %s", (amount) => {
      const pair = [dual, amount];
      const forward = row(...cfu, ...period, ...pair);
      const reverse = row(...pair, ...period, ...cfu);
      const leading = row(...period, ...cfu, ...pair);
      const separate = row(...cfu, ...period) + row(...pair);

      it.each([forward, reverse, leading, separate])(
        "keeps both original citations for intact labelled fields in %s",
        async (credits) => {
          const input = guide({
            before,
            identity: identity + row("Note", cfu[1]) + row("Note", amount),
            credits,
          });
          const { fields, fragments, document, qualityReport } =
            await extractDocument(input, polimiExtractionProfile);
          const quotes = fragments.filter((f) => f.field === "credits");
          const expected =
            credits === reverse ? [amount, cfu[1]] : [cfu[1], amount];
          expect(quotes.map((f) => f.text)).toEqual(expected);
          const text = document.sections[0]?.text ?? "";
          for (const quote of quotes) {
            const { startOffset, endOffset } = quote.locator;
            expect(startOffset).toBeGreaterThan(text.indexOf(quote.text));
            expect(text.slice(startOffset, endOffset)).toBe(quote.text);
          }
          if (amount === "5.00 / 5.00") {
            expect(fields.credits).toEqual({
              value: "5.00",
              system: "CFU",
              raw: expected[0],
            });
          } else {
            expect(fields.credits).toBeNull();
            expect(qualityReport.reasons).toContain(
              "doubtful:credits:conflicting_values",
            );
          }
          const capture =
            await polimiHtmlNormalizer.normalizeForCapture?.(input);
          expect(capture?.partial).toBe(false);
          expect(capture?.text).toContain(JSON.stringify(expected));
        },
      );

      it.each([
        [row("ID Code", "TBD") + matchingTitle, forward, "code"],
        [row("ID Code", "012345...") + matchingTitle, reverse, "code"],
        [row("Course code", "N/A") + matchingTitle, leading, "code"],
        [row("Code", "012345…") + matchingTitle, separate, "code"],
        [code + row("Course Title", "TBA"), reverse, "title"],
        [code + row("Title", "FIRST…"), leading, "title"],
        [row("Course", "012345 - TBD"), separate, "title"],
        [row("Course", "012345 - FIRST..."), forward, "title"],
        [code, forward, "title"],
        [row("ID Code", ...gap, "012345") + matchingTitle, reverse, "code"],
        [code + row("Course Title", ...gap, "FIRST MODULE"), forward, "title"],
        [row("Course", ...gap, "012345 - FIRST MODULE"), separate, "title"],
      ] as const)(
        "rejects an incomplete identity %#",
        async (identity, credits, field) => {
          const result = await withheld(guide({ before, identity, credits }));
          expect(result.fields[field]).toBeNull();
        },
      );

      it.each([
        row("Cfu", "", "", cfu[1], ...period, ...pair),
        row(...pair, ...period, "Cfu", ...gap, cfu[1]),
        row(...cfu, "Period", ...gap, period[1], ...pair),
        row(...pair, "Period", ...gap, period[1], ...cfu),
        row(...cfu, ...period, dual, ...gap, amount),
        row(dual, ...gap, amount, ...period, ...cfu),
        row(...period, ...cfu, "", ...pair),
        row(...cfu, ...gap, ...period, ...pair),
        row("Period", ...gap, period[1], ...cfu, ...pair),
        row(...cfu, ...period) + row(dual, ...gap, amount),
        row(...pair) + row("Cfu", ...gap, cfu[1]),
      ])("rejects a shifted declaration or peer in %s", async (credits) => {
        await withheld(guide({ before, identity, credits }));
      });
    });
  });

  describe.each(["", "<noscript></noscript>", shift])(
    "single credit with prefix %j",
    (before) => {
      it.each([
        [row("ID Code", "TBD") + matchingTitle, credit],
        [row("ID Code", "012345…") + matchingTitle, credit],
        [course + row("Note", '<span class="course-code">TBD</span>'), credit],
        [
          course + row("Note", '<span data-field="code">012345...</span>'),
          credit,
        ],
        [code + row("Title", "N/A"), credit],
        [row("Course", "012345 - FIRST..."), credit],
        [row("Course", ...gap, "012345 - FIRST MODULE"), credit],
        [identity, row("Cfu", ...gap, cfu[1])],
        [identity, row(...cfu, "Period", ...gap, period[1])],
      ])("withholds damaged evidence %#", async (identity, credits) => {
        await withheld(guide({ before, identity, credits }));
      });
    },
  );
});

describe.each(["", "<noscript></noscript>"])(
  "FU-09 · absolute credit rows with prefix %j",
  (before) => {
    it.each([
      ["a caption", "<caption>Cfu: 8.00</caption>", ""],
      ["a heading", "", "<h2>Cfu: 8.00</h2>"],
      [
        "a split caption",
        "<caption><div>C</div><div>fu (8.00)</div></caption>",
        "",
      ],
      ["a split heading", "", "<h3>Cre<br>dits (CFU): <b>8.00</b></h3>"],
      ["a semantic caption", "", '<div role="caption">C<br>fu: 8.00</div>'],
      ["a semantic heading", "", '<div role="heading">C<br>fu: 8.00</div>'],
      [
        "a card heading",
        "",
        '<table><tr><td class="TitleInfoCard">Cfu: 8.00</td></tr></table>',
      ],
      ["a separate amount", "", "<h2>Cfu</h2><p>8.00</p>"],
      ["a different unit", "<caption>Cfu: 5.00 ECTS</caption>", ""],
      ["an operand", "", "<h2>Cfu: 5.00 + 3.00</h2>"],
      ["a split operand", "<caption>Cfu: 5<br>0</caption>", ""],
      ["a reconstructed decimal", "<caption>Cfu: 5.<br>00</caption>", ""],
      ["a reconstructed unit boundary", "", "<h2>Cfu: <b>5.00</b>CFU</h2>"],
      [
        "a redacted amount",
        '<caption>Cfu: 5.00<span class="lecturers"> + 3 STAFFMARK</span></caption>',
        "",
      ],
      [
        "a split card heading above its amount",
        "",
        '<table><tr><td class="TitleInfoCard">Cre<br>dits (CFU)</td></tr></table><p>8.00</p>',
      ],
      [
        "a different dual amount",
        "<caption>Credits (CFU / ECTS): 5.00 / 8.00</caption>",
        "",
      ],
      [
        "a conflicting second heading",
        "",
        "<h2>Cfu: 5.00</h2><h3>Cfu: 8.00</h3>",
      ],
    ])("withholds only credits for %s", async (_, caption, after) => {
      const input = guide({ before, identity: caption + course, after });
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields).toMatchObject({
        code: "012345",
        title: "FIRST MODULE",
        credits: null,
      });
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.qualityReport.doubtfulFields).toEqual([
        { field: "credits", reason: "unlocatable_evidence" },
      ]);
      expect(result.fragments.some(({ field }) => field === "credits")).toBe(
        false,
      );
      const normalized =
        await polimiHtmlNormalizer.normalizeForCapture?.(input);
      expect(normalized?.partial).toBe(true);
      expect(normalized?.text).not.toContain('"field":"credits"');
      expect(JSON.stringify([result, normalized])).not.toContain("STAFFMARK");
      expect(
        (await computeFingerprints(input, polimiHtmlNormalizer))
          .normalizerVersion,
      ).toBe(`${polimiHtmlNormalizer.version}+partial`);
    });

    it.each([
      ["an unrelated caption", "<caption>Note: <b>5.00</b> CFU</caption>", ""],
      ["separate headings", "", "<h2>C</h2><h3>fu: 8.00</h3>"],
      ["prose", "", "<h2>How to transfer credits: a checklist</h2>"],
      ["an equivalent amount", "", "<h2>Cfu: 5,0 CFU</h2>"],
      [
        "a wrapped label",
        "<caption><b>Cre</b>dits (CFU): <b>5.00</b></caption>",
        "",
      ],
      [
        "an equivalent dual label",
        "<caption>Credits (CFU / ECTS): 5.00 / 5.0</caption>",
        "",
      ],
      [
        "a removed staff block",
        "",
        '<div class="lecturers"><h2>Cfu: 8.00 STAFFMARK</h2></div>',
      ],
      [
        "an inert heading in a removed staff block",
        "",
        '<div class="lecturers"><noscript><h2>Cfu: 8.00 STAFFMARK</h2></noscript></div>',
      ],
      [
        "another programme",
        "",
        `<table><caption>Cfu: 8.00</caption><tr><th>Programme</th><th>Course</th></tr>${row("Plan A", "045678 - OTHER MODULE")}</table>`,
      ],
    ])("retains the original row beside %s", async (_, caption, after) => {
      const input = guide({
        before,
        identity: caption + course + row("Note", "5.00"),
        after,
      });
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields.credits).toEqual({
        value: "5.00",
        system: "CFU",
        raw: "5.00",
      });
      expect(result.qualityReport.needsReview).toBe(false);
      const section = result.document.sections[0];
      const start = (section?.text.indexOf("Cfu: 5.00") ?? -1) + 5;
      const selector = section?.pairs.find(
        ({ label }) => label === "Cfu",
      )?.selector;
      expect(selector).toMatch(/^body > /);
      expect(
        result.fragments.filter(({ field }) => field === "credits"),
      ).toMatchObject([
        {
          text: "5.00",
          locator: { selector, startOffset: start, endOffset: start + 4 },
        },
      ]);
      const normalized =
        await polimiHtmlNormalizer.normalizeForCapture?.(input);
      expect(normalized?.partial).toBe(false);
      expect(JSON.stringify([result, normalized])).not.toContain("STAFFMARK");
    });
  },
);

describe("FU-09 · original credit rows across noscript parsing modes", () => {
  describe.each(["", "<noscript></noscript>", shift])(
    "credit evidence outside the cleaned tree with prefix %j",
    (prefix) => {
      // Isolate the path change so preceding content cannot also change
      // the table's ordinal within its parent in only one reading.
      const fixture = (before: string, after: string) =>
        prefix === shift
          ? guide({ before: `${before}<div>${shift}`, after: `</div>${after}` })
          : guide({ before: prefix + before, after });

      it.each([
        ["<noscript><p>Cfu: 8.00</p></noscript>", ""],
        ["<noscript><strong>Cfu: 8.00</strong></noscript>", ""],
        ["<noscript>Cre<em>dits (CFU)</em>: 8.00</noscript>", ""],
        ["<noscript><label>C</label>fu: 8.00</noscript>", ""],
        ["<section><header><h2>Cfu: 8.00</h2></header>", "</section>"],
        [courseHeader("8.00"), "</section></article>"],
        [outerSection("012345 - FIRST MODULE", "8.00"), closeSections],
        [
          '<section><header><p>Cfu: 8.00</p></header><section aria-labelledby="facts"><header><h2 id="facts">Details</h2></header>',
          "</section></section>",
        ],
        [
          `${site}${ownSection.replace('id="own-title"', 'id="other-title"')}</header>`,
          "</section></section>",
        ],
        [
          `${site}${ownSection.replace("<h2", '<h2 class="lecturers"').replace("FIRST MODULE", "STAFFMARK")}</header>`,
          "</section></section>",
        ],
        [inertPlan(planGrid + ownFacts), "</section>"],
        ...[false, true].flatMap((courseFirst) => {
          const previous = foreignRecord(courseFirst) + foreignCredits;
          return [
            previous + matchingTitle,
            previous + matchingTitle + courseType + separator,
            previous + matchingTitle + academicYear,
            previous + courseType + row("Title", "FIRST MODULE") + academicYear,
            foreignId + datedTitle + foreignCredits + separator + matchingTitle,
            "<tr><td>ID Code</td><td>045678</td><td>Cfu</td><td>8.00</td></tr>" +
              matchingTitle,
          ].map((rows) => [
            planWithRows(courseFirst, rows + competingCredits),
            "</section>",
          ]);
        }),
        [
          inertPlan(
            "<tr><th>Programme</th><th>Course</th><th>Cfu</th></tr>" +
              "<tr><td>Plan B</td><td>045678 - OTHER MODULE</td><td>8.00</td></tr>" +
              matchingTitle +
              competingCredits,
          ),
          "</section>",
        ],
        ...[false, true].flatMap((courseFirst) =>
          [
            courseType + planRecord(courseFirst, "012<br>345 - FIRST MODULE"),
            separator + planRecord(courseFirst, "") + academicYear,
            planRecord(courseFirst, "012 - FIRST MODULE") + courseType,
            row("Course Type", "012<br>345 - FIRST MODULE"),
            row("Academic Year", "012 - FIRST MODULE"),
            row("ID Code", "012345") + courseType,
            `</tbody><tbody>${academicYear}${separator}`,
          ].map((rows) => [annotatedPlan(courseFirst, rows), "</section>"]),
        ),
        [
          annotatedPlan(true, row("Course Type", "012 345 - FIRST MODULE")),
          "</section>",
        ],
        [annotatedPlan(false, row("Course Type", "")), "</section>"],
        [
          annotatedPlan(
            false,
            "<tr><td>Course Type</td><td>Elective</td><td>Plan B</td><td>FIRST MODULE</td></tr>",
          ),
          "</section>",
        ],
        [planAfterForeign("012<br>345 - FIRST MODULE"), "</section>"],
        [planAfterForeign("0 <br> 12345 - FIRST MODULE", true), "</section>"],
        [planAfterForeign("01<br>23<br>45 - FIRST MODULE"), "</section>"],
        [planAfterForeign("06789<br>0 - THIRD MODULE", true), "</section>"],
        [planAfterForeign("<div>045</div>678 - OTHER MODULE"), "</section>"],
        [planAfterForeign("045<wbr>678 - OTHER MODULE", true), "</section>"],
        [planAfterForeign("045678 - OTHER 012 <br> 345"), "</section>"],
        [
          planPairs(foreignId + row("Language", "012345 - FIRST MODULE")),
          "</section>",
        ],
        [planAfterForeign("012345 - FIRST MODULE", true), "</section>"],
        [planAfterForeign("FIRST MODULE"), "</section>"],
        [planAfterForeign("012 - FIRST MODULE"), "</section>"],
        [planAfterForeign("045678 - OTHER MODULE 045678"), "</section>"],
        [
          planPairs(
            foreignId +
              row("ID Code", "UNKNOWN") +
              row("Title", "FIRST MODULE"),
          ),
          "</section>",
        ],
        [planPairs(foreignId + row("Course", "FIRST MODULE")), "</section>"],
        [planPairs(foreignId + row("Course", "045678 - ")), "</section>"],
        [planPairs(foreignId + row("Code", "<p>045</p>678")), "</section>"],
        [
          planPairs(foreignId + row("Title", "FIRST 012 <br> 345")),
          "</section>",
        ],
        [planPairs(foreignId + row("ID Code", "0 <br> 12345")), "</section>"],
        [planPairs(row("ID Code", "012345") + datedTitle), "</section>"],
        [planPairs(foreignId + row("Code", "2026")), "</section>"],
        [planPairs(row("ID Code", "045<br>678") + datedTitle), "</section>"],
        [planPairs(foreignId + row("Course", "012345 / 045678")), "</section>"],
        [
          planPairs(foreignId + row("Title", "FIRST MODULE 012345")),
          "</section>",
        ],
        [
          planPairs(foreignId + row("Title", "FIRST MODULE 012<br>345")),
          "</section>",
        ],
        [planPairs(`${foreignId}</tbody><tbody>${datedTitle}`), "</section>"],
        [inertPlan(planGrid + ownFacts.replace("8.00", "5.00")), "</section>"],
        [
          inertPlan(planGrid.replace("</tbody>", `${course}${credit}</tbody>`)),
          "</section>",
        ],
        [inertPlan(ownFacts + planGrid, "Cfu: 8.00"), "</section>"],
        [
          inertPlan(
            `${planGrid}<tbody>${row("ID Code", "012345")}${row("Credits (CFU)", "7.25")}</tbody>`,
          ),
          "</section>",
        ],
        [
          `${site.replace("<p>Cfu: 8.00</p>", "")}${ownSection}<p>Cfu: 7.25</p></header><section aria-label="Details">`,
          "</section></section></section>",
        ],
        [
          `${site.replace("Site</h2>", "012345 - FIRST MODULE</h2>")}${ownSection}</header>`,
          "</section></section>",
        ],
        [
          courseHeader("8.00")
            .replace("<header>", "<header><h3>045678 - OTHER MODULE</h3><div>")
            .replace("</h2>", "</h2></div>"),
          "</section></article>",
        ],
        [
          '<article><header><h2><span class="lecturers">045678 - STAFFMARK</span></h2><p>Cfu: 8.00</p></header><section>',
          "</section></article>",
        ],
        [
          "<article><header><h2>012345 - FIRST MODULE</h2><p>Cfu: 8.00</p></header><section><section>",
          "</section></section></article>",
        ],
        [
          `<section><header><noscript>${programme}<p>Cfu: 8.00</p></noscript></header>`,
          "</section>",
        ],
        [
          `<noscript><table><caption>Cfu: 8.00</caption>${row("Course", "012345 - FIRST MODULE")}</table></noscript>`,
          "",
        ],
        ["<section><header><label>C</label>fu: 8.00</header>", "</section>"],
        [
          "<article><header><h2>Cre<br>dits (CFU): 8.00</h2></header><div>",
          "</div></article>",
        ],
        ["<section><header><p>Cfu: 5.00 ECTS</p></header>", "</section>"],
        [
          '<section><header><h2>Cfu: 5.00<span class="lecturers"> + 3 STAFFMARK</span></h2></header>',
          "</section>",
        ],
      ])("vetoes an unaccounted declaration in %s", async (before, after) => {
        const input = fixture(before, after);
        const result = await extractDocument(input, polimiExtractionProfile);
        const relative = prefix === shift;
        expect(result.fields).toMatchObject({
          code: relative ? null : "012345",
          title: relative ? null : "FIRST MODULE",
          credits: null,
        });
        expect(result.qualityReport.needsReview).toBe(true);
        expect(result.qualityReport.doubtfulFields).toContainEqual({
          field: "credits",
          reason: "unlocatable_evidence",
        });
        expect(result.fragments.some(({ field }) => field === "credits")).toBe(
          false,
        );
        expect(
          result.fragments
            .filter(({ field }) => field === "code" || field === "title")
            .map(({ text }) => text),
        ).toEqual(relative ? [] : ["012345", "FIRST\nMODULE"]);
        const normalized =
          await polimiHtmlNormalizer.normalizeForCapture?.(input);
        expect(normalized?.partial).toBe(true);
        expect(normalized?.text).not.toContain('"field":"credits"');
        expect(JSON.stringify([result, normalized])).not.toContain("STAFFMARK");
        expect(
          (await computeFingerprints(input, polimiHtmlNormalizer))
            .normalizerVersion,
        ).toBe(`${polimiHtmlNormalizer.version}+partial`);
      });

      it.each([
        ["<header><h2>Cfu: 8.00</h2></header>", ""],
        [`${site}${ownSection}</header>`, "</section></section>"],
        [outerSection("045678 - OTHER MODULE", "8.00"), closeSections],
        [
          `${site}${ownSection.replace("FIRST MODULE", "<em>FIRST</em> MODULE")}</header><section aria-label="Details">`,
          "</section></section></section>",
        ],
        ["<section><header><h2>Cfu: 8.00</h2></header></section>", ""],
        ["<section><header><nav>Cfu: 8.00</nav></header>", "</section>"],
        [
          "<section><header><h2>Site</h2><p>Cfu: 8.00</p></header><article><header><h2>012345 - FIRST MODULE</h2></header>",
          "</article></section>",
        ],
        [
          "<article><header><div><h2>045678 - OTHER MODULE</h2></div><p>Cfu: 8.00</p></header><section>",
          "</section></article>",
        ],
        [
          "<section><header><section><h2>045678 - OTHER MODULE</h2><p>Cfu: 8.00</p></section></header>",
          "</section>",
        ],
        ["<section><header><h2>Note: 8.00 CFU</h2></header>", "</section>"],
        [
          '<section><header><div class="lecturers"><h2>Cfu: 8.00 STAFFMARK</h2></div></header>',
          "</section>",
        ],
      ])(
        "keeps the row beside unrelated material in %s",
        async (before, after) => {
          const input = fixture(before, after);
          const result = await extractDocument(input, polimiExtractionProfile);
          expect(result.fields).toMatchObject({
            code: prefix === shift ? null : "012345",
            title: prefix === shift ? null : "FIRST MODULE",
            credits: { value: "5.00", system: "CFU" },
          });
          expect(
            result.fragments.filter(({ field }) => field === "credits"),
          ).toMatchObject([
            {
              text: "5.00",
              locator: {
                startOffset: 35,
                endOffset: 39,
                selector:
                  prefix === shift ? null : expect.stringMatching(/^body > /),
              },
            },
          ]);
          const normalized =
            await polimiHtmlNormalizer.normalizeForCapture?.(input);
          expect(normalized?.partial).toBe(prefix === shift);
          expect(JSON.stringify([result, normalized])).not.toContain(
            "STAFFMARK",
          );
        },
      );
    },
  );

  it.each([
    "<section><header><h2>Cfu: 5,0 CFU</h2></header>",
    "<section><header><h2>Cfu:<br>5.00</h2></header>",
    "<section><header><h2>Credits (CFU / ECTS): 5.0 / 5.00</h2></header>",
    `<section><header>${programme}</header>`,
    `<section><header><noscript>${programme}</noscript></header>`,
    inertPlan(
      `${planGrid}<tbody>${row("Course", "045678 - OTHER MODULE")}${row("Cfu", "8.00")}</tbody>`,
      "Cfu: 8.00",
    ),
    inertPlan(`${planGrid}<tbody>${course}</tbody>`, "Cfu: 8.00"),
    inertPlan(
      "<tr><th>Programme</th><th>Course</th><th>Cfu</th></tr><tr><td>Plan B</td><td>045678 - OTHER MODULE</td><td>Cfu: 8.00</td></tr>",
    ),
    inertPlan(planGrid.replace("</tbody>", `${row("Cfu", "8.00")}</tbody>`)),
    inertPlan(
      `${planGrid}<tbody>${row("ID Code", "045678")}${row("Course Title", "OTHER MODULE")}${row("Cfu", "8.00")}</tbody>`,
    ),
    `<section><noscript>${programme}</noscript>`,
    "<section><header><textarea>Cfu: 8.00</textarea></header>",
    "<section><noscript><textarea>Cfu: 8.00</textarea></noscript>",
    "<section><noscript><strong>Note: 8.00 CFU</strong></noscript>",
    '<section><noscript><p class="lecturers">Cfu: 8.00 STAFFMARK</p></noscript>',
    "<section><noscript><nav>Cfu: 8.00</nav></noscript>",
    "<section><noscript><script>Cfu: 8.00</script></noscript>",
  ])("keeps only the stable row for %s", async (before) => {
    const input = guide({ before, after: "</section>" });
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.fields.credits?.value).toBe("5.00");
    expect(
      result.fragments.filter(({ field }) => field === "credits"),
    ).toMatchObject([
      {
        text: "5.00",
        locator: { selector: expect.stringMatching(/^body > /) },
      },
    ]);
    const normalized = await polimiHtmlNormalizer.normalizeForCapture?.(input);
    expect(normalized?.partial).toBe(false);
    expect(JSON.stringify([result, normalized])).not.toContain("STAFFMARK");
  });

  it.each([
    [courseHeader("5.00"), "</section></article>"],
    [outerSection("012345 - FIRST MODULE", "5.00"), closeSections],
    [planAfterForeign("067890 - THIRD MODULE 2026"), "</section>"],
    [planAfterForeign("067890 - THIRD MODULE 2026", true), "</section>"],
    ...[false, true].flatMap((courseFirst) => {
      const pairs = `</tbody><tbody>${foreignId}${datedTitle}`;
      return [
        datedTitle + courseType + separator + academicYear,
        foreignCredits +
          row("ID Code", "067890") +
          matchingTitle +
          courseType +
          separator,
        pairs + courseType,
        pairs + academicYear,
        courseType,
        academicYear,
        separator,
      ].map((rows) => [annotatedPlan(courseFirst, rows), "</section>"]);
    }),
    [
      planWithRows(
        false,
        foreignRecord(false) +
          foreignCredits +
          matchingTitle +
          courseType +
          separator,
      ),
      "</section>",
    ],
    [
      annotatedPlan(
        true,
        '<tr><td colspan="2"><hr></td></tr>' +
          row("School", "Synthetic school"),
      ),
      "</section>",
    ],
    [
      annotatedPlan(
        false,
        "<tr><td>Course Type</td><td>Elective</td><td>Academic Year</td><td>2026/27</td></tr>",
      ),
      "</section>",
    ],
    [planPairs(foreignId + datedTitle), "</section>"],
    [planPairs(foreignId + row("Title", "MODULE 2")), "</section>"],
    [planPairs(foreignId + row("Title", "MODULE 2 2026")), "</section>"],
    [
      planPairs(foreignId + row("Title", "OTHER MODULE <br>2026")),
      "</section>",
    ],
  ])("keeps only the absolute citation beside %s", async (before, after) => {
    for (const relative of [false, true]) {
      const input = guide({
        before: before + (relative ? `<div>${shift}` : ""),
        identity: course + row("Note", "5.00"),
        after: `${relative ? "</div>" : ""}${after}`,
      });
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields).toMatchObject({
        code: relative ? null : "012345",
        title: relative ? null : "FIRST MODULE",
      });
      const citations = result.fragments.filter(
        ({ field }) => field === "credits",
      );
      if (relative) {
        expect(result.fields.credits).toBeNull();
        expect(citations).toEqual([]);
      } else {
        expect(result.fields.credits?.value).toBe("5.00");
        expect(citations).toMatchObject([
          {
            text: "5.00",
            locator: {
              selector: expect.stringMatching(/^body > /),
              startOffset: 46,
              endOffset: 50,
            },
          },
        ]);
      }
      expect(
        (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
      ).toBe(relative);
    }
  });

  it("compares whole declarations under their own formats and retains both agreeing citations", async () => {
    const input = guide({
      before: "<noscript><p>Note: 8.00 CFU</p></noscript>",
      identity: `<caption>Cfu: 5.0</caption>${course}`,
      credits: credit + row("Credits (CFU / ECTS)", "5.0 / 5.00"),
    });
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.fields.credits?.value).toBe("5.00");
    expect(
      result.fragments
        .filter(({ field }) => field === "credits")
        .map(({ text }) => text),
    ).toEqual(["5.00", "5.0 / 5.00"]);
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
    ).toBe(false);
  });

  it.each([
    ["<noscript><h2>C<br>fu: 8.00</h2></noscript>", ""],
    ["", "<h2>Cfu: 5.00<noscript> + 3.00</noscript></h2>"],
    [`<noscript><table>${credit}</table></noscript>`, ""],
  ])(
    "rejects a competing declaration only in the inert reading with a stable row (%s, %s)",
    async (before, after) => {
      const input = guide({ before, after });
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields.code).toBe("012345");
      expect(result.fields.credits).toBeNull();
      expect(result.fragments.some(({ field }) => field === "credits")).toBe(
        false,
      );
      expect(result.qualityReport.reasons).toContain(
        "doubtful:credits:unlocatable_evidence",
      );
      const normalized =
        await polimiHtmlNormalizer.normalizeForCapture?.(input);
      expect(normalized?.partial).toBe(true);
      expect(normalized?.text).not.toContain('"field":"credits"');
    },
  );

  it("keeps the multiple-course guard ahead of credit disagreements", async () => {
    const input = guide({
      before: "",
      after: `<table><caption>Cfu: 8.00</caption>${row("Course", "045678 - OTHER")}</table>`,
    });
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.qualityReport.doubtfulFields).toEqual([
      { field: "code", reason: "multiple_course_codes" },
    ]);
    expect(result.fragments).toEqual([]);
  });

  it.each([
    ["the original row", course, "5.00"],
    ["an earlier equal literal", course + row("Note", "7.25"), "7.25"],
    ["an unrelated caption", `<caption>Note: 5.00</caption>${course}`, "5.00"],
    [
      "a unit under another label",
      `<caption>Note: 5.00 <b>CFU</b></caption>${course}`,
      "5.00",
    ],
    [
      "a credit mention without a declaration",
      `<caption>How to transfer credits</caption>${course}`,
      "5.00",
    ],
    [
      "a parenthesized amount under another label",
      `<caption><div>Note:</div><div>(5.00 <b>CFU</b>)</div></caption>${course}`,
      "5.00",
    ],
    ["independent cells", course + row("C", "fu: 8.00"), "5.00"],
    [
      "a separate removed row",
      row("Lecturer(s)", "STAFFMARK") + course,
      "5.00",
    ],
    ["UTF-16 offsets", row("Course", "012345 - 📚 MODULE"), "3.50 CFU"],
  ])(
    "cites the retained pair with %s and keeps identity under review",
    async (_, identity, raw) => {
      const input = guide({ identity, credits: row("Cfu", raw) });
      const result = await extractDocument(input, polimiExtractionProfile);
      const { fields, qualityReport, fragments, document } = result;
      expect(fields.credits).toEqual({
        value: raw.split(" ")[0],
        raw,
        system: "CFU",
      });
      expect(fields.code).toBeNull();
      expect(fields.title).toBeNull();
      expect(qualityReport.needsReview).toBe(true);
      expect(qualityReport.reasons).toContain(
        "doubtful:code:unlocatable_evidence",
      );
      expect(
        fragments.some(({ field }) => field === "title" || field === "code"),
      ).toBe(false);
      const section = document.sections[0];
      const start = (section?.text.indexOf(`Cfu: ${raw}`) ?? -1) + 5;
      if (identity === course) expect(start).toBe(35);
      expect(section?.text.slice(start, start + raw.length)).toBe(raw);
      expect(section?.pairs.find(({ label }) => label === "Cfu")).toMatchObject(
        {
          selector: null,
          labelSelector: null,
          valueOffset: start,
        },
      );
      expect(
        fragments.filter(({ field }) => field === "credits"),
      ).toMatchObject([
        {
          text: raw,
          locator: {
            selector: null,
            section: section?.heading,
            startOffset: start,
            endOffset: start + raw.length,
          },
        },
      ]);
      const normalized =
        await polimiHtmlNormalizer.normalizeForCapture?.(input);
      expect(normalized?.text).toContain(`Cfu: ${raw}`);
      expect(normalized?.partial).toBe(true);
      expect(JSON.stringify([result, normalized])).not.toContain("STAFFMARK");
      expect(
        (await computeFingerprints(input, polimiHtmlNormalizer))
          .normalizerVersion,
      ).toBe(`${polimiHtmlNormalizer.version}+partial`);
    },
  );

  it.each([
    "<h2>How to transfer credits: a checklist</h2>",
    "<h2>C</h2><h3>fu: 8.00</h3>",
    "<div>C</div><div>fu: 8.00</div>",
    "<h2>Note: <span>5.00</span> <b>CFU</b></h2>",
  ])("keeps the original citation alongside %s", async (after) => {
    const input = guide({ after });
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields.credits?.value).toBe("5.00");
    expect(
      result.fragments.filter(({ field }) => field === "credits"),
    ).toMatchObject([
      {
        text: "5.00",
        locator: { selector: null, startOffset: 35, endOffset: 39 },
      },
    ]);
    expect(
      (await polimiHtmlNormalizer.normalizeForCapture?.(input))?.partial,
    ).toBe(true);
  });

  it("keeps the absolute path when both modes agree", async () => {
    const input = guide({ before: "<noscript></noscript>" });
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields.credits?.value).toBe("5.00");
    expect(
      result.fragments.find(({ field }) => field === "credits")?.locator
        .selector,
    ).toBe("body > :nth-child(2) > :nth-child(1) > :nth-child(2)");
  });

  it.each([
    ["a caption", { identity: `<caption>Cfu: 8.00</caption>${course}` }],
    ["a heading", { after: "<h2>Cfu: 8.00</h2>" }],
    [
      "a caption with a parenthesized amount",
      {
        identity: `<caption><span>Cfu</span> <em>(8.00)</em></caption>${course}`,
      },
    ],
    [
      "a heading with a parenthesized amount",
      { after: "<h2><span>Cfu</span> <em>(8.00)</em></h2>" },
    ],
    [
      "a caption split across blocks",
      {
        identity: `<caption><div>C</div><div>fu: 8.00</div></caption>${course}`,
      },
    ],
    [
      "a heading split across a line break",
      { after: "<h2><span>C</span><br><span>fu: 8.00</span></h2>" },
    ],
    [
      "an indented label and equal amount",
      {
        identity: `<caption><div>Cre</div>
          <div><b>di</b>ts (CFU)</div><div>(<em>5.00</em>)</div></caption>${course}`,
      },
    ],
    [
      "a split label adjacent to introductory text",
      { after: "<h4><b>Course</b><i>C</i><br><em>fu</em> (8.00)</h4>" },
    ],
    [
      "a wrapped dual label with a bracketed amount",
      { after: "<h5>Cre<br>dits (CFU / ECTS) [8.00 / 8.00]</h5>" },
    ],
    [
      "a caption with nested paragraphs and a signed amount",
      {
        identity: `<caption><p>Cre</p><p>dits (CFU) (+8.00)</p></caption>${course}`,
      },
    ],
    [
      "a label wrapper inside a heading",
      { after: "<h2><label>C</label>fu: 8.00</h2>" },
    ],
    [
      "a standalone label after a separator",
      { after: "<h2>Course: Cfu: TBD</h2>" },
    ],
    [
      "a semantic heading before the table",
      {
        before: `${shift}<div role="heading"><span>C</span><br><span>fu (8.00)</span></div>`,
      },
    ],
    [
      "a semantic caption before the table",
      { before: `${shift}<div role="caption">C<br>fu (8.00)</div>` },
    ],
    [
      "an inline wrapper before the table",
      { before: `${shift}<span><label>C</label>fu: 8.00</span>` },
    ],
    [
      "a split table header",
      {
        credits: `${credit}<tr><th><div>C</div><div>fu (8.00)</div></th></tr>`,
      },
    ],
    [
      "a split heading visible only with scripting disabled",
      { before: `<noscript><h3>C<br>fu (8.00)</h3></noscript>${shift}` },
    ],
    [
      "a wrapped caption with the same amount",
      {
        identity: `<caption><span>Cre<b>dits</b> (CFU)</span>: <em>5.00</em></caption>${course}`,
      },
    ],
    [
      "a caption with adjacent wrappers",
      {
        identity: `<caption><b>Course</b><span>Cfu: 8.00</span></caption>${course}`,
      },
    ],
    [
      "a heading with introductory text",
      { after: "<h2>Course 2 — <span>Cfu</span>: 8.00</h2>" },
    ],
    [
      "a wrapped dual label",
      {
        after:
          "<div><h4><b>Credits (CFU / ECTS)</b>：<span>8.00 / 8.00</span></h4></div>",
      },
    ],
    ["a split heading", { after: "<h3><span>C</span>fu<br>8.00</h3>" }],
    ["a heading above its amount", { after: "<h2>Cfu</h2><p>8.00</p>" }],
    ["a single cell", { credits: `${credit}<tr><th>Cfu: 8.00</th></tr>` }],
    [
      "a heading visible only with scripting disabled",
      { before: `<noscript><h2>Cfu: 8.00</h2></noscript>${shift}` },
    ],
  ] as const)("vetoes a second declaration in %s", async (_, options) => {
    const input = guide(options);
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.fragments.some(({ field }) => field === "credits")).toBe(
      false,
    );
    const normalized = await polimiHtmlNormalizer.normalizeForCapture?.(input);
    expect(normalized?.partial).toBe(true);
    expect(normalized?.text).not.toMatch(/"credits":\s*\{/);
    expect(
      (await computeFingerprints(input, polimiHtmlNormalizer))
        .normalizerVersion,
    ).toBe(`${polimiHtmlNormalizer.version}+partial`);
  });

  it.each([
    [
      "the same positional selector in another panel",
      {
        after: `<div><p>Panel</p><table>${row("First", "A")}${row("Other", "5.00")}</table></div>`,
      },
    ],
    ["a repeated row", { credits: credit + credit }],
    ["conflicting rows", { credits: credit + row("Cfu", "8.00") }],
    ["another label", { credits: credit + row("Credits", "5.00") }],
    ["a prose pair", { before: `${shift}<p>Cfu: 5.00</p>` }],
    ["a second table", { after: `<table>${credit}</table>` }],
    [
      "a row in one mode only",
      { before: `<noscript><table>${credit}</table></noscript>`, credits: "" },
    ],
    ["a hidden duplicate", { before: `<noscript><table>${credit}</noscript>` }],
    [
      "extra text in one mode",
      { before: `<noscript><p>Cfu: 8.00</p></noscript>${shift}` },
    ],
    [
      "programme literals in only one reading",
      {
        before: `<section><header><noscript>${programme}</noscript></header><div>${shift}`,
        after: "</div></section>",
      },
    ],
    ["an implicit table end", { end: "" }],
    ["an implicit cell end", { credits: credit.replace("</td>", "") }],
    ["an empty cell", { credits: credit.replace("</tr>", "<td></td></tr>") }],
    ["a hidden value", { credits: credit.replace("<td>5", "<td hidden>5") }],
    ["an encoded amount", { credits: row("Cfu", "5&#46;00") }],
    ["a literal control", { credits: row("Cfu", "<textarea>5.00</textarea>") }],
    [
      "staff in the row",
      {
        credits: credit.replace(
          "</tr>",
          "<td>Lecturer(s)</td><td>STAFFMARK</td></tr>",
        ),
      },
    ],
    [
      "staff in the value",
      { credits: row("Cfu", '5.00<span class="lecturers">STAFFMARK</span>') },
    ],
    ["a linked amount", { credits: row("Cfu", '<a href="/detail">5.00</a>') }],
    [
      "a separate numeric link",
      { after: '<p><a href="/detail">12345</a></p>' },
    ],
    ["a split operand", { credits: row("Cfu", "5.00<br>+ 2") }],
    ["a continuation", { credits: `${credit}<tr><td>+ 2</td></tr>` }],
    [
      "a dual declaration",
      { credits: row("Credits (CFU / ECTS)", "5.00 / 5.00") },
    ],
    [
      "mixed identities",
      { identity: course + row("Course", "045678 - OTHER") },
    ],
  ] as const)("withholds a citation for %s", async (_, options) => {
    const input = guide(options);
    const result = await extractDocument(input, polimiExtractionProfile);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.fragments.filter(({ field }) => field === "credits")).toEqual(
      [],
    );
    const normalized = await polimiHtmlNormalizer.normalizeForCapture?.(input);
    expect(JSON.stringify([result, normalized])).not.toContain("STAFFMARK");
  });

  it.each(["5.00 + 2.00", "5.00 ECTS", "-5.00", "0.00"])(
    "never promotes part of %s to a credit value",
    async (raw) => {
      const input = guide({ credits: row("Cfu", raw) });
      const result = await extractDocument(input, polimiExtractionProfile);
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      for (const citation of result.fragments.filter(
        ({ field }) => field === "credits",
      )) {
        expect(citation.text).toBe(raw);
        expect(citation.locator.selector).toBeNull();
      }
    },
  );
});
