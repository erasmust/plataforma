import { randomUUID } from "node:crypto";
import {
  type AiPortConfig,
  createAiPort,
  FakeAiAdapter,
  getAiCostSummary,
  getUtcMonthRange,
} from "@ea/ai-port";
import { closeDb } from "@ea/db";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { closeSql, sql } from "./helpers.ts";

const CAP = 1_000_000;
const WARNING_THRESHOLD = 800_000;
const ZERO_USAGE = { inputTokens: 0, outputTokens: 0, costMicroEur: 0 };

const verdictSchema = z.object({
  status: z.enum(["recomendada", "condicional", "sin_evaluar"]),
  evidenceQuote: z.string().min(1),
});

const genInput = (tag: string, label: string) => ({
  model: "fake-llm-v1",
  schemaVersion: `boundary-gen (${tag})`,
  systemInstruction: "Compara dos guías docentes citando literalmente.",
  taskInstruction: "Devuelve el estado y la cita literal.",
  documents: [
    {
      kind: "guide" as const,
      label: `Guía ${label}`,
      content: `Temario de verificación académica (${tag}) bloque ${label}.`,
    },
  ],
  outputSchema: verdictSchema,
});

const embInput = (tag: string, label: string) => ({
  model: "fake-embed-v1",
  schemaVersion: `boundary-emb (${tag})`,
  texts: [`Temario vectorial (${tag}) bloque ${label}.`],
});

const blocked = (spentMicroEur: number, budgetMicroEur = CAP) => ({
  ok: false as const,
  reason: "budget_exceeded" as const,
  spentMicroEur,
  budgetMicroEur,
});

function setupPort(
  provider: string,
  costs: readonly [structured: number, embeddings: number],
  now: () => Date,
  monthlyBudgetMicroEur = CAP,
) {
  const config: AiPortConfig = {
    aiEnabled: true,
    monthlyBudgetMicroEur,
    budgetWarningRatio: 0.8,
  };
  const adapter = new FakeAiAdapter({
    provider,
    structuredCostMicroEur: costs[0],
    embeddingsCostMicroEur: costs[1],
    onGenerateStructured: () => ({
      status: "recomendada",
      evidenceQuote: "verificación académica",
    }),
  });
  return { adapter, config, port: createAiPort({ adapter, now, config }) };
}

type MonthExpectation = {
  monthUtc: string;
  runs: number;
  succeeded: number;
  blocked: number;
  cacheHits: number;
  spent: number;
  warning: boolean;
  exceeded: boolean;
};

