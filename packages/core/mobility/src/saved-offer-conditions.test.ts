import { describe, expect, it } from "vitest";
import {
  application,
  capture,
  context,
  independent,
  offer,
  ref,
  review,
  scope,
} from "../../../../tests/fixtures/offer-conditions.ts";
import { createOfferConditionsVerifier } from "./offer-conditions.ts";
import { createSavedOfferConditions } from "./saved-offer-conditions.ts";

const data = { asOf: "2026-10-01", context, offers: [offer()] };
const conflicting = review({ deadlines: [application] });

describe("saved offer conditions (M7-07)", () => {
  it("keeps the D39 revision without returning editorial evidence", () => {
    const checked = createOfferConditionsVerifier([review()], [capture()])(
      scope,
      data,
    );
    if (checked.status !== "accredited") throw new Error(checked.reason);
    const resolve = createSavedOfferConditions({
      reviews: [review()],
      captures: [capture()],
    });
    expect(resolve(scope, data)).toStrictEqual({
      status: "accredited",
      reference: checked.reference,
    });
  });

  it.each([
    [{ context: null, offers: [] }, "context_changed"],
    [{ context: { ...context, period: "S2" } }, "context_changed"],
    [{ context: { ...context, degreeId: "other" } }, "context_changed"],
    [{ offers: [] }, "unavailable"],
    [{ offers: [offer(), offer()] }, "ambiguous_offer"],
    [{ offers: [{ ...offer(), degreeId: "other" }] }, "scope_mismatch"],
    [{ offers: [{ ...offer(), sourceQuote: "" }] }, "invalid_offer_source"],
    [{ offers: [{ ...offer(), places: 3 }] }, "conditions_changed"],
  ] as const)(
    "checks context and row before editorial failures (%s)",
    (patch, reason) => {
      const resolve = createSavedOfferConditions({
        reviews: [conflicting],
        captures: [capture()],
      });
      expect(resolve(scope, { ...data, ...patch })).toStrictEqual({
        status: "not_analyzed",
        reason,
      });
    },
  );

  it("isolates reviews by site, type and semester within a single catalog row", () => {
    const south = { ...scope, siteId: "south" };
    const resolve = createSavedOfferConditions({
      reviews: [review(), review({ scope: south, scopeCitation: null })],
      captures: [capture()],
    });
    expect(resolve(scope, data).status).toBe("accredited");
    expect(resolve(south, data)).toStrictEqual({
      status: "not_analyzed",
      reason: "missing_citation",
    });
    expect(resolve({ ...scope, siteType: "centre" }, data)).toStrictEqual({
      status: "not_analyzed",
      reason: "missing_review",
    });
    expect(
      resolve(
        { ...scope, period: "S2" },
        { ...data, context: { ...context, period: "S2" } },
      ),
    ).toStrictEqual({ status: "not_analyzed", reason: "missing_review" });
  });

  it("rechecks a deadline-only closing date even when the positive revision stays the same", () => {
    const call = "Solicitud desde el 1 de septiembre. Plazos en el anexo.";
    const record = capture();
    for (const fragment of record.fragments)
      if (fragment.id === "call") fragment.text = call;
    const terms = () => ({
      ...offer(),
      applicationClosesAt: null,
      callSourceQuote: call,
    });
    const check = (deadline: typeof application | typeof independent) =>
      createSavedOfferConditions({
        reviews: [
          review({
            offer: terms(),
            callCitation: { ...ref("call"), sourceQuote: call },
            deadlines: [deadline],
          }),
        ],
        captures: [record],
      });
    const binding = check(application);
    const separate = check(independent);
    const early = { ...data, offers: [terms()], asOf: "2026-09-30" };
    const late = { ...early, asOf: "2026-10-01" };
    expect(binding(scope, early).status).toBe("accredited");
    expect(binding(scope, early)).toStrictEqual(separate(scope, early));
    expect(binding(scope, late)).toStrictEqual({
      status: "not_analyzed",
      reason: "expired",
    });
    expect(separate(scope, late).status).toBe("accredited");
  });

  it.each([
    { reviewDecision: "rejected" },
    { reviewDecidedAt: new Date("2026-08-02") },
    { normalizedTextSha256: "c".repeat(64) },
    { captureId: "another", sourceStatus: "blocked" },
    { captureId: "another", robotsStatus: "disallowed" },
    { captureId: "another", tdmReservation: "reserved" },
  ] as const)(
    "withholds a disputed citation across extractions (%j)",
    (change) => {
      const other = {
        ...capture(),
        ...change,
        extractionId: "other",
        fragments: [],
      };
      for (const captures of [
        [capture(), other],
        [other, capture()],
      ]) {
        const resolve = createSavedOfferConditions({
          reviews: [review()],
          captures,
        });
        expect(resolve(scope, data)).toStrictEqual({
          status: "not_analyzed",
          reason: "unreviewed_source",
        });
      }
    },
  );

  it("keeps coherent extractions and independent capture decisions", () => {
    const extra = {
      ...capture(),
      extractionId: "other",
      extractedAt: new Date("2026-07-02"),
      fragments: [],
    };
    const resolve = createSavedOfferConditions({
      reviews: [review()],
      captures: [
        capture(),
        extra,
        {
          ...extra,
          captureId: "another",
          extractionId: "third",
          reviewDecision: "rejected",
        },
      ],
    });
    expect(resolve(scope, data)).toStrictEqual(
      createSavedOfferConditions({
        reviews: [review()],
        captures: [capture()],
      })(scope, data),
    );
  });
});

