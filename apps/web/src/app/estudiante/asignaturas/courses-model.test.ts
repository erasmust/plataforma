import { describe, expect, it } from "vitest";
import {
  availablePeriodFilters,
  availableYearFilters,
  creditDelta,
  filterOriginCourses,
  normalizeSearchText,
  type SelectableOriginCourse,
  safeGuideUrl,
  sameCourseSelection,
  splitHighlightSegments,
  summarizeSelectedCredits,
  type UnavailableSelectedCourse,
} from "./courses-model";

function makeCourse(
  overrides: Partial<SelectableOriginCourse> & {
    courseId: string;
    code: string;
    title: string;
  },
): SelectableOriginCourse {
  return {
    editionId: `ed-${overrides.courseId}`,
    yearOfStudy: null,
    character: null,
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: null,
    periodNormalized: "desconocido",
    languages: ["Español"],
    sourceUrl: "https://example.test/guia",
    capturedAt: "2026-10-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("origin courses search and highlighting (M6-13)", () => {
  it("normalizes accents, Polish/Nordic letters, case, and whitespace", () => {
    expect(normalizeSearchText("  Álgebra   Lineal  ")).toBe("algebra lineal");
    expect(normalizeSearchText("Programación en Łódź")).toBe(
      "programacion en lodz",
    );
  });

  it("highlights accent-insensitive matches on original text without corrupting characters", () => {
    expect(
      splitHighlightSegments("Álgebra para el análisis de datos", "algebra"),
    ).toEqual([
      { text: "Álgebra", match: true },
      { text: " para el análisis de datos", match: false },
    ]);

    expect(splitHighlightSegments("Programación Avanzada", "macion")).toEqual([
      { text: "Progra", match: false },
      { text: "mación", match: true },
      { text: " Avanzada", match: false },
    ]);

    expect(splitHighlightSegments("Redes I", "no-existe")).toEqual([
      { text: "Redes I", match: false },
    ]);
  });

  it("filters by accent-insensitive title or code alongside accredited year and period", () => {
    const courses = [
      makeCourse({
        courseId: "c1",
        code: "18401",
        title: "Álgebra Lineal",
        yearOfStudy: 1,
        periodNormalized: "S1",
      }),
      makeCourse({
        courseId: "c2",
        code: "18402",
        title: "Cálculo Numérico",
        yearOfStudy: 2,
        periodNormalized: "S2",
      }),
      makeCourse({
        courseId: "c3",
        code: "18403",
        title: "Estadística Aplicada",
        yearOfStudy: 2,
        periodNormalized: "S1",
      }),
    ];

    expect(
      filterOriginCourses(courses, {
        query: "algebra",
        year: null,
        period: null,
      }).map((c) => c.courseId),
    ).toEqual(["c1"]);

    expect(
      filterOriginCourses(courses, {
        query: "18402",
        year: null,
        period: null,
      }).map((c) => c.courseId),
    ).toEqual(["c2"]);

    expect(
      filterOriginCourses(courses, { query: "", year: 2, period: "S1" }).map(
        (c) => c.courseId,
      ),
    ).toEqual(["c3"]);
  });
});

describe("accredited dynamic filters (M6-13)", () => {
  it("hides year and period filters when data is absent or uniform across the catalog", () => {
    const withoutMetadata = [
      makeCourse({ courseId: "c1", code: "C1", title: "Uno" }),
      makeCourse({ courseId: "c2", code: "C2", title: "Dos" }),
    ];
    expect(availableYearFilters(withoutMetadata)).toEqual([]);
    expect(availablePeriodFilters(withoutMetadata)).toEqual([]);

    const allSame = [
      makeCourse({
        courseId: "c1",
        code: "C1",
        title: "Uno",
        yearOfStudy: 2,
        periodNormalized: "S1",
      }),
      makeCourse({
        courseId: "c2",
        code: "C2",
        title: "Dos",
        yearOfStudy: 2,
        periodNormalized: "S1",
      }),
    ];
    expect(availableYearFilters(allSame)).toEqual([]);
    expect(availablePeriodFilters(allSame)).toEqual([]);
  });

  it("exposes only the real accredited years and periods present when they partition the list", () => {
    const courses = [
      makeCourse({
        courseId: "c1",
        code: "C1",
        title: "Uno",
        yearOfStudy: 3,
        periodNormalized: "S2",
      }),
      makeCourse({
        courseId: "c2",
        code: "C2",
        title: "Dos",
        yearOfStudy: 1,
        periodNormalized: "S1",
      }),
      makeCourse({
        courseId: "c3",
        code: "C3",
        title: "Tres",
        yearOfStudy: null,
        periodNormalized: "desconocido",
      }),
    ];
    expect(availableYearFilters(courses)).toEqual([1, 3]);
    expect(availablePeriodFilters(courses)).toEqual(["S1", "S2"]);
  });
});

