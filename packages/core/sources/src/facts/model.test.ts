import { describe, expect, it } from "vitest";
import { base, DATASET, fact, plainFact, quote, TODAY } from "./fixture.ts";
import { type Fact, factBaseProblems, parseFact } from "./model.ts";

const problems = (input: unknown, scope = "city:alfa", datasets = {}) => {
  const parsed = parseFact(input, scope, datasets, TODAY);
  return "problems" in parsed ? parsed.problems.join(" | ") : "";
};
const quoted = (patch: Parameters<typeof quote>[0]) =>
  fact({ evidence: [quote(patch)] });
const record = { kind: "record", dataset: "normals", locator: "row 7" };

describe("a fact", () => {
  it("enters with its quote, its dates and its scope", () => {
    expect(problems(fact())).toBe("");
  });

  it.each<[string, unknown, string]>([
    ["no proof", fact({ evidence: [] }), "no tiene ninguna prueba"],
    ["an empty quote", quoted({ quote: " " }), "está vacío"],
    ["no reading day", quoted({ checkedOn: "" }), "no es una fecha"],
    ["a day that does not exist", quoted({ checkedOn: "2027-02-30" }), "fecha"],
    ["a future reading", quoted({ checkedOn: "2027-02-01" }), "es futura"],
    ["an expired proof", quoted({ reviewBy: "2027-01-09" }), "está caducado"],
    ["an endless validity", quoted({ reviewBy: "2031-01-01" }), "400 días"],
    ["a plain http page", quoted({ url: "http://uni.test/" }), "https"],
    [
      "a competitor",
      quoted({ url: "https://www.erappmus.com/x" }),
      "no usamos como fuente",
    ],
    ["a copied page", quoted({ quote: "palabra ".repeat(80) }), "450"],
    ["a long text", fact({ text: { es: "palabra ".repeat(50) } }), "300"],
    [
      "an address in the quote",
      quoted({ quote: "400 EUR. Ask ana.perez@uni.test" }),
      "lleva un correo",
    ],
    [
      "a telephone in the text",
      fact({ text: { es: "Son 400 €.", en: "Call +34 612 345 678" } }),
      "lleva un teléfono",
    ],
    ["an unknown field", { ...fact(), invented: 1 }, "invented"],
    [
      "a figure that its proof does not give",
      fact({ value: { min: 400, max: 450, currency: "EUR", per: "month" } }),
      "450 no aparece",
    ],
    [
      "countries where they mean nothing",
      fact({ countries: ["XA"] }),
      "distinguen países",
    ],
  ])("is refused with %s", (_, input, reason) => {
    expect(problems(input)).toContain(reason);
  });

  it("may be written in any language but has to be in one", () => {
    expect(problems(fact({ text: { pt: "Um quarto custa 400 €." } }))).toBe("");
    expect(problems(fact({ text: {} }))).toContain("está vacío");
  });

  it("says who it is for when it depends on the origin", () => {
    expect(problems(fact(), "origin:XH")).toContain("para quién");
    const own = fact({ audienceNote: { pt: "Estudantes do país" } });
    expect(problems(own, "origin:XH")).toBe("");
    expect(problems(own, "origin:home.test")).toBe("");
  });

  it.each([
    ["1.200 € al mes", 1200],
    ["1 200,50 EUR", 1200.5],
    ["1,200.50 EUR", 1200.5],
    ["CHF 1'200", 1200],
    ["12.5 EUR", 12.5],
  ])("reads the figure of «%s»", (words, min) => {
    expect(
      problems(
        fact({
          value: { min, max: null, currency: "EUR", per: "month" },
          evidence: [quote({ quote: words })],
        }),
      ),
    ).toBe("");
  });

  it("refuses a scope that does not exist", () => {
    expect(
      factBaseProblems(
        { ...base({}), files: [{ scope: "", facts: [], unchecked: [] }] },
        TODAY,
      ).join(),
    ).toContain("ámbito");
    expect(factBaseProblems(base({ "city:nada": [] }), TODAY).join()).toContain(
      "places.json",
    );
  });
});

describe("a record of an open data set", () => {
  const climate = plainFact({
    question: "climate",
    text: { es: "En enero hace 2 grados de media." },
    value: { min: 2, max: 2, currency: null, per: "°C" },
    evidence: [{ ...record, raw: "2.0" } as Fact["evidence"][number]],
  });

  it("proves with its cell, its version and its licence", () => {
    expect(problems(climate, "city:alfa", { normals: DATASET })).toBe("");
  });

  it("does not enter without a known data set or without the value", () => {
    expect(problems(climate)).toContain("normals no está en datasets.json");
    const noRaw = { ...climate, evidence: [record] };
    expect(problems(noRaw, "city:alfa", { normals: DATASET })).toContain("raw");
  });

  it("cannot pass for a quote, nor a quote do without its words", () => {
    const mixed = { ...quote(), quote: undefined, locator: "row 7" };
    expect(problems({ ...fact(), evidence: [mixed] })).toContain("quote");
  });

  it("needs the attribution of its licence", () => {
    const { attribution: _, ...bare } = DATASET;
    const wrong = { ...base({}), datasets: { normals: bare as never } };
    expect(factBaseProblems(wrong, TODAY).join()).toContain("attribution");
  });
});

describe("an estimate", () => {
  const estimate = fact({
    question: "food",
    value: { min: 250, max: 300, currency: "EUR", per: "month" },
    estimate: {
      method: { es: "Gasto de otro país por el índice de precios" },
      year: 2026,
    },
  });

  it("gives a figure that its sources do not, because it says how", () => {
    expect(problems(estimate, "country:XA")).toBe("");
  });

  it("only speaks of the cost of a country, with a figure and a source", () => {
    expect(problems(estimate, "city:alfa")).toContain("solo vale para un país");
    const { value: _, ...noFigure } = estimate;
    expect(problems(noFigure, "country:XA")).toContain("necesita su cifra");
    expect(problems({ ...estimate, evidence: [] }, "country:XA")).toContain(
      "ninguna prueba",
    );
    expect(
      problems({ ...estimate, question: "climate" }, "country:XA"),
    ).toContain("solo se estiman costes");
  });
});

describe("the whole set", () => {
  it("refuses a repeated id and a place that hangs from nowhere", () => {
    const facts = base({ "city:alfa": [fact()], "city:beta": [fact()] });
    expect(factBaseProblems(facts, TODAY)).toEqual([
      "city:beta · room: id repetido",
    ]);
    const orphan = base(
      {},
      {
        places: { "city:sola": { name: { es: "Sola" }, parent: "country:XZ" } },
      },
    );
    expect(factBaseProblems(orphan, TODAY).join()).toContain("colgar de");
  });

  it("does not turn red the day a stored fact expires", () => {
    const facts = base({ "city:alfa": [fact()] });
    expect(factBaseProblems(facts, "2028-01-01")).toEqual([]);
  });
});
