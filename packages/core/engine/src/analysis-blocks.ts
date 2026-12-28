import {
  evaluateRules,
  type RuleRecord,
  type RuleVerdict,
} from "@ea/institutions";
import type { MobilityPeriod } from "@ea/mobility";
import {
  containsForbiddenAcademicTerm,
  verifyLiteralCitations,
} from "./analysis-citations.ts";
import {
  hasRepresentableCredits,
  sumEditionCredits,
} from "./analysis-credits.ts";
import type {
  AnalysisBlockDraft,
  AnalysisBlockStatus,
  AnalysisCreditAmount,
  AnalysisCreditConversion,
  AnalysisDoubtDraft,
  AnalysisEditionInput,
  AnalysisFragmentInput,
  AnalysisRuleScope,
  AnalysisRuleVerdict,
  DiscardedClaim,
  ProposedBlockInput,
  VerifiedClaim,
} from "./analysis-types.ts";
import {
  evaluateLanguageCompatibility,
  evaluatePeriodCompatibility,
} from "./compatibility.ts";
import type { DimensionCompatibility } from "./types.ts";

/**
 * Student-facing words for the rule types and reasons that doubts mention:
 * the doubt reaches the student, so it never shows internal codes.
 */
const RULE_LABEL: Record<string, string> = {
  block_credits: "créditos por bloque",
  minimum_load: "carga mínima",
  period: "periodo",
  language: "idioma",
  course_category: "tipo de asignatura",
};

const REASON_TEXT: Record<string, string> = {
  missing_data: "falta un dato en las guías",
  missing_conversion: "no hay una conversión de créditos declarada",
  condition_unknown: "no se sabe si se da la condición de la norma",
  exception_met: "se aplica la excepción que prevé la norma",
  period_not_defined: "el periodo no está definido",
};

function toAnalysisRuleVerdict(verdict: RuleVerdict): AnalysisRuleVerdict {
  return {
    ruleId: verdict.ruleId,
    type: verdict.type,
    verdict: verdict.verdict,
    ...(verdict.reason ? { reason: verdict.reason } : {}),
    sourceUrl: verdict.sourceUrl,
    sourceQuote: verdict.sourceQuote,
  };
}

const VERDICT_WEAKNESS = {
  cumple: 0,
  no_se_puede_comprobar: 1,
  no_cumple: 2,
} as const;

/**
 * Every course of a block has to be taken, so each rule keeps the weakest
 * verdict among them. Screening a whole destination is the opposite: there one
 * compatible course is enough (`aggregateDimensionCompatibility`).
 */
function weakestCourseVerdicts(
  type: "period" | "language",
  courses: readonly DimensionCompatibility[],
): AnalysisRuleVerdict[] {
  const byRule = new Map<string | null, AnalysisRuleVerdict>();
  for (const course of courses) {
    const verdicts: AnalysisRuleVerdict[] =
      course.citations.length > 0
        ? course.citations
        : [
            {
              ruleId: null,
              type,
              verdict: "no_se_puede_comprobar",
              reason: course.reason ?? "no_applicable_sourced_rule",
              sourceUrl: null,
              sourceQuote: null,
            },
          ];
    for (const verdict of verdicts) {
      const current = byRule.get(verdict.ruleId);
      if (
        !current ||
        VERDICT_WEAKNESS[verdict.verdict] > VERDICT_WEAKNESS[current.verdict]
      ) {
        byRule.set(verdict.ruleId, { ...verdict });
      }
    }
  }
  return [...byRule.values()].sort((left, right) => {
    const [a, b] = [left.ruleId ?? "", right.ruleId ?? ""];
    return a < b ? -1 : Number(a > b);
  });
}

function hasAcademicContent(edition: AnalysisEditionInput): boolean {
  const contents = edition.contents?.trim() ?? "";
  const outcomes = edition.learningOutcomes?.trim() ?? "";
  return contents.length > 0 || outcomes.length > 0;
}

