import { expect, it } from "vitest";
import {
  type CampusLocation,
  createPlacementMap,
} from "./fixtures/placement-map.ts";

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

const northRecord: CampusLocation = {
  ...north,
  x: 478,
  y: 251,
  attribution: "Atlas ficticio",
  sourceQuote: "Brumalia · Norte · S1 · (478, 251)",
  sourceUrl: "https://example.org/atlas/north#s1",
};
const reference = [
  northRecord,
  {
    ...northRecord,
    ...spring,
    sourceQuote: "Brumalia · Norte · S2 · (478, 251)",
    sourceUrl: "https://example.org/atlas/north#s2",
  },
  {
    ...northRecord,
    ...south,
    x: 491,
    y: 285,
    sourceQuote: "Brumalia · Sur · S2 · (491, 285)",
    sourceUrl: "https://example.org/atlas/south#s2",
  },
] as const;

const { locateOffers, clusterOffers } = createPlacementMap(reference);
const point = { ...northRecord };
const atlas = [point, { ...reference[1] }, { ...reference[2] }] as const;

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
  { attribution: "\u200b" },
  { sourceQuote: "\u200b\u2060" },
  { sourceQuote: "\u3164" },
  { sourceQuote: "Contact test@example.invalid" },
  { x: Number.NaN },
  { y: Number.POSITIVE_INFINITY },
] as const)("keeps the offer without a point for %j", (change) => {
  expect(locateOffers([north], [{ ...point, ...change }])).toEqual([
    { offer: north, location: null },
  ]);
});

