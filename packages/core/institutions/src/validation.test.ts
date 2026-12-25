import { describe, expect, it } from "vitest";
import {
  agreementInput,
  callInput,
  entryInput,
  offerInput,
  programmeInput,
} from "./validation.ts";

const source = {
  sourceUrl: "https://example.test/plan",
  sourceQuote: "Fragmento de prueba.",
};
const id = "872f9363-64a8-4241-bb88-1d5891e9336b";

const inputs = {
  institution: {
    code: "TEST",
    name: "Universidad de prueba",
    country: "País de prueba",
    website: "https://example.test",
  },
  centre: { institutionId: id, name: "Centro de prueba" },
  degree: {
    institutionId: id,
    name: "Titulación de prueba",
    level: "Nivel de prueba",
  },
  studyPlan: { degreeId: id, code: "TEST-1", validFrom: "2026-09-01" },
  planCohort: { studyPlanId: id, academicYear: "2026-27" },
  vocabularyTerm: {
    institutionId: id,
    key: "TEST",
    label: "Término de prueba",
    scope: "Ámbito de prueba",
    validFrom: "2026-09-01",
  },
};

describe("institution curation inputs", () => {
  it.each(Object.keys(inputs) as (keyof typeof inputs)[])(
    "%s requires both parts of the source",
    (kind) => {
      const schema = entryInput[kind];
      const input = inputs[kind];
      expect(schema.safeParse({ ...input, ...source }).success).toBe(true);
      expect(schema.safeParse(input).success).toBe(false);
      expect(
        schema.safeParse({ ...input, ...source, sourceQuote: " \n\t" }).success,
      ).toBe(false);
      expect(
        schema.safeParse({
          ...input,
          ...source,
          sourceUrl: "javascript:alert(1)",
        }).success,
      ).toBe(false);
      expect(
        schema.safeParse({
          ...input,
          ...source,
          sourceUrl: "https://user:password@example.test",
        }).success,
      ).toBe(false);
    },
  );

  it("requires a real date and an ordered period", () => {
    const plan = { ...source, ...inputs.studyPlan };
    expect(
      entryInput.studyPlan.safeParse({ ...plan, validFrom: "2026-02-29" })
        .success,
    ).toBe(false);
    expect(
      entryInput.studyPlan.safeParse({ ...plan, validUntil: "2026-08-31" })
        .success,
    ).toBe(false);
    expect(
      entryInput.studyPlan.parse({ ...plan, validUntil: "" }).validUntil,
    ).toBeNull();
    expect(
      entryInput.vocabularyTerm.safeParse({
        ...source,
        ...inputs.vocabularyTerm,
        validUntil: "2026-08-31",
      }).success,
    ).toBe(false);
  });

  it("validates the year of entry and both sides of the year boundary", () => {
    const cohort = { ...source, ...inputs.planCohort };
    for (const academicYear of ["2026", "2026-28", "2026-2027", "0000-01"]) {
      expect(
        entryInput.planCohort.safeParse({ ...cohort, academicYear }).success,
      ).toBe(false);
    }
    expect(
      entryInput.planCohort.parse({ ...cohort, academicYear: "2099-00" })
        .academicYear,
    ).toBe("2099-00");
  });

  it("enforces exclusive studyPlan validity precision, literal academic-year evidence, and invisible-character rejection", () => {
    // Legacy date-based entry remains valid without code/year quote heuristic and preserves inclusive validUntil.
    const sameDay = entryInput.studyPlan.parse({
      ...source,
      degreeId: id,
      code: "TEST-1",
      validFrom: "2026-09-01",
      validUntil: "2026-09-01",
      validAcademicYear: "",
    });
    expect(sameDay).toEqual({
      degreeId: id,
      code: "TEST-1",
      validFrom: "2026-09-01",
      validUntil: "2026-09-01",
      validAcademicYear: null,
      ...source,
    });

    // Academic-year precision accepts all four official quote formats and preserves the literal quote.
    for (const literalQuote of [
      "Plan 841 vigente en 2026-27.",
      "Plan 841 vigente en 2026/27.",
      "Plan 841 vigente en 2026-2027.",
      "Plan 841 vigente en 2026/2027.",
    ]) {
      const parsed = entryInput.studyPlan.parse({
        degreeId: id,
        code: "841",
        validFrom: "",
        validUntil: null,
        validAcademicYear: "2026-27",
        sourceUrl: "https://example.test/plan-841",
        sourceQuote: literalQuote,
      });
      expect(parsed).toEqual({
        degreeId: id,
        code: "841",
        validFrom: null,
        validUntil: null,
        validAcademicYear: "2026-27",
        sourceUrl: "https://example.test/plan-841",
        sourceQuote: literalQuote,
      });
    }

    // Century boundary works for 2099-00 with 2099/2100 and rejects 2099/2000.
    expect(
      entryInput.studyPlan.safeParse({
        degreeId: id,
        code: "841",
        validAcademicYear: "2099-00",
        sourceUrl: "https://example.test/plan-841",
        sourceQuote: "Plan 841 del curso 2099/2100.",
      }).success,
    ).toBe(true);
    expect(
      entryInput.studyPlan.safeParse({
        degreeId: id,
        code: "841",
        validAcademicYear: "2099-00",
        sourceUrl: "https://example.test/plan-841",
        sourceQuote: "Plan 841 del curso 2099/2000.",
      }).success,
    ).toBe(false);

    // Reject missing validity, validUntil alone, mixed precisions, and invalid calendar/academic years.
    const invalidValidityCases = [
      { degreeId: id, code: "841", ...source },
      { degreeId: id, code: "841", validUntil: "2026-09-01", ...source },
      {
        degreeId: id,
        code: "841",
        validFrom: "2026-09-01",
        validAcademicYear: "2026-27",
        sourceUrl: source.sourceUrl,
        sourceQuote: "Plan 841 curso 2026-27",
      },
      {
        degreeId: id,
        code: "841",
        validUntil: "2027-08-31",
        validAcademicYear: "2026-27",
        sourceUrl: source.sourceUrl,
        sourceQuote: "Plan 841 curso 2026-27",
      },
      {
        degreeId: id,
        code: "841",
        validFrom: "2026-09-01",
        validUntil: "2027-08-31",
        validAcademicYear: "2026-27",
        sourceUrl: source.sourceUrl,
        sourceQuote: "Plan 841 curso 2026-27",
      },
      {
        degreeId: id,
        code: "841",
        validAcademicYear: "2026-28",
        sourceUrl: source.sourceUrl,
        sourceQuote: "Plan 841 curso 2026-28",
      },
      {
        degreeId: id,
        code: "841",
        validAcademicYear: "2026/27",
        sourceUrl: source.sourceUrl,
        sourceQuote: "Plan 841 curso 2026/27",
      },
      {
        degreeId: id,
        code: "841",
        validFrom: "2026-04-31",
        ...source,
      },
    ];
    for (const invalidCase of invalidValidityCases) {
      expect(entryInput.studyPlan.safeParse(invalidCase).success).toBe(false);
    }

    // Reject academic-year entries whose quote omits isolated code or target year.
    for (const badQuote of [
      "Plan de estudios vigente en 2026-27.",
      "Plan 1841 vigente en 2026-27.",
      "Plan 841-2 vigente en 2026-27.",
      "Plan EXT//841 vigente en 2026/27.",
      "Plan 841..ABC vigente en 2026/27.",
      "Plan 841 vigente en 2025-26.",
      "Plan 841 vigente en 2026.",
      "Plan 841 vigente en 2026-270.",
    ]) {
      expect(
        entryInput.studyPlan.safeParse({
          degreeId: id,
          code: "841",
          validAcademicYear: "2026-27",
          sourceUrl: source.sourceUrl,
          sourceQuote: badQuote,
        }).success,
      ).toBe(false);
    }

    // Reject single-span reuse when code equals the academic year, while keeping spaced separator positive.
    expect(
      entryInput.studyPlan.safeParse({
        degreeId: id,
        code: "2026-27",
        validAcademicYear: "2026-27",
        sourceUrl: source.sourceUrl,
        sourceQuote: "Curso 2026-27",
      }).success,
    ).toBe(false);
    expect(
      entryInput.studyPlan.safeParse({
        degreeId: id,
        code: "123",
        validAcademicYear: "2026-27",
        sourceUrl: source.sourceUrl,
        sourceQuote:
          "Titulación: 123 - Grado ficticio. Curso Académico: 2026/27",
      }).success,
    ).toBe(true);

    // Reject invisible characters before trimming and unsafe URLs on studyPlan.
    const validYearPlan = {
      degreeId: id,
      code: "841",
      validAcademicYear: "2026-27",
      sourceUrl: "https://example.test/plan-841",
      sourceQuote: "Plan 841 curso 2026/27.",
    };
    const invisibleAndUrlCases = [
      { ...validYearPlan, code: "\uFEFF841" },
      { ...validYearPlan, code: "841\u200B" },
      { ...validYearPlan, code: "841\u00A0" },
      { ...validYearPlan, validAcademicYear: "\uFEFF2026-27" },
      { ...validYearPlan, validAcademicYear: "2026-27\u200B" },
      { ...validYearPlan, validFrom: "\uFEFF", validAcademicYear: "2026-27" },
      { ...validYearPlan, validUntil: "\u200B", validAcademicYear: "2026-27" },
      { ...validYearPlan, sourceUrl: "\uFEFFhttps://example.test/plan-841" },
      { ...validYearPlan, sourceUrl: "https://example.test/plan\u200B-841" },
      { ...validYearPlan, sourceUrl: "https://localhost/plan-841" },
      { ...validYearPlan, sourceUrl: "https://example.test\\plan-841" },
      { ...validYearPlan, sourceUrl: "ftp://example.test/plan-841" },
      { ...validYearPlan, sourceQuote: "\uFEFFPlan 841 curso 2026/27." },
      { ...validYearPlan, sourceQuote: "Plan 841\u200B curso 2026/27." },
      { ...validYearPlan, sourceQuote: "Plan 841\u00AD curso 2026/27." },
      { ...validYearPlan, sourceQuote: "Plan 841\u202E curso 2026/27." },
      {
        degreeId: id,
        code: "TEST-1",
        validFrom: "2026-09-01",
        sourceUrl: "https://example.test/plan",
        sourceQuote: " \u00A0\u2003 ",
      },
    ];
    for (const invalidCase of invisibleAndUrlCases) {
      expect(entryInput.studyPlan.safeParse(invalidCase).success).toBe(false);
    }
  });
});

