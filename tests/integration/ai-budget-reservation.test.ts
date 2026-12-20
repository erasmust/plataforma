import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  AiPiiInputError,
  type AiPortConfig,
  createAiPort,
  FakeAiAdapter,
  getAiCostSummary,
  getUtcMonthRange,
} from "@ea/ai-port";
import { closeDb } from "@ea/db";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { closeSql, sql } from "./helpers.ts";

const CAP = 1_000_000;
const verdictSchema = z.object({
  status: z.enum(["recomendada", "condicional", "sin_evaluar"]),
  evidenceQuote: z.string().min(1),
});

const PROCESS_CONSTRAINT_PREFIX = `ai_res_fault_${randomUUID().replaceAll("-", "").slice(0, 8)}_`;
const activeConstraints = new Set<string>();

async function addRunFaultConstraint(
  name: string,
  provider: string,
): Promise<void> {
  if (!name.startsWith(PROCESS_CONSTRAINT_PREFIX)) {
    throw new Error(`Unexpected constraint name: ${name}`);
  }
  activeConstraints.add(name);
  await sql().query(
    `ALTER TABLE ai_port.ai_run ADD CONSTRAINT "${name}" CHECK (provider <> '${provider}') NOT VALID`,
  );
}

async function dropRunFaultConstraint(name: string): Promise<void> {
  if (!name.startsWith(PROCESS_CONSTRAINT_PREFIX)) {
    throw new Error(`Unexpected constraint name: ${name}`);
  }
  await sql().query(
    `ALTER TABLE ai_port.ai_run DROP CONSTRAINT IF EXISTS "${name}"`,
  );
  activeConstraints.delete(name);
}

async function cleanupConstraints(): Promise<void> {
  for (const name of [...activeConstraints]) {
    await dropRunFaultConstraint(name);
  }
}

function runChildProcessCall(payload: {
  monthIso: string;
  provider: string;
  slot: string;
  costMicroEur: number;
  capMicroEur: number;
  operation: "structured_generation" | "embeddings";
}): Promise<{
  ok: boolean;
  reason?: string;
  spentMicroEur?: number;
  adapterCalls: number;
}> {
  const script = `
import { createAiPort, FakeAiAdapter } from "@ea/ai-port";
import { closeDb } from "@ea/db";
import { z } from "zod";

const input = JSON.parse(process.argv[1]);
const schema = z.object({
  status: z.enum(["recomendada", "condicional", "sin_evaluar"]),
  evidenceQuote: z.string().min(1),
});
const adapter = new FakeAiAdapter({
  provider: input.provider,
  structuredCostMicroEur: input.costMicroEur,
  embeddingsCostMicroEur: input.costMicroEur,
  onGenerateStructured: () => ({
    status: "recomendada",
    evidenceQuote: input.slot,
  }),
  onEmbedTexts: (req) => req.texts.map(() => [0.6, 0.8, 0, 0]),
});
const port = createAiPort({
  adapter,
  now: () => new Date(input.monthIso),
  config: {
    aiEnabled: true,
    monthlyBudgetMicroEur: input.capMicroEur,
    budgetWarningRatio: 0.8,
  },
});
try {
  const res = input.operation === "structured_generation"
    ? await port.generateStructured({
        model: "fake-llm-v1",
        schemaVersion: "xproc-" + input.slot,
        systemInstruction: "Compara guías citando literalmente.",
        taskInstruction: "Devuelve estado y cita literal.",
        documents: [{ kind: "guide", label: "Guía " + input.slot, content: "Temario " + input.slot + "." }],
        outputSchema: schema,
      })
    : await port.embedTexts({
        model: "fake-embed-v1",
        schemaVersion: "xproc-emb-" + input.slot,
        texts: ["Temario vectorial " + input.slot + "."],
      });
  process.stdout.write(JSON.stringify({
    ok: res.ok,
    reason: res.ok ? undefined : res.reason,
    spentMicroEur: "spentMicroEur" in res ? res.spentMicroEur : undefined,
    adapterCalls: adapter.callCount,
  }));
} finally {
  await closeDb();
}
`;

  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", script, JSON.stringify(payload)],
      {
        cwd: process.cwd(),
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`Child exited with code ${code}: ${stderr}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (error) {
        reject(
          new Error(
            `Invalid JSON from child (${stdout}): ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
    });
  });
}

