import type { RuleRecord } from "@ea/institutions";
import { describe, expect, it } from "vitest";
import {
  analysisEvaluationDigest,
  CANDIDATE_ORDER_VERSION,
} from "./analysis-evaluation.ts";
import {
  type AnalysisCreditConversion,
  DEFAULT_ANALYSIS_TOP_K,
  DEFAULT_SIMILARITY_MODEL_VERSION,
} from "./analysis-types.ts";

type EvaluationInput = Parameters<typeof analysisEvaluationDigest>[0];

const languageRule: RuleRecord = {
  id: "rule-language",
  institutionId: "institution-origin",
  centreId: null,
  degreeId: null,
  studyPlanId: null,
  previousId: null,
  type: "language",
  status: "published",
  params: { evidence: "declared_or_accredited", match: "any" },
  validFrom: "2026-09-01",
  validUntil: null,
  sourceUrl: "https://example.test/language-rule",
  sourceQuote: "El estudiante puede declarar el idioma docente.",
};

const input = {
  scope: {
    institutionId: "institution-origin",
    centreId: "centre-origin",
    degreeId: "degree-origin",
    studyPlanId: "plan-origin",
  },
  asOf: "2026-10-15",
  rules: [languageRule],
  destinations: [
    { editionId: "edition-a", languages: ["Inglés"] },
    { editionId: "edition-b", languages: ["Alemán"] },
  ],
  declared: ["Inglés"],
} satisfies EvaluationInput;

const conversion: AnalysisCreditConversion = {
  fromSystem: "test-units",
  toSystem: "ECTS",
  numerator: "2",
  denominator: "1",
  sourceUrl: "https://example.test/credits",
  sourceQuote: "La tabla indica la equivalencia por unidad y por semestre.",
};

