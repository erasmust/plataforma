import { expect, it } from "vitest";
import { provideOfferEvidenceBatch } from "../packages/core/mobility/src/offer-evidence-batch.ts";
import type { OfferScope } from "../packages/core/mobility/src/offer-scope.ts";
import {
  capture,
  context,
  scope as north,
  offer,
  ref,
  review,
} from "./fixtures/offer-conditions.ts";
import {
  type LocationSource,
  projectLocations,
} from "./fixtures/placement-location-evidence.ts";
import {
  createSiteWriter,
  type SiteCut,
} from "./fixtures/placement-site-writer.ts";

const south = { ...north, siteId: "south", offerId: "second" };
const day = "2026-10-10";
const start = Date.parse(day);

function city(site: OfferScope) {
  const id = site.siteId;
  const sourceQuote = `Ciudad ficticia de la sede ${id} · Bruma`;
  const sourceUrl = `https://example.test/atlas/${id}`;
  const evidence = {
    extractionId: id,
    fragmentId: id,
    reviewed: true,
    sourceUrl,
    sourceQuote,
  };
  const source: LocationSource = {
    site,
    fact: { field: "city", cityId: "bruma", label: "Bruma" },
    attribution: "Atlas ficticio",
    licence: "Licencia ficticia",
    reuseReviewed: true,
    capture: {
      ...capture(),
      institutionId: site.destinationInstitutionId,
      sourceId: id,
      captureId: id,
      extractionId: id,
      sourceUrl,
      fragments: [{ id, text: sourceQuote, field: "city" }],
    },
  };
  return {
    source,
    event: { site, field: "city" as const, evidence, effectiveAt: start },
  };
}

function fixture(sequence = 1, asOf = day, second = south): SiteCut {
  const annex = capture();
  const text = `Sede ficticia ${second.siteId}, S1 2026-27. Dos plazas.`;
  annex.fragments.push({ id: "site", text, field: "section" });
  const row = {
    ...offer(),
    id: second.offerId,
    destinationCentreId: second.siteId,
    sourceQuote: text,
  };
  const scopeCitation = {
    ...ref("scope"),
    fragmentId: "site",
    sourceQuote: text,
  };
  const sites = [city(north), city(second)];
  return {
    sequence,
    current: {
      asOf,
      context: { ...context, centreId: null, studyPlanId: null },
      offers: [offer(), row],
    },
    data: {
      conditions: [
        review(),
        review({ scope: second, offer: row, scopeCitation }),
      ],
      captures: [annex],
      editions: [],
      publications: [],
      links: [],
      teachingReviews: [],
      ruleReviews: [],
      rules: [],
      history: null,
    },
    locations: {
      asOf: Date.parse(asOf),
      events: sites.map((s) => s.event),
      sources: sites.map((s) => s.source),
    },
  };
}

type Writer = ReturnType<typeof createSiteWriter>;
function generation(writer: Writer, scope = north) {
  return writer.origin.inspectWithdrawals(scope, new Set()).generation;
}
function current(writer: Writer, sample: object, scope = north) {
  return writer.origin.withCurrent(sample, scope, () => undefined);
}
function read(writer: Writer, requests = [{ scope: north }]) {
  const data = writer.origin.read(writer.capture());
  if (!data) throw new Error("Missing sample");
  return provideOfferEvidenceBatch(data[0], requests, data[1], Symbol());
}

it("preserves D39 identity across batch order, duplicate requests and independent samples", () => {
  const writer = createSiteWriter(fixture());
  const a = writer.capture();
  const b = writer.capture();
  const next = fixture(2);
  next.data.conditions = next.data.conditions.toReversed();
  next.current.offers = next.current.offers.toReversed();
  next.locations.events = next.locations.events.toReversed();
  writer.replace(next);
  expect(current(writer, a)).toBe(true);
  expect(current(writer, b, south)).toBe(true);
  expect(generation(writer)).not.toBe(generation(writer, south));
  const requests = [south, north, south].map((scope) => ({ scope }));
  const batch = read(writer, requests);
  for (const [index, request] of requests.entries()) {
    expect(batch[index]).toMatchObject({
      index,
      request,
      result: { status: "ready", reference: request },
    });
    expect(batch[index]?.result).toEqual(read(writer, [request])[0]?.result);
  }
  expect(batch[0]?.result).not.toBe(batch[2]?.result);
  expect(writer.origin.read(a)).toBeUndefined();
});

