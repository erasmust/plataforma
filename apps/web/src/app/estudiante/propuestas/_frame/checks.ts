import { parseExactDecimalUnits, sumExactCredits } from "@ea/engine";
import {
  evaluateRules,
  type RuleEvaluationInput,
  type RuleRecord,
} from "@ea/institutions";
import type { ProposalBlock, ProposalDoubt } from "@ea/mobility";

/**
 * «Comprobaciones» of «Mis propuestas» (M6-11, block 3; decision 5 of the
 * ficha). The rules of the student's centre in force are evaluated on the
 * draft with the same deterministic function the engine uses
 * (`evaluateRules`), each verdict with its quote. Without a sourced rule the
 * answer is «No se puede comprobar», never «Cumple». Language is compared
 * with the languages the student declared: there is no level data.
 */

export type Verdict = "cumple" | "no_cumple" | "no_se_puede_comprobar";

export type RuleCheckType =
  "block_credits" | "period" | "language" | "minimum_load";

export type DraftCheck =
  | {
      kind: "seleccion";
      verdict: Verdict;
      /** Origin credits in blocks and today's total of the selection. */
      inBlocks: string;
      total: string | null;
      system: string | null;
      /** Chosen courses that are in no block. */
      missing: string[];
    }
  | { kind: "doble_conteo"; verdict: Verdict; repeated: string[] }
  | {
      kind: "norma";
      type: RuleCheckType;
      verdict: Verdict;
      /** No rule of the centre with a source applies. */
      noRule: boolean;
      /** Blocks (from 1) whose verdict is not «cumple». */
      blocks: { number: number; verdict: Verdict }[];
      checked: number;
      sources: { quote: string; url: string }[];
    }
  | { kind: "dudas"; verdict: Verdict; open: number };

type Item = ProposalBlock["originItems"][number];

export type DraftChecksInput = {
  blocks: readonly Pick<ProposalBlock, "originItems" | "destinationItems">[];
  doubts: readonly Pick<ProposalDoubt, "resolved">[];
  period: string;
  rules: readonly RuleRecord[];
  scope: RuleEvaluationInput["scope"];
  /** Madrid date, «2026-12-09». */
  asOf: string;
  /** Languages the student declared in the context. */
  declaredLanguages: readonly string[];
  /** Teaching languages of destination editions, by edition id. */
  editionLanguages: ReadonlyMap<string, readonly string[]>;
  /** Today's selection: one current edition per chosen course. */
  selection: readonly {
    courseId: string;
    /** Its current edition, which a block item may name instead. */
    editionId: string | null;
    title: string;
    credits: string | null;
    system: string | null;
  }[];
};

function sideCredits(items: readonly Item[]) {
  const systems = new Set(items.map((i) => i.creditsSystem));
  const [system] = [...systems];
  if (items.length === 0 || systems.size !== 1 || !system) return null;
  return {
    amount: sumExactCredits(items.map((i) => i.creditsValue)),
    system,
  };
}

/** One verdict for a group: what fails first, then what is unknown. */
function worst(verdicts: readonly Verdict[]): Verdict {
  if (verdicts.includes("no_cumple")) return "no_cumple";
  if (verdicts.includes("no_se_puede_comprobar"))
    return "no_se_puede_comprobar";
  return "cumple";
}

function ruleCheck(
  type: RuleCheckType,
  perBlock: { number: number; verdicts: ReturnType<typeof evaluateRules> }[],
): DraftCheck {
  const all = perBlock.flatMap((b) => b.verdicts);
  const sourced = all.filter((v) => v.ruleId !== null);
  const sources = new Map<string, { quote: string; url: string }>();
  for (const v of sourced)
    if (v.ruleId && v.sourceUrl && v.sourceQuote)
      sources.set(v.ruleId, { quote: v.sourceQuote, url: v.sourceUrl });
  const blocks = perBlock
    .map((b) => ({
      number: b.number,
      verdict: worst(b.verdicts.map((v) => v.verdict)),
    }))
    .filter((b) => b.verdict !== "cumple");
  return {
    kind: "norma",
    type,
    verdict:
      sourced.length === 0
        ? "no_se_puede_comprobar"
        : worst(all.map((v) => v.verdict)),
    noRule: sourced.length === 0,
    blocks,
    checked: perBlock.length,
    sources: [...sources.values()],
  };
}

