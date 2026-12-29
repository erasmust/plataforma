import { beforeEach, expect, it, vi } from "vitest";
import {
  application,
  capture as baseCapture,
  context as baseContext,
  offer as baseOffer,
  scope as baseScope,
  independent,
  item,
  ref,
  review,
} from "../../../../tests/fixtures/offer-conditions.ts";
import {
  adaptExactSavedOfferConditions,
  assignmentDigests,
  buildSyntheticExactScenario,
  createInMemorySavedOfferStore,
  createSyntheticActor,
  floorMicrosToDate,
  SAVED_OFFER_EXACT_CUT_US,
} from "../../../../tests/fixtures/saved-offer-exact-instants.ts";
import { createOfferConditionsVerifier } from "./offer-conditions.ts";
import {
  createSavedOfferService,
  createSavedOfferTrial,
} from "./saved-offer.ts";
import {
  createSavedOfferConditions,
  createSavedOfferReview,
  type SavedOfferConditions,
  type SavedOfferConfirmationInstant,
} from "./saved-offer-conditions.ts";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  listOffers: vi.fn(),
  recordAuditEvent: vi.fn(),
}));

vi.mock("@ea/audit", () => ({ recordAuditEvent: mocks.recordAuditEvent }));
vi.mock("@ea/db", async (load) => ({
  ...(await load<typeof import("@ea/db")>()),
  getDb: mocks.getDb,
}));
vi.mock("@ea/institutions", async (load) => ({
  ...(await load<typeof import("@ea/institutions")>()),
  listOffers: mocks.listOffers,
}));

const first = createSyntheticActor("fix-owner-a");
const second = createSyntheticActor("fix-owner-b");
const visitor = { kind: "visitor" } as const;
const nonexistentId = "88888888-8888-4888-8888-888888888888";
const t = SAVED_OFFER_EXACT_CUT_US;
const nowAtT = floorMicrosToDate(t);

beforeEach(() => {
  mocks.getDb.mockReset();
  mocks.listOffers.mockReset();
  mocks.recordAuditEvent.mockReset();
});

function mountStore(
  scenario: ReturnType<typeof buildSyntheticExactScenario>,
  offer = scenario.north.offer,
) {
  const store = createInMemorySavedOfferStore({
    [first.userId]: scenario.context,
    [second.userId]: scenario.context,
  });
  mocks.getDb.mockReturnValue(store.db);
  mocks.listOffers.mockResolvedValue([offer]);
  return store;
}

function evalNorth(
  scenario: ReturnType<typeof buildSyntheticExactScenario>,
  conditions: SavedOfferConditions,
  offer = scenario.north.offer,
  asOf = "2026-11-20",
  observedAtMs?: number,
) {
  return createSavedOfferConditions(conditions)(
    scenario.north.scope,
    { offers: [offer], context: scenario.context, asOf },
    observedAtMs,
  );
}

function confirmedFor(
  scenario: ReturnType<typeof buildSyntheticExactScenario>,
  overrides?: Partial<
    Extract<SavedOfferConfirmationInstant, { status: "confirmed" }>
  >,
): Extract<SavedOfferConfirmationInstant, { status: "confirmed" }> {
  return {
    reference: structuredClone(scenario.north.reference),
    head: scenario.north.reference.revision,
    status: "confirmed",
    revision: scenario.north.reference.revision,
    deadlineAssignments: null,
    confirmedAt: scenario.north.confirmedAt,
    reviewPins: structuredClone(scenario.reviewPins),
    ...overrides,
  };
}

function buildDeadlineFixtures(
  scenario: ReturnType<typeof buildSyntheticExactScenario>,
) {
  const deadlineCapture = {
    ...structuredClone(scenario.capture),
    extractionId: "extraction-deadline",
    captureId: "capture-deadline",
    reviewDecidedAt: floorMicrosToDate(t + 1n),
    extractedAt: floorMicrosToDate(t - 50n),
    fragments: [
      { id: "item-deadline", field: "section", text: item.sourceQuote },
    ],
  };
  const offerWithDeadline = {
    ...scenario.north.offer,
    applicationClosesAt: null,
    callDeadlines: [{ ...item, endsAt: "2026-12-15" }],
  };
  const deadlineRef = {
    ...ref("item"),
    extractionId: deadlineCapture.extractionId,
    fragmentId: "item-deadline",
  };
  const reviewApp = review({
    scope: scenario.north.scope,
    offer: offerWithDeadline,
    deadlines: [{ ...application, citation: deadlineRef }],
  });
  const reviewIndep = review({
    scope: scenario.north.scope,
    offer: offerWithDeadline,
    deadlines: [
      { ...independent, citation: { ...deadlineRef, procedureId: "proc-1" } },
    ],
  });
  return { deadlineCapture, offerWithDeadline, reviewApp, reviewIndep };
}

