import type { ScreeningCourseEdition } from "@ea/catalog";
import { describe, expect, it } from "vitest";
import {
  computeGuideCoverage,
  selectCurrentEditionsPerCourse,
  summarizeGuideEvidence,
} from "./coverage.ts";

function makeEdition(
  overrides: Partial<ScreeningCourseEdition> = {},
): ScreeningCourseEdition {
  return {
    editionId: "ed-1",
    courseId: "course-1",
    institutionId: "dest-1",
    code: "CS-101",
    title: "Algorithms",
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: "Autumn",
    periodNormalized: "S1",
    languages: ["English"],
    hasContents: true,
    hasLearningOutcomes: true,
    ...overrides,
  };
}

describe("selectCurrentEditionsPerCourse", () => {
  it("picks the preferred academic year when present and falls back to the latest year otherwise", () => {
    const selected = selectCurrentEditionsPerCourse(
      [
        makeEdition({
          editionId: "ed-2025",
          courseId: "c-1",
          code: "CS-200",
          academicYear: "2025-26",
        }),
        makeEdition({
          editionId: "ed-2026",
          courseId: "c-1",
          code: "CS-200",
          academicYear: "2026-27",
        }),
        makeEdition({
          editionId: "ed-2024",
          courseId: "c-2",
          code: "CS-100",
          academicYear: "2024-25",
        }),
        makeEdition({
          editionId: "ed-2025-c2",
          courseId: "c-2",
          code: "CS-100",
          academicYear: "2025-26",
        }),
      ],
      "2025-26",
    );

    expect(
      selected.map((e) => ({ code: e.code, editionId: e.editionId })),
    ).toEqual([
      { code: "CS-100", editionId: "ed-2025-c2" },
      { code: "CS-200", editionId: "ed-2025" },
    ]);
  });

  it("falls back to the most recent academic year when preferred year is absent or null", () => {
    const editions = [
      makeEdition({
        editionId: "ed-1",
        courseId: "c-1",
        academicYear: "2024-25",
      }),
      makeEdition({
        editionId: "ed-2",
        courseId: "c-1",
        academicYear: "2026-27",
      }),
      makeEdition({
        editionId: "ed-3",
        courseId: "c-1",
        academicYear: "2025-26",
      }),
    ];

    expect(
      selectCurrentEditionsPerCourse(editions, "2027-28")[0]?.editionId,
    ).toBe("ed-2");
    expect(selectCurrentEditionsPerCourse(editions, null)[0]?.editionId).toBe(
      "ed-2",
    );
  });
});

describe("summarizeGuideEvidence", () => {
  it("distinguishes mixed guide years and incomplete languages from a complete match", () => {
    const editions = [
      makeEdition({
        editionId: "e-2",
        courseId: "c-2",
        academicYear: "2025-26",
        languages: [" "],
      }),
      makeEdition({
        editionId: "e-3",
        courseId: "c-3",
        languages: [" English ", "English"],
      }),
      makeEdition({
        editionId: "e-1",
        courseId: "c-1",
        academicYear: "2025-26",
        languages: ["French"],
      }),
    ];
    const evidence = summarizeGuideEvidence(editions, "2026-27");
    expect(evidence).toEqual({
      requestedAcademicYear: "2026-27",
      guideAcademicYears: ["2025-26", "2026-27"],
      mismatchedEditionIds: ["e-1", "e-2"],
      teachingLanguages: ["English", "French"],
      editionsWithoutTeachingLanguage: 1,
    });
    expect(summarizeGuideEvidence(editions.reverse(), "2026-27")).toEqual(
      evidence,
    );
    expect(
      summarizeGuideEvidence([makeEdition()], "2026-27").mismatchedEditionIds,
    ).toEqual([]);
  });
});

describe("computeGuideCoverage", () => {
  it("reports sin_guias when a destination has zero current published editions", () => {
    expect(computeGuideCoverage([])).toEqual({
      status: "sin_guias",
      totalCurrentEditions: 0,
      editionsWithContents: 0,
      editionsWithLearningOutcomes: 0,
      editionsWithAcademicDetails: 0,
    });
  });

  it("reports disponible when every current edition has contents or learning outcomes", () => {
    const coverage = computeGuideCoverage([
      makeEdition({
        editionId: "e1",
        hasContents: true,
        hasLearningOutcomes: false,
      }),
      makeEdition({
        editionId: "e2",
        hasContents: false,
        hasLearningOutcomes: true,
      }),
      makeEdition({
        editionId: "e3",
        hasContents: true,
        hasLearningOutcomes: true,
      }),
    ]);

    expect(coverage).toEqual({
      status: "disponible",
      totalCurrentEditions: 3,
      editionsWithContents: 2,
      editionsWithLearningOutcomes: 2,
      editionsWithAcademicDetails: 3,
    });
  });

  it("reports parcial when some or all editions lack contents and learning outcomes", () => {
    const partial = computeGuideCoverage([
      makeEdition({
        editionId: "e1",
        hasContents: true,
        hasLearningOutcomes: false,
      }),
      makeEdition({
        editionId: "e2",
        hasContents: false,
        hasLearningOutcomes: false,
      }),
    ]);
    expect(partial).toEqual({
      status: "parcial",
      totalCurrentEditions: 2,
      editionsWithContents: 1,
      editionsWithLearningOutcomes: 0,
      editionsWithAcademicDetails: 1,
    });

    const metadataOnly = computeGuideCoverage([
      makeEdition({
        editionId: "e1",
        hasContents: false,
        hasLearningOutcomes: false,
      }),
    ]);
    expect(metadataOnly).toEqual({
      status: "parcial",
      totalCurrentEditions: 1,
      editionsWithContents: 0,
      editionsWithLearningOutcomes: 0,
      editionsWithAcademicDetails: 0,
    });
  });
});
