import {
  type AiPort,
  createAiPort,
  createInMemoryAiPortStore,
  FakeAiAdapter,
  type InMemoryAiPortStoreOptions,
} from "@ea/ai-port";
import type { RuleRecord } from "@ea/institutions";
import { describe, expect, it, vi } from "vitest";
import { computeDestinationAnalysis } from "./analysis-llm.ts";
import {
  ANALYSIS_DISCLAIMER,
  type AnalysisEditionInput,
  type AnalysisFragmentInput,
} from "./analysis-types.ts";

const INST_ORIG = "10000000-0000-4000-8000-000000000001";
const INST_DEST = "20000000-0000-4000-8000-000000000002";
const DEGREE_ORIG = "30000000-0000-4000-8000-000000000003";

const ORIG_ED_1 = "11111111-1111-4111-8111-111111111111";
const DEST_ED_1 = "22222222-2222-4222-8222-222222222221";
const EXT_ORIG_1 = "aaaa0000-0000-4000-8000-000000000001";
const EXT_DEST_1 = "bbbb0000-0000-4000-8000-000000000001";
const FRAG_DEST_1 = "f1111111-1111-4111-8111-111111111111";

function createTestStore(options?: InMemoryAiPortStoreOptions) {
  return createInMemoryAiPortStore(options);
}

function makeOriginEdition(): AnalysisEditionInput {
  return {
    editionId: ORIG_ED_1,
    courseId: "c-orig-1",
    institutionId: INST_ORIG,
    code: "BD-101",
    title: "Bases de Datos",
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: "S1",
    periodNormalized: "S1",
    languages: ["Español"],
    contents: "Modelo relacional, SQL, normalización y transacciones ACID.",
    learningOutcomes: "Diseñar bases de datos relacionales.",
    extractionId: EXT_ORIG_1,
    fieldFragmentRefs: {},
    sourceUrl: "https://example.test/orig-bd",
  };
}

function makeDestinationEdition(): AnalysisEditionInput {
  return {
    editionId: DEST_ED_1,
    courseId: "c-dest-1",
    institutionId: INST_DEST,
    code: "DB-201",
    title: "Database Systems",
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: "Autumn",
    periodNormalized: "S1",
    languages: ["Inglés"],
    contents: "Relational model, SQL optimization, BCNF and ACID transactions.",
    learningOutcomes: "Build normalized relational databases.",
    extractionId: EXT_DEST_1,
    fieldFragmentRefs: {},
    sourceUrl: "https://example.test/dest-db",
  };
}

function makeFragments(): AnalysisFragmentInput[] {
  return [
    {
      id: FRAG_DEST_1,
      extractionId: EXT_DEST_1,
      field: "contents",
      text: "Relational model, SQL optimization, BCNF and ACID transactions.",
      sourceUrl: "https://example.test/dest-db",
    },
  ];
}

function makeRules(): RuleRecord[] {
  return [
    {
      id: "rule-credits",
      institutionId: INST_ORIG,
      centreId: null,
      degreeId: DEGREE_ORIG,
      studyPlanId: null,
      previousId: null,
      type: "block_credits",
      status: "published",
      params: { system: "ECTS", tolerance: "0" },
      validFrom: "2026-01-01",
      validUntil: null,
      sourceUrl: "https://example.test/rules-credits",
      sourceQuote: "Mismo número de créditos ECTS.",
    },
    {
      id: "rule-period",
      institutionId: INST_ORIG,
      centreId: null,
      degreeId: DEGREE_ORIG,
      studyPlanId: null,
      previousId: null,
      type: "period",
      status: "published",
      params: { compatible: { S1: ["S1"] } },
      validFrom: "2026-01-01",
      validUntil: null,
      sourceUrl: "https://example.test/rules-period",
      sourceQuote: "Coincidencia de semestre S1.",
    },
    {
      id: "rule-lang",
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
      sourceUrl: "https://example.test/rules-lang",
      sourceQuote: "Idioma cubierto por el estudiante.",
    },
    {
      id: "rule-min-load",
      institutionId: INST_ORIG,
      centreId: null,
      degreeId: DEGREE_ORIG,
      studyPlanId: null,
      previousId: null,
      type: "minimum_load",
      status: "published",
      params: { mode: "credits", system: "ECTS", minimum: "6" },
      validFrom: "2026-01-01",
      validUntil: null,
      sourceUrl: "https://example.test/rules-load",
      sourceQuote: "Mínimo 6 ECTS en la propuesta.",
    },
  ];
}