function makeDeadlineConditions(
  scenario: ReturnType<typeof buildSyntheticExactScenario>,
  deadlineCapture: ReturnType<typeof buildDeadlineFixtures>["deadlineCapture"],
  rev: ReturnType<typeof buildDeadlineFixtures>["reviewApp"],
  reference: ReturnType<
    typeof buildSyntheticExactScenario
  >["north"]["reference"],
  deadlineAssignments: string | null,
  confirmedAt: bigint,
  includeDeadlinePin: boolean,
): SavedOfferConditions {
  const observedAt = t + 10n;
  const deadlineReview = {
    id: "review-deadline-1",
    captureId: deadlineCapture.captureId,
    decision: "published" as const,
    decidedAt: t + 1n,
  };
  const deadlinePin = {
    role: `deadline:${item.key}` as const,
    extractionId: deadlineCapture.extractionId,
    captureId: deadlineCapture.captureId,
    fragmentId: "item-deadline",
    textFingerprint: deadlineCapture.normalizedTextSha256 ?? "",
    reviewId: deadlineReview.id,
    reviewDecidedAt: deadlineReview.decidedAt,
  };
  return {
    reviews: [rev],
    captures: [scenario.capture, deadlineCapture],
    exactInstants: {
      observedAt,
      confirmations: [
        {
          reference,
          head: reference.revision,
          status: "confirmed",
          revision: reference.revision,
          deadlineAssignments,
          confirmedAt,
          reviewPins: includeDeadlinePin
            ? [...scenario.reviewPins, deadlinePin]
            : scenario.reviewPins,
        },
      ],
      captures: [
        scenario.exactCapture,
        {
          extractionId: deadlineCapture.extractionId,
          captureId: deadlineCapture.captureId,
          capturedAt: t - 100n,
          extractedAt: t - 50n,
          reviewDecidedAt: t + 1n,
          reviewId: deadlineReview.id,
        },
      ],
      latestReviews: [scenario.latestReview, deadlineReview],
      reviewHistory: {
        observedAt,
        completeCaptureIds: [
          scenario.capture.captureId,
          deadlineCapture.captureId,
        ],
        decisions: [scenario.latestReview, deadlineReview],
      },
    },
  };
}

function buildDeadlineScenario(
  scenario: ReturnType<typeof buildSyntheticExactScenario>,
  confirmedAt: bigint,
  includeDeadlinePin: boolean,
) {
  const { deadlineCapture, offerWithDeadline, reviewApp, reviewIndep } =
    buildDeadlineFixtures(scenario);
  // Fixed D39 vectors for the original row and the identified procedure.
  const appRef = {
    scope: scenario.north.scope,
    revision:
      "42c9f53c3d5909aa329518298f811b530974f0772e7b2e6515acae6b150f08b0",
  };
  const indepRef = {
    scope: scenario.north.scope,
    revision:
      "57ffa5e0e1c080a5b2a94a40085acf901c499cbebeda957479a4e2dda1851b89",
  };
  for (const [rev, reference, assignments] of [
    [reviewApp, appRef, assignmentDigests.application],
    [reviewIndep, indepRef, assignmentDigests.identified],
  ] as const) {
    const verify = createSavedOfferReview({
      reviews: [rev],
      captures: [scenario.capture, deadlineCapture],
    });
    expect(
      verify(scenario.north.scope, {
        offers: [offerWithDeadline],
        context: scenario.context,
        asOf: "2026-11-20",
      }),
    ).toStrictEqual({
      status: "accredited",
      reference,
      deadlines: { baseRevision: appRef.revision, assignments },
    });
  }
  return {
    observedAt: t + 10n,
    offerWithDeadline,
    appCond: makeDeadlineConditions(
      scenario,
      deadlineCapture,
      reviewApp,
      appRef,
      assignmentDigests.application,
      confirmedAt,
      includeDeadlinePin,
    ),
    indepCond: makeDeadlineConditions(
      scenario,
      deadlineCapture,
      reviewIndep,
      indepRef,
      assignmentDigests.identified,
      confirmedAt,
      includeDeadlinePin,
    ),
  };
}

