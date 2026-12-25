import {
  createAiPort,
  createInMemoryAiPortStore,
  FakeAiAdapter,
  type InMemoryAiPortStoreOptions,
} from "@ea/ai-port";
import type { RuleRecord } from "@ea/institutions";
import { describe, expect, it, vi } from "vitest";
import {
  buildDisjointAnalysisBlocks,
  evaluateProposalMinimumLoad,
  resolveBlockMemberships,
} from "./analysis-blocks.ts";
import { computeDestinationAnalysis } from "./analysis-llm.ts";
import type {
  AnalysisBlockDraft,
  AnalysisEditionInput,
  AnalysisFragmentInput,
  AnalysisRuleScope,
} from "./analysis-types.ts";
import type { LlmAnalysisOutput } from "./analysis-validation.ts";

function fixtureId(num: number): string {
  return `cccccccc-cccc-4ccc-8ccc-${num.toString(16).padStart(12, "0")}`;
}

const INST_ORIG = fixtureId(1);
const INST_DEST = fixtureId(2);
const DEGREE_ORIG = fixtureId(3);

const SCOPE: AnalysisRuleScope = {
  institutionId: INST_ORIG,
  centreId: null,
  degreeId: DEGREE_ORIG,
  studyPlanId: null,
};

function makeEdition(
  id: number,
  side: "origin" | "destination",
  courseId: string,
  code: string,
  overrides: Partial<AnalysisEditionInput> = {},
): AnalysisEditionInput {
  const rest = {
    editionId: fixtureId(id),
    extractionId: fixtureId(id + 100),
    courseId,
    code,
    ...overrides,
  };
  return {
    institutionId: side === "origin" ? INST_ORIG : INST_DEST,
    title: `Asignatura sintética ${rest.code}`,
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: "S1",
    periodNormalized: "S1",
    languages: ["Inglés"],
    contents: "Algorithms, data structures and complexity analysis.",
    learningOutcomes: "Design and analyze efficient algorithms.",
    fieldFragmentRefs: {},
    sourceUrl: `https://guides.example.test/${side}/${rest.editionId}`,
    ...rest,
  };
}

function makeFragment(
  id: string,
  edition: AnalysisEditionInput,
  text = edition.contents ?? "",
  field = "contents",
): AnalysisFragmentInput {
  return {
    id,
    extractionId: edition.extractionId,
    field,
    text,
    sourceUrl: edition.sourceUrl,
  };
}

function makeRules(minimumLoadCredits = "10"): RuleRecord[] {
  return [
    {
      ...SCOPE,
      id: "rule-credits",
      previousId: null,
      type: "block_credits",
      status: "published",
      params: { system: "ECTS", tolerance: "0" },
      validFrom: "2026-01-01",
      validUntil: null,
      sourceUrl: "https://rules.example.test/credits",
      sourceQuote: "Mismo número exacto de créditos ECTS en el bloque.",
    },
    {
      ...SCOPE,
      id: "rule-load",
      previousId: null,
      type: "minimum_load",
      status: "published",
      params: { mode: "credits", system: "ECTS", minimum: minimumLoadCredits },
      validFrom: "2026-01-01",
      validUntil: null,
      sourceUrl: "https://rules.example.test/load",
      sourceQuote: `Mínimo ${minimumLoadCredits} ECTS en la propuesta.`,
    },
    {
      ...SCOPE,
      id: "rule-period",
      previousId: null,
      type: "period",
      status: "published",
      params: { compatible: { S1: ["S1"] } },
      validFrom: "2026-01-01",
      validUntil: null,
      sourceUrl: "https://rules.example.test/period",
      sourceQuote: "El periodo docente debe coincidir con el primer semestre.",
    },
    {
      ...SCOPE,
      id: "rule-language",
      previousId: null,
      type: "language",
      status: "published",
      params: { evidence: "declared_or_accredited", match: "any" },
      validFrom: "2026-01-01",
      validUntil: null,
      sourceUrl: "https://rules.example.test/language",
      sourceQuote: "El idioma docente debe estar cubierto por el estudiante.",
    },
  ];
}

