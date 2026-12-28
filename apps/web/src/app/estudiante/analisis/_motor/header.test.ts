import {
  type AnalysisDetailRecord,
  type AnalysisRuleVerdict,
  selectOneCurrentEditionPerCourse,
} from "@ea/engine";
import { describe, expect, it } from "vitest";
import { type MotorHeaderInput, motorHeader } from "./header";

const verdict = (ruleId: string | null): AnalysisRuleVerdict => ({
  ruleId,
  type: "block_credits",
  verdict: "cumple",
  sourceUrl: null,
  sourceQuote: null,
});

const block = (
  index: number,
  origin: string[],
  destination: string[],
  rules: (string | null)[] = [],
) => ({
  id: `b${index}`,
  analysisId: "a1",
  blockIndex: index,
  originCourseEditionIds: origin,
  destinationCourseEditionIds: destination,
  status: "recomendada" as const,
  originCreditsTotal: "6",
  destinationCreditsTotal: "6",
  creditsSystem: "ECTS",
  ruleVerdicts: rules.map(verdict),
  claims: [],
  doubts: [],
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
    status: "completed",
    isPartial: false,
    similarityModelVersion: "v1",
    llmModelVersion: null,
    promptVersion: null,
    ruleVerdicts: [],
    disclaimer: "Esto es una recomendación. Decide tu universidad.",
    createdAt: new Date("2026-12-08T10:00:00Z"),
    completedAt: new Date("2026-12-08T10:05:00Z"),
    blocks: [
      block(0, ["e-est", "e-ia"], ["e-sl"], ["r1", "r2"]),
      block(1, ["e-red"], ["e-reti"], ["r1", null]),
    ],
    doubts: [],
    ...over,
  };
}

type Edition = MotorHeaderInput["editions"][number];

function edition(
  editionId: string,
  courseId: string,
  creditsValue: string,
  over: Partial<Edition> = {},
): Edition {
  return {
    editionId,
    courseId,
    creditsValue,
    creditsSystem: "ECTS",
    institutionId: "o",
    academicYear: "2026-27",
    status: "published",
    publishedAt: new Date("2026-09-01T08:00:00Z"),
    ...over,
  };
}

const context = {
  id: "c1",
  institutionId: "o",
  originCourseIds: ["est", "ia", "red"],
  updatedAt: new Date("2026-12-08T09:50:00Z"),
};
const est = edition("e-est", "est", "6");
const editions = [
  est,
  edition("e-ia", "ia", "12"),
  edition("e-red", "red", "12"),
  edition("e-sl", "sl", "6", { institutionId: "bo" }),
  edition("e-reti", "reti", "12", {
    institutionId: "bo",
    academicYear: "2025-26",
  }),
  edition("e-unused", "unused", "9", { academicYear: "2019-20" }),
];

function input(over: Partial<MotorHeaderInput> = {}): MotorHeaderInput {
  return {
    analysis: analysis(),
    destination: { id: "bo", name: "Bolonia", code: "UNIBO" },
    editions,
    originContext: context,
    draftId: null,
    ...over,
  };
}

