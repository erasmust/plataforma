import type { RuleRecord } from "@ea/institutions";
import { describe, expect, it } from "vitest";
import {
  aggregateDimensionCompatibility,
  aggregateScreeningCompatibility,
  evaluateLanguageCompatibility,
  evaluatePeriodCompatibility,
} from "./compatibility.ts";
import type { ScreeningRuleScope } from "./types.ts";

const AS_OF = "2026-11-15";
const SCOPE: ScreeningRuleScope = {
  institutionId: "inst-origin",
  centreId: "centre-origin",
  degreeId: "degree-origin",
  studyPlanId: "plan-origin",
};

function makeRule(overrides: Partial<RuleRecord>): RuleRecord {
  return {
    id: "rule-1",
    institutionId: SCOPE.institutionId,
    centreId: null,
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
    sourceUrl: "https://origin.example.test/normativa",
    sourceQuote: "Las asignaturas del primer cuatrimestre se cursan en S1.",
    ...overrides,
  };
}

describe("evaluatePeriodCompatibility", () => {
  const periodRule = makeRule({ id: "rule-period-1" });

  it("returns compatible and no_compatible with literal citations when both periods are known", () => {
    const ok = evaluatePeriodCompatibility({
      rules: [periodRule],
      asOf: AS_OF,
      scope: SCOPE,
      mobilityPeriod: "S1",
      teachingPeriod: "S1",
    });
    expect(ok).toEqual({
      status: "compatible",
      citations: [
        {
          ruleId: "rule-period-1",
          type: "period",
          verdict: "cumple",
          sourceUrl: periodRule.sourceUrl,
          sourceQuote: periodRule.sourceQuote,
        },
      ],
    });

    const mismatch = evaluatePeriodCompatibility({
      rules: [periodRule],
      asOf: AS_OF,
      scope: SCOPE,
      mobilityPeriod: "S1",
      teachingPeriod: "S2",
    });
    expect(mismatch).toEqual({
      status: "no_compatible",
      citations: [
        {
          ruleId: "rule-period-1",
          type: "period",
          verdict: "no_cumple",
          sourceUrl: periodRule.sourceUrl,
          sourceQuote: periodRule.sourceQuote,
        },
      ],
    });
  });

  it("returns desconocido (never no_compatible) when either mobility or teaching period is unknown", () => {
    const unknownTeaching = evaluatePeriodCompatibility({
      rules: [periodRule],
      asOf: AS_OF,
      scope: SCOPE,
      mobilityPeriod: "S1",
      teachingPeriod: "desconocido",
    });
    expect(unknownTeaching.status).toBe("desconocido");
    expect(unknownTeaching.reason).toBe("missing_data");
    expect(unknownTeaching.citations).toHaveLength(1);

    const unknownMobility = evaluatePeriodCompatibility({
      rules: [periodRule],
      asOf: AS_OF,
      scope: SCOPE,
      mobilityPeriod: "desconocido",
      teachingPeriod: "S2",
    });
    expect(unknownMobility.status).toBe("desconocido");
    expect(unknownMobility.reason).toBe("missing_data");
  });

  it("returns no_se_puede_comprobar when no applicable sourced rule exists or policy omits the period", () => {
    const noRule = evaluatePeriodCompatibility({
      rules: [
        makeRule({ status: "draft" }),
        makeRule({ id: "expired", validUntil: "2026-10-01" }),
        makeRule({ id: "other-centre", centreId: "other-centre" }),
      ],
      asOf: AS_OF,
      scope: SCOPE,
      mobilityPeriod: "S1",
      teachingPeriod: "S2",
    });
    expect(noRule).toEqual({
      status: "no_se_puede_comprobar",
      citations: [],
      reason: "no_applicable_sourced_rule",
    });

    const partialPolicy = makeRule({
      id: "rule-s1-only",
      params: { compatible: { S1: ["S1"] } },
    });
    const undefinedPeriod = evaluatePeriodCompatibility({
      rules: [partialPolicy],
      asOf: AS_OF,
      scope: SCOPE,
      mobilityPeriod: "S2",
      teachingPeriod: "S1",
    });
    expect(undefinedPeriod.status).toBe("no_se_puede_comprobar");
    expect(undefinedPeriod.reason).toBe("period_not_defined");
    expect(undefinedPeriod.citations[0]?.ruleId).toBe("rule-s1-only");
  });

  it("respects superseded rule versions and never revives an expired predecessor", () => {
    const oldRule = makeRule({
      id: "rule-v1",
      validFrom: "2026-09-01",
      validUntil: null,
      params: { compatible: { S1: ["S1"] } },
    });
    const newExpiredRule = makeRule({
      id: "rule-v2",
      previousId: "rule-v1",
      validFrom: "2026-10-01",
      validUntil: "2026-10-31",
      params: { compatible: { S1: ["S1", "anual"] } },
    });

    const result = evaluatePeriodCompatibility({
      rules: [newExpiredRule, oldRule],
      asOf: AS_OF,
      scope: SCOPE,
      mobilityPeriod: "S1",
      teachingPeriod: "S2",
    });
    expect(result).toEqual({
      status: "no_se_puede_comprobar",
      citations: [],
      reason: "no_applicable_sourced_rule",
    });
  });
});