describe("analysis-llm (FakeAiAdapter & partial fallback on AI off / budget / error)", () => {
  it("only sends current sourced rules in scope and keeps cached results isolated", async () => {
    const adapter = new FakeAiAdapter({
      onGenerateStructured: () => ({ blocks: [], doubts: [] }),
    });
    const aiPort = createAiPort({
      adapter,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
      store: createTestStore(),
    });
    const period = makeRules().find((rule) => rule.type === "period");
    if (!period) throw new Error("Missing period rule");
    const derive = (id: string, changes: Partial<RuleRecord>): RuleRecord => ({
      ...period,
      id,
      sourceQuote: `Evidence for ${id}.`,
      ...changes,
    });
    const today = "2026-10-01";
    const active = derive("active-plan", {
      studyPlanId: "plan-a",
      validFrom: today,
      validUntil: today,
    });
    const general = derive("institution-wide", { degreeId: null });
    const previous = derive("old-version", {});
    const excluded = [
      derive("different-plan", { studyPlanId: "plan-b" }),
      derive("different-degree", { degreeId: "other-degree" }),
      derive("different-centre", { centreId: "other-centre" }),
      derive("different-institution", { institutionId: INST_DEST }),
      derive("future-version", {
        previousId: active.id,
        validFrom: "2026-10-02",
      }),
      derive("draft-version", { previousId: active.id, status: "draft" }),
      previous,
      derive("expired-successor", {
        previousId: previous.id,
        validUntil: "2026-09-30",
      }),
      derive("missing-evidence", { sourceQuote: "" }),
      derive("private-link", {
        sourceUrl: "https://example.test/guide?email=fixture%40example.test",
      }),
      derive("bad-parameters", { params: { system: "ECTS", tolerance: "0" } }),
    ];
    const input = {
      aiPort,
      originEditions: [makeOriginEdition()],
      destinationEditions: [makeDestinationEdition()],
      fragments: makeFragments(),
      asOf: today,
      scope: {
        institutionId: INST_ORIG,
        degreeId: DEGREE_ORIG,
        centreId: null,
        studyPlanId: "plan-a",
      },
      mobilityPeriod: "S1" as const,
      studentLanguages: ["Inglés"],
      rules: [active, general, ...excluded],
    };
    await computeDestinationAnalysis(input);
    const payload = adapter.structuredCalls[0]?.prompt.userPayload;
    for (const rule of [active, general]) {
      expect(payload).toContain(rule.sourceQuote);
    }
    for (const rule of excluded) {
      expect(payload).not.toContain(rule.id);
      if (rule.sourceQuote) expect(payload).not.toContain(rule.sourceQuote);
    }
    await computeDestinationAnalysis({
      ...input,
      rules: [...input.rules].reverse(),
    });
    expect(adapter.structuredCalls).toHaveLength(1);
    await computeDestinationAnalysis({
      ...input,
      scope: { ...input.scope, studyPlanId: "plan-b" },
    });
    expect(adapter.structuredCalls).toHaveLength(2);
    expect(adapter.structuredCalls[1]?.prompt.userPayload).toContain(
      "different-plan",
    );
    expect(adapter.structuredCalls[1]?.prompt.userPayload).not.toContain(
      active.id,
    );
  });

  it("drops unrelated links from doubts before caching, including rules outside the current plan", async () => {
    const guide = makeDestinationEdition();
    const unrelated = "https://example.test/another-guide";
    const [rule] = makeRules();
    if (!rule) throw new Error("Missing test rule");
    const foreign = { ...rule, studyPlanId: "another-plan" };
    const doubt = { code: "detail", message: "Consultar el temario." };
    const cache =
      vi.fn<NonNullable<InMemoryAiPortStoreOptions["onSaveCache"]>>();
    const store = createTestStore({ onSaveCache: cache });
    const adapter = new FakeAiAdapter({
      onGenerateStructured: () => ({
        blocks: [
          {
            originCourseEditionIds: [ORIG_ED_1],
            destinationCourseEditionIds: [DEST_ED_1],
            proposedStatus: "sin_evaluar",
            claims: [],
            doubts: [{ ...doubt, sourceUrl: unrelated }],
          },
        ],
        doubts: [
          { ...doubt, sourceUrl: foreign.sourceUrl },
          { ...doubt, sourceUrl: guide.sourceUrl },
        ],
      }),
    });
    const input = {
      aiPort: createAiPort({
        adapter,
        store,
        config: {
          aiEnabled: true,
          monthlyBudgetMicroEur: 1_000_000,
          budgetWarningRatio: 0.8,
        },
      }),
      originEditions: [makeOriginEdition()],
      destinationEditions: [guide],
      fragments: makeFragments(),
      rules: [foreign],
      asOf: "2026-10-01",
      scope: {
        institutionId: INST_ORIG,
        centreId: null,
        degreeId: DEGREE_ORIG,
        studyPlanId: null,
      },
      mobilityPeriod: "S1" as const,
      studentLanguages: ["Inglés"],
    };
    for (let pass = 0; pass < 2; pass++) {
      const result = await computeDestinationAnalysis(input);
      expect(result.isPartial).toBe(false);
      expect(result.doubts).toContainEqual({
        ...doubt,
        blockIndex: null,
        sourceUrl: guide.sourceUrl,
      });
      expect(result.doubts).toContainEqual({
        ...doubt,
        blockIndex: null,
        sourceUrl: null,
      });
      expect(JSON.stringify(result)).not.toContain(unrelated);
      expect(JSON.stringify(result)).not.toContain(foreign.sourceUrl);
    }
    expect(cache).toHaveBeenCalledOnce();
    expect(JSON.stringify(cache.mock.calls[0]?.[1])).not.toContain(unrelated);
    expect(JSON.stringify(cache.mock.calls[0]?.[1])).not.toContain(
      foreign.sourceUrl,
    );
    expect(adapter.structuredCalls).toHaveLength(1);
  });

  it("rejects a grouped phone in a destination fragment before estimation or storage with a populated cache", async () => {
    const adapter = new FakeAiAdapter({
      onGenerateStructured: () => ({ blocks: [], doubts: [] }),
    });
    const store = createTestStore();
    const estimate = vi.spyOn(adapter, "estimateStructuredMaxCostMicroEur");
    const prepare = vi.spyOn(store, "prepareOperation");
    const settle = vi.spyOn(store, "settleReservation");
    const [fragment] = makeFragments();
    if (!fragment) throw new Error("Missing destination fragment");
    const input = {
      aiPort: createAiPort({
        adapter,
        store,
        config: {
          aiEnabled: true,
          monthlyBudgetMicroEur: 1_000_000,
          budgetWarningRatio: 0.8,
        },
      }),
      originEditions: [{ ...makeOriginEdition(), code: "ORG-abcdfg" }],
      destinationEditions: [
        { ...makeDestinationEdition(), code: "DST-ghijkl" },
      ],
      fragments: [fragment],
      rules: [],
      asOf: "2026-10-01",
      scope: {
        institutionId: INST_ORIG,
        centreId: null,
        degreeId: DEGREE_ORIG,
        studyPlanId: null,
      },
      mobilityPeriod: "S1" as const,
      studentLanguages: ["Inglés"],
    };
    const expectOnlyCleanOperation = () => {
      expect(estimate).toHaveBeenCalledOnce();
      expect(prepare).toHaveBeenCalledOnce();
      expect(adapter.callCount).toBe(1);
      expect(settle).toHaveBeenCalledOnce();
      expect(store.runs).toHaveLength(1);
      expect(store.reservations).toHaveLength(1);
      expect(store.settlements.size).toBe(1);
      expect(store.reconciliations.size).toBe(0);
      expect(store.cache.size).toBe(1);
    };

    const clean = await computeDestinationAnalysis(input);
    expect(clean.isPartial).toBe(false);
    const payload = adapter.structuredCalls[0]?.prompt.userPayload;
    expect(payload).toContain("origin:ORG-abcdfg");
    expect(payload).toContain("destination:DST-ghijkl");
    expect(payload).toContain(fragment.text);
    expectOnlyCleanOperation();

    const contact = "00999 (000) 0";
    await expect(
      computeDestinationAnalysis({
        ...input,
        fragments: [
          {
            ...fragment,
            text: `${fragment.text} Contacto ficticio: ${contact}`,
          },
        ],
      }),
    ).rejects.toMatchObject({
      code: "AI_PII_DETECTED",
      violations: [
        { kind: "phone", path: "structured_generation.documents[1].content" },
      ],
      message: expect.not.stringContaining(contact),
    });
    expectOnlyCleanOperation();

    await expect(computeDestinationAnalysis(input)).resolves.toEqual(clean);
    expect(store.runs.map((run) => run.cacheHit)).toEqual([false, true]);
    expect(adapter.callCount).toBe(1);
    expect(store.reservations).toHaveLength(1);
  });

  it("completes with verified literal citations and recommended status using FakeAiAdapter", async () => {
    const adapter = new FakeAiAdapter({
      onGenerateStructured: () => ({
        blocks: [
          {
            originCourseEditionIds: [ORIG_ED_1],
            destinationCourseEditionIds: [DEST_ED_1],
            proposedStatus: "recomendada",
            claims: [
              {
                fragmentId: FRAG_DEST_1,
                quotedText: "SQL optimization, BCNF and ACID transactions",
                rationale:
                  "El temario coincide en optimización SQL y transacciones ACID.",
              },
            ],
          },
        ],
        doubts: [],
      }),
    });

    const aiPort: AiPort = createAiPort({
      adapter,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
      store: createTestStore(),
    });

    const outcome = await computeDestinationAnalysis({
      aiPort,
      originEditions: [makeOriginEdition()],
      destinationEditions: [makeDestinationEdition()],
      fragments: makeFragments(),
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
    });

    expect(outcome.isPartial).toBe(false);
    expect(outcome.partialReason).toBeNull();
    expect(outcome.disclaimer).toBe(ANALYSIS_DISCLAIMER);
    expect(outcome.llmModelVersion).toBe("fake-analysis-v1");
    expect(outcome.blocks).toHaveLength(1);
    expect(outcome.blocks[0]?.status).toBe("recomendada");
    expect(outcome.blocks[0]?.claims).toHaveLength(1);
    expect(outcome.discardedClaims).toEqual([]);
    expect(adapter.structuredCalls).toHaveLength(1);
  });

  it.each([false, true])(
    "preserves the switch with an empty candidate set (enabled=%s)",
    async (enabled) => {
      const adapter = new FakeAiAdapter();
      const aiPort = createAiPort({
        adapter,
        store: createTestStore(),
        config: {
          aiEnabled: enabled,
          monthlyBudgetMicroEur: 1_000_000,
          budgetWarningRatio: 0.8,
        },
      });
      const outcome = await computeDestinationAnalysis({
        aiPort,
        originEditions: [makeOriginEdition()],
        destinationEditions: [],
        fragments: [],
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
      });
      expect(adapter.callCount).toBe(0);
      expect(outcome.blocks).toEqual([]);
      expect(outcome.doubts.map((doubt) => doubt.code)).toContain(
        "missing_destination_guides",
      );
      expect(outcome.isPartial).toBe(!enabled);
      expect(outcome.partialReason).toBe(enabled ? null : "ai_disabled");
      if (!enabled) {
        expect(outcome.llmModelVersion).toBeNull();
        expect(outcome.promptVersion).toBeNull();
      }
    },
  );

  it("degrades cleanly to partial mode (isPartial=true, all sin_evaluar) when AI is disabled", async () => {
    const adapter = new FakeAiAdapter();
    const aiPort = createAiPort({
      adapter,
      config: {
        aiEnabled: false,
        monthlyBudgetMicroEur: 0,
        budgetWarningRatio: 0.8,
      },
      store: createTestStore(),
    });

    const outcome = await computeDestinationAnalysis({
      aiPort,
      originEditions: [makeOriginEdition()],
      destinationEditions: [makeDestinationEdition()],
      fragments: makeFragments(),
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
    });

    expect(adapter.callCount).toBe(0);
    expect(outcome.isPartial).toBe(true);
    expect(outcome.partialReason).toBe("ai_disabled");
    expect(outcome.llmModelVersion).toBeNull();
    expect(outcome.promptVersion).toBeNull();
    expect(outcome.disclaimer).toBe(ANALYSIS_DISCLAIMER);
    expect(outcome.blocks).toHaveLength(1);
    expect(outcome.blocks[0]?.status).toBe("sin_evaluar");
    expect(outcome.blocks[0]?.claims).toEqual([]);
    // Block and proposal rule verdicts are still evaluated and cited.
    expect(
      outcome.blocks[0]?.ruleVerdicts.find((v) => v.type === "block_credits")
        ?.verdict,
    ).toBe("cumple");
    expect(outcome.ruleVerdicts[0]?.verdict).toBe("cumple");
    expect(
      outcome.doubts.some((d) =>
        d.message.toLowerCase().includes("parecido de temario, sin evaluar"),
      ),
    ).toBe(true);
  });

  it("degrades cleanly to partial mode when monthly AI budget is exceeded or provider fails", async () => {
    const budgetPort = createAiPort({
      adapter: new FakeAiAdapter(),
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 0,
        budgetWarningRatio: 0.8,
      },
      store: createTestStore(),
    });

    const budgetOutcome = await computeDestinationAnalysis({
      aiPort: budgetPort,
      originEditions: [makeOriginEdition()],
      destinationEditions: [makeDestinationEdition()],
      fragments: makeFragments(),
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
    });

    expect(budgetOutcome.isPartial).toBe(true);
    expect(budgetOutcome.partialReason).toBe("budget_exceeded");
    expect(budgetOutcome.blocks[0]?.status).toBe("sin_evaluar");

    const failingAdapter = new FakeAiAdapter({
      onGenerateStructured: () => {
        throw new Error("Simulated upstream outage");
      },
    });
    const failingPort = createAiPort({
      adapter: failingAdapter,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
      store: createTestStore(),
    });

    const errorOutcome = await computeDestinationAnalysis({
      aiPort: failingPort,
      originEditions: [makeOriginEdition()],
      destinationEditions: [makeDestinationEdition()],
      fragments: makeFragments(),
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
    });

    expect(errorOutcome.isPartial).toBe(true);
    expect(errorOutcome.partialReason).toBe("provider_error");
    expect(errorOutcome.blocks[0]?.status).toBe("sin_evaluar");
    expect(errorOutcome.llmModelVersion).toBeNull();
  });
});
