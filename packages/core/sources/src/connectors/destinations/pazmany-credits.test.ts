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

describe("FU-06 · single-course PDF credits", () => {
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
      "pazmany-itk-pdf-norm@1.2.0",
    );
    expect(
      await pazmanyConnector.normalizer.normalize({
        bytes,
        contentType: "application/pdf",
        url: "https://example.test/guide.pdf",
      }),
    ).toBe([...course, line, description].join("\n"));
  });
});