describe("exact credit aggregation and unavailable selection preservation (M6-13)", () => {
  const c1 = makeCourse({
    courseId: "c1",
    code: "C1",
    title: "Uno",
    creditsValue: "4.35",
    creditsSystem: "ECTS",
  });
  const c2 = makeCourse({
    courseId: "c2",
    code: "C2",
    title: "Dos",
    creditsValue: "1.15",
    creditsSystem: "ECTS",
  });
  const c3 = makeCourse({
    courseId: "c3",
    code: "C3",
    title: "Tres",
    creditsValue: "7.5",
    creditsSystem: "CFU",
  });

  const available = new Map([c1, c2, c3].map((c) => [c.courseId, c]));

  it("computes exact decimal total without floats when every selected course shares one system", () => {
    const summary = summarizeSelectedCredits(
      ["c1", "c2"],
      available,
      new Map(),
      [c1, c2],
    );
    expect(summary).toEqual({
      count: 2,
      unavailableCount: 0,
      missingCreditsCount: 0,
      exact: { system: "ECTS", total: "5.5" },
      breakdown: [{ system: "ECTS", total: "5.5" }],
      defaultCatalogSystem: "ECTS",
    });
  });

  it("returns verifiable per-system breakdown without summing incompatible systems", () => {
    const summary = summarizeSelectedCredits(
      ["c1", "c3"],
      available,
      new Map(),
      [c1, c2, c3],
    );
    expect(summary.exact).toBeNull();
    expect(summary.breakdown).toEqual([
      { system: "ECTS", total: "4.35" },
      { system: "CFU", total: "7.5" },
    ]);
    expect(summary.defaultCatalogSystem).toBeNull();
  });

  it("tracks unavailable previously selected courses and missing credits honestly", () => {
    const unavailable = new Map<string, UnavailableSelectedCourse>([
      [
        "legacy-1",
        {
          courseId: "legacy-1",
          code: "OLD-10",
          title: "Guía retirada",
          creditsValue: null,
          creditsSystem: null,
        },
      ],
    ]);

    const summary = summarizeSelectedCredits(
      ["c1", "legacy-1"],
      available,
      unavailable,
      [c1, c2],
    );
    expect(summary.count).toBe(2);
    expect(summary.unavailableCount).toBe(1);
    expect(summary.missingCreditsCount).toBe(1);
    expect(summary.exact).toBeNull();
    expect(summary.breakdown).toEqual([{ system: "ECTS", total: "4.35" }]);
  });

  it("compares selections as sets and validates external guide URLs", () => {
    expect(sameCourseSelection(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameCourseSelection(["a"], ["a", "b"])).toBe(false);
    expect(safeGuideUrl("https://example.test/guia")).toBe(
      "https://example.test/guia",
    );
    expect(safeGuideUrl("javascript:alert(1)")).toBeNull();
    expect(safeGuideUrl(null)).toBeNull();
  });
});

it("only shows exact same-system changes, including adding the first and removing the last course", () => {
  const courses = ["ECTS", "ECTS", "other"].map((creditsSystem, i) =>
    makeCourse({
      courseId: String(i),
      code: String(i),
      title: String(i),
      creditsSystem,
      creditsValue: i ? "0.125" : "6",
    }),
  );
  const summary = (...ids: string[]) =>
    summarizeSelectedCredits(
      ids,
      new Map(courses.map((c) => [c.courseId, c])),
      new Map(),
      courses,
    );
  expect(creditDelta(summary(), summary("0"))).toEqual({
    system: "ECTS",
    value: "+6",
  });
  expect(creditDelta(summary("0", "1"), summary("0"))?.value).toBe("−0,125");
  expect(creditDelta(summary("0"), summary())?.value).toBe("−6");
  for (const invalid of [
    summary("missing"),
    summary("0", "2"),
    summary("2"),
    summary("0"),
  ]) {
    expect(creditDelta(summary("0"), invalid)).toBeNull();
    expect(creditDelta(invalid, summary("0"))).toBeNull();
  }
});