export type ResolveHonestBlockStatusInput = {
  isPartial: boolean;
  proposedStatus: AnalysisBlockStatus;
  verifiedClaims: readonly VerifiedClaim[];
  ruleVerdicts: readonly AnalysisRuleVerdict[];
  hasMissingGuides: boolean;
};

/**
 * Resolves the honest recommendation status for one block (AR-12, D05):
 * - In partial mode (`isPartial = true`), ALWAYS returns `"sin_evaluar"`.
 * - Without at least one literally verified citation, NEVER returns
 *   `"recomendada"` or `"condicional"` — abstains as `"sin_evaluar"`.
 * - Missing guide content forces `"sin_evaluar"`.
 * - Any `no_cumple` or `no_se_puede_comprobar` block rule verdict prevents
 *   `"recomendada"` (caps at `"condicional"` when backed by verified citations).
 */
export function resolveHonestBlockStatus(
  input: ResolveHonestBlockStatusInput,
): AnalysisBlockStatus {
  if (input.isPartial) {
    return "sin_evaluar";
  }
  if (input.verifiedClaims.length === 0) {
    return "sin_evaluar";
  }
  if (input.hasMissingGuides) {
    return "sin_evaluar";
  }
  if (input.proposedStatus === "sin_evaluar") {
    return "sin_evaluar";
  }

  const allRulesSatisfied =
    input.ruleVerdicts.length > 0 &&
    input.ruleVerdicts.every((verdict) => verdict.verdict === "cumple");

  if (input.proposedStatus === "recomendada" && allRulesSatisfied) {
    return "recomendada";
  }
  return "condicional";
}

export type EvaluateProposalMinimumLoadInput = {
  rules: readonly RuleRecord[];
  asOf: string;
  scope: AnalysisRuleScope;
  blocks: readonly AnalysisBlockDraft[];
  destinationEditionsById: ReadonlyMap<string, AnalysisEditionInput>;
  referenceLoad?: AnalysisCreditAmount;
  creditConversions?: readonly AnalysisCreditConversion[];
  conditions?: Readonly<Record<string, boolean | null>>;
};

export type ProposalRuleEvaluationResult = {
  ruleVerdicts: AnalysisRuleVerdict[];
  doubts: AnalysisDoubtDraft[];
  plannedCreditsTotal: string | null;
  plannedCreditsSystem: string | null;
};

function collectUniqueDestinationEditions(
  blocks: readonly AnalysisBlockDraft[],
  destinationEditionsById: ReadonlyMap<string, AnalysisEditionInput>,
): AnalysisEditionInput[] {
  const uniqueDestinationCourses = new Set<string>();
  const destinationEditions: AnalysisEditionInput[] = [];
  for (const block of blocks) {
    for (const rawEditionId of block.destinationCourseEditionIds) {
      const editionId = normalizeIdentity(rawEditionId);
      if (!editionId) continue;
      const edition =
        destinationEditionsById.get(editionId) ??
        destinationEditionsById.get(rawEditionId);
      if (!edition) continue;
      const courseKey = editionCourseKey(edition, editionId);
      if (uniqueDestinationCourses.has(courseKey)) continue;
      uniqueDestinationCourses.add(courseKey);
      destinationEditions.push(edition);
    }
  }
  return destinationEditions;
}

/**
 * Evaluates proposal-level credit load rules (`minimum_load`, I2-04) across
 * disjoint blocks without double-counting any destination catalog course.
 */
