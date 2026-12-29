import type { DestinationScreeningItem } from "@ea/engine";
import { createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import es from "../../../../../messages/es.json";
import {
  compareHref,
  comparisonVerdict,
  type ExplorerInput,
  explorerAnswer,
  explorerContextSummary,
  explorerHref,
  explorerView,
  forChosenCourses,
  formatRuleCourse,
  mustHref,
  parseExplorerQuery,
  ruleCourseKey,
  sortHref,
} from "./explorer";
import {
  AnalysisCoverageSummary,
  DetailAnalysisValue,
  DetailScopeNotes,
} from "./explorer-view";

vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: keyof typeof es) =>
    createTranslator({ locale: "es", messages: es, namespace }),
}));

const offer = (
  over: Partial<DestinationScreeningItem["offers"][number]> = {},
) =>
  ({
    offerId: "of",
    programmeName: "Erasmus+ Estudios",
    sourceUrl: "https://convocatoria.example/oferta",
    callId: "call",
    callTitle: "Convocatoria Erasmus+ 2026/27",
    academicYear: "2026-27",
    places: 2,
    months: "5",
    languages: ["Inglés"],
    languageRequirement: "B2",
    applicationOpensAt: null,
    applicationClosesAt: null,
    callDeadlines: [
      {
        key: "general",
        label: "Plazo de solicitud general",
        startsAt: "2026-11-01",
        endsAt: "2026-12-20",
        sourceUrl: "https://convocatoria.example/plazos",
        sourceQuote: "Del 1 de noviembre al 20 de diciembre.",
      },
    ],
    callSourceUrl: "https://convocatoria.example",
    ...over,
  }) as DestinationScreeningItem["offers"][number];

const ruleCitation = (
  ruleId: string,
  over: Partial<DestinationScreeningItem["period"]["citations"][number]> = {},
): DestinationScreeningItem["period"]["citations"][number] => ({
  ruleId,
  type: "period",
  verdict: "cumple",
  sourceUrl: `https://centro.example/${ruleId}`,
  sourceQuote: "El periodo de la movilidad será el del curso.",
  ...over,
});

const screenedCourse = (
  id: string,
  over: Partial<DestinationScreeningItem["courses"][number]> = {},
): DestinationScreeningItem["courses"][number] => ({
  courseId: `c-${id}`,
  editionId: `ed-${id}`,
  code: id.toUpperCase(),
  title: `Asignatura ${id}`,
  academicYear: "2026-27",
  creditsValue: "6",
  creditsSystem: "ECTS",
  periodRaw: "S1",
  periodNormalized: "S1",
  languages: ["Inglés"],
  hasContents: true,
  hasLearningOutcomes: true,
  status: "candidata",
  period: { status: "compatible", citations: [] },
  language: { status: "compatible", citations: [] },
  ...over,
});

const item = (
  id: string,
  name: string,
  country: string,
  over: Partial<DestinationScreeningItem> = {},
) =>
  ({
    destinationInstitutionId: id,
    destinationInstitutionCode: id.toUpperCase(),
    destinationInstitutionName: name,
    destinationInstitutionCountry: country,
    screeningStatus: "disponible",
    notice: "",
    coverage: {
      status: "disponible",
      totalCurrentEditions: 5,
      editionsWithContents: 5,
      editionsWithLearningOutcomes: 5,
      editionsWithAcademicDetails: 5,
    },
    period: { status: "compatible", citations: [] },
    language: { status: "compatible", citations: [] },
    candidateCount: 3,
    confirmedCandidateCount: 3,
    unconfirmedCount: 0,
    excludedByRuleCount: 0,
    totalPlaces: 2,
    offers: [offer({ offerId: `of-${id}` })],
    courses: [],
    ...over,
  }) as DestinationScreeningItem;

const analysis = (
  id: string,
  destination: string,
  over: Partial<ExplorerInput["analyses"][number]> = {},
): ExplorerInput["analyses"][number] => ({
  id,
  destinationInstitutionId: destination,
  status: "completed",
  isPartial: false,
  createdAt: new Date("2026-12-08T10:00:00Z"),
  blocks: [
    { status: "recomendada", originCreditsTotal: "12" },
    { status: "condicional", originCreditsTotal: "6" },
  ],
  ...over,
});

function input(over: Partial<ExplorerInput> = {}): ExplorerInput {
  return {
    screening: [
      item("bo", "Università di Bologna", "Italia", {
        courses: [screenedCourse("bo")],
      }),
      item("dr", "TU Dresden", "Alemania", {
        screeningStatus: "con_datos_por_confirmar",
        totalPlaces: 1,
        coverage: {
          status: "parcial",
          totalCurrentEditions: 5,
          editionsWithContents: 2,
          editionsWithLearningOutcomes: 2,
          editionsWithAcademicDetails: 2,
        },
        offers: [offer({ offerId: "of-dr", languages: ["Alemán"], places: 1 })],
      }),
      item("br", "Brno University of Technology", "Chequia", {
        courses: [screenedCourse("br")],
        totalPlaces: 3,
      }),
    ],
    interests: [
      {
        id: "i-dr",
        destinationInstitutionId: "dr",
        offerId: null,
        priority: 1,
        notes: "Revisar idioma.",
      },
      {
        id: "i-pz",
        destinationInstitutionId: "pz",
        offerId: null,
        priority: null,
        notes: null,
      },
    ],
    extraInstitutions: [
      { id: "pz", code: "PPKE", name: "Pázmány Péter", country: "Hungría" },
    ],
    analyses: [
      analysis("a-bo", "bo"),
      analysis("a-br", "br", { status: "running", blocks: [] }),
    ],
    totals: new Map([["a-bo", { credits: "30", system: "ECTS" }]]),
    query: parseExplorerQuery({}),
    path: "/estudiante/comparar",
    ...over,
  };
}

describe("comparison and destinations left out (M6-20)", () => {
  const view = (params: Parameters<typeof parseExplorerQuery>[0]) =>
    explorerView(input({ query: parseExplorerQuery(params) }));

  it("keeps up to three known destinations, whatever the filters", () => {
    const picked = view({ elegidos: "dr,gone,bo,dr", q: "brno" });
    expect(picked.rows.map((r) => r.id)).toEqual(["br"]);
    expect(picked.compared.map((r) => r.id)).toEqual(["dr", "bo"]);
    expect(picked.query.compare).toEqual(["dr", "bo"]);
    // What is no longer there does not take the place of the others.
    for (const elegidos of ["gone,dr,bo,br", "dr,bo,br,pz"]) {
      const { query, compared } = view({ elegidos, vista: "comparar" });
      expect(query.compare).toEqual(["dr", "bo", "br"]);
      expect(compared.map((r) => r.id)).toEqual(["dr", "bo", "br"]);
    }
  });

  it("needs two destinations to put them side by side", () => {
    expect(view({ elegidos: "bo", vista: "comparar" }).query.faceToFace).toBe(
      false,
    );
    const two = view({ elegidos: "bo,dr", vista: "comparar", cambios: "1" });
    expect(two.query.faceToFace).toBe(true);
    expect(explorerHref("/x", two.query, { selected: null })).toBe(
      "/x/frente-a-frente?elegidos=bo%2Cdr&cambios=1",
    );
    // A row always opens the detail, and keeps what was chosen.
    expect(two.rows[0]?.href).toBe(
      "/estudiante/comparar?destino=bo&elegidos=bo%2Cdr",
    );
  });

  it("adds and takes out a destination without touching the search", () => {
    const query = parseExplorerQuery({ q: "b", elegidos: "bo" });
    expect(compareHref("/x", query, "dr")).toBe("/x?q=b&elegidos=bo%2Cdr");
    expect(compareHref("/x", query, "bo")).toBe("/x?q=b");
    const full = parseExplorerQuery({ elegidos: "a,b,c" });
    expect(compareHref("/x", full, "d")).toBe("/x?elegidos=a%2Cb%2Cc");
  });

  it("gives the reason of every destination left out, and unknown is not a mismatch", () => {
    expect(view({}).outside).toEqual([]);
    const reasons = Object.fromEntries(
      explorerView(
        input({
          query: parseExplorerQuery({ q: "bologna", filtro: "ingles,guias" }),
          screening: [
            ...input().screening,
            item("de", "Delft", "Países Bajos", {
              courses: [screenedCourse("de", { languages: ["Alemán"] })],
            }),
          ],
        }),
      ).outside.map((r) => [r.id, r.reasons]),
    );
    expect(reasons).toEqual({
      br: ["busqueda"],
      de: ["busqueda", "sin_ingles"],
      dr: ["busqueda", "ingles_sin_confirmar", "guias_incompletas"],
      pz: ["busqueda", "ingles_sin_confirmar", "sin_oferta"],
    });
  });

  it("does not call out what was never saved in «Solo en estudio»", () => {
    expect(view({ filtro: "estudio" }).outside).toEqual([]);
    expect(
      view({ filtro: "estudio,analizados" }).outside.map((r) => r.id),
    ).toEqual(["pz", "dr"]);
  });
});