it("retires the old key on transfer and never revives its generation on restoration", () => {
  const writer = createSiteWriter(fixture());
  const old = writer.capture();
  const east = { ...south, siteId: "east" };
  const previous = generation(writer, south);
  writer.replace(fixture(2, day, east));
  expect(current(writer, old, south)).toBe(false);
  expect(current(writer, old, east)).toBe(false);
  expect(generation(writer, south)).toBeNull();
  expect(current(writer, writer.capture(), east)).toBe(true);
  writer.replace(fixture(3));
  expect(generation(writer, south)).not.toBe(previous);
  expect(current(writer, old, south)).toBe(false);
  expect(current(writer, old)).toBe(true);
});

it("renews only the affected scope when an offer disappears from the inventory", () => {
  const writer = createSiteWriter(fixture());
  const old = writer.capture();
  const next = fixture(2);
  next.current.offers = next.current.offers.slice(1);
  writer.replace(next);
  expect(current(writer, old)).toBe(false);
  expect(current(writer, old, south)).toBe(true);
  expect(read(writer)[0]?.result).toEqual({
    status: "not_analyzed",
    reason: "unavailable",
  });
  const withdrawn = writer.capture();
  writer.replace(fixture(3));
  expect(current(writer, old)).toBe(false);
  expect(current(writer, withdrawn)).toBe(false);
  expect(read(writer)[0]?.result.status).toBe("ready");
});

it("checks citation provenance even with identical offer revisions", () => {
  const writer = createSiteWriter(fixture());
  const old = writer.capture();
  const before = read(writer)[0]?.result;
  const next = fixture(2);
  next.data.captures = next.data.captures.map((c) => ({
    ...c,
    captureId: "annex-2",
  }));
  writer.replace(next);
  expect(before?.status).toBe("ready");
  if (before?.status !== "ready") throw new Error("Missing baseline");
  expect(read(writer)[0]?.result).toMatchObject({
    reference: before.reference,
    citations: { scope: { captureId: "annex-2" } },
  });
  for (const scope of [north, south])
    expect(current(writer, old, scope)).toBe(false);
});

it("renews the site at the exact location expiry and after a new attribution or withdrawal", () => {
  const first = fixture();
  first.locations.events = first.locations.events.map((e) =>
    e.site.siteId === north.siteId ? { ...e, validUntil: start + 2 } : e,
  );
  const writer = createSiteWriter(first);
  const old = writer.capture();
  const change = (sequence: number, delta: number) =>
    writer.replace({
      ...first,
      sequence,
      locations: { ...first.locations, asOf: start + delta },
    });
  change(2, 1);
  expect(current(writer, old)).toBe(true);
  change(3, 2);
  expect(current(writer, old)).toBe(false);
  expect(current(writer, old, south)).toBe(true);
  const restored = fixture(4);
  restored.locations.asOf = start + 3;
  writer.replace(restored);
  const restoredTicket = writer.capture();
  expect(current(writer, old)).toBe(false);
  restored.locations.sources = restored.locations.sources.map((s) =>
    s.site.siteId === north.siteId
      ? { ...s, attribution: "Otro atlas ficticio" }
      : s,
  );
  writer.replace({ ...restored, sequence: 5 });
  expect(current(writer, restoredTicket)).toBe(false);
  const updated = writer.capture();
  restored.locations.events = restored.locations.events.map((e) =>
    e.site.siteId === north.siteId ? { ...e, evidence: null } : e,
  );
  writer.replace({ ...restored, sequence: 6 });
  expect(projectLocations([north], restored.locations)[0]?.warning).toBe(
    "withdrawn_city",
  );
  expect(current(writer, updated)).toBe(false);
  expect(current(writer, old, south)).toBe(true);
  expect(read(writer)[0]?.result.status).toBe("ready");
});

