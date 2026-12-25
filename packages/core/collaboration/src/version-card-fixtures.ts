import { mobility } from "./fixtures.ts";
import type { CardVersion } from "./version-card-projection.ts";

export function version(
  caseCode = "A",
  versionId = "a2",
  overrides: Partial<CardVersion> = {},
): CardVersion {
  const {
    ownerId,
    institutionId,
    centreId,
    destinationId,
    academicYear,
    period,
  } = mobility(caseCode);
  return {
    versionId,
    versionNumber: 2,
    caseCode,
    ownerId,
    institutionId,
    centreId,
    destinationId,
    academicYear,
    period,
    title: "Private version title",
    subjects: [
      {
        id: "s1",
        code: "M1",
        title: "Matrices",
        creditsValue: "6",
        creditsSystem: "ECTS",
        quote: "Matrix products",
        sourceUrl: "https://example.org/courses/m1",
        notes: "Private notes",
      },
    ],
    doubts: [
      { id: "q1", subjectId: "s1", text: "¿Incluye productos?" },
      { id: "q2", subjectId: "s1", text: "¿Hay prácticas?" },
    ],
    ...overrides,
  };
}