async function expectMonth(
  now: Date,
  config: AiPortConfig,
  exp: MonthExpectation,
) {
  const { start, end } = getUtcMonthRange(now);
  const { rows } = await sql().query<{
    runs: number;
    succeeded: number;
    blocked: number;
    cacheHits: number;
    spent: string;
  }>(
    `SELECT COUNT(*)::int AS runs,
       COUNT(*) FILTER (WHERE status = 'succeeded')::int AS succeeded,
       COUNT(*) FILTER (WHERE status = 'budget_exceeded')::int AS blocked,
       COUNT(*) FILTER (WHERE cache_hit = true AND status = 'succeeded')::int AS "cacheHits",
       COALESCE(SUM(cost_micro_eur), 0)::bigint::text AS spent
     FROM ai_port.ai_run WHERE created_at >= $1 AND created_at < $2`,
    [start, end],
  );
  const row = rows[0];
  expect({ ...row, spent: Number(row?.spent) }).toEqual({
    runs: exp.runs,
    succeeded: exp.succeeded,
    blocked: exp.blocked,
    cacheHits: exp.cacheHits,
    spent: exp.spent,
  });
  expect(await getAiCostSummary({ now, config })).toMatchObject({
    monthUtc: exp.monthUtc,
    spentMicroEur: exp.spent,
    budgetMicroEur: config.monthlyBudgetMicroEur,
    runsCount: exp.runs,
    succeededRunsCount: exp.succeeded,
    budgetExceededRunsCount: exp.blocked,
    cacheHitsCount: exp.cacheHits,
    warningReached: exp.warning,
    budgetExceeded: exp.exceeded,
  });
}

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("@ea/ai-port UTC month boundary and budget controls (I2-02a, #26)", () => {
  it("tracks the 80% warning and blocks uncached calls once balance is exhausted (2081-04)", async () => {
    const tag = randomUUID();
    const now = new Date("2081-04-18T14:30:00.000Z");
    const { adapter, config, port } = setupPort(
      `boundary-exhausted-${tag}`,
      [600_000, 200_000],
      () => now,
    );

    expect(await port.generateStructured(genInput(tag, "a"))).toMatchObject({
      ok: true,
      spentMicroEur: 600_000,
      budgetWarning: false,
    });
    expect(await port.embedTexts(embInput(tag, "b"))).toMatchObject({
      ok: true,
      spentMicroEur: WARNING_THRESHOLD,
      budgetWarning: true,
    });
    expect(await port.embedTexts(embInput(tag, "c"))).toMatchObject({
      ok: true,
      spentMicroEur: CAP,
      budgetWarning: true,
    });
    expect(await port.generateStructured(genInput(tag, "d"))).toMatchObject(
      blocked(CAP),
    );
    expect(await port.embedTexts(embInput(tag, "e"))).toMatchObject(
      blocked(CAP),
    );
    expect(adapter.callCount).toBe(3);

    await expectMonth(now, config, {
      monthUtc: "2081-04",
      runs: 5,
      succeeded: 3,
      blocked: 2,
      cacheHits: 0,
      spent: CAP,
      warning: true,
      exceeded: true,
    });
  });

  it("does not bill cache reuse even after monthly balance is exhausted (2081-02)", async () => {
    const tag = randomUUID();
    const now = new Date("2081-02-14T11:00:00.000Z");
    const provider = `boundary-reuse-${tag}`;
    const first = setupPort(provider, [600_000, 400_000], () => now);
    const second = setupPort(provider, [600_000, 400_000], () => now);

    const gIn = genInput(tag, "cached-gen");
    const eIn = embInput(tag, "cached-emb");
    const g1 = await first.port.generateStructured(gIn);
    const e1 = await first.port.embedTexts(eIn);
    if (!g1.ok || !e1.ok) throw new Error("Expected initial calls to succeed");

    for (const [res, data] of [
      [await second.port.generateStructured(gIn), g1.data],
      [await second.port.embedTexts(eIn), e1.data],
    ] as const) {
      expect(res).toMatchObject({
        ok: true,
        cacheHit: true,
        data,
        usage: ZERO_USAGE,
        spentMicroEur: CAP,
        budgetWarning: true,
      });
    }
    expect(
      await second.port.generateStructured(genInput(tag, "fresh-gen")),
    ).toMatchObject(blocked(CAP));
    expect(
      await second.port.embedTexts(embInput(tag, "fresh-emb")),
    ).toMatchObject(blocked(CAP));
    expect(first.adapter.callCount).toBe(2);
    expect(second.adapter.callCount).toBe(0);

    await expectMonth(now, first.config, {
      monthUtc: "2081-02",
      runs: 6,
      succeeded: 4,
      blocked: 2,
      cacheHits: 2,
      spent: CAP,
      warning: true,
      exceeded: true,
    });
  });

  it("fails closed when monthlyBudgetMicroEur is 0 (2081-03)", async () => {
    const tag = randomUUID();
    const now = new Date("2081-03-05T08:15:00.000Z");
    const { adapter, config, port } = setupPort(
      `boundary-zero-${tag}`,
      [600_000, 600_000],
      () => now,
      0,
    );

    expect(await port.generateStructured(genInput(tag, "z-gen"))).toMatchObject(
      blocked(0, 0),
    );
    expect(await port.embedTexts(embInput(tag, "z-emb"))).toMatchObject(
      blocked(0, 0),
    );
    expect(adapter.callCount).toBe(0);

    await expectMonth(now, config, {
      monthUtc: "2081-03",
      runs: 2,
      succeeded: 0,
      blocked: 2,
      cacheHits: 0,
      spent: 0,
      warning: false,
      exceeded: false,
    });
  });

  it("resets at the exact December 2080 / January 2081 UTC boundary without billing prior cache reuse", async () => {
    const tag = randomUUID();
    const decEnd = new Date("2080-12-31T23:59:59.999Z");
    const janStart = new Date("2081-01-01T00:00:00.000Z");
    let clock = decEnd;
    const { adapter, config, port } = setupPort(
      `boundary-dec-jan-${tag}`,
      [600_000, 400_000],
      () => clock,
    );

    const decGen = genInput(tag, "dec-gen");
    const rollover = genInput(tag, "rollover-gen");

    expect(await port.generateStructured(decGen)).toMatchObject({
      ok: true,
      spentMicroEur: 600_000,
      budgetWarning: false,
    });
    expect(await port.embedTexts(embInput(tag, "dec-emb"))).toMatchObject({
      ok: true,
      spentMicroEur: CAP,
      budgetWarning: true,
    });
    expect(await port.generateStructured(rollover)).toMatchObject(blocked(CAP));

    const decExpected: MonthExpectation = {
      monthUtc: "2080-12",
      runs: 3,
      succeeded: 2,
      blocked: 1,
      cacheHits: 0,
      spent: CAP,
      warning: true,
      exceeded: true,
    };
    await expectMonth(decEnd, config, decExpected);

    clock = janStart;
    expect(await port.generateStructured(rollover)).toMatchObject({
      ok: true,
      cacheHit: false,
      usage: { costMicroEur: 600_000 },
      spentMicroEur: 600_000,
      budgetWarning: false,
    });
    expect(await port.generateStructured(decGen)).toMatchObject({
      ok: true,
      cacheHit: true,
      usage: ZERO_USAGE,
      spentMicroEur: 600_000,
      budgetWarning: false,
    });
    expect(adapter.callCount).toBe(3);

    await expectMonth(decEnd, config, decExpected);
    await expectMonth(janStart, config, {
      monthUtc: "2081-01",
      runs: 2,
      succeeded: 2,
      blocked: 0,
      cacheHits: 1,
      spent: 600_000,
      warning: false,
      exceeded: false,
    });
  });
});