it.each([true, false])(
  "tracks source retirement across campuses, shared source %s",
  (shared) => {
    const first = fixture();
    const id = "bdfec3aa-77bc-4231-8f5a-08de60adf17b";
    first.locations.sources = first.locations.sources.map((s) => ({
      ...s,
      capture: {
        ...s.capture,
        sourceId:
          s.site.siteId === north.siteId
            ? id
            : shared
              ? id.toUpperCase()
              : "other",
      },
    }));
    const writer = createSiteWriter(first);
    const old = writer.capture();
    const next = structuredClone(first);
    next.locations.sources = next.locations.sources.map((s) =>
      s.site.siteId === north.siteId
        ? { ...s, capture: { ...s.capture, sourceStatus: "retired" } }
        : s,
    );
    writer.replace({ ...next, sequence: 2 });
    expect(current(writer, old)).toBe(false);
    expect(current(writer, old, south)).toBe(!shared);
    expect(
      projectLocations([north, south], next.locations).map(
        (row) => row.city?.fact,
      ),
    ).toEqual([
      undefined,
      shared ? undefined : { field: "city", cityId: "bruma", label: "Bruma" },
    ]);
    expect(
      read(writer, [{ scope: south }, { scope: north }]).map(
        (row) => row.result.status,
      ),
    ).toEqual(["ready", "ready"]);
  },
);

it("renews only North when its reviewed application opens at midnight without any row edit", () => {
  const first = fixture();
  const text = "Solicitud de Norte del 11 al 31 de octubre de 2026.";
  const row = {
    ...offer(),
    applicationOpensAt: "2026-10-11",
    callSourceQuote: text,
  };
  const callCitation = {
    ...ref("call"),
    fragmentId: "later",
    sourceQuote: text,
  };
  first.data.captures = first.data.captures.map((c) => ({
    ...c,
    fragments: [...c.fragments, { id: "later", field: "section", text }],
  }));
  first.data.conditions = [
    review({ offer: row, callCitation }),
    ...first.data.conditions.slice(1),
  ];
  first.current.offers = [row, ...first.current.offers.slice(1)];
  const writer = createSiteWriter(first);
  const ticket = writer.capture();
  const old = generation(writer);
  const sibling = generation(writer, south);
  expect(read(writer)[0]?.result).toEqual({
    status: "not_analyzed",
    reason: "not_yet_valid",
  });
  writer.replace({
    ...first,
    sequence: 2,
    current: { ...first.current, asOf: "2026-10-11" },
    locations: { ...first.locations, asOf: Date.parse("2026-10-11") },
  });
  expect(generation(writer)).not.toBe(old);
  expect(generation(writer, south)).toBe(sibling);
  expect(writer.origin.read(ticket)).toBeUndefined();
  expect(read(writer)[0]?.result.status).toBe("ready");
});

it("checks each D39 component and never attributes an observed withdrawal to a replacement", () => {
  const writer = createSiteWriter(fixture());
  const ticket = writer.capture();
  const seen = new Set([ticket]);
  expect(writer.origin.inspectWithdrawals(north, seen).observed).toBe(true);
  for (const change of [
    { siteId: "south" },
    { siteType: "centre" },
    { offerId: "second" },
    { destinationInstitutionId: "other" },
    { originInstitutionId: "other" },
    { degreeId: "other" },
    { academicYear: "2027-28" },
    { period: "S2" },
  ] as const) {
    expect(current(writer, ticket, { ...north, ...change })).toBe(false);
  }
  const next = fixture(2);
  next.data.conditions = next.data.conditions.slice(1);
  writer.replace(next);
  expect(writer.origin.inspectWithdrawals(north, seen)).toEqual({
    generation: null,
    observed: false,
  });
  writer.replace(fixture(3));
  expect(writer.origin.inspectWithdrawals(north, seen).observed).toBe(false);
  expect(writer.origin.inspectWithdrawals(south, seen).observed).toBe(true);
});

