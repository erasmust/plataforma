import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../../../messages/es.json";
import type { ExplorerRow } from "./explorer";
import { type FitCell, unknownCell } from "./fit";
import {
  countryCode,
  countryPoint,
  mapFrame,
  mapStatus,
  mapView,
  pinLabel,
  STATUS_DOT,
  statusCounts,
} from "./map";

const cell = (over: Partial<FitCell> = {}): FitCell => ({
  ...unknownCell("net"),
  status: "recomendada",
  ...over,
});
const row = (id: string, country: string) =>
  ({ id, name: id, country }) as ExplorerRow;

describe("the map of Destinos (M7-05)", () => {
  it("finds a country by its code or by its Spanish name", () => {
    for (const [text, code] of [
      ["IT", "IT"],
      ["Italia", "IT"],
      ["Chequia", "CZ"],
      ["República Checa", "CZ"],
      ["Países Bajos", "NL"],
      ["Reino Unido", "GB"],
      ["Turquía", "TR"],
      ["españa", "ES"],
    ] as const)
      expect(countryCode(text), text).toBe(code);
    expect(countryCode("Atlántida")).toBeNull();
    expect(countryCode("")).toBeNull();
  });

  it("has a place only for the countries it draws", () => {
    for (const code of ["ES", "PT", "FI", "IS", "TR", "GR"])
      expect(countryPoint(code), code).not.toBeNull();
    expect(countryPoint("JP")).toBeNull();
    expect(countryPoint(null)).toBeNull();
  });

  it("never reads what is unknown as a course that does not fit", () => {
    expect(mapStatus(null)).toBe("sin_analizar");
    for (const status of ["sin_analisis", "fallido"] as const)
      expect(mapStatus(cell({ status }))).toBe("sin_analizar");
    // Analysed or on its way: it is not left to analyse.
    for (const status of ["sin_evaluar", "analizando"] as const)
      expect(mapStatus(cell({ status }))).toBe(status);
    expect(mapStatus(cell({ previous: true }))).toBe("sin_analizar");
    expect(mapStatus(cell({ status: "sin_cubrir" }))).toBe("sin_candidata");
    expect(mapStatus(cell())).toBe("encaja");
    // One of its guides has changed since.
    expect(mapStatus(cell({ needsReview: true }))).toBe("aclarar");
  });

  it("paints a country with its best destination and keeps the others in the list", () => {
    const cells: Record<string, FitCell> = {
      roma: cell({ status: "sin_cubrir" }),
      bolonia: cell(),
      kioto: cell({ status: "condicional" }),
    };
    const map = mapView(
      [
        row("roma", "Italia"),
        row("bolonia", "Italia"),
        row("kioto", "Japón"),
        row("brno", "Chequia"),
      ],
      (id) => cells[id] ?? null,
    );
    expect(
      map.countries.map((c) => [c.code, c.status, c.destinations.length]),
    ).toEqual([
      ["IT", "encaja", 2],
      ["CZ", "sin_analizar", 1],
    ]);
    expect(map.offMap.map((d) => d.row.id)).toEqual(["kioto"]);
    expect(map.destinations).toHaveLength(4);
    expect(map.counts).toEqual({
      encaja: 1,
      aclarar: 1,
      sin_candidata: 1,
      sin_evaluar: 0,
      analizando: 0,
      sin_analizar: 1,
    });
  });

  it("names every state of a country and not only its best one", () => {
    const t = createTranslator({
      locale: "es",
      messages,
      namespace: "StudentMap",
    });
    const label = (...statuses: FitCell["status"][]) => {
      const [country] = mapView(
        statuses.map((_, i) => row(String(i), "Italia")),
        (id) => cell({ status: statuses[Number(id)] }),
      ).countries;
      return country ? pinLabel(statusCounts(country), t) : "";
    };
    expect(label("sin_evaluar", "analizando")).toBe(
      "2 destinos: 1 sin evaluar, 1 analizando",
    );
    expect(
      label("recomendada", "sin_cubrir", "recomendada", "condicional"),
    ).toBe(
      "4 destinos: 2 recomendadas, 1 con algo por aclarar, 1 sin candidata",
    );
    expect(label("recomendada")).toBe("1 destino, recomendada");
    expect(label("sin_evaluar", "sin_evaluar")).toBe("2 destinos, sin evaluar");
  });

  it("tells the states apart with the shared styles only", () => {
    const dots = Object.values(STATUS_DOT);
    expect(new Set(dots).size).toBe(dots.length);
    expect(dots.join(" ")).not.toMatch(/[[\]#]/);
  });

  it("frames what there is without coming too close", () => {
    expect(mapFrame([{ x: 500, y: 400 }])).toEqual({
      cx: 500,
      cy: 400,
      width: 380,
      height: 380,
    });
    expect(mapFrame([]).width).toBeGreaterThan(0);
    expect(
      mapFrame([
        { x: 100, y: 200 },
        { x: 700, y: 600 },
      ]),
    ).toEqual({ cx: 400, cy: 400, width: 780, height: 580 });
  });
});