it("D1: rejects earlier confirmation for same scope when offer revision changed", async () => {
  const rev1 = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t - 10n,
  });
  const rev2Offer = { ...rev1.north.offer, places: 9 };
  const rev2Review = { ...rev1.north.review, offer: rev2Offer };
  const conditions: SavedOfferConditions = {
    ...adaptExactSavedOfferConditions(rev1),
    reviews: [rev2Review],
  };

  expect(evalNorth(rev1, conditions, rev2Offer)).toStrictEqual({
    status: "not_analyzed",
    reason: "unreviewed_assertion",
  });
  const store = mountStore(rev1, rev2Offer);
  expect(
    await createSavedOfferService(conditions).save(
      first,
      rev1.north.scope,
      nowAtT,
    ),
  ).toStrictEqual({ ok: false, error: "unavailable" });
  expect(store.rows).toHaveLength(0);
});

it("D1: rejects pending, withdrawn, obsolete head and unpinned or mismatched review pins", () => {
  const scenario = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
  });
  const badConfirmations: SavedOfferConfirmationInstant[] = [
    {
      reference: scenario.north.reference,
      head: scenario.north.reference.revision,
      status: "pending",
    },
    {
      reference: scenario.north.reference,
      head: scenario.north.reference.revision,
      status: "withdrawn",
    },
    confirmedFor(scenario, { head: "newer-editorial-head" }),
    confirmedFor(scenario, { reviewPins: [] }),
    confirmedFor(scenario, {
      reviewPins: [
        { ...scenario.reviewPin, reviewId: "review-older" },
        ...scenario.reviewPins.slice(1),
      ],
    }),
    confirmedFor(scenario, {
      reviewPins: [
        {
          ...scenario.reviewPin,
          reviewDecidedAt: scenario.reviewPin.reviewDecidedAt - 1n,
        },
        ...scenario.reviewPins.slice(1),
      ],
    }),
  ];
  for (const confirmation of badConfirmations) {
    const cond = adaptExactSavedOfferConditions(scenario, {
      confirmations: [confirmation],
    });
    expect(evalNorth(scenario, cond)).toStrictEqual({
      status: "not_analyzed",
      reason: "unreviewed_assertion",
    });
  }
});

it("D2: fails closed when exactInstants.captures is omitted on future or inverted sub-ms captures", async () => {
  const futureReview = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t - 10n,
    capturedAt: t - 200n,
    extractedAt: t - 100n,
    reviewDecidedAt: t + 100n,
  });
  mountStore(futureReview);
  const noCaptures = adaptExactSavedOfferConditions(futureReview, {
    includeExactCaptures: false,
  });
  expect(
    await createSavedOfferService(noCaptures).save(
      first,
      futureReview.north.scope,
      nowAtT,
    ),
  ).toStrictEqual({ ok: false, error: "unavailable" });

  const inverted = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
    capturedAt: t - 100n,
    extractedAt: t - 10n,
    reviewDecidedAt: t - 11n,
  });
  mountStore(inverted);
  expect(
    await createSavedOfferService(
      adaptExactSavedOfferConditions(inverted, { includeExactCaptures: false }),
    ).save(first, inverted.north.scope, nowAtT),
  ).toStrictEqual({ ok: false, error: "unavailable" });
});

it("D2: fails closed when latestReviews or reviewHistory is missing or mismatched", () => {
  const valid = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
  });
  const missingCases = [
    adaptExactSavedOfferConditions(valid, { latestReviews: null }),
    adaptExactSavedOfferConditions(valid, { reviewHistory: null }),
    adaptExactSavedOfferConditions(valid, {
      reviewHistory: {
        observedAt: t - 1n,
        completeCaptureIds: [valid.capture.captureId],
        decisions: [valid.latestReview],
      },
    }),
  ];
  for (const cond of missingCases) {
    expect(evalNorth(valid, cond)).toStrictEqual({
      status: "not_analyzed",
      reason: "unreviewed_source",
    });
  }
});

