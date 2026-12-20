import { randomUUID } from "node:crypto";
import {
  AiPiiInputError,
  createAiPort,
  FakeAiAdapter,
  getAiCostSummary,
} from "@ea/ai-port";
import { closeDb } from "@ea/db";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { closeSql, sql } from "./helpers.ts";

const recommendationSchema = z.object({
  status: z.enum(["recomendada", "condicional", "sin_evaluar"]),
  evidenceQuote: z.string().min(1),
});

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("@ea/ai-port PostgreSQL integration (I2-02a)", () => {
  it("persists and hits ai_port.ai_cache on identical calls and separates by schemaVersion", async () => {
    const tag = randomUUID();
    const fixedNow = new Date("2091-01-15T12:00:00Z");
    const adapter = new FakeAiAdapter({
      provider: `fake-${tag.slice(0, 8)}`,
      structuredCostMicroEur: 25_000,
      embeddingsCostMicroEur: 4_000,
      onGenerateStructured: () => ({
        status: "recomendada",
        evidenceQuote: "arquitectura modular y pruebas automatizadas",
      }),
    });

    const port = createAiPort({
      adapter,
      now: () => fixedNow,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 500_000,
        budgetWarningRatio: 0.8,
      },
    });

    const input = {
      model: "fake-llm-v1",
      schemaVersion: `schema-v1-${tag}`,
      systemInstruction: "Compara dos guías docentes citando literalmente.",
      taskInstruction: "Devuelve el estado y la cita literal.",
      documents: [
        {
          kind: "guide" as const,
          label: `Origen ${tag}`,
          content: "Contenidos: arquitectura modular y pruebas automatizadas.",
        },
      ],
      outputSchema: recommendationSchema,
    };

    const first = await port.generateStructured(input);
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error("expected first call to succeed");
    expect(first.cacheHit).toBe(false);
    expect(first.usage.costMicroEur).toBe(25_000);
    expect(adapter.structuredCalls).toHaveLength(1);

    // Second identical call must hit ai_port.ai_cache in PostgreSQL at 0 micro-EUR.
    const second = await port.generateStructured(input);
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error("expected second call to hit cache");
    expect(second.cacheHit).toBe(true);
    expect(second.usage.costMicroEur).toBe(0);
    expect(second.data).toEqual(first.data);
    expect(second.inputHash).toBe(first.inputHash);
    expect(adapter.structuredCalls).toHaveLength(1);

    // Different schemaVersion misses cache and invokes the adapter again.
    const third = await port.generateStructured({
      ...input,
      schemaVersion: `schema-v2-${tag}`,
    });
    expect(third.ok).toBe(true);
    if (!third.ok) throw new Error("expected third call to succeed");
    expect(third.cacheHit).toBe(false);
    expect(adapter.structuredCalls).toHaveLength(2);

    // Embeddings cache end-to-end in PostgreSQL.
    const emb1 = await port.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: `emb-v1-${tag}`,
      texts: [`Temario de sistemas distribuidos ${tag}`],
    });
    const emb2 = await port.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: `emb-v1-${tag}`,
      texts: [`Temario de sistemas distribuidos ${tag}`],
    });
    expect(emb1.ok && emb2.ok).toBe(true);
    if (!emb1.ok || !emb2.ok) throw new Error("expected embeddings ok");
    expect(emb1.cacheHit).toBe(false);
    expect(emb2.cacheHit).toBe(true);
    expect(emb2.data).toEqual(emb1.data);
    expect(adapter.embedCalls).toHaveLength(1);

    // Verify no prompt text or user data was stored in ai_port.ai_run.
    const { rows: columns } = await sql().query<{ column_name: string }>(`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'ai_port' AND table_name = 'ai_run'
      ORDER BY column_name
    `);
    const columnNames = columns.map((c) => c.column_name);
    expect(columnNames).not.toContain("prompt");
    expect(columnNames).not.toContain("text");
    expect(columnNames).not.toContain("email");
    expect(columnNames).not.toContain("user_id");
  });

  it("handles kill-switch (AI_ENABLED=false) without throwing and records disabled runs", async () => {
    const tag = randomUUID();
    const fixedNow = new Date("2091-02-10T09:00:00Z");
    const adapter = new FakeAiAdapter({
      provider: `disabled-${tag.slice(0, 8)}`,
      structuredCostMicroEur: 100_000,
    });
    const port = createAiPort({
      adapter,
      now: () => fixedNow,
      config: {
        aiEnabled: false,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    });

    const result = await port.generateStructured({
      model: "fake-llm-v1",
      schemaVersion: `v1-${tag}`,
      systemInstruction: "Compara competencias.",
      taskInstruction: "Evalúa.",
      documents: [
        {
          kind: "guide",
          label: `Guía ${tag}`,
          content: "Temario de ingeniería de software.",
        },
      ],
      outputSchema: recommendationSchema,
    });

    expect(result).toMatchObject({
      ok: false,
      reason: "ai_disabled",
    });
    expect(adapter.callCount).toBe(0);

    const summary = await getAiCostSummary({
      now: fixedNow,
      config: {
        aiEnabled: false,
        monthlyBudgetMicroEur: 1_000_000,
        budgetWarningRatio: 0.8,
      },
    });
    expect(summary.aiEnabled).toBe(false);
    expect(summary.disabledRunsCount).toBeGreaterThanOrEqual(1);
    expect(summary.spentMicroEur).toBe(0);
  });

  it("enforces exact integer micro-euro monthly UTC cap, warning threshold, and next-month reset", async () => {
    const tag = randomUUID();
    let clock = new Date("2091-03-20T15:00:00Z");
    const adapter = new FakeAiAdapter({
      provider: `budget-${tag.slice(0, 8)}`,
      structuredCostMicroEur: 400_000,
      onGenerateStructured: () => ({
        status: "condicional",
        evidenceQuote: "sistemas operativos",
      }),
    });
    const config = {
      aiEnabled: true,
      monthlyBudgetMicroEur: 1_000_000,
      budgetWarningRatio: 0.8,
    };
    const port = createAiPort({
      adapter,
      now: () => clock,
      config,
    });

    const makeCall = (suffix: string) =>
      port.generateStructured({
        model: "fake-llm-v1",
        schemaVersion: `v1-${tag}-${suffix}`,
        systemInstruction: "Compara.",
        taskInstruction: "Evalúa.",
        documents: [
          {
            kind: "guide",
            label: `Guía ${suffix}`,
            content: `Contenidos de sistemas operativos ${tag} ${suffix}.`,
          },
        ],
        outputSchema: recommendationSchema,
      });

    // 400_000 / 1_000_000 -> no warning.
    const r1 = await makeCall("a");
    expect(r1.ok).toBe(true);
    if (!r1.ok) throw new Error("expected r1 ok");
    expect(r1.budgetWarning).toBe(false);
    expect(r1.spentMicroEur).toBe(400_000);

    // 800_000 / 1_000_000 -> warning threshold reached (80%).
    const r2 = await makeCall("b");
    expect(r2.ok).toBe(true);
    if (!r2.ok) throw new Error("expected r2 ok");
    expect(r2.budgetWarning).toBe(true);
    expect(r2.spentMicroEur).toBe(800_000);

    // 800_000 + 400_000 > 1_000_000 -> blocked before calling the adapter (AR-18).
    const r3 = await makeCall("c");
    expect(r3).toMatchObject({
      ok: false,
      reason: "budget_exceeded",
      budgetBlockReason: "insufficient_budget",
      spentMicroEur: 800_000,
      budgetMicroEur: 1_000_000,
    });
    expect(adapter.structuredCalls).toHaveLength(2);

    // A smaller call fitting the remaining 200_000 reaches the exact 1_000_000 cap.
    const exactFitAdapter = new FakeAiAdapter({
      provider: adapter.provider,
      structuredCostMicroEur: 200_000,
      onGenerateStructured: () => ({
        status: "condicional",
        evidenceQuote: "sistemas operativos",
      }),
    });
    const exactFitPort = createAiPort({
      adapter: exactFitAdapter,
      now: () => clock,
      config,
    });
    const rExact = await exactFitPort.generateStructured({
      model: "fake-llm-v1",
      schemaVersion: `v1-${tag}-exact`,
      systemInstruction: "Compara.",
      taskInstruction: "Evalúa.",
      documents: [
        {
          kind: "guide",
          label: "Guía exact",
          content: `Contenidos de sistemas operativos ${tag} exact.`,
        },
      ],
      outputSchema: recommendationSchema,
    });
    expect(rExact.ok).toBe(true);
    if (!rExact.ok) throw new Error("expected rExact ok");
    expect(rExact.spentMicroEur).toBe(1_000_000);
    expect(rExact.budgetWarning).toBe(true);

    // Next uncached call must be blocked because spent >= monthly budget.
    const r4 = await makeCall("d");
    expect(r4).toMatchObject({
      ok: false,
      reason: "budget_exceeded",
      spentMicroEur: 1_000_000,
      budgetMicroEur: 1_000_000,
    });
    expect(adapter.structuredCalls).toHaveLength(2);
    expect(exactFitAdapter.structuredCalls).toHaveLength(1);

    const marchSummary = await getAiCostSummary({ now: clock, config });
    expect(marchSummary.monthUtc).toBe("2091-03");
    expect(marchSummary.spentMicroEur).toBe(1_000_000);
    expect(marchSummary.reservedMicroEur).toBe(0);
    expect(marchSummary.pendingReservationsCount).toBe(0);
    expect(marchSummary.warningReached).toBe(true);
    expect(marchSummary.budgetExceeded).toBe(true);
    expect(marchSummary.budgetExceededRunsCount).toBe(2);
    expect(marchSummary.byModelAndOperation).toEqual([
      expect.objectContaining({
        operation: "structured_generation",
        provider: adapter.provider,
        model: "fake-llm-v1",
        costMicroEur: 1_000_000,
      }),
    ]);

    // Roll into next UTC month: spend resets and call succeeds.
    clock = new Date("2091-04-01T00:00:05Z");
    const r5 = await makeCall("d");
    expect(r5.ok).toBe(true);
    if (!r5.ok) throw new Error("expected r5 ok in April");
    expect(r5.spentMicroEur).toBe(400_000);
    expect(r5.budgetWarning).toBe(false);
    expect(adapter.structuredCalls).toHaveLength(3);
  });

  it("fails closed on invalid JSON output and rejects PII before DB/adapter", async () => {
    const tag = randomUUID();
    const fixedNow = new Date("2091-05-10T10:00:00Z");
    const invalidAdapter = new FakeAiAdapter({
      provider: `invalid-${tag.slice(0, 8)}`,
      structuredCostMicroEur: 15_000,
      onGenerateStructured: () => ({ status: "aprobada", evidenceQuote: "" }),
    });
    const port = createAiPort({
      adapter: invalidAdapter,
      now: () => fixedNow,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 500_000,
        budgetWarningRatio: 0.8,
      },
    });

    const invalidResult = await port.generateStructured({
      model: "fake-llm-v1",
      schemaVersion: `invalid-${tag}`,
      systemInstruction: "Compara.",
      taskInstruction: "Evalúa.",
      documents: [
        {
          kind: "guide",
          label: "Guía de prueba",
          content: `Temario limpio ${tag}.`,
        },
      ],
      outputSchema: recommendationSchema,
    });
    expect(invalidResult).toMatchObject({
      ok: false,
      reason: "invalid_output",
    });

    // Must not have cached the invalid output.
    const { rows: cacheRows } = await sql().query(
      "SELECT id FROM ai_port.ai_cache WHERE provider = $1",
      [invalidAdapter.provider],
    );
    expect(cacheRows).toHaveLength(0);

    // PII input throws AiPiiInputError before adapter or DB is touched.
    await expect(
      port.generateStructured({
        model: "fake-llm-v1",
        schemaVersion: `pii-${tag}`,
        systemInstruction: "Compara.",
        taskInstruction: "Evalúa.",
        documents: [
          {
            kind: "guide",
            label: "Guía con correo",
            content: "Contacto privado: persona.ficticia@example.test",
          },
        ],
        outputSchema: recommendationSchema,
      }),
    ).rejects.toThrow(AiPiiInputError);

    expect(invalidAdapter.structuredCalls).toHaveLength(1);
  });

  it("protects ai_port.ai_run against UPDATE, DELETE, and TRUNCATE even as schema owner", async () => {
    const tag = randomUUID();
    const fixedNow = new Date("2091-06-01T08:00:00Z");
    const adapter = new FakeAiAdapter({
      provider: `append-${tag.slice(0, 8)}`,
      structuredCostMicroEur: 1_000,
      onGenerateStructured: () => ({
        status: "sin_evaluar",
        evidenceQuote: "redes de computadores",
      }),
    });
    const port = createAiPort({
      adapter,
      now: () => fixedNow,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: 100_000,
        budgetWarningRatio: 0.8,
      },
    });

    const run = await port.generateStructured({
      model: "fake-llm-v1",
      schemaVersion: `append-${tag}`,
      systemInstruction: "Compara.",
      taskInstruction: "Evalúa.",
      documents: [
        {
          kind: "guide",
          label: "Redes",
          content: `Temario de redes de computadores ${tag}.`,
        },
      ],
      outputSchema: recommendationSchema,
    });
    expect(run.ok).toBe(true);
    if (!run.ok) throw new Error("expected run ok");

    await expect(
      sql().query(
        "UPDATE ai_port.ai_run SET cost_micro_eur = 0 WHERE id = $1",
        [run.runId],
      ),
    ).rejects.toMatchObject({ code: "42501" });

    await expect(
      sql().query("DELETE FROM ai_port.ai_run WHERE id = $1", [run.runId]),
    ).rejects.toMatchObject({ code: "42501" });

    await expect(
      sql().query("TRUNCATE ai_port.ai_run, ai_port.ai_budget_settlement"),
    ).rejects.toMatchObject({
      code: "42501",
    });
  });
});