describe("explorerView (M6-10)", () => {
  it("lists the offer and the studied destinations without one", () => {
    const view = explorerView(input());
    expect(view.offered).toBe(3);
    expect(view.academicYear).toBe("2026-27");
    // Recommended credits first; the rest by name.
    expect(view.rows.map((r) => r.id)).toEqual(["bo", "br", "pz", "dr"]);
    expect(view.rows.find((r) => r.id === "pz")).toMatchObject({
      status: "sin_oferta",
      inStudy: true,
      interestId: "i-pz",
    });
  });

  it("shows the recommended figure only where its total is proven", () => {
    const rows = explorerView(input()).rows;
    expect(rows.find((r) => r.id === "bo")?.analysis).toEqual({
      kind: "resultado",
      recommended: "12",
      open: "6",
      total: "30",
      system: "ECTS",
      href: "/estudiante/analisis/a-bo",
    });
    expect(rows.find((r) => r.id === "br")?.analysis.kind).toBe("analizando");
    expect(
      explorerView(input({ totals: new Map() })).rows.find((r) => r.id === "bo")
        ?.analysis.kind,
    ).toBe("sin_comparar");
    expect(rows.find((r) => r.id === "dr")?.analysis.kind).toBe("sin_analisis");
  });

  it.each([true, false])(
    "keeps the review warning and Motor link without ranking old credits (partial=%s)",
    (isPartial) => {
      const view = explorerView(
        input({
          analyses: [
            analysis("a-bo", "bo", { status: "needs_review", isPartial }),
            analysis("a-dr", "dr", {
              blocks: [{ status: "recomendada", originCreditsTotal: "3" }],
            }),
          ],
          totals: new Map(
            ["a-bo", "a-dr"].map((id) => [
              id,
              { credits: "30", system: "ECTS" },
            ]),
          ),
          query: parseExplorerQuery({
            destino: "bo",
            filtro: "analizados",
            orden: "recomendados",
          }),
        }),
      );
      expect(view.rows.map((row) => row.id)).toEqual(["dr", "bo"]);
      expect(view.detail?.analysis).toEqual({
        kind: "a_revisar",
        href: "/estudiante/analisis/a-bo",
      });
      expect(view.rows[1]?.analysis).toEqual(view.detail?.analysis);
    },
  );

  it("searches name, code and country without accents or case", () => {
    const view = explorerView(
      input({ query: parseExplorerQuery({ q: "hungria" }) }),
    );
    expect(view.rows.map((r) => r.id)).toEqual(["pz"]);
    expect(
      explorerView(input({ query: parseExplorerQuery({ q: "BO" }) })).rows.map(
        (r) => r.id,
      ),
    ).toEqual(["bo"]);
  });

  it("filters by English, complete guides, analysed and in study", () => {
    const ids = (filtro: string) =>
      explorerView(input({ query: parseExplorerQuery({ filtro }) })).rows.map(
        (r) => r.id,
      );
    expect(ids("ingles")).toEqual(["bo", "br"]);
    expect(ids("guias")).toEqual(["bo", "br"]);
    expect(ids("analizados")).toEqual(["bo", "br"]);
    expect(ids("estudio")).toEqual(["pz", "dr"]);
    expect(ids("estudio,guias")).toEqual([]);
    // Unknown filters are ignored.
    expect(ids("precedentes")).toHaveLength(4);
  });

  it("uses teaching evidence independently of the offer language, certificate and year", () => {
    const guideEvidence = {
      requestedAcademicYear: "2027-28",
      guideAcademicYears: ["2026-27"],
      mismatchedEditionIds: ["ed-a"],
      teachingLanguages: ["Italiano"],
      editionsWithoutTeachingLanguage: 0,
    };
    const screening = [item("a", "Alpha", "Italia", { guideEvidence })];
    const view = explorerView(
      input({
        screening,
        extraInstitutions: [],
        query: parseExplorerQuery({ destino: "a" }),
      }),
    );
    expect(view.academicYear).toBe("2027-28");
    expect(view.detail).toMatchObject({
      english: false,
      languages: ["Inglés"],
      languageRequirement: "B2",
      guideEvidence,
    });
    const filtered = explorerView(
      input({
        screening,
        extraInstitutions: [],
        query: parseExplorerQuery({ filtro: "ingles" }),
      }),
    );
    expect(filtered.rows).toEqual([]);
    expect(filtered.hiddenForMissingData).toEqual({
      total: 0,
      ingles: 0,
      guias: 0,
    });
  });

  it("does not take a language it cannot read for another one", () => {
    const evidence = (teachingLanguages: string[], without = 0) => ({
      requestedAcademicYear: null,
      guideAcademicYears: ["2026-27"],
      mismatchedEditionIds: null,
      teachingLanguages,
      editionsWithoutTeachingLanguage: without,
    });
    const run = (over: Partial<DestinationScreeningItem>) => {
      const view = explorerView(
        input({
          screening: [item("a", "Alpha", "Italia", over)],
          extraInstitutions: [],
          interests: [],
          query: parseExplorerQuery({ filtro: "ingles" }),
        }),
      );
      return [
        view.rows.length,
        view.hiddenForMissingData.ingles,
        view.outside.flatMap((o) => o.reasons),
      ];
    };
    const unknown = [0, 1, ["ingles_sin_confirmar"]];
    for (const text of [
      "English on request",
      "Not English",
      "No consta",
      "SE",
    ]) {
      expect(run({ guideEvidence: evidence([text]) })).toEqual(unknown);
      expect(
        run({ courses: [screenedCourse("x", { languages: [text] })] }),
      ).toEqual(unknown);
    }
    expect(run({ guideEvidence: evidence(["Italiano"], 1) })).toEqual(unknown);
    expect(run({ guideEvidence: evidence(["Italiano"]) })).toEqual([
      0,
      0,
      ["sin_ingles"],
    ]);
    expect(
      run({ guideEvidence: evidence(["Italiano", "English"], 1) }),
    ).toEqual([1, 0, []]);
  });

  it("counts unique hidden destinations after search and excludes unrelated filters", () => {
    const unknown = item("a", "Alpha", "Italia", {
      coverage: { ...item("a", "Alpha", "Italia").coverage, status: "parcial" },
      offers: [offer(), offer({ offerId: "second" })],
      guideEvidence: {
        requestedAcademicYear: null,
        guideAcademicYears: ["2026-27"],
        mismatchedEditionIds: null,
        teachingLanguages: [],
        editionsWithoutTeachingLanguage: 1,
      },
    });
    const screening = [unknown, unknown, item("b", "Beta", "Alemania")];
    const run = (filtro: string) =>
      explorerView(
        input({
          screening,
          extraInstitutions: [],
          query: parseExplorerQuery({ q: "ital", filtro }),
        }),
      );
    expect(run("").academicYear).toBeNull();
    expect(run("").hiddenForMissingData.total).toBe(0);
    expect(run("ingles,guias").hiddenForMissingData).toEqual({
      total: 1,
      ingles: 1,
      guias: 1,
    });
    expect(run("estudio,ingles").hiddenForMissingData.total).toBe(0);
    expect(run("ingles").rows).toEqual([]);
  });

  it("does not choose the first of conflicting call years on legacy input", () => {
    const test = (years: string[]) =>
      explorerView(
        input({
          screening: [
            item("a", "Alpha", "Italia", {
              offers: years.map((academicYear) => offer({ academicYear })),
            }),
          ],
        }),
      ).academicYear;
    expect(test(["2026-27", "2027-28"])).toBeNull();
    expect(test(["2027-28", "2026-27"])).toBeNull();
  });

  it("sorts by places or name, and keeps the selection in the URL", () => {
    const view = explorerView(
      input({ query: parseExplorerQuery({ orden: "plazas", destino: "dr" }) }),
    );
    expect(view.rows.map((r) => r.id)).toEqual(["br", "bo", "dr", "pz"]);
    expect(view.detail?.id).toBe("dr");
    expect(view.detail).toMatchObject({
      notes: "Revisar idioma.",
      deadlines: [
        {
          label: "Plazo de solicitud general",
          startsAt: "2026-11-01",
          endsAt: "2026-12-20",
          sourceUrl: "https://convocatoria.example/plazos",
        },
      ],
    });
    expect(view.rows[0]?.href).toBe(
      "/estudiante/comparar?orden=plazas&destino=br",
    );
    // Nothing opens by itself, nor for a destination that is not there.
    for (const params of [{}, { destino: "nope" }]) {
      const closed = explorerView(input({ query: parseExplorerQuery(params) }));
      expect(closed.detail).toBeNull();
      expect(closed.rows.some((row) => row.selected)).toBe(false);
    }
  });

  it("keeps the rule behind each verdict, the candidates and the offer", () => {
    const rule = (ruleId: string) => ({
      ruleId,
      type: "period" as never,
      verdict: "cumple" as const,
      sourceUrl: `https://centro.example/${ruleId}`,
      sourceQuote: "El periodo de la movilidad será el del curso.",
    });
    const view = explorerView(
      input({
        screening: [
          item("dr", "TU Dresden", "Alemania", {
            notice: "Hay asignaturas por confirmar.",
            period: {
              status: "compatible",
              citations: [rule("r1"), rule("r1")],
            },
            language: { status: "compatible", citations: [rule("r2")] },
            candidateCount: 4,
            confirmedCandidateCount: 3,
            unconfirmedCount: 1,
            excludedByRuleCount: 2,
          }),
        ],
        query: parseExplorerQuery({ destino: "dr" }),
      }),
    );
    expect(view.detail).toMatchObject({
      priority: 1,
      notice: "Hay asignaturas por confirmar.",
      candidates: { total: 4, confirmed: 3, unconfirmed: 1, excluded: 2 },
      offers: [
        {
          programme: "Erasmus+ Estudios",
          places: 2,
          sourceUrl: "https://convocatoria.example/oferta",
        },
      ],
    });
    expect(view.detail?.rules.map((r) => [r.dimension, r.sourceUrl])).toEqual([
      ["periodo", "https://centro.example/r1"],
      ["idioma", "https://centro.example/r2"],
    ]);
    // A studied destination without offer claims nothing.
    const pz = explorerView(
      input({ query: parseExplorerQuery({ destino: "pz" }) }),
    ).detail;
    expect(pz).toMatchObject({ rules: [], candidates: null, offers: [] });
  });

  describe("course-level rule evidence (M7-01, #415)", () => {
    it("orders the rules of the open destination only, without setting up the locale per comparison", () => {
      const closed = screenedCourse("cerrada");
      Object.defineProperty(closed, "period", {
        get: () => {
          throw new Error("the rules of a closed destination were read");
        },
      });
      const open = ["AB10", "ab2", "Á1", "", "ab10"].map((code, i) =>
        screenedCourse(`x${i}`, {
          code,
          period: { status: "compatible", citations: [ruleCitation("r")] },
        }),
      );
      const compare = vi.spyOn(String.prototype, "localeCompare");
      try {
        const { detail } = explorerView(
          input({
            screening: [
              item("dr", "Universidad Ficticia Norte", "DE", { courses: open }),
              item("to", "Universidad Ficticia Sur", "IT", {
                courses: [closed],
              }),
            ],
            query: parseExplorerQuery({ destino: "dr" }),
          }),
        );
        expect(detail?.rules[0]?.courses.map((c) => c.code)).toEqual([
          "Á1",
          "ab2",
          "AB10",
          "ab10",
          "",
        ]);
        expect(compare.mock.calls.filter((call) => call[2])).toEqual([]);
      } finally {
        compare.mockRestore();
      }
    });

    it("preserves no_cumple on one course when another course satisfies the same rule, in deterministic order", () => {
      const okCourse = screenedCourse("alg", {
        code: "INF101",
        title: "Algoritmos",
        period: {
          status: "compatible",
          citations: [ruleCitation("r-period", { verdict: "cumple" })],
        },
      });
      const excludedCourse = screenedCourse("net", {
        code: "INF202",
        title: "Redes",
        status: "excluida_por_norma",
        period: {
          status: "no_compatible",
          citations: [ruleCitation("r-period", { verdict: "no_cumple" })],
        },
      });

      for (const courses of [
        [okCourse, excludedCourse],
        [excludedCourse, okCourse],
      ]) {
        const view = explorerView(
          input({
            screening: [
              item("dr", "Universidad Ficticia Norte", "DE", {
                // Aggregate compatibility as produced by @ea/engine: loses no_cumple.
                period: {
                  status: "compatible",
                  citations: [ruleCitation("r-period", { verdict: "cumple" })],
                },
                courses,
              }),
            ],
            query: parseExplorerQuery({ destino: "dr" }),
          }),
        );

        const rules = view.detail?.rules ?? [];
        expect(new Set(rules.map((r) => r.key)).size).toBe(rules.length);
        expect(rules).toMatchObject([
          {
            ruleId: "r-period",
            dimension: "periodo",
            verdict: "no_cumple",
            reason: null,
            sourceUrl: "https://centro.example/r-period",
            sourceQuote: "El periodo de la movilidad será el del curso.",
            courses: [
              {
                courseId: "c-net",
                editionId: "ed-net",
                code: "INF202",
                title: "Redes",
                academicYear: "2026-27",
              },
            ],
          },
          {
            ruleId: "r-period",
            dimension: "periodo",
            verdict: "cumple",
            reason: null,
            sourceUrl: "https://centro.example/r-period",
            sourceQuote: "El periodo de la movilidad será el del curso.",
            courses: [
              {
                courseId: "c-alg",
                editionId: "ed-alg",
                code: "INF101",
                title: "Algoritmos",
                academicYear: "2026-27",
              },
            ],
          },
        ]);
      }
    });

    it("never inherits a contradictory aggregate verdict when courses already cite the rule", () => {
      const course = screenedCourse("mat", {
        code: "MAT101",
        title: "Álgebra",
        status: "excluida_por_norma",
        period: {
          status: "no_compatible",
          citations: [ruleCitation("r-period", { verdict: "no_cumple" })],
        },
        language: {
          status: "desconocido",
          reason: "missing_data",
          citations: [
            ruleCitation("r-lang", {
              type: "language",
              verdict: "no_se_puede_comprobar",
              reason: "missing_data",
              sourceQuote: "Idioma de docencia acreditado.",
            }),
          ],
        },
      });

      const rules =
        explorerView(
          input({
            screening: [
              item("dr", "Universidad Ficticia Sur", "DE", {
                period: {
                  status: "compatible",
                  citations: [ruleCitation("r-period", { verdict: "cumple" })],
                },
                language: {
                  status: "compatible",
                  citations: [
                    ruleCitation("r-lang", {
                      type: "language",
                      verdict: "cumple",
                      sourceQuote: "Idioma de docencia acreditado.",
                    }),
                  ],
                },
                courses: [course],
              }),
            ],
            query: parseExplorerQuery({ destino: "dr" }),
          }),
        ).detail?.rules ?? [];

      expect(rules).toMatchObject([
        {
          ruleId: "r-period",
          dimension: "periodo",
          verdict: "no_cumple",
          reason: null,
          courses: [{ courseId: "c-mat", editionId: "ed-mat" }],
        },
        {
          ruleId: "r-lang",
          dimension: "idioma",
          verdict: "no_se_puede_comprobar",
          reason: "missing_data",
          courses: [{ courseId: "c-mat", editionId: "ed-mat" }],
        },
      ]);
    });

    it("groups identical course citations without losing course traceability and separates distinct reasons or quotes", () => {
      const manyOk = Array.from({ length: 12 }, (_, idx) =>
        screenedCourse(`ok-${idx + 1}`, {
          code: `CS${101 + idx}`,
          title: `Materia ${idx + 1}`,
          period: {
            status: "compatible",
            citations: [ruleCitation("r-period", { verdict: "cumple" })],
          },
        }),
      );
      const missingDataCourse = screenedCourse("unk-1", {
        code: "CS301",
        title: "Seminario A",
        status: "no_confirmado",
        period: {
          status: "desconocido",
          reason: "missing_data",
          citations: [
            ruleCitation("r-period", {
              verdict: "no_se_puede_comprobar",
              reason: "missing_data",
            }),
          ],
        },
      });
      const undefinedPeriodCourse = screenedCourse("unk-2", {
        code: "CS302",
        title: "Seminario B",
        status: "no_confirmado",
        period: {
          status: "no_se_puede_comprobar",
          reason: "period_not_defined",
          citations: [
            ruleCitation("r-period", {
              verdict: "no_se_puede_comprobar",
              reason: "period_not_defined",
            }),
          ],
        },
      });
      const altQuoteCourse = screenedCourse("alt", {
        code: "CS401",
        title: "Taller",
        period: {
          status: "compatible",
          citations: [
            ruleCitation("r-period", {
              verdict: "cumple",
              sourceQuote: "Excepción semestral para talleres.",
            }),
          ],
        },
      });

      const rules =
        explorerView(
          input({
            screening: [
              item("dr", "Universidad Ficticia Este", "DE", {
                period: {
                  status: "compatible",
                  citations: [ruleCitation("r-period", { verdict: "cumple" })],
                },
                courses: [
                  ...manyOk.toReversed(),
                  altQuoteCourse,
                  undefinedPeriodCourse,
                  missingDataCourse,
                ],
              }),
            ],
            query: parseExplorerQuery({ destino: "dr" }),
          }),
        ).detail?.rules ?? [];

      expect(new Set(rules.map((r) => r.key)).size).toBe(rules.length);
      expect(rules).toHaveLength(4);
      expect(
        rules.map((r) => [
          r.verdict,
          r.reason,
          r.sourceQuote,
          r.courses.length,
        ]),
      ).toEqual([
        [
          "no_se_puede_comprobar",
          "missing_data",
          "El periodo de la movilidad será el del curso.",
          1,
        ],
        [
          "no_se_puede_comprobar",
          "period_not_defined",
          "El periodo de la movilidad será el del curso.",
          1,
        ],
        ["cumple", null, "El periodo de la movilidad será el del curso.", 12],
        ["cumple", null, "Excepción semestral para talleres.", 1],
      ]);
      expect(rules[2]?.courses.map((c) => c.code)).toEqual(
        manyOk.map((c) => c.code),
      );
    });

    it("deduplicates real duplicates while preserving distinct editions of the same course", () => {
      const citation = ruleCitation("r-period", { verdict: "no_cumple" });
      const courseEd1 = screenedCourse("dup", {
        courseId: "c-shared",
        editionId: "ed-2025",
        code: "INF105",
        title: "Sistemas",
        academicYear: "2025-26",
        status: "excluida_por_norma",
        period: { status: "no_compatible", citations: [citation, citation] },
      });
      const courseEd2 = screenedCourse("dup2", {
        courseId: "c-shared",
        editionId: "ed-2026",
        code: "INF105",
        title: "Sistemas",
        academicYear: "2026-27",
        status: "excluida_por_norma",
        period: { status: "no_compatible", citations: [citation] },
      });

      const rules =
        explorerView(
          input({
            screening: [
              item("dr", "Universidad Ficticia Oeste", "DE", {
                courses: [courseEd2, courseEd1, courseEd1],
              }),
            ],
            query: parseExplorerQuery({ destino: "dr" }),
          }),
        ).detail?.rules ?? [];

      expect(rules).toHaveLength(1);
      expect(rules[0]?.courses).toEqual([
        {
          courseId: "c-shared",
          editionId: "ed-2025",
          code: "INF105",
          title: "Sistemas",
          academicYear: "2025-26",
        },
        {
          courseId: "c-shared",
          editionId: "ed-2026",
          code: "INF105",
          title: "Sistemas",
          academicYear: "2026-27",
        },
      ]);
    });

    it("keeps genuine destination-level aggregate rules without per-course counterparts", () => {
      const course = screenedCourse("alg", {
        code: "INF101",
        title: "Algoritmos",
        status: "excluida_por_norma",
        period: {
          status: "no_compatible",
          citations: [ruleCitation("r-course", { verdict: "no_cumple" })],
        },
        language: { status: "no_se_puede_comprobar", citations: [] },
      });

      const withCourses =
        explorerView(
          input({
            screening: [
              item("dr", "Universidad Ficticia Mixta", "DE", {
                period: {
                  status: "compatible",
                  citations: [
                    // Contradictory aggregate for r-course must be ignored.
                    ruleCitation("r-course", { verdict: "cumple" }),
                    // Genuine destination-level rule with no per-course counterpart.
                    ruleCitation("r-dest-period", {
                      verdict: "no_se_puede_comprobar",
                      reason: "period_not_defined",
                      sourceQuote: "Norma general del periodo del destino.",
                    }),
                  ],
                },
                language: {
                  status: "desconocido",
                  reason: "missing_data",
                  citations: [
                    // Genuine offer/destination-level language rule without per-course counterpart.
                    ruleCitation("r-offer-lang", {
                      type: "language",
                      verdict: "no_se_puede_comprobar",
                      sourceQuote: "Idioma general de la convocatoria.",
                    }),
                  ],
                },
                courses: [course],
              }),
            ],
            query: parseExplorerQuery({ destino: "dr" }),
          }),
        ).detail?.rules ?? [];

      expect(withCourses).toMatchObject([
        {
          ruleId: "r-course",
          dimension: "periodo",
          verdict: "no_cumple",
          reason: null,
          courses: [{ courseId: "c-alg", editionId: "ed-alg" }],
        },
        {
          ruleId: "r-dest-period",
          dimension: "periodo",
          verdict: "no_se_puede_comprobar",
          reason: "period_not_defined",
          courses: [],
        },
        {
          ruleId: "r-offer-lang",
          dimension: "idioma",
          verdict: "no_se_puede_comprobar",
          reason: "missing_data",
          courses: [],
        },
      ]);

      // Destination without guides keeps aggregate rules and does not attach missing_data to cumple.
      const withoutCourses =
        explorerView(
          input({
            screening: [
              item("ng", "Universidad Sin Guías", "DE", {
                screeningStatus: "sin_guias",
                period: {
                  status: "desconocido",
                  reason: "missing_data",
                  citations: [
                    ruleCitation("r-p", {
                      verdict: "no_se_puede_comprobar",
                      reason: "missing_data",
                    }),
                  ],
                },
                language: {
                  status: "compatible",
                  reason: "missing_data",
                  citations: [
                    ruleCitation("r-l", {
                      type: "language",
                      verdict: "cumple",
                      sourceQuote: "Idioma admitido en oferta.",
                    }),
                  ],
                },
                courses: [],
              }),
            ],
            query: parseExplorerQuery({ destino: "ng" }),
          }),
        ).detail?.rules ?? [];

      expect(withoutCourses).toMatchObject([
        {
          ruleId: "r-p",
          dimension: "periodo",
          verdict: "no_se_puede_comprobar",
          reason: "missing_data",
          courses: [],
        },
        {
          ruleId: "r-l",
          dimension: "idioma",
          verdict: "cumple",
          reason: null,
          courses: [],
        },
      ]);
    });

    it("handles empty citations and incomplete course or citation fields without inventing rules", () => {
      const noCitations =
        explorerView(
          input({
            screening: [
              item("nc", "Universidad Sin Normas", "DE", {
                screeningStatus: "sin_normas_verificables",
                period: {
                  status: "no_se_puede_comprobar",
                  reason: "no_applicable_sourced_rule",
                  citations: [],
                },
                language: {
                  status: "no_se_puede_comprobar",
                  reason: "no_applicable_sourced_rule",
                  citations: [],
                },
                courses: [
                  screenedCourse("c1", {
                    period: {
                      status: "no_se_puede_comprobar",
                      reason: "no_applicable_sourced_rule",
                      citations: [],
                    },
                    language: {
                      status: "no_se_puede_comprobar",
                      reason: "no_applicable_sourced_rule",
                      citations: [],
                    },
                  }),
                ],
              }),
            ],
            query: parseExplorerQuery({ destino: "nc" }),
          }),
        ).detail?.rules ?? [];

      expect(noCitations).toEqual([]);

      const incompleteA = screenedCourse("inc-a", {
        courseId: "c-inc-a",
        editionId: "   ",
        code: "  ",
        title: "  Redes Avanzadas ",
        academicYear: "  ",
        status: "excluida_por_norma",
        period: {
          status: "no_compatible",
          citations: [
            ruleCitation(" r-inc ", {
              verdict: "no_cumple",
              reason: "   ",
              sourceUrl: "   ",
              sourceQuote: "   ",
            }),
          ],
        },
      });
      const incompleteB = screenedCourse("inc-b", {
        courseId: "c-inc-b",
        editionId: "",
        code: "INF900",
        title: "",
        academicYear: "2026-27",
        status: "excluida_por_norma",
        period: {
          status: "no_compatible",
          citations: [
            ruleCitation("r-inc", {
              verdict: "no_cumple",
              sourceUrl: "",
              sourceQuote: "",
            }),
          ],
        },
      });

      const incompleteRules =
        explorerView(
          input({
            screening: [
              item("inc", "Universidad Datos Incompletos", "DE", {
                courses: [incompleteA, incompleteB],
              }),
            ],
            query: parseExplorerQuery({ destino: "inc" }),
          }),
        ).detail?.rules ?? [];

      expect(incompleteRules).toMatchObject([
        {
          ruleId: "r-inc",
          dimension: "periodo",
          verdict: "no_cumple",
          reason: null,
          sourceUrl: "",
          sourceQuote: "",
          courses: [
            {
              courseId: "c-inc-b",
              editionId: "",
              code: "INF900",
              title: "",
              academicYear: "2026-27",
            },
            {
              courseId: "c-inc-a",
              editionId: "",
              code: "",
              title: "Redes Avanzadas",
              academicYear: null,
            },
          ],
        },
      ]);
    });

    it("formats rule course labels and keys safely when fields are missing", () => {
      expect(
        formatRuleCourse(
          {
            courseId: "c1",
            editionId: "ed1",
            code: "INF101",
            title: "Algoritmos",
            academicYear: "2026-27",
          },
          "Asignatura sin título",
        ),
      ).toBe("INF101 · Algoritmos (2026/27)");
      expect(
        formatRuleCourse(
          {
            courseId: "c2",
            editionId: "",
            code: "",
            title: "Redes Avanzadas",
            academicYear: null,
          },
          "Asignatura sin título",
        ),
      ).toBe("Redes Avanzadas");
      expect(
        formatRuleCourse(
          {
            courseId: "c3",
            editionId: "",
            code: "INF900",
            title: "",
            academicYear: "2026-27",
          },
          "Asignatura sin título",
        ),
      ).toBe("INF900 (2026/27)");
      expect(
        formatRuleCourse(
          {
            courseId: "",
            editionId: "",
            code: "",
            title: "",
            academicYear: null,
          },
          "Asignatura sin título",
        ),
      ).toBe("Asignatura sin título");

      expect(
        ruleCourseKey({
          courseId: "",
          editionId: "",
          code: "INF101",
          title: "Algoritmos",
          academicYear: "2026-27",
        }),
      ).not.toBe(
        ruleCourseKey({
          courseId: "",
          editionId: "",
          code: "INF202",
          title: "Redes",
          academicYear: "2026-27",
        }),
      );
    });
  });

  describe("the offer behind a destination (#281)", () => {
    const a = offer({
      offerId: "A",
      callId: "CA",
      languages: ["Francés"],
      languageRequirement: "B1",
      months: "5",
      places: 1,
    });
    const b = offer({
      offerId: "B",
      callId: "CB",
      months: "10",
      places: 3,
      callTitle: "Convocatoria B",
      applicationClosesAt: "2026-12-20",
      callSourceQuote: "Solicitudes hasta el 20 de diciembre.",
      callDeadlines: [
        {
          key: "subsanacion",
          label: "Subsanación",
          startsAt: null,
          endsAt: "2026-12-22",
          sourceQuote: "Subsanación hasta el 22 de diciembre.",
          sourceUrl: "https://example.test/sub",
        },
      ],
    });
    function detail(offers: (typeof a)[], offerId?: string) {
      return explorerView(
        input({
          screening: [item("dr", "Destino", "DE", { offers, totalPlaces: 4 })],
          query: parseExplorerQuery({ destino: "dr" }),
          interests: offerId
            ? [
                {
                  id: "i",
                  destinationInstitutionId: "dr",
                  offerId,
                  priority: 1,
                  notes: "Nota",
                },
              ]
            : [],
        }),
      ).detail;
    }

    it("keeps the saved conditions and both sourced deadlines in either order", () => {
      for (const offers of [
        [a, b],
        [b, a],
      ]) {
        const row = detail(offers, "B");
        expect(row).toMatchObject({
          offerId: "B",
          months: "10",
          languages: ["Inglés"],
          languageRequirement: "B2",
          places: 3,
        });
        expect(row?.deadlines).toMatchObject([
          {
            endsAt: "2026-12-20",
            sourceQuote: b.callSourceQuote,
            sourceUrl: b.callSourceUrl,
          },
          {
            endsAt: "2026-12-22",
            sourceQuote: b.callDeadlines[0]?.sourceQuote,
            sourceUrl: "https://example.test/sub",
          },
        ]);
      }
    });

    it("never fills a missing value from another offer or picks the first by position", () => {
      expect(
        detail(
          [a, { ...b, months: null, languages: [], languageRequirement: null }],
          "B",
        ),
      ).toMatchObject({
        months: null,
        languages: [],
        languageRequirement: null,
        // The language of the offer is not that of the guides: not known.
        english: null,
      });
      expect(detail([b, a], "A")?.english).toBeNull();
      for (const offers of [
        [a, b],
        [b, a],
      ]) {
        expect(detail(offers)).toMatchObject({
          offerId: null,
          months: null,
          languages: [],
          languageRequirement: null,
          places: 4,
        });
      }
      expect(detail([a])?.offerId).toBe("A");
    });

    it.each(["solicitud", "application"])(
      "keeps the explicit evidence for %s without merging an unrelated milestone on the same day",
      (key) => {
        const explicit = {
          key,
          label: "Solicitud",
          startsAt: null,
          endsAt: b.applicationClosesAt,
          sourceUrl: "https://example.test/app",
          sourceQuote: "Plazo de solicitud hasta el 20.",
        };
        const other = {
          ...explicit,
          key: "sub",
          label: "Subsanación",
          sourceQuote: "Subsanación hasta el 20.",
        };
        const deadlines = detail([
          { ...b, callDeadlines: [explicit, other, explicit] },
        ])?.deadlines;
        expect(deadlines?.map((d) => d.sourceQuote)).toEqual([
          explicit.sourceQuote,
          other.sourceQuote,
        ]);
        expect(
          detail([{ ...b, callDeadlines: [other] }])?.deadlines.map(
            (d) => d.sourceQuote,
          ),
        ).toEqual([b.callSourceQuote, other.sourceQuote]);
      },
    );

    it.each(["solicitud", "application"])(
      "keeps all distinct %s citations with unique keys on conflict and counts an identical window once (#362)",
      (key) => {
        const windowed = {
          ...b,
          applicationOpensAt: "2026-12-01",
          applicationClosesAt: "2026-12-20",
        };
        const matching = {
          key,
          label: "Solicitud",
          startsAt: "2026-12-01",
          endsAt: "2026-12-20",
          sourceUrl: "https://example.test/portal-solicitud",
          sourceQuote: "Portal: solicitud del 1 al 20 de diciembre.",
        };
        const conflicting = {
          key,
          label: "Solicitud",
          startsAt: null,
          endsAt: "2026-12-22",
          sourceUrl: "https://example.test/aviso-ampliacion",
          sourceQuote: "Aviso: cierre el 22 de diciembre.",
        };
        const sub = {
          ...matching,
          key: "subsanacion",
          label: "Subsanación",
          sourceQuote: "Subsanación del 1 al 20 de diciembre.",
        };
        const disputed =
          detail([
            {
              ...windowed,
              callDeadlines: [matching, matching, conflicting, sub],
            },
          ])?.deadlines ?? [];
        expect(new Set(disputed.map((d) => d.key)).size).toBe(disputed.length);
        expect(
          disputed.map((d) => ({
            sourceUrl: d.sourceUrl,
            sourceQuote: d.sourceQuote,
            conflict: d.conflict,
            endsAt: d.endsAt,
          })),
        ).toEqual([
          {
            sourceUrl: windowed.callSourceUrl,
            sourceQuote: windowed.callSourceQuote,
            conflict: true,
            endsAt: "2026-12-20",
          },
          {
            sourceUrl: matching.sourceUrl,
            sourceQuote: matching.sourceQuote,
            conflict: true,
            endsAt: "2026-12-20",
          },
          {
            sourceUrl: conflicting.sourceUrl,
            sourceQuote: conflicting.sourceQuote,
            conflict: true,
            endsAt: "2026-12-22",
          },
          {
            sourceUrl: sub.sourceUrl,
            sourceQuote: sub.sourceQuote,
            conflict: false,
            endsAt: "2026-12-20",
          },
        ]);

        const identical = {
          key,
          label: "Solicitud",
          startsAt: "2026-12-01",
          endsAt: "2026-12-20",
          sourceUrl: windowed.callSourceUrl,
          sourceQuote: windowed.callSourceQuote,
        };
        expect(
          detail([{ ...windowed, callDeadlines: [identical] }])?.deadlines.map(
            (d) => [d.sourceUrl, d.sourceQuote, d.conflict],
          ),
        ).toEqual([[windowed.callSourceUrl, windowed.callSourceQuote, false]]);

        // When an explicit milestone matches the call window alongside another
        // explicit milestone with the same interval, keep both in their order.
        for (const ordered of [
          [identical, matching],
          [matching, identical],
        ]) {
          const corroborated =
            detail([{ ...windowed, callDeadlines: ordered }])?.deadlines ?? [];
          expect(new Set(corroborated.map((d) => d.key)).size).toBe(2);
          expect(
            corroborated.map((d) => [d.sourceUrl, d.sourceQuote, d.conflict]),
          ).toEqual(ordered.map((d) => [d.sourceUrl, d.sourceQuote, false]));
        }
      },
    );

    it("keeps independent windows and their sources when only the institution is known", () => {
      const c = {
        ...b,
        offerId: "C",
        callId: "CC",
        callTitle: "Convocatoria C",
        callDeadlines: [],
        callSourceUrl: "https://example.test/c",
      };
      const row = detail([c, { ...b, callDeadlines: [] }]);
      expect(row?.deadlines.map((d) => [d.callTitle, d.sourceUrl])).toEqual([
        [c.callTitle, c.callSourceUrl],
        [b.callTitle, b.callSourceUrl],
      ]);
      expect(
        detail([
          { ...c, applicationOpensAt: "2026-12-01", applicationClosesAt: null },
        ])?.deadlines,
      ).toMatchObject([{ startsAt: "2026-12-01", endsAt: null }]);
    });

    it("keeps an old interest without presenting another offer as the saved one", () => {
      expect(detail([a], "B")).toMatchObject({
        inStudy: true,
        notes: "Nota",
        priority: 1,
        months: null,
        languages: [],
        languageRequirement: null,
        deadlines: [],
        missingOffer: true,
      });
    });
  });

  it("names countries and months for people", () => {
    const view = explorerView(
      input({
        screening: [
          item("br", "Brno", "CZ", {
            offers: [offer({ offerId: "of-br", months: "5.00" })],
          }),
        ],
      }),
    );
    expect(view.rows[0]).toMatchObject({ country: "Chequia", months: "5" });
    // A search by the country's name finds it although the data has a code.
    expect(
      explorerView(
        input({
          screening: [item("br", "Brno", "CZ")],
          query: parseExplorerQuery({ q: "chequia" }),
        }),
      ).rows.map((r) => r.id),
    ).toEqual(["br"]);
  });

  it("builds URLs that keep the rest of the query", () => {
    const query = parseExplorerQuery({ q: "ital", filtro: "ingles" });
    expect(
      explorerHref("/estudiante/comparar", query, {
        filters: ["ingles", "guias"],
      }),
    ).toBe("/estudiante/comparar?q=ital&filtro=ingles%2Cguias");
    expect(explorerHref("/estudiante/comparar", parseExplorerQuery({}))).toBe(
      "/estudiante/comparar",
    );
  });

  it("distinguishes empty offer, empty study list, and unmatched search/filters (#223)", () => {
    const noOffer = explorerView(
      input({
        screening: [],
        interests: [],
        extraInstitutions: [],
        analyses: [],
        totals: new Map(),
      }),
    );
    expect(noOffer.offered).toBe(0);
    expect(noOffer.totalCount).toBe(0);
    expect(noOffer.studyCount).toBe(0);
    expect(noOffer.emptyKind).toBe("sin_oferta");

    const noStudy = explorerView(
      input({
        interests: [],
        extraInstitutions: [],
        query: parseExplorerQuery({ filtro: "estudio" }),
      }),
    );
    expect(noStudy.studyCount).toBe(0);
    expect(noStudy.emptyKind).toBe("sin_estudio");

    const noMatch = explorerView(
      input({
        query: parseExplorerQuery({ q: "inexistente" }),
      }),
    );
    expect(noMatch.studyCount).toBe(2);
    expect(noMatch.emptyKind).toBe("sin_coincidencias");

    const withRows = explorerView(input());
    expect(withRows.totalCount).toBe(4);
    expect(withRows.studyCount).toBe(2);
    expect(withRows.emptyKind).toBeNull();
  });

  it("keeps full screening and direct analysis data even when a destination is not saved (#223)", () => {
    const view = explorerView(
      input({
        interests: [],
        extraInstitutions: [],
        analyses: [],
        totals: new Map(),
      }),
    );
    const bo = view.rows.find((r) => r.id === "bo");
    expect(bo).toMatchObject({
      inStudy: false,
      interestId: null,
      status: "disponible",
      analysis: { kind: "sin_analisis", reason: "sin_registro" },
      places: 2,
    });
  });

  describe("analysis coverage and unanalyzed reasons (M7-01, #415)", () => {
    const double = item("u1", "Doble oferta", "DE", {
      offers: [
        offer({ offerId: "of-1" }),
        offer({
          offerId: "of-2",
          months: "10",
          languages: ["Francés"],
          places: 1,
        }),
      ],
      totalPlaces: 3,
    });
    it("keeps what the student saved apart from the offer it shows", () => {
      const rowOf = (offers: string[], offerId: string | null) =>
        explorerView(
          input({
            screening: [
              item("u1", "Uno", "Italia", {
                offers: offers.map((id) => offer({ offerId: id })),
              }),
            ],
            interests: [favorite("u1", offerId)],
            extraInstitutions: [],
          }),
        ).rows[0];
      // The only offer is shown, but the student never chose it.
      expect(rowOf(["of-b"], null)).toMatchObject({
        offerId: "of-b",
        savedOfferId: null,
      });
      // The saved one is gone: another is never put in its place.
      expect(rowOf(["of-b"], "of-a")).toMatchObject({
        offerId: null,
        savedOfferId: "of-a",
      });
    });

    const favorite = (id: string, offerId: string | null = null) => ({
      id: `i-${id}`,
      destinationInstitutionId: id,
      offerId,
      priority: null,
      notes: null,
    });
    const outside = ["ext-ok", "ext-partial"];
    const external = {
      interests: outside.map((id) => favorite(id)),
      extraInstitutions: outside.map((id) => ({
        id,
        code: id,
        name: id,
        country: "PL",
      })),
      analyses: [
        analysis("out1", "ext-ok"),
        analysis("out2", "ext-partial", { isPartial: true }),
      ],
    };
    it("counts complete and partial results once per offered university, independently of totals and filters", () => {
      const baseInput = input({
        ...external,
        screening: [
          double,
          ...Array.from({ length: 9 }, (_, i) =>
            item(`u${i + 2}`, `Destino ${i + 2}`, "DE"),
          ),
        ],
        analyses: [
          analysis("a1", "u1"),
          analysis("a2", "u2"),
          analysis("a3", "u3", {
            blocks: [{ status: "condicional", originCreditsTotal: "6" }],
          }),
          analysis("a4", "u4", {
            isPartial: true,
            blocks: [{ status: "sin_evaluar", originCreditsTotal: "6" }],
          }),
          analysis("a5", "u5", { status: "failed", blocks: [] }),
          analysis("a6", "u6", { status: "queued", blocks: [] }),
          analysis("a7", "u7", { status: "running", blocks: [] }),
          analysis("a8", "u8", { status: "needs_review" }),
          analysis("a9", "u9", { status: "needs_review", isPartial: true }),
          ...external.analyses,
        ],
        totals: new Map([
          ["a1", { credits: "18", system: "ECTS" }],
          ["a3", { credits: "6", system: "ECTS" }],
        ]),
      });
      const view = explorerView(baseInput);
      expect(view.offered).toBe(10);
      expect(view.analysisCoverage).toEqual({
        offered: 10,
        completed: 3,
        partial: 1,
        hasMultipleOffers: true,
      });

      // Confirm u2 (sin_comparar) and u3 (0 recommended) kept honest display kinds.
      expect(view.rows.find((r) => r.id === "u2")?.analysis.kind).toBe(
        "sin_comparar",
      );
      expect(view.rows.find((r) => r.id === "u3")?.analysis).toMatchObject({
        kind: "resultado",
        recommended: "0",
      });
      expect(view.rows.find((r) => r.id === "u1")?.offerCount).toBe(2);

      // Stable under search, filters, sorting, and selection.
      for (const query of [
        parseExplorerQuery({ q: "inexistente" }),
        parseExplorerQuery({ filtro: "estudio" }),
        parseExplorerQuery({ filtro: "analizados" }),
        parseExplorerQuery({ filtro: "ingles,guias", orden: "plazas" }),
        parseExplorerQuery({ destino: "u10" }),
      ]) {
        expect(explorerView({ ...baseInput, query }).analysisCoverage).toEqual({
          offered: 10,
          completed: 3,
          partial: 1,
          hasMultipleOffers: true,
        });
      }

      // Filter «analizados» preserves attempts (failed, queued, running, needs_review, partial, completed).
      const analyzedIds = explorerView({
        ...baseInput,
        query: parseExplorerQuery({ filtro: "analizados" }),
      }).rows.map((r) => r.id);
      expect(new Set(analyzedIds)).toEqual(
        new Set([
          "u1",
          "u2",
          "u3",
          "u4",
          "u5",
          "u6",
          "u7",
          "u8",
          "u9",
          "ext-ok",
          "ext-partial",
        ]),
      );
      expect(analyzedIds).not.toContain("u10");
    });

    it.each([
      ["failed", false, 0, 0],
      ["running", false, 0, 0],
      ["needs_review", false, 0, 0],
      ["completed", true, 0, 1],
      ["completed", false, 1, 0],
    ] as const)(
      "uses the latest attempt (%s, partial %s) in either order",
      (status, isPartial, completed, partial) => {
        const old = analysis("old", "u1", {
          status: status === "completed" ? "failed" : "completed",
          createdAt: new Date("2026-12-01T10:00:00Z"),
        });
        const current = analysis("new", "u1", { status, isPartial });
        for (const analyses of [
          [old, current],
          [current, old],
        ]) {
          const view = explorerView(input({ screening: [double], analyses }));
          expect(view.analysisCoverage).toEqual({
            offered: 1,
            completed,
            partial,
            hasMultipleOffers: true,
          });
        }
      },
    );

    it("retains institutional scope after saving one of two offers", () => {
      const view = explorerView(
        input({
          screening: [double],
          interests: [favorite("u1", "of-2")],
          extraInstitutions: [],
          analyses: [],
          query: parseExplorerQuery({ destino: "u1" }),
        }),
      );
      expect(view.analysisCoverage).toEqual({
        offered: 1,
        completed: 0,
        partial: 0,
        hasMultipleOffers: true,
      });
      expect(view.detail).toMatchObject({ offerId: "of-2", offerCount: 2 });
      expect(view.detail?.offers).toHaveLength(1);
    });

    it("excludes favorites without an offer and explains missing analysis", () => {
      const view = explorerView(input({ ...external, screening: [] }));
      expect(view.offered).toBe(0);
      expect(view.analysisCoverage).toEqual({
        offered: 0,
        completed: 0,
        partial: 0,
        hasMultipleOffers: false,
      });
      const statuses = [
        "sin_guias",
        "sin_candidatas_por_norma",
        "disponible",
        "con_datos_por_confirmar",
        "sin_normas_verificables",
      ] as const;
      const reasons = explorerView(
        input({
          ...external,
          analyses: [],
          screening: statuses.map((screeningStatus) =>
            item(screeningStatus, screeningStatus, "FR", { screeningStatus }),
          ),
        }),
      );
      for (const id of [...statuses, ...outside]) {
        const reason = outside.includes(id)
          ? "sin_oferta"
          : id === "sin_guias" || id === "sin_candidatas_por_norma"
            ? id
            : "sin_registro";
        expect(reasons.rows.find((r) => r.id === id)?.analysis).toEqual({
          kind: "sin_analisis",
          reason,
        });
      }
    });

    it("renders coverage summary, institutional scope without inferring campus, honest filter label, and unanalyzed reasons via i18n", async () => {
      const singleOfferHtml = renderToStaticMarkup(
        await AnalysisCoverageSummary({
          coverage: {
            offered: 4,
            completed: 1,
            partial: 2,
            hasMultipleOffers: false,
          },
        }),
      );
      expect(singleOfferHtml).toContain("1 con análisis completo");
      expect(singleOfferHtml).toContain("2 con análisis parcial");
      expect(singleOfferHtml).toContain("4 destinos ofertados");
      expect(singleOfferHtml).not.toContain("varias ofertas");
      expect(singleOfferHtml.toLowerCase()).not.toContain("campus");

      const multiOfferHtml = renderToStaticMarkup(
        await AnalysisCoverageSummary({
          coverage: {
            offered: 2,
            completed: 1,
            partial: 0,
            hasMultipleOffers: true,
          },
        }),
      );
      expect(multiOfferHtml).toContain("1 con análisis completo");
      expect(multiOfferHtml).toContain("0 con análisis parcial");
      expect(multiOfferHtml).toContain("2 destinos ofertados");
      expect(multiOfferHtml).toContain("universidad de destino");
      expect(multiOfferHtml.toLowerCase()).not.toContain("campus");

      const emptyHtml = renderToStaticMarkup(
        await AnalysisCoverageSummary({
          coverage: {
            offered: 0,
            completed: 0,
            partial: 0,
            hasMultipleOffers: false,
          },
        }),
      );
      expect(emptyHtml).toBe("");

      for (const offerId of [null, "of-2"]) {
        const { detail } = explorerView(
          input({
            screening: [double],
            interests: [favorite("u1", offerId)],
            extraInstitutions: [],
            query: parseExplorerQuery({ destino: "u1" }),
          }),
        );
        if (!detail) throw new Error("Missing offer detail");
        const html = renderToStaticMarkup(
          await DetailScopeNotes({ row: detail }),
        );
        expect(html).toContain("universidad de destino");
        expect(html.toLowerCase()).not.toContain("campus");
        if (!offerId)
          expect(html).toContain("Cada oferta tiene sus propias condiciones");
      }
      expect(
        renderToStaticMarkup(
          await DetailScopeNotes({
            row: { missingOffer: false, offerCount: 1, offers: [] },
          }),
        ),
      ).toBe("");

      // Unanalyzed reasons in detail panel: factual known state, no invented causality.
      const reasons = [
        ["sin_guias", "no tiene guías publicadas"],
        [
          "sin_candidatas_por_norma",
          "ninguna asignatura publicada queda como candidata",
        ],
        ["sin_oferta", "no hay oferta publicada para tu titulación"],
        ["sin_registro", "ningún análisis registrado para este destino"],
      ] as const;

      for (const [reason, expectedText] of reasons) {
        const html = renderToStaticMarkup(
          await DetailAnalysisValue({
            analysis: { kind: "sin_analisis", reason },
          }),
        );
        expect(html).toContain("Sin analizar");
        expect(html).toContain(expectedText);
      }

      const completedHtml = renderToStaticMarkup(
        await DetailAnalysisValue({
          analysis: {
            kind: "resultado",
            recommended: "12",
            open: "0",
            total: "30",
            system: "ECTS",
            href: "/estudiante/analisis/a-1",
          },
        }),
      );
      expect(completedHtml).toContain("12 de 30 ECTS");
      expect(completedHtml).not.toContain("No consta ningún análisis");

      // Honest filter label for «analizados» (which includes attempts).
      const t = createTranslator({
        locale: "es",
        messages: es,
        namespace: "StudentExplorer",
      });
      expect(t("filter", { value: "analizados" })).toBe(
        "Con análisis o intento",
      );
    });
  });

  describe("offer centre and distinct sources (M7-01, #415)", () => {
    const sourcedOffer = (
      tag: string,
      over: Partial<DestinationScreeningItem["offers"][number]> = {},
    ) =>
      offer({
        offerId: `offer-internal-${tag}`,
        callId: `call-internal-${tag}`,
        agreementId: `agr-internal-${tag}`,
        programmeId: `prog-internal-${tag}`,
        destinationCentreId: `centre-internal-${tag}`,
        callTitle: `Convocatoria ${tag} 2026/27`,
        sourceUrl: `https://origen.example.test/ofertas/${tag}`,
        sourceQuote: `Oferta ${tag}: plazas publicadas.`,
        agreementSourceUrl: `https://origen.example.test/convenios/${tag}`,
        agreementSourceQuote: `Convenio ${tag} vigente.`,
        callSourceUrl: `https://origen.example.test/convocatorias/${tag}`,
        callSourceQuote: `Convocatoria ${tag} publicada para 2026/27.`,
        ...over,
      });

    const offerAlpha = sourcedOffer("alfa", {
      places: 2,
      months: "5",
      languages: ["Inglés"],
      languageRequirement: "B2",
      destinationCentreName: "  Facultad de Informática  ",
      agreementSourceQuote:
        "Convenio alfa suscrito con la Facultad de Informática.",
    });
    const offerBeta = sourcedOffer("beta", {
      places: 3,
      months: "10",
      languages: ["Francés"],
      languageRequirement: "B1",
      destinationCentreName: "Escuela de Ingeniería",
      agreementSourceQuote:
        "Convenio beta suscrito con la Escuela de Ingeniería.",
    });

    const viewFor = (
      offers: DestinationScreeningItem["offers"],
      savedOfferId?: string,
    ) =>
      explorerView(
        input({
          screening: [
            item("uni-multi", "Universidad Ficticia Doble", "DE", {
              offers,
              totalPlaces: offers.reduce((acc, o) => acc + o.places, 0),
            }),
          ],
          interests: savedOfferId
            ? [
                {
                  id: "int-1",
                  destinationInstitutionId: "uni-multi",
                  offerId: savedOfferId,
                  priority: 1,
                  notes: null,
                },
              ]
            : [],
          extraInstitutions: [],
          analyses: [],
          totals: new Map(),
          query: parseExplorerQuery({ destino: "uni-multi" }),
        }),
      );

    it("keeps destination centre and offer/agreement/call sources strictly scoped to each offer in either order", () => {
      for (const offers of [
        [offerAlpha, offerBeta],
        [offerBeta, offerAlpha],
      ]) {
        const view = viewFor(offers);
        expect(view.analysisCoverage).toEqual({
          offered: 1,
          completed: 0,
          partial: 0,
          hasMultipleOffers: true,
        });
        expect(view.detail?.offerCount).toBe(2);
        expect(view.detail?.offers).toEqual(
          offers.map((o) => ({
            offerId: o.offerId,
            programme: o.programmeName,
            call: o.callTitle,
            academicYear: o.academicYear,
            places: o.places,
            destinationCentreName: o.destinationCentreName?.trim() || null,
            sourceUrl: o.sourceUrl,
            sourceQuote: o.sourceQuote,
            agreementSourceUrl: o.agreementSourceUrl,
            agreementSourceQuote: o.agreementSourceQuote,
            callSourceUrl: o.callSourceUrl,
            callSourceQuote: o.callSourceQuote,
            months: o.months,
            languages: o.languages,
            languageRequirement: o.languageRequirement,
          })),
        );
        // Internal identifiers other than offerId (React key) are not exposed on ExplorerOffer.
        for (const mapped of view.detail?.offers ?? []) {
          expect(mapped).not.toHaveProperty("destinationCentreId");
          expect(mapped).not.toHaveProperty("agreementId");
          expect(mapped).not.toHaveProperty("callId");
          expect(mapped).not.toHaveProperty("programmeId");
        }
      }
    });

    it("keeps only the saved offer's centre and sources when bookmarked, and falls back to all isolated offers if stale", () => {
      for (const offers of [
        [offerAlpha, offerBeta],
        [offerBeta, offerAlpha],
      ]) {
        const savedView = viewFor(offers, "offer-internal-beta");
        expect(savedView.detail).toMatchObject({
          offerId: "offer-internal-beta",
          offerCount: 2,
          missingOffer: false,
        });
        expect(savedView.detail?.offers).toHaveLength(1);
        expect(savedView.detail?.offers[0]).toMatchObject({
          offerId: "offer-internal-beta",
          destinationCentreName: "Escuela de Ingeniería",
          sourceQuote: offerBeta.sourceQuote,
          agreementSourceQuote: offerBeta.agreementSourceQuote,
          callSourceQuote: offerBeta.callSourceQuote,
        });
      }

      const staleView = viewFor([offerAlpha, offerBeta], "offer-expired");
      expect(staleView.detail?.missingOffer).toBe(true);
      expect(staleView.detail?.offerId).toBeNull();
      expect(
        staleView.detail?.offers.map((o) => o.destinationCentreName),
      ).toEqual(["Facultad de Informática", "Escuela de Ingeniería"]);
    });

    it("omits destinationCentreName when agreement quote is empty or blank and never borrows missing data from sibling offers", () => {
      const centreWithoutQuote = sourcedOffer("sin-cita", {
        destinationCentreName: "Facultad Sin Cita",
        agreementSourceQuote: "",
      });
      const centreBlankQuote = sourcedOffer("cita-blanca", {
        destinationCentreName: "Escuela Cita Blanca",
        agreementSourceQuote: "   ",
      });
      const noCentreWithAgreement = sourcedOffer("marco", {
        destinationCentreId: null,
        destinationCentreName: null,
        sourceUrl: "  ",
        sourceQuote: "  ",
        agreementSourceQuote:
          "Convenio marco institucional sin centro asignado.",
        callSourceUrl: "  ",
        callSourceQuote: "  ",
      });
      const blankAll = sourcedOffer("vacia", {
        destinationCentreId: null,
        destinationCentreName: "   ",
        sourceUrl: "",
        sourceQuote: "",
        agreementSourceUrl: "   ",
        agreementSourceQuote: "   ",
        callSourceUrl: "",
        callSourceQuote: "",
      });

      const view = viewFor([
        offerAlpha,
        centreWithoutQuote,
        centreBlankQuote,
        noCentreWithAgreement,
        blankAll,
      ]);

      expect(view.detail?.offers).toMatchObject([
        {
          offerId: offerAlpha.offerId,
          destinationCentreName: "Facultad de Informática",
        },
        {
          offerId: centreWithoutQuote.offerId,
          destinationCentreName: null,
          agreementSourceUrl: centreWithoutQuote.agreementSourceUrl,
          agreementSourceQuote: "",
        },
        {
          offerId: centreBlankQuote.offerId,
          destinationCentreName: null,
          agreementSourceUrl: centreBlankQuote.agreementSourceUrl,
          agreementSourceQuote: "",
        },
        {
          offerId: noCentreWithAgreement.offerId,
          destinationCentreName: null,
          sourceUrl: "",
          sourceQuote: "",
          agreementSourceUrl: noCentreWithAgreement.agreementSourceUrl,
          agreementSourceQuote:
            "Convenio marco institucional sin centro asignado.",
          callSourceUrl: "",
          callSourceQuote: "",
        },
        {
          offerId: blankAll.offerId,
          destinationCentreName: null,
          sourceUrl: "",
          sourceQuote: "",
          agreementSourceUrl: "",
          agreementSourceQuote: "",
          callSourceUrl: "",
          callSourceQuote: "",
        },
      ]);
    });
  });
});