it("D3: rejects blank reviewId and sibling extractions omitted from exactInstants.captures", () => {
  const scenario = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
  });
  for (const reviewId of [null, "", "   "] as const) {
    const cond = adaptExactSavedOfferConditions(scenario, {
      captures: [{ ...scenario.exactCapture, reviewId }],
    });
    expect(evalNorth(scenario, cond)).toStrictEqual({
      status: "not_analyzed",
      reason: "unreviewed_source",
    });
  }
  const siblingRecord = {
    ...structuredClone(scenario.capture),
    extractionId: "extraction-sibling-omitted",
    fragments: [],
  };
  expect(
    evalNorth(
      scenario,
      adaptExactSavedOfferConditions(scenario, {
        extraCaptures: [siblingRecord],
        captures: [scenario.exactCapture],
      }),
    ),
  ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_source" });
});

it("D3: rejects incomplete completeCaptureIds, tied/rejected rival decisions and shared reviewId", () => {
  const scenario = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
  });
  const rivalDecision = {
    id: "review-rejected-tie",
    captureId: scenario.capture.captureId,
    decision: "rejected" as const,
    decidedAt: scenario.latestReview.decidedAt,
  };
  const sharedReviewId = {
    id: scenario.latestReview.id,
    captureId: "capture-other",
    decision: "published" as const,
    decidedAt: scenario.latestReview.decidedAt,
  };
  const invalidCases = [
    adaptExactSavedOfferConditions(scenario, {
      reviewHistory: {
        observedAt: t,
        completeCaptureIds: [],
        decisions: [scenario.latestReview],
      },
    }),
    adaptExactSavedOfferConditions(scenario, {
      reviewHistory: {
        observedAt: t,
        completeCaptureIds: [scenario.capture.captureId],
        decisions: [scenario.latestReview, rivalDecision],
      },
    }),
    adaptExactSavedOfferConditions(scenario, {
      latestReviews: [scenario.latestReview, sharedReviewId],
    }),
  ];
  for (const cond of invalidCases) {
    expect(evalNorth(scenario, cond)).toStrictEqual({
      status: "not_analyzed",
      reason: "unreviewed_source",
    });
  }
});

it("D4a & D4b: rejects mismatched clock before expired and rejects out-of-range capturedAt", async () => {
  const scenario = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
  });
  mountStore(scenario);
  const trial = createSavedOfferTrial();
  const conditions = adaptExactSavedOfferConditions(scenario);
  const saved = await trial(conditions).save(
    first,
    scenario.north.scope,
    nowAtT,
  );
  if (!saved.ok) throw new Error(saved.error);

  const mismatchedExpiredNow = new Date("2026-12-20T12:00:00.000Z");
  expect(
    await trial(conditions).get(
      first,
      saved.selection.id,
      mismatchedExpiredNow,
    ),
  ).toStrictEqual({
    ok: true,
    selection: { ...saved.selection, reason: "unreviewed_source" },
  });
  expect(
    evalNorth(
      scenario,
      conditions,
      scenario.north.offer,
      "2026-11-20",
      nowAtT.getTime() + 1,
    ),
  ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_source" });

  const extremeCaptured = adaptExactSavedOfferConditions(scenario, {
    captures: [
      { ...scenario.exactCapture, capturedAt: -100_000_000_000_000_000_000n },
    ],
  });
  expect(evalNorth(scenario, extremeCaptured)).toStrictEqual({
    status: "not_analyzed",
    reason: "unreviewed_source",
  });
});

