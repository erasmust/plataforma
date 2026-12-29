import {
  ExactCreditError,
  formatExactDecimalUnits,
  parseExactDecimalUnits,
  sumExactCredits,
} from "@ea/engine";
import {
  evaluateRules,
  type RuleEvaluationInput,
  type RuleRecord,
  type RuleVerdict,
} from "@ea/institutions";
import type { ProposalBlock, ProposalDoubt } from "@ea/mobility";
import { isVisibleIdentifier } from "../../placement";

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

type SelectionCheck = {
  kind: "seleccion";
  missing: string[];
} & (
  | {
      verdict: "cumple" | "no_cumple";
      inBlocks: string;
      total: string;
      system: string;
    }
  | {
      verdict: "no_se_puede_comprobar";
      inBlocks: null;
      total: null;
      system: null;
    }
);

/** One rule that a block does not meet, or that cannot be checked in it. */
export type FailedRule = {
  /** Position of the destination course; null when it is of the whole block. */
  course: number | null;
  verdict: Exclude<Verdict, "cumple">;
  source: { quote: string; url: string } | null;
};

export type DraftCheck =
  | SelectionCheck
  | { kind: "doble_conteo"; verdict: Verdict; repeated: string[] }
  | {
      kind: "norma";
      type: RuleCheckType;
      verdict: Verdict;
      /** No rule of the centre with a source applies. */
      noRule: boolean;
      /** Blocks (from 1) whose verdict is not «cumple». */
      blocks: { number: number; verdict: Verdict; failed: FailedRule[] }[];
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

function creditUnits(value: string | null): bigint | null {
  if (value === null) return null;
  try {
    const units = parseExactDecimalUnits(value);
    return units > 0n ? units : null;
  } catch (error) {
    if (error instanceof ExactCreditError) return null;
    throw error;
  }
}

function sideCredits(items: readonly Item[]) {
  const systems = new Set(items.map((i) => i.creditsSystem));
  const [system] = [...systems];
  if (items.length === 0 || systems.size !== 1 || !system) return null;
  try {
    return {
      amount: sumExactCredits(items.map((i) => i.creditsValue)),
      system,
    };
  } catch (error) {
    if (error instanceof ExactCreditError) return null;
    throw error;
  }
}

/**
 * Each course once: in two matches it is still taken once. Null when its
 * editions differ in credits, because none can be chosen.
 */
export function coursesOnce<
  T extends Pick<
    Item,
    | "courseId"
    | "editionId"
    | "code"
    | "title"
    | "creditsValue"
    | "creditsSystem"
  >,
>(items: readonly T[]): T[] | null {
  const courses = new Map<string, T>();
  for (const item of items) {
    const key = item.courseId ?? item.editionId ?? `${item.code}:${item.title}`;
    const seen = courses.get(key);
    if (
      seen &&
      (seen.creditsSystem !== item.creditsSystem ||
        Number(seen.creditsValue) !== Number(item.creditsValue))
    )
      return null;
    courses.set(key, item);
  }
  return [...courses.values()];
}

type SelectedEdition = { courseId: string; title: string; units: bigint };

function currentEditions(
  selection: DraftChecksInput["selection"],
  system: string,
) {
  const byEdition = new Map<string, SelectedEdition>();
  const courses = new Set<string>();
  for (const {
    courseId,
    editionId,
    title,
    credits,
    system: unit,
  } of selection) {
    const units = creditUnits(credits);
    if (
      !isVisibleIdentifier(courseId) ||
      !editionId ||
      !isVisibleIdentifier(editionId) ||
      units === null ||
      unit !== system
    )
      return null;
    const previous = byEdition.get(editionId);
    if (previous) {
      if (previous.courseId !== courseId || previous.units !== units)
        return null;
      continue;
    }
    if (courses.has(courseId)) return null;
    courses.add(courseId);
    byEdition.set(editionId, { courseId, title, units });
  }
  return { byEdition, courses };
}

// Both amounts come from today's selection. A draft can only prove that a
// particular edition is present, never contribute its own historical total.
function selectionCheck({
  selection,
  blocks,
}: DraftChecksInput): SelectionCheck {
  const unknown: SelectionCheck = {
    kind: "seleccion",
    verdict: "no_se_puede_comprobar",
    inBlocks: null,
    total: null,
    system: null,
    missing: [],
  };
  const system = selection[0]?.system;
  if (
    !system ||
    !isVisibleIdentifier(system) ||
    /^(unknown|mixed)$/i.test(system)
  )
    return unknown;
  const current = currentEditions(selection, system);
  if (!current) return unknown;

  const covered = new Set<string>();
  for (const item of blocks.flatMap((block) => block.originItems)) {
    if (!item.editionId) {
      if (!item.courseId || current.courses.has(item.courseId)) return unknown;
      continue;
    }
    const selected = current.byEdition.get(item.editionId);
    if (!selected) continue;
    if (
      (item.courseId !== null && item.courseId !== selected.courseId) ||
      item.creditsSystem !== system ||
      creditUnits(item.creditsValue) !== selected.units
    )
      return unknown;
    covered.add(item.editionId);
  }

  let total = 0n;
  let inBlocks = 0n;
  const missing: string[] = [];
  for (const [id, course] of current.byEdition) {
    total += course.units;
    if (covered.has(id)) inBlocks += course.units;
    else missing.push(course.title);
  }
  return {
    kind: "seleccion",
    verdict: missing.length === 0 ? "cumple" : "no_cumple",
    inBlocks: formatExactDecimalUnits(inBlocks),
    total: formatExactDecimalUnits(total),
    system,
    missing,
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
  perBlock: {
    number: number;
    verdicts: (RuleVerdict & { course?: number })[];
  }[],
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
      failed: b.verdicts.flatMap((v): FailedRule[] =>
        v.verdict === "cumple"
          ? []
          : [
              {
                course: v.course ?? null,
                verdict: v.verdict,
                source:
                  v.sourceUrl && v.sourceQuote
                    ? { quote: v.sourceQuote, url: v.sourceUrl }
                    : null,
              },
            ],
      ),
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
  const planned = coursesOnce(input.blocks.flatMap((b) => b.destinationItems));
  const base = { asOf: input.asOf, scope: input.scope };
  const checks: DraftCheck[] = [selectionCheck(input)];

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
          verdicts: b.destinationItems.flatMap((item, course) =>
            evaluateRules(
              input.rules,
              {
                ...base,
                periods: { mobility: input.period, teaching: item.period },
              },
              ["period"],
            ).map((v) => ({ ...v, course })),
          ),
        })),
      ),
      ruleCheck(
        "language",
        numbered.map(({ b, number }) => ({
          number,
          verdicts: b.destinationItems.flatMap((item, course) =>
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
            ).map((v) => ({ ...v, course })),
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
                planned: planned && sideCredits(planned),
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
