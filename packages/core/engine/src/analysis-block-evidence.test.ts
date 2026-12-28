import {
  createAiPort,
  createInMemoryAiPortStore,
  FakeAiAdapter,
  type InMemoryAiPortStoreOptions,
} from "@ea/ai-port";
import type { RuleRecord } from "@ea/institutions";
import { describe, expect, it, vi } from "vitest";
import {
  type ComputeDestinationAnalysisInput,
  computeDestinationAnalysis,
} from "./analysis-llm.ts";
import type { AnalysisEditionInput } from "./analysis-types.ts";
import type { LlmAnalysisOutput } from "./analysis-validation.ts";

function fixtureId(number: number): string {
  return `aaaaaaaa-aaaa-4aaa-8aaa-${number.toString(16).padStart(12, "0")}`;
}

const scope = {
  institutionId: fixtureId(900),
  centreId: null,
  degreeId: fixtureId(901),
  studyPlanId: fixtureId(902),
};
const language = "Español";
const periodLabel = "Primer semestre";

function rule(
  type: RuleRecord["type"],
  params: RuleRecord["params"],
  sourceQuote: string,
): RuleRecord {
  return {
    ...scope,
    id: `rule-${type}`,
    previousId: null,
    type,
    params,
    status: "published",
    validFrom: "2026-01-01",
    validUntil: null,
    sourceUrl: `https://rules.example.test/${type}`,
    sourceQuote,
  };
}

const periodRule = rule(
  "period",
  { compatible: { S1: ["S1"] } },
  "El primer semestre admite asignaturas del primer semestre.",
);
const rules = [
  periodRule,
  rule(
    "language",
    { evidence: "declared_or_accredited", match: "any" },
    "Se admite el idioma declarado o acreditado.",
  ),
  rule(
    "block_credits",
    { system: "ECTS", tolerance: "0" },
    "Los créditos ECTS de ambos lados deben sumar lo mismo.",
  ),
];

type Topic = readonly [title: string, contents: string, outcomes?: string];
const circuits = [
  "Circuitos resistivos",
  "Análisis de circuitos en corriente continua.",
  "Calcular corrientes en circuitos resistivos.",
] as const;
const networks = [
  "Redes eléctricas",
  "Resolución de redes por mallas.",
] as const;
const ceramics = ["Cerámica", "Cocción de arcillas."] as const;
const glazes = ["Esmaltado", "Aplicación de esmaltes."] as const;

function edition(
  number: number,
  side: "origin" | "destination",
  [title, contents, learningOutcomes]: Topic,
): AnalysisEditionInput & { contents: string; sourceUrl: string } {
  return {
    editionId: fixtureId(number),
    courseId: fixtureId(number + 100),
    institutionId: side === "origin" ? scope.institutionId : fixtureId(903),
    code: `FIC-${number}`,
    title,
    academicYear: "2026-27",
    creditsValue: "6",
    creditsSystem: "ECTS",
    periodRaw: periodLabel,
    periodNormalized: "S1",
    languages: [language],
    contents,
    learningOutcomes: learningOutcomes ?? null,
    extractionId: fixtureId(number + 200),
    fieldFragmentRefs: {},
    sourceUrl: `https://guides.example.test/${side}/${number}`,
  };
}

function fragment(
  guide: ReturnType<typeof edition>,
  number: number,
  field: keyof AnalysisEditionInput["fieldFragmentRefs"],
  text: string,
) {
  const id = fixtureId(number + 400);
  guide.fieldFragmentRefs[field] = [id];
  return {
    id,
    extractionId: guide.extractionId,
    field,
    text,
    sourceUrl: guide.sourceUrl,
  };
}

function contentFragments(guides: ReturnType<typeof edition>[]) {
  return guides.map((guide, index) =>
    fragment(guide, index, "contents", guide.contents),
  );
}

