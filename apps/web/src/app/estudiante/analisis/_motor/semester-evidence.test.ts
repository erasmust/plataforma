import {
  createAiPort,
  createInMemoryAiPortStore,
  FakeAiAdapter,
} from "@ea/ai-port";
import {
  type AnalysisEditionInput,
  computeDestinationAnalysis,
} from "@ea/engine";
import { describe, expect, it } from "vitest";
import { rehearseSemester, type SemesterInput } from "./semester";

const placement = {
  offerId: "offer",
  campusId: "north",
  destinationInstitutionId: "away",
  academicYear: "2026-27",
};
const scope = {
  institutionId: "home",
  centreId: null,
  degreeId: "degree",
  studyPlanId: null,
};

function edition(n: number): AnalysisEditionInput {
  return {
    editionId: `10000000-0000-4000-8000-00000000000${n}`,
    code: `DB${n}`,
    courseId: `course-${n}`,
    institutionId: n === 1 ? "home" : "away",
    academicYear: placement.academicYear,
    title: "SQL",
    contents: "Relational calculus and SQL joins.",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodNormalized: "S1",
    periodRaw: "S1",
    languages: ["en"],
    learningOutcomes: null,
    extractionId: `20000000-0000-4000-8000-00000000000${n}`,
    fieldFragmentRefs: {},
    sourceUrl: `https://example.org/guide/${n}`,
  };
}

const common = {
  ...scope,
  previousId: null,
  status: "published" as const,
  validFrom: "2026-01-01",
  validUntil: null,
  sourceUrl: "https://example.org/rules",
};
const origin = edition(1);
const destinations = [edition(2), edition(3)];
const input: SemesterInput = {
  placement,
  scope,
  selectedOriginCourseIds: [origin.courseId],
  originEditions: [origin],
  destinationEditions: destinations,
  mobilityPeriod: "S1",
  studentLanguages: ["en"],
  asOf: "2026-09-10",
  links: destinations.map(({ editionId }) => ({
    ...placement,
    editionId,
    period: "S1",
    sourceQuote: "SQL at North in S1.",
    sourceUrl: "https://example.org/offer",
  })),
  rules: [
    {
      ...common,
      id: "language",
      type: "language",
      params: { evidence: "declared_or_accredited", match: "any" },
      sourceQuote: "Teaching language must be declared.",
    },
    {
      ...common,
      id: "period",
      type: "period",
      params: { compatible: { S1: ["S1"] } },
      sourceQuote: "Only S1 for S1.",
    },
    {
      ...common,
      id: "credits",
      type: "block_credits",
      params: { system: "ECTS", tolerance: "0" },
      sourceQuote: "Equal ECTS.",
    },
  ],
};

// Run one synthetic judgment per combination. An evaluation of the first
// assignment cannot be carried across to its alternative, even on an exact tie.
async function evaluatePair(destination: AnalysisEditionInput, quote: string) {
  const fragments = [origin, destination].map((e, i) => ({
    id: `30000000-0000-4000-8000-00000000000${i}`,
    extractionId: e.extractionId,
    sourceUrl: e.sourceUrl,
    field: "contents",
    text: e.contents ?? "",
  }));
  const aiPort = createAiPort({
    config: {
      aiEnabled: true,
      monthlyBudgetMicroEur: 1000000,
      budgetWarningRatio: 0.8,
    },
    store: createInMemoryAiPortStore(),
    adapter: new FakeAiAdapter({
      onGenerateStructured: () => ({
        blocks: [
          {
            originCourseEditionIds: [origin.editionId],
            destinationCourseEditionIds: [destination.editionId],
            proposedStatus: "recomendada",
            claims: fragments.map((f) => ({
              fragmentId: f.id,
              quotedText: quote,
              rationale: "Ambos temarios incluyen consultas SQL.",
            })),
          },
        ],
        doubts: [],
      }),
    }),
  });
  return computeDestinationAnalysis({
    ...input,
    destinationEditions: [destination],
    aiPort,
    fragments,
  });
}