it("D4c (isolated contract boundary): default now fails closed rather than substituting observedAt", async () => {
  const scenario = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
  });
  const longOpenOffer = {
    ...scenario.north.offer,
    applicationClosesAt: "2027-08-31",
  };
  const checked = createOfferConditionsVerifier(
    [{ ...scenario.north.review, offer: longOpenOffer }],
    [scenario.capture],
  )(scenario.north.scope, {
    offers: [longOpenOffer],
    context: scenario.context,
    asOf: "2026-11-20",
  });
  if (checked.status !== "accredited") throw new Error(checked.reason);
  const syncedCond = adaptExactSavedOfferConditions(scenario, {
    confirmations: [
      {
        reference: checked.reference,
        head: checked.reference.revision,
        status: "confirmed",
        revision: checked.reference.revision,
        deadlineAssignments: null,
        confirmedAt: t,
        reviewPins: scenario.reviewPins,
      },
    ],
  });
  syncedCond.reviews = [{ ...scenario.north.review, offer: longOpenOffer }];
  mountStore(scenario, longOpenOffer);
  const trial = createSavedOfferTrial();
  const saved = await trial(syncedCond).save(
    first,
    scenario.north.scope,
    nowAtT,
  );
  if (!saved.ok) throw new Error(saved.error);
  expect(await trial(syncedCond).get(first, saved.selection.id)).toStrictEqual({
    ok: true,
    selection: { ...saved.selection, reason: "unreviewed_source" },
  });
});

function buildLiteralScopeFixture() {
  const lowerScope = { ...baseScope, siteId: "north" };
  const upperScope = { ...baseScope, siteId: "NORTH" };
  const oct1Us = 1_790_856_000_000_000n;
  const rec = {
    ...baseCapture(),
    extractedAt: floorMicrosToDate(oct1Us - 20n),
    reviewDecidedAt: floorMicrosToDate(oct1Us - 10n),
  };
  const reviews = [
    review({ scope: lowerScope }),
    review({ scope: upperScope }),
  ];
  const data = {
    asOf: "2026-10-01",
    context: baseContext,
    offers: [baseOffer()],
  };
  const baseVerify = createOfferConditionsVerifier(reviews, [rec]);
  const lowerRes = baseVerify(lowerScope, data);
  const upperRes = baseVerify(upperScope, data);
  if (lowerRes.status !== "accredited" || upperRes.status !== "accredited")
    throw new Error("expected accredited literal scopes");
  const head = {
    id: "review-oct-1",
    captureId: rec.captureId,
    decision: "published" as const,
    decidedAt: oct1Us - 10n,
  };
  const fragments = ["scope", "agreement", "call", "item"] as const;
  const pins = fragments.map((fragmentId) => ({
    role:
      fragmentId === "item" ? (`deadline:${item.key}` as const) : fragmentId,
    extractionId: rec.extractionId,
    captureId: rec.captureId,
    fragmentId,
    textFingerprint: rec.normalizedTextSha256 ?? "",
    reviewId: head.id,
    reviewDecidedAt: head.decidedAt,
  }));
  return {
    lowerScope,
    upperScope,
    oct1Us,
    rec,
    reviews,
    data,
    lowerRes,
    upperRes,
    head,
    pins,
  };
}

it("D5a: preserves distinct non-UUID literal scopes and rejects UUID case aliases", () => {
  const fx = buildLiteralScopeFixture();
  const confirm = (res: typeof fx.lowerRes) => ({
    reference: res.reference,
    head: res.reference.revision,
    status: "confirmed" as const,
    revision: res.reference.revision,
    deadlineAssignments: assignmentDigests.independent,
    confirmedAt: fx.oct1Us,
    reviewPins: fx.pins,
  });
  const withExact = createSavedOfferConditions({
    reviews: fx.reviews,
    captures: [fx.rec],
    exactInstants: {
      observedAt: fx.oct1Us,
      confirmations: [confirm(fx.lowerRes), confirm(fx.upperRes)],
      captures: [
        {
          extractionId: fx.rec.extractionId,
          captureId: fx.rec.captureId,
          capturedAt: fx.oct1Us - 30n,
          extractedAt: fx.oct1Us - 20n,
          reviewDecidedAt: fx.oct1Us - 10n,
          reviewId: fx.head.id,
        },
      ],
      latestReviews: [fx.head],
      reviewHistory: {
        observedAt: fx.oct1Us,
        completeCaptureIds: [fx.rec.captureId],
        decisions: [fx.head],
      },
    },
  });
  expect(withExact(fx.lowerScope, fx.data)).toStrictEqual({
    status: "accredited",
    reference: fx.lowerRes.reference,
  });
  expect(withExact(fx.upperScope, fx.data)).toStrictEqual({
    status: "accredited",
    reference: fx.upperRes.reference,
  });
});