function proposal(
  origins: AnalysisEditionInput[],
  destinations: AnalysisEditionInput[],
  claims: LlmAnalysisOutput["blocks"][number]["claims"],
): LlmAnalysisOutput["blocks"][number] {
  return {
    originCourseEditionIds: origins.map((guide) => guide.editionId),
    destinationCourseEditionIds: destinations.map((guide) => guide.editionId),
    proposedStatus: claims.length ? "recomendada" : "sin_evaluar",
    claims,
  };
}

type TestInput = Pick<
  ComputeDestinationAnalysisInput,
  "originEditions" | "destinationEditions" | "fragments"
> &
  Partial<Pick<ComputeDestinationAnalysisInput, "rules" | "studentLanguages">>;

async function analyze(
  input: TestInput,
  output: LlmAnalysisOutput,
  cached = false,
  onCache?: (response: unknown) => void,
) {
  const adapter = new FakeAiAdapter({ onGenerateStructured: () => output });
  const insertRun =
    vi.fn<NonNullable<InMemoryAiPortStoreOptions["onInsertRun"]>>();
  const store = createInMemoryAiPortStore({
    // Seed a response cached before block scoping was applied.
    onFindCache: () => (cached ? { responseJson: output } : null),
    onSaveCache: (_key, response) => {
      onCache?.(response);
    },
    onInsertRun: insertRun,
  });
  const aiPort = createAiPort({
    adapter,
    config: {
      aiEnabled: true,
      monthlyBudgetMicroEur: 1_000_000,
      budgetWarningRatio: 0.8,
    },
    store,
  });
  const result = await computeDestinationAnalysis({
    aiPort,
    scope,
    asOf: "2026-10-01",
    mobilityPeriod: "S1",
    studentLanguages: [language],
    rules,
    ...input,
  });
  expect(result).toMatchObject({ isPartial: false, partialReason: null });
  expect(adapter.structuredCalls).toHaveLength(cached ? 0 : 1);
  expect(insertRun).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ cacheHit: cached, status: "succeeded" }),
  );
  return result;
}

