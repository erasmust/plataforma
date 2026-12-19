import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { buildSyntheticPdf } from "../../extraction/test-pdf.ts";
import {
  tuDresdenConnector,
  tuDresdenExtractionProfile,
} from "./tu-dresden.ts";

const heading = "Frequency of the";
const notice = "Only the German version is legally binding.";
const sentence = "The module is offered every semester.";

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
    const input = {
      bytes,
      contentType: "application/pdf",
      url: "https://example.test/module.pdf",
    };
    const result = await extractDocument(input, tuDresdenExtractionProfile);
    expect(JSON.stringify(result)).not.toMatch(/Hidden|example[.]test/);
    expect(result.fragments.some((f) => f.text === notice)).toBe(true);
    expect(tuDresdenConnector.normalizer.version).toBe(
      "tu-dresden-pdf-norm@1.2.0",
    );
    expect(await tuDresdenConnector.normalizer.normalize(input)).toBe(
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
    [heading, `${sentence}\nmodule\nOnly in odd years.`],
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

  it.each([
    ["The module is offered hidden@example.test every semester."],
    ["The module is offered every", "hidden@example.test", "semester."],
  ])("does not cite across a removed contact in %s", async (...lines) => {
    const bytes = buildSyntheticPdf({
      pages: [[`${heading} ${lines[0]}`, ...lines.slice(1), "module"]],
    });
    const result = await extractDocument({ bytes }, tuDresdenExtractionProfile);
    expect(JSON.stringify(result)).not.toContain("hidden");
    expect(result.fields.period).toBeNull();
    expect(result.fragments.some((f) => f.field === "period")).toBe(false);
  });
});
