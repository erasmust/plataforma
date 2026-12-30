import { describe, expect, it } from "vitest";
import {
  type CountryCostsResearch,
  importCountryCosts,
} from "./country-costs.ts";
import { base, fact, TODAY } from "./fixture.ts";
import { factBaseProblems } from "./model.ts";
import { buildSheet } from "./sheet.ts";

const amounts = {
  alojamiento: 700,
  transporte: 80,
  comida: 300,
  movil_internet: 30,
  ocio: 50,
  otros: 90,
};
const input: CountryCostsResearch = {
  generado: "2027-01-02",
  paises: [
    {
      iso: "XA",
      pais: "País A",
      metodo: "eurostudent",
      mes_eur: amounts,
      total_mes_eur: 1250,
      trabajo_de_campo: "primavera de 2022",
      precios_a_nov_2026: {
        factor: 1.1,
        total_mes_eur: 1375,
        mes_eur: amounts,
      },
    },
  ],
};
const { base: stored, added } = importCountryCosts(input, base({}), TODAY);
const answer = (facts: typeof stored, question: string) =>
  buildSheet(facts, {
    destination: { city: "city:alfa" },
    course: "2026-27",
    semester: "S1",
    today: TODAY,
  })
    .topics.flatMap(({ answers }) => answers)
    .find((item) => item.question === question);

describe("the average cost of a country", () => {
  it("goes to its own file with the licence, the credit and the changes", () => {
    expect(added).toBe(5);
    expect(stored.files).toEqual([]);
    expect(stored.adapted[0]).toMatchObject({
      license: "CC BY-SA 4.0",
      attribution: expect.stringContaining("EUROSTUDENT"),
      changes: { es: expect.stringContaining("redondeamos") },
    });
    expect(factBaseProblems(stored, TODAY)).toEqual([]);
  });

  it("answers food as an estimate, with its credit on the way to the screen", () => {
    const food = answer(stored, "food");
    expect(food?.basis).toBe("estimate");
    expect(food?.warnings).toEqual(["estimate", "outdated", "not_local"]);
    expect(food?.facts[0]?.evidence[0]).toMatchObject({
      dataset: { license: "CC BY-SA 4.0", changes: expect.anything() },
    });
  });

  it("says nothing of rent or transport, and the total is only a contrast", () => {
    expect(answer(stored, "room_rent")).toBeUndefined();
    expect(answer(stored, "transport")).toBeUndefined();
    expect(answer(stored, "living_total")?.basis).toBe("reference");
  });

  it("gives way to a local price", () => {
    const local = { ...fact({ question: "food" }), id: "local" };
    const both = {
      ...stored,
      files: [{ scope: "city:alfa", facts: [local], unchecked: [] }],
    };
    expect(answer(both, "food")).toMatchObject({
      basis: "published",
      facts: [{ id: "local" }],
      others: [{ id: "xa-orientativo-comida" }],
    });
  });

  it("does not add a country that is not in places.json", () => {
    const paises = input.paises.map((item) => ({ ...item, iso: "XZ" }));
    const result = importCountryCosts({ ...input, paises }, base({}), TODAY);
    expect(result.added).toBe(0);
    expect(result.refused).toHaveLength(1);
  });
});
