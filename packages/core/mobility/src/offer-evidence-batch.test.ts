import { expect, it, vi } from "vitest";
import {
  capture,
  context,
  offer,
  ref,
  review,
  scope,
} from "../../../../tests/fixtures/offer-conditions.ts";
import { createOfferConditionsVerifier } from "./offer-conditions.ts";
import { provideOfferEvidenceBatch } from "./offer-evidence-batch.ts";
import * as provider from "./offer-evidence-provider.ts";
import { offerScopeKey } from "./offer-scope.ts";

const south = {
  ...scope,
  offerId: "second",
  siteId: "south",
  period: "S2",
} as const;

function fixture(period: "S1" | "S2") {
  const annex = capture();
  function section(id: string, text: string) {
    annex.fragments.push({ id, text, field: "section" });
    return { ...ref("scope"), fragmentId: id, sourceQuote: text };
  }
  const southCitation = section("south", "Sede Sur ficticia, S2. Dos plazas.");
  const second = {
    ...offer(),
    id: south.offerId,
    destinationCentreId: south.siteId,
    sourceQuote: southCitation.sourceQuote,
  };
  const conditions = [
    review(),
    review({ scope: south, offer: second, scopeCitation: southCitation }),
  ];
  const current = {
    asOf: "2026-10-10",
    context: { ...context, period, centreId: null, studyPlanId: null },
    offers: [offer(), second],
  };
  const guide = {
    ...capture(),
    institutionId: scope.destinationInstitutionId,
    sourceUrl: "https://example.test/guide",
    sourceId: "guide",
    captureId: "guide",
    extractionId: "guide",
    fragments: [{ id: "code", field: "code", text: "F1" }],
  };
  const version = {
    editionId: "ed-north",
    courseId: "course-north",
    institutionId: guide.institutionId,
    academicYear: scope.academicYear,
    periodNormalized: scope.period,
    code: "F1",
    title: "Materia ficticia",
    status: "published" as const,
    publishedAt: new Date("2026-08-08"),
    sourceUrl: guide.sourceUrl,
    extractionId: guide.extractionId,
    fieldFragmentRefs: { code: ["code"] },
  };
  const identity = {
    extractionId: guide.extractionId,
    sourceUrl: guide.sourceUrl,
    fragmentId: "code",
    sourceQuote: "F1",
    reviewed: true,
  };
  const verified = createOfferConditionsVerifier(conditions, [annex])(scope, {
    ...current,
    context: { ...current.context, period: "S1" },
  });
  if (verified.status !== "accredited") throw new Error(verified.reason);

  const data = {
    conditions,
    captures: [annex, guide],
    editions: [{ ...version, periodRaw: "S1", languages: [] }],
    publications: [
      { version, supersededByEditionId: null, citation: identity },
    ],
    links: [
      {
        reference: verified.reference,
        courseId: version.courseId,
        editionId: version.editionId,
        guideExtractionId: guide.extractionId,
        citation: section("list-north", "La sede Norte ficticia incluye F1."),
      },
    ],
    teachingReviews: [],
    ruleReviews: [],
    rules: [],
    history: null,
  } satisfies provider.OfferEvidenceData;
  return { data, current };
}

it("preserves each request, result and position including duplicates and distinct failures", () => {
  const { data, current } = fixture("S1");
  const missing = { ...scope, offerId: "absent", siteId: "east" };
  const requests = [{ scope }, { scope: south }, { scope: missing }, { scope }];
  const reading = Symbol();
  const expected = provider.provideOfferEvidence(data, requests, current);
  const spy = vi.spyOn(provider, "provideOfferEvidence");
  try {
    expect(
      provideOfferEvidenceBatch(data, requests, current, reading),
    ).toStrictEqual(
      requests.map((request, index) => ({
        reading,
        index,
        request,
        result: expected[index],
      })),
    );
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(data, requests, current);
  } finally {
    spy.mockRestore();
  }
  expect(expected[1]).toStrictEqual({
    status: "not_analyzed",
    reason: "context_changed",
  });
  expect(expected[2]).toStrictEqual({
    status: "not_analyzed",
    reason: "missing_review",
  });
  expect(provideOfferEvidenceBatch(data, [], current, reading)).toStrictEqual(
    [],
  );
});

it("preserves omitted, empty, explicit, duplicate, variant and mixed selections", () => {
  const { data, current } = fixture("S1");
  const requests = [
    { scope },
    { scope, selection: [] },
    { scope, selection: ["ed-north"] },
    { scope, selection: ["ed-north", "ed-north"] },
    { scope, selection: ["ed-north", "ED-NORTH"] },
    { scope, selection: ["ed-north", ""] },
  ];
  const expected = provider.provideOfferEvidence(data, requests, current);
  const rows = provideOfferEvidenceBatch(data, requests, current, Symbol());
  expect(rows.map(({ request }) => request)).toStrictEqual(requests);
  expect(rows.map(({ result }) => result)).toStrictEqual(expected);
  expect(
    rows.map(({ result }) => result.status === "ready" && result.basis),
  ).toStrictEqual([
    "batch",
    "selection",
    "selection",
    "selection",
    "selection",
    "selection",
  ]);
  const mixed = rows[5]?.result;
  expect(mixed?.status).toBe("ready");
  if (mixed?.status !== "ready") throw new Error("Expected a checked offer");
  expect(mixed.entries).toHaveLength(2);
  expect(mixed.entries[0]?.result.status).toBe("accredited");
  expect(mixed.entries[1]).toStrictEqual({
    editionId: null,
    result: { status: "not_analyzed", reason: "missing_edition" },
    teaching: null,
    otherOffers: [],
  });
});

