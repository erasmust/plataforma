import { describe, expect, it } from "vitest";
import {
  hasInvisibleTextCharacters,
  isCanonicalAcademicYear,
  matchStudyPlanAcademicYearQuote,
  normalizeAcademicYearMention,
} from "./plan-validity-evidence.ts";

describe("academic year canonical validation and mention normalization", () => {
  it("accepts strictly consecutive canonical AAAA-AA values including century rollovers", () => {
    for (const valid of ["2026-27", "1999-00", "2099-00", "1000-01"]) {
      expect(isCanonicalAcademicYear(valid)).toBe(true);
    }
  });

  it("rejects non-canonical, non-consecutive, padded, or invisible academic years", () => {
    for (const invalid of [
      "",
      "2026",
      "2026/27",
      "2026-2027",
      "2026-28",
      "2026-25",
      "0000-01",
      "0999-00",
      " 2026-27",
      "2026-27 ",
      "2026-27\u200B",
      "\uFEFF2026-27",
      "2026-27\u00A0",
      "2026-27\u00AD",
    ]) {
      expect(isCanonicalAcademicYear(invalid)).toBe(false);
    }
  });

  it("normalizes all four official formats including century rollovers", () => {
    expect(normalizeAcademicYearMention("2026-27")).toBe("2026-27");
    expect(normalizeAcademicYearMention("2026/27")).toBe("2026-27");
    expect(normalizeAcademicYearMention("2026-2027")).toBe("2026-27");
    expect(normalizeAcademicYearMention("2026/2027")).toBe("2026-27");

    expect(normalizeAcademicYearMention("1999-00")).toBe("1999-00");
    expect(normalizeAcademicYearMention("1999/00")).toBe("1999-00");
    expect(normalizeAcademicYearMention("1999-2000")).toBe("1999-00");
    expect(normalizeAcademicYearMention("1999/2000")).toBe("1999-00");

    expect(normalizeAcademicYearMention("2099-00")).toBe("2099-00");
    expect(normalizeAcademicYearMention("2099/00")).toBe("2099-00");
    expect(normalizeAcademicYearMention("2099-2100")).toBe("2099-00");
    expect(normalizeAcademicYearMention("2099/2100")).toBe("2099-00");
  });

  it("rejects four-digit end years from a different century, extra digits, spaces, and invisibles", () => {
    for (const invalid of [
      "2099-2000",
      "2099/2000",
      "1999-1900",
      "1999/1900",
      "2026-2127",
      "2026/1927",
      "2026-28",
      "2026/2028",
      "2026",
      "2026-2",
      "2026-202",
      "12026-27",
      "2026-270",
      "2026-20270",
      "2026 - 27",
      "2026–27",
      "0000-01",
      "0000-0001",
      "2026\u200B-27",
      "\uFEFF2026-27",
      "2026-27\u00AD",
    ]) {
      expect(normalizeAcademicYearMention(invalid)).toBeNull();
    }
  });
});