describe("academic evidence in a block", () => {
  it.each([
    { quote: ".", rationale: "Una coincidencia.", cached: false },
    { quote: "…", rationale: "Una coincidencia.", cached: true },
    { quote: "\u200b", rationale: "Una coincidencia.", cached: false },
    { quote: "\u3164", rationale: "Una coincidencia.", cached: true },
    { quote: "2026", rationale: "Una coincidencia.", cached: true },
    { quote: "Circuitos", rationale: "—", cached: true },
    { quote: "Circuitos", rationale: "\u2060", cached: false },
  ])(
    "abstains when $quote or its rationale $rationale lacks any text (cache $cached)",
    async ({ quote, rationale, cached }) => {
      const originEditions = [edition(1, "origin", ceramics)];
      const destination = edition(2, "destination", [
        "Circuitos",
        "Circuitos… 2026\u200b\u3164.",
      ]);
      const destinationEditions = [destination];
      const evidence = fragment(
        destination,
        10,
        "contents",
        destination.contents,
      );
      const fragments = [...contentFragments(originEditions), evidence];
      const block = proposal(originEditions, destinationEditions, [
        { fragmentId: evidence.id, quotedText: quote, rationale },
      ]);
      const result = await analyze(
        {
          originEditions,
          destinationEditions,
          fragments,
          studentLanguages: cached ? [] : [language],
        },
        { blocks: [block], doubts: [] },
        cached,
      );
      expect(result.blocks).toMatchObject([
        { status: "sin_evaluar", claims: [] },
      ]);
      expect(result.discardedClaims).toMatchObject([
        { reason: quote === "Circuitos" ? "empty_rationale" : "empty_quote" },
      ]);
    },
  );

  it.each(["R", "电路", "π", "Álgebra", "Сети"])(
    "accepts literal academic text in different scripts without a length cutoff (%s)",
    async (topic) => {
      const originEditions = [edition(1, "origin", [topic, topic])];
      const destination = edition(2, "destination", [topic, topic]);
      const destinationEditions = [destination];
      const evidence = fragment(destination, 10, "contents", topic);
      const fragments = [...contentFragments(originEditions), evidence];
      const claim = {
        fragmentId: evidence.id,
        quotedText: topic,
        rationale: "同一主题",
      };
      const result = await analyze(
        { originEditions, destinationEditions, fragments },
        {
          blocks: [proposal(originEditions, destinationEditions, [claim])],
          doubts: [],
        },
      );
      expect(result.blocks).toMatchObject([
        { status: "recomendada", claims: [claim] },
      ]);
    },
  );

  const fields = ["period", "languages", "credits", "code", "title"] as const;
  const cases = fields.flatMap((field) => [
    { field, languageVerdict: "cumple", studentLanguages: [language] },
    { field, languageVerdict: "no_se_puede_comprobar", studentLanguages: [] },
  ]);

  it.each(cases)(
    "abstains with only a $field quote (language: $languageVerdict)",
    async ({ field, studentLanguages, languageVerdict }) => {
      const originEditions = [edition(1, "origin", ceramics)];
      const destination = edition(2, "destination", circuits);
      const destinationEditions = [destination];
      const literal = {
        period: periodLabel,
        languages: language,
        credits: "6 ECTS",
        code: destination.code,
        title: destination.title,
      }[field];
      const evidence = fragment(destination, 10, field, literal);
      const block = proposal(originEditions, destinationEditions, [
        {
          fragmentId: evidence.id,
          quotedText: evidence.text,
          rationale: "Ambos temarios cubren los mismos métodos de medición.",
        },
      ]);
      const fragments = [
        ...contentFragments([...originEditions, destination]),
        evidence,
      ];

      const result = await analyze(
        { originEditions, destinationEditions, fragments, studentLanguages },
        { blocks: [block], doubts: [] },
      );

      expect(result.blocks).toMatchObject([
        {
          originCourseEditionIds: block.originCourseEditionIds,
          destinationCourseEditionIds: block.destinationCourseEditionIds,
          ruleVerdicts: expect.arrayContaining([
            expect.objectContaining({
              type: "language",
              verdict: languageVerdict,
            }),
            expect.objectContaining({ type: "period", verdict: "cumple" }),
            expect.objectContaining({
              type: "block_credits",
              verdict: "cumple",
            }),
          ]),
        },
      ]);
      expect(result.blocks[0]?.status).toBe("sin_evaluar");
      expect(result.blocks[0]?.claims).toEqual([]);
      expect(result.discardedClaims).toMatchObject([
        { fragmentId: evidence.id, reason: "non_thematic_fragment" },
      ]);
    },
  );

  it.each(["contents", "learningOutcomes"] as const)(
    "recommends a 2:2 block with one literal %s quote",
    async (field) => {
      const originEditions = [
        edition(1, "origin", circuits),
        edition(2, "origin", networks),
      ];
      const destination = edition(3, "destination", circuits);
      const workshop = edition(4, "destination", networks);
      const destinationEditions = [destination, workshop];
      const contents = fragment(
        destination,
        10,
        "contents",
        destination.contents,
      );
      const outcomes = fragment(
        destination,
        11,
        "learningOutcomes",
        circuits[2],
      );
      const evidence = field === "contents" ? contents : outcomes;
      const fragments = [
        ...contentFragments([...originEditions, workshop]),
        contents,
        outcomes,
      ];
      const claim = {
        fragmentId: evidence.id,
        quotedText: evidence.text,
        rationale:
          "Las guías coinciden en el análisis de circuitos resistivos.",
      };
      const block = proposal(originEditions, destinationEditions, [claim]);
      const result = await analyze(
        { originEditions, destinationEditions, fragments },
        { blocks: [block], doubts: [] },
      );

      expect(result.blocks).toMatchObject([
        {
          originCourseEditionIds: block.originCourseEditionIds,
          destinationCourseEditionIds: block.destinationCourseEditionIds,
          status: "recomendada",
          claims: [{ ...claim, sourceUrl: evidence.sourceUrl }],
        },
      ]);
    },
  );
});