describe("evaluateLanguageCompatibility", () => {
  const declaredRule = makeRule({
    id: "rule-lang-declared",
    type: "language",
    params: { evidence: "declared_or_accredited", match: "any" },
    sourceUrl: "https://origin.example.test/idioma",
    sourceQuote:
      "El estudiante puede cursar asignaturas en sus idiomas declarados.",
  });

  const accreditedRule = makeRule({
    id: "rule-lang-accredited",
    type: "language",
    params: { evidence: "accredited", match: "any" },
    sourceUrl: "https://origin.example.test/idioma-acreditado",
    sourceQuote: "Se requiere acreditación oficial del idioma de impartición.",
  });

  it("evaluates declared_or_accredited rules case-insensitively with citations", () => {
    const ok = evaluateLanguageCompatibility({
      rules: [declaredRule],
      asOf: AS_OF,
      scope: SCOPE,
      teachingLanguages: ["inglés", "Noruego"],
      declaredLanguages: ["INGLÉS"],
    });
    expect(ok).toEqual({
      status: "compatible",
      citations: [
        {
          ruleId: "rule-lang-declared",
          type: "language",
          verdict: "cumple",
          sourceUrl: declaredRule.sourceUrl,
          sourceQuote: declaredRule.sourceQuote,
        },
      ],
    });

    const mismatch = evaluateLanguageCompatibility({
      rules: [declaredRule],
      asOf: AS_OF,
      scope: SCOPE,
      teachingLanguages: ["Alemán"],
      declaredLanguages: ["Inglés"],
    });
    expect(mismatch).toEqual({
      status: "no_compatible",
      citations: [
        {
          ruleId: "rule-lang-declared",
          type: "language",
          verdict: "no_cumple",
          sourceUrl: declaredRule.sourceUrl,
          sourceQuote: declaredRule.sourceQuote,
        },
      ],
    });
  });

  it("abstains as desconocido when course languages or student languages are unknown", () => {
    const unknownCourseLang = evaluateLanguageCompatibility({
      rules: [declaredRule],
      asOf: AS_OF,
      scope: SCOPE,
      teachingLanguages: [],
      declaredLanguages: ["Inglés"],
    });
    expect(unknownCourseLang.status).toBe("desconocido");
    expect(unknownCourseLang.reason).toBe("missing_data");

    const unknownStudentLang = evaluateLanguageCompatibility({
      rules: [declaredRule],
      asOf: AS_OF,
      scope: SCOPE,
      teachingLanguages: ["Alemán"],
      declaredLanguages: [],
    });
    expect(unknownStudentLang.status).toBe("desconocido");
    expect(unknownStudentLang.reason).toBe("missing_data");
  });

  it("keeps accredited-only rules as desconocido when accredited languages are not known", () => {
    const unknownAccreditation = evaluateLanguageCompatibility({
      rules: [accreditedRule],
      asOf: AS_OF,
      scope: SCOPE,
      teachingLanguages: ["Inglés"],
      declaredLanguages: ["Inglés"],
    });
    expect(unknownAccreditation.status).toBe("desconocido");
    expect(unknownAccreditation.reason).toBe("missing_data");

    const withAccreditation = evaluateLanguageCompatibility({
      rules: [accreditedRule],
      asOf: AS_OF,
      scope: SCOPE,
      teachingLanguages: ["Inglés"],
      declaredLanguages: [],
      accreditedLanguages: ["Inglés"],
    });
    expect(withAccreditation.status).toBe("compatible");
  });

  it("returns no_se_puede_comprobar when no applicable language rule exists", () => {
    expect(
      evaluateLanguageCompatibility({
        rules: [],
        asOf: AS_OF,
        scope: SCOPE,
        teachingLanguages: ["Alemán"],
        declaredLanguages: ["Inglés"],
      }),
    ).toEqual({
      status: "no_se_puede_comprobar",
      citations: [],
      reason: "no_applicable_sourced_rule",
    });
  });
});

