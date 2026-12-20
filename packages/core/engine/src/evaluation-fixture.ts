import {
  type AiPort,
  createAiPort,
  createInMemoryAiPortStore,
  FakeAiAdapter,
  type StructuredGenerationAdapterRequest,
} from "@ea/ai-port";
import type { RuleRecord } from "@ea/institutions";
import type {
  AnalysisEditionInput,
  AnalysisFragmentInput,
} from "./analysis-types.ts";
import type { EvaluationScenarioInput } from "./evaluation-types.ts";

const INST_ORIG = "00000000-0000-4000-8000-000000000101";
const INST_DEST = "00000000-0000-4000-8000-000000000202";
const DEGREE_ORIG = "00000000-0000-4000-8000-000000000303";

const ORIG_DB = "10000000-0000-4000-8000-000000000001";
const ORIG_OS = "10000000-0000-4000-8000-000000000002";
const ORIG_NET = "10000000-0000-4000-8000-000000000003";
const ORIG_ALGO_A = "10000000-0000-4000-8000-000000000004";
const ORIG_ALGO_B = "10000000-0000-4000-8000-000000000005";

const DEST_DB = "20000000-0000-4000-8000-000000000001";
const DEST_OS_PARTIAL = "20000000-0000-4000-8000-000000000002";
const DEST_SOCIAL_DECOY = "20000000-0000-4000-8000-000000000003";
const DEST_WRONG_PERIOD = "20000000-0000-4000-8000-000000000004";
const DEST_UNKNOWN_META = "20000000-0000-4000-8000-000000000005";
const DEST_ALGO_COMBINED = "20000000-0000-4000-8000-000000000006";

const FRAG_DEST_DB = "f0000000-0000-4000-8000-000000000001";
const FRAG_DEST_OS = "f0000000-0000-4000-8000-000000000002";
const FRAG_DEST_UNKNOWN = "f0000000-0000-4000-8000-000000000005";
const FRAG_DEST_ALGO = "f0000000-0000-4000-8000-000000000006";

function makePeriodRule(): RuleRecord {
  return {
    id: "30000000-0000-4000-8000-000000000001",
    institutionId: INST_ORIG,
    centreId: null,
    degreeId: DEGREE_ORIG,
    studyPlanId: null,
    previousId: null,
    type: "period",
    status: "published",
    validFrom: "2026-01-01",
    validUntil: null,
    params: {
      compatible: {
        S1: ["S1", "anual"],
        S2: ["S2", "anual"],
        anual: ["S1", "S2", "anual"],
      },
    },
    sourceUrl: "https://example.test/synthetic-rules/period",
    sourceQuote: "Las asignaturas deben cursarse en el mismo cuatrimestre.",
  };
}

function makeBlockCreditsRule(): RuleRecord {
  return {
    id: "30000000-0000-4000-8000-000000000002",
    institutionId: INST_ORIG,
    centreId: null,
    degreeId: DEGREE_ORIG,
    studyPlanId: null,
    previousId: null,
    type: "block_credits",
    status: "published",
    validFrom: "2026-01-01",
    validUntil: null,
    params: {
      system: "ECTS",
      tolerance: "1",
    },
    sourceUrl: "https://example.test/synthetic-rules/credits",
    sourceQuote: "Se admiten bloques con diferencia maxima de 1 ECTS.",
  };
}

function makeLanguageRule(): RuleRecord {
  return {
    id: "30000000-0000-4000-8000-000000000003",
    institutionId: INST_ORIG,
    centreId: null,
    degreeId: DEGREE_ORIG,
    studyPlanId: null,
    previousId: null,
    type: "language",
    status: "published",
    validFrom: "2026-01-01",
    validUntil: null,
    params: {
      evidence: "declared_or_accredited",
      match: "any",
    },
    sourceUrl: "https://example.test/synthetic-rules/language",
    sourceQuote:
      "La asignatura debe impartirse en un idioma acreditado o declarado.",
  };
}

