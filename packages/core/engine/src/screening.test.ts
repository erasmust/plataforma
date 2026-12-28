import type { ScreeningCourseEdition } from "@ea/catalog";
import type { OfferDetail, RuleRecord } from "@ea/institutions";
import { describe, expect, it } from "vitest";
import { classifyScreenedCourse, screenDestinations } from "./screening.ts";
import { SCREENING_DISCLAIMER, SCREENING_VERSION } from "./types.ts";
import { screeningQuerySchema } from "./validation.ts";

const AS_OF = "2026-11-20";
const ORIGIN_INST = "00000000-0000-4000-8000-000000000001";
const ORIGIN_CENTRE = "00000000-0000-4000-8000-000000000002";
const ORIGIN_DEGREE = "00000000-0000-4000-8000-000000000003";
const ORIGIN_PLAN = "00000000-0000-4000-8000-000000000004";
const CONTEXT_ID = "00000000-0000-4000-8000-000000000010";
const DEST_A = "00000000-0000-4000-8000-000000000101";
const DEST_B = "00000000-0000-4000-8000-000000000102";

const FORBIDDEN_ACADEMIC_WORDS =
  /aprobad|convalidad|reconocid|convalidaci|reconocimiento|aprobaci/i;

function makeOffer(overrides: Partial<OfferDetail> = {}): OfferDetail {
  return {
    id: "offer-1",
    callId: "call-1",
    agreementId: "agreement-1",
    degreeId: ORIGIN_DEGREE,
    originInstitutionId: ORIGIN_INST,
    programmeId: "prog-1",
    programmeCode: "KA131",
    programmeName: "Erasmus+ Estudios",
    academicYear: "2026-27",
    callTitle: "Convocatoria 2026-27",
    applicationOpensAt: "2026-11-01",
    applicationClosesAt: "2026-12-15",
    callDeadlines: [
      {
        key: "application",
        label: "Plazo de solicitud",
        startsAt: "2026-11-01",
        endsAt: "2026-12-15",
        sourceUrl: "https://origin.example.test/convocatoria",
        sourceQuote:
          "Plazo de solicitud del 1 de noviembre al 15 de diciembre.",
      },
    ],
    callSourceUrl: "https://origin.example.test/convocatoria",
    callSourceQuote: "Convocatoria oficial de movilidad 2026-27.",
    destinationInstitutionId: DEST_A,
    destinationInstitutionCode: "DEST-A",
    destinationInstitutionName: "Universidad Destino Alpha",
    destinationInstitutionCountry: "Noruega",
    destinationCentreId: null,
    destinationCentreName: null,
    agreementCode: "CONV-ALPHA",
    iscedCode: "0610",
    agreementValidFrom: "2026-09-01",
    agreementValidUntil: "2028-08-31",
    agreementSourceUrl: "https://origin.example.test/convenios",
    agreementSourceQuote: "Convenio vigente con Universidad Destino Alpha.",
    places: 2,
    months: "5.00",
    level: "Grado",
    languages: ["Inglés"],
    languageRequirement: "B2 inglés",
    notes: null,
    sourceUrl: "https://origin.example.test/oferta-alpha",
    sourceQuote: "2 plazas de 5 meses para Grado en Universidad Destino Alpha.",
    ...overrides,
  };
}

function makeEdition(
  overrides: Partial<ScreeningCourseEdition> = {},
): ScreeningCourseEdition {
  return {
    editionId: "ed-1",
    courseId: "course-1",
    institutionId: DEST_A,
    code: "INF-101",
    title: "Distributed Systems",
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: "Autumn",
    periodNormalized: "S1",
    languages: ["Inglés"],
    hasContents: true,
    hasLearningOutcomes: true,
    ...overrides,
  };
}

