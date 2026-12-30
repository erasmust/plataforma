import { describe, expect, it } from "vitest";
import { type AnalysisListInput, analysisList } from "./list";

const at = (iso: string) => new Date(iso);

const analysis = (
  id: string,
  destination: string,
  over: Partial<AnalysisListInput["analyses"][number]> = {},
): AnalysisListInput["analyses"][number] => ({
  id,
  contextId: "ctx",
  destinationInstitutionId: destination,
  status: "completed",
  isPartial: false,
  createdAt: at("2026-12-08T10:00:00Z"),
  completedAt: at("2026-12-08T10:05:00Z"),
  blocks: [
    { status: "recomendada", originCreditsTotal: "12" },
    { status: "condicional", originCreditsTotal: "6" },
    { status: "recomendada", originCreditsTotal: "6" },
  ],
  ...over,
});

function input(over: Partial<AnalysisListInput> = {}): AnalysisListInput {
  return {
    interests: ["bo", "br", "lo"],
    analyses: [
      analysis("old", "bo", {
        createdAt: at("2026-12-01T10:00:00Z"),
        blocks: [],
      }),
      analysis("a-bo", "bo"),
      analysis("a-br", "br", { status: "needs_review" }),
      analysis("a-pz", "pz", { createdAt: at("2026-12-05T10:00:00Z") }),
      analysis("a-tu", "tu", {
        status: "failed",
        completedAt: at("2026-12-07T10:05:00Z"),
        createdAt: at("2026-12-07T10:00:00Z"),
      }),
    ],
    selection: { id: "ctx", updatedAt: at("2026-12-01T09:00:00Z") },
    institutions: [
      { id: "bo", name: "Bolonia", code: "UNIBO" },
      { id: "br", name: "Brno", code: "" },
      { id: "lo", name: "Łódź", code: "PL LODZ01" },
      { id: "pz", name: "Pázmány", code: "PPKE" },
      { id: "tu", name: "TU Dresden", code: null },
    ],
    totals: new Map([
      ["a-bo", { credits: "30", system: "ECTS" }],
      ["a-br", { credits: "30", system: "ECTS" }],
      ["a-pz", { credits: "30", system: "ECTS" }],
    ]),
    ...over,
  };
}

describe("analysisList (M6-09, block 5)", () => {
  it("lists the destinations in study first, then the other analysed ones", () => {
    const rows = analysisList(input());
    expect(rows.map((r) => [r.destinationId, r.inStudy, r.status])).toEqual([
      ["bo", true, "completado"],
      ["br", true, "a_revisar"],
      ["lo", true, "sin_analisis"],
      ["tu", false, "fallido"],
      ["pz", false, "completado"],
    ]);
  });

  it("opens the latest analysis and counts only recommended credits", () => {
    const [bo, br, lo] = analysisList(input());
    expect(bo).toEqual({
      destinationId: "bo",
      name: "Bolonia",
      code: "UNIBO",
      inStudy: true,
      status: "completado",
      completedAt: "2026-12-08T10:05:00.000Z",
      figure: { recommended: "18", total: "30", system: "ECTS" },
      href: "/estudiante/analisis/a-bo",
      analysisId: "a-bo",
      request: false,
    });
    // Under review it still has its result; an empty code is no code.
    expect(br).toMatchObject({ code: null, figure: { recommended: "18" } });
    expect(lo).toMatchObject({ figure: null, href: null, completedAt: null });
  });

  it("gives no figure without AI, while analysing or without a proven total", () => {
    const rows = analysisList(
      input({
        analyses: [
          analysis("p", "bo", { isPartial: true }),
          analysis("r", "br", { status: "running", completedAt: null }),
        ],
      }),
    );
    expect(rows.map((r) => [r.status, r.figure])).toEqual([
      ["parcial", null],
      ["analizando", null],
      ["sin_analisis", null],
    ]);
    // The selection changed since the analysis: no figure at all, never the
    // old recommended credits over today's total.
    expect(
      analysisList(input({ totals: new Map([["a-bo", null]]) }))[0]?.figure,
    ).toBeNull();
  });

  it("offers to repeat one without the automatic reading, as its page does", () => {
    const rows = analysisList(
      input({
        analyses: [
          analysis("p", "bo", { isPartial: true }),
          analysis("r", "br", { status: "running", completedAt: null }),
        ],
      }),
    );
    expect(rows.map((r) => [r.status, r.request])).toEqual([
      ["parcial", true],
      ["analizando", false],
      ["sin_analisis", true],
    ]);
  });

  it("asks to analyse again what is older than the saved selection", () => {
    const own = (updatedAt: string, id = "ctx") =>
      analysisList(input({ selection: { id, updatedAt: at(updatedAt) } }));
    // Saved after every analysis: only what has a result to repeat says it.
    expect(
      own("2026-12-09T10:00:00Z").map((r) => [r.destinationId, r.status]),
    ).toEqual([
      ["bo", "anterior"],
      ["br", "anterior"],
      ["lo", "sin_analisis"],
      ["tu", "fallido"],
      ["pz", "anterior"],
    ]);
    expect(own("2026-12-09T10:00:00Z")[0]).toMatchObject({
      figure: null,
      href: "/estudiante/analisis/a-bo",
    });
    // Another profile, whatever its date.
    expect(own("2026-12-01T09:00:00Z", "new")[0]?.status).toBe("anterior");
    // Without a profile there is nothing to compare with.
    expect(analysisList(input({ selection: null }))[0]?.status).toBe(
      "completado",
    );
  });

  it("does not date a failed analysis as if it had been analysed", () => {
    expect(
      analysisList(input()).find((r) => r.destinationId === "tu"),
    ).toMatchObject({ status: "fallido", completedAt: null });
  });

  it("does not repeat a destination listed twice", () => {
    expect(
      analysisList(input({ interests: ["bo", "bo"] })).filter(
        (r) => r.destinationId === "bo",
      ),
    ).toHaveLength(1);
  });

  it("asks again only for what does not stand, never while it is on its way", () => {
    const rows = analysisList(
      input({
        interests: ["bo", "br", "lo", "wr"],
        analyses: [
          ...input().analyses,
          analysis("a-wr", "wr", { status: "queued", completedAt: null }),
        ],
      }),
    );
    expect(rows.map((r) => [r.destinationId, r.request, r.analysisId])).toEqual(
      [
        ["bo", false, "a-bo"],
        ["br", true, "a-br"],
        ["lo", true, null],
        ["wr", false, "a-wr"],
        ["tu", true, "a-tu"],
        ["pz", false, "a-pz"],
      ],
    );
  });
});