describe("analysisEvaluationDigest", () => {
  it("does not match results ranked before the academic glossary", () => {
    // Digest of the same input on the version without a candidate order.
    expect(analysisEvaluationDigest(input)).not.toBe(
      "54cc2c96135c8daa22ce84472ae3ed7a6a5b1b90f9815836568b1e0d60459693",
    );
    // The stored vectors keep their own version.
    expect(DEFAULT_SIMILARITY_MODEL_VERSION).toBe("base-lexical-v1");
    expect(CANDIDATE_ORDER_VERSION).toBeGreaterThan(1);
  });

  it.each([
    ["case and whitespace variants", [" INGLÉS "]],
    ["an additional language with no matching edition", ["Italiano", "Inglés"]],
  ] as const)("shares the digest for %s", (_label, declared) => {
    expect(analysisEvaluationDigest({ ...input, declared })).toBe(
      analysisEvaluationDigest(input),
    );
  });

  it("ignores the destination list order", () => {
    expect(
      analysisEvaluationDigest({
        ...input,
        destinations: [...input.destinations].reverse(),
      }),
    ).toBe(analysisEvaluationDigest(input));
  });

  it("ignores the condition key order", () => {
    expect(
      analysisEvaluationDigest({
        ...input,
        conditions: { coordinator_exception: true, extra_load: null },
      }),
    ).toBe(
      analysisEvaluationDigest({
        ...input,
        conditions: { extra_load: null, coordinator_exception: true },
      }),
    );
  });

  it("distinguishes true, false and unknown condition values", () => {
    const digests = [true, false, null].map((coordinator_exception) =>
      analysisEvaluationDigest({
        ...input,
        conditions: { coordinator_exception },
      }),
    );
    expect(new Set(digests).size).toBe(3);
  });

  it("distinguishes which edition passes language screening", () => {
    expect(
      analysisEvaluationDigest({ ...input, declared: ["Alemán"] }),
    ).not.toBe(analysisEvaluationDigest(input));
  });

  it("keeps per-edition verdicts when the same N:M destinations remain eligible", () => {
    const undeclared = { ...input, declared: [] };

    // Both profiles leave one edition compatible and the other unknown.
    // Neither edition is excluded, and the block-level language verdict agrees.
    expect(
      analysisEvaluationDigest({ ...undeclared, accredited: ["Inglés"] }),
    ).not.toBe(
      analysisEvaluationDigest({ ...undeclared, accredited: ["Alemán"] }),
    );
  });

  it("distinguishes unknown, absent and matching accreditation", () => {
    const accreditedOnly: EvaluationInput = {
      ...input,
      rules: [
        {
          ...languageRule,
          params: { evidence: "accredited", match: "any" },
          sourceQuote: "El idioma docente requiere acreditación.",
        },
      ],
    };
    const unknown = analysisEvaluationDigest(accreditedOnly);
    const noAccreditation = analysisEvaluationDigest({
      ...accreditedOnly,
      accredited: [],
    });
    const matching = analysisEvaluationDigest({
      ...accreditedOnly,
      accredited: ["Inglés"],
    });

    expect(new Set([unknown, noAccreditation, matching]).size).toBe(3);
    expect(
      analysisEvaluationDigest({ ...accreditedOnly, declared: ["Alemán"] }),
    ).toBe(unknown);
  });

  it("distinguishes unknown teaching language from a known mismatch", () => {
    const unknownTeaching = {
      ...input,
      destinations: [
        { editionId: "edition-a", languages: ["Inglés"] },
        { editionId: "edition-b", languages: [] },
      ],
    };

    expect(analysisEvaluationDigest(unknownTeaching)).not.toBe(
      analysisEvaluationDigest(input),
    );
  });

  it.each([
    ["study plan", { studyPlanId: "plan-other" }],
    ["centre", { centreId: "centre-other" }],
    ["degree", { degreeId: "degree-other" }],
  ] as const)(
    "distinguishes the %s even with the same language verdicts",
    (_label, scope) => {
      expect(
        analysisEvaluationDigest({
          ...input,
          scope: { ...input.scope, ...scope },
        }),
      ).not.toBe(analysisEvaluationDigest(input));
    },
  );

  it("distinguishes candidate limits and treats the omitted limit as the default", () => {
    const bothEligible = { ...input, declared: ["Inglés", "Alemán"] };

    expect(analysisEvaluationDigest({ ...bothEligible, topK: 1 })).not.toBe(
      analysisEvaluationDigest({ ...bothEligible, topK: 2 }),
    );
    expect(
      analysisEvaluationDigest({ ...input, topK: DEFAULT_ANALYSIS_TOP_K }),
    ).toBe(analysisEvaluationDigest(input));
  });

  it.each([
    ["amount", { amount: "24", system: "ECTS" }],
    ["credit system", { amount: "30", system: "test-units" }],
  ] as const)(
    "distinguishes the reference load %s",
    (_label, referenceLoad) => {
      expect(analysisEvaluationDigest({ ...input, referenceLoad })).not.toBe(
        analysisEvaluationDigest({
          ...input,
          referenceLoad: { amount: "30", system: "ECTS" },
        }),
      );
    },
  );

  it("distinguishes different conversion ratios for the same pair of systems", () => {
    expect(
      analysisEvaluationDigest({ ...input, creditConversions: [conversion] }),
    ).not.toBe(
      analysisEvaluationDigest({
        ...input,
        creditConversions: [{ ...conversion, numerator: "3" }],
      }),
    );
  });

  it("separates conflicting conversions from a single ratio regardless of order", () => {
    const alternative = { ...conversion, numerator: "3" };
    const conflicting = analysisEvaluationDigest({
      ...input,
      creditConversions: [conversion, alternative],
    });
    expect(conflicting).not.toBe(
      analysisEvaluationDigest({ ...input, creditConversions: [conversion] }),
    );
    expect(conflicting).toBe(
      analysisEvaluationDigest({
        ...input,
        creditConversions: [alternative, conversion],
      }),
    );
  });
  it("keeps the authority for a conversion in the fingerprint", () => {
    expect(
      analysisEvaluationDigest({ ...input, creditConversions: [conversion] }),
    ).not.toBe(
      analysisEvaluationDigest({
        ...input,
        creditConversions: [
          { ...conversion, sourceQuote: "Otra cita académica." },
        ],
      }),
    );
  });
});