describe("aggregateDimensionCompatibility", () => {
  const citation = {
    ruleId: "r-1",
    type: "period" as const,
    verdict: "cumple" as const,
    sourceUrl: "https://origin.example.test/r",
    sourceQuote: "Cita literal.",
  };

  it("prioritizes compatible > desconocido > no_se_puede_comprobar > no_compatible and deduplicates citations", () => {
    const compat = aggregateDimensionCompatibility([
      {
        status: "no_compatible",
        citations: [{ ...citation, verdict: "no_cumple" }],
      },
      { status: "compatible", citations: [citation] },
    ]);
    expect(compat.status).toBe("compatible");
    expect(compat.citations).toEqual([{ ...citation, verdict: "cumple" }]);

    const unknown = aggregateDimensionCompatibility([
      {
        status: "no_compatible",
        citations: [{ ...citation, verdict: "no_cumple" }],
      },
      {
        status: "desconocido",
        reason: "missing_data",
        citations: [{ ...citation, verdict: "no_se_puede_comprobar" }],
      },
    ]);
    expect(unknown.status).toBe("desconocido");
    expect(unknown.reason).toBe("missing_data");

    const allIncompatible = aggregateDimensionCompatibility([
      {
        status: "no_compatible",
        citations: [{ ...citation, verdict: "no_cumple" }],
      },
    ]);
    expect(allIncompatible.status).toBe("no_compatible");
    expect(allIncompatible.citations).toEqual([
      { ...citation, verdict: "no_cumple" },
    ]);
  });

  it("preserves conflicting outcomes, reasons and sources regardless of course order", () => {
    const missing = {
      ...citation,
      verdict: "no_se_puede_comprobar" as const,
      reason: "missing_data",
    };
    const undefinedPeriod = { ...missing, reason: "period_not_defined" };
    const otherSource = { ...missing, sourceQuote: "Otra cita." };
    const excluded = {
      ...citation,
      ruleId: "r-2",
      verdict: "no_cumple" as const,
    };
    const items = [
      { status: "no_compatible" as const, citations: [excluded] },
      { status: "desconocido" as const, citations: [missing, otherSource] },
      {
        status: "no_se_puede_comprobar" as const,
        citations: [undefinedPeriod],
      },
      { status: "compatible" as const, citations: [citation, { ...citation }] },
    ];
    const result = aggregateScreeningCompatibility(items);
    expect(result).toEqual({
      status: "compatible",
      citations: [citation, missing, otherSource, undefinedPeriod, excluded],
    });
    expect(aggregateScreeningCompatibility(items.reverse())).toEqual(result);
  });
});