describe("motorHeader (M6-09)", () => {
  it("states the blocks for the student's credits and what it rests on", () => {
    const h = motorHeader(input());
    expect(h.route).toEqual({
      destination: "Bolonia",
      code: "UNIBO",
      href: "/estudiante?destino=bo",
    });
    expect(h.headline).toEqual({
      kind: "resultado",
      destination: "Bolonia",
      blocks: 2,
      total: { credits: "30", system: "ECTS" },
    });
    expect(h.status).toEqual({
      kind: "completado",
      at: "2026-12-08T10:05:00.000Z",
    });
    // Only the years of the guides the blocks cite.
    expect(h.guideYears).toEqual(["2025/26", "2026/27"]);
    expect(h.ai).toBe("activa");
    // Distinct sourced rules; a verdict without rule is not a rule.
    expect(h.rules).toBe(2);
    expect(h.reanalyze).toEqual({ destinationId: "bo" });
    expect(h.proposal).toEqual({
      kind: "crear",
      href: "/estudiante/propuestas?analysisId=a1",
    });
  });

  it("does not say there are no rules when no block can show them", () => {
    const rulesOf = (over: Partial<AnalysisDetailRecord>) =>
      motorHeader({ ...input(), analysis: analysis(over) }).rules;
    // The rules may have left every guide out before there was a block.
    expect(rulesOf({ blocks: [] })).toBeNull();
    expect(rulesOf({ blocks: [], ruleVerdicts: [verdict("r1")] })).toBe(1);
    expect(rulesOf({ blocks: [block(0, ["e-red"], ["e-reti"])] })).toBe(0);
  });

  it("opens the existing draft instead of creating one", () => {
    expect(motorHeader(input({ draftId: "d1" })).proposal).toEqual({
      kind: "abrir",
      href: "/estudiante/propuestas/d1",
    });
  });

  it("says when a change asks for review, and does not create a draft then", () => {
    const h = motorHeader(
      input({
        analysis: analysis({
          status: "needs_review",
          reviewMarkedAt: new Date("2026-12-08T12:00:00Z"),
        }),
      }),
    );
    expect(h.status).toEqual({
      kind: "a_revisar",
      at: "2026-12-08T12:00:00.000Z",
    });
    expect(h.proposal).toBeNull();
    expect(h.reanalyze).toEqual({ destinationId: "bo" });
  });

  it("while it runs there is nothing to propose or re-request", () => {
    const h = motorHeader(
      input({
        analysis: analysis({
          status: "running",
          blocks: [],
          completedAt: null,
        }),
      }),
    );
    expect(h.headline).toEqual({ kind: "analizando", destination: "Bolonia" });
    expect(h.status).toEqual({ kind: "en_curso" });
    expect(h.ai).toBeNull();
    expect(h.reanalyze).toBeNull();
    expect(h.proposal).toBeNull();
  });

  it("reports a failure and lets the student try again", () => {
    const h = motorHeader(
      input({ analysis: analysis({ status: "failed", blocks: [] }) }),
    );
    expect(h.headline).toEqual({ kind: "fallido", destination: "Bolonia" });
    expect(h.status).toEqual({ kind: "fallido" });
    expect(h.reanalyze).toEqual({ destinationId: "bo" });
  });

  it("marks the AI layer as off in partial mode", () => {
    expect(
      motorHeader(input({ analysis: analysis({ isPartial: true }) })).ai,
    ).toBe("apagada");
  });

  it.each([
    ["no context", null],
    ["recreated context", { ...context, id: "c2" }],
    ["different institution", { ...context, institutionId: "other" }],
    ["empty selection", { ...context, originCourseIds: [] }],
    [
      "selected course without an edition",
      { ...context, originCourseIds: [...context.originCourseIds, "missing"] },
    ],
    [
      "selection reduced after the request",
      {
        ...context,
        originCourseIds: ["est", "ia"],
        updatedAt: new Date("2026-12-08T11:00:00Z"),
      },
    ],
    [
      "same selection saved later",
      { ...context, updatedAt: new Date("2026-12-08T11:00:00Z") },
    ],
    [
      "ambiguous update in the same millisecond",
      { ...context, updatedAt: analysis().createdAt },
    ],
  ] satisfies [string, MotorHeaderInput["originContext"]][])(
    "shows only the block count with %s",
    (_, originContext) => {
      expect(motorHeader(input({ originContext })).headline).toMatchObject({
        blocks: 2,
        total: null,
      });
    },
  );

  it.each([
    ["absent snapshot", []],
    [
      "different edition of the same course",
      [{ ...est, editionId: "e-est-v2" }],
    ],
    ["another institution", [{ ...est, institutionId: "other" }]],
    ["two editions of one course", [{ ...est, courseId: "ia" }]],
    ["draft", [{ ...est, status: "draft" as const }]],
    ["missing publication date", [{ ...est, publishedAt: null }]],
    [
      "publication after the request",
      [{ ...est, publishedAt: new Date("2026-12-08T11:00:00Z") }],
    ],
    ["mixed credit systems", [{ ...est, creditsSystem: "CFU" }]],
    ["missing credit system", [{ ...est, creditsSystem: "" }]],
    ["missing credit amount", [{ ...est, creditsValue: "" }]],
  ] as const)("omits the total for %s", (_, replacement) => {
    const snapshots = [
      ...replacement,
      ...editions.filter((e) => e.editionId !== est.editionId),
    ];
    expect(motorHeader(input({ editions: snapshots })).headline).toMatchObject({
      blocks: 2,
      total: null,
    });
  });

  it("proves the total of an analysis that found no candidate", () => {
    const empty = analysis({
      blocks: [],
      isPartial: true,
      inputEditionIds: ["e-est", "e-ia", "e-red", "e-sl"],
    });
    expect(motorHeader(input({ analysis: empty })).headline).toMatchObject({
      blocks: 0,
      total: { credits: "30", system: "ECTS" },
    });
    // Without the editions it read, or without courses, nothing is proven.
    expect(
      motorHeader(input({ analysis: analysis({ blocks: [] }) })).headline,
    ).toMatchObject({ blocks: 0, total: null });
    expect(
      motorHeader(
        input({
          analysis: empty,
          originContext: { ...context, originCourseIds: [] },
        }),
      ).headline,
    ).toMatchObject({ blocks: 0, total: null });
  });

  it("counts a selected course only once", () => {
    const originContext = {
      ...context,
      originCourseIds: [...context.originCourseIds, "est"],
    };
    expect(motorHeader(input({ originContext })).headline).toMatchObject({
      total: { credits: "30", system: "ECTS" },
    });
  });

  it("omits the total when two published years disagree for an uncovered course", () => {
    const previous = {
      ...edition("is-2025", "is", "3", { academicYear: "2025-26" }),
      code: "IS",
      title: "IS",
      periodRaw: null,
      periodNormalized: "S1" as const,
      languages: [],
      contents: null,
      learningOutcomes: null,
      extractionId: "x",
      fieldFragmentRefs: {},
      sourceUrl: null,
    };
    const current = {
      ...previous,
      editionId: "is-2026",
      academicYear: "2026-27",
      creditsValue: "6",
    };
    const catalog = [previous, current];
    expect(selectOneCurrentEditionPerCourse(catalog, "2025-26")).toEqual([
      previous,
    ]);
    expect(selectOneCurrentEditionPerCourse(catalog, "2026-27")).toEqual([
      current,
    ]);

    const selection = input({
      originContext: {
        ...context,
        originCourseIds: [...context.originCourseIds, "is"],
      },
      editions: [...editions, ...catalog],
    });
    expect(motorHeader(selection).headline).toMatchObject({
      blocks: 2,
      total: null,
    });

    // If a block names the earlier edition, its three credits are provable.
    const withBlock = analysis({
      blocks: [
        ...selection.analysis.blocks,
        block(2, [previous.editionId], ["e-other"]),
      ],
    });
    expect(
      motorHeader({ ...selection, analysis: withBlock }).headline,
    ).toMatchObject({
      blocks: 3,
      total: { credits: "33", system: "ECTS" },
    });

    // The edition the analysis recorded as input proves an uncovered course.
    const recorded = (ids: string[], over: Partial<typeof previous> = {}) =>
      motorHeader({
        ...selection,
        editions: [...editions, { ...previous, ...over }, current],
        analysis: analysis({ inputEditionIds: ["e-est", ...ids] }),
      }).headline;
    expect(recorded(["is-2025"])).toMatchObject({
      blocks: 2,
      total: { credits: "33", system: "ECTS" },
    });
    // Two recorded editions of one course prove neither.
    expect(recorded(["is-2025", "is-2026"])).toMatchObject({ total: null });
    // Not an origin edition, or published after the analysis: not proof.
    expect(recorded(["is-2025"], { institutionId: "bo" })).toMatchObject({
      total: null,
    });
    expect(
      recorded(["is-2025"], { publishedAt: new Date("2026-12-09T00:00:00Z") }),
    ).toMatchObject({ total: null });
  });
});
