import type { RuleRecord } from "@ea/institutions";
import { describe, expect, it } from "vitest";
import {
  buildDisjointAnalysisBlocks,
  resolveHonestBlockStatus,
} from "./analysis-blocks.ts";
import type {
  AnalysisEditionInput,
  AnalysisFragmentInput,
} from "./analysis-types.ts";

const INST_ORIG = "10000000-0000-4000-8000-000000000001";
const INST_DEST = "20000000-0000-4000-8000-000000000002";
const DEGREE_ORIG = "30000000-0000-4000-8000-000000000003";

const ORIG_ED_1 = "11111111-1111-4111-8111-111111111111";
const ORIG_ED_2 = "11111111-1111-4111-8111-111111111112";
const DEST_ED_1 = "22222222-2222-4222-8222-222222222221";
const DEST_ED_2 = "22222222-2222-4222-8222-222222222222";
const DEST_ED_3 = "22222222-2222-4222-8222-222222222223";

const EXT_ORIG_1 = "aaaa0000-0000-4000-8000-000000000001";
const EXT_ORIG_2 = "aaaa0000-0000-4000-8000-000000000002";
const EXT_DEST_1 = "bbbb0000-0000-4000-8000-000000000001";
const EXT_DEST_2 = "bbbb0000-0000-4000-8000-000000000002";
const EXT_DEST_3 = "bbbb0000-0000-4000-8000-000000000003";

const FRAG_DEST_1 = "f1111111-1111-4111-8111-111111111111";
const FRAG_DEST_2 = "f2222222-2222-4222-8222-222222222222";

function makeEdition(
  overrides: Partial<AnalysisEditionInput> & {
    editionId: string;
    courseId: string;
    institutionId: string;
    code: string;
    extractionId: string;
  },
): AnalysisEditionInput {
  return {
    title: "Synthetic Course",
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: "S1",
    periodNormalized: "S1",
    languages: ["Inglés"],
    contents: "Algorithms, data structures and complexity analysis.",
    learningOutcomes: "Design efficient algorithms.",
    fieldFragmentRefs: {},
    sourceUrl: "https://example.test/guide",
    ...overrides,
  };
}

function makeRules(): RuleRecord[] {
  return [
    {
      id: "rule-credits-1",
      institutionId: INST_ORIG,
      centreId: null,
      degreeId: DEGREE_ORIG,
      studyPlanId: null,
      previousId: null,
      type: "block_credits",
      status: "published",
      params: {
        system: "ECTS",
        tolerance: "0",
        exception: { condition: "coordinator_exception", tolerance: "1" },
      },
      validFrom: "2026-01-01",
      validUntil: null,
      sourceUrl: "https://example.test/normativa-creditos",
      sourceQuote:
        "Igual número de créditos ECTS con excepción de hasta ±1 ECTS.",
    },
    {
      id: "rule-load-1",
      institutionId: INST_ORIG,
      centreId: null,
      degreeId: DEGREE_ORIG,
      studyPlanId: null,
      previousId: null,
      type: "minimum_load",
      status: "published",
      params: { mode: "fraction", numerator: "2", denominator: "3" },
      validFrom: "2026-01-01",
      validUntil: null,
      sourceUrl: "https://example.test/normativa-carga",
      sourceQuote: "Mínimo dos tercios de la carga del periodo.",
    },
    {
      id: "rule-period-1",
      institutionId: INST_ORIG,
      centreId: null,
      degreeId: DEGREE_ORIG,
      studyPlanId: null,
      previousId: null,
      type: "period",
      status: "published",
      params: {
        compatible: { S1: ["S1"], S2: ["S2"], anual: ["S1", "S2", "anual"] },
      },
      validFrom: "2026-01-01",
      validUntil: null,
      sourceUrl: "https://example.test/normativa-periodo",
      sourceQuote: "El periodo docente debe coincidir con la movilidad.",
    },
    {
      id: "rule-lang-1",
      institutionId: INST_ORIG,
      centreId: null,
      degreeId: DEGREE_ORIG,
      studyPlanId: null,
      previousId: null,
      type: "language",
      status: "published",
      params: { evidence: "declared_or_accredited", match: "any" },
      validFrom: "2026-01-01",
      validUntil: null,
      sourceUrl: "https://example.test/normativa-idioma",
      sourceQuote: "El idioma docente debe estar cubierto por el estudiante.",
    },
  ];
}