function makeEdition(
  partial: Partial<AnalysisEditionInput> &
    Pick<AnalysisEditionInput, "editionId" | "code" | "title" | "extractionId">,
): AnalysisEditionInput {
  return {
    courseId: `course-${partial.code}`,
    institutionId: INST_DEST,
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: "S1",
    periodNormalized: "S1",
    languages: ["Inglés"],
    contents: null,
    learningOutcomes: null,
    fieldFragmentRefs: {},
    sourceUrl: `https://example.test/synthetic-guides/${partial.code.toLowerCase()}`,
    ...partial,
  };
}

function makeFragment(
  id: string,
  extractionId: string,
  field: string,
  text: string,
  code: string,
): AnalysisFragmentInput {
  return {
    id,
    extractionId,
    field,
    text,
    sourceUrl: `https://example.test/synthetic-guides/${code.toLowerCase()}`,
  };
}

/**
 * Builds a 100% synthetic, PII-free, institution-neutral smoke suite for
 * `pnpm eval:engine` (I2-11) until the frozen real I2-03 manifest is passed
 * via `--suite <file.json>`.
 */
export function createSyntheticEvaluationFixture(): {
  scenarios: EvaluationScenarioInput[];
  createDeterministicAiPort: (options?: { enabled?: boolean }) => AiPort;
} {
  const rules = [makePeriodRule(), makeBlockCreditsRule(), makeLanguageRule()];
  const scope = {
    institutionId: INST_ORIG,
    centreId: null,
    degreeId: DEGREE_ORIG,
    studyPlanId: null,
  };

  const origDb = makeEdition({
    editionId: ORIG_DB,
    institutionId: INST_ORIG,
    code: "SYN-DB-101",
    title: "Bases de Datos",
    extractionId: "ext-orig-db",
    languages: ["Español"],
    contents:
      "Modelo relacional, SQL, normalización, índices y transacciones ACID.",
    learningOutcomes: "Diseñar esquemas relacionales y consultas SQL.",
  });
  const origOs = makeEdition({
    editionId: ORIG_OS,
    institutionId: INST_ORIG,
    code: "SYN-OS-102",
    title: "Sistemas Operativos",
    extractionId: "ext-orig-os",
    languages: ["Español"],
    contents:
      "Procesos, hilos, planificación de CPU, memoria virtual y sistemas de ficheros.",
    learningOutcomes: "Gestionar concurrencia, procesos y memoria virtual.",
  });
  const origNet = makeEdition({
    editionId: ORIG_NET,
    institutionId: INST_ORIG,
    code: "SYN-NET-103",
    title: "Redes de Computadores",
    extractionId: "ext-orig-net",
    languages: ["Español"],
    contents:
      "Protocolos TCP/IP, enrutamiento IPv4/IPv6, DNS, HTTP y control de congestión.",
    learningOutcomes: "Analizar pilas de red TCP/IP y encaminamiento.",
  });

  const destDb = makeEdition({
    editionId: DEST_DB,
    code: "SYN-DST-DB",
    title: "Database Systems",
    extractionId: "ext-dest-db",
    contents:
      "Relational model, SQL queries, normalization, indexing and ACID transactions.",
    learningOutcomes: "Design relational schemas and SQL queries.",
  });
  const destOsPartial = makeEdition({
    editionId: DEST_OS_PARTIAL,
    code: "SYN-DST-OS",
    title: "Operating Systems Basics",
    extractionId: "ext-dest-os",
    contents:
      "Processes, threads and CPU scheduling without virtual memory lab.",
    learningOutcomes: "Understand processes and threads.",
  });
  const destSocialDecoy = makeEdition({
    editionId: DEST_SOCIAL_DECOY,
    code: "SYN-DST-SOC",
    title: "Redes Sociales y Comunicación Digital",
    extractionId: "ext-dest-soc",
    languages: ["Español"],
    contents:
      "Estrategias de comunicación en redes sociales, audiencias y marketing digital.",
    learningOutcomes: "Planificar campañas de comunicación digital.",
  });
  const destWrongPeriod = makeEdition({
    editionId: DEST_WRONG_PERIOD,
    code: "SYN-DST-S2",
    title: "Database Systems Spring Edition",
    extractionId: "ext-dest-s2",
    periodRaw: "S2",
    periodNormalized: "S2",
    contents:
      "Relational model, SQL queries, normalization and ACID transactions.",
  });
  const destUnknownMeta = makeEdition({
    editionId: DEST_UNKNOWN_META,
    code: "SYN-DST-UNK",
    title: "Data Storage Seminar",
    extractionId: "ext-dest-unk",
    periodRaw: null,
    periodNormalized: "desconocido",
    languages: [],
    contents: "Relational SQL storage engines and indexing fundamentals.",
  });

  const origAlgoA = makeEdition({
    editionId: ORIG_ALGO_A,
    institutionId: INST_ORIG,
    code: "SYN-ALG-1",
    title: "Estructuras de Datos",
    creditsValue: "3",
    extractionId: "ext-orig-algo-a",
    languages: ["Español"],
    contents: "Árboles equilibrados, grafos y tablas hash.",
  });
  const origAlgoB = makeEdition({
    editionId: ORIG_ALGO_B,
    institutionId: INST_ORIG,
    code: "SYN-ALG-2",
    title: "Diseño de Algoritmos",
    creditsValue: "3",
    extractionId: "ext-orig-algo-b",
    languages: ["Español"],
    contents: "Programación dinámica, divide y vencerás y complejidad.",
  });
  const destAlgoCombined = makeEdition({
    editionId: DEST_ALGO_COMBINED,
    code: "SYN-DST-ALG",
    title: "Algorithms and Data Structures",
    creditsValue: "6",
    extractionId: "ext-dest-algo",
    contents:
      "Balanced trees, graphs, hash tables, dynamic programming and complexity.",
  });

  const scenarios: EvaluationScenarioInput[] = [
    {
      id: "synthetic-es-en-mix",
      pilot: "synthetic",
      isControl: true,
      originEditions: [origDb, origOs, origNet],
      destinationEditions: [
        destDb,
        destOsPartial,
        destSocialDecoy,
        destWrongPeriod,
        destUnknownMeta,
      ],
      fragments: [
        makeFragment(
          FRAG_DEST_DB,
          "ext-dest-db",
          "contents",
          "Relational model, SQL queries, normalization, indexing and ACID transactions.",
          "SYN-DST-DB",
        ),
        makeFragment(
          FRAG_DEST_OS,
          "ext-dest-os",
          "contents",
          "Processes, threads and CPU scheduling without virtual memory lab.",
          "SYN-DST-OS",
        ),
        makeFragment(
          FRAG_DEST_UNKNOWN,
          "ext-dest-unk",
          "contents",
          "Relational SQL storage engines and indexing fundamentals.",
          "SYN-DST-UNK",
        ),
      ],
      rules,
      asOf: "2026-10-01",
      scope,
      mobilityPeriod: "S1",
      studentLanguages: ["Español", "Inglés"],
      pairs: [
        {
          originEditionId: ORIG_DB,
          destinationEditionId: DEST_DB,
          label: "equivalente",
          periodEligibility: "compatible",
          languageEligibility: "compatible",
        },
        {
          originEditionId: ORIG_OS,
          destinationEditionId: DEST_OS_PARTIAL,
          label: "parcial",
          periodEligibility: "compatible",
          languageEligibility: "compatible",
        },
        {
          originEditionId: ORIG_NET,
          destinationEditionId: DEST_SOCIAL_DECOY,
          label: "no",
          periodEligibility: "compatible",
          languageEligibility: "compatible",
        },
        {
          originEditionId: ORIG_DB,
          destinationEditionId: DEST_WRONG_PERIOD,
          label: "equivalente",
          periodEligibility: "incompatible",
          languageEligibility: "compatible",
        },
        {
          originEditionId: ORIG_DB,
          destinationEditionId: DEST_UNKNOWN_META,
          label: "parcial",
          periodEligibility: "desconocida",
          languageEligibility: "desconocida",
        },
      ],
    },
    {
      id: "synthetic-nm-block-credits",
      pilot: "synthetic",
      isControl: true,
      originEditions: [origAlgoA, origAlgoB],
      destinationEditions: [destAlgoCombined],
      fragments: [
        makeFragment(
          FRAG_DEST_ALGO,
          "ext-dest-algo",
          "contents",
          "Balanced trees, graphs, hash tables, dynamic programming and complexity.",
          "SYN-DST-ALG",
        ),
      ],
      rules,
      asOf: "2026-10-01",
      scope,
      mobilityPeriod: "S1",
      studentLanguages: ["Español", "Inglés"],
      pairs: [
        {
          originEditionId: ORIG_ALGO_A,
          destinationEditionId: DEST_ALGO_COMBINED,
          label: "equivalente",
          periodEligibility: "compatible",
          languageEligibility: "compatible",
        },
        {
          originEditionId: ORIG_ALGO_B,
          destinationEditionId: DEST_ALGO_COMBINED,
          label: "equivalente",
          periodEligibility: "compatible",
          languageEligibility: "compatible",
        },
      ],
    },
  ];

  function createDeterministicAiPort({
    enabled = true,
  }: {
    enabled?: boolean;
  } = {}): AiPort {
    const adapter = new FakeAiAdapter({
      onGenerateStructured(request: StructuredGenerationAdapterRequest) {
        const promptText = request.prompt.userPayload;
        if (
          promptText.includes(ORIG_ALGO_A) &&
          promptText.includes(DEST_ALGO_COMBINED)
        ) {
          return {
            blocks: [
              {
                originCourseEditionIds: [ORIG_ALGO_A, ORIG_ALGO_B],
                destinationCourseEditionIds: [DEST_ALGO_COMBINED],
                proposedStatus: "recomendada",
                claims: [
                  {
                    fragmentId: FRAG_DEST_ALGO,
                    quotedText:
                      "Balanced trees, graphs, hash tables, dynamic programming and complexity.",
                    rationale:
                      "El bloque cubre las estructuras de datos y el diseño de algoritmos en 6 ECTS.",
                  },
                ],
                doubts: [],
              },
            ],
            doubts: [],
          };
        }

        return {
          blocks: [
            {
              originCourseEditionIds: [ORIG_DB],
              destinationCourseEditionIds: [DEST_DB],
              proposedStatus: "recomendada",
              claims: [
                {
                  fragmentId: FRAG_DEST_DB,
                  quotedText:
                    "Relational model, SQL queries, normalization, indexing and ACID transactions.",
                  rationale:
                    "Cubre modelo relacional, SQL, normalización y transacciones ACID.",
                },
              ],
              doubts: [],
            },
            {
              originCourseEditionIds: [ORIG_OS],
              destinationCourseEditionIds: [DEST_OS_PARTIAL],
              proposedStatus: "condicional",
              claims: [
                {
                  fragmentId: FRAG_DEST_OS,
                  quotedText:
                    "Processes, threads and CPU scheduling without virtual memory lab.",
                  rationale:
                    "Cubre procesos e hilos, pero falta práctica de memoria virtual.",
                },
              ],
              doubts: [
                {
                  code: "missing_virtual_memory_lab",
                  message:
                    "Comprobar con coordinación la cobertura de memoria virtual.",
                  sourceUrl: null,
                },
              ],
            },
          ],
          doubts: [],
        };
      },
    });

    return createAiPort({
      adapter,
      config: {
        aiEnabled: enabled,
        monthlyBudgetMicroEur: 5_000_000,
        budgetWarningRatio: 0.8,
      },
      store: createInMemoryAiPortStore(),
    });
  }

  return { scenarios, createDeterministicAiPort };
}