describe("the table as an answer (M6-25)", () => {
  const block = (status: string, originCreditsTotal: string) => ({
    status,
    originCreditsTotal,
  });
  const three = (over: Partial<ExplorerInput> = {}) =>
    explorerView(
      input({
        screening: ["a", "b", "c"].map((id) =>
          item(id, id.toUpperCase(), "Italia", { totalPlaces: 1 }),
        ),
        interests: [],
        extraInstitutions: [],
        analyses: [
          analysis("a-a", "a", { blocks: [block("recomendada", "6")] }),
          analysis("a-b", "b", {
            blocks: [block("recomendada", "6"), block("condicional", "4.5")],
          }),
        ],
        totals: new Map(
          ["a-a", "a-b"].map((id) => [id, { credits: "30", system: "ECTS" }]),
        ),
        ...over,
      }),
    );
  const ids = (params: Parameters<typeof parseExplorerQuery>[0]) =>
    three({
      query: parseExplorerQuery(params),
      fitOf: (id, course) =>
        course !== "net"
          ? undefined
          : id === "a"
            ? "sin_cubrir"
            : id === "b"
              ? "condicional"
              : "sin_analisis",
    }).rows.map((r) => r.id);

  it("orders by any column both ways, with what is unknown always last", () => {
    expect(ids({})).toEqual(["b", "a", "c"]);
    expect(ids({ sentido: "inverso" })).toEqual(["a", "b", "c"]);
    expect(ids({ orden: "nombre", sentido: "inverso" })).toEqual([
      "c",
      "b",
      "a",
    ]);
    expect(ids({ orden: "asignatura:net" })).toEqual(["b", "a", "c"]);
    expect(ids({ orden: "asignatura:net", sentido: "inverso" })).toEqual([
      "a",
      "b",
      "c",
    ]);
    // A course that is not there orders nothing.
    expect(ids({ orden: "asignatura:zzz" })).toEqual(["a", "b", "c"]);
  });

  it("lets conditional credits break ties and never beat a recommended one", () => {
    const order = (first: string, second: string) =>
      three({
        analyses: [
          analysis("a-a", "a", {
            blocks: [block("recomendada", first), block("condicional", "30")],
          }),
          analysis("a-b", "b", { blocks: [block("recomendada", second)] }),
        ],
        totals: new Map(
          ["a-a", "a-b"].map((id) => [id, { credits: "60", system: "ECTS" }]),
        ),
      }).rows.map((r) => r.id);
    expect(order("6", "6.01")).toEqual(["b", "a", "c"]);
    expect(order("6", "6")).toEqual(["a", "b", "c"]);
  });

  it("forgets the courses that are no longer chosen", () => {
    const query = parseExplorerQuery({
      orden: "asignatura:old",
      sentido: "inverso",
      imprescindibles: "old,net",
    });
    expect(forChosenCourses(query, (id) => id === "net")).toMatchObject({
      sort: "recomendados",
      reversed: false,
      must: ["net"],
    });
    expect(forChosenCourses(query, () => true)).toEqual(query);
  });

  it("turns a column round only when it is already the order", () => {
    const query = parseExplorerQuery({ orden: "plazas" });
    expect(sortHref("/x", query, "plazas")).toBe(
      "/x?orden=plazas&sentido=inverso",
    );
    expect(sortHref("/x", { ...query, reversed: true }, "plazas")).toBe(
      "/x?orden=plazas",
    );
    expect(sortHref("/x", { ...query, reversed: true }, "nombre")).toBe(
      "/x?orden=nombre",
    );
  });

  it("leaves out for an indispensable course only what was read without a candidate", () => {
    const query = parseExplorerQuery({ imprescindibles: "net" });
    const view = three({
      query,
      fitOf: (id) => (id === "a" ? "sin_cubrir" : "sin_analisis"),
    });
    expect(view.rows.map((r) => r.id)).toEqual(["b", "c"]);
    expect(view.outside).toMatchObject([
      { id: "a", reasons: ["sin_asignatura"] },
    ]);
    // Its way in does not hide it again.
    expect(view.outside[0]?.href).toBe("/estudiante/comparar?destino=a");
    expect(mustHref("/x", query, "net")).toBe("/x");
    expect(mustHref("/x", query, "os")).toBe("/x?imprescindibles=net%2Cos");
  });

  it("names the destination with most credits, never one of several that tie", () => {
    expect(explorerAnswer(three().rows)).toEqual({
      withCredits: 2,
      results: 2,
      best: null,
    });
    const alone = three({
      totals: new Map([["a-a", { credits: "30", system: "ECTS" }]]),
    });
    expect(explorerAnswer(alone.rows)).toEqual({
      withCredits: 1,
      results: 1,
      best: { name: "A", recommended: "6", total: "30", system: "ECTS" },
    });
    expect(explorerAnswer(three({ totals: new Map() }).rows)).toEqual({
      withCredits: 0,
      results: 0,
      best: null,
    });
  });
});

