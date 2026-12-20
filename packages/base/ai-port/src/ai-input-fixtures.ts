import { expect } from "vitest";
import { z } from "zod";
import { FakeAiAdapter } from "./fake-adapter.ts";
import { AiPiiInputError, type AiPiiViolationKind } from "./pii-guard.ts";
import { createAiPort, createInMemoryAiPortStore } from "./service.ts";
import type { GenerateStructuredInput, PromptDocument } from "./types.ts";

export const okSchema = z.object({ ok: z.literal(true) });
export type OkInput = Partial<GenerateStructuredInput<typeof okSchema>>;

export const guide = (content: string, extra?: Partial<PromptDocument>) => ({
  kind: "guide" as const,
  label: "Materia A",
  content,
  ...extra,
});

export function createPrivacyPort(aiEnabled = true) {
  const adapter = new FakeAiAdapter({
    structuredCostMicroEur: 1_000,
    embeddingsCostMicroEur: 500,
    onGenerateStructured: () => ({ ok: true as const }),
  });
  const store = createInMemoryAiPortStore();
  const config = {
    aiEnabled,
    monthlyBudgetMicroEur: 100_000,
    budgetWarningRatio: 0.8,
  };
  const now = () => new Date("2026-12-19T12:00:00Z");
  return {
    adapter,
    store,
    port: createAiPort({ adapter, store, now, config }),
  };
}

export function makeInput(overrides: OkInput = {}) {
  return {
    model: "fake-llm-v1",
    schemaVersion: "v1",
    systemInstruction: "Compara.",
    taskInstruction: "Evalúa.",
    documents: [
      guide("Programación, álgebra y evaluación (6,0 ECTS, 2026-27)."),
      {
        kind: "rule" as const,
        label: "Regla A",
        content: "¿Cumple? 2/3 y ±1 ECTS.",
      },
    ],
    outputSchema: okSchema,
    outputSchemaDescription: '{"ok":true}',
    metadata: { titulación: "Grado Ficticio", créditos: 6, idioma: "español" },
    ...overrides,
  };
}

export async function expectPiiBlocked(
  input: OkInput | string[],
  kind: AiPiiViolationKind,
  subpath: string,
  secret: string,
  aiEnabled = true,
): Promise<void> {
  const { adapter, store, port } = createPrivacyPort(aiEnabled);
  const isEmb = Array.isArray(input);
  let caught: unknown;
  try {
    await (isEmb
      ? port.embedTexts({
          model: "fake-embed-v1",
          schemaVersion: "v1",
          texts: input,
        })
      : port.generateStructured(makeInput(input)));
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(AiPiiInputError);
  const err = caught as AiPiiInputError;
  const root = isEmb ? "embeddings" : "structured_generation";
  expect(err.code).toBe("AI_PII_DETECTED");
  expect(err.violations).toContainEqual({ kind, path: `${root}.${subpath}` });
  expect(err.message).not.toContain(secret);
  expect(adapter.callCount).toBe(0);
  expect(store.runs).toHaveLength(0);
  expect(store.cache.size).toBe(0);
}