it("tracks explicit selections beyond the default institution inventory", () => {
  const writer = createSiteWriter(fixture());
  const ticket = writer.capture();
  const next = fixture(2);
  next.data.editions = [
    {
      editionId: "elsewhere",
      institutionId: "other",
      courseId: "course",
      academicYear: north.academicYear,
      periodNormalized: north.period,
      code: "F1",
      title: "Materia ficticia",
      status: "published",
      publishedAt: new Date("2026-08-08"),
      extractionId: "ext",
      sourceUrl: "https://example.test/guide",
      fieldFragmentRefs: {},
      periodRaw: "S1",
      languages: [],
    },
  ];
  const requests = [{ scope: north, selection: ["elsewhere"] }];
  const implicit = read(writer);
  expect(read(writer, requests)[0]?.result).toMatchObject({
    entries: [{ result: { reason: "missing_edition" } }],
  });
  writer.replace(next);
  expect(read(writer)[0]?.result).toEqual(implicit[0]?.result);
  expect(read(writer, requests)[0]?.result).toMatchObject({
    entries: [{ result: { reason: "missing_link" } }],
  });
  expect(current(writer, ticket)).toBe(false);
});

it.each([
  ["2026-08-31", "2026-09-01", "not_yet_valid", "ready", true],
  ["2026-10-30", "2026-10-31", "ready", "ready", false],
  ["2026-10-31", "2026-11-01", "ready", "expired", true],
  ["2026-11-01", "2026-11-02", "expired", "expired", false],
] as const)(
  "checks the day boundary %s to %s",
  (a, b, before, after, renew) => {
    const writer = createSiteWriter(fixture(1, a));
    const ticket = writer.capture();
    const prior = generation(writer);
    function status() {
      const row = read(writer)[0]?.result;
      return row?.status === "not_analyzed" ? row.reason : row?.status;
    }
    expect(status()).toBe(before);
    writer.replace(fixture(2, b));
    expect(status()).toBe(after);
    expect(generation(writer) !== prior).toBe(renew);
    expect(writer.origin.read(ticket)).toBeUndefined();
    expect(current(writer, ticket)).toBe(false);
  },
);

it("rejects foreign samples, incoherent days, replays, sequence gaps and writes during delivery", () => {
  const original = fixture();
  const writer = createSiteWriter(original);
  const ticket = writer.capture();
  const foreign = createSiteWriter(original).capture();
  expect(current(writer, foreign)).toBe(false);
  expect(writer.origin.read(foreign)).toBeUndefined();
  original.current.offers = [];
  const copy = writer.origin.read(ticket);
  if (!copy) throw new Error("Missing sample");
  copy[0].conditions = [];
  expect(read(writer)[0]?.result.status).toBe("ready");
  const mixed = fixture(2);
  mixed.locations.asOf = start - 1;
  for (const bad of [original, fixture(3), fixture(2, "2026-10-09"), mixed]) {
    expect(() => writer.replace(bad)).toThrow();
    expect(current(writer, ticket)).toBe(true);
  }
  expect(() =>
    writer.origin.withCurrent(ticket, north, () => {
      writer.replace(fixture(2));
    }),
  ).toThrow(/during delivery/);
  writer.replace(fixture(2));
  expect(writer.origin.read(ticket)).toBeUndefined();
});

function edition(
  editionId: string,
  institutionId = north.destinationInstitutionId,
): SiteCut["data"]["editions"][number] {
  return {
    editionId,
    institutionId,
    courseId: "course",
    academicYear: north.academicYear,
    periodNormalized: north.period,
    code: "F1",
    title: "Materia ficticia",
    status: "published",
    publishedAt: new Date("2026-08-08"),
    extractionId: "ext",
    sourceUrl: "https://example.test/guide",
    fieldFragmentRefs: {},
    periodRaw: "S1",
    languages: [],
  };
}