describe("comparisonVerdict (M6-20)", () => {
  const row = (name: string, recommended: string, total = "30") => ({
    name,
    analysis: {
      kind: "resultado" as const,
      recommended,
      open: "0",
      total,
      system: "ECTS",
      href: "",
    },
  });

  it("never announces a lead of zero credits", () => {
    expect(
      comparisonVerdict([row("A", "6.00001"), row("B", "6")]),
    ).toMatchObject({ kind: "ventaja", name: "A", credits: "0.00001" });
    expect(comparisonVerdict([row("A", "6.0"), row("B", "6")])).toEqual({
      kind: "empate",
    });
  });

  it("subtracts exactly and compares the totals without rounding", () => {
    expect(
      comparisonVerdict([row("A", "4.2"), row("B", "4.35")]),
    ).toMatchObject({
      kind: "ventaja",
      name: "B",
      other: "A",
      credits: "0.15",
    });
    const tiny = "30.000000000000000001";
    expect(comparisonVerdict([row("A", "6"), row("B", "3", tiny)])).toEqual({
      kind: "distinta_base",
    });
    expect(comparisonVerdict([row("A", "0"), row("B", "0.0")])).toEqual({
      kind: "ninguno",
    });
  });
});

describe("explorerContextSummary (#223, D20)", () => {
  it("computes exact credits when every selected course has verified credits in one system", () => {
    expect(
      explorerContextSummary({
        degree: "Grado en Ingeniería del Software",
        period: "S1",
        languages: ["Inglés"],
        originCourseIds: ["c1", "c2", "c1"],
        originEditions: [
          { courseId: "c1", creditsValue: "6", creditsSystem: "ECTS" },
          { courseId: "c2", creditsValue: "4.5", creditsSystem: "ECTS" },
        ],
      }),
    ).toEqual({
      degree: "Grado en Ingeniería del Software",
      period: "S1",
      languages: ["Inglés"],
      courseCount: 2,
      credits: { total: "10.5", system: "ECTS" },
      missingGuides: 0,
      outsidePlan: 0,
      planUnknown: 0,
    });
  });

  it("returns empty summary without credits when selection is empty", () => {
    expect(
      explorerContextSummary({
        degree: "Grado en Ciencia e Ingeniería de Datos",
        period: "S2",
        languages: ["Inglés"],
        originCourseIds: [],
        originEditions: [],
      }),
    ).toEqual({
      degree: "Grado en Ciencia e Ingeniería de Datos",
      period: "S2",
      languages: ["Inglés"],
      courseCount: 0,
      credits: null,
      missingGuides: 0,
      outsidePlan: 0,
      planUnknown: 0,
    });
  });

  it("omits credits and reports missingGuides when an old selection lacks a published guide", () => {
    expect(
      explorerContextSummary({
        degree: "Grado en Ciencia e Ingeniería de Datos",
        period: "anual",
        languages: ["Inglés"],
        originCourseIds: ["c1", "stale-c2"],
        originEditions: [
          { courseId: "c1", creditsValue: "6", creditsSystem: "ECTS" },
        ],
      }),
    ).toEqual({
      degree: "Grado en Ciencia e Ingeniería de Datos",
      period: "anual",
      languages: ["Inglés"],
      courseCount: 2,
      credits: null,
      missingGuides: 1,
      outsidePlan: 0,
      planUnknown: 0,
    });
  });

  it("separates retained courses outside the plan from missing guides without summing a subset", () => {
    const summary = explorerContextSummary({
      degree: null,
      period: "S1",
      languages: ["Inglés"],
      originCourseIds: ["in", "out", "out", "missing"],
      originEditions: [
        { courseId: "in", creditsValue: "6", creditsSystem: "ECTS" },
      ],
      outsidePlan: new Set(["out"]),
    });
    expect(summary).toMatchObject({
      courseCount: 3,
      credits: null,
      outsidePlan: 1,
      missingGuides: 1,
    });
  });

  it("does not say what happens to a course without a known plan", () => {
    const summary = explorerContextSummary({
      degree: null,
      period: "S1",
      languages: [],
      originCourseIds: ["a", "b"],
      originEditions: [],
      outsidePlan: new Set(),
      planKnown: false,
    });
    expect(summary).toMatchObject({
      courseCount: 2,
      credits: null,
      planUnknown: 2,
      outsidePlan: 0,
      missingGuides: 0,
    });
  });

  it("omits credits when selected courses mix credit systems or lack a credit system", () => {
    expect(
      explorerContextSummary({
        degree: null,
        period: "desconocido",
        languages: ["Inglés"],
        originCourseIds: ["c1", "c2"],
        originEditions: [
          { courseId: "c1", creditsValue: "6", creditsSystem: "ECTS" },
          { courseId: "c2", creditsValue: "4", creditsSystem: "CFU" },
        ],
      }).credits,
    ).toBeNull();

    expect(
      explorerContextSummary({
        degree: null,
        period: "S1",
        languages: ["Inglés"],
        originCourseIds: ["c1"],
        originEditions: [
          { courseId: "c1", creditsValue: "6", creditsSystem: " " },
        ],
      }).credits,
    ).toBeNull();
  });
});