it.each([
  { attribution: "\u200b" },
  { sourceUrl: "file:///atlas" },
  { sourceQuote: "Contact test@example.invalid" },
  { sourceQuote: "\u3164" },
  { y: Number.POSITIVE_INFINITY },
])("rejects malformed evidence even in a matching record %j", (change) => {
  const record = { ...northRecord, ...change };
  const map = createPlacementMap([record]);
  expect(map.locateOffers([north], [{ ...record }])[0]?.location).toBeNull();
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

it("filters the complete batch without restoring a duplicate identity", () => {
  const hidden = { ...north, city: "Otra" };
  const offers = [south, hidden, north, withoutLocation];
  const inCity = (offer: { city: string }) => offer.city === north.city;
  const result = clusterOffers(offers, atlas, 1, north, inCity);
  expect(result.rows).toEqual([
    { offer: south, location: atlas[2] },
    { offer: north, location: null },
    { offer: withoutLocation, location: null },
  ]);
  expect(result.selected).toBeNull();
  expect(result.clusters).toEqual([[result.rows[0]]]);
  expect(
    clusterOffers(offers, atlas, 1, withoutLocation, inCity).selected,
  ).toEqual(result.rows[2]);
  expect(clusterOffers(offers, atlas, 1, south, () => false)).toEqual({
    rows: [],
    selected: null,
    clusters: [],
  });
});

it("keeps the verified point and identity when the filter changes its inputs", () => {
  const offer: Parameters<typeof locateOffers>[0][number] = { ...north };
  const candidate = { ...point };
  const result = clusterOffers([offer], [candidate], 1, north, () => {
    candidate.x = 0;
    candidate.sourceQuote = "Different campus";
    offer.campusId = "south";
    return true;
  });
  expect(result.selected).toEqual({ offer: north, location: point });
  expect(result.clusters).toEqual([[result.selected]]);
});

it("keeps the filtered list and exact selection on projection failure", () => {
  const offers = [south, north, spring];
  const include = (offer: { period: string }) => offer.period === "S2";
  const result = clusterOffers(offers, atlas, 2, spring, include);
  expect(result.rows.map(({ offer }) => offer)).toEqual([south, spring]);
  expect(result.selected).toBe(result.rows[1]);
  expect(result.clusters).toEqual([[result.rows[1]], [result.rows[0]]]);
  expect(clusterOffers(offers, atlas, Number.NaN, spring, include)).toEqual({
    ...result,
    clusters: null,
  });
});

it.each([{ city: "Otra" }, { sourceUrl: "" }, { sourceQuote: "" }])(
  "counts duplicate points before filtering or rejecting %j",
  (change) => {
    const result = clusterOffers(
      [north, south],
      [point, { ...point, ...change }],
      1,
      north,
      (offer) => offer.campusId === north.campusId,
    );
    expect(result.rows).toEqual([{ offer: north, location: null }]);
    expect(result.selected).toBe(result.rows[0]);
    expect(result.clusters).toEqual([]);
  },
);

it.each([
  { ...atlas[2], ...north },
  { ...atlas[1], ...north },
  { ...point, x: point.x + 1 },
  { ...point, y: point.y + 1 },
  { ...point, attribution: "Otro atlas" },
  { ...point, sourceUrl: atlas[2].sourceUrl },
  { ...point, sourceQuote: `${point.sourceQuote} ` },
  { ...point, city: "Otra" },
  { ...point, academicYear: "2025-26" },
  { ...point, destinationInstitutionId: "institution-b" },
  { ...point, offerId: "other" },
  { ...point, campusId: "south" },
])(
  "requires an independent atlas match even when offer and point agree %j",
  (candidate) => {
    const result = clusterOffers([candidate], [candidate], 1, candidate);
    expect(result.rows).toEqual([{ offer: candidate, location: null }]);
    expect(result.selected).toBe(result.rows[0]);
    expect(result.clusters).toEqual([]);
  },
);

it("requires a unique reference and treats its URL and quote as opaque literals", () => {
  const record = {
    ...northRecord,
    sourceUrl: "https://example.org/42",
    sourceQuote: "Registro Z",
  };
  const candidate = { ...record };
  for (const records of [[], [record, record]]) {
    expect(
      createPlacementMap(records).locateOffers([north], [candidate])[0]
        ?.location,
    ).toBeNull();
  }
  const map = createPlacementMap([record]);
  expect(map.locateOffers([north], [candidate])[0]?.location).toEqual(record);
});

it("groups nearby points when zoomed out and keeps coincident offers together when zoomed in", () => {
  const offers = [south, spring, withoutLocation, north];
  const wide = clusterOffers(offers, atlas, 1, spring);
  const narrow = clusterOffers(offers, atlas, 2, spring);
  const reversed = clusterOffers(
    offers.toReversed(),
    atlas.toReversed(),
    2,
    spring,
  );

  expect(wide.rows.map(({ offer }) => offer)).toEqual(offers);
  expect(
    wide.clusters?.map((group) => group.map(({ offer }) => offer)),
  ).toEqual([[north, spring, south]]);
  expect(narrow.clusters).toEqual([
    locateOffers([north, spring], atlas),
    locateOffers([south], atlas),
  ]);
  expect(narrow.clusters).toEqual(reversed.clusters);
  expect(narrow.selected).toBe(narrow.rows[1]);
  expect(wide.selected).toEqual(narrow.selected);
});

it("uses the radius inclusively and joins chains of nearby points by connectivity", () => {
  const east = { ...north, offerId: "offer-east", campusId: "east" };
  const records = [
    {
      ...northRecord,
      x: 0,
      y: 0,
      sourceQuote: "Norte · (0, 0)",
      sourceUrl: "https://example.org/atlas/chain#north",
    },
    {
      ...reference[2],
      x: 40,
      y: 0,
      sourceQuote: "Sur · (40, 0)",
      sourceUrl: "https://example.org/atlas/chain#south",
    },
    {
      ...northRecord,
      ...east,
      x: 80,
      y: 0,
      sourceQuote: "Este · (80, 0)",
      sourceUrl: "https://example.org/atlas/chain#east",
    },
  ];
  const { clusterOffers } = createPlacementMap(records);
  const locations = records.map((record) => ({ ...record }));
  const offers = [east, north, south];

  expect(clusterOffers(offers, locations, 1).clusters).toHaveLength(1);
  expect(clusterOffers(offers, locations, 1.01).clusters).toHaveLength(3);
  expect(clusterOffers([east, north], locations, 1).clusters).toHaveLength(2);
});

it("keeps an unlocated selection and clears it when filtering removes its exact identity", () => {
  const offers = [spring, north, withoutLocation];
  const selected = clusterOffers(offers, atlas, 1, { ...withoutLocation });
  expect(selected.selected).toBe(selected.rows[2]);
  expect(selected.selected?.location).toBeNull();
  expect(
    clusterOffers([spring, north], atlas, 1, withoutLocation).selected,
  ).toBeNull();

  for (const mismatch of [
    { offerId: "other-offer" },
    { destinationInstitutionId: "other-institution" },
    { campusId: "south" },
    { academicYear: "2025-26" },
    { period: "S2" as const },
  ]) {
    expect(
      clusterOffers([north], atlas, 1, { ...north, ...mismatch }).selected,
    ).toBeNull();
  }
});

it("excludes ambiguous and incomplete rows from clusters and never selects a duplicate identity", () => {
  const incomplete = { ...north, offerId: "" };
  const offers = [north, { ...north }, spring, incomplete, south];
  const locations = [
    ...atlas,
    { ...atlas[1], x: 479, sourceQuote: "Brumalia · Norte · S2 · (479, 251)" },
  ];
  const result = clusterOffers(offers, locations, 1, north);

  expect(result.rows.map(({ offer }) => offer)).toEqual(offers);
  expect(result.rows.map(({ location }) => location)).toEqual([
    null,
    null,
    null,
    null,
    atlas[2],
  ]);
  expect(result.clusters).toEqual([[result.rows[4]]]);
  expect(result.selected).toBeNull();
  expect(clusterOffers(offers, locations, 1, incomplete).selected).toBeNull();
  const selected = clusterOffers(offers, locations, 1, spring);
  expect(selected.selected).toBe(selected.rows[2]);
});

it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
  "keeps the list and exact selection when grouping is unavailable at scale %s",
  (scale) => {
    const offers = [withoutLocation, south, north];
    const result = clusterOffers(offers, atlas, scale, north);
    expect(result.rows).toEqual(locateOffers(offers, atlas));
    expect(result.selected).toBe(result.rows[2]);
    expect(result.clusters).toBeNull();
  },
);

it("discards partial grouping on projection overflow while keeping the list and selection", () => {
  const records = [
    {
      ...northRecord,
      x: 0,
      y: 0,
      sourceQuote: "Norte · (0, 0)",
      sourceUrl: "https://example.org/atlas/overflow#north",
    },
    reference[2],
  ];
  const { locateOffers, clusterOffers } = createPlacementMap(records);
  const locations = records.map((record) => ({ ...record }));
  const offers = [north, south];
  const result = clusterOffers(offers, locations, Number.MAX_VALUE, south);
  expect(result.rows).toEqual(locateOffers(offers, locations));
  expect(result.selected).toBe(result.rows[1]);
  expect(result.clusters).toBeNull();
});

it("returns a valid empty set of clusters for an empty list or atlas", () => {
  expect(clusterOffers([], atlas, 1, north)).toEqual({
    rows: [],
    selected: null,
    clusters: [],
  });
  expect(clusterOffers([north], [], 1, north)).toEqual({
    rows: [{ offer: north, location: null }],
    selected: { offer: north, location: null },
    clusters: [],
  });
});
