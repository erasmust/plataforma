import { expect, it } from "vitest";
import type { OfferScope } from "../packages/core/mobility/src/offer-scope.ts";
import { capture, scope } from "./fixtures/offer-conditions.ts";
import {
  type ListedOffer,
  type LocationEvent,
  type LocationSnapshot,
  type LocationSource,
  mapScope,
  projectLocations,
} from "./fixtures/placement-location-evidence.ts";
import { createPlacementMap } from "./fixtures/placement-map.ts";

// Simulation only. The numbers are units on the fictional grid.
const west = scope;
const east = { ...west, siteId: "east", offerId: "second" };
const neighbour = { ...west, siteId: "adjacent" };
const unknown = { ...west, siteId: "unlocated" };
const centre = { ...west, siteType: "centre" } as const;
const start = Date.parse("2032-01-03T08:00:00Z");
const now = Date.parse("2032-01-08T11:00:00Z");
const city = { field: "city", cityId: "a", label: "Brumalia" } as const;
const point = { field: "point", cityId: "a", x: 11, y: 29 } as const;

function publication(
  site: OfferScope,
  fact: LocationSource["fact"],
  version = "",
) {
  const id = `${site.siteId}-${fact.field}${version}`;
  const value = fact.field === "city" ? fact.label : `(${fact.x}, ${fact.y})`;
  const sourceQuote = `Registro ficticio de la sede ${site.siteId} · ${value}`;
  const evidence = {
    reviewed: true,
    extractionId: id,
    fragmentId: id,
    sourceUrl: `https://example.org/atlas/${id}`,
    sourceQuote,
  };
  const event: LocationEvent = {
    site,
    field: fact.field,
    effectiveAt: start,
    evidence,
  };
  const source: LocationSource = {
    site,
    fact,
    licence: "Licencia ficticia",
    reuseReviewed: true,
    attribution: `Atlas ficticio ${id}`,
    capture: {
      ...capture(),
      sourceId: id,
      captureId: id,
      extractionId: id,
      institutionId: site.destinationInstitutionId,
      sourceUrl: evidence.sourceUrl,
      fragments: [{ id, field: fact.field, text: sourceQuote }],
    },
  };
  return { source, event, evidence };
}

const town = publication(west, city);
const pin = publication(west, point);
const atlas = [
  town,
  pin,
  publication(east, { field: "city", cityId: "b", label: "Nubloria" }),
  publication(east, { field: "point", cityId: "b", x: 180, y: 82 }),
  publication(neighbour, city),
  publication(neighbour, point),
];
const events = atlas.map((item) => item.event);
const sources = atlas.map((item) => item.source);
const snapshot = { events, sources, asOf: now };
function read(offers: ListedOffer[], changes: Partial<LocationSnapshot> = {}) {
  return projectLocations(offers, { ...snapshot, ...changes });
}

function show(
  batch: ReturnType<typeof read>,
  selected: ListedOffer,
  scale = 1,
  city?: string,
) {
  const records = batch.flatMap((row) => (row.location ? [row.location] : []));
  return createPlacementMap(records).clusterOffers(
    batch.map((row) => row.offer),
    records,
    scale,
    mapScope(selected),
    city ? (offer) => offer.city === city : undefined,
  );
}

it("keeps list order, distinct municipalities and both reviewed citations", () => {
  const batch = read([east, west, unknown]);
  expect(batch.map((row) => row.offer.city)).toEqual([
    "Nubloria",
    "Brumalia",
    "",
  ]);
  expect(batch[1]?.city).toMatchObject({
    citation: {
      sourceQuote: town.evidence.sourceQuote,
      captureId: "north-city",
    },
    attribution: town.source.attribution,
    licence: town.source.licence,
  });
  expect(batch[1]?.point).toMatchObject({
    citation: {
      sourceQuote: pin.evidence.sourceQuote,
      captureId: "north-point",
    },
  });
  const result = show(batch, west);
  expect(result.selected).toBe(result.rows[1]);
  expect(result.selected?.location).toMatchObject({
    x: 11,
    y: 29,
    attribution: pin.source.attribution,
    sourceUrl: pin.evidence.sourceUrl,
  });
  expect(result.clusters).toHaveLength(2);
  expect(batch.map((row) => row.warning)).toEqual([null, null, "missing_city"]);
});

