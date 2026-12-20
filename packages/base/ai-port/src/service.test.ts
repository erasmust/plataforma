import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FakeAiAdapter } from "./fake-adapter.ts";
import { AiPiiInputError } from "./pii-guard.ts";
import {
  createAiPort,
  createInMemoryAiPortStore,
  getUtcMonthRange,
} from "./service.ts";

const verdictSchema = z.object({
  status: z.enum(["recomendada", "condicional", "sin_evaluar"]),
  quote: z.string().min(1),
});

function baseStructuredInput() {
  return {
    model: "fake-llm-v1",
    schemaVersion: "analysis-v1",
    systemInstruction: "Compara dos guías docentes citando literalmente.",
    taskInstruction: "Devuelve el estado y la cita literal.",
    documents: [
      {
        kind: "guide" as const,
        label: "Origen 2034030",
        content:
          "Contenidos: pruebas automatizadas y aseguramiento de calidad.",
      },
      {
        kind: "guide" as const,
        label: "Destino INF214",
        content: "Contents: software testing and quality assurance.",
      },
    ],
    outputSchema: verdictSchema,
  };
}

describe("createAiPort", () => {
  it("settles usage without leaking thrown validation errors or caching an invalid output", async () => {
    const store = createInMemoryAiPortStore();
    const adapter = new FakeAiAdapter({
      structuredCostMicroEur: 20_000,
      onGenerateStructured: () => ({ status: "condicional", quote: "ejemplo" }),
    });
    const port = createAiPort({
      adapter,
      store,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 40_000,
        budgetWarningRatio: 0.8,
      },
    });
    const outputSchema = verdictSchema.transform(() => {
      throw new Error("synthetic private value");
    });
    const invalid = () =>
      port.generateStructured({ ...baseStructuredInput(), outputSchema });
    const first = await invalid();
    expect(first).toMatchObject({ ok: false, reason: "invalid_output" });
    expect(store.runs).toMatchObject([
      { status: "failed", costMicroEur: 20_000 },
    ]);
    expect(await port.generateStructured(baseStructuredInput())).toMatchObject({
      ok: true,
      cacheHit: false,
      spentMicroEur: 40_000,
    });
    const cached = await invalid();
    expect(cached).toMatchObject({ ok: false, reason: "invalid_output" });
    expect(store.runs.map((r) => r.costMicroEur)).toEqual([20_000, 20_000, 0]);
    expect(adapter.callCount).toBe(2);
    expect(JSON.stringify([first, cached, store.runs])).not.toContain(
      "synthetic private value",
    );
  });

  it("exposes the live switch independently of the adapter and the store", () => {
    let enabled = true;
    const adapter = new FakeAiAdapter();
    const port = createAiPort({
      adapter,
      getConfig: () => ({
        aiEnabled: enabled,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      }),
    });
    expect(port.aiEnabled).toBe(true);
    enabled = false;
    expect(port.aiEnabled).toBe(false);
    expect(adapter.callCount).toBe(0);
  });
  it("returns ai_disabled without throwing or calling the adapter when AI_ENABLED=false", async () => {
    const adapter = new FakeAiAdapter({
      structuredCostMicroEur: 100_000,
      onGenerateStructured: () => ({
        status: "sin_evaluar",
        quote: "pruebas automatizadas",
      }),
    });
    const store = createInMemoryAiPortStore();
    const port = createAiPort({
      adapter,
      store,
      config: {
        aiEnabled: false,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    });

    const structured = await port.generateStructured(baseStructuredInput());
    expect(structured).toMatchObject({
      ok: false,
      reason: "ai_disabled",
      provider: "fake",
      model: "fake-llm-v1",
    });

    const embedded = await port.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: "emb-v1",
      texts: ["Calidad del software"],
    });
    expect(embedded).toMatchObject({
      ok: false,
      reason: "ai_disabled",
      provider: "fake",
      model: "fake-embed-v1",
    });

    expect(adapter.callCount).toBe(0);
    expect(store.runs).toHaveLength(2);
    expect(store.runs.every((r) => r.status === "disabled")).toBe(true);
    expect(store.runs.every((r) => r.costMicroEur === 0)).toBe(true);
  });

  it("caches structured outputs and embeddings by hash, model, and schema version", async () => {
    const adapter = new FakeAiAdapter({
      structuredCostMicroEur: 20_000,
      embeddingsCostMicroEur: 5_000,
      onGenerateStructured: () => ({
        status: "recomendada",
        quote: "pruebas automatizadas",
      }),
    });
    const store = createInMemoryAiPortStore();
    const port = createAiPort({
      adapter,
      store,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    });

    const first = await port.generateStructured(baseStructuredInput());
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error("expected success");
    expect(first.cacheHit).toBe(false);
    expect(first.usage.costMicroEur).toBe(20_000);
    expect(first.data).toEqual({
      status: "recomendada",
      quote: "pruebas automatizadas",
    });

    const second = await port.generateStructured(baseStructuredInput());
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error("expected cache hit");
    expect(second.cacheHit).toBe(true);
    expect(second.usage.costMicroEur).toBe(0);
    expect(second.inputHash).toBe(first.inputHash);
    expect(adapter.structuredCalls).toHaveLength(1);

    // Changing schemaVersion must bypass the old cache entry.
    const nextVersion = await port.generateStructured({
      ...baseStructuredInput(),
      schemaVersion: "analysis-v2",
    });
    expect(nextVersion.ok).toBe(true);
    if (!nextVersion.ok) throw new Error("expected success");
    expect(nextVersion.cacheHit).toBe(false);
    expect(adapter.structuredCalls).toHaveLength(2);

    // Embeddings also cache identically.
    const emb1 = await port.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: "emb-v1",
      texts: ["Arquitectura del software"],
    });
    const emb2 = await port.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: "emb-v1",
      texts: ["Arquitectura del software"],
    });
    expect(emb1.ok && emb2.ok).toBe(true);
    if (!emb1.ok || !emb2.ok) throw new Error("expected embeddings");
    expect(emb1.cacheHit).toBe(false);
    expect(emb2.cacheHit).toBe(true);
    expect(emb2.data).toEqual(emb1.data);
    expect(adapter.embedCalls).toHaveLength(1);
  });

  it("raises budgetWarning at threshold, blocks when monthly UTC cap is reached, and resets next month", async () => {
    let clock = new Date("2026-12-15T10:00:00Z");
    const adapter = new FakeAiAdapter({
      structuredCostMicroEur: 500_000,
      onGenerateStructured: () => ({
        status: "condicional",
        quote: "pruebas automatizadas",
      }),
    });
    const store = createInMemoryAiPortStore();
    const port = createAiPort({
      adapter,
      store,
      now: () => clock,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    });

    // Call 1: 500_000 / 1_000_000 (50%) -> no warning.
    const call1 = await port.generateStructured({
      ...baseStructuredInput(),
      schemaVersion: "v1",
    });
    expect(call1.ok).toBe(true);
    if (!call1.ok) throw new Error("expected call1 ok");
    expect(call1.budgetWarning).toBe(false);
    expect(call1.spentMicroEur).toBe(500_000);

    // Call 2: 1_000_000 / 1_000_000 (100% >= 80%) -> warning reached.
    const call2 = await port.generateStructured({
      ...baseStructuredInput(),
      schemaVersion: "v2",
    });
    expect(call2.ok).toBe(true);
    if (!call2.ok) throw new Error("expected call2 ok");
    expect(call2.budgetWarning).toBe(true);
    expect(call2.spentMicroEur).toBe(1_000_000);

    // Call 3 (uncached): blocked because monthly spend >= budget.
    const call3 = await port.generateStructured({
      ...baseStructuredInput(),
      schemaVersion: "v3",
    });
    expect(call3).toMatchObject({
      ok: false,
      reason: "budget_exceeded",
      spentMicroEur: 1_000_000,
      budgetMicroEur: 1_000_000,
    });
    expect(adapter.structuredCalls).toHaveLength(2);

    // Advance into next UTC month: budget resets cleanly.
    clock = new Date("2027-01-01T00:00:01Z");
    const call4 = await port.generateStructured({
      ...baseStructuredInput(),
      schemaVersion: "v3",
    });
    expect(call4.ok).toBe(true);
    if (!call4.ok) throw new Error("expected call4 ok in new UTC month");
    expect(call4.spentMicroEur).toBe(500_000);
    expect(call4.budgetWarning).toBe(false);
    expect(adapter.structuredCalls).toHaveLength(3);
  });

  it("blocks uncached calls when monthlyBudgetMicroEur is 0 (fail closed)", async () => {
    const adapter = new FakeAiAdapter({
      structuredCostMicroEur: 0,
      onGenerateStructured: () => ({
        status: "sin_evaluar",
        quote: "pruebas automatizadas",
      }),
    });
    const store = createInMemoryAiPortStore();
    const port = createAiPort({
      adapter,
      store,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 0,
        budgetWarningRatio: 0.8,
      },
    });

    const result = await port.generateStructured(baseStructuredInput());
    expect(result).toMatchObject({
      ok: false,
      reason: "budget_exceeded",
      spentMicroEur: 0,
      budgetMicroEur: 0,
    });
    expect(adapter.callCount).toBe(0);
  });

  it("fails closed on invalid structured JSON output without polluting cache", async () => {
    const adapter = new FakeAiAdapter({
      structuredCostMicroEur: 10_000,
      onGenerateStructured: () => ({
        // Invalid status ("aprobada" is forbidden!) and missing quote.
        status: "aprobada",
      }),
    });
    const store = createInMemoryAiPortStore();
    const port = createAiPort({
      adapter,
      store,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    });

    const result = await port.generateStructured(baseStructuredInput());
    expect(result).toMatchObject({
      ok: false,
      reason: "invalid_output",
    });
    expect(store.cache.size).toBe(0);
    expect(store.runs).toHaveLength(1);
    expect(store.runs[0]?.status).toBe("failed");
    expect(store.runs[0]?.costMicroEur).toBe(10_000);
  });

  it("fails closed when a provider returns non-integer cost metrics or throws", async () => {
    const floatCostAdapter = new FakeAiAdapter({
      onGenerateStructured: () => ({
        status: "sin_evaluar",
        quote: "pruebas",
      }),
      usageOverride: { costMicroEur: 12.5 },
    });
    const store = createInMemoryAiPortStore();
    const port = createAiPort({
      adapter: floatCostAdapter,
      store,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    });

    const floatRes = await port.generateStructured(baseStructuredInput());
    expect(floatRes).toMatchObject({ ok: false, reason: "invalid_output" });
    expect(store.cache.size).toBe(0);

    const throwingAdapter = new FakeAiAdapter({
      onGenerateStructured: () => {
        throw new Error("upstream timeout");
      },
    });
    const port2 = createAiPort({
      adapter: throwingAdapter,
      store,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    });
    const errRes = await port2.generateStructured(baseStructuredInput());
    expect(errRes).toMatchObject({ ok: false, reason: "provider_error" });
    expect(store.runs.at(-1)?.status).toBe("failed");
  });

  it("rejects PII before invoking the adapter or writing any database record", async () => {
    const adapter = new FakeAiAdapter();
    const store = createInMemoryAiPortStore();
    const port = createAiPort({
      adapter,
      store,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    });

    await expect(
      port.generateStructured({
        ...baseStructuredInput(),
        documents: [
          {
            kind: "guide",
            label: "Guía con PII",
            content: "Escribir a estudiante@example.test para dudas.",
          },
        ],
      }),
    ).rejects.toThrow(AiPiiInputError);

    await expect(
      port.generateStructured({
        ...baseStructuredInput(),
        metadata: { userEmail: "no-permitido" },
      }),
    ).rejects.toThrow(AiPiiInputError);

    await expect(
      port.embedTexts({
        model: "fake-embed-v1",
        schemaVersion: "v1",
        texts: ["Teléfono de contacto: +34 600 123 456"],
      }),
    ).rejects.toThrow(AiPiiInputError);

    expect(adapter.callCount).toBe(0);
    expect(store.runs).toHaveLength(0);
    expect(store.cache.size).toBe(0);
  });

  it("computes UTC month ranges across year boundaries", () => {
    const range = getUtcMonthRange(new Date("2026-12-31T23:59:59.999Z"));
    expect(range.monthUtc).toBe("2026-12");
    expect(range.start.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(range.end.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("blocks uncached generation and embeddings fail-closed when max cost is unknown, negative, non-integer, or throwing (AR-18)", async () => {
    const invalidBounds: readonly {
      label: string;
      structured: FakeAiAdapter["estimateStructuredMaxCostMicroEur"];
      embed: FakeAiAdapter["estimateEmbedMaxCostMicroEur"];
    }[] = [
      {
        label: "null",
        structured: () => null,
        embed: () => null,
      },
      {
        label: "undefined",
        structured: () => undefined,
        embed: () => undefined,
      },
      {
        label: "negative",
        structured: () => -1,
        embed: () => -500,
      },
      {
        label: "float",
        structured: () => 12.5,
        embed: () => 0.25,
      },
      {
        label: "NaN",
        structured: () => Number.NaN,
        embed: () => Number.NaN,
      },
      {
        label: "Infinity",
        structured: () => Number.POSITIVE_INFINITY,
        embed: () => Number.POSITIVE_INFINITY,
      },
      {
        label: "pg int4 overflow",
        structured: () => 2_147_483_648,
        embed: () => 2_147_483_648,
      },
      {
        label: "throwing estimator",
        structured: () => {
          throw new Error("pricing table missing");
        },
        embed: () => {
          throw new Error("pricing table missing");
        },
      },
    ];

    for (const [index, spec] of invalidBounds.entries()) {
      const store = createInMemoryAiPortStore();
      const adapter = new FakeAiAdapter({
        structuredCostMicroEur: 10_000,
        embeddingsCostMicroEur: 5_000,
        structuredMaxCostMicroEur: spec.structured,
        embeddingsMaxCostMicroEur: spec.embed,
        onGenerateStructured: () => ({
          status: "recomendada",
          quote: "pruebas automatizadas",
        }),
      });
      const port = createAiPort({
        adapter,
        store,
        config: {
          aiEnabled: true,
          monthlyBudgetMicroEur: 1_000_000,
          budgetWarningRatio: 0.8,
        },
      });

      const gen = await port.generateStructured({
        ...baseStructuredInput(),
        schemaVersion: `unknown-gen-${index}`,
      });
      expect(gen, spec.label).toMatchObject({
        ok: false,
        reason: "budget_exceeded",
        budgetBlockReason: "unknown_max_cost",
        spentMicroEur: 0,
        budgetMicroEur: 1_000_000,
      });

      const emb = await port.embedTexts({
        model: "fake-embed-v1",
        schemaVersion: `unknown-emb-${index}`,
        texts: ["Arquitectura modular"],
      });
      expect(emb, spec.label).toMatchObject({
        ok: false,
        reason: "budget_exceeded",
        budgetBlockReason: "unknown_max_cost",
        spentMicroEur: 0,
        budgetMicroEur: 1_000_000,
      });

      expect(adapter.callCount, spec.label).toBe(0);
      expect(store.reservations, spec.label).toHaveLength(0);
      expect(store.runs, spec.label).toHaveLength(2);
      expect(
        store.runs.every(
          (r) => r.status === "budget_exceeded" && r.costMicroEur === 0,
        ),
        spec.label,
      ).toBe(true);
    }

    // Missing estimator methods on a custom adapter also block fail-closed.
    const store = createInMemoryAiPortStore();
    let customCalls = 0;
    const customPort = createAiPort({
      adapter: {
        provider: "custom-no-estimator",
        async generateStructured() {
          customCalls += 1;
          return {
            rawOutput: { status: "sin_evaluar", quote: "x" },
            usage: { inputTokens: 1, outputTokens: 1, costMicroEur: 1 },
          };
        },
        async embedTexts() {
          customCalls += 1;
          return {
            vectors: [[1, 0]],
            usage: { inputTokens: 1, outputTokens: 0, costMicroEur: 1 },
          };
        },
      },
      store,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    });
    expect(
      await customPort.generateStructured(baseStructuredInput()),
    ).toMatchObject({
      ok: false,
      reason: "budget_exceeded",
      budgetBlockReason: "unknown_max_cost",
    });
    expect(
      await customPort.embedTexts({
        model: "m",
        schemaVersion: "v1",
        texts: ["Temario"],
      }),
    ).toMatchObject({
      ok: false,
      reason: "budget_exceeded",
      budgetBlockReason: "unknown_max_cost",
    });
    expect(customCalls).toBe(0);
  });

  it("reserves conservative max cost while in flight, releases unused balance on settlement, and preserves cache/PII/kill-switch guards (AR-18)", async () => {
    const fixedNow = new Date("2026-12-15T10:00:00Z");
    const store = createInMemoryAiPortStore();
    const config = {
      aiEnabled: true,
      monthlyBudgetMicroEur: 1_000_000,
      budgetWarningRatio: 0.8,
    };
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });

    const firstAdapter = new FakeAiAdapter({
      structuredCostMicroEur: 250_000,
      structuredMaxCostMicroEur: 600_000,
      onGenerateStructured: async () => {
        await gate;
        return { status: "recomendada", quote: "pruebas automatizadas" };
      },
    });
    const secondAdapter = new FakeAiAdapter({
      embeddingsCostMicroEur: 550_000,
      embeddingsMaxCostMicroEur: 550_000,
    });
    const firstPort = createAiPort({
      adapter: firstAdapter,
      store,
      now: () => fixedNow,
      config,
    });
    const secondPort = createAiPort({
      adapter: secondAdapter,
      store,
      now: () => fixedNow,
      config,
    });

    const inFlight = firstPort.generateStructured(baseStructuredInput());
    // Wait a microtask so prepareOperation completes and adapter pauses on gate.
    await Promise.resolve();
    await Promise.resolve();

    expect(store.getPendingReservedMicroEur("2026-12")).toBe(600_000);
    expect(
      store.getMonthlySpentMicroEur(
        new Date("2026-12-01T00:00:00Z"),
        new Date("2027-01-01T00:00:00Z"),
      ),
    ).toBe(0);

    // 600_000 reserved + 550_000 requested > 1_000_000 -> blocked immediately.
    const blockedWhileInFlight = await secondPort.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: "emb-v1",
      texts: ["Calidad del software"],
    });
    expect(blockedWhileInFlight).toMatchObject({
      ok: false,
      reason: "budget_exceeded",
      budgetBlockReason: "insufficient_budget",
      spentMicroEur: 600_000,
      budgetMicroEur: 1_000_000,
    });
    expect(secondAdapter.callCount).toBe(0);

    // Release first call -> settles at 250_000 and frees unused 350_000 reserve.
    releaseGate();
    const firstResult = await inFlight;
    expect(firstResult).toMatchObject({
      ok: true,
      usage: { costMicroEur: 250_000 },
      spentMicroEur: 250_000,
      budgetWarning: false,
    });
    expect(store.getPendingReservedMicroEur("2026-12")).toBe(0);

    // Retry second call now fits (250_000 + 550_000 = 800_000 -> hits 80% warning).
    const secondResult = await secondPort.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: "emb-v1",
      texts: ["Calidad del software"],
    });
    expect(secondResult).toMatchObject({
      ok: true,
      usage: { costMicroEur: 550_000 },
      spentMicroEur: 800_000,
      budgetWarning: true,
    });

    // Even with unknown max cost, legitimate cache hits, PII guard and kill-switch remain intact.
    const unknownAdapter = new FakeAiAdapter({
      structuredMaxCostMicroEur: null,
      embeddingsMaxCostMicroEur: -1,
    });
    const unknownPort = createAiPort({
      adapter: unknownAdapter,
      store,
      now: () => fixedNow,
      config,
    });
    const cachedHit = await unknownPort.generateStructured(
      baseStructuredInput(),
    );
    expect(cachedHit).toMatchObject({
      ok: true,
      cacheHit: true,
      usage: { costMicroEur: 0 },
      spentMicroEur: 800_000,
      budgetWarning: true,
    });
    expect(unknownAdapter.callCount).toBe(0);

    await expect(
      unknownPort.generateStructured({
        ...baseStructuredInput(),
        documents: [
          {
            kind: "guide",
            label: "Con correo",
            content: "persona@example.test",
          },
        ],
      }),
    ).rejects.toThrow(AiPiiInputError);

    const disabledPort = createAiPort({
      adapter: unknownAdapter,
      store,
      now: () => fixedNow,
      config: { ...config, aiEnabled: false },
    });
    expect(
      await disabledPort.generateStructured({
        ...baseStructuredInput(),
        schemaVersion: "disabled-v1",
      }),
    ).toMatchObject({ ok: false, reason: "ai_disabled" });
    expect(unknownAdapter.callCount).toBe(0);
  });

  it("charges the reserved upper bound fail-closed if a provider returns corrupt usage after being called", async () => {
    const store = createInMemoryAiPortStore();
    const adapter = new FakeAiAdapter({
      structuredCostMicroEur: 0,
      structuredMaxCostMicroEur: 75_000,
      usageOverride: { costMicroEur: -10 },
      onGenerateStructured: () => ({
        status: "sin_evaluar",
        quote: "pruebas",
      }),
    });
    const port = createAiPort({
      adapter,
      store,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    });

    const res = await port.generateStructured(baseStructuredInput());
    expect(res).toMatchObject({ ok: false, reason: "invalid_output" });
    expect(store.cache.size).toBe(0);
    expect(store.runs).toHaveLength(1);
    expect(store.runs[0]).toMatchObject({
      status: "failed",
      costMicroEur: 75_000,
    });
  });
});