function makeRule(overrides: Partial<RuleRecord>): RuleRecord {
  return {
    id: "rule-period",
    institutionId: ORIGIN_INST,
    centreId: ORIGIN_CENTRE,
    degreeId: null,
    studyPlanId: null,
    previousId: null,
    type: "period",
    params: {
      compatible: { S1: ["S1"], S2: ["S2"], anual: ["S1", "S2", "anual"] },
    },
    status: "published",
    validFrom: "2026-09-01",
    validUntil: null,
    sourceUrl: "https://origin.example.test/norma-periodo",
    sourceQuote:
      "Las estancias de primer cuatrimestre solo admiten asignaturas S1.",
    ...overrides,
  };
}

const periodRule = makeRule({ id: "rule-period" });
const languageRule = makeRule({
  id: "rule-language",
  type: "language",
  params: { evidence: "declared_or_accredited", match: "any" },
  sourceUrl: "https://origin.example.test/norma-idioma",
  sourceQuote: "Se requiere coincidencia con al menos un idioma declarado.",
});

const baseStudent = {
  contextId: CONTEXT_ID,
  scope: {
    institutionId: ORIGIN_INST,
    centreId: ORIGIN_CENTRE,
    degreeId: ORIGIN_DEGREE,
    studyPlanId: ORIGIN_PLAN,
  },
  academicYear: "2026-27",
  period: "S1" as const,
  languages: ["Inglés"],
};

describe("classifyScreenedCourse", () => {
  it("excludes only on no_compatible and keeps unknown or unchecked data as no_confirmado", () => {
    expect(
      classifyScreenedCourse(
        { status: "compatible", citations: [] },
        { status: "compatible", citations: [] },
      ),
    ).toBe("candidata");
    expect(
      classifyScreenedCourse(
        { status: "compatible", citations: [] },
        { status: "desconocido", citations: [] },
      ),
    ).toBe("no_confirmado");
    expect(
      classifyScreenedCourse(
        { status: "no_se_puede_comprobar", citations: [] },
        { status: "compatible", citations: [] },
      ),
    ).toBe("no_confirmado");
    expect(
      classifyScreenedCourse(
        { status: "no_compatible", citations: [] },
        { status: "compatible", citations: [] },
      ),
    ).toBe("excluida_por_norma");
    expect(
      classifyScreenedCourse(
        { status: "desconocido", citations: [] },
        { status: "no_compatible", citations: [] },
      ),
    ).toBe("excluida_por_norma");
  });
});