it("does not infer a city from the institution, centre, campus ID or coordinates", () => {
  const lone = publication(unknown, point);
  const unscoped = { ...west, siteType: null, siteId: null };
  const batch = read(
    [
      centre,
      unknown,
      { ...west, destinationInstitutionId: "other" },
      { ...west, siteId: "" },
      unscoped,
    ],
    {
      events: [...events, lone.event],
      sources: [...sources, lone.source],
    },
  );
  expect(batch.map((row) => row.warning)).toEqual([
    "no_campus",
    "missing_city",
    "missing_city",
    "invalid_scope",
    "no_site",
  ]);
  const result = show(batch, unknown);
  expect(result.rows.map((row) => row.offer.city)).toEqual([
    "",
    "",
    "",
    "",
    "",
  ]);
  expect(result.clusters).toEqual([]);
  expect(result.selected).toBe(result.rows[1]);
  expect(show(batch, { ...west, siteId: "" }).selected).toBeNull();
  expect(show(batch, unscoped).selected).toBeNull();
  expect(show(batch, centre).selected).toBeNull();
});

it("shares site facts across editions without merging D39 identities", () => {
  const editions: OfferScope[] = [
    west,
    neighbour,
    { ...west, period: "S2" },
    { ...west, academicYear: "2027-28" },
    { ...west, originInstitutionId: "other" },
    { ...west, degreeId: "other" },
    { ...west, offerId: "sibling" },
  ];
  const batch = read([...editions, centre]);
  for (const [index, edition] of editions.entries()) {
    const result = show(batch, edition, 100);
    expect(result.selected).toBe(result.rows[index]);
    expect(result.clusters).toHaveLength(1);
    expect(result.clusters?.[0]).toHaveLength(editions.length);
    expect(
      show(read(editions.filter((item) => item !== edition)), edition).selected,
    ).toBeNull();
  }
  expect(show(read([west]), centre).selected).toBeNull();
});

it("keeps duplicates unlocated and unselectable before filtering", () => {
  const batch = read([west, east, { ...west }]);
  expect(batch.map((row) => row.warning)).toEqual([
    "ambiguous_scope",
    null,
    "ambiguous_scope",
  ]);
  const result = show(batch, west);
  expect(result.selected).toBeNull();
  expect(result.clusters).toEqual([[result.rows[1]]]);
});

it("preserves rows, order and exact selection on point withdrawal, even if projection fails", () => {
  const changes = {
    events: [...events, { ...pin.event, effectiveAt: now, evidence: null }],
  };
  const offers = [east, west, neighbour];
  expect(
    show(read(offers, { ...changes, asOf: now - 1 }), west).selected?.location,
  ).toMatchObject({ x: 11, y: 29 });
  const batch = read(offers, changes);
  expect(batch[1]?.warning).toBe("withdrawn_point");
  const result = show(batch, west);
  expect(result.rows.map((row) => row.offer)).toEqual(
    batch.map((row) => row.offer),
  );
  expect(result.selected).toBe(result.rows[1]);
  expect(result.selected?.location).toBeNull();
  expect(result.selected?.offer.city).toBe(city.label);
  expect(result.clusters?.flat()).toHaveLength(2);
  expect(show(batch, west, 1, "Nubloria").selected).toBeNull();
  expect(show(batch, west, 0).selected).toEqual(result.selected);
  expect(show(batch, west, 0).clusters).toBeNull();
  expect(show(read([east, neighbour], changes), west).selected).toBeNull();
});

it("rejects a stale candidate against the current atlas after withdrawal", () => {
  const old = read([west]);
  const current = read([west], {
    events: [...events, { ...pin.event, effectiveAt: now, evidence: null }],
  });
  const result = createPlacementMap(
    current.flatMap((row) => row.location ?? []),
  ).clusterOffers(
    current.map((row) => row.offer),
    old.flatMap((row) => row.location ?? []),
    1,
    mapScope(west),
  );
  expect(result.selected).toBe(result.rows[0]);
  expect(result.selected?.location).toBeNull();
  expect(result.clusters).toEqual([]);
});

it("uses the current revision, respects future publication and rejects malformed dates", () => {
  const replacement = publication(west, { ...point, x: 51 }, "-new");
  const update = { ...replacement.event, effectiveAt: now };
  const changes = {
    events: [update, ...events],
    sources: [...sources, replacement.source],
  };
  expect(read([west], { ...changes, asOf: now - 1 })[0]?.location?.x).toBe(11);
  expect(read([west], changes)[0]?.location).toMatchObject({
    x: 51,
    sourceUrl: replacement.evidence.sourceUrl,
  });
  for (const change of [
    { effectiveAt: NaN },
    { validUntil: now },
    { validUntil: Infinity },
  ]) {
    const batch = read([west], {
      ...changes,
      events: [...events, { ...update, ...change }],
    });
    expect(batch[0]).toMatchObject({
      warning: "invalid_point",
      location: null,
    });
  }
});