export function draftChecks(input: DraftChecksInput): DraftCheck[] {
  const base = { asOf: input.asOf, scope: input.scope };
  const checks: DraftCheck[] = [];

  // Your selection: origin credits in blocks against today's total.
  const inBlocks = new Set(
    input.blocks.flatMap((b) =>
      b.originItems.flatMap((i) =>
        [i.courseId, i.editionId].filter((id): id is string => id !== null),
      ),
    ),
  );
  const origin = sideCredits(input.blocks.flatMap((b) => b.originItems));
  const selectionSystems = new Set(input.selection.map((c) => c.system));
  const [selectionSystem] = [...selectionSystems];
  const total =
    input.selection.length > 0 &&
    selectionSystems.size === 1 &&
    selectionSystem &&
    input.selection.every((c) => c.credits !== null)
      ? sumExactCredits(input.selection.map((c) => c.credits as string))
      : null;
  const missing = input.selection
    .filter(
      (c) =>
        !inBlocks.has(c.courseId) &&
        !(c.editionId !== null && inBlocks.has(c.editionId)),
    )
    .map((c) => c.title);
  checks.push({
    kind: "seleccion",
    verdict:
      total === null || !origin || origin.system !== selectionSystem
        ? "no_se_puede_comprobar"
        : missing.length === 0 &&
            parseExactDecimalUnits(origin.amount) >=
              parseExactDecimalUnits(total)
          ? "cumple"
          : "no_cumple",
    inBlocks: origin?.amount ?? "0",
    total,
    system: origin?.system ?? selectionSystem ?? null,
    missing,
  });

  // The same origin course or edition in two blocks.
  const seen = new Map<string, number>();
  const titles = new Map<string, string>();
  for (const b of input.blocks)
    for (const i of b.originItems) {
      const key = i.courseId ?? i.editionId ?? `${i.code}:${i.title}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
      titles.set(key, i.title);
    }
  const repeated = [...seen.entries()]
    .filter(([, n]) => n > 1)
    .map(([key]) => titles.get(key) ?? key);
  checks.push({
    kind: "doble_conteo",
    verdict: repeated.length ? "no_cumple" : "cumple",
    repeated,
  });

  if (input.blocks.length > 0) {
    const numbered = input.blocks.map((b, i) => ({ b, number: i + 1 }));
    checks.push(
      ruleCheck(
        "block_credits",
        numbered.map(({ b, number }) => ({
          number,
          verdicts: evaluateRules(
            input.rules,
            {
              ...base,
              block: {
                origin: sideCredits(b.originItems),
                destination: sideCredits(b.destinationItems),
              },
            },
            ["block_credits"],
          ),
        })),
      ),
      ruleCheck(
        "period",
        numbered.map(({ b, number }) => ({
          number,
          verdicts: b.destinationItems.flatMap((item) =>
            evaluateRules(
              input.rules,
              {
                ...base,
                periods: { mobility: input.period, teaching: item.period },
              },
              ["period"],
            ),
          ),
        })),
      ),
      ruleCheck(
        "language",
        numbered.map(({ b, number }) => ({
          number,
          verdicts: b.destinationItems.flatMap((item) =>
            evaluateRules(
              input.rules,
              {
                ...base,
                languages: {
                  teaching: item.editionId
                    ? (input.editionLanguages.get(item.editionId) ?? null)
                    : null,
                  declared: input.declaredLanguages,
                },
              },
              ["language"],
            ),
          ),
        })),
      ),
      ruleCheck("minimum_load", [
        {
          number: 0,
          verdicts: evaluateRules(
            input.rules,
            {
              ...base,
              proposal: {
                planned: sideCredits(
                  input.blocks.flatMap((b) => b.destinationItems),
                ),
              },
            },
            ["minimum_load"],
          ),
        },
      ]),
    );
  }

  const open = input.doubts.filter((d) => !d.resolved).length;
  checks.push({
    kind: "dudas",
    verdict: open > 0 ? "no_se_puede_comprobar" : "cumple",
    open,
  });
  return checks;
}
