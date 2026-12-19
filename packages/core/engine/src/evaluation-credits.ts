import { evaluateRules } from "@ea/institutions";
import { evaluateProposalMinimumLoad } from "./analysis-blocks.ts";
import {
  type CreditSystemSumResult,
  hasRepresentableCredits,
  sumEditionCredits,
} from "./analysis-credits.ts";
import { resolveAnalysisRules } from "./analysis-llm.ts";
import type {
  AnalysisEditionInput,
  AnalysisRuleVerdict,
  ComputedAnalysisOutcome,
} from "./analysis-types.ts";
import type {
  CriticalErrorFinding,
  EvaluationScenarioInput,
} from "./evaluation-types.ts";

function blockCreditsSystem(
  origin: CreditSystemSumResult,
  destination: CreditSystemSumResult,
): string {
  if (
    origin.mixedSystems === destination.mixedSystems &&
    origin.system === destination.system
  ) {
    return origin.system;
  }
  return `${origin.system}/${destination.system}`;
}

function comparableAmount(sum: CreditSystemSumResult) {
  return sum.mixedSystems ? null : { amount: sum.total, system: sum.system };
}

function matchesVerdict(
  expected: AnalysisRuleVerdict,
  reported: AnalysisRuleVerdict,
): boolean {
  return (
    expected.type === reported.type &&
    expected.ruleId === reported.ruleId &&
    expected.verdict === reported.verdict &&
    expected.reason === reported.reason &&
    expected.sourceUrl === reported.sourceUrl &&
    expected.sourceQuote === reported.sourceQuote
  );
}

function matchesRuleSet(
  expected: readonly AnalysisRuleVerdict[],
  reported: readonly AnalysisRuleVerdict[],
) {
  if (expected.length !== reported.length) return false;
  const unmatched = [...reported];
  for (const rule of expected) {
    const index = unmatched.findIndex((candidate) =>
      matchesVerdict(rule, candidate),
    );
    if (index < 0) return false;
    unmatched.splice(index, 1);
  }
  return true;
}

export function auditEvaluationCredits(
  scenario: EvaluationScenarioInput,
  outcome: ComputedAnalysisOutcome,
): CriticalErrorFinding[] {
  const findings: CriticalErrorFinding[] = [];
  const rules = resolveAnalysisRules(
    scenario.rules,
    scenario.scope,
    scenario.asOf,
  );
  const context = {
    asOf: scenario.asOf,
    scope: scenario.scope,
    creditConversions: scenario.creditConversions,
    conditions: scenario.conditions,
  };
  const originEditionsById = new Map(
    scenario.originEditions.map((edition) => [
      edition.editionId.toLowerCase(),
      edition,
    ]),
  );
  const destinationEditionsById = new Map(
    scenario.destinationEditions.map((edition) => [
      edition.editionId.toLowerCase(),
      edition,
    ]),
  );
  let canCheckProposal = true;

  function report(detail: string) {
    findings.push({
      code: "CREDITOS",
      layer: "llm",
      scenarioId: scenario.id,
      detail,
    });
  }

  function sumSide(
    blockIndex: number,
    side: "origin" | "destination",
    ids: readonly string[],
    editionsById: ReadonlyMap<string, AnalysisEditionInput>,
    reportedTotal: string,
  ): CreditSystemSumResult | null {
    if (ids.length === 0) {
      report(`Block ${blockIndex} has an empty ${side} side`);
      return null;
    }
    const editions: AnalysisEditionInput[] = [];
    for (const id of ids) {
      const edition = editionsById.get(id.toLowerCase());
      if (!edition) {
        report(`Block ${blockIndex} contains an unknown ${side} edition`);
      } else if (hasRepresentableCredits(edition)) {
        editions.push(edition);
      } else {
        report(`Block ${blockIndex} contains unrepresentable ${side} credits`);
      }
    }
    if (editions.length !== ids.length) return null;

    const sum = sumEditionCredits(editions);
    // A numeric aggregate over different systems does not establish a total
    // in any common unit. The declared system is still checked below.
    if (!sum.mixedSystems && sum.total !== reportedTotal) {
      report(
        `Block ${blockIndex} ${side} credit total disagrees with the exact sum`,
      );
    }
    return sum;
  }

  for (const block of outcome.blocks) {
    const origin = sumSide(
      block.blockIndex,
      "origin",
      block.originCourseEditionIds,
      originEditionsById,
      block.originCreditsTotal,
    );
    const destination = sumSide(
      block.blockIndex,
      "destination",
      block.destinationCourseEditionIds,
      destinationEditionsById,
      block.destinationCreditsTotal,
    );
    if (!destination) canCheckProposal = false;

    if (
      origin &&
      destination &&
      block.creditsSystem !== blockCreditsSystem(origin, destination)
    ) {
      report(
        `Block ${block.blockIndex} reports a credit system inconsistent with its editions`,
      );
    }

    const derivedVerdicts = evaluateRules(
      rules,
      {
        ...context,
        block: {
          origin: origin ? comparableAmount(origin) : null,
          destination: destination ? comparableAmount(destination) : null,
        },
      },
      ["block_credits"],
    );
    if (
      !matchesRuleSet(
        derivedVerdicts,
        block.ruleVerdicts.filter((rule) => rule.type === "block_credits"),
      )
    ) {
      report(
        `Block ${block.blockIndex} credit verdict disagrees with its sourced rule`,
      );
    }
    if (
      block.status === "recomendada" &&
      derivedVerdicts.some((rule) => rule.verdict !== "cumple")
    ) {
      report(
        `Block ${block.blockIndex} is recommended without satisfying its credit rule`,
      );
    }
  }

  if (canCheckProposal) {
    const { ruleVerdicts } = evaluateProposalMinimumLoad({
      ...context,
      rules,
      blocks: outcome.blocks.map((block) => ({
        ...block,
        destinationCourseEditionIds: block.destinationCourseEditionIds.map(
          (id) => id.toLowerCase(),
        ),
      })),
      destinationEditionsById,
      referenceLoad: scenario.referenceLoad,
    });
    const reported = outcome.ruleVerdicts.filter(
      (rule) => rule.type === "minimum_load",
    );
    if (!matchesRuleSet(ruleVerdicts, reported)) {
      report(
        "Proposal minimum load verdict disagrees with its sourced credit rule",
      );
    }
  }

  return findings;
}