it("keeps request selections, offer revisions and citations detached from mutable inputs", () => {
  const { data, current } = fixture("S1");
  const request = { scope: { ...scope }, selection: ["ed-north", ""] };
  const reading = Symbol();
  const expected = structuredClone(
    provider.provideOfferEvidence(data, [request], current),
  );
  const saved = structuredClone(request);
  const rows = provideOfferEvidenceBatch(data, [request], current, reading);
  request.scope.siteId = "changed";
  request.selection[0] = "changed";
  data.conditions[0]?.offer.languages.push("es");
  current.offers[0]?.languages.push("fr");
  for (const fragment of data.captures[0]?.fragments ?? [])
    fragment.text = "Changed";
  expect(rows).toStrictEqual([
    { reading, index: 0, request: saved, result: expected[0] },
  ]);
});

it("keeps identical indices from independent periods paired when delivered in reverse", () => {
  const a = fixture("S1");
  const b = fixture("S2");
  const first = Symbol();
  const second = Symbol();
  const requests = [{ scope }, { scope: south }];
  const northFirst = provideOfferEvidenceBatch(
    a.data,
    requests,
    a.current,
    first,
  );
  const southFirst = provideOfferEvidenceBatch(
    b.data,
    requests.toReversed(),
    b.current,
    second,
  );
  const received = [...northFirst, ...southFirst].toReversed();
  expect(received.map(({ reading, index }) => [reading, index])).toStrictEqual([
    [second, 1],
    [second, 0],
    [first, 1],
    [first, 0],
  ]);
  for (const { reading, request, result } of received) {
    const current = reading === first ? a : b;
    expect(result).toStrictEqual(
      provider.provideOfferEvidence(
        current.data,
        [request],
        current.current,
      )[0],
    );
    if (result.status === "ready") {
      expect(offerScopeKey(result.reference.scope)).toBe(
        offerScopeKey(request.scope),
      );
      const checked = createOfferConditionsVerifier(
        current.data.conditions,
        current.data.captures,
      )(request.scope, current.current);
      expect(checked.status).toBe("accredited");
      if (checked.status !== "accredited") throw new Error(checked.reason);
      expect(result.reference.revision).toBe(checked.reference.revision);
    } else {
      expect(result).toStrictEqual({
        status: "not_analyzed",
        reason: "context_changed",
      });
    }
  }
});

it("rejects a provider with mismatched cardinality instead of forming a partial batch", () => {
  const { data, current } = fixture("S1");
  const spy = vi
    .spyOn(provider, "provideOfferEvidence")
    .mockReturnValueOnce([]);
  try {
    expect(() =>
      provideOfferEvidenceBatch(data, [{ scope }], current, Symbol()),
    ).toThrow("Offer evidence batch cardinality mismatch");
  } finally {
    spy.mockRestore();
  }
});

it("reads request and scope accessors once and preserves explicit empty selection", () => {
  const { data, current } = fixture("S1");
  let scopeReads = 0;
  let siteReads = 0;
  let selectionReads = 0;
  const { siteId, ...otherFields } = scope;
  const scopeWithGetter = Object.assign(
    new (class {
      get siteId() {
        return ++siteReads === 1 ? siteId : "changed";
      }
    })(),
    otherFields,
  );
  const request = {
    get scope() {
      scopeReads++;
      return scopeWithGetter;
    },
    get selection() {
      return ++selectionReads === 1 ? [] : undefined;
    },
  };
  const expected = { scope, selection: [] };
  const rows = provideOfferEvidenceBatch(data, [request], current, Symbol());
  expect([scopeReads, siteReads, selectionReads]).toStrictEqual([1, 1, 1]);
  expect(rows.map(({ request }) => request)).toStrictEqual([expected]);
  expect(rows.map(({ result }) => result)).toStrictEqual(
    provider.provideOfferEvidence(data, [expected], current),
  );
  expect(rows[0]?.result).toMatchObject({
    status: "ready",
    basis: "selection",
    entries: [],
  });
});

it("rejects a missing own request before calling the provider, even if inherited", () => {
  const { data, current } = fixture("S1");
  const request = { scope };
  const requests = Array<typeof request>(3);
  requests[0] = request;
  requests[2] = request;
  const spy = vi.spyOn(provider, "provideOfferEvidence");
  try {
    expect(() =>
      provideOfferEvidenceBatch(data, requests, current, Symbol()),
    ).toThrow("Missing offer evidence request at index 1");
    const parent = [request, request, request];
    Object.setPrototypeOf(requests, parent);
    expect(() =>
      provideOfferEvidenceBatch(data, requests, current, Symbol()),
    ).toThrow("Missing offer evidence request at index 1");
    expect(spy).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});

it("isolates each duplicate ordinal, including its scope and selection", () => {
  const { data, current } = fixture("S1");
  const request = { scope: { ...scope }, selection: ["ed-north"] };
  const rows = provideOfferEvidenceBatch(
    data,
    [request, request],
    current,
    Symbol(),
  );
  const [left, right] = rows;
  if (!left || !right) throw new Error("Missing duplicate ordinal");
  expect(left.request.scope).not.toBe(right.request.scope);
  expect(left.request.selection).not.toBe(right.request.selection);
  left.request.selection = [];
  expect(right.request).toStrictEqual(request);
  expect(right.result).toStrictEqual(
    provider.provideOfferEvidence(data, [request], current)[0],
  );
});