function selected(writer: Writer, ...selection: string[]) {
  const request = { scope: north, selection };
  const result = read(writer, [request])[0]?.result;
  if (result?.status !== "ready") throw new Error("Missing inventory");
  return result.entries.map(({ editionId, result }) => [
    editionId,
    result.status === "not_analyzed" ? result.reason : result.status,
  ]);
}

it.each([north.destinationInstitutionId, "outside"])(
  "expires individual and combined selections when an anonymous collision moves in %s",
  (institution) => {
    function cut(sequence: number, id: string) {
      const row = fixture(sequence);
      row.data.editions = [
        edition(id, institution),
        edition(id.toUpperCase(), institution),
      ];
      row.current.offers = [offer()];
      return row;
    }
    const writer = createSiteWriter(cut(1, "alpha"));
    const first = writer.capture();
    const sibling = generation(writer, south);
    expect(sibling).not.toBeNull();
    expect(read(writer, [{ scope: south }])[0]?.result.status).toBe(
      "not_analyzed",
    );
    const implicit = read(writer)[0]?.result;
    const pair = [[null, "ambiguous_edition"]];
    expect(selected(writer, "alpha", "ALPHA")).toEqual(pair);
    expect(selected(writer, "alpha")).toEqual([["alpha", "ambiguous_edition"]]);
    writer.replace(cut(2, "beta"));
    expect(read(writer)[0]?.result).toEqual(implicit);
    expect(selected(writer, "alpha", "ALPHA")).toEqual(pair);
    expect(selected(writer, "alpha", "alpha", "Beta")).toEqual([
      ["alpha", "missing_edition"],
      ["Beta", "ambiguous_edition"],
    ]);
    expect(current(writer, first)).toBe(false);
    const second = writer.capture();
    writer.replace(cut(3, "alpha"));
    expect(selected(writer, "alpha")).toEqual([["alpha", "ambiguous_edition"]]);
    expect(current(writer, first)).toBe(false);
    expect(current(writer, second)).toBe(false);
    expect(generation(writer, south)).toBe(sibling);
    expect(current(writer, first, south)).toBe(true);
  },
);

it("keeps equivalent reorders and distinguishes exact duplicates from aliases in the default inventory", () => {
  const cut = fixture();
  const a = edition("alpha");
  const b = edition("beta");
  cut.data.editions = [a, a, b];
  const writer = createSiteWriter(cut);
  const ticket = writer.capture();
  expect(selected(writer, "ALPHA")).toEqual([["ALPHA", "ambiguous_edition"]]);
  cut.data.editions = [b, a, a];
  writer.replace({ ...cut, sequence: 2 });
  expect(current(writer, ticket)).toBe(true);
  expect(read(writer)[0]?.result).toMatchObject({
    entries: [{ editionId: "beta" }, { editionId: "alpha" }],
  });
  cut.data.editions = [b, a, edition("ALPHA")];
  writer.replace({ ...cut, sequence: 3 });
  expect(current(writer, ticket)).toBe(false);
  expect(read(writer)[0]?.result).toMatchObject({
    entries: [{ editionId: "beta" }, { editionId: null }],
  });
});

it("tracks cross-institution duplicates without depending on external spellings or multiplicity", () => {
  const cut = fixture();
  const local = edition("alpha");
  const other = edition("alpha", "outside");
  cut.data.editions = [local, other];
  const writer = createSiteWriter(cut);
  const ticket = writer.capture();
  expect(selected(writer, "alpha")).toEqual([["alpha", "ambiguous_edition"]]);
  cut.data.editions = [other, edition("ALPHA", "outside"), local];
  writer.replace({ ...cut, sequence: 2 });
  expect(current(writer, ticket)).toBe(true);
  cut.data.editions = [local];
  writer.replace({ ...cut, sequence: 3 });
  expect(selected(writer, "alpha")).toEqual([["alpha", "missing_link"]]);
  expect(current(writer, ticket)).toBe(false);
});

