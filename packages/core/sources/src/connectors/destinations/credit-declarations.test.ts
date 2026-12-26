import { describe, expect, it } from "vitest";
import { extractDocument } from "../../extraction/extractor.ts";
import type { ConnectorExtractionProfile } from "../../extraction/types.ts";
import { brnoFitExtractionProfile } from "./brno-fit.ts";
import { polimiExtractionProfile } from "./polimi.ts";
import { aghExtractionProfile, lodzExtractionProfile } from "./sylabus-pl.ts";

const row = (label: string, value: string) =>
  `<tr><td>${label}</td><td>${value}</td></tr>`;

function guide(profile: ConnectorExtractionProfile, rows: string, extra = "") {
  const milan = profile === polimiExtractionProfile;
  const html = `<main>
    <h1>Synthetic module</h1>
    <table>
      ${milan ? row("Course", "012345 - Synthetic module") : row("Course code", "SYN01")}
      ${rows}
    </table>
    ${extra}
    <h2>${milan ? "Topics" : "Course contents"}</h2><p>Graph traversal.</p>
  </main>`;
  return extractDocument(
    { bytes: Buffer.from(html), contentType: "text/html; charset=utf-8" },
    profile,
  );
}

const labeled =
  (profile: ConnectorExtractionProfile, label: string) =>
  (...values: string[]) =>
    guide(profile, values.map((value) => row(label, value)).join(""));

const brno = labeled(brnoFitExtractionProfile, "Credits");
const brnoAnnotation = (...values: string[]) =>
  guide(
    brnoFitExtractionProfile,
    "",
    values
      .map((value) => `<span class="b-detail__annot-item">${value}</span>`)
      .join(""),
  );
const milanDual = labeled(polimiExtractionProfile, "Credits (CFU / ECTS)");
const milanCfu = labeled(polimiExtractionProfile, "Cfu");
const agh = labeled(aghExtractionProfile, "Number of ECTS credits");
const lodz = labeled(lodzExtractionProfile, "Total ECTS points");

describe("I1-11 · HTML credit declarations", () => {
  it.each([
    ["Brno", brno, "5 credits", "5", "ECTS"],
    ["Brno annotation", brnoAnnotation, "4,50 credits", "4.50", "ECTS"],
    ["Milan dual label", milanDual, "5.0 / 5.00", "5.0", "CFU"],
    ["Milan Cfu", milanCfu, "3.50 CFU", "3.50", "CFU"],
    ["AGH", agh, "6 ECTS (150 hours)", "6", "ECTS"],
    ["Łódź", lodz, "4,25", "4.25", "ECTS"],
  ] as const)(
    "%s keeps the exact value, system and literal citation",
    async (_, extract, raw, value, system) => {
      const { fields, qualityReport, fragments, document } = await extract(raw);
      expect(qualityReport.needsReview).toBe(false);
      expect(fields.credits).toEqual({ value, system, raw });
      const quotes = fragments.filter(({ field }) => field === "credits");
      expect(quotes.map(({ text }) => text)).toEqual([raw]);
      for (const { locator } of quotes) {
        const { section, startOffset, endOffset } = locator;
        // Selector offsets refer to the annotation, label offsets to the section.
        if (extract === brnoAnnotation) {
          expect(locator.selector).toBeTruthy();
          expect([startOffset, endOffset]).toEqual([0, raw.length]);
        } else {
          const source = document.sections.find(
            ({ heading }) => heading === section,
          );
          expect(source?.text.slice(startOffset, endOffset)).toBe(raw);
        }
      }
    },
  );

  it("AGH rejects a negative amount even with an explicit ECTS unit", async () => {
    const result = await agh("−4 ECTS");
    expect(result.fields.credits).toBeNull();
    expect(result.qualityReport.needsReview).toBe(true);
    expect(result.qualityReport.reasons).toContain(
      "doubtful:credits:non_positive_credits",
    );
    expect(result.fragments.some(({ field }) => field === "credits")).toBe(
      false,
    );
  });
});

describe("I1-11 · ambiguous or unsupported credit declarations", () => {
  it.each(["+", "×", "or", "CFU", "CP", "hours"])(
    "does not classify %s as an independent metadata label",
    async (operator) => {
      const { fields, fragments, qualityReport } = await guide(
        lodzExtractionProfile,
        `<tr><td>Total ECTS points</td><td>4</td><td>${operator}</td><td>Semester 2</td></tr>`,
      );
      expect(fields.credits).toBeNull();
      expect(fragments.filter(({ field }) => field === "credits")).toEqual([]);
      expect(qualityReport.reasons).toContain(
        "doubtful:credits:unlocatable_evidence",
      );
    },
  );

  it.each([
    "<td>Total ECTS points</td><td>4</td><td>Course coordinator</td><td>+ 2 ECTS</td>",
    "<td>Total ECTS points</td><td>4</td><td>Course coordinator</td><td>Private<br>+ 2</td>",
    "<td>Total ECTS points</td><td>4</td><td>Period</td><td>Semester 3</td><td>+</td><td>2 ECTS</td>",
    '<td>+</td><td>2 ECTS</td><td><div class="row_header">Total ECTS points</div><div>4</div></td>',
    '<td><div class="row_header">Total ECTS points</div><div>4</div></td><td>CP</td>',
  ])("does not ignore a competing amount or unit in %s", async (cells) => {
    const { fields, qualityReport } = await guide(
      lodzExtractionProfile,
      `<tr>${cells}</tr>`,
    );
    expect(fields.credits).toBeNull();
    expect(qualityReport.needsReview).toBe(true);
  });

  it.each([
    ["Brno label", ["5 / 6 credits"], brno],
    ["Brno annotation", ["5 / 6 credits"], brnoAnnotation],
    ["Brno signed annotation", ["−5 credits"], brnoAnnotation],
    ["Milan alternatives", ["5.0 / 10.0"], milanDual],
    ["Milan components", ["5.0 + 3.0"], milanDual],
    ["Milan explicit unit under the dual label", ["5.0 ECTS"], milanDual],
    ["Milan conflicting Cfu rows", ["5.00", "3.00"], milanCfu],
    ["AGH components with units", ["3 ECTS + 2 ECTS"], agh],
    ["AGH workload alone", ["150 hours"], agh],
    ["AGH unit contradicting the ECTS label", ["4 CFU"], agh],
    ["Łódź alternatives", ["4 / 6"], lodz],
    ["Łódź components", ["4 + 2"], lodz],
    ["Łódź conflicting totals", ["4", "6"], lodz],
  ] as const)(
    "%s sends %s for review without selecting a credit value",
    async (_, declarations, extract) => {
      const { fields, qualityReport, fragments } = await extract(
        ...declarations,
      );
      expect({
        credits: fields.credits,
        needsReview: qualityReport.needsReview,
      }).toEqual({
        credits: null,
        needsReview: true,
      });
      expect(qualityReport.doubtfulFields).toContainEqual(
        expect.objectContaining({ field: "credits" }),
      );
      // If retained for review, evidence must not single out a suffix or one disputed row.
      const quotes = fragments
        .filter(({ field }) => field === "credits")
        .map(({ text }) => text);
      expect([[], declarations]).toContainEqual(quotes);
    },
  );
});
