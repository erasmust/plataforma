import { describe, expect, it } from "vitest";
import { base, DATASET, fact, plainFact, quote, TODAY } from "./fixture.ts";
import {
  type Fact,
  factBaseProblems,
  factFileSchema,
  gapProblems,
  parseFact,
} from "./model.ts";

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
      "a site that we only link to",
      quoted({ url: "https://www.wu.ac.at/en/costs" }),
      "no usamos como fuente",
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
          text: { es: `Cuesta ${words}.` },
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
    text: { es: "Comer cuesta de 250 a 300 € al mes." },
    value: { min: 250, max: 300, currency: "EUR", per: "month" },
    estimate: {
      method: { es: "Gasto de otro país por el índice de precios" },
      year: 2026,
    },
  });

  it("gives a figure that its sources do not, because it says how", () => {
    expect(problems(estimate, "country:XA")).toBe("");
  });

  it("does not keep the sentence of a figure that has changed", () => {
    const value = { min: 260, max: 300, currency: "EUR", per: "month" };
    expect(problems({ ...estimate, value }, "country:XA")).toContain(
      "el texto no dice la cifra 260",
    );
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
    ).toContain("no admite una estimación");
  });

  it("is never made for a rent or for transport", () => {
    for (const question of ["room_rent", "residence_rent", "transport"])
      expect(problems({ ...estimate, question }, "country:XA")).toContain(
        "no admite una estimación",
      );
  });
});

describe("a price shared out by month", () => {
  const conversion = {
    min: 2000,
    max: null,
    per: "term",
    divisor: 6,
    assumption: { es: "Suponemos seis meses" },
  };
  const shared = fact({
    text: { es: "Comer cuesta 333 € al mes." },
    value: { min: 333, max: null, currency: "EUR", per: "month" },
    conversion,
    evidence: [quote({ quote: "Food: € 2,000 per semester" })],
  });

  it("proves the published amount and says the assumption", () => {
    expect(problems(shared)).toBe("");
    const { assumption: _, ...silent } = conversion;
    expect(problems({ ...shared, conversion: silent })).toContain("assumption");
  });

  it("has to come out of the published one", () => {
    expect(
      problems({ ...shared, conversion: { ...conversion, divisor: 5 } }),
    ).toContain("no sale de repartir");
  });
});

describe("the amount of a grant", () => {
  it("says its course and how sure it is", () => {
    const grant = fact({
      question: "grant_amount",
      audienceNote: { es: "Con plaza" },
    });
    expect(problems(grant, "origin:XH")).toContain("dice su curso");
    const whole = { ...grant, course: "2026-27", certainty: "announced" };
    expect(problems(whole, "origin:XH")).toBe("");
  });
});

describe("a document of the grants register", () => {
  const at = (path: string) =>
    problems(quoted({ url: `https://www.infosubvenciones.es/${path}` }));

  it("is a source only when it is one of the rules already read", () => {
    expect(at("documentos?idDocumento=1564671")).toBe("");
    for (const path of [
      "documentos?idDocumento=1",
      "documentos?idDocumento=1564671&idDocumento=1",
      "documentos?iddocumento=1",
      "convocatoria/1",
    ])
      expect(at(path)).toContain("nunca resoluciones ni anexos");
  });
});

describe("an address that announces a list of people", () => {
  it("is neither a source nor a link", () => {
    for (const path of [
      "doc/resolucion-ayudas.pdf",
      "doc/resoluci%C3%B3n.pdf",
      "adjudicados-26-27",
      "bandi/graduatorie",
      "download?file=listado.pdf",
    ]) {
      const url = `https://www.example.edu/${path}`;
      expect(problems(quoted({ url }))).toContain("lista de personas");
      const gap = {
        question: "food",
        asked: { es: "¿Cuánto?" },
        lookedAt: { es: "example.edu" },
        blockedUrl: url,
      };
      const file = { scope: "city:alfa", facts: [], unchecked: [gap] };
      expect(factFileSchema.safeParse(file).error?.message).toContain(
        "lista de personas",
      );
    }
    expect(problems(quoted({ url: "https://www.example.edu/bases.pdf" }))).toBe(
      "",
    );
  });
});

describe("personal data", () => {
  const mail = "ana.perez@uni.test";
  const phone = "+34 612 345 678";
  const estimate = { method: { es: "Media" }, year: 2026 };
  const conversion = { min: 400, max: 400, per: "term", divisor: 1 };

  it.each<[string, (words: string) => Fact]>([
    ["the subject", (es) => fact({ about: { es } })],
    ["the notes", (es) => fact({ notes: { es } })],
    ["who it is for", (es) => fact({ audienceNote: { es } })],
    ["the method", (es) => fact({ estimate: { ...estimate, method: { es } } })],
    [
      "the assumption",
      (es) => fact({ conversion: { ...conversion, assumption: { es } } }),
    ],
    ["the title", (title) => quoted({ title })],
    ["the address", (words) => quoted({ url: `https://uni.test/?q=${words}` })],
    [
      "an encoded address",
      (words) =>
        quoted({ url: `https://uni.test/?q=${encodeURIComponent(words)}` }),
    ],
  ])("is refused in %s", (_, write) => {
    expect(problems(write(mail))).toContain("lleva un correo");
    expect(problems(write(phone))).toContain("lleva un teléfono");
  });

  it.each(["asked", "lookedAt", "blockedUrl"])(
    "is refused in the «%s» of a gap",
    (field) => {
      for (const [words, reason] of [
        [mail, "lleva un correo"],
        [phone, "lleva un teléfono"],
      ] as const) {
        const gap = {
          question: "food" as const,
          asked: { es: "¿Cuánto?" },
          lookedAt: { es: "uni.test" },
          [field]:
            field === "blockedUrl"
              ? `https://uni.test/?q=${encodeURIComponent(words)}`
              : { es: words },
        };
        expect(gapProblems(gap).join()).toContain(reason);
        const stored = base({});
        stored.files.push({ scope: "city:alfa", facts: [], unchecked: [gap] });
        expect(factBaseProblems(stored, TODAY).join()).toContain(reason);
      }
    },
  );

  it("is not seen in the long number of a page", () => {
    const url = "https://uni.test/doc/1607048786618/guide.pdf";
    expect(problems(quoted({ url }))).toBe("");
  });
});

describe("the whole set", () => {
  it("keeps what comes from a share-alike source in its own file", () => {
    const record = {
      kind: "record" as const,
      dataset: "survey",
      locator: "1",
      raw: "400",
    };
    const files = [
      {
        scope: "city:alfa",
        facts: [fact({ evidence: [record] })],
        unchecked: [],
      },
    ];
    for (const license of ["CC BY-SA 4.0", "ODbL 1.0"]) {
      const datasets = { survey: { ...DATASET, license } };
      const loose = base({}, { datasets, files });
      expect(factBaseProblems(loose, TODAY).join()).toContain(license);
      const apart = {
        license,
        licenseUrl: DATASET.licenseUrl,
        attribution: DATASET.attribution,
        changes: { es: "Redondeado" },
        files,
      };
      expect(
        factBaseProblems(base({}, { datasets, adapted: [apart] }), TODAY),
      ).toEqual([]);
    }
  });

  it("refuses to disagree with what does not answer the same", () => {
    const facts = base({ "city:alfa": [fact({ disagreesWith: ["nadie"] })] });
    expect(factBaseProblems(facts, TODAY).join()).toContain("discrepa");
  });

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