export function evaluateProposalMinimumLoad(
  input: EvaluateProposalMinimumLoadInput,
): ProposalRuleEvaluationResult {
  const destinationEditions = collectUniqueDestinationEditions(
    input.blocks,
    input.destinationEditionsById,
  );

  let planned: AnalysisCreditAmount | null = null;
  const doubts: AnalysisDoubtDraft[] = [];

  if (destinationEditions.length > 0) {
    const destSum = sumEditionCredits(destinationEditions);
    if (!destSum.mixedSystems) {
      planned = { amount: destSum.total, system: destSum.system };
    } else {
      doubts.push({
        blockIndex: null,
        code: "proposal_credits_system_mismatch",
        message:
          "Los bloques de destino combinan sistemas de créditos distintos sin conversión única; no se puede sumar una carga homogénea.",
        sourceUrl: null,
      });
    }
  }

  const rawVerdicts = evaluateRules(
    input.rules,
    {
      asOf: input.asOf,
      scope: input.scope,
      proposal: {
        planned,
        referenceLoad: input.referenceLoad ?? null,
      },
      creditConversions: input.creditConversions,
      conditions: input.conditions,
    },
    ["minimum_load"],
  );

  const ruleVerdicts = rawVerdicts.map(toAnalysisRuleVerdict);
  for (const verdict of ruleVerdicts) {
    if (verdict.verdict === "no_cumple") {
      doubts.push({
        blockIndex: null,
        code: "minimum_load_not_met",
        message:
          "La carga total planificada de los bloques no alcanza el mínimo exigido por la norma vigente citada.",
        sourceUrl: verdict.sourceUrl,
      });
    } else if (verdict.verdict === "no_se_puede_comprobar") {
      doubts.push({
        blockIndex: null,
        code: "minimum_load_not_verifiable",
        message:
          verdict.reason === "no_applicable_sourced_rule"
            ? "No consta una norma vigente con fuente para comprobar la carga mínima de créditos."
            : "No se puede comprobar la carga mínima con los datos o conversiones disponibles.",
        sourceUrl: verdict.sourceUrl,
      });
    }
  }

  return {
    ruleVerdicts,
    doubts,
    plannedCreditsTotal: planned?.amount ?? null,
    plannedCreditsSystem: planned?.system ?? null,
  };
}

export type BuildDisjointBlocksInput = {
  proposedBlocks: readonly ProposedBlockInput[];
  originEditionsById: ReadonlyMap<string, AnalysisEditionInput>;
  destinationEditionsById: ReadonlyMap<string, AnalysisEditionInput>;
  fragmentsById: ReadonlyMap<string, AnalysisFragmentInput>;
  rules: readonly RuleRecord[];
  asOf: string;
  scope: AnalysisRuleScope;
  mobilityPeriod: MobilityPeriod;
  studentLanguages: readonly string[];
  accreditedLanguages?: readonly string[];
  referenceLoad?: AnalysisCreditAmount;
  creditConversions?: readonly AnalysisCreditConversion[];
  conditions?: Readonly<Record<string, boolean | null>>;
  isPartial: boolean;
};

export type BuildDisjointBlocksResult = {
  blocks: AnalysisBlockDraft[];
  analysisRuleVerdicts: AnalysisRuleVerdict[];
  analysisDoubts: AnalysisDoubtDraft[];
  discardedClaims: DiscardedClaim[];
};

function normalizeIdentity(raw: string): string {
  return raw.trim().toLowerCase();
}

function editionCourseKey(
  edition: AnalysisEditionInput,
  normalizedEditionId: string,
): string {
  const courseId = normalizeIdentity(edition.courseId);
  return courseId ? `course:${courseId}` : `edition:${normalizedEditionId}`;
}

function dedupeNormalizedIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of ids) {
    const id = normalizeIdentity(raw);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function selectSideEditionIds(
  rawIds: readonly string[],
  editionsById: ReadonlyMap<string, AnalysisEditionInput>,
  usedCourses: ReadonlySet<string>,
): {
  editionIds: string[];
  courseKeys: Set<string>;
  droppedDuplicate: boolean;
  compositionChanged: boolean;
} {
  const editionIds: string[] = [];
  const courseKeys = new Set<string>();
  let droppedDuplicate = false;
  let compositionChanged = false;

  for (const id of dedupeNormalizedIds(rawIds)) {
    const edition = editionsById.get(id);
    if (!edition) {
      compositionChanged = true;
      continue;
    }
    const courseKey = editionCourseKey(edition, id);
    if (usedCourses.has(courseKey) || courseKeys.has(courseKey)) {
      droppedDuplicate = true;
      // Another edition of a course that stays leaves the same courses.
      if (!courseKeys.has(courseKey)) compositionChanged = true;
      continue;
    }
    courseKeys.add(courseKey);
    editionIds.push(id);
  }

  return { editionIds, courseKeys, droppedDuplicate, compositionChanged };
}

// Use the very same surviving editions before caching and when persisting a
// block. Invalid pairs cannot consume courses from a later valid proposal.
export function* resolveBlockMemberships(
  input: Pick<
    BuildDisjointBlocksInput,
    "originEditionsById" | "destinationEditionsById" | "proposedBlocks"
  >,
) {
  const usedOriginCourses = new Set<string>();
  const usedDestinationCourses = new Set<string>();

  for (const proposed of input.proposedBlocks) {
    const origin = selectSideEditionIds(
      proposed.originCourseEditionIds,
      input.originEditionsById,
      usedOriginCourses,
    );
    const destination = selectSideEditionIds(
      proposed.destinationCourseEditionIds,
      input.destinationEditionsById,
      usedDestinationCourses,
    );
    const originIds = origin.editionIds;
    const destIds = destination.editionIds;
    const droppedDuplicate =
      origin.droppedDuplicate || destination.droppedDuplicate;
    const compositionChanged =
      origin.compositionChanged || destination.compositionChanged;

    const formsBlock = originIds.length > 0 && destIds.length > 0;
    const invalidCredits =
      formsBlock &&
      (originIds.some(
        (id) => !hasRepresentableCredits(input.originEditionsById.get(id)),
      ) ||
        destIds.some(
          (id) =>
            !hasRepresentableCredits(input.destinationEditionsById.get(id)),
        ));
    if (formsBlock && !invalidCredits) {
      for (const courseKey of origin.courseKeys) {
        usedOriginCourses.add(courseKey);
      }
      for (const courseKey of destination.courseKeys) {
        usedDestinationCourses.add(courseKey);
      }
    }
    yield {
      proposed,
      originIds,
      destIds,
      droppedDuplicate,
      compositionChanged,
      invalidCredits,
    };
  }
}

/**
 * Builds disjoint N:M analysis blocks guaranteeing:
 * 1. Zero double-counting: no origin or destination catalog course appears
 *    twice on the same side of a block or in more than one block.
 * 2. Exact decimal credit sums (BigInt) without implicit unit conversion.
 * 3. Literal citation verification scoped strictly to the fragments belonging
 *    to the block's editions.
 * 4. Institutional rules (`block_credits`, `period`, `language` at block level;
 *    `minimum_load` at proposal level) evaluated strictly via `@ea/institutions`.
 * 5. A block that loses one of its proposed courses is never credited with the
 *    judgment the model gave to the whole combination.
 * 6. Honest block statuses (`recomendada`, `condicional`, `sin_evaluar`) with
 *    mandatory abstention when no verified citation exists or AI is off.
 */
export function buildDisjointAnalysisBlocks(
  input: BuildDisjointBlocksInput,
): BuildDisjointBlocksResult {
  const blocks: AnalysisBlockDraft[] = [];
  const analysisDoubts: AnalysisDoubtDraft[] = [];
  const discardedClaims: DiscardedClaim[] = [];

  for (const {
    proposed,
    originIds,
    destIds,
    droppedDuplicate,
    compositionChanged,
    invalidCredits,
  } of resolveBlockMemberships(input)) {
    if (invalidCredits) {
      if (
        !analysisDoubts.some(
          ({ code }) => code === "unsupported_credit_precision",
        )
      ) {
        analysisDoubts.push({
          blockIndex: null,
          code: "unsupported_credit_precision",
          message:
            "No se puede comprobar la carga de uno o más bloques sin redondear o completar los créditos de la guía. Se han dejado fuera del análisis.",
          sourceUrl: null,
        });
      }
      continue;
    }
    if (droppedDuplicate) {
      analysisDoubts.push({
        blockIndex: null,
        code: "duplicate_edition_prevented",
        message:
          "Se descartó una asignatura repetida para evitar el doble conteo de créditos.",
        sourceUrl: null,
      });
    }

    if (originIds.length === 0 || destIds.length === 0) {
      continue;
    }

    const blockIndex = blocks.length;
    const originEditions = originIds
      .map((id) => input.originEditionsById.get(id))
      .filter((ed): ed is AnalysisEditionInput => ed !== undefined);
    const destEditions = destIds
      .map((id) => input.destinationEditionsById.get(id))
      .filter((ed): ed is AnalysisEditionInput => ed !== undefined);

    const originCredits = sumEditionCredits(originEditions);
    const destCredits = sumEditionCredits(destEditions);

    const blockDoubts: AnalysisDoubtDraft[] = [];
    const blockExtractionIds = new Set<string>([
      ...originEditions.map((ed) => ed.extractionId),
      ...destEditions.map((ed) => ed.extractionId),
    ]);

    const blockFragmentsById = new Map<string, AnalysisFragmentInput>();
    for (const [fragId, frag] of input.fragmentsById.entries()) {
      if (blockExtractionIds.has(frag.extractionId)) {
        blockFragmentsById.set(fragId, frag);
      }
    }

    const verifiedClaims: VerifiedClaim[] = [];
    if (!input.isPartial) {
      const verification = verifyLiteralCitations(
        proposed.claims,
        blockFragmentsById,
      );
      discardedClaims.push(...verification.discarded);
      // Administrative facts are checked separately by the rule engine.
      // Even an exact quote of the semester cannot establish subject overlap.
      for (const claim of verification.verified) {
        const field = blockFragmentsById.get(
          claim.fragmentId.toLowerCase(),
        )?.field;
        if (field === "contents" || field === "learningOutcomes") {
          verifiedClaims.push(claim);
        } else {
          discardedClaims.push({
            fragmentId: claim.fragmentId,
            quotedText: claim.quotedText,
            reason: "non_thematic_fragment",
          });
        }
      }
    }

    if (originCredits.mixedSystems || destCredits.mixedSystems) {
      blockDoubts.push({
        blockIndex,
        code: "credits_system_mismatch",
        message:
          "El bloque combina distintos sistemas de créditos en un mismo lado sin conversión declarada.",
        sourceUrl: null,
      });
    }

    const creditVerdicts = evaluateRules(
      input.rules,
      {
        asOf: input.asOf,
        scope: input.scope,
        block: {
          origin: originCredits.mixedSystems
            ? null
            : { amount: originCredits.total, system: originCredits.system },
          destination: destCredits.mixedSystems
            ? null
            : { amount: destCredits.total, system: destCredits.system },
        },
        creditConversions: input.creditConversions,
        conditions: input.conditions,
      },
      ["block_credits"],
    ).map(toAnalysisRuleVerdict);

    const periodVerdicts = weakestCourseVerdicts(
      "period",
      destEditions.map((ed) =>
        evaluatePeriodCompatibility({
          rules: input.rules,
          asOf: input.asOf,
          scope: input.scope,
          mobilityPeriod: input.mobilityPeriod,
          teachingPeriod: ed.periodNormalized,
        }),
      ),
    );
    const languageVerdicts = weakestCourseVerdicts(
      "language",
      destEditions.map((ed) =>
        evaluateLanguageCompatibility({
          rules: input.rules,
          asOf: input.asOf,
          scope: input.scope,
          teachingLanguages: ed.languages,
          declaredLanguages: input.studentLanguages,
          accreditedLanguages: input.accreditedLanguages,
        }),
      ),
    );

    const ruleVerdicts: AnalysisRuleVerdict[] = [
      ...creditVerdicts,
      ...periodVerdicts,
      ...languageVerdicts,
    ];

    // The model judged other courses together. Nobody has judged these.
    const proposedStatus = compositionChanged
      ? "sin_evaluar"
      : proposed.proposedStatus;
    if (compositionChanged) {
      blockDoubts.push({
        blockIndex,
        code: "block_composition_changed",
        message:
          "Este bloque se propuso junto con otra asignatura que no se ha podido incluir. La combinación que queda no se ha valorado, así que sigue sin evaluar.",
        sourceUrl: null,
      });
    }

    const hasMissingGuides =
      originEditions.some((ed) => !hasAcademicContent(ed)) ||
      destEditions.some((ed) => !hasAcademicContent(ed));

    if (hasMissingGuides) {
      blockDoubts.push({
        blockIndex,
        code: "missing_guide_content",
        message:
          "Falta contenido o resultados de aprendizaje publicados en alguna guía del bloque; queda sin evaluar.",
        sourceUrl: null,
      });
    }

    if (
      !input.isPartial &&
      verifiedClaims.length === 0 &&
      proposedStatus !== "sin_evaluar"
    ) {
      blockDoubts.push({
        blockIndex,
        code: "no_verified_citation",
        message:
          "El bloque queda sin evaluar porque falta una cita literal verificable del temario o de los resultados de aprendizaje.",
        sourceUrl: null,
      });
    }

    for (const verdict of ruleVerdicts) {
      if (verdict.verdict === "no_cumple") {
        blockDoubts.push({
          blockIndex,
          code: `rule_${verdict.type}_not_met`,
          message: `La norma vigente de ${RULE_LABEL[verdict.type] ?? "tu centro"} no se cumple para este bloque según la fuente citada.`,
          sourceUrl: verdict.sourceUrl,
        });
      } else if (verdict.verdict === "no_se_puede_comprobar") {
        blockDoubts.push({
          blockIndex,
          code: `rule_${verdict.type}_not_verifiable`,
          message:
            verdict.reason === "no_applicable_sourced_rule"
              ? `No consta una norma vigente con fuente para comprobar ${RULE_LABEL[verdict.type] ?? "este punto"}.`
              : `No se puede comprobar la norma de ${RULE_LABEL[verdict.type] ?? "tu centro"}: ${REASON_TEXT[verdict.reason ?? ""] ?? "faltan datos en las guías"}.`,
          sourceUrl: verdict.sourceUrl,
        });
      }
    }

    if (proposed.doubts) {
      for (const extraDoubt of proposed.doubts) {
        const message = extraDoubt.message.trim();
        const code = extraDoubt.code.trim();
        if (!code || !message || containsForbiddenAcademicTerm(message)) {
          continue;
        }
        blockDoubts.push({
          blockIndex,
          code,
          message,
          sourceUrl: extraDoubt.sourceUrl ?? null,
        });
      }
    }

    const status = resolveHonestBlockStatus({
      isPartial: input.isPartial,
      proposedStatus,
      verifiedClaims,
      ruleVerdicts,
      hasMissingGuides,
    });

    const creditsSystem =
      !originCredits.mixedSystems &&
      !destCredits.mixedSystems &&
      originCredits.system === destCredits.system
        ? originCredits.system
        : originCredits.mixedSystems && destCredits.mixedSystems
          ? "mixed"
          : `${originCredits.system}/${destCredits.system}`;

    blocks.push({
      blockIndex,
      originCourseEditionIds: originIds,
      destinationCourseEditionIds: destIds,
      status,
      originCreditsTotal: originCredits.total,
      destinationCreditsTotal: destCredits.total,
      creditsSystem,
      ruleVerdicts,
      claims: verifiedClaims,
      doubts: blockDoubts,
    });
  }

  const proposalEvaluation = evaluateProposalMinimumLoad({
    rules: input.rules,
    asOf: input.asOf,
    scope: input.scope,
    blocks,
    destinationEditionsById: input.destinationEditionsById,
    referenceLoad: input.referenceLoad,
    creditConversions: input.creditConversions,
    conditions: input.conditions,
  });

  analysisDoubts.push(...proposalEvaluation.doubts);

  return {
    blocks,
    analysisRuleVerdicts: proposalEvaluation.ruleVerdicts,
    analysisDoubts,
    discardedClaims,
  };
}