function link(editionId: string) {
  return {
    reference: { scope: north, revision: "revision" },
    editionId,
    courseId: "course",
    guideExtractionId: "ext",
    citation: null,
  };
}

it("keeps link-only aliases separate from edition collisions and renews only the linked site", () => {
  const cut = fixture();
  cut.data.editions = [edition("alpha")];
  cut.data.links = [link("beta"), link("BETA")];
  const writer = createSiteWriter(cut);
  const ticket = writer.capture();
  expect(selected(writer, "beta")).toEqual([["beta", "missing_edition"]]);
  expect(read(writer)[0]?.result).toMatchObject({
    entries: [
      { editionId: "alpha" },
      { editionId: null, result: { reason: "missing_edition" } },
    ],
  });
  cut.data.links = cut.data.links.toReversed();
  writer.replace({ ...cut, sequence: 2 });
  expect(current(writer, ticket)).toBe(true);
  cut.data.links = [link("alpha"), link("ALPHA"), ...cut.data.links];
  writer.replace({ ...cut, sequence: 3 });
  expect(selected(writer, "alpha", "beta")).toEqual([
    ["alpha", "ambiguous_link"],
    ["beta", "missing_edition"],
  ]);
  expect(current(writer, ticket)).toBe(false);
  expect(current(writer, ticket, south)).toBe(true);
});

it("follows a hidden external edition even when two link spellings mask it locally", () => {
  const cut = fixture();
  cut.data.links = [link("alpha"), link("ALPHA")];
  const a = edition("alpha", "outside");
  cut.data.editions = [a, a];
  const writer = createSiteWriter(cut);
  const first = writer.capture();
  const implicit = read(writer)[0]?.result;
  expect(selected(writer, "alpha")).toEqual([["alpha", "ambiguous_edition"]]);
  cut.data.editions = [a, edition("ALPHA", "outside")];
  writer.replace({ ...cut, sequence: 2 });
  expect(current(writer, first)).toBe(true);
  cut.data.editions = [a];
  writer.replace({ ...cut, sequence: 3 });
  expect(read(writer)[0]?.result).toEqual(implicit);
  expect(selected(writer, "alpha")).toEqual([["alpha", "ambiguous_link"]]);
  expect(current(writer, first)).toBe(false);
});

function siblings(twin: OfferScope) {
  const cut = fixture();
  const sites = [north, twin];
  const sourceQuote =
    "Campus Norte y Anexo y centro Norte, S1 de 2026-27. Dos plazas.";
  const row = { ...offer(), sourceQuote };
  const scopeCitation = { ...ref("scope"), fragmentId: "sites", sourceQuote };
  const annex = cut.data.captures[0];
  if (!annex) throw new Error("Missing annex");
  const fragments = [
    ...annex.fragments,
    { id: "sites", text: sourceQuote, field: "section" },
  ];
  cut.current.offers = [row, ...cut.current.offers.slice(1)];
  cut.data.conditions = [
    ...sites.map((scope) => review({ scope, offer: row, scopeCitation })),
    ...cut.data.conditions.slice(1),
  ];
  const guide = {
    ...edition("alpha"),
    sourceUrl: "https://example.test/guide",
    fieldFragmentRefs: { code: ["guide-code"] },
  };
  const citation = {
    ...ref("scope"),
    fragmentId: "guide-code",
    sourceQuote: guide.code,
    extractionId: guide.extractionId,
    sourceUrl: guide.sourceUrl,
  };
  cut.data.editions = [guide];
  cut.data.publications = [
    { version: guide, citation, supersededByEditionId: null },
  ];
  cut.data.captures = [
    { ...annex, fragments },
    {
      ...capture(),
      sourceId: "guide",
      captureId: "guide",
      extractionId: guide.extractionId,
      institutionId: guide.institutionId,
      sourceUrl: guide.sourceUrl,
      fragments: [{ id: citation.fragmentId, field: "code", text: guide.code }],
    },
  ];
  const verified = provideOfferEvidenceBatch(
    cut.data,
    sites.map((scope) => ({ scope })),
    cut.current,
    Symbol(),
  );
  cut.data.links = verified.map(({ result, index }) => {
    if (result.status !== "ready") throw new Error("Missing sibling");
    const fragmentId = `link-${index}`;
    const sourceQuote =
      index === 0
        ? "Campus Norte, S1 de 2026-27 incluye F1."
        : "Anexo y centro Norte, S1 de 2026-27 incluyen F1.";
    fragments.push({ id: fragmentId, field: "section", text: sourceQuote });
    return {
      ...link(guide.editionId),
      reference: result.reference,
      citation: { ...ref("scope"), fragmentId, sourceQuote },
    };
  });
  return cut;
}

