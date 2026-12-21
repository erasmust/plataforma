import type { AiPort, PromptDocument } from "@ea/ai-port";
import { evaluateRules, type RuleRecord } from "@ea/institutions";
import type { MobilityPeriod } from "@ea/mobility";
import {
  allocatePartialMode,
  buildOriginExhaustionDoubts,
  selectBaseLayerCandidates,
} from "./analysis-base-layer.ts";
import {
  buildDisjointAnalysisBlocks,
  resolveBlockMemberships,
} from "./analysis-blocks.ts";
import { containsForbiddenAcademicTerm } from "./analysis-citations.ts";
import { omitVerifiedCreditSuffixes } from "./analysis-rule-wording.ts";
import {
  ANALYSIS_DISCLAIMER,
  ANALYSIS_PARTIAL_NOTICE,
  type AnalysisCreditAmount,
  type AnalysisCreditConversion,
  type AnalysisDoubtDraft,
  type AnalysisEditionInput,
  type AnalysisFragmentInput,
  type AnalysisRuleScope,
  type ComputedAnalysisOutcome,
  DEFAULT_ANALYSIS_TOP_K,
  DEFAULT_LLM_MODEL_VERSION,
  DEFAULT_PROMPT_VERSION,
  DEFAULT_SIMILARITY_MODEL_VERSION,
} from "./analysis-types.ts";
import {
  analysisResponseSchema,
  isSafeAnalysisSourceUrl,
} from "./analysis-validation.ts";

const SYSTEM_INSTRUCTION = [
  "Eres un asistente académico que prepara recomendaciones orientativas de movilidad universitaria.",
  "REGLAS OBLIGATORIAS:",
  "1. Nunca afirmes ni sugieras que una asignatura está aprobada, convalidada o reconocida. La plataforma recomienda y la universidad decide.",
  "2. Forma bloques N:M disjuntos: no repitas ninguna edición de origen ni de destino en más de un bloque.",
  "3. Cada afirmación debe citar un fragmentId exacto de los documentos proporcionados y un quotedText copiado literalmente de ese fragmento.",
  "4. Si no existe evidencia suficiente en los fragmentos, propón status 'sin_evaluar' (abstención).",
  "5. Fundamenta la correspondencia temática con una cita del temario (contents) o de los resultados de aprendizaje (learningOutcomes) del bloque. Tanto la cita como la justificación deben contener palabras.",
  "6. En las dudas de un bloque cita solo sus propias guías o las normas aplicables de periodo, idioma y créditos del bloque. La carga mínima corresponde al conjunto de la propuesta.",
  "7. Limita las justificaciones y dudas a la comparación temática. Deja las afirmaciones sobre calendario, idioma de docencia, créditos y carga al evaluador de normas. Usa identificadores ASCII sin espacios para los códigos de duda.",
].join("\n");

const TASK_INSTRUCTION =
  "Evalúa únicamente las asignaturas candidatas proporcionadas frente a las asignaturas de origen y devuelve bloques N:M disjuntos con citas literales verificables.";

/** Resolve the full version history before selecting prompt evidence and dependencies. */
export function resolveAnalysisRules(
  rules: readonly RuleRecord[],
  scope: AnalysisRuleScope,
  asOf: string,
): RuleRecord[] {
  const active = new Set(
    evaluateRules(rules, { scope, asOf }).map((verdict) => verdict.ruleId),
  );
  return rules
    .filter(
      (rule) => active.has(rule.id) && isSafeAnalysisSourceUrl(rule.sourceUrl),
    )
    .sort((a, b) => (a.id < b.id ? -1 : Number(a.id > b.id)));
}

export type BuildPromptDocumentsInput = {
  originEditions: readonly AnalysisEditionInput[];
  candidateEditions: readonly AnalysisEditionInput[];
  fragmentsByExtractionId: ReadonlyMap<
    string,
    readonly AnalysisFragmentInput[]
  >;
  rules: readonly RuleRecord[];
};

