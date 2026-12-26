import { describe, expect, it } from "vitest";
import {
  agreeHtmlCreditValues,
  isReviewableHtmlCredit,
  parseHtmlCreditValue,
} from "./html-credit-values.ts";

describe("literal credit evidence for review", () => {
  it.each([
    "555 0100",
    "555-0100",
    "5 ECTS + 5550100",
    "5 ECTS\n+ 5550100",
    "5 ECTS\n555 0100",
    "5 ECTS\n555 / 0100",
    "5 ECTS\n+ 2 ECTS\n555 0100",
    "5 ECTS @ 2 ECTS",
  ])("excludes unbound digits and arbitrary punctuation in %s", (text) => {
    expect(isReviewableHtmlCredit(text)).toBe(false);
  });
  it.each([
    "5.0 / 10.0",
    "5 ECTS / hp",
    "5 ECTS or 10 ECTS",
    "5\n+ 2 ECTS",
    "7.5 credits\n+ 2.5 hp",
  ])("keeps a complete credit expression in %s", (text) => {
    expect(isReviewableHtmlCredit(text)).toBe(true);
  });
});

describe("complete HTML credit values", () => {
  it.each([
    ["10", "ECTS", "10"],
    ["7,50", "hp", "7.50"],
    ["7.5 credits", "hp", "7.5"],
    ["7,50 hp", "hp", "7.50"],
    ["7.5 högskolepoäng", "hp", "7.5"],
    ["1 hogskolepoang", "hp", "1"],
    ["4,50 credits", "ECTS", "4.50"],
    ["4.25 ECTS", "ECTS", "4.25"],
    ["3.50 CFU", "CFU", "3.50"],
    ["005.00", "CFU", "005.00"],
    ["0,000000000000000001", "ECTS", "0.000000000000000001"],
  ])("keeps the original %s in %s", (raw, system, value) => {
    expect(parseHtmlCreditValue(raw, system, "single")).toEqual({
      ok: true,
      credits: { raw, system, value },
    });
  });

  it("requires a unit for values taken from a title or a mixed annotation", () => {
    const raw = " 4,50\u00a0CREDITS ";
    expect(parseHtmlCreditValue(raw, "ECTS", "unit_required")).toEqual({
      ok: true,
      credits: { raw, system: "ECTS", value: "4.50" },
    });
    expect(parseHtmlCreditValue("4,50", "ECTS", "unit_required").ok).toBe(
      false,
    );
  });

  it.each([undefined, "", " ", "unknown"])(
    "does not infer a system when the profile supplies %s",
    (system) => {
      expect(parseHtmlCreditValue("5 ECTS", system, "single").ok).toBe(false);
    },
  );
});

describe("signs and separators", () => {
  it.each(["0", "00,00", "-5", "−4 ECTS", "–6 credits", "‒3", "‑4", "—8"])(
    "keeps the non-positive diagnosis for %s",
    (raw) => {
      expect(parseHtmlCreditValue(raw, "ECTS", "single")).toEqual({
        ok: false,
        reason: "non_positive_credits",
      });
    },
  );

  it.each([
    "",
    "NA.",
    "+5",
    "− 5",
    "±5",
    "≥ 5",
    "≈5",
    ".5",
    ",5",
    "5.",
    "5,",
    "5..0",
    "5,0.0",
    "5 000",
    "5e1",
    "5 %",
    "5.0 + 3.0",
    "5 – 10",
    "5−10 ECTS",
    "5 to 10",
  ])("rejects malformed or compound numbers in %s", (raw) => {
    expect(parseHtmlCreditValue(raw, "ECTS", "single").ok).toBe(false);
  });
});

describe("units and alternatives", () => {
  it.each([
    "5ECTS",
    "5 ECTS*",
    "5 ECTS provisional",
    "5 / 6 credits",
    "5 ECTS or 10 ECTS",
    "5 ECTS\n+ 3 ECTS",
    "−\n5 credits",
    "2 × 5 credits",
    "5 credits\n∼ 8 credits",
    "5\nCP",
    "5 | + | 2 ECTS",
    "5\nor: 2 ECTS",
    "5 ECTS\n5 ECTS",
    "5 ECTS / hp",
    "5 ECTS (CFU)",
    "5 ECTS / 5 ECTS",
    "5 ECTS = 5 hp",
    "150 hours",
    "150 hours / 5 ECTS",
    "5 credits (150 hours)",
    "5 CFU",
    "5 hp",
    "5 CP",
    "5 units",
    "5 CATS",
    "5 credit points",
  ])("never takes a numeric substring from %s", (raw) => {
    expect(parseHtmlCreditValue(raw, "ECTS", "single")).toEqual({
      ok: false,
      reason: expect.any(String),
    });
  });

  it.each([
    "7,5 / 10 credits",
    "7.5 credits + 2.5 hp",
    "7,5 hp or 10 hp",
    "7.5 hp / 10 hp",
    "7.5 hp / ECTS",
    "7.5 ECTS",
    "7,50 högskolepoäng extra",
  ])("does not infer hp from %s", (raw) => {
    expect(parseHtmlCreditValue(raw, "hp", "unit_required").ok).toBe(false);
  });
});