describe("M7-02 semester evidence", () => {
  it.each([
    { creditsValue: "0" },
    { creditsValue: "" },
    { creditsValue: "1.0000000000000000001" },
    { creditsSystem: " " },
  ])(
    "reports unusable credits before the cut and allocation: %o",
    (invalid) => {
      const bad = { ...edition(2), ...invalid };
      const result = rehearseSemester({
        ...input,
        topK: 1,
        destinationEditions: [bad, edition(3)],
      });
      expect(result.initial?.destinations).toEqual([edition(3)]);
      expect(result.initial?.uncoveredCourseIds).toEqual([]);
      expect(result.creditIssues).toEqual([
        { code: "unsupported_credit_precision", editionId: bad.editionId },
      ]);
      const empty = rehearseSemester({ ...input, destinationEditions: [bad] });
      expect(empty.initial).toBeNull();
      expect(empty.creditIssues).toEqual(result.creditIssues);
    },
  );

  it("does not reserve a place for an invalid origin or mix origin periods", () => {
    const other = { ...edition(4), institutionId: "home" };
    const later = {
      ...edition(5),
      institutionId: "home",
      periodNormalized: "S2" as const,
    };
    const result = rehearseSemester({
      ...input,
      originEditions: [{ ...origin, creditsValue: "0" }, other, later],
      selectedOriginCourseIds: [
        origin.courseId,
        other.courseId,
        later.courseId,
      ],
      topK: 1,
    });
    expect(result.initial?.origins).toEqual([other]);
    expect(result.initial?.uncoveredCourseIds).toEqual([
      origin.courseId,
      later.courseId,
    ]);
    expect(result.creditIssues).toEqual([
      { code: "unsupported_credit_precision", editionId: origin.editionId },
    ]);
    expect(result.missingOriginCourseIds).toEqual([later.courseId]);
    expect(result.initial?.exhaustion).toEqual([]);
  });

  it("explains the original cut and distinguishes a missing guide from exhaustion", () => {
    const second = { ...edition(4), institutionId: "home" };
    const selection = {
      ...input,
      selectedOriginCourseIds: [origin.courseId, second.courseId, "missing"],
      originEditions: [origin, second],
    };
    const limited = rehearseSemester({ ...selection, topK: 1 });
    expect(limited.missingOriginCourseIds).toEqual(["missing"]);
    expect(limited.initial?.uncoveredCourseIds).toEqual([
      second.courseId,
      "missing",
    ]);
    expect(limited.initial?.exhaustion).toMatchObject([
      { reason: "k_cut", candidatesNeeded: 2 },
    ]);
    expect(limited.alternatives).toHaveLength(0);
    const expanded = rehearseSemester({ ...selection, topK: 2 });
    expect(expanded.initial?.uncoveredCourseIds).toEqual(["missing"]);
    expect(expanded.initial?.exhaustion).toEqual([]);
    expect(expanded.alternatives[0]?.exhaustion).toMatchObject([
      { reason: "catalogue_exhausted", candidatesNeeded: null },
    ]);
  });

  it("does not add unlike units or accept an ambiguous edition identity", () => {
    const second = { ...edition(4), institutionId: "home" };
    const result = rehearseSemester({
      ...input,
      originEditions: [origin, second],
      selectedOriginCourseIds: [origin.courseId, second.courseId],
      destinationEditions: [edition(2), { ...edition(3), creditsSystem: "CP" }],
    });
    expect(result.initial?.originCredits).toEqual({
      total: "12",
      system: "ECTS",
    });
    expect(result.initial?.destinationCredits).toBeNull();
    const conflict = rehearseSemester({
      ...input,
      destinationEditions: [edition(2), { ...edition(2), courseId: "other" }],
    });
    expect(conflict.initial).toBeNull();
    expect(conflict.unverifiedEditionIds).toEqual([edition(2).editionId]);
  });

  it("keeps literal claims and verdicts attached to each independently assessed option", async () => {
    const result = rehearseSemester(input);
    expect(result.alternatives).toHaveLength(1);
    const outcomes = [];
    for (const choice of [result.initial, ...result.alternatives]) {
      const destination = choice?.destinations[0];
      if (!destination) throw new Error("Missing assignment");
      const outcome = await evaluatePair(destination, "SQL joins");
      expect(outcome.isPartial).toBe(false);
      const block = outcome.blocks[0];
      expect(block?.claims.map((c) => c.sourceUrl)).toEqual([
        origin.sourceUrl,
        destination.sourceUrl,
      ]);
      expect(block?.ruleVerdicts.map((v) => v.sourceQuote).sort()).toEqual(
        input.rules.map((r) => r.sourceQuote).sort(),
      );
      expect(choice?.blocks[0]?.status).toBe("sin_evaluar");
      outcomes.push([block?.status, block?.originCreditsTotal]);
    }
    expect(outcomes).toEqual([
      ["recomendada", "6"],
      ["recomendada", "6"],
    ]);
    const alternative = result.alternatives[0]?.destinations[0];
    if (!alternative) throw new Error("Missing alternative");
    const unsupported = await evaluatePair(alternative, "An unrelated topic");
    expect(unsupported.blocks[0]?.status).toBe("sin_evaluar");
    expect(unsupported.blocks[0]?.claims).toEqual([]);
  });

  it("retains the cited reason for exclusion and keeps unknown language distinct", () => {
    const result = rehearseSemester({
      ...input,
      destinationEditions: [
        { ...edition(2), languages: ["fr"] },
        { ...edition(3), languages: [] },
      ],
    });
    expect(result.excludedByRule[0]?.languageVerdicts[0]).toMatchObject({
      verdict: "no_cumple",
      sourceQuote: input.rules[0]?.sourceQuote,
    });
    expect(result.initial?.destinations[0]?.editionId).toBe(
      edition(3).editionId,
    );
    expect(result.initial?.blocks[0]?.status).toBe("sin_evaluar");
  });
});