function otherSites(writer: Writer) {
  const result = read(writer, [{ scope: south }])[0]?.result;
  if (result?.status !== "ready") throw new Error("Missing South");
  return result.entries.flatMap((entry) =>
    entry.otherOffers.map((other) => other.reference.scope),
  );
}

it.each([
  { ...north, siteId: "annex" },
  { ...north, siteType: "centre" as const },
])(
  "preserves South when the same offer also links to $siteType $siteId",
  (twin) => {
    const cut = siblings(twin);
    const writer = createSiteWriter(cut);
    const first = writer.capture();
    expect(otherSites(writer)).toEqual([north, twin]);
    cut.data.links = cut.data.links.toReversed();
    writer.replace({ ...cut, sequence: 2 });
    expect(otherSites(writer)).toEqual([twin, north]);
    for (const scope of [north, twin, south])
      expect(current(writer, first, scope)).toBe(true);
    cut.data.links = cut.data.links.slice(1);
    writer.replace({ ...cut, sequence: 3 });
    expect(otherSites(writer)).toEqual([north]);
    expect(current(writer, first, south)).toBe(false);
    expect(current(writer, first, twin)).toBe(false);
    expect(current(writer, first, north)).toBe(true);
  },
);

it("ignores invalid sibling scopes and keeps conflicting links ambiguous across permutations", () => {
  const twin = { ...north, siteId: "annex" };
  const cut = siblings(twin);
  const writer = createSiteWriter(cut);
  const first = writer.capture();
  const bad = { ...north, siteId: " " };
  const invalid = {
    ...link("alpha"),
    reference: { scope: bad, revision: "other" },
  };
  cut.data.links = [invalid, ...cut.data.links];
  cut.data.conditions = [review({ scope: bad }), ...cut.data.conditions];
  writer.replace({ ...cut, sequence: 2 });
  expect(generation(writer, bad)).toBeNull();
  expect(current(writer, first, south)).toBe(true);
  expect(otherSites(writer)).toEqual([north, twin]);
  cut.data.links = [...cut.data.links, link("alpha")];
  writer.replace({ ...cut, sequence: 3 });
  expect(current(writer, first, south)).toBe(false);
  expect(selected(writer, "alpha")).toEqual([["alpha", "ambiguous_link"]]);
  expect(otherSites(writer)).toEqual([twin]);
  const duplicate = writer.capture();
  cut.data.links = cut.data.links.toReversed();
  writer.replace({ ...cut, sequence: 4 });
  expect(current(writer, duplicate, north)).toBe(true);
  expect(current(writer, duplicate, south)).toBe(true);
});

