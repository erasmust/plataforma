import {
  createAiPort,
  createInMemoryAiPortStore,
  FakeAiAdapter,
  type InMemoryAiPortStoreOptions,
} from "@ea/ai-port";
import { describe, expect, it, vi } from "vitest";
import {
  type ComputeDestinationAnalysisInput,
  computeDestinationAnalysis,
} from "./analysis-llm.ts";
import type {
  AnalysisEditionInput,
  AnalysisRuleVerdict,
} from "./analysis-types.ts";
import {
  type LlmAnalysisOutput,
  llmAnalysisClaimSchema,
  llmAnalysisDoubtSchema,
} from "./analysis-validation.ts";
import { createSyntheticEvaluationFixture } from "./evaluation-fixture.ts";

function fixtureValue<T>(item: T | undefined): T {
  if (item === undefined) throw new Error("Missing synthetic fixture data");
  return item;
}

const scenario = fixtureValue(createSyntheticEvaluationFixture().scenarios[0]);
const origin = fixtureValue(scenario.originEditions[0]);
const destination = fixtureValue(scenario.destinationEditions[0]);
const fragment = fixtureValue(scenario.fragments[0]);

describe("model prose, identifiers and source literals", () => {
  it.each([
    "Computan 6ECTS.",
    "Aporta 6 E.C.T.S.",
    "Aporta 6 E\u200bＣＴＳ.",
    "Aporta seis cr%C3%A9ditos.",
    "La carga mínima queda cubierta.",
    "Se cumple la tolerancia.",
    "The block has enough credit hours.",
    "The study period matches.",
    "This course runs in English.",
    "The teaching language is German.",
    "Module offered in the spring term.",
    "La asignatura se impartirá en portugués.",
    "La docencia es en inglés.",
    "El requisito lingüístico está acreditado.",
    "Idioma: alemán.",
    "Idioma inglés confirmado.",
    "La materia es de 1 crédito.",
    "The programme meets the credit requirement.",
    "El requisito de idioma se satisface.",
    "El calendario es compatible.",
    "Se cursa en otoño.",
    "Se oferta en primavera.",
    "Se estudia durante el segundo cuatrimestre.",
    "La docencia tiene lugar de febrero a junio.",
    "El módulo se desarrolla entre enero y marzo.",
    "Classes take place from February to June.",
    "Se imparte íntegramente en polaco.",
    "El curso se imparte exclusivamente en danés.",
    "This subject is taught entirely in Swedish.",
    "El destino computa seis unidades académicas.",
    "Ambas suman seis unidades de crédito.",
    "The module provides six academic units.",
    "Se estudia la tolerancia a fallos. El idioma encaja.",
  ])("reserves rule assertions for local evaluation (%s)", (text) => {
    expect(
      llmAnalysisClaimSchema.safeParse({
        fragmentId: fragment.id,
        quotedText: fragment.text,
        rationale: text,
      }).success,
    ).toBe(false);
    expect(
      llmAnalysisDoubtSchema.safeParse({
        code: "follow_up",
        message: text,
      }).success,
    ).toBe(false);
  });

  it.each([
    "compatible_period",
    "6ECTS",
    "se imparte en inglés",
    "idioma_acreditado",
  ])("keeps assertions out of the doubt code (%s)", (code) => {
    expect(
      llmAnalysisDoubtSchema.safeParse({ code, message: "Faltan prácticas." })
        .success,
    ).toBe(false);
  });

  it.each([
    "Comparar el temario sobre el crédito bancario.",
    "The courses cover natural language processing.",
    "Comparar las prácticas de enseñanza en infantil.",
    "Se estudia el inglés como lengua extranjera.",
    "El periodo de oscilación es una magnitud física.",
    "The language matches the grammar defined by the parser.",
    "Los dos temarios cubren tolerancia a fallos. La cita confirma esa correspondencia.",
    "Ambos cubren la misma carga eléctrica y explican por qué se cumple la ley de Gauss.",
    "Se analizan la complejidad y los términos de la gramática formal.",
    "The parser reads a formal language. Both descriptions confirm this.",
    "Los temarios técnicos coinciden. Confirmar con coordinación el idioma.",
    "Ambas cubren la Revolución de Octubre y la Revolución de Febrero.",
    "Both courses may cover advanced topics in formal methods.",
    "Consultar el periodo.",
    "Confirmar con coordinación el idioma de las sesiones prácticas.",
  ])("allows topical uses and neutral checks (%s)", (message) => {
    expect(
      llmAnalysisDoubtSchema.parse({ code: "check-scope.v2", message }).message,
    ).toBe(message);
  });

  it("preserves literal evidence even when its text mentions study rules", () => {
    const quotedText =
      "Primer semestre. Introducción a los árboles de búsqueda.";
    expect(
      llmAnalysisClaimSchema.parse({
        fragmentId: fragment.id,
        quotedText,
        rationale: "Ambas materias estudian árboles de búsqueda.",
      }).quotedText,
    ).toBe(quotedText);
  });
});

