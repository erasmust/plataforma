import { describe, expect, it } from "vitest";
import { FakeAiAdapter } from "./fake-adapter.ts";
import { buildSafePromptEnvelope } from "./prompt-framing.ts";

describe("FakeAiAdapter", () => {
  it("produces deterministic structured outputs and embeddings with zero network calls", async () => {
    const adapter = new FakeAiAdapter({
      structuredCostMicroEur: 1_500,
      embeddingsCostMicroEur: 250,
      embeddingDimensions: 6,
    });
    const prompt = buildSafePromptEnvelope({
      systemInstruction: "Compara competencias.",
      taskInstruction: "Analiza la equivalencia.",
      documents: [
        {
          kind: "guide",
          label: "Guía origen",
          content: "Estructuras de datos y algoritmos.",
        },
      ],
    });

    const first = await adapter.generateStructured({
      model: "fake-llm-v1",
      schemaVersion: "v1",
      prompt,
    });
    const second = await adapter.generateStructured({
      model: "fake-llm-v1",
      schemaVersion: "v1",
      prompt,
    });

    expect(first.rawOutput).toEqual(second.rawOutput);
    expect(first.usage.costMicroEur).toBe(1_500);
    expect(Number.isInteger(first.usage.inputTokens)).toBe(true);
    expect(Number.isInteger(first.usage.outputTokens)).toBe(true);
    expect(adapter.structuredCalls).toHaveLength(2);

    const emb1 = await adapter.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: "v1",
      texts: ["Algoritmos", "Bases de datos"],
    });
    const emb2 = await adapter.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: "v1",
      texts: ["Algoritmos", "Bases de datos"],
    });

    expect(emb1.vectors).toEqual(emb2.vectors);
    expect(emb1.vectors).toHaveLength(2);
    expect(emb1.vectors[0]).toHaveLength(6);
    expect(emb1.vectors[0]).not.toEqual(emb1.vectors[1]);
    expect(emb1.usage.costMicroEur).toBe(250);
    expect(adapter.callCount).toBe(4);
  });

  it("rejects negative or non-integer cost configuration", () => {
    expect(() => new FakeAiAdapter({ structuredCostMicroEur: -1 })).toThrow(
      RangeError,
    );
    expect(() => new FakeAiAdapter({ structuredCostMicroEur: 1.5 })).toThrow(
      RangeError,
    );
    expect(() => new FakeAiAdapter({ embeddingDimensions: 0 })).toThrow(
      RangeError,
    );
  });

  it("estimates pre-call upper-bound costs and supports custom/unknown overrides (AR-18)", () => {
    const prompt = buildSafePromptEnvelope({
      systemInstruction: "Compara.",
      taskInstruction: "Evalúa.",
      documents: [{ kind: "guide", label: "Guía", content: "Temario." }],
    });
    const structuredReq = { model: "fake-llm-v1", schemaVersion: "v1", prompt };
    const embedReq = {
      model: "fake-embed-v1",
      schemaVersion: "v1",
      texts: ["Algoritmos"],
    };

    const defaults = new FakeAiAdapter({
      structuredCostMicroEur: 1_500,
      embeddingsCostMicroEur: 250,
    });
    expect(defaults.estimateStructuredMaxCostMicroEur(structuredReq)).toBe(
      1_500,
    );
    expect(defaults.estimateEmbedMaxCostMicroEur(embedReq)).toBe(250);

    const unknown = new FakeAiAdapter({
      structuredMaxCostMicroEur: null,
      embeddingsMaxCostMicroEur: () => undefined,
    });
    expect(unknown.estimateStructuredMaxCostMicroEur(structuredReq)).toBeNull();
    expect(unknown.estimateEmbedMaxCostMicroEur(embedReq)).toBeUndefined();

    const conservative = new FakeAiAdapter({
      structuredCostMicroEur: 1_500,
      structuredMaxCostMicroEur: 5_000,
      embeddingsCostMicroEur: 250,
      embeddingsMaxCostMicroEur: (req) => req.texts.length * 1_000,
    });
    expect(conservative.estimateStructuredMaxCostMicroEur(structuredReq)).toBe(
      5_000,
    );
    expect(conservative.estimateEmbedMaxCostMicroEur(embedReq)).toBe(1_000);
  });
});
