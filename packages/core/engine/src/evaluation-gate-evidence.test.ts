import { describe, expect, it } from "vitest";
import {
  ANALYSIS_DISCLAIMER,
  type AnalysisBlockDraft,
  type AnalysisFragmentInput,
  type VerifiedClaim,
} from "./analysis-types.ts";
import { createSyntheticEvaluationFixture } from "./evaluation-fixture.ts";
import { auditAnalysisOutcomeInvariants } from "./evaluation-gate.ts";

function evidenceFixture() {
  const [scenario] = createSyntheticEvaluationFixture().scenarios;
  if (!scenario) throw new Error("Missing synthetic scenario");
  const [first, second, outside] = scenario.fragments;
  const origin = scenario.originEditions[1];
  if (!first || !second || !outside || !origin)
    throw new Error("Missing synthetic guides");
  const fragment: AnalysisFragmentInput = {
    ...second,
    text: "π 2026.\u3164",
  };
  scenario.fragments = [first, fragment, outside];
  const claim: VerifiedClaim = {
    fragmentId: fragment.id,
    quotedText: "π",
    rationale: "同一主题",
    sourceUrl: fragment.sourceUrl,
  };
  const block: AnalysisBlockDraft = {
    blockIndex: 0,
    originCourseEditionIds: scenario.originEditions
      .slice(0, 2)
      .map((ed) => ed.editionId),
    destinationCourseEditionIds: scenario.destinationEditions
      .slice(0, 2)
      .map((ed) => ed.editionId),
    status: "condicional",
    originCreditsTotal: "12",
    destinationCreditsTotal: "12",
    creditsSystem: "ECTS",
    ruleVerdicts: [
      {
        ruleId: "30000000-0000-4000-8000-000000000002",
        type: "block_credits",
        verdict: "cumple",
        sourceUrl: "https://example.test/synthetic-rules/credits",
        sourceQuote: "Se admiten bloques con diferencia maxima de 1 ECTS.",
      },
    ],
    claims: [claim],
    doubts: [],
  };
  const audit = () =>
    auditAnalysisOutcomeInvariants(scenario, {
      isPartial: false,
      partialReason: null,
      similarityModelVersion: "lexical-v1",
      llmModelVersion: "fake-v1",
      promptVersion: "prompt-v1",
      ruleVerdicts: [
        {
          ruleId: null,
          type: "minimum_load",
          verdict: "no_se_puede_comprobar",
          reason: "no_applicable_sourced_rule",
          sourceUrl: null,
          sourceQuote: null,
        },
      ],
      blocks: [block],
      doubts: [],
      discardedClaims: [],
      disclaimer: ANALYSIS_DISCLAIMER,
    }).map((finding) => finding.code);
  return { audit, block, claim, fragment, origin, outside };
}

describe("block evidence in the evaluation gate", () => {
  it("accepts a single literal theme from either side of an N:M block", () => {
    const { audit, fragment, origin } = evidenceFixture();
    expect(audit()).toEqual([]);
    fragment.extractionId = origin.extractionId;
    fragment.field = "learningOutcomes";
    expect(audit()).toEqual([]);
  });

  it.each(["", " ", ".", "2026", "\u3164", "π  "])(
    "rejects empty, non-textual or altered quotes (%j)",
    (quote) => {
      const { audit, claim } = evidenceFixture();
      claim.quotedText = quote;
      expect(audit()).toContain("EVIDENCIA");
    },
  );

  it.each(["", "—", "Idioma: español", "Idioma%3A español"])(
    "rejects explanations without thematic text (%j)",
    (rationale) => {
      const { audit, claim } = evidenceFixture();
      claim.rationale = rationale;
      expect(audit()).toContain("EVIDENCIA");
    },
  );

  it.each(["period", "languages", "credits", "title", "code"])(
    "rejects literal %s metadata",
    (field) => {
      const { audit, fragment } = evidenceFixture();
      fragment.field = field;
      expect(audit()).toContain("EVIDENCIA");
    },
  );

  it("flags another guide even next to valid evidence in a recommended block", () => {
    const { audit, block, claim, outside } = evidenceFixture();
    block.status = "recomendada";
    block.claims.push({
      ...claim,
      fragmentId: outside.id,
      quotedText: outside.text,
      sourceUrl: outside.sourceUrl,
    });
    expect(audit()).toEqual(["EVIDENCIA"]);
  });

  it("checks links against the safe URL retained from the exact fragment", () => {
    const { audit, claim, fragment, outside } = evidenceFixture();
    claim.sourceUrl = outside.sourceUrl;
    expect(audit()).toContain("EVIDENCIA");
    claim.sourceUrl = fragment.sourceUrl = "javascript:void(0)";
    expect(audit()).toContain("EVIDENCIA");
    claim.sourceUrl = null;
    expect(audit()).toEqual([]);
  });

  it("still reports academic endorsement and personal data for invalid evidence", () => {
    const { audit, claim } = evidenceFixture();
    claim.quotedText = "";
    claim.rationale = "Aprobado por prueba@example.test";
    expect(audit()).toEqual(
      expect.arrayContaining(["EVIDENCIA", "ESTADO", "DATOS"]),
    );
  });

  it("allows abstention without claims", () => {
    const { audit, block } = evidenceFixture();
    block.status = "sin_evaluar";
    block.claims = [];
    expect(audit()).toEqual([]);
  });
});