function context(minimum: string) {
  return {
    rules: makeRules(minimum),
    asOf: "2026-10-01",
    scope: SCOPE,
    mobilityPeriod: "S1" as const,
    studentLanguages: ["Inglés"],
  };
}

function editionsMap(
  editions: readonly AnalysisEditionInput[],
): Map<string, AnalysisEditionInput> {
  return new Map(editions.map((ed) => [ed.editionId.toLowerCase(), ed]));
}

function fragmentsMap(
  fragments: readonly AnalysisFragmentInput[],
): Map<string, AnalysisFragmentInput> {
  return new Map(fragments.map((frag) => [frag.id.toLowerCase(), frag]));
}

describe("analysis-blocks course identity deduplication (#410, I2-06a)", () => {
  it("prevents two editions of the same destination catalog course from double-counting within a block", () => {
    const orig = makeEdition(101, "origin", "c-orig-1", "O-ALG");
    const destOld = makeEdition(102, "destination", "C-DEST-1", "D-ALG-25", {
      title: "Algorithms 2025",
      academicYear: "2025-26",
      contents: "Graphs, shortest paths and dynamic programming.",
    });
    const destNew = makeEdition(103, "destination", " c-dest-1 ", "D-ALG-26", {
      title: "Algorithms 2026",
      contents: "Flows, cuts and linear programming.",
    });

    const fragOld = makeFragment(fixtureId(302), destOld);
    const fragNew = makeFragment(fixtureId(303), destNew);

    const result = buildDisjointAnalysisBlocks({
      proposedBlocks: [
        {
          originCourseEditionIds: [orig.editionId],
          destinationCourseEditionIds: [destOld.editionId, destNew.editionId],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: fragOld.id,
              quotedText: "Graphs, shortest paths",
              rationale: "El temario cubre grafos y caminos mínimos.",
            },
          ],
        },
      ],
      originEditionsById: editionsMap([orig]),
      destinationEditionsById: editionsMap([destOld, destNew]),
      fragmentsById: fragmentsMap([fragOld, fragNew]),
      ...context("10"),
      isPartial: false,
    });

    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0]?.destinationCourseEditionIds).toEqual([
      destOld.editionId,
    ]);
    expect(result.blocks[0]?.destinationCreditsTotal).toBe("6");
    expect(result.blocks[0]?.status).toBe("recomendada");
    expect(
      result.blocks[0]?.ruleVerdicts.find((v) => v.type === "block_credits")
        ?.verdict,
    ).toBe("cumple");
    expect(result.analysisRuleVerdicts[0]?.verdict).toBe("no_cumple");
    expect(
      result.analysisDoubts.some(
        (d) => d.code === "duplicate_edition_prevented",
      ),
    ).toBe(true);
  });

  it("prevents two editions of the same origin catalog course from double-counting within a block", () => {
    const origOld = makeEdition(111, "origin", "c-orig-dup", "O-DB-25", {
      academicYear: "2025-26",
    });
    const origNew = makeEdition(112, "origin", "C-ORIG-DUP", "O-DB-26");
    const dest = makeEdition(113, "destination", "c-dest-db", "D-DB", {
      contents: "Relational algebra, SQL and transactions.",
    });
    const fragDest = makeFragment(fixtureId(313), dest);

    const result = buildDisjointAnalysisBlocks({
      proposedBlocks: [
        {
          originCourseEditionIds: [origOld.editionId, origNew.editionId],
          destinationCourseEditionIds: [dest.editionId],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: fragDest.id,
              quotedText: "Relational algebra, SQL",
              rationale: "El temario trata álgebra relacional y SQL.",
            },
          ],
        },
      ],
      originEditionsById: editionsMap([origOld, origNew]),
      destinationEditionsById: editionsMap([dest]),
      fragmentsById: fragmentsMap([fragDest]),
      ...context("6"),
      isPartial: false,
    });

    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0]?.originCourseEditionIds).toEqual([
      origOld.editionId,
    ]);
    expect(result.blocks[0]?.originCreditsTotal).toBe("6");
    expect(result.blocks[0]?.destinationCreditsTotal).toBe("6");
    expect(result.blocks[0]?.status).toBe("recomendada");
    expect(
      result.analysisDoubts.some(
        (d) => d.code === "duplicate_edition_prevented",
      ),
    ).toBe(true);
  });

  it("prevents two editions of the same course across blocks on either side without consuming candidates from discarded blocks", () => {
    const orig1A = makeEdition(121, "origin", "c-orig-1", "O1-25", {
      academicYear: "2025-26",
    });
    const orig1B = makeEdition(122, "origin", "c-orig-1", "O1-26");
    const orig2 = makeEdition(123, "origin", "c-orig-2", "O2");
    const dest1A = makeEdition(124, "destination", "c-dest-1", "D1-25", {
      academicYear: "2025-26",
      contents: "Operating systems, processes and virtual memory.",
    });
    const dest1B = makeEdition(125, "destination", "c-dest-1", "D1-26", {
      contents: "Operating systems, scheduling and paging.",
    });
    const dest2 = makeEdition(126, "destination", "c-dest-2", "D2", {
      contents: "Computer networks, TCP and routing protocols.",
    });

    const fragDest1A = makeFragment(fixtureId(324), dest1A);
    const fragDest2 = makeFragment(fixtureId(326), dest2);

    const result = buildDisjointAnalysisBlocks({
      proposedBlocks: [
        // Invalid pair (unknown origin): must NOT consume c-dest-1.
        {
          originCourseEditionIds: [fixtureId(999)],
          destinationCourseEditionIds: [dest1A.editionId, dest1B.editionId],
          proposedStatus: "recomendada",
          claims: [],
        },
        // Valid block 0: consumes c-orig-1 and c-dest-1.
        {
          originCourseEditionIds: [orig1A.editionId],
          destinationCourseEditionIds: [dest1A.editionId],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: fragDest1A.id,
              quotedText: "processes and virtual memory",
              rationale: "El temario trata procesos y memoria virtual.",
            },
          ],
        },
        // Duplicate destination course (dest1B shares c-dest-1): discarded; must NOT consume orig2.
        {
          originCourseEditionIds: [orig2.editionId],
          destinationCourseEditionIds: [dest1B.editionId],
          proposedStatus: "recomendada",
          claims: [],
        },
        // Duplicate origin course (orig1B shares c-orig-1): discarded; must NOT consume dest2.
        {
          originCourseEditionIds: [orig1B.editionId],
          destinationCourseEditionIds: [dest2.editionId],
          proposedStatus: "recomendada",
          claims: [],
        },
        // Valid block 1: both orig2 and dest2 remain available!
        {
          originCourseEditionIds: [orig2.editionId],
          destinationCourseEditionIds: [dest2.editionId],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: fragDest2.id,
              quotedText: "TCP and routing protocols",
              rationale: "Coincide en TCP y protocolos de encaminamiento.",
            },
          ],
        },
      ],
      originEditionsById: editionsMap([orig1A, orig1B, orig2]),
      destinationEditionsById: editionsMap([dest1A, dest1B, dest2]),
      fragmentsById: fragmentsMap([fragDest1A, fragDest2]),
      ...context("12"),
      isPartial: false,
    });

    expect(result.blocks).toHaveLength(2);
    expect(result.blocks[0]).toMatchObject({
      originCourseEditionIds: [orig1A.editionId],
      destinationCourseEditionIds: [dest1A.editionId],
      status: "recomendada",
    });
    expect(result.blocks[1]).toMatchObject({
      originCourseEditionIds: [orig2.editionId],
      destinationCourseEditionIds: [dest2.editionId],
      status: "recomendada",
    });
    expect(result.analysisRuleVerdicts[0]?.verdict).toBe("cumple");
    expect(
      result.analysisDoubts.some(
        (d) => d.code === "duplicate_edition_prevented",
      ),
    ).toBe(true);
  });

  it("does not consume a catalog course when a block is discarded for unrepresentable credits", () => {
    const orig = makeEdition(131, "origin", "c-orig-1", "O-1");
    const destBad = makeEdition(132, "destination", "c-dest-1", "D-1-BAD", {
      creditsValue: "6.0000000000000000001",
    });
    const destGood = makeEdition(133, "destination", "c-dest-1", "D-1-GOOD", {
      creditsValue: "6",
      contents: "Compilers, lexical analysis and parsing.",
    });
    const fragGood = makeFragment(fixtureId(333), destGood);

    const result = buildDisjointAnalysisBlocks({
      proposedBlocks: [
        {
          originCourseEditionIds: [orig.editionId],
          destinationCourseEditionIds: [destBad.editionId],
          proposedStatus: "recomendada",
          claims: [],
        },
        {
          originCourseEditionIds: [orig.editionId],
          destinationCourseEditionIds: [destGood.editionId],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: fragGood.id,
              quotedText: "lexical analysis and parsing",
              rationale: "Coincide en análisis léxico y sintáctico.",
            },
          ],
        },
      ],
      originEditionsById: editionsMap([orig]),
      destinationEditionsById: editionsMap([destBad, destGood]),
      fragmentsById: fragmentsMap([fragGood]),
      ...context("6"),
      isPartial: false,
    });

    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0]).toMatchObject({
      originCourseEditionIds: [orig.editionId],
      destinationCourseEditionIds: [destGood.editionId],
      destinationCreditsTotal: "6",
      status: "recomendada",
    });
    expect(
      result.analysisDoubts.some(
        (d) => d.code === "unsupported_credit_precision",
      ),
    ).toBe(true);
    expect(
      result.analysisDoubts.some(
        (d) => d.code === "duplicate_edition_prevented",
      ),
    ).toBe(false);
  });

  it("preserves distinct catalog courses even when they share code, title, contents, and credits", () => {
    const sharedText = "Distributed systems, consensus and replication.";
    const origA = makeEdition(141, "origin", "c-orig-a", "SAME-101", {
      title: "Same Title",
      creditsValue: "3",
      contents: sharedText,
      learningOutcomes: sharedText,
    });
    const origB = makeEdition(142, "origin", "c-orig-b", "SAME-101", {
      title: "Same Title",
      creditsValue: "3",
      contents: sharedText,
      learningOutcomes: sharedText,
    });
    const destA = makeEdition(143, "destination", "c-dest-a", "SAME-201", {
      title: "Same Dest Title",
      creditsValue: "3",
      contents: sharedText,
      learningOutcomes: sharedText,
    });
    const destB = makeEdition(144, "destination", "c-dest-b", "SAME-201", {
      title: "Same Dest Title",
      creditsValue: "3",
      contents: sharedText,
      learningOutcomes: sharedText,
    });
    const fragDestA = makeFragment(fixtureId(343), destA, sharedText);

    // 2:2 block with distinct courseIds sharing identical code and title on each side
    const withinBlock = buildDisjointAnalysisBlocks({
      proposedBlocks: [
        {
          originCourseEditionIds: [origA.editionId, origB.editionId],
          destinationCourseEditionIds: [destA.editionId, destB.editionId],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: fragDestA.id,
              quotedText: "consensus and replication",
              rationale: "El temario aborda consenso y replicación.",
            },
          ],
        },
      ],
      originEditionsById: editionsMap([origA, origB]),
      destinationEditionsById: editionsMap([destA, destB]),
      fragmentsById: fragmentsMap([fragDestA]),
      ...context("6"),
      isPartial: false,
    });

    expect(withinBlock.blocks).toHaveLength(1);
    expect(withinBlock.blocks[0]).toMatchObject({
      originCourseEditionIds: [origA.editionId, origB.editionId],
      destinationCourseEditionIds: [destA.editionId, destB.editionId],
      originCreditsTotal: "6",
      destinationCreditsTotal: "6",
      status: "recomendada",
    });
    expect(withinBlock.analysisRuleVerdicts[0]?.verdict).toBe("cumple");
    expect(
      withinBlock.analysisDoubts.some(
        (d) => d.code === "duplicate_edition_prevented",
      ),
    ).toBe(false);

    // Separate blocks with distinct courseIds sharing identical code and title
    const fragDestB = makeFragment(fixtureId(344), destB, sharedText);
    const acrossBlocks = buildDisjointAnalysisBlocks({
      proposedBlocks: [
        {
          originCourseEditionIds: [origA.editionId],
          destinationCourseEditionIds: [destA.editionId],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: fragDestA.id,
              quotedText: "consensus and replication",
              rationale: "Coincide en consenso y replicación.",
            },
          ],
        },
        {
          originCourseEditionIds: [origB.editionId],
          destinationCourseEditionIds: [destB.editionId],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: fragDestB.id,
              quotedText: "consensus and replication",
              rationale: "Coincide en consenso y replicación.",
            },
          ],
        },
      ],
      originEditionsById: editionsMap([origA, origB]),
      destinationEditionsById: editionsMap([destA, destB]),
      fragmentsById: fragmentsMap([fragDestA, fragDestB]),
      ...context("6"),
      isPartial: false,
    });

    expect(acrossBlocks.blocks).toHaveLength(2);
    expect(acrossBlocks.analysisRuleVerdicts[0]?.verdict).toBe("cumple");
    expect(
      acrossBlocks.analysisDoubts.some(
        (d) => d.code === "duplicate_edition_prevented",
      ),
    ).toBe(false);
  });

  it("tracks courseId independently per side and falls back safely if courseId is blank", () => {
    const sharedCourseId = "shared-course-id";
    const orig = makeEdition(151, "origin", sharedCourseId, "O-1");
    const dest = makeEdition(152, "destination", sharedCourseId, "D-1");

    const perSide = [
      ...resolveBlockMemberships({
        originEditionsById: editionsMap([orig]),
        destinationEditionsById: editionsMap([dest]),
        proposedBlocks: [
          {
            originCourseEditionIds: [orig.editionId],
            destinationCourseEditionIds: [dest.editionId],
            proposedStatus: "sin_evaluar",
            claims: [],
          },
        ],
      }),
    ];
    expect(perSide).toHaveLength(1);
    expect(perSide[0]).toMatchObject({
      originIds: [orig.editionId],
      destIds: [dest.editionId],
      droppedDuplicate: false,
    });

    // Defensive check: blank courseId should not collapse two different editions.
    const blankDestA = makeEdition(153, "destination", "   ", "D-BLANK-A");
    const blankDestB = makeEdition(154, "destination", "", "D-BLANK-B");
    const blankResult = [
      ...resolveBlockMemberships({
        originEditionsById: editionsMap([orig]),
        destinationEditionsById: editionsMap([blankDestA, blankDestB]),
        proposedBlocks: [
          {
            originCourseEditionIds: [orig.editionId],
            destinationCourseEditionIds: [
              blankDestA.editionId,
              blankDestB.editionId,
            ],
            proposedStatus: "sin_evaluar",
            claims: [],
          },
        ],
      }),
    ];
    expect(blankResult[0]).toMatchObject({
      destIds: [blankDestA.editionId, blankDestB.editionId],
      droppedDuplicate: false,
    });
  });

  it("drops evidence claims and doubt links belonging only to a dropped duplicate edition (fresh and cached)", async () => {
    const orig = makeEdition(161, "origin", "c-orig-ev", "O-EV");
    const destKept = makeEdition(162, "destination", "c-dest-ev", "D-EV-25", {
      academicYear: "2025-26",
      contents: "Automata theory and regular languages.",
    });
    const destDropped = makeEdition(
      163,
      "destination",
      "c-dest-ev",
      "D-EV-26",
      { contents: "Turing machines and decidability." },
    );
    const fragKept = makeFragment(fixtureId(362), destKept);
    const fragDropped = makeFragment(fixtureId(363), destDropped);

    const output: LlmAnalysisOutput = {
      blocks: [
        {
          originCourseEditionIds: [orig.editionId],
          destinationCourseEditionIds: [
            destKept.editionId,
            destDropped.editionId,
          ],
          proposedStatus: "recomendada",
          claims: [
            {
              fragmentId: fragDropped.id,
              quotedText: "Turing machines and decidability",
              rationale: "El temario cubre máquinas de Turing.",
            },
          ],
          doubts: [
            {
              code: "kept_guide",
              message: "Consultar la guía conservada.",
              sourceUrl: destKept.sourceUrl,
            },
            {
              code: "dropped_guide",
              message: "Consultar la edición duplicada.",
              sourceUrl: destDropped.sourceUrl,
            },
          ],
        },
      ],
      doubts: [],
    };

    const onSaveCache =
      vi.fn<NonNullable<InMemoryAiPortStoreOptions["onSaveCache"]>>();
    const adapter = new FakeAiAdapter({ onGenerateStructured: () => output });
    const aiPort = createAiPort({
      adapter,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
      store: createInMemoryAiPortStore({ onSaveCache }),
    });

    const input = {
      aiPort,
      originEditions: [orig],
      destinationEditions: [destKept, destDropped],
      fragments: [fragKept, fragDropped],
      ...context("10"),
    };

    const fresh = await computeDestinationAnalysis(input);
    const cached = await computeDestinationAnalysis(input);

    expect(adapter.structuredCalls).toHaveLength(1);
    expect(onSaveCache).toHaveBeenCalledTimes(1);
    expect(onSaveCache.mock.calls[0]?.[1]).toMatchObject({
      blocks: [
        {
          doubts: [
            { code: "kept_guide", sourceUrl: destKept.sourceUrl },
            { code: "dropped_guide", sourceUrl: null },
          ],
        },
      ],
    });

    for (const outcome of [fresh, cached]) {
      expect(outcome.isPartial).toBe(false);
      expect(outcome.blocks).toHaveLength(1);
      expect(outcome.blocks[0]).toMatchObject({
        destinationCourseEditionIds: [destKept.editionId],
        destinationCreditsTotal: "6",
        status: "sin_evaluar",
        claims: [],
      });
      expect(outcome.discardedClaims).toContainEqual(
        expect.objectContaining({
          fragmentId: fragDropped.id,
          reason: "unknown_fragment",
        }),
      );
      expect(outcome.blocks[0]?.doubts).toContainEqual({
        blockIndex: 0,
        code: "kept_guide",
        message: "Consultar la guía conservada.",
        sourceUrl: destKept.sourceUrl,
      });
      expect(outcome.blocks[0]?.doubts).toContainEqual({
        blockIndex: 0,
        code: "dropped_guide",
        message: "Consultar la edición duplicada.",
        sourceUrl: null,
      });
      expect(outcome.ruleVerdicts[0]?.verdict).toBe("no_cumple");
      expect(
        outcome.doubts.some((d) => d.code === "duplicate_edition_prevented"),
      ).toBe(true);
    }
  });

  it("prevents double-counting in partial mode when two destination editions share courseId", async () => {
    const orig1 = makeEdition(171, "origin", "c-orig-p1", "O-P1", {
      contents: "Graph algorithms, trees and shortest paths.",
    });
    const orig2 = makeEdition(172, "origin", "c-orig-p2", "O-P2", {
      contents: "Dynamic programming, graphs and optimization.",
    });
    const destOld = makeEdition(
      173,
      "destination",
      "c-dest-shared",
      "D-ALG-25",
      {
        academicYear: "2025-26",
        contents: "Graph algorithms, trees and shortest paths.",
      },
    );
    const destNew = makeEdition(
      174,
      "destination",
      "c-dest-shared",
      "D-ALG-26",
      { contents: "Dynamic programming, graphs and optimization." },
    );

    const aiPort = createAiPort({
      adapter: new FakeAiAdapter(),
      config: {
        aiEnabled: false,
        monthlyBudgetMicroEur: 0,
        budgetWarningRatio: 0.8,
      },
      store: createInMemoryAiPortStore(),
    });

    const outcome = await computeDestinationAnalysis({
      aiPort,
      originEditions: [orig1, orig2],
      destinationEditions: [destOld, destNew],
      fragments: [
        makeFragment(fixtureId(373), destOld),
        makeFragment(fixtureId(374), destNew),
      ],
      ...context("10"),
    });

    expect(outcome.isPartial).toBe(true);
    expect(outcome.blocks).toHaveLength(1);
    expect(outcome.blocks[0]?.status).toBe("sin_evaluar");
    expect(outcome.blocks[0]?.destinationCreditsTotal).toBe("6");
    // Total planned credits must be 6 (not 12), so minimum 10 ECTS is no_cumple.
    expect(outcome.ruleVerdicts[0]?.verdict).toBe("no_cumple");
    expect(
      outcome.doubts.some((d) => d.code === "duplicate_edition_prevented"),
    ).toBe(true);
  });

  it("prevents double-counting in partial mode when two origin editions share courseId", async () => {
    const origOld = makeEdition(181, "origin", "c-orig-shared", "O-ALG-25", {
      academicYear: "2025-26",
      contents: "Relational databases and SQL queries.",
    });
    const origNew = makeEdition(182, "origin", "c-orig-shared", "O-ALG-26", {
      contents: "Software testing and verification.",
    });
    const dest1 = makeEdition(183, "destination", "c-dest-p1", "D-DB", {
      contents: "Relational databases and SQL queries.",
    });
    const dest2 = makeEdition(184, "destination", "c-dest-p2", "D-QA", {
      contents: "Software testing and verification.",
    });

    const aiPort = createAiPort({
      adapter: new FakeAiAdapter(),
      config: {
        aiEnabled: false,
        monthlyBudgetMicroEur: 0,
        budgetWarningRatio: 0.8,
      },
      store: createInMemoryAiPortStore(),
    });

    const outcome = await computeDestinationAnalysis({
      aiPort,
      originEditions: [origOld, origNew],
      destinationEditions: [dest1, dest2],
      fragments: [
        makeFragment(fixtureId(383), dest1),
        makeFragment(fixtureId(384), dest2),
      ],
      ...context("10"),
    });

    expect(outcome.isPartial).toBe(true);
    expect(outcome.blocks).toHaveLength(1);
    expect(outcome.blocks[0]?.status).toBe("sin_evaluar");
    expect(outcome.ruleVerdicts[0]?.verdict).toBe("no_cumple");
    expect(
      outcome.doubts.some((d) => d.code === "duplicate_edition_prevented"),
    ).toBe(true);
  });

  it("deduplicates destination credits by courseId in evaluateProposalMinimumLoad without merging distinct courses", () => {
    const dest1A = makeEdition(
      191,
      "destination",
      "c-dest-load-1",
      "D-LOAD-A",
      { creditsValue: "6" },
    );
    const dest1B = makeEdition(
      192,
      "destination",
      "C-DEST-LOAD-1",
      "D-LOAD-B",
      { creditsValue: "6" },
    );
    const destDistinct = makeEdition(
      193,
      "destination",
      "c-dest-load-2",
      "D-LOAD-A",
      { title: dest1A.title, creditsValue: "6" },
    );

    const makeDraft = (
      blockIndex: number,
      destinationCourseEditionIds: string[],
    ): AnalysisBlockDraft => ({
      blockIndex,
      originCourseEditionIds: [fixtureId(190 + blockIndex)],
      destinationCourseEditionIds,
      status: "sin_evaluar",
      originCreditsTotal: "6",
      destinationCreditsTotal: "6",
      creditsSystem: "ECTS",
      ruleVerdicts: [],
      claims: [],
      doubts: [],
    });

    const duplicateLoad = evaluateProposalMinimumLoad({
      rules: makeRules("10"),
      asOf: "2026-10-01",
      scope: SCOPE,
      blocks: [
        makeDraft(0, [dest1A.editionId]),
        makeDraft(1, [dest1B.editionId.toUpperCase()]),
      ],
      destinationEditionsById: editionsMap([dest1A, dest1B]),
    });

    expect(duplicateLoad.plannedCreditsTotal).toBe("6");
    expect(duplicateLoad.plannedCreditsSystem).toBe("ECTS");
    expect(duplicateLoad.ruleVerdicts[0]?.verdict).toBe("no_cumple");

    const distinctLoad = evaluateProposalMinimumLoad({
      rules: makeRules("12"),
      asOf: "2026-10-01",
      scope: SCOPE,
      blocks: [
        makeDraft(0, [dest1A.editionId]),
        makeDraft(1, [destDistinct.editionId]),
      ],
      destinationEditionsById: editionsMap([dest1A, destDistinct]),
    });

    expect(distinctLoad.plannedCreditsTotal).toBe("12");
    expect(distinctLoad.plannedCreditsSystem).toBe("ECTS");
    expect(distinctLoad.ruleVerdicts[0]?.verdict).toBe("cumple");
  });
});
