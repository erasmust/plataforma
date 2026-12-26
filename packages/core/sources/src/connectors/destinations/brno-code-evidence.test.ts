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

function card(body: string) {
  return {
    bytes: Buffer.from(`<html><body><main><h1>Synthetic Graphs</h1>${body}
      <h2>Syllabus</h2><p>Graph traversal and invariants.</p></main></body></html>`),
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