/**
 * Builds PII-free prompt documents for `@ea/ai-port`.
 * Contains strictly public academic edition metadata, clean extracted guide
 * fragments (with their `fragmentId`), and sourced institutional rule quotes.
 */
export function buildAnalysisPromptDocuments(
  input: BuildPromptDocumentsInput,
): PromptDocument[] {
  const documents: PromptDocument[] = [];

  for (const edition of input.originEditions) {
    const fragments =
      input.fragmentsByExtractionId.get(edition.extractionId) ?? [];
    const lines = [
      `editionId: ${edition.editionId}`,
      `code: ${edition.code}`,
      `title: ${edition.title}`,
      `credits: ${edition.creditsValue} ${edition.creditsSystem}`,
      `period: ${edition.periodNormalized}`,
      `languages: ${edition.languages.join(", ") || "desconocido"}`,
      ...fragments.map(
        (frag) => `fragment[${frag.id}] (${frag.field}): ${frag.text}`,
      ),
    ];
    documents.push({
      label: `origin:${edition.code}`,
      kind: "guide",
      sourceId: edition.editionId,
      content: lines.join("\n"),
    });
  }

  for (const edition of input.candidateEditions) {
    const fragments =
      input.fragmentsByExtractionId.get(edition.extractionId) ?? [];
    const lines = [
      `editionId: ${edition.editionId}`,
      `code: ${edition.code}`,
      `title: ${edition.title}`,
      `credits: ${edition.creditsValue} ${edition.creditsSystem}`,
      `period: ${edition.periodNormalized}`,
      `languages: ${edition.languages.join(", ") || "desconocido"}`,
      ...fragments.map(
        (frag) => `fragment[${frag.id}] (${frag.field}): ${frag.text}`,
      ),
    ];
    documents.push({
      label: `destination:${edition.code}`,
      kind: "guide",
      sourceId: edition.editionId,
      content: lines.join("\n"),
    });
  }

  for (const rule of input.rules) {
    if (rule.status !== "published") continue;
    documents.push({
      label: `rule:${rule.type}`,
      kind: "rule",
      sourceId: rule.id,
      content: `ruleId: ${rule.id}\ntype: ${rule.type}\nquote: ${rule.sourceQuote}`,
    });
  }

  return documents;
}

export type ComputeDestinationAnalysisInput = {
  aiPort: AiPort;
  originEditions: readonly AnalysisEditionInput[];
  destinationEditions: readonly AnalysisEditionInput[];
  fragments: readonly AnalysisFragmentInput[];
  rules: readonly RuleRecord[];
  asOf: string;
  scope: AnalysisRuleScope;
  mobilityPeriod: MobilityPeriod;
  studentLanguages: readonly string[];
  accreditedLanguages?: readonly string[];
  referenceLoad?: AnalysisCreditAmount;
  creditConversions?: readonly AnalysisCreditConversion[];
  conditions?: Readonly<Record<string, boolean | null>>;
  topK?: number;
  vectorsByEditionId?: ReadonlyMap<string, readonly number[]>;
  vectorWeight?: number;
  lexicalWeight?: number;
  similarityModelVersion?: string;
  llmModelVersion?: string;
  promptVersion?: string;
};

function partialDoubtCodeForReason(
  reason:
    | "ai_disabled"
    | "budget_exceeded"
    | "provider_error"
    | "invalid_output",
): string {
  switch (reason) {
    case "ai_disabled":
      return "ai_disabled_partial_mode";
    case "budget_exceeded":
      return "ai_budget_exceeded_partial_mode";
    case "provider_error":
    case "invalid_output":
      return "ai_failed_partial_mode";
  }
}