it("loses neither city nor selection if the campus has never had a point", () => {
  const batch = read([west], { events: [town.event] });
  expect(batch[0]?.warning).toBe("missing_point");
  const result = show(batch, west, 1, city.label);
  expect(result.selected).toBe(result.rows[0]);
  expect(result.selected?.offer.city).toBe(city.label);
  expect(result.clusters).toEqual([]);
});

it.each([town, pin])(
  "retiring the $event.field source affects only its dependents",
  ({ source }) => {
    const batch = read([west, east], {
      sources: sources.map((item) =>
        item === source
          ? { ...item, capture: { ...item.capture, sourceStatus: "retired" } }
          : item,
      ),
    });
    const result = show(batch, west);
    expect(result.selected).toBe(result.rows[0]);
    expect(result.selected?.offer.city).toBe(
      source === town.source ? "" : city.label,
    );
    expect(result.selected?.location).toBeNull();
    expect(result.clusters).toEqual([[result.rows[1]]]);
    expect(batch[0]?.warning).toBe(`invalid_${source.fact.field}`);
  },
);

it.each([
  { licence: " " },
  { reuseReviewed: false },
  { attribution: "\u200b" },
  { site: east },
  { site: centre },
  { fact: { ...point, cityId: "b" } },
  { fact: { ...point, x: Number.NaN } },
  { fact: { ...point, y: Infinity } },
  { capture: { ...pin.source.capture, reviewDecidedAt: new Date(now + 1) } },
  { capture: { ...pin.source.capture, institutionId: "other" } },
  { capture: { ...pin.source.capture, tdmReservation: "reserved" } },
  { capture: { ...pin.source.capture, reviewDecision: null } },
] as const)("retains only the city for invalid point evidence %#", (change) => {
  const batch = read([west], {
    sources: [town.source, { ...pin.source, ...change }],
  });
  expect(batch[0]).toMatchObject({
    warning: "invalid_point",
    point: null,
    location: null,
    offer: { city: city.label },
  });
});

it("does not reuse another capture of a retired source or an ambiguous extraction", () => {
  const other = publication(neighbour, point, "-old");
  const inactive = {
    ...other.source,
    capture: {
      ...other.source.capture,
      sourceId: pin.source.capture.sourceId,
      sourceStatus: "retired" as const,
    },
  };
  for (const extra of [inactive, pin.source]) {
    const batch = read([west], { sources: [...sources, extra] });
    expect(batch[0]).toMatchObject({
      warning: "invalid_point",
      offer: { city: city.label },
      location: null,
    });
  }
});

function withRetirement(
  source: LocationSource,
  activeId: string,
  retiredId: string,
) {
  const previous = publication(west, source.fact, "-previous").source;
  return [
    ...sources.map((item) =>
      item === source
        ? { ...item, capture: { ...item.capture, sourceId: activeId } }
        : item,
    ),
    {
      ...previous,
      capture: {
        ...previous.capture,
        sourceId: retiredId,
        sourceUrl: source.capture.sourceUrl,
        sourceStatus: "retired" as const,
      },
    },
  ];
}

const uuid = "ab000000-0000-4000-8000-0000000000cd";
const spring = { ...west, period: "S2" } as const;
for (const { source } of [town, pin]) {
  const field = source.fact.field;
  it.each([
    [uuid, uuid.toUpperCase(), false],
    [uuid, uuid.toUpperCase(), true],
    [uuid.toUpperCase(), uuid, false],
    [uuid.toUpperCase(), uuid, true],
  ] as const)(
    `withdraws every edition for equivalent ${field} source UUIDs %#`,
    (active, retired, reverse) => {
      const records = withRetirement(source, active, retired);
      const batch = read(
        [west, east, neighbour, spring, { ...west, academicYear: "2027-28" }],
        {
          sources: reverse ? records.toReversed() : records,
        },
      );
      const warning = `invalid_${field}`;
      expect(batch.map((row) => row.warning)).toEqual([
        warning,
        null,
        null,
        warning,
        warning,
      ]);
      const view = show(batch, spring);
      expect(view.selected).toBe(view.rows[3]);
      expect(view.selected?.offer.city).toBe(
        field === "city" ? "" : city.label,
      );
      expect(view.rows.map((row) => row.location !== null)).toEqual([
        false,
        true,
        true,
        false,
        false,
      ]);
      expect(view.clusters?.flat()).toHaveLength(2);
    },
  );

  it(`keeps case-sensitive opaque ${field} source IDs distinct`, () => {
    const batch = read([west], {
      sources: withRetirement(source, "Atlas-A", "atlas-a"),
    });
    expect(batch[0]?.warning).toBeNull();
    expect(batch[0]?.location).toMatchObject({ x: 11, y: 29 });
    expect(batch[0]?.[field]?.citation.sourceId).toBe("Atlas-A");
  });

  it(`requires ${field} review by publication even when read later`, () => {
    function atReview(reviewedAt: number) {
      return read([west], {
        asOf: start + 5,
        sources: sources.map((item) =>
          item === source
            ? {
                ...item,
                capture: {
                  ...item.capture,
                  reviewDecidedAt: new Date(reviewedAt),
                },
              }
            : item,
        ),
      })[0];
    }
    expect(atReview(start)?.warning).toBeNull();
    expect(atReview(start + 1)).toMatchObject({
      warning: `invalid_${field}`,
      location: null,
    });
  });
}

