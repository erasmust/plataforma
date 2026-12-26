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
