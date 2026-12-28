import type { AnalysisBlockRecord, AnalysisDetailRecord } from "@ea/engine";
import { describe, expect, it } from "vitest";
import { blockChanges, blockTimeline, motorReview } from "./changes";

const block: AnalysisBlockRecord = {
  id: "b0",
  analysisId: "a1",
  blockIndex: 0,
  originCourseEditionIds: ["e-red"],
  destinationCourseEditionIds: ["e-reti", "e-lab"],
  status: "condicional",
  originCreditsTotal: "6",
  destinationCreditsTotal: "6",
  creditsSystem: "ECTS",
  ruleVerdicts: [
    {
      ruleId: "r1",
      type: "block_credits",
      verdict: "cumple",
      sourceUrl: null,
      sourceQuote: null,
    },
  ],
  claims: [],
  doubts: [],
};

const guideChange = (previousVersionId: string, at: string) => ({
  kind: "course_edition_superseded" as const,
  previousVersionId,
  newVersionId: `${previousVersionId}-2`,
  at: new Date(at),
});
const ruleChange = (previousVersionId: string, at: string) => ({
  kind: "rule_version_published" as const,
  previousVersionId,
  newVersionId: `${previousVersionId}-2`,
  at: new Date(at),
});

function analysis(
  over: Partial<AnalysisDetailRecord> = {},
): AnalysisDetailRecord {
  return {
    id: "a1",
    userId: "u1",
    originInstitutionId: "o",
    destinationInstitutionId: "bo",
    contextId: "c1",
    inputFingerprint: "f",
    status: "needs_review",
    isPartial: false,
    similarityModelVersion: "v1",
    llmModelVersion: null,
    promptVersion: null,
    ruleVerdicts: [],
    disclaimer: "Esto es una recomendación. Decide tu universidad.",
    createdAt: new Date("2026-11-20T10:00:00Z"),
    completedAt: new Date("2026-11-20T10:05:00Z"),
    blocks: [block],
    doubts: [],
    changes: [],
    ...over,
  };
}

const edition = (
  editionId: string,
  institutionId: string,
  title: string,
  capturedAt: string | null,
  academicYear = "2026-27",
) => ({
  editionId,
  institutionId,
  title,
  academicYear,
  capturedAt: capturedAt ? new Date(capturedAt) : null,
});

const editions = [
  edition("e-red", "o", "Redes I", "2026-11-12T08:00:00Z"),
  edition("e-reti", "bo", "Reti di Calcolatori", "2026-11-12T09:00:00Z"),
  edition(
    "e-lab",
    "bo",
    "Laboratorio di Reti",
    "2026-10-03T09:00:00Z",
    "2025-26",
  ),
  edition("e-cand", "bo", "Candidata sin bloque", null),
];

describe("motorReview (M6-09, block 4)", () => {
  it("says which guide or rule changed, newest first", () => {
    const review = motorReview({
      analysis: analysis({
        changes: [
          guideChange("e-reti", "2026-12-01T10:00:00Z"),
          ruleChange("r1", "2026-12-03T10:00:00Z"),
          guideChange("e-red", "2026-12-02T10:00:00Z"),
          guideChange("e-unknown", "2026-11-30T10:00:00Z"),
        ],
      }),
      editions,
    });
    expect(review).toEqual([
      { kind: "norma", at: "2026-12-03T10:00:00.000Z" },
      {
        kind: "guia",
        course: "Redes I",
        side: "origen",
        at: "2026-12-02T10:00:00.000Z",
      },
      {
        kind: "guia",
        course: "Reti di Calcolatori",
        side: "destino",
        at: "2026-12-01T10:00:00.000Z",
      },
      // An edition the page did not load is still a change, without a name.
      {
        kind: "guia",
        course: null,
        side: null,
        at: "2026-11-30T10:00:00.000Z",
      },
    ]);
  });

  it("has nothing to say unless the analysis needs review", () => {
    expect(
      motorReview({
        analysis: analysis({
          status: "completed",
          changes: [guideChange("e-reti", "2026-12-01T10:00:00Z")],
        }),
        editions,
      }),
    ).toBeNull();
  });
});

describe("blockChanges", () => {
  it("keeps only the changes of the block's guides and rules", () => {
    const changes = [
      guideChange("e-lab", "2026-12-01T10:00:00Z"),
      guideChange("e-cand", "2026-12-01T10:00:00Z"),
      ruleChange("r1", "2026-12-02T10:00:00Z"),
      ruleChange("r9", "2026-12-02T10:00:00Z"),
    ];
    expect(
      blockChanges(block, changes).map((c) => c.previousVersionId),
    ).toEqual(["e-lab", "r1"]);
  });
});

describe("blockTimeline", () => {
  it("lists captures by side and day, the analysis and the changes", () => {
    const timeline = blockTimeline({
      analysis: analysis({
        changes: [
          guideChange("e-reti", "2026-12-01T10:00:00Z"),
          ruleChange("r1", "2026-12-02T10:00:00Z"),
        ],
      }),
      block,
      editions,
    });
    expect(timeline).toEqual([
      { kind: "norma", at: "2026-12-02T10:00:00.000Z" },
      {
        kind: "guia",
        at: "2026-12-01T10:00:00.000Z",
        side: "destino",
        course: "Reti di Calcolatori",
      },
      { kind: "analisis", at: "2026-11-20T10:05:00.000Z" },
      {
        kind: "captura",
        at: "2026-11-12T09:00:00.000Z",
        side: "destino",
        courses: ["Reti di Calcolatori"],
        years: ["2026/27"],
      },
      {
        kind: "captura",
        at: "2026-11-12T08:00:00.000Z",
        side: "origen",
        courses: ["Redes I"],
        years: ["2026/27"],
      },
      {
        kind: "captura",
        at: "2026-10-03T09:00:00.000Z",
        side: "destino",
        courses: ["Laboratorio di Reti"],
        years: ["2025/26"],
      },
    ]);
  });

  it("groups captures by the day in Madrid that is shown", () => {
    const captures = (first: string, second: string) =>
      blockTimeline({
        analysis: analysis({ completedAt: null }),
        block: {
          ...block,
          originCourseEditionIds: [],
          destinationCourseEditionIds: ["e-reti", "e-lab"],
        },
        editions: [
          edition("e-reti", "bo", "Reti", first),
          edition("e-lab", "bo", "Laboratorio", second),
        ],
      }).map((e) => (e.kind === "captura" ? e.courses : e.kind));
    // 23:59 on the 25th and 00:01 on the 26th.
    expect(captures("2026-07-25T21:59:00Z", "2026-07-25T22:01:00Z")).toEqual([
      ["Laboratorio"],
      ["Reti"],
    ]);
    // 00:30 and 12:00 of the same day.
    expect(captures("2026-07-25T22:30:00Z", "2026-07-26T10:00:00Z")).toEqual([
      ["Reti", "Laboratorio"],
    ]);
  });

  it("leaves out guides without a capture date", () => {
    const timeline = blockTimeline({
      analysis: analysis({ completedAt: null }),
      block: { ...block, destinationCourseEditionIds: ["e-cand"] },
      editions,
    });
    expect(timeline.map((e) => e.kind)).toEqual(["captura"]);
  });
});