describe("parenthesized workload", () => {
  it("accepts a workload only with the explicit format and credit unit", () => {
    const raw = "6 ECTS (150 hours)";
    expect(parseHtmlCreditValue(raw, "ECTS", "with_workload")).toEqual({
      ok: true,
      credits: { raw, system: "ECTS", value: "6" },
    });
    expect(parseHtmlCreditValue(raw, "ECTS", "single").ok).toBe(false);
    expect(parseHtmlCreditValue("6", "ECTS", "with_workload").ok).toBe(true);
  });

  it.each([
    "150 hours",
    "6 (150 hours)",
    "6 CFU (150 hours)",
    "6 ECTS (150 ECTS)",
    "6 ECTS (150 hours) + 2",
    "6 ECTS (150 / 2 hours)",
    "6 ECTS (150 hours) (60 hours)",
    "6 ECTS 150 hours",
  ])("does not treat %s as a credit value with workload", (raw) => {
    expect(parseHtmlCreditValue(raw, "ECTS", "with_workload").ok).toBe(false);
  });
});

describe("explicit dual labels", () => {
  it.each(["5.0 / 5.00", "5.0/005,000"])(
    "accepts %s only under a dedicated dual label",
    (raw) => {
      expect(parseHtmlCreditValue(raw, "CFU", "equal_pair")).toEqual({
        ok: true,
        credits: { raw, value: "5.0", system: "CFU" },
      });
      expect(parseHtmlCreditValue(raw, "CFU", "single").ok).toBe(false);
    },
  );

  it.each([
    "5.0 / 10.0",
    "5.0 + 3.0",
    "5.0 ECTS",
    "5.0",
    "5.0 / 5.00 CFU",
    "0 / 0",
    "5 / -5",
    "5 / 5 / 5",
    "5 CFU / 5 ECTS",
    "5 / 5.000000000000000001",
  ])("never asserts an operand from %s under a dual label", (raw) => {
    expect(parseHtmlCreditValue(raw, "CFU", "equal_pair").ok).toBe(false);
  });
});

describe("agreement of exact HTML declarations", () => {
  const first = parseHtmlCreditValue("7.5 credits", "hp", "unit_required");
  const same = parseHtmlCreditValue(
    "007,500 högskolepoäng",
    "hp",
    "unit_required",
  );
  it("preserves the first literal when repeated declarations agree", () => {
    expect(first.ok && same.ok).toBe(true);
    expect(agreeHtmlCreditValues([first, same])).toEqual(first);
    expect(agreeHtmlCreditValues([same, first])).toEqual(same);
  });

  it("compares whole numbers with zero fractions across formats", () => {
    const summary = parseHtmlCreditValue("10", "ECTS", "single");
    const section = parseHtmlCreditValue("10.0 ECTS", "ECTS", "single");
    expect(agreeHtmlCreditValues([summary, section])).toEqual(summary);
  });

  it.each([
    ["7.5", "ECTS"],
    ["7.500000000000000001", "hp"],
    ["7.05", "hp"],
  ])(
    "detects a conflicting declaration of %s %s in either order",
    (raw, system) => {
      const other = parseHtmlCreditValue(raw, system, "single");
      for (const values of [
        [first, same, other],
        [other, first, same],
      ]) {
        expect(agreeHtmlCreditValues(values)).toEqual({
          ok: false,
          reason: "conflicting_values",
        });
      }
    },
  );

  it("does not discard a failed declaration or supply a missing value", () => {
    const invalid = parseHtmlCreditValue("−4 hp", "hp", "single");
    expect(agreeHtmlCreditValues([first, invalid])).toEqual(invalid);
    expect(agreeHtmlCreditValues([invalid, first])).toEqual(invalid);
    expect(agreeHtmlCreditValues([]).ok).toBe(false);
  });
});
