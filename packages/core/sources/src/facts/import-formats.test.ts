import { describe, expect, it } from "vitest";
import { base, TODAY } from "./fixture.ts";
import { importResearch } from "./import.ts";
import { researchFiles } from "./import-formats.ts";
import type { FactBase } from "./model.ts";

const page = {
  url: "https://www.uni.test/rooms",
  titulo: "Rooms",
  consultado: "2027-01-02",
};
const cost = (patch: Record<string, unknown>) => ({
  partida: "habitacion",
  papel: "principal",
  min: 1200,
  max: 1700,
  moneda: "PLN",
  periodo: "mes",
  ambito: "ciudad",
  lugar: "Habitación individual",
  vigencia: "Curso 2026/27",
  tipo: "orientacion",
  cita: "PLN 1,200–1,700 for a single room",
  ...page,
  ...patch,
});

function load(input: unknown, as: Record<string, string> = {}) {
  const { files, left } = researchFiles(input, base({}), as);
  let stored: FactBase = base({});
  const refused = [];
  for (const file of files) {
    const result = importResearch(file, stored, TODAY);
    stored = result.base;
    refused.push(...result.refused);
  }
  const all = stored.files.flatMap(({ scope, facts }) =>
    facts.map((fact) => ({ scope, ...fact })),
  );
  return { all, left, refused, stored };
}

describe("the research of prices", () => {
  it("puts each price where it holds, with a sentence and its unit", () => {
    const { all, refused } = load({
      ciudades: [
        {
          id: "alfa",
          partidas: [
            cost({}),
            cost({
              partida: "total_mes",
              ambito: "pais",
              min: 1500,
              max: null,
              cita: "expenses can start from around 1,500 PLN",
            }),
            cost({
              partida: "fianza_privado",
              min: 1,
              max: 1,
              moneda: "mensualidades",
              cita: "A deposit equal to one month’s rent is standard",
            }),
          ],
        },
      ],
    });
    expect(refused).toEqual([]);
    expect(all.map(({ scope }) => scope)).toEqual([
      "city:alfa",
      "city:alfa",
      "country:XA",
    ]);
    expect(all[0]).toMatchObject({
      question: "room_rent",
      text: { es: "De 1.200 a 1.700 PLN al mes. Habitación individual." },
      course: "2026-27",
      value: { min: 1200, max: 1700, currency: "PLN", per: "month" },
    });
    expect(all[1]?.value).toMatchObject({ currency: null, per: "rents" });
  });

  it("leaves out the price of another city", () => {
    const { all, left } = load({
      ciudades: [{ id: "alfa", partidas: [cost({ ambito: "otra_ciudad" })] }],
    });
    expect(all).toEqual([]);
    expect(left[0]?.motivo).toContain("otra ciudad");
  });

  it("asks who it speaks of instead of guessing it", () => {
    expect(() =>
      load({ ciudades: [{ id: "gamma", partidas: [cost({})] }] }),
    ).toThrow("--as gamma=");
    // Its page is of a university of Alfa, not of Beta.
    const residence = cost({ partida: "residencia", ambito: "universidad" });
    const { all, left } = load({
      ciudades: [
        { id: "beta", partidas: [residence] },
        {
          id: "alfa",
          partidas: [residence, { ...residence, url: "https://other.test/" }],
        },
      ],
    });
    expect(left).toHaveLength(2);
    expect(left[0]?.motivo).toContain("de qué universidad");
    expect(all.map(({ scope }) => scope)).toEqual(["university:uni.test"]);
  });
});

describe("the research of housing", () => {
  it("keeps every quote of a page, the semester and the gaps", () => {
    const { all, left, refused, stored } = load(
      {
        consultado: "2027-01-02",
        destinos: {
          alfa: {
            residencia: {
              fianza: null,
              plazos: [
                {
                  valor: "Otoño: del 1 de abril al 15 de mayo.",
                  cita: "Autumn semester: 1 April - 15 May",
                  mas_citas: ["The deadline is final for all of you"],
                  curso: "no indica curso",
                  semestre: "otoño 2027",
                  ...page,
                },
              ],
            },
          },
        },
        portales: [{ id: "portal" }],
        sin_comprobar: { alfa: ["Si hay fianza."] },
      },
      { alfa: "university:uni.test" },
    );
    expect(refused).toEqual([]);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      scope: "university:uni.test",
      question: "residence_deadline",
      semester: "S1",
    });
    expect(all[0]?.evidence).toHaveLength(2);
    expect(stored.files[0]?.unchecked[0]?.asked.es).toBe("Si hay fianza.");
    expect(left[0]?.id).toBe("portal");
  });
});
