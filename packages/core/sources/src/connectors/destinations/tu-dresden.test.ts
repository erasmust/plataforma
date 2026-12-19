import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { buildSyntheticPdf } from "../../extraction/test-pdf.ts";
import { computeFingerprints } from "../../normalizer.ts";
import { createSafeProfileNormalizer } from "../configurable.ts";
import {
  tuDresdenConnector,
  tuDresdenExtractionProfile,
} from "./tu-dresden.ts";

const heading = "Frequency of the";
const notice = "Only the German version is legally binding.";
const sentence = "The module is offered every semester.";
const interrupted = "The module is offered hidden@example.test every semester.";
const normalizer = tuDresdenConnector.normalizer;
const source = {
  contentType: "application/pdf",
  url: "https://example.test/module.pdf",
};

async function readInterruptedGuide(lines: string[], nextPage?: string[]) {
  const first = [
    "Module number: SYN42",
    "Module name: Fictional Systems",
    "Content A synthetic experiment.",
    "Credits and grades 4 credit points.",
    ...lines,
  ];
  const input = {
    ...source,
    bytes: buildSyntheticPdf({ pages: nextPage ? [first, nextPage] : [first] }),
  };
  const result = await extractDocument(input, tuDresdenExtractionProfile);
  const normalized = await normalizer.normalize(input);
  expect(JSON.stringify([result, normalized])).not.toMatch(
    /hidden|example[.]test/i,
  );
  expect(result.fields.period).toBeNull();
  expect(result.fragments.some((f) => f.field === "period")).toBe(false);
  expect(result.qualityReport.needsReview).toBe(true);
  expect(result.qualityReport.reasons).toEqual([
    "doubtful:period:unlocatable_evidence",
  ]);
  expect((await computeFingerprints(input, normalizer)).normalizerVersion).toBe(
    `${normalizer.version}+partial`,
  );
  return result;
}

describe("FU-08 · interrupted sections", () => {
  it.each([
    ["every", "Responsible lecturer", "winter semester."],
    ["only if", "RESPONSIBLE LECTURER:", "enough students register."],
    ["in the", "Responsible lecturer:", "summer."],
  ])(
    "withholds a value cut after %s by a discarded section",
    async (start, label, end) => {
      const result = await readInterruptedGuide([
        `${heading} The module is offered ${start}`,
        label,
        "Hidden Name",
        end,
        "module",
        "Workload 90 hours",
      ]);
      expect(result.fragments.some((f) => f.locator.section === heading)).toBe(
        false,
      );
    },
  );

  it("detects an intervening personal section on the next page", async () => {
    await readInterruptedGuide(
      [`${heading} The module is offered in winter`],
      ["Responsible lecturer", "Hidden Name", "only by arrangement.", "module"],
    );
  });

  it("does not mistake an unrelated discarded section for a cut", async () => {
    const input = {
      ...source,
      bytes: buildSyntheticPdf({
        pages: [
          [
            "Responsible lecturer",
            "Hidden Name",
            `${heading} ${sentence}`,
            "module",
            "Workload 90 hours",
            "Responsible lecturer",
            "Hidden Name",
          ],
        ],
      }),
    };
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.period).toBe(sentence);
    expect(
      (await computeFingerprints(input, normalizer)).normalizerVersion,
    ).toBe(normalizer.version);
    expect(JSON.stringify(result)).not.toContain("Hidden");
  });

  it("keeps repeated notices at distinct offsets and never joins them over a contact", async () => {
    const result = await readInterruptedGuide([
      `${heading} ${sentence}`,
      "module",
      notice,
      "hidden@example.test",
      notice,
    ]);
    const offsets = [
      `${sentence}\nmodule\n`.length,
      `${sentence}\nmodule\n${notice}\n`.length,
    ];
    expect(
      result.fragments.filter((f) => f.locator.section === heading),
    ).toMatchObject(
      offsets.map((startOffset) => ({
        field: "section",
        text: notice,
        locator: { startOffset, endOffset: startOffset + notice.length },
      })),
    );
  });

  it("keeps a contiguous notice beside an email without a label tail", async () => {
    const result = await readInterruptedGuide([
      `${heading} ${sentence}`,
      `hidden@example.test ${notice}`,
    ]);
    const startOffset = sentence.length + 1;
    expect(
      result.fragments.filter((f) => f.locator.section === heading),
    ).toMatchObject([
      {
        field: "section",
        text: notice,
        locator: { startOffset, endOffset: startOffset + notice.length },
      },
    ]);
  });

  it.each([
    ["The module is offered every", "module winter semester."],
    ["The module is offered", "module every", "winter semester."],
    ["The module is offered", "only in winter."],
  ])(
    "keeps a separate notice after a wrapped value starting with %s",
    async (...rows) => {
      const result = await readInterruptedGuide([
        `${heading} ${rows[0]}`,
        ...rows.slice(1),
        "hidden@example.test",
        notice,
      ]);
      const startOffset = rows.join("\n").length + 1;
      expect(
        result.fragments.filter((f) => f.locator.section === heading),
      ).toMatchObject([
        {
          field: "section",
          text: notice,
          locator: { startOffset, endOffset: startOffset + notice.length },
        },
      ]);
    },
  );

  it("does not reconstruct a notice interrupted by an inline contact", async () => {
    const result = await readInterruptedGuide([
      `${heading} ${sentence}`,
      "module",
      "Only the German hidden@example.test version is legally binding.",
    ]);
    expect(result.fragments.some((f) => f.locator.section === heading)).toBe(
      false,
    );
  });

  it.each([
    ["hidden@example.test", notice],
    [
      "Responsible lecturer: Hidden Name",
      "The German text alone takes precedence.",
    ],
    [
      "hidden@example.test",
      "Only the German version of this description\nis legally binding.",
    ],
  ])(
    "preserves a separate literal notice after %s",
    async (contact, legend) => {
      const result = await readInterruptedGuide([
        `${heading} ${sentence}`,
        "module",
        contact,
        ...legend.split("\n"),
      ]);
      const section = result.document.sections.find(
        (s) => s.heading === heading,
      );
      const startOffset = `${sentence}\nmodule\n`.length;
      const endOffset = startOffset + legend.length;
      expect(section?.text.slice(startOffset, endOffset)).toBe(legend);
      expect(
        result.fragments.filter((f) => f.locator.section === heading),
      ).toMatchObject([
        {
          field: "section",
          text: legend,
          locator: {
            page: 1,
            section: heading,
            selector: null,
            startOffset,
            endOffset,
          },
        },
      ]);
    },
  );
});