/**
 * Executes the complete deterministic academic analysis pipeline (I2-06a, AR-12):
 * 1. Base layer (reproducible, zero external calls): rule-based period/language
 *    filtering, lexical syllabus ranking, top-K cutoff.
 * 2. Structured LLM judgment via `@ea/ai-port` (with anti prompt-injection
 *    framing, PII guard, cache, kill-switch and budget enforcement).
 * 3. On `ai_disabled` / `budget_exceeded` / failure: degrades cleanly to
 *    partial mode (`isPartial: true`), all blocks `sin_evaluar` ("parecido de
 *    temario, sin evaluar") with cited rule verdicts and `llmModelVersion: null`.
 * 4. Enforces literal citation verification, disjoint N:M blocks without
 *    credit double-counting, block/proposal institutional rules and honest
 *    abstention states.
 */
export async function computeDestinationAnalysis(
  input: ComputeDestinationAnalysisInput,
): Promise<ComputedAnalysisOutcome> {
  const similarityModelVersion =
    input.similarityModelVersion?.trim() || DEFAULT_SIMILARITY_MODEL_VERSION;
  const llmModelVersion =
    input.llmModelVersion?.trim() || DEFAULT_LLM_MODEL_VERSION;
  const promptVersion = input.promptVersion?.trim() || DEFAULT_PROMPT_VERSION;
  const topK = input.topK ?? DEFAULT_ANALYSIS_TOP_K;
  const rules = resolveAnalysisRules(input.rules, input.scope, input.asOf);

  const originEditionsById = new Map(
    input.originEditions.map((ed) => [ed.editionId.toLowerCase(), ed]),
  );
  const destinationEditionsById = new Map(
    input.destinationEditions.map((ed) => [ed.editionId.toLowerCase(), ed]),
  );
  const fragmentsById = new Map(
    input.fragments.map((frag) => [frag.id.toLowerCase(), frag]),
  );
  const fragmentsByExtractionId = new Map<string, AnalysisFragmentInput[]>();
  for (const frag of input.fragments) {
    const list = fragmentsByExtractionId.get(frag.extractionId);
    if (list) list.push(frag);
    else fragmentsByExtractionId.set(frag.extractionId, [frag]);
  }

  const base = selectBaseLayerCandidates({
    originEditions: input.originEditions,
    destinationEditions: input.destinationEditions,
    rules,
    asOf: input.asOf,
    scope: input.scope,
    mobilityPeriod: input.mobilityPeriod,
    studentLanguages: input.studentLanguages,
    accreditedLanguages: input.accreditedLanguages,
    topK,
    vectorsByEditionId: input.vectorsByEditionId,
    vectorWeight: input.vectorWeight,
    lexicalWeight: input.lexicalWeight,
  });

  const extraDoubts: AnalysisDoubtDraft[] = [];
  if (input.originEditions.length === 0) {
    extraDoubts.push({
      blockIndex: null,
      code: "missing_origin_guides",
      message:
        "No hay guías publicadas para las asignaturas de origen seleccionadas; no se pueden construir bloques.",
      sourceUrl: null,
    });
  }
  if (input.destinationEditions.length === 0) {
    extraDoubts.push({
      blockIndex: null,
      code: "missing_destination_guides",
      message:
        "No hay guías publicadas en el catálogo para el destino seleccionado; el análisis no supone equivalencias.",
      sourceUrl: null,
    });
  } else if (base.topCandidates.length === 0) {
    extraDoubts.push({
      blockIndex: null,
      code: "no_eligible_candidates",
      message:
        "Ninguna guía publicada del destino superó los filtros normativos de periodo o idioma citados.",
      sourceUrl: null,
    });
  }

  // Nothing to judge with AI: evaluate proposal-level rules cleanly at 0 AI cost.
  if (input.originEditions.length === 0 || base.topCandidates.length === 0) {
    const disabled = !input.aiPort.aiEnabled;
    const emptyBuilt = buildDisjointAnalysisBlocks({
      proposedBlocks: [],
      originEditionsById,
      destinationEditionsById,
      fragmentsById,
      rules,
      asOf: input.asOf,
      scope: input.scope,
      mobilityPeriod: input.mobilityPeriod,
      studentLanguages: input.studentLanguages,
      accreditedLanguages: input.accreditedLanguages,
      referenceLoad: input.referenceLoad,
      creditConversions: input.creditConversions,
      conditions: input.conditions,
      isPartial: disabled,
    });

    return {
      isPartial: disabled,
      partialReason: disabled ? "ai_disabled" : null,
      similarityModelVersion,
      llmModelVersion: disabled ? null : llmModelVersion,
      promptVersion: disabled ? null : promptVersion,
      ruleVerdicts: emptyBuilt.analysisRuleVerdicts,
      blocks: [],
      doubts: [...extraDoubts, ...emptyBuilt.analysisDoubts],
      discardedClaims: [],
      disclaimer: ANALYSIS_DISCLAIMER,
    };
  }

  const candidateEditions = base.topCandidates.map((c) => c.edition);
  const documents = buildAnalysisPromptDocuments({
    originEditions: input.originEditions,
    candidateEditions,
    fragmentsByExtractionId,
    rules,
  });

  // Only reference sources of the actual candidates and current rules. Run
  // this in the port's schema so the same guard also applies to cache hits.
  const topCandidateMap = new Map(
    candidateEditions.map((ed) => [ed.editionId.toLowerCase(), ed]),
  );
  const analysisUrls = new Set(rules.map((rule) => rule.sourceUrl));
  const blockRuleUrls = new Set(
    rules
      .filter(
        ({ type }) =>
          type === "period" || type === "language" || type === "block_credits",
      )
      .map((rule) => rule.sourceUrl),
  );
  const guideUrls = new Map<string, Set<string>>();
  for (const edition of [...input.originEditions, ...candidateEditions]) {
    const urls = new Set<string>();
    if (edition.sourceUrl) urls.add(edition.sourceUrl);
    for (const fragment of fragmentsByExtractionId.get(edition.extractionId) ??
      []) {
      if (fragment.sourceUrl) urls.add(fragment.sourceUrl);
    }
    for (const url of urls) analysisUrls.add(url);
    guideUrls.set(edition.editionId.toLowerCase(), urls);
  }
  const outputSchema = analysisResponseSchema((output) => {
    for (const doubt of output.doubts) {
      if (doubt.sourceUrl && !analysisUrls.has(doubt.sourceUrl)) {
        doubt.sourceUrl = null;
      }
    }
    for (const {
      proposed,
      originIds,
      destIds,
      invalidCredits,
    } of resolveBlockMemberships({
      proposedBlocks: output.blocks,
      originEditionsById,
      destinationEditionsById: topCandidateMap,
    })) {
      if (invalidCredits) return null;
      const members =
        originIds.length && destIds.length ? [...originIds, ...destIds] : [];
      omitVerifiedCreditSuffixes(
        proposed.claims,
        originIds,
        destIds,
        originEditionsById,
        topCandidateMap,
      );
      for (const doubt of proposed.doubts ?? []) {
        const url = doubt.sourceUrl;
        if (
          url &&
          (!members.length ||
            (!blockRuleUrls.has(url) &&
              !members.some((id) => guideUrls.get(id)?.has(url))))
        ) {
          doubt.sourceUrl = null;
        }
      }
    }
    return output;
  });

  const aiResult = await input.aiPort.generateStructured({
    model: llmModelVersion,
    schemaVersion: promptVersion,
    systemInstruction: SYSTEM_INSTRUCTION,
    taskInstruction: TASK_INSTRUCTION,
    documents,
    outputSchema,
    outputSchemaDescription:
      "JSON object with disjoint N:M blocks, literal fragment citations and open doubts.",
    metadata: {
      originCount: input.originEditions.length,
      candidateCount: candidateEditions.length,
      similarityModelVersion,
    },
  });

  if (!aiResult.ok) {
    // AI disabled, budget exceeded or provider failed -> deterministic partial mode (AR-12).
    const partialAllocation = allocatePartialMode(
      input.originEditions,
      base.topCandidates,
      {
        vectorsByEditionId: input.vectorsByEditionId,
        vectorWeight: input.vectorWeight,
        lexicalWeight: input.lexicalWeight,
      },
    );
    // Each origin course left without a candidate gets its own doubt, besides
    // the global partial-mode notice (I2-05, #29). No block is invented for it.
    // When every course got a candidate there is nothing to explain, so the
    // allocation is not replayed.
    const exhaustionDoubts =
      partialAllocation.originsWithoutCandidate.length > 0
        ? buildOriginExhaustionDoubts({
            originEditions: input.originEditions,
            consideredCandidates: base.topCandidates,
            eligibleCandidates: base.allCandidates,
            excludedByRuleCount: base.excludedByRule.length,
            options: {
              vectorsByEditionId: input.vectorsByEditionId,
              vectorWeight: input.vectorWeight,
              lexicalWeight: input.lexicalWeight,
            },
          })
        : [];
    const partialBuilt = buildDisjointAnalysisBlocks({
      proposedBlocks: partialAllocation.proposals,
      originEditionsById,
      destinationEditionsById,
      fragmentsById,
      rules,
      asOf: input.asOf,
      scope: input.scope,
      mobilityPeriod: input.mobilityPeriod,
      studentLanguages: input.studentLanguages,
      accreditedLanguages: input.accreditedLanguages,
      referenceLoad: input.referenceLoad,
      creditConversions: input.creditConversions,
      conditions: input.conditions,
      isPartial: true,
    });

    const partialDoubt: AnalysisDoubtDraft = {
      blockIndex: null,
      code: partialDoubtCodeForReason(aiResult.reason),
      message: ANALYSIS_PARTIAL_NOTICE,
      sourceUrl: null,
    };

    return {
      isPartial: true,
      partialReason: aiResult.reason,
      similarityModelVersion,
      llmModelVersion: null,
      promptVersion: null,
      ruleVerdicts: partialBuilt.analysisRuleVerdicts,
      blocks: partialBuilt.blocks,
      doubts: [
        partialDoubt,
        ...extraDoubts,
        ...exhaustionDoubts,
        ...partialBuilt.analysisDoubts,
      ],
      discardedClaims: [],
      disclaimer: ANALYSIS_DISCLAIMER,
    };
  }

  // Only top-K candidates from the base layer may be judged by the LLM (ADR-020).
  const built = buildDisjointAnalysisBlocks({
    proposedBlocks: aiResult.data.blocks,
    originEditionsById,
    destinationEditionsById: topCandidateMap,
    fragmentsById,
    rules,
    asOf: input.asOf,
    scope: input.scope,
    mobilityPeriod: input.mobilityPeriod,
    studentLanguages: input.studentLanguages,
    accreditedLanguages: input.accreditedLanguages,
    referenceLoad: input.referenceLoad,
    creditConversions: input.creditConversions,
    conditions: input.conditions,
    isPartial: false,
  });

  const modelDoubts: AnalysisDoubtDraft[] = [];
  for (const doubt of aiResult.data.doubts) {
    const code = doubt.code.trim();
    const message = doubt.message.trim();
    if (!code || !message || containsForbiddenAcademicTerm(message)) {
      continue;
    }
    modelDoubts.push({
      blockIndex: null,
      code,
      message,
      sourceUrl: doubt.sourceUrl ?? null,
    });
  }

  return {
    isPartial: false,
    partialReason: null,
    similarityModelVersion,
    llmModelVersion,
    promptVersion,
    ruleVerdicts: built.analysisRuleVerdicts,
    blocks: built.blocks,
    doubts: [...extraDoubts, ...built.analysisDoubts, ...modelDoubts],
    discardedClaims: built.discardedClaims,
    disclaimer: ANALYSIS_DISCLAIMER,
  };
}
