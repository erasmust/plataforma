import { expect, it } from "vitest";
import { type CampusLocation, locateOffers } from "./fixtures/placement-map.ts";

const north = {
  offerId: "offer-a",
  destinationInstitutionId: "institution-a",
  campusId: "north",
  academicYear: "2026-27",
  period: "S1",
  city: "Brumalia",
} as const;
const spring = { ...north, period: "S2" } as const;
const south = { ...spring, offerId: "offer-b", campusId: "south" };
const withoutLocation = {
  ...north,
  offerId: "offer-c",
  destinationInstitutionId: "institution-b",
};

const point: CampusLocation = {
  ...north,
  x: 478,
  y: 251,
  attribution: "Atlas ficticio",
  sourceQuote: "Brumalia · Norte · S1 · (478, 251)",
  sourceUrl: "https://example.org/atlas/north#s1",
};
const atlas = [
  point,
  {
    ...point,
    ...spring,
    sourceQuote: "Brumalia · Norte · S2 · (478, 251)",
    sourceUrl: "https://example.org/atlas/north#s2",
  },
  {
    ...point,
    ...south,
    x: 491,
    y: 285,
    sourceQuote: "Brumalia · Sur · S2 · (491, 285)",
    sourceUrl: "https://example.org/atlas/south#s2",
  },
];

it("retains two campuses, coincident points and unlocated rows across filtering and reordering", () => {
  const offers = [north, spring, south, withoutLocation];
  const rows = locateOffers(offers, atlas.toReversed());
  expect(rows.map(({ offer }) => offer)).toEqual(offers);
  expect(rows.map(({ location }) => location)).toEqual([...atlas, null]);
  expect(locateOffers([south, spring], atlas)).toEqual([rows[2], rows[1]]);
  expect(locateOffers(offers, [])).toEqual(
    offers.map((offer) => ({ offer, location: null })),
  );
});

it.each([
  { offerId: "offer-b" },
  { campusId: "south" },
  { period: "S2" },
  { academicYear: "2025-26" },
  { destinationInstitutionId: "institution-b" },
  { city: "Otra" },
  { sourceQuote: " " },
  { sourceUrl: "file:///atlas" },
  { attribution: "" },
  { x: Number.NaN },
  { y: Number.POSITIVE_INFINITY },
] as const)("keeps the offer without a point for %j", (change) => {
  expect(locateOffers([north], [{ ...point, ...change }])).toEqual([
    { offer: north, location: null },
  ]);
});

it("does not choose a point for ambiguous offers, locations or incomplete identities", () => {
  expect(
    locateOffers([north, north], atlas).map((row) => row.location),
  ).toEqual([null, null]);
  expect(
    locateOffers([north], [point, { ...point, x: 10 }])[0]?.location,
  ).toBeNull();
  const invalid = { ...north, campusId: " " };
  expect(
    locateOffers([invalid], [{ ...point, ...invalid }])[0]?.location,
  ).toBeNull();
});
