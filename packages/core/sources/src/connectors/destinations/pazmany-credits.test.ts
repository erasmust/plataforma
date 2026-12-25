import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import { buildSyntheticPdf } from "../../extraction/test-pdf.ts";
import { pazmanyConnector, pazmanyExtractionProfile } from "./pazmany.ts";

const course = [
  "SUBJECT NAME: Taller",
  "SUBJECT CODE: X-SYN-A",
  "SEMESTER: SPRING",
];
const description = "COURSE DESCRIPTION: Evidencia.";

function extract(...declarations: string[]) {
  const bytes = buildSyntheticPdf({
    pages: [[...course, ...declarations, description]],
  });
  return extractDocument({ bytes }, pazmanyExtractionProfile);
}

function normalize(pages: string[][]) {
  return pazmanyConnector.normalizer.normalize({
    bytes: buildSyntheticPdf({ pages }),
    contentType: "application/pdf",
    url: "https://example.test/guide.pdf",
  });
}

describe("FU-06 · single-course PDF credits", () => {
  const credit = "ECTS CREDIT VALUE: 3";
  it.each([
    ["/ 4", false],
    ["+ 4", false],
    ["/ -4", false],
    ["or +4", true],
    [",5 / 4", false],
    ["4,", true],
    [",5", false],
    [".5 ECTS", true],
    ["- 4", true],
    ["– 4", false],
    ["or 4", true],
    ["4 CREDITS", true],
    ["/", true],
    ["-", false],
  ] as const)(
    "withholds a prefix followed by %s (page break: %s)",
    async (next, pageBreak) => {
      const start = [...course, credit];
      const end = [next, description];
      const pages = pageBreak ? [start, end] : [[...start, ...end]];
      const result = await extractDocument(
        { bytes: buildSyntheticPdf({ pages }) },
        pazmanyExtractionProfile,
      );
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      expect(result.qualityReport.doubtfulFields).toContainEqual({
        field: "credits",
        reason: "unparseable_credits",
      });
      expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
      expect(result.fields.contents).toBe("Evidencia.");
    },
  );

  it.each([
    [`${credit} ficticio@example.test`],
    [`${credit} /`],
    [`${credit}-`],
  ])("does not accredit %s", async (line) => {
    const result = await extract(line);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(JSON.stringify(result)).not.toContain("ficticio@example.test");
    expect(result.fragments.some((f) => f.field === "credits")).toBe(false);
  });

  it.each([true, false])(
    "only locates the intact duplicate (first: %s)",
    async (intactFirst) => {
      const redacted = `${credit} ficticio@example.test`;
      const result = await extract(
        ...(intactFirst ? [credit, redacted] : [redacted, credit]),
      );
      expect(result.fields.credits).toBeNull();
      expect(result.qualityReport.needsReview).toBe(true);
      const fragments = result.fragments.filter((f) => f.field === "credits");
      expect(fragments).toHaveLength(1);
      const text = [...course, credit, credit].join("\n");
      expect(fragments[0]?.locator.startOffset).toBe(
        intactFirst ? text.indexOf("3") : text.lastIndexOf("3"),
      );
    },
  );

  it("does not let a complete duplicate vouch for a split one", async () => {
    const result = await extract(credit, "/ 4", credit);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    const fragments = result.fragments.filter((f) => f.field === "credits");
    expect(fragments).toHaveLength(1);
    expect(fragments[0]?.locator.startOffset).toBe(
      result.document.sections[0]?.text.lastIndexOf("3"),
    );
  });

  it("keeps both intact occurrences across a dropped lecturer line", async () => {
    const result = await extract(credit, "LECTURER: DOCENTE FICTICIO", credit);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.fields.credits?.value).toBe("3");
    const text = [...course, credit, credit].join("\n");
    expect(
      result.fragments
        .filter((f) => f.field === "credits")
        .map((f) => f.locator.startOffset),
    ).toEqual([text.indexOf("3"), text.lastIndexOf("3")]);
  });

  it("distinguishes AR-13 evidence without fingerprinting the removed contact", async () => {
    const page = (suffix: string) => [
      [...course, credit + suffix, description],
    ];
    const clean = await normalize(page(""));
    const redacted = await normalize(page(" ficticio@example.test"));
    expect(clean).toBeTruthy();
    expect(redacted).toBeTruthy();
    expect(redacted).not.toContain("ficticio@example.test");
    expect(redacted).not.toBe(clean);
    expect(await normalize(page(" otro@example.test"))).toBe(redacted);
    expect(await normalize([[...course, credit, "/", description]])).not.toBe(
      clean,
    );
  });

  it.each([
    ["ECTS CREDIT VALUE: 3 / 4", "unparseable_credits"],
    ["ECTS CREDIT VALUE 5.0 + 3.0", "unparseable_credits"],
    ["ECTS CREDITS: 3 ECTS or 4 ECTS", "unparseable_credits"],
    ["ECTS CREDIT VALUE: 3 CFU", "unparseable_credits"],
    ["ECTS CREDIT VALUE: 3 ECTS / CP", "unparseable_credits"],
    ["CREDITS: 3", "unparseable_credits"],
    ["ECTS CREDIT VALUE: 1-4 CREDITS", "credit_range"],
    ["ECTS CREDIT VALUE: 0.00", "non_positive_credits"],
    ["ECTS CREDIT VALUE: -3", "non_positive_credits"],
    ["ECTS CREDIT VALUE -3", "non_positive_credits"],
    ["ECTS CREDIT VALUE: +3", "unparseable_credits"],
    ["ECTS CREDIT VALUE: - 3", "unparseable_credits"],
  ])("withholds %s for review", async (line, reason) => {
    const result = await extract(line);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.doubtfulFields).toContainEqual({
      field: "credits",
      reason,
    });
    expect(result.fields.code).toBe("X-SYN-A");
  });

  it.each([
    ["ECTS CREDIT VALUE: 3", "ECTS CREDIT VALUE: 4"],
    ["ECTS CREDIT VALUE 4", "ECTS CREDIT VALUE: 3"],
    ["ECTS CREDITS: 3", "ECTS CREDIT VALUE 4"],
  ])("compares %s with %s", async (first, second) => {
    const result = await extract(first, second);
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.doubtfulFields).toContainEqual({
      field: "credits",
      reason: "conflicting_values",
    });
  });

  it("does not ignore an ambiguous row after an exact one", async () => {
    const result = await extract("ECTS CREDIT VALUE: 3", "CREDITS: 3 / 4");
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
  });

  it("retains decimal precision and locates each agreeing declaration", async () => {
    const first = "ECTS CREDIT VALUE: 6,50 CREDITS";
    const second = "CREDITS: 6.5 ECTS";
    const result = await extract(first, second);
    expect(result.qualityReport.needsReview).toBe(false);
    expect(result.fields.credits).toEqual({
      value: "6.50",
      system: "ECTS",
      raw: "6,50 CREDITS",
    });
    const fragments = result.fragments.filter((f) => f.field === "credits");
    expect(fragments.map((f) => f.text)).toEqual(["6,50 CREDITS", "6.5 ECTS"]);
    const page = [...course, first, second, description].join("\n");
    for (const { text, locator } of fragments) {
      expect(locator.page).toBe(1);
      expect(page.slice(locator.startOffset, locator.endOffset)).toBe(text);
    }
  });

  it("reads the sign on the sanitized line and keeps the AR-13 text", async () => {
    const line = "ECTS CREDIT VALUE: -3";
    const bytes = buildSyntheticPdf({
      pages: [[...course, line, "LECTURER: DOCENTE FICTICIO", description]],
    });
    const result = await extractDocument({ bytes }, pazmanyExtractionProfile);
    expect(JSON.stringify(result)).not.toContain("DOCENTE FICTICIO");
    expect(result.fields.credits).toBeNull();
    expect(result.fragments.filter((f) => f.field === "credits")).toMatchObject(
      [{ text: "-3", locator: { page: 1 } }],
    );
    expect(pazmanyConnector.normalizer.version).toBe(
      "pazmany-itk-pdf-norm@1.3.0",
    );
    expect(
      await pazmanyConnector.normalizer.normalize({
        bytes,
        contentType: "application/pdf",
        url: "https://example.test/guide.pdf",
      }),
    ).toBe(
      JSON.stringify([
        1,
        false,
        null,
        [...course, line, description],
        Array.from({ length: 5 }, () => [true, false]),
      ]),
    );
  });
});
