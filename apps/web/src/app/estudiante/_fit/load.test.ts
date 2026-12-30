import type { RuleRecord } from "@ea/institutions";
import { describe, expect, it } from "vitest";
import { fitReader } from "./load";

const scope = {
  institutionId: "o",
  centreId: null,
  degreeId: "g",
  studyPlanId: null,
};
const rule = (over: object = {}): RuleRecord => ({
  id: "r",
  previousId: null,
  ...scope,
  degreeId: null,
  type: "period",
  params: { compatible: { S1: ["S1", "S2"] } },
  status: "published",
  validFrom: "2026-09-01",
  validUntil: null,
  sourceUrl: "https://norma.example/periodos",
  sourceQuote: "Se admiten asignaturas de los dos semestres.",
  ...over,
});
const period = (rules: RuleRecord[]) =>
  fitReader(
    { period: "S1", languages: ["Inglés"], academicYear: "2026-27" },
    { rules, asOf: "2026-12-29", scope },
    [],
  )({
    extractionId: "x",
    periodNormalized: "S2",
    languages: ["English"],
    sourceUrl: null,
    academicYear: "2026-27",
  }).period;

describe("a rule that admits what would clash", () => {
  it("is told with its literal quote and its page", () => {
    expect(period([rule()])).toMatchObject({
      state: "encaja",
      kind: "admitido",
      rules: [
        {
          quote: "Se admiten asignaturas de los dos semestres.",
          href: "https://norma.example/periodos",
        },
      ],
    });
  });

  it.each([
    ["no quote", { sourceQuote: " " }],
    ["no public page", { sourceUrl: "" }],
    ["another university", { institutionId: "z" }],
    ["does not admit it", { params: { compatible: { S1: ["S1"] } } }],
  ])("says nothing of a rule with %s", (_, over) => {
    expect(period([rule(over)])).toMatchObject({
      state: "choca",
      kind: "otro",
      rules: [],
    });
  });
});