function doubt(code: string, message: string, sourceUrl: string) {
  return { code, message, sourceUrl };
}

describe("doubt source scope", () => {
  it("keeps a proposal rule at analysis level and drops rule links from discarded blocks", async () => {
    const source = edition(1, "origin", networks);
    const target = edition(2, "destination", networks);
    const load = rule(
      "minimum_load",
      { mode: "credits", system: "ECTS", minimum: "6" },
      "La propuesta debe alcanzar seis créditos.",
    );
    const input = {
      originEditions: [source],
      destinationEditions: [target],
      fragments: contentFragments([source, target]),
      rules: [...rules, load],
    };
    const doubts = [
      doubt("load", "Consultar la carga de la propuesta.", load.sourceUrl),
      doubt("period", "Consultar el periodo.", periodRule.sourceUrl),
    ];
    const block = { ...proposal([source], [target], []), doubts };
    const output = { blocks: [block, block], doubts };
    const save = vi.fn();
    const fresh = await analyze(input, output, false, save);
    const cached = await analyze(input, output, true, save);
    const blockLinks = [
      { code: "load", sourceUrl: null },
      { code: "period", sourceUrl: periodRule.sourceUrl },
    ];
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      blocks: [
        { doubts: blockLinks },
        { doubts: blockLinks.map((item) => ({ ...item, sourceUrl: null })) },
      ],
      doubts,
    });
    for (const result of [fresh, cached]) {
      expect(result.blocks).toMatchObject([{ doubts: blockLinks }]);
      expect(result.doubts).toEqual(
        expect.arrayContaining(
          doubts.map((item) => ({
            ...item,
            blockIndex: null,
          })),
        ),
      );
    }
  });

  it("uses only surviving editions before saving the response and after a cache hit", async () => {
    const first = edition(1, "origin", circuits);
    const second = edition(2, "origin", ceramics);
    const used = edition(3, "destination", networks);
    const kept = edition(4, "destination", glazes);
    const invalid = edition(5, "origin", glazes);
    const input = {
      originEditions: [first, second],
      destinationEditions: [used, kept],
      fragments: contentFragments([first, second, used, kept]),
    };
    const retainedFragment = input.fragments.at(-1);
    if (!retainedFragment) throw new Error("Missing fragment");
    retainedFragment.sourceUrl = "https://guides.example.test/part";
    const doubts = [
      doubt("used", "Comprobar el origen.", first.sourceUrl),
      doubt("foreign", "Comprobar la otra guía.", used.sourceUrl),
      doubt("retained", "Comprobar la referencia.", retainedFragment.sourceUrl),
    ];
    const repeated = proposal([first, second], [used, kept], []);
    repeated.destinationCourseEditionIds[0] = used.editionId.toUpperCase();
    const output = {
      blocks: [
        proposal([first], [used], []),
        { ...proposal([invalid], [kept], []), doubts },
        { ...repeated, doubts },
      ],
      doubts,
    };
    const save = vi.fn();
    const fresh = await analyze(input, output, false, save);
    const expected = [
      { code: "used", sourceUrl: null },
      { code: "foreign", sourceUrl: null },
      { code: "retained", sourceUrl: retainedFragment.sourceUrl },
    ];
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      blocks: [
        {},
        { doubts: expected.map((d) => ({ ...d, sourceUrl: null })) },
        { doubts: expected },
      ],
      doubts,
    });
    const cached = await analyze(input, output, true, save);
    expect(save).toHaveBeenCalledTimes(1);
    for (const result of [fresh, cached]) {
      expect(result.blocks).toMatchObject([
        { originCourseEditionIds: [first.editionId] },
        {
          originCourseEditionIds: [second.editionId],
          destinationCourseEditionIds: [kept.editionId],
          doubts: [
            { code: "block_composition_changed", sourceUrl: null },
            ...expected,
          ],
        },
      ]);
    }
  });

  it.each([
    { label: "fresh response", cached: false },
    { label: "cached response", cached: true },
  ])(
    "keeps block and analysis links in scope for a $label",
    async ({ cached }) => {
      const origin = edition(1, "origin", ceramics);
      const destination = edition(2, "destination", ceramics);
      const otherOrigin = edition(3, "origin", circuits);
      const otherDestination = edition(4, "destination", circuits);
      const candidate = edition(5, "destination", glazes);
      const otherPlanRule = {
        ...periodRule,
        id: "rule-other-plan",
        studyPlanId: fixtureId(904),
        sourceUrl: "https://rules.example.test/other-plan",
      };
      const blockSources = [
        doubt("own_origin", "Consultar la guía de origen.", origin.sourceUrl),
        doubt(
          "own_destination",
          "Consultar la guía de destino.",
          destination.sourceUrl,
        ),
        doubt(
          "applicable_rule",
          "Consultar la norma de periodo.",
          periodRule.sourceUrl,
        ),
      ];
      const otherGuides = [
        doubt(
          "other_origin",
          "Consultar la otra guía de origen.",
          otherOrigin.sourceUrl,
        ),
        doubt(
          "other_block",
          "Consultar el temario de circuitos.",
          otherDestination.sourceUrl,
        ),
        doubt(
          "other_candidate",
          "Consultar la guía de esmaltado.",
          candidate.sourceUrl,
        ),
      ];
      const unrelated = [
        doubt(
          "other_plan",
          "Consultar el ámbito de la norma.",
          otherPlanRule.sourceUrl,
        ),
        doubt(
          "unknown_link",
          "Comprobar el enlace pendiente.",
          "https://guides.example.test/unknown",
        ),
      ];
      const doubts = [...blockSources, ...otherGuides, ...unrelated];
      const first = { ...proposal([origin], [destination], []), doubts };
      const second = proposal([otherOrigin], [otherDestination], []);
      const originEditions = [origin, otherOrigin];
      const destinationEditions = [destination, otherDestination, candidate];
      const fragments = contentFragments([
        ...originEditions,
        ...destinationEditions,
      ]);

      const result = await analyze(
        {
          originEditions,
          destinationEditions,
          fragments,
          rules: [...rules, otherPlanRule],
        },
        { blocks: [first, second], doubts },
        cached,
      );

      expect(result.blocks).toMatchObject(
        [first, second].map((block) => ({
          originCourseEditionIds: block.originCourseEditionIds,
          destinationCourseEditionIds: block.destinationCourseEditionIds,
        })),
      );
      const unrelatedWithoutLinks = unrelated.map((item) => ({
        ...item,
        sourceUrl: null,
      }));
      const modelDoubts = result.doubts.filter((item) =>
        doubts.some(({ code }) => code === item.code),
      );
      expect(modelDoubts).toEqual(
        [...blockSources, ...otherGuides, ...unrelatedWithoutLinks].map(
          (item) => ({
            ...item,
            blockIndex: null,
          }),
        ),
      );
      expect(result.blocks[0]?.doubts).toEqual(
        expect.arrayContaining(
          [...blockSources, ...unrelatedWithoutLinks].map((item) => ({
            ...item,
            blockIndex: 0,
          })),
        ),
      );
      const crossBlockDoubts = result.blocks[0]?.doubts.filter((item) =>
        otherGuides.some(({ code }) => code === item.code),
      );
      expect(crossBlockDoubts).toEqual(
        otherGuides.map((item) => ({
          ...item,
          blockIndex: 0,
          sourceUrl: null,
        })),
      );
    },
  );
});
