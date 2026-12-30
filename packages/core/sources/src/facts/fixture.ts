import type { Fact, FactBase, Quote } from "./model.ts";

/** Invented places and figures: no test here speaks of a real institution. */
export const TODAY = "2027-01-10";

export const quote = (patch: Partial<Quote> = {}): Quote => ({
  kind: "quote",
  quote: "A room costs 400 EUR per month",
  lang: "en",
  url: "https://www.uni.test/rooms",
  title: "Rooms",
  checkedOn: "2027-01-02",
  reviewBy: "2027-08-31",
  ...patch,
});

export const fact = (patch: Partial<Fact> = {}): Fact => ({
  id: "room",
  question: "room_rent",
  text: "Una habitación cuesta 400 € al mes.",
  value: { min: 400, max: 400, currency: "EUR", per: "month" },
  audience: "any",
  evidence: [quote()],
  ...patch,
});

/** A fact with nothing to compare but its words. */
export const plainFact = (patch: Partial<Fact> = {}): Fact => {
  const { value: _, ...rest } = fact(patch);
  return patch.value ? { ...rest, value: patch.value } : rest;
};

export const base = (
  facts: Record<string, Fact[]>,
  patch: Partial<FactBase> = {},
): FactBase => ({
  places: {
    eu: { name: "Unión Europea" },
    "country:XA": { name: "País A", parent: "eu" },
    "city:alfa": { name: "Alfa", parent: "country:XA" },
    "city:beta": { name: "Beta", parent: "country:XA" },
    "university:uni.test": { name: "Universidad de Alfa", parent: "city:alfa" },
    "origin:home.test": { name: "Universidad de origen" },
  },
  datasets: {},
  files: Object.entries(facts).map(([scope, list]) => ({
    scope,
    facts: list,
    unchecked: [],
  })),
  ...patch,
});

export const DATASET = {
  name: "Normales climáticas",
  publisher: "Organismo de prueba",
  version: "1991-2020",
  url: "https://data.test/normals.csv",
  retrievedOn: "2027-01-02",
  reviewBy: "2027-12-31",
  license: "CC BY 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
  attribution: "Datos: Organismo de prueba, CC BY 4.0",
};