function makeFragments(): Map<string, AnalysisFragmentInput> {
  return new Map([
    [
      FRAG_DEST_1,
      {
        id: FRAG_DEST_1,
        extractionId: EXT_DEST_1,
        field: "contents",
        text: "Algorithms, graphs, dynamic programming and complexity analysis.",
        sourceUrl: "https://example.test/dest-1",
      },
    ],
    [
      FRAG_DEST_2,
      {
        id: FRAG_DEST_2,
        extractionId: EXT_DEST_2,
        field: "contents",
        text: "Software testing, CI pipelines and requirements engineering.",
        sourceUrl: "https://example.test/dest-2",
      },
    ],
  ]);
}

describe("analysis-blocks (disjoint N:M blocks, rules, and honest statuses)", () => {
  it("enforces mandatory abstention when a block has zero verified citations (AR-12)", () => {
    expect(
      resolveHonestBlockStatus({
        isPartial: false,
        proposedStatus: "recomendada",
        verifiedClaims: [],
        ruleVerdicts: [
          {
            ruleId: "r1",
            type: "block_credits",
            verdict: "cumple",
            sourceUrl: "https://example.test/r1",
            sourceQuote: "quote",
          },
        ],
        hasMissingGuides: false,
      }),
    ).toBe("sin_evaluar");

    expect(
      resolveHonestBlockStatus({
        isPartial: false,
        proposedStatus: "condicional",
        verifiedClaims: [],
        ruleVerdicts: [],
        hasMissingGuides: false,
      }),
    ).toBe("sin_evaluar");
  });

  it.each(["S1", "S2"] as const)("N:M credit checks S1 + %s", (period) => {
    const originMap = new Map<string, AnalysisEditionInput>([
      [
        ORIG_ED_1,
        makeEdition({
          editionId: ORIG_ED_1,
          courseId: "c-orig-1",
          institutionId: INST_ORIG,
          code: "ALG-6",
          creditsValue: "6",
          extractionId: EXT_ORIG_1,
        }),
      ],
    ]);
    const destMap = new Map<string, AnalysisEditionInput>([
      [
        DEST_ED_1,
        makeEdition({
          editionId: DEST_ED_1,
          courseId: "c-dest-1",
          institutionId: INST_DEST,
          code: "D-ALG-A",
          creditsValue: "3",
          extractionId: EXT_DEST_1,
        }),
      ],
      [
        DEST_ED_2,
        makeEdition({
          editionId: DEST_ED_2,
          courseId: "c-dest-2",
          institutionId: INST_DEST,
          code: "D-ALG-B",
          periodRaw: period,
          periodNormalized: period,
          creditsValue: "3",
          extractionId: EXT_DEST_2,
        }),
      ],
    ]);

    const result = buildDisjointAnalysisBlocks({
      proposedBlocks: [
        {
          originCourseEditionIds: [ORIG_ED_1],
          destinationCourseEditionIds: [DEST_ED_1, DEST_ED_2],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: FRAG_DEST_1,
              quotedText: "graphs, dynamic programming",
              rationale: "El temario cubre grafos y programación dinámica.",
            },
          ],
        },
      ],
      originEditionsById: originMap,
      destinationEditionsById: destMap,
      fragmentsById: makeFragments(),
      rules: makeRules(),
      asOf: "2026-10-01",
      scope: {
        institutionId: INST_ORIG,
        centreId: null,
        degreeId: DEGREE_ORIG,
        studyPlanId: null,
      },
      mobilityPeriod: "S1",
      studentLanguages: ["Inglés"],
      referenceLoad: { amount: "9", system: "ECTS" },
      isPartial: false,
    });

    expect(result.blocks).toHaveLength(1);
    const block = result.blocks[0];
    expect(block?.originCreditsTotal).toBe("6");
    expect(block?.destinationCreditsTotal).toBe("6");
    expect(block?.creditsSystem).toBe("ECTS");
    // The block is only as good as its S2 course for a mobility in S1.
    expect(block?.status).toBe(period === "S1" ? "recomendada" : "condicional");
    expect(block?.ruleVerdicts.find((v) => v.type === "period")?.verdict).toBe(
      period === "S1" ? "cumple" : "no_cumple",
    );
    expect(block?.claims).toHaveLength(1);
    expect(
      block?.ruleVerdicts.find((v) => v.type === "block_credits")?.verdict,
    ).toBe("cumple");
    // 6 >= 2/3 of 9 -> minimum_load cumple
    expect(result.analysisRuleVerdicts[0]?.verdict).toBe("cumple");
  });

  it("prevents double-counting by rejecting origin or destination editions already assigned to an earlier block", () => {
    const originMap = new Map<string, AnalysisEditionInput>([
      [
        ORIG_ED_1,
        makeEdition({
          editionId: ORIG_ED_1,
          courseId: "c-orig-1",
          institutionId: INST_ORIG,
          code: "O1",
          creditsValue: "6",
          extractionId: EXT_ORIG_1,
        }),
      ],
      [
        ORIG_ED_2,
        makeEdition({
          editionId: ORIG_ED_2,
          courseId: "c-orig-2",
          institutionId: INST_ORIG,
          code: "O2",
          creditsValue: "6",
          extractionId: EXT_ORIG_2,
        }),
      ],
    ]);
    const destMap = new Map<string, AnalysisEditionInput>([
      [
        DEST_ED_1,
        makeEdition({
          editionId: DEST_ED_1,
          courseId: "c-dest-1",
          institutionId: INST_DEST,
          code: "D1",
          creditsValue: "6",
          extractionId: EXT_DEST_1,
        }),
      ],
      [
        DEST_ED_2,
        makeEdition({
          editionId: DEST_ED_2,
          courseId: "c-dest-2",
          institutionId: INST_DEST,
          code: "D2",
          creditsValue: "6",
          extractionId: EXT_DEST_2,
        }),
      ],
    ]);

    const result = buildDisjointAnalysisBlocks({
      proposedBlocks: [
        {
          originCourseEditionIds: [ORIG_ED_1],
          destinationCourseEditionIds: [DEST_ED_1],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: FRAG_DEST_1,
              quotedText: "complexity analysis",
              rationale: "Coincide el temario de complejidad.",
            },
          ],
        },
        {
          // Attempts to reuse DEST_ED_1 (double counting!) alongside ORIG_ED_2.
          originCourseEditionIds: [ORIG_ED_2],
          destinationCourseEditionIds: [DEST_ED_1],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: FRAG_DEST_1,
              quotedText: "complexity analysis",
              rationale: "Reutilización indebida.",
            },
          ],
        },
        {
          // Attempts to reuse ORIG_ED_1 with DEST_ED_2.
          originCourseEditionIds: [ORIG_ED_1],
          destinationCourseEditionIds: [DEST_ED_2],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: FRAG_DEST_2,
              quotedText: "Software testing",
              rationale: "Reutilización indebida de origen.",
            },
          ],
        },
      ],
      originEditionsById: originMap,
      destinationEditionsById: destMap,
      fragmentsById: makeFragments(),
      rules: makeRules(),
      asOf: "2026-10-01",
      scope: {
        institutionId: INST_ORIG,
        centreId: null,
        degreeId: DEGREE_ORIG,
        studyPlanId: null,
      },
      mobilityPeriod: "S1",
      studentLanguages: ["Inglés"],
      referenceLoad: { amount: "30", system: "ECTS" },
      isPartial: false,
    });

    // Only the first block survives; duplicate blocks are dropped and flagged.
    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0]?.originCourseEditionIds).toEqual([ORIG_ED_1]);
    expect(result.blocks[0]?.destinationCourseEditionIds).toEqual([DEST_ED_1]);
    expect(
      result.analysisDoubts.some(
        (d) => d.code === "duplicate_edition_prevented",
      ),
    ).toBe(true);
    // Proposal total is 6 ECTS (not 12!), so 6 < 2/3 of 30 -> no_cumple.
    expect(result.analysisRuleVerdicts[0]?.verdict).toBe("no_cumple");
  });

  it("downgrades a block to sin_evaluar when all LLM citations are hallucinated, and caps at condicional when a rule is not met", () => {
    const originMap = new Map<string, AnalysisEditionInput>([
      [
        ORIG_ED_1,
        makeEdition({
          editionId: ORIG_ED_1,
          courseId: "c-orig-1",
          institutionId: INST_ORIG,
          code: "O1",
          creditsValue: "4.35",
          extractionId: EXT_ORIG_1,
        }),
      ],
      [
        ORIG_ED_2,
        makeEdition({
          editionId: ORIG_ED_2,
          courseId: "c-orig-2",
          institutionId: INST_ORIG,
          code: "O2",
          creditsValue: "6",
          extractionId: EXT_ORIG_2,
        }),
      ],
    ]);
    const destMap = new Map<string, AnalysisEditionInput>([
      [
        DEST_ED_1,
        makeEdition({
          editionId: DEST_ED_1,
          courseId: "c-dest-1",
          institutionId: INST_DEST,
          code: "D1",
          creditsValue: "5.35", // +1 ECTS within exception -> condition_unknown
          extractionId: EXT_DEST_1,
        }),
      ],
      [
        DEST_ED_3,
        makeEdition({
          editionId: DEST_ED_3,
          courseId: "c-dest-3",
          institutionId: INST_DEST,
          code: "D3",
          creditsValue: "6",
          extractionId: EXT_DEST_3,
        }),
      ],
    ]);

    const result = buildDisjointAnalysisBlocks({
      proposedBlocks: [
        {
          // Valid citation, but ±1 ECTS exception condition is unknown -> condicional.
          originCourseEditionIds: [ORIG_ED_1],
          destinationCourseEditionIds: [DEST_ED_1],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: FRAG_DEST_1,
              quotedText: "dynamic programming",
              rationale: "Incluye programación dinámica.",
            },
          ],
        },
        {
          // Hallucinated citation -> discarded -> zero verified citations -> sin_evaluar.
          originCourseEditionIds: [ORIG_ED_2],
          destinationCourseEditionIds: [DEST_ED_3],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: FRAG_DEST_1,
              quotedText: "Text that does not exist anywhere",
              rationale: "Alucinación.",
            },
          ],
        },
      ],
      originEditionsById: originMap,
      destinationEditionsById: destMap,
      fragmentsById: makeFragments(),
      rules: makeRules(),
      asOf: "2026-10-01",
      scope: {
        institutionId: INST_ORIG,
        centreId: null,
        degreeId: DEGREE_ORIG,
        studyPlanId: null,
      },
      mobilityPeriod: "S1",
      studentLanguages: ["Inglés"],
      isPartial: false,
    });

    expect(result.blocks).toHaveLength(2);
    expect(result.blocks[0]?.status).toBe("condicional");
    expect(result.blocks[0]?.originCreditsTotal).toBe("4.35");
    expect(result.blocks[0]?.destinationCreditsTotal).toBe("5.35");
    expect(result.blocks[1]?.status).toBe("sin_evaluar");
    expect(result.blocks[1]?.claims).toEqual([]);
    expect(result.discardedClaims).toHaveLength(1);
    expect(
      result.blocks[1]?.doubts.some((d) => d.code === "no_verified_citation"),
    ).toBe(true);
    // Doubts reach the student: rule types and reasons in words, no codes.
    expect(
      result.blocks[0]?.doubts.find(
        (d) => d.code === "rule_block_credits_not_verifiable",
      )?.message,
    ).toBe(
      "No se puede comprobar la norma de créditos por bloque: no se sabe si se da la condición de la norma.",
    );
    for (const doubt of result.blocks.flatMap((b) => b.doubts))
      expect(doubt.message).not.toMatch(/\b[a-z]+_[a-z_]+\b/);
  });

  it("forces every block to sin_evaluar with zero claims in partial mode (AI disabled)", () => {
    const originMap = new Map<string, AnalysisEditionInput>([
      [
        ORIG_ED_1,
        makeEdition({
          editionId: ORIG_ED_1,
          courseId: "c-orig-1",
          institutionId: INST_ORIG,
          code: "O1",
          creditsValue: "6",
          extractionId: EXT_ORIG_1,
        }),
      ],
    ]);
    const destMap = new Map<string, AnalysisEditionInput>([
      [
        DEST_ED_1,
        makeEdition({
          editionId: DEST_ED_1,
          courseId: "c-dest-1",
          institutionId: INST_DEST,
          code: "D1",
          creditsValue: "6",
          extractionId: EXT_DEST_1,
        }),
      ],
    ]);

    const result = buildDisjointAnalysisBlocks({
      proposedBlocks: [
        {
          originCourseEditionIds: [ORIG_ED_1],
          destinationCourseEditionIds: [DEST_ED_1],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: FRAG_DEST_1,
              quotedText: "complexity analysis",
              rationale: "No debe aceptarse en modo parcial.",
            },
          ],
        },
      ],
      originEditionsById: originMap,
      destinationEditionsById: destMap,
      fragmentsById: makeFragments(),
      rules: makeRules(),
      asOf: "2026-10-01",
      scope: {
        institutionId: INST_ORIG,
        centreId: null,
        degreeId: DEGREE_ORIG,
        studyPlanId: null,
      },
      mobilityPeriod: "S1",
      studentLanguages: ["Inglés"],
      isPartial: true,
    });

    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0]?.status).toBe("sin_evaluar");
    expect(result.blocks[0]?.claims).toEqual([]);
  });

  const twoByTwo = (
    second: Partial<AnalysisEditionInput>,
    proposedBlocks: Parameters<
      typeof buildDisjointAnalysisBlocks
    >[0]["proposedBlocks"],
    creditsValue = "6",
  ) => {
    const origin = (
      editionId: string,
      courseId: string,
      extractionId: string,
    ) =>
      makeEdition({
        editionId,
        courseId,
        institutionId: INST_ORIG,
        code: courseId,
        extractionId,
        creditsValue,
      });
    const destination = (
      editionId: string,
      courseId: string,
      extractionId: string,
      overrides: Partial<AnalysisEditionInput> = {},
    ) =>
      makeEdition({
        editionId,
        courseId,
        institutionId: INST_DEST,
        code: courseId,
        extractionId,
        ...overrides,
      });
    return buildDisjointAnalysisBlocks({
      proposedBlocks,
      originEditionsById: new Map([
        [ORIG_ED_1, origin(ORIG_ED_1, "o1", EXT_ORIG_1)],
        [ORIG_ED_2, origin(ORIG_ED_2, "o2", EXT_ORIG_2)],
      ]),
      destinationEditionsById: new Map([
        [DEST_ED_1, destination(DEST_ED_1, "d1", EXT_DEST_1)],
        [DEST_ED_2, destination(DEST_ED_2, "d2", EXT_DEST_2, second)],
      ]),
      fragmentsById: makeFragments(),
      rules: makeRules(),
      asOf: "2026-10-01",
      scope: {
        institutionId: INST_ORIG,
        centreId: null,
        degreeId: DEGREE_ORIG,
        studyPlanId: null,
      },
      mobilityPeriod: "S1",
      studentLanguages: ["Inglés"],
      isPartial: false,
    });
  };
  const claim1 = {
    fragmentId: FRAG_DEST_1,
    quotedText: "complexity analysis",
    rationale: "Coincide el temario de complejidad.",
  };
  const claim2 = {
    fragmentId: FRAG_DEST_2,
    quotedText: "Software testing",
    rationale: "Coinciden las pruebas de software.",
  };

  it.each([
    {
      name: "unknown data",
      second: {
        periodRaw: null,
        periodNormalized: "desconocido",
        languages: [],
      } satisfies Partial<AnalysisEditionInput>,
      verdict: "no_se_puede_comprobar",
      reason: "missing_data",
      doubt: "not_verifiable",
    },
    {
      name: "a known mismatch",
      second: {
        periodRaw: "S2",
        periodNormalized: "S2",
        languages: ["Alemán"],
      } satisfies Partial<AnalysisEditionInput>,
      verdict: "no_cumple",
      reason: undefined,
      doubt: "not_met",
    },
  ])(
    "gives a block the weakest verdict of its courses in any order with $name",
    ({ second, verdict, reason, doubt }) => {
      for (const ids of [
        [DEST_ED_1, DEST_ED_2],
        [DEST_ED_2, DEST_ED_1],
      ]) {
        const [block] = twoByTwo(
          second,
          [
            {
              originCourseEditionIds: [ORIG_ED_1],
              destinationCourseEditionIds: ids,
              proposedStatus: "recomendada",
              claims: [claim1, claim2],
            },
          ],
          "12",
        ).blocks;
        expect(block?.status).toBe("condicional");
        for (const type of ["period", "language"]) {
          const found = block?.ruleVerdicts.filter((v) => v.type === type);
          expect(found).toHaveLength(1);
          expect(found?.[0]).toMatchObject({ verdict });
          expect(found?.[0]?.reason).toBe(reason);
          expect(block?.doubts.map((d) => d.code)).toContain(
            `rule_${type}_${doubt}`,
          );
        }
      }
    },
  );

  it("does not keep the judgment of the model when a course of its block was already used", () => {
    const { blocks } = twoByTwo({}, [
      {
        originCourseEditionIds: [ORIG_ED_1],
        destinationCourseEditionIds: [DEST_ED_1],
        proposedStatus: "recomendada",
        claims: [claim1],
      },
      {
        originCourseEditionIds: [ORIG_ED_2],
        destinationCourseEditionIds: [DEST_ED_1, DEST_ED_2],
        proposedStatus: "recomendada",
        claims: [claim2],
      },
    ]);
    // The untouched block keeps its own judgment.
    expect(blocks.map((b) => b.status)).toEqual(["recomendada", "sin_evaluar"]);
    expect(blocks[0]?.doubts).toEqual([]);
    expect(blocks[1]?.destinationCourseEditionIds).toEqual([DEST_ED_2]);
    expect(blocks[1]?.doubts.map((d) => d.code)).toEqual([
      "block_composition_changed",
    ]);
  });

  it.each(["origin", "destination"])(
    "does not keep the judgment of the model when it named an unknown %s course",
    (side) => {
      const { blocks, analysisDoubts } = twoByTwo({}, [
        {
          originCourseEditionIds:
            side === "origin" ? [ORIG_ED_1, DEST_ED_3] : [ORIG_ED_1],
          destinationCourseEditionIds:
            side === "destination" ? [DEST_ED_3, DEST_ED_2] : [DEST_ED_2],
          proposedStatus: "recomendada",
          claims: [claim2],
        },
      ]);
      expect(blocks).toHaveLength(1);
      expect(blocks[0]?.status).toBe("sin_evaluar");
      expect(blocks[0]?.doubts.map((d) => d.code)).toEqual([
        "block_composition_changed",
      ]);
      expect(analysisDoubts.map((d) => d.code)).not.toContain(
        "duplicate_edition_prevented",
      );
    },
  );
});
