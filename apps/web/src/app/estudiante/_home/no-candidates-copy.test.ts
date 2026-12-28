import {
  createAiPort,
  createInMemoryAiPortStore,
  FakeAiAdapter,
} from "@ea/ai-port";
import {
  type AnalysisEditionInput,
  computeDestinationAnalysis,
} from "@ea/engine";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../messages/es.json";

const t = createTranslator({
  locale: "es",
  messages,
  namespace: "StudentHomeHeadline",
});
const title = (notEvaluated: string) =>
  t.markup("parcial", {
    destination: "Dresde",
    notEvaluated,
    total: "30",
    num: (chunks) => chunks,
    dest: (chunks) => chunks,
  });

const sub = (candidates: string) => t("parcialSub", { candidates });

const edition = (id: string, title: string): AnalysisEditionInput => ({
  editionId: id,
  courseId: `course-${id}`,
  institutionId: `institution-${id}`,
  code: id.toUpperCase(),
  title,
  academicYear: "2026-27",
  creditsValue: "6",
  creditsSystem: "ECTS",
  periodRaw: "S1",
  periodNormalized: "S1",
  languages: ["Inglés"],
  contents: "Relational model, SQL, normalization and ACID transactions.",
  learningOutcomes: "Design relational databases.",
  extractionId: `extraction-${id}`,
  fieldFragmentRefs: {},
  sourceUrl: `https://uni.example/${id}`,
});

describe("headline of an analysis without automatic reading", () => {
  it("says there are no candidates instead of candidates for 0 credits", () => {
    expect(title("0")).toBe(
      "No hemos encontrado candidatas en Dresde para tus 30 créditos",
    );
    // Nothing was found, so there is nothing to see nor a rule to quote.
    expect(sub("0")).toBe(
      "No disponemos de una lectura automática válida de las guías, así que puede haber opciones que no hemos visto. Puedes buscar tú una alternativa o mirar otro destino.",
    );
  });

  it("keeps the credits with candidates", () => {
    expect(title("18")).toBe(
      "En Dresde hay candidatas para 18 de 30 créditos, todavía sin evaluar",
    );
    expect(sub("18")).toBe(
      "No disponemos de una lectura automática válida de las guías. Ves las candidatas y las normas que hemos podido comprobar, sin recomendación.",
    );
  });

  it("promises no quote for the candidates of a real partial analysis", async () => {
    const origin = edition("o", "Bases de Datos");
    const outcome = await computeDestinationAnalysis({
      aiPort: createAiPort({
        adapter: new FakeAiAdapter(),
        config: {
          aiEnabled: false,
          monthlyBudgetMicroEur: 0,
          budgetWarningRatio: 0.8,
        },
        store: createInMemoryAiPortStore(),
      }),
      originEditions: [origin],
      destinationEditions: [edition("d", "Database Systems")],
      fragments: [],
      rules: [],
      asOf: "2026-10-01",
      scope: {
        institutionId: origin.institutionId,
        centreId: null,
        degreeId: "degree",
        studyPlanId: null,
      },
      mobilityPeriod: "S1",
      studentLanguages: ["Inglés"],
    });
    expect(outcome.isPartial).toBe(true);
    expect(outcome.blocks).toHaveLength(1);
    expect(outcome.blocks.flatMap((b) => b.claims)).toEqual([]);
    expect(sub(outcome.blocks[0]?.originCreditsTotal ?? "0")).not.toMatch(
      /cita|temario/,
    );
  });
});

// The provider may have answered with something we could not use, so no text
// may say that there was no reading at all.
describe("texts of an analysis without a usable automatic reading", () => {
  it("promise rules with their quote only if there are any", () => {
    for (const text of [
      messages.StudentHomeDestinations.partialNote,
      messages.StudentHomeEvidence.partial,
    ])
      expect(text).toMatch(/si constan?\b.*\bnormas? aplicables?/i);
  });

  it("never say that no reading took place", () => {
    expect(JSON.stringify(messages)).not.toMatch(
      /no hubo lectura|se hizo sin lectura/i,
    );
  });
});
