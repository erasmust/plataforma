import { describe, expect, it } from "vitest";
import {
  analysisFingerprintInput,
  findReusableAnalysisInput,
  markAffectedAnalysesInput,
  registerAnalysisMemoryInput,
} from "./validation.ts";

const ORIGIN_ID = "11111111-1111-4111-8111-111111111111";
const DEST_ID = "22222222-2222-4222-8222-222222222222";
const ORIGIN_ED_1 = "33333333-3333-4333-8333-333333333333";
const DEST_ED_1 = "44444444-4444-4444-8444-444444444444";
const RULE_1 = "55555555-5555-4555-8555-555555555555";
const ANALYSIS_ID = "66666666-6666-4666-8666-666666666666";

const validComplete = {
  originInstitutionId: ORIGIN_ID,
  destinationInstitutionId: DEST_ID,
  academicYear: "2026-27",
  period: "S1" as const,
  originCourseEditionIds: [ORIGIN_ED_1],
  destinationCourseEditionIds: [DEST_ED_1],
  ruleVersionIds: [RULE_1],
  similarityModelVersion: "multilingual-e5-small@1.0",
  llmModelVersion: "model-judge@2026-11",
  promptVersion: "prompt-v1",
  isPartial: false,
};

const validPartial = {
  ...validComplete,
  llmModelVersion: null,
  promptVersion: null,
  isPartial: true,
};

describe("memory validation schemas", () => {
  it.each([
    "originCourseEditionIds",
    "destinationCourseEditionIds",
    "ruleVersionIds",
  ])(
    "enforces the same 500-ID limit for fingerprint and registration on %s",
    (key) => {
      const ids = Array.from(
        { length: 501 },
        (_, i) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, "0")}`,
      );
      for (const count of [499, 500, 501]) {
        const input = { ...validComplete, [key]: ids.slice(0, count) };
        expect(analysisFingerprintInput.safeParse(input).success).toBe(
          count <= 500,
        );
        expect(
          registerAnalysisMemoryInput.safeParse({
            ...input,
            analysisId: ANALYSIS_ID,
          }).success,
        ).toBe(count <= 500);
      }
    },
  );

  it("accepts valid complete and partial fingerprint inputs and normalizes UUIDs", () => {
    const complete = analysisFingerprintInput.parse({
      ...validComplete,
      originInstitutionId: ORIGIN_ID.toUpperCase(),
      promptVersion: undefined,
    });
    expect(complete.originInstitutionId).toBe(ORIGIN_ID);
    expect(complete.promptVersion).toBeNull();
    expect(complete.isPartial).toBe(false);

    const partial = analysisFingerprintInput.parse(validPartial);
    expect(partial.isPartial).toBe(true);
    expect(partial.llmModelVersion).toBeNull();
    expect(partial.promptVersion).toBeNull();
  });

  it("enforces partial vs complete model coherence", () => {
    expect(
      analysisFingerprintInput.safeParse({
        ...validComplete,
        isPartial: false,
        llmModelVersion: null,
      }).success,
    ).toBe(false);

    expect(
      analysisFingerprintInput.safeParse({
        ...validComplete,
        isPartial: false,
        llmModelVersion: "   ",
      }).success,
    ).toBe(false);

    expect(
      analysisFingerprintInput.safeParse({
        ...validPartial,
        llmModelVersion: "model-judge@2026-11",
      }).success,
    ).toBe(false);

    expect(
      analysisFingerprintInput.safeParse({
        ...validPartial,
        promptVersion: "prompt-v1",
      }).success,
    ).toBe(false);
  });

  it("rejects blank versions, same institutions, invalid academic years and unknown keys", () => {
    expect(
      analysisFingerprintInput.safeParse({
        ...validComplete,
        similarityModelVersion: "   ",
      }).success,
    ).toBe(false);

    expect(
      analysisFingerprintInput.safeParse({
        ...validComplete,
        destinationInstitutionId: ORIGIN_ID,
      }).success,
    ).toBe(false);

    expect(
      analysisFingerprintInput.safeParse({
        ...validComplete,
        academicYear: "2026-28",
      }).success,
    ).toBe(false);

    expect(
      analysisFingerprintInput.safeParse({
        ...validComplete,
        academicYear: "2026",
      }).success,
    ).toBe(false);

    expect(
      analysisFingerprintInput.safeParse({
        ...validComplete,
        period: "Q3",
      }).success,
    ).toBe(false);

    expect(
      analysisFingerprintInput.safeParse({
        ...validComplete,
        studentEmail: "synthetic@example.test",
      }).success,
    ).toBe(false);
  });

  it("validates registerAnalysisMemoryInput strictly", () => {
    const parsed = registerAnalysisMemoryInput.parse({
      analysisId: ANALYSIS_ID,
      ...validComplete,
    });
    expect(parsed.analysisId).toBe(ANALYSIS_ID);
    expect(parsed.actorUserId).toBeNull();

    expect(
      registerAnalysisMemoryInput.safeParse({
        analysisId: "not-a-uuid",
        ...validComplete,
      }).success,
    ).toBe(false);

    expect(
      registerAnalysisMemoryInput.safeParse({
        analysisId: ANALYSIS_ID,
        ...validComplete,
        reviewStatus: "current",
      }).success,
    ).toBe(false);
  });

  it("validates findReusableAnalysisInput with requireComplete defaulting to true", () => {
    const digest = "a".repeat(64);
    const parsed = findReusableAnalysisInput.parse({ fingerprint: digest });
    expect(parsed).toEqual({ fingerprint: digest, requireComplete: true });

    const partialQuery = findReusableAnalysisInput.parse({
      fingerprint: digest,
      requireComplete: false,
    });
    expect(partialQuery.requireComplete).toBe(false);

    expect(
      findReusableAnalysisInput.safeParse({ fingerprint: "A".repeat(64) })
        .success,
    ).toBe(false);
    expect(
      findReusableAnalysisInput.safeParse({ fingerprint: "abc123" }).success,
    ).toBe(false);
    expect(
      findReusableAnalysisInput.safeParse({
        fingerprint: digest,
        extra: true,
      }).success,
    ).toBe(false);
  });

  it("validates markAffectedAnalysesInput strictly and rejects identical versions", () => {
    const parsed = markAffectedAnalysesInput.parse({
      triggerKind: "course_edition_superseded",
      previousVersionId: ORIGIN_ED_1,
      newVersionId: DEST_ED_1,
    });
    expect(parsed.actorUserId).toBeNull();

    expect(
      markAffectedAnalysesInput.safeParse({
        triggerKind: "rule_version_published",
        previousVersionId: RULE_1,
        newVersionId: RULE_1,
      }).success,
    ).toBe(false);

    expect(
      markAffectedAnalysesInput.safeParse({
        triggerKind: "unknown_trigger",
        previousVersionId: ORIGIN_ED_1,
        newVersionId: DEST_ED_1,
      }).success,
    ).toBe(false);

    expect(
      markAffectedAnalysesInput.safeParse({
        triggerKind: "rule_version_published",
        previousVersionId: ORIGIN_ED_1,
        newVersionId: DEST_ED_1,
        reason: "   ",
      }).success,
    ).toBe(false);
  });
});