describe("FU-08 · split frequency heading", () => {
  it("quotes only the complete sentence in the value column and keeps the AR-13 projection", async () => {
    const bytes = buildSyntheticPdf({
      author: "Hidden Author",
      pages: [
        [
          notice,
          "Responsible lecturer: Hidden Name, hidden@example.test",
          { text: heading, x: 48, y: 680 },
          { text: sentence, x: 190, y: 680 },
          { text: "module", x: 48, y: 664 },
          { text: "Workload 90 hours", x: 48, y: 640 },
        ],
      ],
    });
    const input = { bytes, ...source };
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(JSON.stringify(result)).not.toMatch(/Hidden|example[.]test/);
    expect(result.fragments.some((f) => f.text === notice)).toBe(true);
    expect(normalizer.version).toBe("tu-dresden-pdf-norm@1.2.1");
    expect(await normalizer.normalize(input)).toBe(
      [notice, heading, sentence, "module", "Workload", "90 hours"].join("\n"),
    );
    expect(result.fields.period).toBe(sentence);
    const periods = result.fragments.filter((f) => f.field === "period");
    expect(periods).toMatchObject([
      {
        text: sentence,
        locator: {
          page: 1,
          section: heading,
          selector: null,
          startOffset: 0,
          endOffset: sentence.length,
        },
      },
    ]);
    for (const { locator, text } of periods) {
      const section = result.document.sections.find(
        (s) => s.heading === locator.section && s.page === locator.page,
      );
      expect(section?.text.slice(locator.startOffset, locator.endOffset)).toBe(
        text,
      );
    }
    expect(result.extractorVersion).toBe("rules@1.0.0+tu-dresden-pdf@1.2.1");
  });

  it.each([
    [heading, sentence],
    [heading, "The module is offered every semester if enough students enrol."],
    [
      heading,
      "The module is offered every semester\nif enough students enrol.",
    ],
    [heading, `${sentence}\nOnly if enough students enrol.`],
    [heading, `${sentence}\nmodule only available on request.`],
    [heading, "The module is offered as a separate\nmodule"],
    [heading, "The module is offered as an optional lab incl.\nmodule"],
    [heading, "The module is offered every semester\nif requested.\nmodule"],
    [heading, `${sentence}\nmodule\nOnly in odd years.`],
    [heading, "The module is offered every semester. See annex.\nmodule"],
    [heading, "The module is offered every semester. module"],
    ["Module frequency", `${sentence}\nmodule`],
  ])("preserves %s with value %s", async (label, value) => {
    const bytes = buildSyntheticPdf({
      pages: [`${label} ${value}`.split("\n")],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(result.fields.period).toBe(value);
    expect(result.fragments.find((f) => f.field === "period")?.text).toBe(
      value,
    );
  });

  it("keeps a condition in the same sentence as the semester", async () => {
    const conditional =
      "The module is offered only on request every winter semester.";
    const bytes = buildSyntheticPdf({
      pages: [[`${heading} ${conditional}`, "module"]],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(result.fields.period).toBe(conditional);
    expect(result.fragments.find((f) => f.field === "period")?.text).toBe(
      conditional,
    );
  });

  it("preserves document order when both styles of frequency heading occur", async () => {
    const bytes = buildSyntheticPdf({
      pages: [
        [`${heading} ${sentence}`, "module", "Module frequency Another value."],
      ],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(result.fields.period).toBe(sentence);
    expect(
      result.fragments.find((f) => f.field === "period")?.locator.section,
    ).toBe(heading);
  });

  it("does not quote a period without a condition on the next page", async () => {
    const condition = "Only when staffing permits.";
    const input = {
      ...source,
      bytes: buildSyntheticPdf({
        pages: [
          [`${heading} ${sentence}`, "module"],
          [condition, "Workload 90 hours"],
        ],
      }),
    };
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(result.fields.period).toBeNull();
    expect(result.fragments.some((f) => f.field === "period")).toBe(false);
    expect(result.fragments).toContainEqual(
      expect.objectContaining({
        field: "section",
        text: condition,
        locator: expect.objectContaining({ page: 2 }),
      }),
    );
    expect(result.qualityReport.reasons).toContain(
      "doubtful:period:unlocatable_evidence",
    );
    expect(
      (await computeFingerprints(input, normalizer)).normalizerVersion,
    ).toBe(`${normalizer.version}+partial`);
  });

  it.each([
    [interrupted],
    ["The module is offered every", "hidden@example.test", "semester."],
    [
      "The module is offered every",
      "Responsible lecturer: Hidden Name",
      "semester.",
    ],
    ["The module is offered every", "Phone: +49 123 456 7890", "semester."],
  ])("does not cite across a removed contact in %s", async (...lines) => {
    const bytes = buildSyntheticPdf({
      pages: [[`${heading} ${lines[0]}`, ...lines.slice(1), "module"]],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(JSON.stringify(result)).not.toMatch(/hidden|7890/i);
    expect(result.fields.period).toBeNull();
    expect(result.fragments).toEqual([]);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:period:unlocatable_evidence",
    );
  });

  it.each([true, false])(
    "distinguishes repeated headings by section id (first interrupted: %s)",
    async (first) => {
      const lines = first ? [interrupted, sentence] : [sentence, interrupted];
      const bytes = buildSyntheticPdf({
        pages: [lines.flatMap((line) => [`${heading} ${line}`, "module"])],
      });
      const result = await extractDocument(
        { bytes },
        tuDresdenExtractionProfile,
      );
      expect(result.fields.period).toBeNull();
      expect(result.qualityReport.reasons).toContain(
        "doubtful:period:unlocatable_evidence",
      );
      expect(result.fragments).toMatchObject([
        { field: "section", text: `${sentence}\nmodule` },
      ]);
    },
  );

  it("preserves historical sanitized text and marks only the interrupted reading as partial", async () => {
    const previous = createSafeProfileNormalizer(tuDresdenExtractionProfile, {
      version: "tu-dresden-pdf-norm@1.2.0",
    });
    const read = async (value: string) => {
      const input = {
        ...source,
        bytes: buildSyntheticPdf({
          pages: [
            [
              notice,
              "Module number: SYN42",
              "Module name: Fictional Systems",
              "Responsible lecturer: Hidden Name",
              "Content A synthetic experiment.",
            ],
            [
              "Credits and grades 4 credit points.",
              `${heading} ${value}`,
              "module",
            ],
          ],
        }),
      };
      const old = await computeFingerprints(input, previous);
      const current = await computeFingerprints(input, normalizer);
      expect(current.normalizedTextSha256).toBe(old.normalizedTextSha256);
      expect(current.normalizedTextSha256).not.toBe(current.fileSha256);
      expect(await normalizer.normalize(input)).toBe(
        await previous.normalize(input),
      );
      const result = await extractDocument(input, tuDresdenExtractionProfile);
      expect(JSON.stringify(result)).not.toMatch(/hidden/i);
      return { result, current };
    };
    const clean = await read(sentence);
    const partial = await read(interrupted);
    expect(clean.current.fileSha256).not.toBe(partial.current.fileSha256);
    expect(clean.current.normalizedTextSha256).toBe(
      partial.current.normalizedTextSha256,
    );
    expect(clean.current.normalizerVersion).toBe(normalizer.version);
    expect(partial.current.normalizerVersion).toBe(
      `${normalizer.version}+partial`,
    );
    expect(clean.result.qualityReport.needsReview).toBe(false);
    expect(partial.result.qualityReport.reasons).toEqual([
      "doubtful:period:unlocatable_evidence",
    ]);
  });
});