it("keeps a deadline permutation distinct from a change to the review", () => {
  const cut = fixture(),
    original = offer();
  const application = {
    key: "application",
    label: "Solicitud",
    startsAt: original.applicationOpensAt,
    endsAt: original.applicationClosesAt,
    sourceUrl: original.callSourceUrl,
    sourceQuote: original.callSourceQuote,
  };
  const row = {
    ...original,
    callDeadlines: [...original.callDeadlines, application],
  };
  const deadlines = [
    ...review().deadlines,
    {
      key: application.key,
      relation: "application" as const,
      citation: ref("call"),
    },
  ];
  cut.current.offers = [row, ...cut.current.offers.slice(1)];
  cut.data.conditions = [
    review({ offer: row, deadlines }),
    ...cut.data.conditions.slice(1),
  ];
  const writer = createSiteWriter(cut),
    first = writer.capture();
  function keys() {
    const result = read(writer)[0]?.result;
    if (result?.status !== "ready") throw new Error("Missing North");
    return result.citations.deadlines.map((d) => d.key);
  }
  expect(keys()).toEqual(["registration", "application"]);
  row.callDeadlines.reverse();
  writer.replace({ ...cut, sequence: 2 });
  expect(keys()).toEqual(["application", "registration"]);
  expect(current(writer, first)).toBe(true);
  cut.data.conditions = [
    review({ offer: row, deadlines: deadlines.slice(1) }),
    ...cut.data.conditions.slice(1),
  ];
  writer.replace({ ...cut, sequence: 3 });
  expect(current(writer, first)).toBe(false);
  expect(current(writer, first, south)).toBe(true);
});

it("preserves rule results across reorder and notices removal", () => {
  const cut = fixture();
  const rule: SiteCut["data"]["rules"][number] = {
    id: "period-rule",
    type: "period",
    status: "published",
    previousId: null,
    institutionId: north.originInstitutionId,
    degreeId: north.degreeId,
    centreId: null,
    studyPlanId: null,
    validFrom: "2026-01-01",
    validUntil: null,
    params: { compatible: { S1: ["S1"], S2: ["S2"] } },
    sourceUrl: ref("scope").sourceUrl,
    sourceQuote: "La docencia debe coincidir con el semestre de estancia.",
  };
  cut.data.rules = [rule, { ...rule, id: "other-rule" }];
  const writer = createSiteWriter(cut),
    first = writer.capture();
  cut.data.rules = cut.data.rules.toReversed();
  writer.replace({ ...cut, sequence: 2 });
  expect(read(writer)[0]?.result).toMatchObject({
    rules: [{ ruleId: "other-rule" }, { ruleId: "period-rule" }],
  });
  expect(current(writer, first)).toBe(true);
  cut.data.rules = [rule];
  writer.replace({ ...cut, sequence: 3 });
  expect(current(writer, first)).toBe(false);
});

it("isolates reviews and links for another degree or period sharing the same site", () => {
  const cut = siblings({ ...north, siteId: "annex" });
  const others: OfferScope[] = [
    { ...north, degreeId: "other" },
    { ...north, period: "S2" },
  ];
  const base = cut.data.conditions[0],
    source = cut.data.links[0];
  if (!base || !source) throw new Error("Missing North");
  cut.data.conditions = [
    ...cut.data.conditions,
    ...others.map((scope) => ({ ...base, scope })),
  ];
  cut.data.links = [
    ...cut.data.links,
    ...others.map((scope) => ({
      ...source,
      reference: { ...source.reference, scope },
    })),
  ];
  const writer = createSiteWriter(cut);
  const first = writer.capture();
  expect(selected(writer, "alpha")).toEqual([["alpha", "accredited"]]);
  for (const scope of others) {
    expect(read(writer, [{ scope }])[0]?.result).toMatchObject({
      reason: "context_changed",
    });
    expect(generation(writer, scope)).not.toBe(generation(writer, north));
  }
  cut.data.conditions = cut.data.conditions.toReversed();
  cut.data.links = cut.data.links.toReversed();
  writer.replace({ ...cut, sequence: 2 });
  for (const scope of [north, south, ...others])
    expect(current(writer, first, scope)).toBe(true);
});