const uuid = "aaaa0000-0000-4000-8000-000000000001";
const guid = "bbbb0000-0000-0000-0000-000000000002";

function parties(
  originInstitutionId: string,
  destinationInstitutionId: string,
) {
  const ids = { originInstitutionId, destinationInstitutionId };
  const key = { ...scope, ...ids };
  const row = { ...offer(), ...ids };
  const input = {
    ...data,
    context: { ...context, institutionId: originInstitutionId },
    offers: [row],
  };
  const conditions = {
    reviews: [review({ scope: key, offer: row })],
    captures: [{ ...capture(), institutionId: originInstitutionId }],
  };
  return { key, input, conditions };
}

it.each([null, undefined, 123])(
  "withholds a malformed destination (%s) even when the reviewed row agrees",
  (destinationInstitutionId) => {
    const { key, input, conditions } = parties(uuid, "destination");
    // Simulate malformed data entering both snapshots at runtime.
    for (const row of input.offers)
      Object.assign(row, { destinationInstitutionId });
    for (const entry of conditions.reviews)
      Object.assign(entry.offer, { destinationInstitutionId });
    const verify = createOfferConditionsVerifier(
      conditions.reviews,
      conditions.captures,
    );
    expect(verify(key, input)).toMatchObject({
      status: "not_analyzed",
      reason: "invalid_condition_identity",
    });
    expect(createSavedOfferConditions(conditions)(key, input)).toMatchObject({
      status: "not_analyzed",
      reason: "scope_mismatch",
    });
  },
);

it.each([
  [uuid, uuid.toUpperCase()],
  [uuid.toUpperCase(), uuid],
  [guid, guid.toUpperCase()],
  ["origin", "origin"],
])("withholds a single institution on both sides (%s, %s)", (from, to) => {
  const { key, input, conditions } = parties(from, to);
  const refusal = {
    status: "not_analyzed",
    reason: "invalid_condition_identity",
  };
  const verify = createOfferConditionsVerifier(
    conditions.reviews,
    conditions.captures,
  );
  expect(verify(key, input)).toStrictEqual(refusal);
  expect(createSavedOfferConditions(conditions)(key, input)).toStrictEqual(
    refusal,
  );
});

it.each([
  ["origin", "ORIGIN"],
  [uuid, "AAAA0000-0000-4000-8000-000000000002"],
])(
  "keeps literal positive matches for distinct parties (%s, %s)",
  (from, to) => {
    const { key, input, conditions } = parties(from, to);
    const resolve = createSavedOfferConditions(conditions);
    expect(resolve(key, input)).toMatchObject({
      status: "accredited",
      reference: { scope: key },
    });
    expect(
      resolve({ ...key, destinationInstitutionId: to.toLowerCase() }, input),
    ).toStrictEqual({ status: "not_analyzed", reason: "scope_mismatch" });
  },
);

it("keeps a disputed source owner literal across captures", () => {
  const { key, input, conditions } = parties(uuid, "destination");
  const rival = {
    ...capture(),
    extractionId: "other",
    captureId: "other",
    institutionId: uuid.toUpperCase(),
    fragments: [],
  };
  for (const captures of [
    [...conditions.captures, rival],
    [rival, ...conditions.captures],
  ]) {
    expect(
      createSavedOfferConditions({ ...conditions, captures })(key, input),
    ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_source" });
  }
});