type AnalysisInput = Omit<ComputeDestinationAnalysisInput, "aiPort">;
type Verdicts = Record<
  "period" | "language" | "block_credits",
  AnalysisRuleVerdict["verdict"]
>;

const ruleCases = [
  {
    dimension: "period",
    edition: { periodNormalized: "desconocido", periodRaw: null },
    verdict: "no_se_puede_comprobar",
    rationale: "La guía confirma el primer semestre y la compatibilidad.",
    blockDoubt:
      "La asignatura se cursa en el primer semestre, que coincide con el de la movilidad. Queda por comparar las prácticas.",
    analysisDoubt:
      "El primer semestre de la asignatura encaja con el periodo de movilidad. Falta comparar el resto del temario.",
  },
  {
    dimension: "language",
    edition: { languages: [] },
    verdict: "no_se_puede_comprobar",
    rationale: "La guía confirma la docencia en inglés.",
    blockDoubt:
      "La asignatura se imparte en inglés. Queda por revisar los ejercicios.",
    analysisDoubt:
      "La docencia de la asignatura es en inglés. Falta revisar las prácticas.",
  },
  {
    dimension: "block_credits",
    edition: { creditsValue: "8" },
    verdict: "no_cumple",
    rationale: "El destino aporta seis ECTS y cumple la tolerancia.",
    blockDoubt:
      "El bloque de destino suma 6 ECTS y está dentro del margen admitido. Falta comparar los ejercicios.",
    analysisDoubt:
      "Con seis créditos ECTS en destino, la diferencia queda dentro de la tolerancia. Queda por revisar el temario.",
  },
] as const satisfies readonly {
  dimension: keyof Verdicts;
  edition: Partial<AnalysisEditionInput>;
  verdict: AnalysisRuleVerdict["verdict"];
  rationale: string;
  blockDoubt: string;
  analysisDoubt: string;
}[];

const thematicCases = [
  {
    title: "Riesgo de crédito",
    quote: "Medición del riesgo de crédito mediante modelos de impago.",
    rationale: "Ambos temarios estudian el riesgo de crédito y los impagos.",
  },
  {
    title: "Carga eléctrica",
    quote: "Conservación de la carga eléctrica en sistemas aislados.",
    rationale: "Ambos temarios estudian la conservación de la carga eléctrica.",
  },
  {
    title: "Oscilaciones mecánicas",
    quote: "Medición del período de oscilación de un péndulo.",
    rationale:
      "Ambos temarios analizan el período de oscilación de un péndulo.",
  },
  {
    title: "Inglés técnico",
    quote: "Inglés técnico para la lectura de documentación científica.",
    rationale:
      "Ambos temarios estudian el inglés técnico aplicado a la ciencia.",
  },
] as const;