describe("mobility offer model inputs (I3-01)", () => {
  const otherId = "11111111-2222-4333-8444-555555555555";

  it("requires valid sourceUrl and non-empty sourceQuote across programme, call, agreement and offer", () => {
    const cases = [
      {
        schema: programmeInput,
        base: { code: "ERASMUS-KA131", name: "Erasmus+ KA131" },
      },
      {
        schema: callInput,
        base: {
          programmeId: id,
          institutionId: id,
          academicYear: "2026-27",
          title: "Convocatoria 2026-27",
        },
      },
      {
        schema: agreementInput,
        base: {
          programmeId: id,
          originInstitutionId: id,
          destinationInstitutionId: otherId,
          validFrom: "2026-09-01",
        },
      },
      {
        schema: offerInput,
        base: {
          callId: id,
          agreementId: id,
          degreeId: id,
          places: 2,
          months: "5",
          level: "Grado",
          languages: ["Inglés", "inglés", "Alemán"],
        },
      },
    ];

    for (const { schema, base } of cases) {
      expect(schema.safeParse({ ...base, ...source }).success).toBe(true);
      expect(schema.safeParse(base).success).toBe(false);
      expect(
        schema.safeParse({ ...base, ...source, sourceQuote: "  \t " }).success,
      ).toBe(false);
    }
  });

  it("enforces deadline ordering, distinct agreement institutions, positive places/months and language deduplication", () => {
    expect(
      callInput.safeParse({
        ...source,
        programmeId: id,
        institutionId: id,
        academicYear: "2026-27",
        title: "Convocatoria 2026-27",
        applicationOpensAt: "2026-12-17",
        applicationClosesAt: "2026-12-01",
      }).success,
    ).toBe(false);

    expect(
      callInput.safeParse({
        ...source,
        programmeId: id,
        institutionId: id,
        academicYear: "2026-27",
        title: "Convocatoria 2026-27",
        deadlines: [
          {
            key: "la-s1",
            label: "Entrega LA S1",
            startsAt: "2026-07-10",
            endsAt: "2026-07-01",
            ...source,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      agreementInput.safeParse({
        ...source,
        programmeId: id,
        originInstitutionId: id,
        destinationInstitutionId: id,
        validFrom: "2026-09-01",
      }).success,
    ).toBe(false);

    expect(
      offerInput.safeParse({
        ...source,
        callId: id,
        agreementId: id,
        degreeId: id,
        places: 0,
      }).success,
    ).toBe(false);

    expect(
      offerInput.safeParse({
        ...source,
        callId: id,
        agreementId: id,
        degreeId: id,
        places: 2,
        months: "0",
      }).success,
    ).toBe(false);

    const parsedOffer = offerInput.parse({
      ...source,
      callId: id,
      agreementId: id,
      degreeId: id,
      places: 3,
      months: "4.5",
      languages: ["Inglés", "inglés", "Noruego"],
    });
    expect(parsedOffer.months).toBe("4.5");
    expect(parsedOffer.languages).toEqual(["Inglés", "Noruego"]);
  });
});