it("keeps projected facts and their scopes stable when the input changes", () => {
  const mutableCity: LocationSource["fact"] = { ...city };
  const mutablePoint: LocationSource["fact"] = { ...point };
  const offer = { ...west };
  const batch = read([offer, spring], {
    sources: [
      { ...town.source, fact: mutableCity },
      { ...pin.source, fact: mutablePoint },
    ],
  });
  mutableCity.label = "Nubloria";
  mutablePoint.x = 124;
  offer.siteId = east.siteId;
  for (const row of batch) {
    expect(row.city?.fact).toEqual(city);
    expect(row.point?.fact).toEqual(point);
    expect(row.scope.siteId).toBe(west.siteId);
    expect(row.location).toMatchObject({ city: city.label, x: point.x });
  }
});

it.each([
  { ...city, cityId: "b", label: "Nubloria" },
  { ...point, x: 512 },
])(
  "rejects contradictory $field publications at the same instant in either order",
  (fact) => {
    const other = publication(west, fact, "-alternative");
    const simultaneous = [...events, other.event];
    for (const order of [simultaneous, simultaneous.toReversed()]) {
      const batch = read([west], {
        sources: [other.source, ...sources],
        events: order,
      });
      expect(batch[0]?.warning).toBe(`ambiguous_${fact.field}`);
      expect(show(batch, west).selected?.location).toBeNull();
    }
  },
);

it.each([
  { reviewed: false },
  { sourceQuote: "Cita ajena" },
  { fragmentId: "missing" },
  { sourceUrl: "file:///atlas" },
  { sourceUrl: pin.evidence.sourceUrl },
])("rejects an invalid city citation before using geometry %#", (change) => {
  const event = { ...town.event, evidence: { ...town.evidence, ...change } };
  const batch = read([west], { events: [event, pin.event] });
  expect(batch[0]).toMatchObject({
    warning: "invalid_city",
    city: null,
    point: null,
    location: null,
    offer: { city: "" },
  });
});

it.each([
  { licence: "" },
  { attribution: " " },
  { reuseReviewed: false },
  { fact: { ...city, label: "\u200b" } },
  { fact: { ...city, cityId: "" } },
])(
  "suppresses the point when city attribution, reuse or identity fails %#",
  (change) => {
    const batch = read([west], {
      sources: [{ ...town.source, ...change }, pin.source],
    });
    expect(batch[0]).toMatchObject({
      warning: "invalid_city",
      offer: { city: "" },
      location: null,
    });
    expect(show(batch, west).rows).toHaveLength(1);
  },
);

it.each([town, pin])(
  "never falls back to older $event.field evidence on expiry or conflicting updates",
  ({ event }) => {
    const latest = { ...event, effectiveAt: now - 1, validUntil: now };
    const updated = [...events, latest];
    expect(
      read([west], { events: updated, asOf: now - 1 })[0]?.location,
    ).toBeTruthy();
    expect(read([west], { events: updated })[0]?.warning).toBe(
      `expired_${event.field}`,
    );
    const conflict = [...updated, { ...latest, evidence: null }];
    for (const order of [conflict, conflict.toReversed()]) {
      const batch = read([west], {
        events: order,
        sources: sources.toReversed(),
      });
      expect(batch[0]?.warning).toBe(`ambiguous_${event.field}`);
      expect(show(batch, west).selected?.location).toBeNull();
    }
  },
);