function makeInput(edition: Partial<AnalysisEditionInput>): AnalysisInput {
  return {
    originEditions: [origin],
    destinationEditions: [{ ...destination, ...edition }],
    fragments: [fragment],
    rules: scenario.rules,
    scope: scenario.scope,
    asOf: scenario.asOf,
    mobilityPeriod: scenario.mobilityPeriod,
    studentLanguages: ["Inglés"],
    accreditedLanguages: [],
  };
}

function proposal(quotedText: string, rationale: string) {
  return {
    originCourseEditionIds: [origin.editionId],
    destinationCourseEditionIds: [destination.editionId],
    proposedStatus: "recomendada" as const,
    claims: [{ fragmentId: fragment.id, quotedText, rationale }],
  };
}

async function analyze(
  input: AnalysisInput,
  output: LlmAnalysisOutput,
  cached: boolean,
) {
  const adapter = new FakeAiAdapter({ onGenerateStructured: () => output });
  // The analysis performs a single lookup. Seed that slot with the older response.
  let entry: { responseJson: unknown } | null = cached
    ? { responseJson: structuredClone(output) }
    : null;
  const findCache = vi.fn<
    NonNullable<InMemoryAiPortStoreOptions["onFindCache"]>
  >(() => entry);
  const saveCache = vi.fn<
    NonNullable<InMemoryAiPortStoreOptions["onSaveCache"]>
  >((_key, responseJson) => {
    entry = { responseJson: structuredClone(responseJson) };
  });
  const insertRun =
    vi.fn<NonNullable<InMemoryAiPortStoreOptions["onInsertRun"]>>();
  const store = createInMemoryAiPortStore({
    onFindCache: findCache,
    onSaveCache: saveCache,
    onInsertRun: insertRun,
  });
  const aiPort = createAiPort({
    adapter,
    store,
    config: {
      aiEnabled: true,
      monthlyBudgetMicroEur: 100,
      budgetWarningRatio: 0.8,
    },
  });
  const outcome = await computeDestinationAnalysis({ ...input, aiPort });
  expect(adapter.callCount).toBe(cached ? 0 : 1);
  expect(findCache).toHaveBeenCalledTimes(1);
  return { outcome, store: { findCache, saveCache, insertRun } };
}

function ruleVerdicts(expected: Verdicts) {
  return Object.entries(expected).map(([type, verdict]) => {
    const rule = fixtureValue(
      scenario.rules.find((candidate) => candidate.type === type),
    );
    return expect.objectContaining({
      type,
      verdict,
      ruleId: rule.id,
      sourceUrl: rule.sourceUrl,
      sourceQuote: rule.sourceQuote,
    });
  });
}