describe("matchStudyPlanAcademicYearQuote", () => {
  it("matches all four official year formats while keeping the quote literal", () => {
    const cases = [
      { quote: "Plan 841 vigente en el curso 2026-27.", literal: "2026-27" },
      { quote: "Plan (841), curso académico 2026/27", literal: "2026/27" },
      { quote: "Código:841 · Curso 2026-2027", literal: "2026-2027" },
      { quote: "[841] Oferta oficial 2026/2027.", literal: "2026/2027" },
    ];

    for (const { quote, literal } of cases) {
      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: "2026-27",
          sourceQuote: quote,
        }),
      ).toEqual({
        ok: true,
        matchedCode: "841",
        matchedAcademicYear: literal,
        normalizedAcademicYear: "2026-27",
      });
    }
  });

  it("handles century rollovers and rejects different-century four-digit years", () => {
    for (const quote of [
      "Plan 841 curso 2099-00",
      "Plan 841 curso 2099/00",
      "Plan 841 curso 2099-2100",
      "Plan 841 curso 2099/2100",
    ]) {
      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: "2099-00",
          sourceQuote: quote,
        }).ok,
      ).toBe(true);
    }

    for (const quote of [
      "Plan 841 curso 2099-2000",
      "Plan 841 curso 2099/2000",
      "Plan 841 curso 2099-2200",
      "Plan 841 curso 2099-1900",
    ]) {
      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: "2099-00",
          sourceQuote: quote,
        }),
      ).toEqual({ ok: false, reason: "missing_academic_year" });
    }

    expect(
      matchStudyPlanAcademicYearQuote({
        code: "841",
        academicYear: "1999-00",
        sourceQuote: "Plan 841 curso 1999/2000",
      }).ok,
    ).toBe(true);
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "841",
        academicYear: "1999-00",
        sourceQuote: "Plan 841 curso 1999/1900",
      }),
    ).toEqual({ ok: false, reason: "missing_academic_year" });
  });

  it("matches isolated codes with regex metacharacters literally and rejects non-literal matches", () => {
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "A.1+B(2)[C]",
        academicYear: "2026-27",
        sourceQuote: "Plan A.1+B(2)[C] — curso 2026/27.",
      }),
    ).toEqual({
      ok: true,
      matchedCode: "A.1+B(2)[C]",
      matchedAcademicYear: "2026/27",
      normalizedAcademicYear: "2026-27",
    });

    expect(
      matchStudyPlanAcademicYearQuote({
        code: "A.1+B",
        academicYear: "2026-27",
        sourceQuote: "Plan AX1BB curso 2026/27",
      }),
    ).toEqual({ ok: false, reason: "missing_code" });

    expect(
      matchStudyPlanAcademicYearQuote({
        code: ".*",
        academicYear: "2026-27",
        sourceQuote: "Plan 841 curso 2026/27",
      }),
    ).toEqual({ ok: false, reason: "missing_code" });

    expect(
      matchStudyPlanAcademicYearQuote({
        code: ".*",
        academicYear: "2026-27",
        sourceQuote: "Plan .* curso 2026/27",
      }).ok,
    ).toBe(true);

    expect(
      matchStudyPlanAcademicYearQuote({
        code: "77(1)",
        academicYear: "2026-27",
        sourceQuote: "Plan 841 curso 2026/27",
      }),
    ).toEqual({ ok: false, reason: "missing_code" });
  });

  it("rejects substrings and composite codes containing the version code", () => {
    const nonIsolatedFor841 = [
      "Plan 1841 curso 2026-27",
      "Plan 8410 curso 2026-27",
      "Plan 18410 curso 2026-27",
      "Plan A841 curso 2026-27",
      "Plan 841B curso 2026-27",
      "Plan 841-2 curso 2026-27",
      "Plan 2-841 curso 2026-27",
      "Plan 841/2 curso 2026-27",
      "Plan 101/841 curso 2026-27",
      "Plan 841.2 curso 2026-27",
      "Plan 841_2 curso 2026-27",
      "Plan 841+2 curso 2026-27",
      "Plan 841–2 curso 2026-27",
      "Plan 841-2026/27 curso 2026-27",
      "Plan-841 curso 2026-27",
    ];
    for (const sourceQuote of nonIsolatedFor841) {
      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: "2026-27",
          sourceQuote,
        }),
      ).toEqual({ ok: false, reason: "missing_code" });
    }

    for (const sourceQuote of [
      "Plan PLAN-10 curso 2026-27",
      "Plan PLAN-1-B curso 2026-27",
      "Plan X-PLAN-1 curso 2026-27",
      "Plan PLAN-1/2 curso 2026-27",
      "Plan PLAN-1.2 curso 2026-27",
      "Plan PLAN-1_2 curso 2026-27",
    ]) {
      expect(
        matchStudyPlanAcademicYearQuote({
          code: "PLAN-1",
          academicYear: "2026-27",
          sourceQuote,
        }),
      ).toEqual({ ok: false, reason: "missing_code" });
    }

    // URL path segments do not count as isolated code or academic year mentions.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "841",
        academicYear: "2026-27",
        sourceQuote: "https://example.test/planes/841/2026-27",
      }),
    ).toEqual({ ok: false, reason: "missing_code_and_academic_year" });

    // A 4-digit plan code must not falsely match the start year of 2026-27.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "2026",
        academicYear: "2026-27",
        sourceQuote: "Oferta del curso 2026-27.",
      }),
    ).toEqual({ ok: false, reason: "missing_code" });

    // Combining diacritic immediately after code prevents false match.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "A",
        academicYear: "2026-27",
        sourceQuote: "Plan A\u0301 curso 2026-27",
      }),
    ).toEqual({ ok: false, reason: "missing_code" });

    // If a quote contains both a composite code and a genuine isolated mention, it matches the isolated one.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "841",
        academicYear: "2026-27",
        sourceQuote: "El plan 841-2 sustituye al plan 841 en 2026/27.",
      }).ok,
    ).toBe(true);
  });

  it("rejects repeated-separator compound tokens and reused single-span evidence while preserving spaced separator positives", () => {
    for (const sourceQuote of [
      "Plan EXT//123 curso 2026/27",
      "Plan 123..ABC 2026/27",
      "Plan EXT///123 curso 2026/27",
      "Plan 123--ABC 2026/27",
      "Plan EXT..123 curso 2026/27",
      "Plan 123++ABC 2026/27",
    ]) {
      expect(
        matchStudyPlanAcademicYearQuote({
          code: "123",
          academicYear: "2026-27",
          sourceQuote,
        }),
      ).toEqual({ ok: false, reason: "missing_code" });
    }

    for (const sourceQuote of [
      "Plan 123 curso EXT//2026/27",
      "Plan 123 curso 2026/27..9",
      "Plan 123 curso 2026-27--B",
    ]) {
      expect(
        matchStudyPlanAcademicYearQuote({
          code: "123",
          academicYear: "2026-27",
          sourceQuote,
        }),
      ).toEqual({ ok: false, reason: "missing_academic_year" });
    }

    // One token cannot satisfy both code and academic year simultaneously.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "2026-27",
        academicYear: "2026-27",
        sourceQuote: "Curso 2026-27",
      }),
    ).toEqual({ ok: false, reason: "overlapping_code_and_academic_year" });
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "2026/27",
        academicYear: "2026-27",
        sourceQuote: "Curso 2026/27",
      }),
    ).toEqual({ ok: false, reason: "overlapping_code_and_academic_year" });

    // Two distinct non-overlapping mentions pass when code matches the year string.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "2026-27",
        academicYear: "2026-27",
        sourceQuote: "Plan 2026-27 vigente en el curso 2026/27.",
      }),
    ).toEqual({
      ok: true,
      matchedCode: "2026-27",
      matchedAcademicYear: "2026/27",
      normalizedAcademicYear: "2026-27",
    });

    // Preserves spaced dash separator positive.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "123",
        academicYear: "2026-27",
        sourceQuote:
          "Titulación: 123 - Grado ficticio. Curso Académico: 2026/27",
      }),
    ).toEqual({
      ok: true,
      matchedCode: "123",
      matchedAcademicYear: "2026/27",
      normalizedAcademicYear: "2026-27",
    });
  });

  it("rejects Unicode dash and slash compound tokens and chained academic years while preserving literal forms", () => {
    const unicodeConnectors = [
      "\u2010", // HYPHEN
      "\u2011", // NON-BREAKING HYPHEN
      "\u2012", // FIGURE DASH
      "\u2014", // EM DASH between numbers
      "\u2015", // HORIZONTAL BAR
      "\u2212", // MINUS SIGN
      "\u2044", // FRACTION SLASH
      "\u2215", // DIVISION SLASH
      "\uFE63", // SMALL HYPHEN-MINUS
      "\uFF0D", // FULLWIDTH HYPHEN-MINUS
      "\uFF0F", // FULLWIDTH SOLIDUS
      "\uFF3C", // FULLWIDTH REVERSE SOLIDUS
    ];

    for (const sep of unicodeConnectors) {
      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: "2026-27",
          sourceQuote: `Plan 841${sep}2 curso 2026-27`,
        }),
      ).toEqual({ ok: false, reason: "missing_code" });

      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: "2026-27",
          sourceQuote: `Plan 2${sep}841 curso 2026-27`,
        }),
      ).toEqual({ ok: false, reason: "missing_code" });

      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: "2026-27",
          sourceQuote: `Plan EXT${sep}${sep}841 curso 2026-27`,
        }),
      ).toEqual({ ok: false, reason: "missing_code" });

      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: "2026-27",
          sourceQuote: `Plan 841 curso 2025${sep}2026-27`,
        }),
      ).toEqual({ ok: false, reason: "missing_academic_year" });

      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: "2026-27",
          sourceQuote: `Plan 841 curso 2026-27${sep}28`,
        }),
      ).toEqual({ ok: false, reason: "missing_academic_year" });

      // Official academic-year mentions still require literal ASCII '-' or '/'.
      expect(normalizeAcademicYearMention(`2026${sep}27`)).toBeNull();
      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: "2026-27",
          sourceQuote: `Plan 841 curso 2026${sep}27`,
        }),
      ).toEqual({ ok: false, reason: "missing_academic_year" });
    }

    // Literal hyphen in code does not match a Unicode hyphen in the quote.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "PLAN-1",
        academicYear: "2026-27",
        sourceQuote: "Plan PLAN\u20111 curso 2026-27",
      }),
    ).toEqual({ ok: false, reason: "missing_code" });

    expect(
      matchStudyPlanAcademicYearQuote({
        code: "LABX",
        academicYear: "2073-74",
        sourceQuote: "Plan LABX\u20159 curso 2073/74.",
      }),
    ).toEqual({ ok: false, reason: "missing_code" });

    // Spaced Unicode dash and prose em-dash separators remain valid.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "841",
        academicYear: "2026-27",
        sourceQuote: "Plan 841 \u2010 Grado ficticio. Curso 2026/27",
      }).ok,
    ).toBe(true);
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "841",
        academicYear: "2026-27",
        sourceQuote: "Plan 841\u2014curso 2026/27",
      }).ok,
    ).toBe(true);
  });

  it("rejects Unicode Kelvin and long-s case-folding false positives while keeping legitimate ASCII case contrasts", () => {
    // Non-ASCII compatibility/case-folding characters must not match ASCII K or S.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "PLAN-K",
        academicYear: "2026-27",
        sourceQuote: "Plan PLAN-\u212A curso 2026-27",
      }),
    ).toEqual({ ok: false, reason: "missing_code" });

    expect(
      matchStudyPlanAcademicYearQuote({
        code: "PLAN-S",
        academicYear: "2026-27",
        sourceQuote: "Plan PLAN-\u017F curso 2026-27",
      }),
    ).toEqual({ ok: false, reason: "missing_code" });

    // Symmetric check: non-ASCII symbols in code must not match ASCII letters.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "PLAN-\u212A",
        academicYear: "2026-27",
        sourceQuote: "Plan PLAN-K curso 2026-27",
      }),
    ).toEqual({ ok: false, reason: "missing_code" });

    expect(
      matchStudyPlanAcademicYearQuote({
        code: "PLAN-\u017F",
        academicYear: "2026-27",
        sourceQuote: "Plan PLAN-S curso 2026-27",
      }),
    ).toEqual({ ok: false, reason: "missing_code" });

    // Literal non-ASCII code matches itself literally.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "PLAN-\u212A",
        academicYear: "2026-27",
        sourceQuote: "Plan PLAN-\u212A curso 2026-27",
      }),
    ).toEqual({
      ok: true,
      matchedCode: "PLAN-\u212A",
      matchedAcademicYear: "2026-27",
      normalizedAcademicYear: "2026-27",
    });

    // Legitimate ASCII case contrasts keep matching and preserve the quote literal.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "PLAN-K",
        academicYear: "2026-27",
        sourceQuote: "Plan plan-k curso 2026-27",
      }),
    ).toEqual({
      ok: true,
      matchedCode: "plan-k",
      matchedAcademicYear: "2026-27",
      normalizedAcademicYear: "2026-27",
    });

    expect(
      matchStudyPlanAcademicYearQuote({
        code: "plan-s",
        academicYear: "2026-27",
        sourceQuote: "Plan PLAN-S curso 2026/2027",
      }),
    ).toEqual({
      ok: true,
      matchedCode: "PLAN-S",
      matchedAcademicYear: "2026/2027",
      normalizedAcademicYear: "2026-27",
    });

    expect(
      matchStudyPlanAcademicYearQuote({
        code: "Plan-A.1",
        academicYear: "2026-27",
        sourceQuote: "Plan PLAN-a.1 curso 2026/27",
      }),
    ).toEqual({
      ok: true,
      matchedCode: "PLAN-a.1",
      matchedAcademicYear: "2026/27",
      normalizedAcademicYear: "2026-27",
    });
  });

  it("rejects wrong, partial, extra-digit, ISO-date, and chained academic years", () => {
    for (const sourceQuote of [
      "Plan 841 curso 2025-26",
      "Plan 841 curso 2027-28",
      "Plan 841 curso 2026",
      "Plan 841 curso 2026-28",
      "Plan 841 curso 2026/2028",
      "Plan 841 curso 2026-2",
      "Plan 841 curso 2026-202",
      "Plan 841 curso 12026-27",
      "Plan 841 curso 02026-27",
      "Plan 841 curso 2026-270",
      "Plan 841 curso 2026-20270",
      "Plan 841 curso 2026/271",
      "Plan 841 curso 2026 - 27",
      "Plan 841 curso 2026–27",
      "Plan 841 curso 2025/2026-27",
      "Plan 841 curso 2026-27/28",
      "Plan 841 curso PLAN2026-27",
      "Plan 841 curso 2026-27A",
      "Plan 841 curso 2026-2127",
    ]) {
      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: "2026-27",
          sourceQuote,
        }),
      ).toEqual({ ok: false, reason: "missing_academic_year" });
    }

    // ISO date 2010-11-15 must never match academic year 2010-11.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "841",
        academicYear: "2010-11",
        sourceQuote: "Plan 841 publicado el 2010-11-15.",
      }),
    ).toEqual({ ok: false, reason: "missing_academic_year" });
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "841",
        academicYear: "2010-11",
        sourceQuote: "Plan 841 publicado el 2010/11/15.",
      }),
    ).toEqual({ ok: false, reason: "missing_academic_year" });
  });

  it("rejects invisible, zero-width, BOM, bidi, soft-hyphen, and control characters", () => {
    const invisibles = [
      "\u200B",
      "\u200C",
      "\u200D",
      "\u200E",
      "\u200F",
      "\u2028",
      "\u2029",
      "\u202E",
      "\u2060",
      "\u2066",
      "\uFEFF",
      "\u00AD",
      "\u034F",
      "\u180E",
      "\u2800",
      "\u3164",
      "\u0000",
      "\u0007",
      "\u000B",
      "\u000C",
    ];

    for (const ch of invisibles) {
      expect(
        matchStudyPlanAcademicYearQuote({
          code: `841${ch}`,
          academicYear: "2026-27",
          sourceQuote: "Plan 841 curso 2026-27",
        }),
      ).toEqual({ ok: false, reason: "invalid_code" });

      expect(
        matchStudyPlanAcademicYearQuote({
          code: `${ch}841`,
          academicYear: "2026-27",
          sourceQuote: "Plan 841 curso 2026-27",
        }),
      ).toEqual({ ok: false, reason: "invalid_code" });

      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: `2026-27${ch}`,
          sourceQuote: "Plan 841 curso 2026-27",
        }),
      ).toEqual({ ok: false, reason: "invalid_academic_year" });

      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: "2026-27",
          sourceQuote: `Plan 7${ch}71 curso 2026-27`,
        }),
      ).toEqual({ ok: false, reason: "invalid_quote" });

      expect(
        matchStudyPlanAcademicYearQuote({
          code: "841",
          academicYear: "2026-27",
          sourceQuote: `${ch}Plan 841 curso 2026-27`,
        }),
      ).toEqual({ ok: false, reason: "invalid_quote" });
    }

    // Blank / non-ASCII-space-only quotes and codes are rejected, while NBSP between words in a quote is allowed.
    expect(
      matchStudyPlanAcademicYearQuote({
        code: "841",
        academicYear: "2026-27",
        sourceQuote: " \u00A0\u2003 ",
      }),
    ).toEqual({ ok: false, reason: "invalid_quote" });

    expect(
      matchStudyPlanAcademicYearQuote({
        code: "841\u00A0",
        academicYear: "2026-27",
        sourceQuote: "Plan 841 curso 2026-27",
      }),
    ).toEqual({ ok: false, reason: "invalid_code" });

    expect(
      matchStudyPlanAcademicYearQuote({
        code: "841",
        academicYear: "2026-27",
        sourceQuote: "Plan\u00A0841\nCurso 2026/27",
      }).ok,
    ).toBe(true);

    expect(hasInvisibleTextCharacters("Plan 841")).toBe(false);
    expect(hasInvisibleTextCharacters("Plan 841\u200B")).toBe(true);
  });
});