afterEach(async () => {
  await cleanupConstraints();
});

afterAll(async () => {
  await cleanupConstraints();
  await closeDb();
  await closeSql();
});

describe("@ea/ai-port AR-18 budget reservations, short locks, reconciliation, and cross-process enforcement", () => {
  it("blocks unknown, negative, non-integer, and throwing max costs while preserving PII guard, kill-switch, and legitimate cache hits (2084-01)", async () => {
    const tag = randomUUID();
    const now = new Date("2084-01-15T10:00:00.000Z");
    const provider = `ar18_unknown_${tag.replaceAll("-", "")}`;
    const config: AiPortConfig = {
      aiEnabled: true,
      monthlyBudgetMicroEur: CAP,
      budgetWarningRatio: 0.8,
    };

    // Seed one legitimate cached structured response and one cached embeddings response.
    const seedAdapter = new FakeAiAdapter({
      provider,
      structuredCostMicroEur: 25_000,
      embeddingsCostMicroEur: 5_000,
      onGenerateStructured: () => ({
        status: "recomendada",
        evidenceQuote: "arquitectura limpia",
      }),
    });
    const seedPort = createAiPort({
      adapter: seedAdapter,
      now: () => now,
      config,
    });
    const cachedGenInput = {
      model: "fake-llm-v1",
      schemaVersion: `seed-gen-${tag}`,
      systemInstruction: "Compara.",
      taskInstruction: "Evalúa.",
      documents: [
        {
          kind: "guide" as const,
          label: "Guía origen",
          content: `Contenidos: arquitectura limpia (${tag}).`,
        },
      ],
      outputSchema: verdictSchema,
    };
    const cachedEmbInput = {
      model: "fake-embed-v1",
      schemaVersion: `seed-emb-${tag}`,
      texts: [`Temario de sistemas (${tag}).`],
    };
    const seededGen = await seedPort.generateStructured(cachedGenInput);
    const seededEmb = await seedPort.embedTexts(cachedEmbInput);
    expect(seededGen.ok && seededEmb.ok).toBe(true);
    expect(seedAdapter.callCount).toBe(2);

    const invalidCases = [
      { label: "null", value: null as number | null },
      { label: "negative", value: -1 },
      { label: "float", value: 12.5 },
      { label: "NaN", value: Number.NaN },
      { label: "overflow", value: 2_147_483_648 },
    ];

    for (const [idx, bad] of invalidCases.entries()) {
      const adapter = new FakeAiAdapter({
        provider,
        structuredCostMicroEur: 10_000,
        embeddingsCostMicroEur: 10_000,
        structuredMaxCostMicroEur: bad.value,
        embeddingsMaxCostMicroEur: bad.value,
      });
      const port = createAiPort({ adapter, now: () => now, config });

      const genBlocked = await port.generateStructured({
        ...cachedGenInput,
        schemaVersion: `bad-gen-${idx}-${tag}`,
      });
      expect(genBlocked, bad.label).toMatchObject({
        ok: false,
        reason: "budget_exceeded",
        budgetBlockReason: "unknown_max_cost",
        spentMicroEur: 30_000,
        budgetMicroEur: CAP,
      });

      const embBlocked = await port.embedTexts({
        model: "fake-embed-v1",
        schemaVersion: `bad-emb-${idx}-${tag}`,
        texts: [`Temario bloqueado ${idx} (${tag}).`],
      });
      expect(embBlocked, bad.label).toMatchObject({
        ok: false,
        reason: "budget_exceeded",
        budgetBlockReason: "unknown_max_cost",
        spentMicroEur: 30_000,
        budgetMicroEur: CAP,
      });

      expect(adapter.callCount, bad.label).toBe(0);
    }

    // Throwing estimator also blocks fail-closed for uncached calls, yet still
    // serves legitimate cache hits, rejects PII, and respects AI_ENABLED=false.
    const throwingAdapter = new FakeAiAdapter({
      provider,
      structuredMaxCostMicroEur: () => {
        throw new Error("no price table");
      },
      embeddingsMaxCostMicroEur: () => {
        throw new Error("no price table");
      },
    });
    const throwingPort = createAiPort({
      adapter: throwingAdapter,
      now: () => now,
      config,
    });

    expect(
      await throwingPort.generateStructured({
        ...cachedGenInput,
        schemaVersion: `throw-gen-${tag}`,
      }),
    ).toMatchObject({
      ok: false,
      reason: "budget_exceeded",
      budgetBlockReason: "unknown_max_cost",
    });

    // Legitimate cache hits still succeed at 0 cost without calling the adapter.
    expect(await throwingPort.generateStructured(cachedGenInput)).toMatchObject(
      {
        ok: true,
        cacheHit: true,
        usage: { costMicroEur: 0 },
      },
    );
    expect(await throwingPort.embedTexts(cachedEmbInput)).toMatchObject({
      ok: true,
      cacheHit: true,
      usage: { costMicroEur: 0 },
    });

    // PII guard still throws before DB or adapter.
    await expect(
      throwingPort.generateStructured({
        ...cachedGenInput,
        schemaVersion: `pii-${tag}`,
        documents: [
          {
            kind: "guide",
            label: "Con correo",
            content: "Contacto: persona.ficticia@example.test",
          },
        ],
      }),
    ).rejects.toThrow(AiPiiInputError);

    // Kill-switch still returns ai_disabled.
    const disabledPort = createAiPort({
      adapter: throwingAdapter,
      now: () => now,
      config: { ...config, aiEnabled: false },
    });
    expect(
      await disabledPort.generateStructured({
        ...cachedGenInput,
        schemaVersion: `off-${tag}`,
      }),
    ).toMatchObject({ ok: false, reason: "ai_disabled" });
    expect(throwingAdapter.callCount).toBe(0);

    const summary = await getAiCostSummary({ now, config });
    expect(summary).toMatchObject({
      monthUtc: "2084-01",
      spentMicroEur: 30_000,
      reservedMicroEur: 0,
      pendingReservationsCount: 0,
    });
  });

  it("holds no DB transaction while waiting for the provider, separates pending reservations from real spend, releases unused reserve, and triggers the 80% warning (2084-02)", async () => {
    const tag = randomUUID();
    const now = new Date("2084-02-15T10:00:00.000Z");
    const provider = `ar18_shorttx_${tag.replaceAll("-", "")}`;
    const config: AiPortConfig = {
      aiEnabled: true,
      monthlyBudgetMicroEur: CAP,
      budgetWarningRatio: 0.8,
    };

    let markAdapterEntered!: () => void;
    const adapterEntered = new Promise<void>((resolve) => {
      markAdapterEntered = resolve;
    });
    let releaseAdapter!: () => void;
    const releaseGate = new Promise<void>((resolve) => {
      releaseAdapter = resolve;
    });

    const firstAdapter = new FakeAiAdapter({
      provider,
      structuredCostMicroEur: 350_000,
      structuredMaxCostMicroEur: 600_000,
      onGenerateStructured: async () => {
        markAdapterEntered();
        await releaseGate;
        return { status: "recomendada", evidenceQuote: "transacciones cortas" };
      },
    });
    const secondAdapter = new FakeAiAdapter({
      provider,
      embeddingsCostMicroEur: 500_000,
      embeddingsMaxCostMicroEur: 500_000,
    });

    const firstPort = createAiPort({
      adapter: firstAdapter,
      now: () => now,
      config,
    });
    const secondPort = createAiPort({
      adapter: secondAdapter,
      now: () => now,
      config,
    });

    const inFlight = firstPort.generateStructured({
      model: "fake-llm-v1",
      schemaVersion: `shorttx-gen-${tag}`,
      systemInstruction: "Compara.",
      taskInstruction: "Evalúa.",
      documents: [
        {
          kind: "guide",
          label: "Guía",
          content: `Temario: transacciones cortas (${tag}).`,
        },
      ],
      outputSchema: verdictSchema,
    });

    await adapterEntered;

    // 1. No ea_app session may be held open in a transaction while awaiting the provider.
    const { rows: openTxRows } = await sql().query<{
      pid: number;
      state: string;
    }>(
      `SELECT pid, state
       FROM pg_stat_activity
       WHERE datname = 'ea_test'
         AND usename = 'ea_app'
         AND state LIKE 'idle in transaction%'`,
    );
    expect(openTxRows).toEqual([]);

    // 2. Pending reservation is tracked separately from real settled spend.
    const midSummary = await getAiCostSummary({ now, config });
    expect(midSummary).toMatchObject({
      monthUtc: "2084-02",
      spentMicroEur: 0,
      reservedMicroEur: 600_000,
      pendingReservationsCount: 1,
      warningReached: false,
      budgetExceeded: false,
    });

    // 3. Another port requesting 500,000 is blocked immediately (600k + 500k > 1M)
    // without waiting for the paused provider call to finish.
    const blocked = await secondPort.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: `shorttx-emb-${tag}`,
      texts: [`Temario concurrente (${tag}).`],
    });
    expect(blocked).toMatchObject({
      ok: false,
      reason: "budget_exceeded",
      budgetBlockReason: "insufficient_budget",
      spentMicroEur: 600_000,
      budgetMicroEur: CAP,
    });
    expect(secondAdapter.callCount).toBe(0);

    // 4. Release the first provider call -> settles at 350,000 and frees 250,000.
    releaseAdapter();
    const firstResult = await inFlight;
    expect(firstResult).toMatchObject({
      ok: true,
      usage: { costMicroEur: 350_000 },
      spentMicroEur: 350_000,
      budgetWarning: false,
    });

    const settledSummary = await getAiCostSummary({ now, config });
    expect(settledSummary).toMatchObject({
      monthUtc: "2084-02",
      spentMicroEur: 350_000,
      reservedMicroEur: 0,
      pendingReservationsCount: 0,
      warningReached: false,
      budgetExceeded: false,
    });

    // 5. Retrying the 500,000 call now fits (350k + 500k = 850k >= 800k warning).
    const secondResult = await secondPort.embedTexts({
      model: "fake-embed-v1",
      schemaVersion: `shorttx-emb-${tag}`,
      texts: [`Temario concurrente (${tag}).`],
    });
    expect(secondResult).toMatchObject({
      ok: true,
      usage: { costMicroEur: 500_000 },
      spentMicroEur: 850_000,
      budgetWarning: true,
    });

    const finalSummary = await getAiCostSummary({ now, config });
    expect(finalSummary).toMatchObject({
      monthUtc: "2084-02",
      spentMicroEur: 850_000,
      reservedMicroEur: 0,
      pendingReservationsCount: 0,
      warningReached: true,
      budgetExceeded: false,
    });
  });

  it("reconciles a failed ai_run write exactly once across concurrent retries from separate ports without altering historical rows (2084-03)", async () => {
    const tag = randomUUID().replaceAll("-", "");
    const t0 = new Date("2084-03-10T09:00:00.000Z");
    const t1 = new Date("2084-03-10T09:05:00.000Z");
    const t2 = new Date("2084-03-10T09:10:00.000Z");
    const t3 = new Date("2084-03-10T09:15:00.000Z");
    const provider = `ar18_xport_${tag}`;
    const config: AiPortConfig = {
      aiEnabled: true,
      monthlyBudgetMicroEur: 500_000,
      budgetWarningRatio: 0.8,
    };

    // Seed an earlier historical run to confirm it is never mutated.
    const histAdapter = new FakeAiAdapter({
      provider: `ar18_hist_${tag}`,
      structuredCostMicroEur: 15_000,
      onGenerateStructured: () => ({
        status: "condicional",
        evidenceQuote: "registro histórico intacto",
      }),
    });
    const histPort = createAiPort({
      adapter: histAdapter,
      now: () => t0,
      config,
    });
    const histRun = await histPort.generateStructured({
      model: "fake-llm-v1",
      schemaVersion: `hist-${tag}`,
      systemInstruction: "Compara.",
      taskInstruction: "Evalúa.",
      documents: [
        {
          kind: "guide",
          label: "Histórica",
          content: `Contenidos: registro histórico intacto (${tag}).`,
        },
      ],
      outputSchema: verdictSchema,
    });
    expect(histRun.ok).toBe(true);
    if (!histRun.ok) throw new Error("expected histRun ok");
    const {
      rows: [histBefore],
    } = await sql().query("SELECT * FROM ai_port.ai_run WHERE id = $1", [
      histRun.runId,
    ]);

    // Simulate ai_run write fault on Port 1.
    const constraintName = `${PROCESS_CONSTRAINT_PREFIX}${tag.slice(0, 12)}`;
    const faultAdapter = new FakeAiAdapter({
      provider,
      structuredCostMicroEur: 40_000,
      onGenerateStructured: () => ({
        status: "recomendada",
        evidenceQuote: "conciliación sin cargo repetido",
      }),
    });
    const port1 = createAiPort({
      adapter: faultAdapter,
      now: () => t1,
      config,
    });
    const req = {
      model: "fake-llm-v1",
      schemaVersion: `xport-${tag}`,
      systemInstruction: "Compara.",
      taskInstruction: "Evalúa.",
      documents: [
        {
          kind: "guide" as const,
          label: "Guía fallo",
          content: `Contenidos: conciliación sin cargo repetido (${tag}).`,
        },
      ],
      outputSchema: verdictSchema,
    };

    await addRunFaultConstraint(constraintName, provider);
    try {
      await expect(port1.generateStructured(req)).rejects.toThrow();
    } finally {
      await dropRunFaultConstraint(constraintName);
    }
    expect(faultAdapter.callCount).toBe(1);

    // Before reconciliation: historical spend is 15,000; pending reservation is 40,000; 0 cache rows for provider.
    const beforeReconcile = await getAiCostSummary({ now: t1, config });
    expect(beforeReconcile).toMatchObject({
      monthUtc: "2084-03",
      spentMicroEur: 15_000,
      reservedMicroEur: 40_000,
      pendingReservationsCount: 1,
    });
    const { rows: cacheBefore } = await sql().query(
      "SELECT id FROM ai_port.ai_cache WHERE provider = $1",
      [provider],
    );
    expect(cacheBefore).toHaveLength(0);

    // Open two separate PostgreSQL sessions and retry concurrently from two brand-new ports.
    vi.resetModules();
    const dbMod2 = await import("@ea/db");
    const db2 = dbMod2.getDb();
    vi.resetModules();
    const dbMod3 = await import("@ea/db");
    const db3 = dbMod3.getDb();

    try {
      const adapter2 = new FakeAiAdapter({
        provider,
        structuredCostMicroEur: 40_000,
        onGenerateStructured: () => ({
          status: "recomendada",
          evidenceQuote: "conciliación sin cargo repetido",
        }),
      });
      const adapter3 = new FakeAiAdapter({
        provider,
        embeddingsCostMicroEur: 10_000,
      });
      const port2 = createAiPort({
        adapter: adapter2,
        db: db2,
        now: () => t2,
        config,
      });
      const port3 = createAiPort({
        adapter: adapter3,
        db: db3,
        now: () => t2,
        config,
      });

      const [res2, res3] = await Promise.all([
        port2.generateStructured(req),
        port3.embedTexts({
          model: "fake-embed-v1",
          schemaVersion: `xport-emb-${tag}`,
          texts: [`Temario paralelo (${tag}).`],
        }),
      ]);

      expect(res2.ok).toBe(true);
      expect(res3.ok).toBe(true);

      // Total spend must equal exactly: 15,000 (historical) + 40,000 (reconciled once!) + 40,000 (port2) + 10,000 (port3) = 105,000.
      const afterReconcile = await getAiCostSummary({ now: t2, config });
      expect(afterReconcile).toMatchObject({
        monthUtc: "2084-03",
        spentMicroEur: 105_000,
        reservedMicroEur: 0,
        pendingReservationsCount: 0,
      });

      const { rows: providerRuns } = await sql().query<{
        operation: string;
        status: string;
        cost_micro_eur: number;
      }>(
        `SELECT operation, status, cost_micro_eur
         FROM ai_port.ai_run
         WHERE provider = $1
         ORDER BY created_at ASC, id ASC`,
        [provider],
      );
      expect(providerRuns).toHaveLength(3);
      expect(providerRuns.reduce((sum, r) => sum + r.cost_micro_eur, 0)).toBe(
        90_000,
      );

      // Follow-up call from another port hits legitimate cache at 0 cost.
      const port4 = createAiPort({
        adapter: new FakeAiAdapter({
          provider,
          structuredCostMicroEur: 40_000,
        }),
        now: () => t3,
        config,
      });
      expect(await port4.generateStructured(req)).toMatchObject({
        ok: true,
        cacheHit: true,
        usage: { costMicroEur: 0 },
        spentMicroEur: 105_000,
      });

      // Historical row must be byte-for-byte unchanged.
      const {
        rows: [histAfter],
      } = await sql().query("SELECT * FROM ai_port.ai_run WHERE id = $1", [
        histRun.runId,
      ]);
      expect(histAfter).toEqual(histBefore);
    } finally {
      await Promise.allSettled([dbMod2.closeDb(), dbMod3.closeDb()]);
    }
  });

  it("enforces the shared UTC monthly cap across independent OS processes (2084-04)", async () => {
    const tag = randomUUID().replaceAll("-", "");
    const monthIso = "2084-04-15T10:00:00.000Z";
    const provider = `ar18_xproc_${tag}`;
    const operations = [
      "structured_generation",
      "embeddings",
      "structured_generation",
    ] as const;

    const outcomes = await Promise.all(
      operations.map((operation, index) =>
        runChildProcessCall({
          monthIso,
          provider,
          slot: `${tag}-${index}`,
          costMicroEur: 600_000,
          capMicroEur: CAP,
          operation,
        }),
      ),
    );

    const succeeded = outcomes.filter((o) => o.ok);
    const blocked = outcomes.filter(
      (o) => !o.ok && o.reason === "budget_exceeded",
    );
    expect(succeeded).toHaveLength(1);
    expect(blocked).toHaveLength(2);
    expect(outcomes.reduce((sum, o) => sum + o.adapterCalls, 0)).toBe(1);

    const now = new Date(monthIso);
    const { start, end } = getUtcMonthRange(now);
    const { rows } = await sql().query<{ spent: string; runs: number }>(
      `SELECT COALESCE(SUM(cost_micro_eur), 0)::bigint::text AS spent, COUNT(*)::int AS runs
       FROM ai_port.ai_run
       WHERE created_at >= $1 AND created_at < $2`,
      [start, end],
    );
    expect(Number(rows[0]?.spent)).toBe(600_000);
    expect(rows[0]?.runs).toBe(3);

    const summary = await getAiCostSummary({
      now,
      config: {
        aiEnabled: true,
        monthlyBudgetMicroEur: CAP,
        budgetWarningRatio: 0.8,
      },
    });
    expect(summary).toMatchObject({
      monthUtc: "2084-04",
      spentMicroEur: 600_000,
      reservedMicroEur: 0,
      pendingReservationsCount: 0,
      succeededRunsCount: 1,
      budgetExceededRunsCount: 2,
    });
  });

  it("stores only minimal non-PII columns in budget reservation, settlement, and reconciliation tables", async () => {
    const forbiddenColumns = new Set([
      "prompt",
      "text",
      "content",
      "email",
      "user_id",
      "response_json",
      "payload",
    ]);
    for (const table of [
      "ai_budget_reservation",
      "ai_budget_settlement",
      "ai_budget_reconciliation",
    ]) {
      const { rows } = await sql().query<{ column_name: string }>(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'ai_port' AND table_name = $1
         ORDER BY column_name`,
        [table],
      );
      const cols = rows.map((r) => r.column_name);
      expect(cols.length, table).toBeGreaterThan(0);
      for (const col of cols) {
        expect(forbiddenColumns.has(col), `${table}.${col}`).toBe(false);
      }
    }
  });
});