describe.each(["adapter", "seeded cache"])(
  "analysis wording from %s",
  (source) => {
    const cached = source === "seeded cache";

    it.each([
      "La docencia tiene lugar de febrero a junio.",
      "Se imparte íntegramente en polaco.",
      "El destino computa seis unidades académicas.",
    ])(
      "refuses alternative administrative wording before retention (%s)",
      async (text) => {
        const { outcome, store } = await analyze(
          makeInput({
            periodNormalized: "desconocido",
            periodRaw: null,
            languages: [],
            creditsValue: "8",
          }),
          {
            blocks: [proposal(fragment.text, text)],
            doubts: [],
          },
          cached,
        );
        expect(outcome).toMatchObject({
          isPartial: true,
          partialReason: "invalid_output",
        });
        expect(JSON.stringify(outcome)).not.toContain(text);
        expect(store.saveCache).not.toHaveBeenCalled();
      },
    );

    it("keeps a thematic rationale after checking and dropping a redundant exact total", async () => {
      const input = makeInput({ creditsValue: "6" });
      const text = "Ambos temarios estudian las consultas SQL";
      const block = proposal(fragment.text, `${text} en 6,00 ECTS.`);
      const { outcome, store } = await analyze(
        input,
        { blocks: [block], doubts: [] },
        cached,
      );
      expect(outcome).toMatchObject({
        isPartial: false,
        blocks: [
          {
            originCreditsTotal: "6",
            destinationCreditsTotal: "6",
            claims: [{ quotedText: fragment.text, rationale: `${text}.` }],
          },
        ],
      });
      if (cached) expect(store.saveCache).not.toHaveBeenCalled();
      else
        expect(store.saveCache).toHaveBeenCalledExactlyOnceWith(
          expect.any(Object),
          expect.objectContaining({
            blocks: [
              {
                ...block,
                claims: [{ ...block.claims[0], rationale: `${text}.` }],
              },
            ],
          }),
          expect.any(Date),
        );
    });

    it.each([
      [
        "empty topical reference",
        "6",
        "ECTS",
        "Ambas estudian redes en 6 ECTS.",
      ],
      [
        "unsupported second topic",
        "6",
        "ECTS",
        "Ambas estudian SQL y los grafos en 6 ECTS.",
      ],
      [
        "unproven comparison",
        "6",
        "ECTS",
        "Ambas estudian SQL y el total difiere en 6 ECTS.",
      ],
      [
        "unproven clause",
        "6",
        "ECTS",
        "Ambas estudian SQL y la suma baja en 6 ECTS.",
      ],
      [
        "false comparison",
        "6",
        "ECTS",
        "El origen supera al destino en 6 ECTS.",
      ],
      ["negative difference", "6", "ECTS", "La diferencia es de 6 ECTS."],
      [
        "extra comparison",
        "6",
        "ECTS",
        "Ambas estudian redes, pero una aventaja a la otra en 6 ECTS.",
      ],
      [
        "unmarked second clause",
        "6",
        "ECTS",
        "Ambas estudian redes y una aventaja a otra en 6 ECTS.",
      ],
      [
        "qualified claim",
        "6",
        "ECTS",
        "El bloque cubre redes aunque pierde peso en 6 ECTS.",
      ],
      [
        "unqualified difference",
        "6",
        "ECTS",
        "Ambas estudian redes y discrepan en 6 ECTS.",
      ],
      [
        "mixed statements",
        "6",
        "ECTS",
        "Ambas estudian SQL y difieren en 6 ECTS.",
      ],
      [
        "two sentences",
        "6",
        "ECTS",
        "Ambas cubren SQL. El origen supera al destino en 6 ECTS.",
      ],
      ["different total", "8", "ECTS", "Temarios similares en 6 ECTS."],
      ["different origin total", "8", "ECTS", "Temarios similares en 8 ECTS."],
      ["different units", "6", "hp", "Temarios similares en 6 ECTS."],
      [
        "true coverage but wrong total",
        "8",
        "ECTS",
        "Ambas estudian SQL en 6 ECTS.",
      ],
      [
        "true coverage but wrong units",
        "6",
        "hp",
        "Ambas estudian SQL en 6 ECTS.",
      ],
      [
        "rounding",
        "6",
        "ECTS",
        "Ambas estudian SQL en 6.000000000000000001 ECTS.",
      ],
      [
        "precision loss",
        "6",
        "ECTS",
        "Temarios similares en 6.000000000000000001 ECTS.",
      ],
      ["extra statement", "6", "ECTS", "Primer semestre en 6 ECTS."],
      ["no topic", "6", "ECTS", "6 ECTS."],
    ])(
      "refuses a credit suffix with %s",
      async (_label, creditsValue, creditsSystem, text) => {
        const input = makeInput({ creditsValue, creditsSystem });
        const block = proposal(fragment.text, text);
        const { outcome, store } = await analyze(
          input,
          { blocks: [block], doubts: [] },
          cached,
        );
        expect(outcome).toMatchObject({
          isPartial: true,
          partialReason: "invalid_output",
        });
        expect(store.saveCache).not.toHaveBeenCalled();
      },
    );

    it.each(["Ambas estudian SQL en 6 ECTS.", "Ambas estudian SQL."])(
      "degrades without rounding or throwing for an unrepresentable block (%s)",
      async (text) => {
        const input = makeInput({ creditsValue: "6.0000000000000000001" });
        const { outcome, store } = await analyze(
          input,
          {
            blocks: [proposal(fragment.text, text)],
            doubts: [],
          },
          cached,
        );
        expect(outcome).toMatchObject({
          isPartial: true,
          partialReason: "invalid_output",
          blocks: [],
          doubts: expect.arrayContaining([
            expect.objectContaining({ code: "unsupported_credit_precision" }),
          ]),
        });
        expect(store.saveCache).not.toHaveBeenCalled();
        expect(store.insertRun).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ status: "failed", cacheHit: cached }),
        );
      },
    );

    it("keeps an exact alternative in partial mode after an unsupported proposal", async () => {
      const input = makeInput({ creditsValue: "6" });
      const alternative = {
        ...fixtureValue(scenario.destinationEditions[1]),
        creditsValue: "6.0000000000000000001",
      };
      input.destinationEditions = [destination, alternative];
      const { outcome, store } = await analyze(
        input,
        {
          blocks: [
            {
              ...proposal(fragment.text, "Ambas estudian SQL en 6 ECTS."),
              destinationCourseEditionIds: [alternative.editionId],
            },
          ],
          doubts: [],
        },
        cached,
      );
      expect(outcome).toMatchObject({
        isPartial: true,
        partialReason: "invalid_output",
        blocks: [
          {
            destinationCourseEditionIds: [destination.editionId],
            destinationCreditsTotal: "6",
            status: "sin_evaluar",
          },
        ],
      });
      expect(store.saveCache).not.toHaveBeenCalled();
    });

    it.each(["missing", "already_used"])(
      "does not validate credit totals on a proposal with %s origin",
      async (mode) => {
        const input = makeInput({ creditsValue: "6" });
        const unsupported = {
          ...fixtureValue(scenario.destinationEditions[1]),
          creditsValue: "6.0000000000000000001",
        };
        input.destinationEditions = [destination, unsupported];
        const good = proposal(fragment.text, "Ambas estudian SQL.");
        const { outcome } = await analyze(
          input,
          {
            blocks: [
              good,
              {
                ...good,
                originCourseEditionIds: [
                  mode === "missing"
                    ? "99999999-1111-4111-8111-999999999999"
                    : origin.editionId,
                ],
                destinationCourseEditionIds: [unsupported.editionId],
              },
            ],
            doubts: [],
          },
          cached,
        );
        expect(outcome).toMatchObject({
          isPartial: false,
          blocks: [
            {
              destinationCourseEditionIds: [destination.editionId],
              destinationCreditsTotal: "6",
              status: "recomendada",
            },
          ],
        });
        expect(outcome.doubts.map(({ code }) => code)).not.toContain(
          "unsupported_credit_precision",
        );
      },
    );

    it("anchors both topical phrases in the actual members before dropping the exact suffix", async () => {
      const input = makeInput({ title: "Índices y SQL" });
      const block = proposal(
        fragment.text,
        "Ambas estudian las consultas SQL y los índices en 6 ECTS.",
      );
      const { outcome } = await analyze(
        input,
        { blocks: [block], doubts: [] },
        cached,
      );
      expect(outcome).toMatchObject({
        isPartial: false,
        blocks: [
          {
            claims: [
              {
                rationale: "Ambas estudian las consultas SQL y los índices.",
                quotedText: fragment.text,
              },
            ],
          },
        ],
      });
    });

    it("cannot support a second topic with an unrelated candidate", async () => {
      const input = makeInput({});
      input.destinationEditions = [
        destination,
        {
          ...fixtureValue(scenario.destinationEditions[1]),
          title: "Topología de redes",
        },
      ];
      const block = proposal(
        fragment.text,
        "Ambas estudian SQL y la topología de redes en 6 ECTS.",
      );
      const { outcome, store } = await analyze(
        input,
        { blocks: [block], doubts: [] },
        cached,
      );
      expect(outcome).toMatchObject({
        isPartial: true,
        partialReason: "invalid_output",
      });
      expect(store.saveCache).not.toHaveBeenCalled();
    });

    describe.each(ruleCases)("$dimension rule", (testCase) => {
      it.each(["rationale", "blockDoubt", "analysisDoubt"] as const)(
        "rejects an unsupported assertion in %s",
        async (field) => {
          const input = makeInput(testCase.edition);
          const text = testCase[field];
          const block = proposal(
            fragment.text,
            field === "rationale"
              ? text
              : "Ambos temarios estudian las consultas SQL.",
          );
          const doubt = {
            code: "model_follow_up",
            message: text,
            sourceUrl: fragment.sourceUrl,
          };
          const { outcome, store } = await analyze(
            input,
            {
              blocks: [
                { ...block, doubts: field === "blockDoubt" ? [doubt] : [] },
              ],
              doubts: field === "analysisDoubt" ? [doubt] : [],
            },
            cached,
          );

          const expected = ruleVerdicts({
            period: "cumple",
            language: "cumple",
            block_credits: "cumple",
            [testCase.dimension]: testCase.verdict,
          });
          expect.soft(outcome).toMatchObject({
            isPartial: true,
            partialReason: "invalid_output",
            llmModelVersion: null,
            promptVersion: null,
          });
          expect.soft(outcome.blocks).toMatchObject([
            {
              originCourseEditionIds: [origin.editionId],
              destinationCourseEditionIds: [destination.editionId],
              status: "sin_evaluar",
              claims: [],
              originCreditsTotal: "6",
              destinationCreditsTotal:
                testCase.dimension === "block_credits" ? "8" : "6",
              creditsSystem: "ECTS",
            },
          ]);
          expect
            .soft(outcome.blocks[0]?.ruleVerdicts)
            .toEqual(expect.arrayContaining(expected));
          expect
            .soft(outcome.blocks[0]?.ruleVerdicts)
            .toHaveLength(expected.length);
          expect.soft(JSON.stringify(outcome)).not.toContain(text);
          expect.soft(JSON.stringify(outcome)).not.toContain(doubt.code);
          expect.soft(store.saveCache).not.toHaveBeenCalled();
          expect
            .soft(store.insertRun)
            .toHaveBeenCalledExactlyOnceWith(
              expect.objectContaining({ status: "failed", cacheHit: cached }),
            );
        },
      );
    });

    it.each(thematicCases)(
      "keeps thematic wording about $title",
      async (topic) => {
        const thematicContent = {
          title: topic.title,
          contents: topic.quote,
          learningOutcomes: null,
        };
        const input = makeInput({
          ...thematicContent,
          periodNormalized: "desconocido",
          periodRaw: null,
          languages: [],
          creditsValue: "8",
        });
        input.originEditions = [{ ...origin, ...thematicContent }];
        input.fragments = [{ ...fragment, text: topic.quote }];
        const block = proposal(topic.quote, topic.rationale);
        const output = { blocks: [block], doubts: [] };
        const { outcome, store } = await analyze(input, output, cached);

        expect(outcome).toMatchObject({
          isPartial: false,
          partialReason: null,
          blocks: [
            {
              status: "condicional",
              claims: [{ ...block.claims[0], sourceUrl: fragment.sourceUrl }],
              ruleVerdicts: expect.arrayContaining(
                ruleVerdicts({
                  period: "no_se_puede_comprobar",
                  language: "no_se_puede_comprobar",
                  block_credits: "no_cumple",
                }),
              ),
            },
          ],
        });
        expect(store.insertRun).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ status: "succeeded", cacheHit: cached }),
        );
        if (cached) {
          expect(store.saveCache).not.toHaveBeenCalled();
        } else {
          expect(store.saveCache).toHaveBeenCalledExactlyOnceWith(
            expect.any(Object),
            output,
            expect.any(Date),
          );
        }
      },
    );
  },
);