describe("screenDestinations (I3-04 & AR-12 invariants)", () => {
  it("evaluates each period and set of languages once and gives every course the verdict it gets alone", () => {
    const periods = ["S1", "S2", "anual", "desconocido"] as const;
    const languages = [
      ["Inglés"],
      ["Noruego"],
      ["Noruego", "Inglés"],
      [],
      [" "],
    ];
    const editions = Array.from({ length: 200 }, (_, i) =>
      makeEdition({
        editionId: `ed-${i}`,
        courseId: `course-${i}`,
        code: `INF-${String(i).padStart(3, "0")}`,
        periodNormalized: periods[i % periods.length],
        languages: languages[i % languages.length],
      }),
    );
    const screen = (some: ScreeningCourseEdition[]) => {
      let reads = 0;
      const { params, ...rest } = periodRule;
      const counted = {
        ...rest,
        get params() {
          reads += 1;
          return params;
        },
      } as RuleRecord;
      const report = screenDestinations({
        asOf: AS_OF,
        student: baseStudent,
        offers: [makeOffer()],
        editions: some,
        rules: [counted, languageRule],
      });
      return { courses: report.destinations[0]?.courses ?? [], reads };
    };

    const all = screen(editions);
    expect(all.courses).toHaveLength(200);
    expect(all.courses).toEqual(
      editions.flatMap((edition) => screen([edition]).courses),
    );
    // 4 periods x 5 sets of languages: 20 combinations, not 200 courses.
    expect(all.reads).toBe(screen(editions.slice(0, 20)).reads);
  });

  it("gives each course a verdict of its own, so changing one leaves the rest as they were", () => {
    const screen = () =>
      screenDestinations({
        asOf: AS_OF,
        student: baseStudent,
        offers: [makeOffer()],
        editions: ["1", "2"].map((n) =>
          makeEdition({
            editionId: `ed-${n}`,
            courseId: `course-${n}`,
            code: `INF-${n}`,
          }),
        ),
        rules: [periodRule, languageRule],
      }).destinations[0]?.courses ?? [];

    const [first, second] = screen();
    for (const dimension of [first?.period, first?.language]) {
      const [citation] = dimension?.citations ?? [];
      if (!dimension || !citation) throw new Error("expected a citation");
      citation.sourceQuote = "changed";
      dimension.citations.pop();
      dimension.status = "desconocido";
    }
    expect(second).toEqual(screen()[1]);
  });

  it("excludes known incompatible period/language by sourced rule while preserving unknown data as no_confirmado", () => {
    const report = screenDestinations({
      asOf: AS_OF,
      student: baseStudent,
      offers: [makeOffer()],
      editions: [
        makeEdition({
          editionId: "e-ok",
          courseId: "c-ok",
          code: "CS-01",
          periodNormalized: "S1",
          languages: ["Inglés"],
        }),
        makeEdition({
          editionId: "e-unknown-period",
          courseId: "c-unknown-period",
          code: "CS-02",
          periodNormalized: "desconocido",
          languages: ["Inglés"],
        }),
        makeEdition({
          editionId: "e-unknown-lang",
          courseId: "c-unknown-lang",
          code: "CS-03",
          periodNormalized: "S1",
          languages: [],
        }),
        makeEdition({
          editionId: "e-wrong-period",
          courseId: "c-wrong-period",
          code: "CS-04",
          periodNormalized: "S2",
          languages: ["Inglés"],
        }),
        makeEdition({
          editionId: "e-wrong-lang",
          courseId: "c-wrong-lang",
          code: "CS-05",
          periodNormalized: "S1",
          languages: ["Alemán"],
        }),
      ],
      rules: [periodRule, languageRule],
    });

    expect(report.screeningVersion).toBe(SCREENING_VERSION);
    expect(report.aiUsed).toBe(false);
    expect(report.notice).toBe(SCREENING_DISCLAIMER);
    expect(report.evaluatedRuleIds).toEqual(["rule-language", "rule-period"]);
    expect(report.destinations).toHaveLength(1);

    const dest = report.destinations[0];
    expect(dest?.coverage).toEqual({
      status: "disponible",
      totalCurrentEditions: 5,
      editionsWithContents: 5,
      editionsWithLearningOutcomes: 5,
      editionsWithAcademicDetails: 5,
    });
    expect(dest?.candidateCount).toBe(3);
    expect(dest?.confirmedCandidateCount).toBe(1);
    expect(dest?.unconfirmedCount).toBe(2);
    expect(dest?.excludedByRuleCount).toBe(2);
    expect(dest?.period.status).toBe("compatible");
    expect(dest?.language.status).toBe("compatible");
    expect(dest?.screeningStatus).toBe("con_datos_por_confirmar");
    for (const dimension of ["period", "language"] as const) {
      expect(
        dest?.[dimension].citations.map((c) => [c.verdict, c.reason]),
      ).toEqual([
        ["cumple", undefined],
        ["no_cumple", undefined],
        ["no_se_puede_comprobar", "missing_data"],
      ]);
    }

    const byCode = new Map(dest?.courses.map((c) => [c.code, c]));
    expect(byCode.get("CS-01")?.status).toBe("candidata");
    expect(byCode.get("CS-02")?.status).toBe("no_confirmado");
    expect(byCode.get("CS-02")?.period.status).toBe("desconocido");
    expect(byCode.get("CS-03")?.status).toBe("no_confirmado");
    expect(byCode.get("CS-03")?.language.status).toBe("desconocido");
    expect(byCode.get("CS-04")?.status).toBe("excluida_por_norma");
    expect(byCode.get("CS-04")?.period.citations[0]?.sourceQuote).toBe(
      periodRule.sourceQuote,
    );
    expect(byCode.get("CS-05")?.status).toBe("excluida_por_norma");
    expect(byCode.get("CS-05")?.language.citations[0]?.sourceQuote).toBe(
      languageRule.sourceQuote,
    );

    expect(JSON.stringify(report)).not.toMatch(FORBIDDEN_ACADEMIC_WORDS);
  });

  it("returns no_se_puede_comprobar and excludes zero courses when no sourced rules exist", () => {
    const report = screenDestinations({
      asOf: AS_OF,
      student: baseStudent,
      offers: [makeOffer()],
      editions: [
        makeEdition({
          editionId: "e-1",
          courseId: "c-1",
          code: "CS-10",
          periodNormalized: "S2",
          languages: ["Alemán"],
        }),
      ],
      rules: [],
    });

    const dest = report.destinations[0];
    expect(dest?.period).toEqual({
      status: "no_se_puede_comprobar",
      citations: [],
      reason: "no_applicable_sourced_rule",
    });
    expect(dest?.language).toEqual({
      status: "no_se_puede_comprobar",
      citations: [],
      reason: "no_applicable_sourced_rule",
    });
    expect(dest?.candidateCount).toBe(1);
    expect(dest?.confirmedCandidateCount).toBe(0);
    expect(dest?.unconfirmedCount).toBe(1);
    expect(dest?.excludedByRuleCount).toBe(0);
    expect(dest?.screeningStatus).toBe("sin_normas_verificables");
    expect(JSON.stringify(report)).not.toMatch(FORBIDDEN_ACADEMIC_WORDS);
  });

  it("NEVER filters individual destination courses by credits even when strict credit rules are published (AR-12)", () => {
    const strictBlockCreditsRule = makeRule({
      id: "rule-block-credits",
      type: "block_credits",
      params: { system: "ECTS", tolerance: "0" },
      sourceUrl: "https://origin.example.test/norma-creditos",
      sourceQuote: "Los bloques deben coincidir exactamente en créditos ECTS.",
    });
    const minimumLoadRule = makeRule({
      id: "rule-min-load",
      type: "minimum_load",
      params: { mode: "fraction", numerator: "2", denominator: "3" },
      sourceUrl: "https://origin.example.test/norma-carga",
      sourceQuote: "Carga mínima de dos tercios del periodo.",
    });

    const report = screenDestinations({
      asOf: AS_OF,
      student: baseStudent,
      offers: [makeOffer()],
      editions: [
        makeEdition({
          editionId: "e-1",
          courseId: "c-1",
          code: "CS-1.1",
          creditsValue: "1.1",
          creditsSystem: "ECTS",
        }),
        makeEdition({
          editionId: "e-2",
          courseId: "c-2",
          code: "CS-3.0",
          creditsValue: "3",
          creditsSystem: "ECTS",
        }),
        makeEdition({
          editionId: "e-3",
          courseId: "c-3",
          code: "CS-4.35",
          creditsValue: "4.35",
          creditsSystem: "hp",
        }),
      ],
      rules: [
        periodRule,
        languageRule,
        strictBlockCreditsRule,
        minimumLoadRule,
      ],
    });

    const dest = report.destinations[0];
    expect(dest?.candidateCount).toBe(3);
    expect(dest?.confirmedCandidateCount).toBe(3);
    expect(dest?.excludedByRuleCount).toBe(0);
    expect(dest?.screeningStatus).toBe("disponible");
    expect(dest?.courses.map((c) => c.creditsValue)).toEqual([
      "1.1",
      "3",
      "4.35",
    ]);
    expect(report.evaluatedRuleIds).toEqual(["rule-language", "rule-period"]);
  });

  it("does not infer teaching compatibility from offer languages without guides", () => {
    const report = screenDestinations({
      asOf: AS_OF,
      student: baseStudent,
      offers: [
        makeOffer({
          id: "offer-no-guides",
          destinationInstitutionId: DEST_B,
          destinationInstitutionCode: "DEST-B",
          destinationInstitutionName: "Universidad Sin Guías Beta",
          languages: ["Inglés", "Polaco"],
        }),
      ],
      editions: [],
      rules: [periodRule, languageRule],
    });

    const dest = report.destinations[0];
    expect(dest?.coverage).toEqual({
      status: "sin_guias",
      totalCurrentEditions: 0,
      editionsWithContents: 0,
      editionsWithLearningOutcomes: 0,
      editionsWithAcademicDetails: 0,
    });
    expect(dest?.screeningStatus).toBe("sin_guias");
    expect(dest?.candidateCount).toBe(0);
    expect(dest?.unconfirmedCount).toBe(0);
    expect(dest?.excludedByRuleCount).toBe(0);
    expect(dest?.period.status).toBe("desconocido");
    expect(dest?.language.status).toBe("desconocido");
    expect(dest?.language.citations[0]).toMatchObject({
      ruleId: "rule-language",
      verdict: "no_se_puede_comprobar",
      reason: "missing_data",
    });
    expect(dest?.guideEvidence).toEqual({
      requestedAcademicYear: baseStudent.academicYear,
      guideAcademicYears: [],
      mismatchedEditionIds: null,
      teachingLanguages: [],
      editionsWithoutTeachingLanguage: 0,
    });
    expect(dest?.offers[0]?.languages).toEqual(["Inglés", "Polaco"]);
    expect(JSON.stringify(report)).not.toMatch(FORBIDDEN_ACADEMIC_WORDS);
  });

  it("keeps both teaching dimensions unknown without guides, even without rules", () => {
    const report = screenDestinations({
      asOf: AS_OF,
      student: baseStudent,
      offers: [makeOffer({ languages: ["Alemán"] })],
      editions: [],
      rules: [],
    });
    const dest = report.destinations[0];
    expect(dest?.screeningStatus).toBe("sin_guias");
    for (const dimension of ["period", "language"] as const) {
      expect(dest?.[dimension]).toEqual({
        status: "desconocido",
        reason: "no_applicable_sourced_rule",
        citations: [],
      });
    }
    expect(dest?.excludedByRuleCount).toBe(0);
    expect(report.evaluatedRuleIds).toEqual([]);
  });

  it("keeps the fallback guide and its verdict without claiming certificate or place eligibility", () => {
    const report = screenDestinations({
      asOf: AS_OF,
      student: baseStudent,
      offers: [
        makeOffer({ languages: ["Alemán"], languageRequirement: "C1 alemán" }),
      ],
      editions: [
        makeEdition({ academicYear: "2025-26", periodNormalized: "S2" }),
      ],
      rules: [periodRule, languageRule],
    });
    expect(report.checks).toEqual({
      dimensions: ["period", "teaching_language"],
      offerAccessChecked: false,
      languageCertificateChecked: false,
    });
    const dest = report.destinations[0];
    expect(dest?.guideEvidence).toMatchObject({
      requestedAcademicYear: "2026-27",
      guideAcademicYears: ["2025-26"],
      mismatchedEditionIds: ["ed-1"],
      teachingLanguages: ["Inglés"],
    });
    expect(dest?.courses[0]).toMatchObject({
      academicYear: "2025-26",
      status: "excluida_por_norma",
      language: { status: "compatible" },
    });
    expect(dest?.offers[0]?.languageRequirement).toBe("C1 alemán");
    expect(dest?.excludedByRuleCount).toBe(1);
  });

  it("does not take a missing requested year or teaching language from the first offer", () => {
    const report = screenDestinations({
      asOf: AS_OF,
      student: { ...baseStudent, academicYear: null },
      offers: [
        makeOffer(),
        makeOffer({ id: "offer-2", academicYear: "2025-26" }),
      ],
      editions: [
        makeEdition(),
        makeEdition({
          editionId: "latest",
          academicYear: "2027-28",
          languages: [],
        }),
      ],
      rules: [periodRule, languageRule],
    });
    const dest = report.destinations[0];
    expect(dest?.guideEvidence).toMatchObject({
      requestedAcademicYear: null,
      guideAcademicYears: ["2027-28"],
      mismatchedEditionIds: null,
      teachingLanguages: [],
      editionsWithoutTeachingLanguage: 1,
    });
    expect(dest?.courses.map((c) => c.editionId)).toEqual(["latest"]);
    expect(dest?.unconfirmedCount).toBe(1);
    expect(dest?.excludedByRuleCount).toBe(0);
    expect(dest?.language.status).toBe("desconocido");
  });

  it("groups multiple offers for the same destination institution preserving every source and deadline", () => {
    const offer1 = makeOffer({
      id: "offer-1",
      callId: "call-erasmus",
      callTitle: "Erasmus+ 2026-27",
      programmeId: "prog-erasmus",
      programmeCode: "KA131",
      agreementId: "agr-1",
      destinationCentreName: "Facultad de Informática",
      places: 2,
      months: "5.00",
      sourceUrl: "https://origin.example.test/oferta-1",
      sourceQuote: "2 plazas en Facultad de Informática.",
    });
    const offer2 = makeOffer({
      id: "offer-2",
      callId: "call-bilateral",
      callTitle: "Convenio Bilateral 2026-27",
      programmeId: "prog-bilat",
      programmeCode: "BILAT",
      agreementId: "agr-2",
      destinationCentreName: "Escuela de Ingeniería",
      places: 3,
      months: "9.00",
      sourceUrl: "https://origin.example.test/oferta-2",
      sourceQuote: "3 plazas en Escuela de Ingeniería.",
    });

    const report = screenDestinations({
      asOf: AS_OF,
      student: baseStudent,
      offers: [offer1, offer2],
      editions: [makeEdition()],
      rules: [periodRule, languageRule],
    });

    expect(report.destinations).toHaveLength(1);
    const dest = report.destinations[0];
    expect(dest?.totalPlaces).toBe(5);
    expect(dest?.offers).toHaveLength(2);
    expect(dest?.offers.map((o) => o.programmeCode)).toEqual([
      "BILAT",
      "KA131",
    ]);
    expect(dest?.offers[0]?.sourceUrl).toBe(
      "https://origin.example.test/oferta-2",
    );
    expect(dest?.offers[1]?.sourceUrl).toBe(
      "https://origin.example.test/oferta-1",
    );
    expect(dest?.offers[1]?.callDeadlines).toHaveLength(1);
    expect(dest?.offers[1]?.agreementSourceUrl).toBe(
      "https://origin.example.test/convenios",
    );
  });

  it("reports sin_candidatas_por_norma when all published courses are excluded by sourced rules", () => {
    const report = screenDestinations({
      asOf: AS_OF,
      student: baseStudent,
      offers: [makeOffer()],
      editions: [
        makeEdition({
          editionId: "e-s2",
          courseId: "c-s2",
          periodNormalized: "S2",
          languages: ["Inglés"],
        }),
      ],
      rules: [periodRule, languageRule],
    });

    const dest = report.destinations[0];
    expect(dest?.candidateCount).toBe(0);
    expect(dest?.excludedByRuleCount).toBe(1);
    expect(dest?.period.status).toBe("no_compatible");
    expect(dest?.screeningStatus).toBe("sin_candidatas_por_norma");
    expect(JSON.stringify(report)).not.toMatch(FORBIDDEN_ACADEMIC_WORDS);
  });
});

describe("screeningQuerySchema", () => {
  it("validates UUID filters and rejects empty strings or unknown fields", () => {
    expect(
      screeningQuerySchema.safeParse({
        callId: ORIGIN_INST,
        programmeId: ORIGIN_DEGREE,
        asOf: "2026-11-20",
      }).success,
    ).toBe(true);

    expect(screeningQuerySchema.safeParse({ callId: "" }).success).toBe(false);
    expect(
      screeningQuerySchema.safeParse({ callId: "not-a-uuid" }).success,
    ).toBe(false);
    expect(screeningQuerySchema.safeParse({ programmeId: "bad" }).success).toBe(
      false,
    );
    expect(screeningQuerySchema.safeParse({ unknownField: "x" }).success).toBe(
      false,
    );
  });
});