it("D5a & D5b: rejects UUID alias collision and fails closed on malformed runtime inputs", () => {
  const scenario = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
  });
  const upperSite = scenario.north.scope.siteId.toUpperCase();
  expect(upperSite).not.toBe(scenario.north.scope.siteId);
  const aliasCond = adaptExactSavedOfferConditions(scenario, {
    confirmations: [
      confirmedFor(scenario),
      confirmedFor(scenario, {
        reference: {
          ...scenario.north.reference,
          scope: { ...scenario.north.scope, siteId: upperSite },
        },
      }),
    ],
  });
  expect(evalNorth(scenario, aliasCond)).toStrictEqual({
    status: "not_analyzed",
    reason: "unreviewed_assertion",
  });

  const malformed = adaptExactSavedOfferConditions(scenario, {
    captures: [
      { ...scenario.exactCapture, captureId: null as unknown as string },
    ],
  });
  expect(evalNorth(scenario, malformed)).toStrictEqual({
    status: "not_analyzed",
    reason: "unreviewed_source",
  });
});

it("checks Europe/Madrid midnight boundary with exactInstants", () => {
  const beforeMidnightUs = 1_795_215_599_999_999n;
  const atMidnightUs = beforeMidnightUs + 1n;
  const beforeSc = buildSyntheticExactScenario({
    observedAt: beforeMidnightUs,
    northConfirmedAt: beforeMidnightUs,
  });
  const afterSc = buildSyntheticExactScenario({
    observedAt: atMidnightUs,
    northConfirmedAt: atMidnightUs,
  });
  expect(
    evalNorth(
      beforeSc,
      adaptExactSavedOfferConditions(beforeSc),
      beforeSc.north.offer,
      "2026-11-20",
    ).status,
  ).toBe("accredited");
  expect(
    evalNorth(
      beforeSc,
      adaptExactSavedOfferConditions(beforeSc),
      beforeSc.north.offer,
      "2026-11-21",
    ),
  ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_source" });
  expect(
    evalNorth(
      afterSc,
      adaptExactSavedOfferConditions(afterSc),
      afterSc.north.offer,
      "2026-11-21",
    ).status,
  ).toBe("accredited");
});

it("checks callDeadlines review pins, compareSavedOffer reassignment and actor negative controls", async () => {
  const base = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
  });
  const lateDeadline = buildDeadlineScenario(base, t, true);
  expect(
    evalNorth(base, lateDeadline.appCond, lateDeadline.offerWithDeadline),
  ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_assertion" });

  const missingPin = buildDeadlineScenario(base, t + 5n, false);
  expect(
    evalNorth(base, missingPin.appCond, missingPin.offerWithDeadline),
  ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_assertion" });

  const valid = buildDeadlineScenario(base, t + 5n, true);
  const nowPlus10 = floorMicrosToDate(valid.observedAt);
  const store = mountStore(base, valid.offerWithDeadline);
  const trial = createSavedOfferTrial();
  const saved = await trial(valid.appCond).save(
    first,
    base.north.scope,
    nowPlus10,
  );
  if (!saved.ok) throw new Error(saved.error);
  expect(
    await trial(valid.indepCond).get(first, saved.selection.id, nowPlus10),
  ).toStrictEqual({
    ok: true,
    selection: { ...saved.selection, reason: "changed" },
  });

  const api = trial(valid.appCond);
  expect(await api.remove(second, saved.selection.id, nowPlus10)).toStrictEqual(
    { ok: false, error: "forbidden" },
  );
  expect(await api.remove(first, nonexistentId, nowPlus10)).toStrictEqual({
    ok: false,
    error: "forbidden",
  });
  expect(store.rows).toHaveLength(1);
  expect(await api.save(visitor, base.north.scope, nowPlus10)).toStrictEqual({
    ok: false,
    error: "unauthenticated",
  });
  expect(await api.get(visitor, saved.selection.id, nowPlus10)).toStrictEqual({
    ok: false,
    error: "unauthenticated",
  });
  expect(await api.list(visitor, nowPlus10)).toStrictEqual({
    ok: false,
    error: "unauthenticated",
  });
  expect(
    await api.remove(visitor, saved.selection.id, nowPlus10),
  ).toStrictEqual({ ok: false, error: "unauthenticated" });
});
