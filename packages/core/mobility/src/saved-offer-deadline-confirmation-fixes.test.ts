import { beforeEach, expect, it, vi } from "vitest";
import {
  application,
  capture as baseCapture,
  context as baseContext,
  offer as baseOffer,
  scope as baseScope,
  independent,
  item,
  other,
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
  projectLegacySavedOfferConditions,
  SAVED_OFFER_EXACT_CUT_US,
} from "../../../../tests/fixtures/saved-offer-exact-instants.ts";
import { createOfferConditionsVerifier } from "./offer-conditions.ts";
import type { PublicSourceCaptureRecord } from "./reviewed-assertion.ts";
import { createSavedOfferTrial } from "./saved-offer.ts";
import {
  createSavedOfferConditions,
  createSavedOfferReview,
  type SavedOfferCitationPin,
  type SavedOfferConditions,
  type SavedOfferConfirmationInstant,
  type SavedOfferExactInstants,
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

const first = createSyntheticActor("fix-c-owner-a");
const second = createSyntheticActor("fix-c-owner-b");
const t = SAVED_OFFER_EXACT_CUT_US;
const nowAtT = floorMicrosToDate(t);
const dec20Us = 1_797_768_000_000_500n; // 2026-12-20T12:00:00.000500Z
const nowDec20 = floorMicrosToDate(dec20Us);

type ConfirmedInstant = Extract<
  SavedOfferConfirmationInstant,
  { status: "confirmed" }
>;
type Scenario = ReturnType<typeof buildSyntheticExactScenario>;

beforeEach(() => {
  mocks.getDb.mockReset();
  mocks.listOffers.mockReset();
  mocks.recordAuditEvent.mockReset();
});

function mountStore(scenario: Scenario, offers = [scenario.north.offer]) {
  const store = createInMemorySavedOfferStore({
    [first.userId]: scenario.context,
    [second.userId]: scenario.context,
  });
  mocks.getDb.mockReturnValue(store.db);
  mocks.listOffers.mockResolvedValue(offers);
  return store;
}

function evalOffer(
  scope: Scenario["north"]["scope"],
  context: Scenario["context"],
  conditions: SavedOfferConditions,
  offers: readonly Scenario["north"]["offer"][],
  asOf = "2026-11-20",
  observedAtMs?: number,
) {
  return createSavedOfferConditions(conditions)(
    scope,
    { offers, context, asOf },
    observedAtMs,
  );
}

function pinsFor(
  cap: PublicSourceCaptureRecord,
  reviewId: string,
  reviewDecidedAt: bigint,
  fragments: readonly [SavedOfferCitationPin["role"], string][],
): SavedOfferCitationPin[] {
  return fragments.map(([role, fragmentId]) => ({
    role,
    extractionId: cap.extractionId,
    captureId: cap.captureId,
    fragmentId,
    textFingerprint: cap.normalizedTextSha256 ?? "",
    reviewId,
    reviewDecidedAt,
  }));
}

function confirmExact(
  reference: Scenario["north"]["reference"],
  deadlineAssignments: string | null,
  confirmedAt: bigint,
  reviewPins: readonly SavedOfferCitationPin[],
): ConfirmedInstant {
  return {
    reference,
    head: reference.revision,
    status: "confirmed",
    revision: reference.revision,
    deadlineAssignments,
    confirmedAt,
    reviewPins,
  };
}

function reviewLoneDeadline(
  scenario: Scenario,
  offerWithDeadline: Scenario["north"]["offer"],
  relation: typeof application | typeof independent,
) {
  const rev = review({
    scope: scenario.north.scope,
    offer: offerWithDeadline,
    deadlines: [{ ...relation, citation: ref("item") }],
  });
  const checked = createSavedOfferReview({
    reviews: [rev],
    captures: [scenario.capture],
  })(scenario.north.scope, {
    offers: [offerWithDeadline],
    context: scenario.context,
    asOf: "2026-11-20",
  });
  if (checked.status !== "accredited")
    throw new Error(`expected accredited review: ${checked.reason}`);
  // Historical D39 vector without procedure identities, identical for both relations.
  const reference = {
    scope: scenario.north.scope,
    revision:
      "6227fe10ffa3536e3ff354549e92aada2dd21735374199fcf9881314bf93f884",
  };
  expect(checked.reference).toStrictEqual(reference);
  expect(checked.deadlines?.assignments).toBe(
    assignmentDigests[relation.relation],
  );
  return { rev, checked, reference };
}

function evalLone(
  bundle: ReturnType<typeof buildLoneDeadlineBundle>,
  cond: SavedOfferConditions,
  asOf: string,
  now: Date,
) {
  return evalOffer(
    bundle.scenario.north.scope,
    bundle.scenario.context,
    cond,
    [bundle.offerWithDeadline],
    asOf,
    now.getTime(),
  );
}

function buildLoneDeadlineBundle(observedAt: bigint) {
  const scenario = buildSyntheticExactScenario({
    observedAt,
    northConfirmedAt: observedAt,
  });
  const offerWithDeadline = {
    ...scenario.north.offer,
    applicationOpensAt: "2026-09-01",
    applicationClosesAt: null,
    agreementValidUntil: "2027-06-30",
    callDeadlines: [{ ...item, startsAt: "2026-09-01", endsAt: "2026-12-15" }],
  };
  const app = reviewLoneDeadline(scenario, offerWithDeadline, application);
  const indep = reviewLoneDeadline(scenario, offerWithDeadline, independent);
  const allPins = [
    ...scenario.reviewPins,
    {
      ...scenario.reviewPin,
      role: `deadline:${item.key}` as const,
      fragmentId: "item",
    },
  ];
  const appConfirm = confirmExact(
    app.reference,
    assignmentDigests.application,
    observedAt,
    allPins,
  );
  const indepConfirm = confirmExact(
    indep.reference,
    assignmentDigests.independent,
    observedAt,
    allPins,
  );
  const withReview = (
    rev: typeof app.rev,
    confirmation: SavedOfferConfirmationInstant,
  ): SavedOfferConditions => ({
    ...adaptExactSavedOfferConditions(scenario, {
      observedAt,
      confirmations: [confirmation],
    }),
    reviews: [rev],
  });
  return {
    scenario,
    offerWithDeadline,
    appReviewed: app.checked,
    indepReviewed: indep.checked,
    appConfirm,
    reviewApp: app.rev,
    appWithAppConfirm: withReview(app.rev, appConfirm),
    indepWithAppConfirm: withReview(indep.rev, appConfirm),
    indepWithIndepConfirm: withReview(indep.rev, indepConfirm),
    appWithIndepConfirm: withReview(app.rev, indepConfirm),
    withReview,
  };
}

it("F1 (app -> indep): blocks application confirmation from accrediting independent on valid date while preserving D39", async () => {
  const nov = buildLoneDeadlineBundle(t);
  expect(nov.appReviewed.reference).toStrictEqual(nov.indepReviewed.reference);
  expect(nov.appReviewed.deadlines?.assignments).toBeTruthy();
  expect(nov.indepReviewed.deadlines?.assignments).toBeTruthy();
  expect(nov.appReviewed.deadlines?.assignments).not.toBe(
    nov.indepReviewed.deadlines?.assignments,
  );

  const store = mountStore(nov.scenario, [nov.offerWithDeadline]);
  const trial = createSavedOfferTrial();
  expect(
    evalOffer(
      nov.scenario.north.scope,
      nov.scenario.context,
      nov.indepWithAppConfirm,
      [nov.offerWithDeadline],
      "2026-11-20",
      nowAtT.getTime(),
    ),
  ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_assertion" });
  expect(
    await trial(nov.indepWithAppConfirm).save(
      first,
      nov.scenario.north.scope,
      nowAtT,
    ),
  ).toStrictEqual({ ok: false, error: "unavailable" });
  expect(store.rows).toHaveLength(0);

  const savedApp = await trial(nov.appWithAppConfirm).save(
    first,
    nov.scenario.north.scope,
    nowAtT,
  );
  expect(savedApp).toMatchObject({
    ok: true,
    selection: { original: nov.appReviewed.reference, reason: null },
  });
});

it("F1 (app -> indep): blocks expired application confirmation on 2026-12-20 and allows genuine independent recovery", async () => {
  const nov = buildLoneDeadlineBundle(t);
  mountStore(nov.scenario, [nov.offerWithDeadline]);
  const trial = createSavedOfferTrial();
  const savedApp = await trial(nov.appWithAppConfirm).save(
    first,
    nov.scenario.north.scope,
    nowAtT,
  );
  if (!savedApp.ok) throw new Error(savedApp.error);

  const dec = buildLoneDeadlineBundle(dec20Us);
  expect(
    evalLone(dec, dec.appWithAppConfirm, "2026-12-20", nowDec20),
  ).toStrictEqual({
    status: "not_analyzed",
    reason: "expired",
  });
  expect(
    evalLone(dec, dec.indepWithAppConfirm, "2026-12-20", nowDec20),
  ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_assertion" });
  expect(
    await trial(dec.indepWithAppConfirm).get(
      first,
      savedApp.selection.id,
      nowDec20,
    ),
  ).toStrictEqual({
    ok: true,
    selection: { ...savedApp.selection, reason: "unreviewed_assertion" },
  });

  // Genuine independent confirmation recovers and flags the app-saved row as changed.
  expect(
    evalLone(dec, dec.indepWithIndepConfirm, "2026-12-20", nowDec20),
  ).toStrictEqual({
    status: "accredited",
    reference: dec.indepReviewed.reference,
  });
  expect(
    await trial(dec.indepWithIndepConfirm).get(
      first,
      savedApp.selection.id,
      nowDec20,
    ),
  ).toStrictEqual({
    ok: true,
    selection: { ...savedApp.selection, reason: "changed" },
  });
});

it("F1 (indep -> app): blocks independent confirmation from accrediting application, verifies expiration and recovery", async () => {
  const nov = buildLoneDeadlineBundle(t);
  const store = mountStore(nov.scenario, [nov.offerWithDeadline]);
  const trial = createSavedOfferTrial();
  expect(
    await trial(nov.appWithIndepConfirm).save(
      first,
      nov.scenario.north.scope,
      nowAtT,
    ),
  ).toStrictEqual({ ok: false, error: "unavailable" });
  expect(store.rows).toHaveLength(0);

  const savedIndep = await trial(nov.indepWithIndepConfirm).save(
    first,
    nov.scenario.north.scope,
    nowAtT,
  );
  if (!savedIndep.ok) throw new Error(savedIndep.error);
  expect(
    await trial(nov.appWithIndepConfirm).get(
      first,
      savedIndep.selection.id,
      nowAtT,
    ),
  ).toStrictEqual({
    ok: true,
    selection: { ...savedIndep.selection, reason: "unreviewed_assertion" },
  });
  expect(
    await trial(nov.appWithAppConfirm).get(
      first,
      savedIndep.selection.id,
      nowAtT,
    ),
  ).toStrictEqual({
    ok: true,
    selection: { ...savedIndep.selection, reason: "changed" },
  });

  const dec = buildLoneDeadlineBundle(dec20Us);
  expect(
    await trial(dec.indepWithIndepConfirm).get(
      first,
      savedIndep.selection.id,
      nowDec20,
    ),
  ).toStrictEqual({
    ok: true,
    selection: { ...savedIndep.selection, reason: null },
  });
  expect(
    evalLone(dec, dec.appWithIndepConfirm, "2026-12-20", nowDec20),
  ).toStrictEqual({ status: "not_analyzed", reason: "expired" });
});

it("F1: never infers missing or mismatched deadlineAssignments on deadline or plain offers", () => {
  const nov = buildLoneDeadlineBundle(t);
  const badDeadlineConds = [
    nov.withReview(nov.reviewApp, {
      ...nov.appConfirm,
      deadlineAssignments: null,
    }),
    nov.withReview(nov.reviewApp, {
      ...nov.appConfirm,
      deadlineAssignments: undefined as unknown as string | null,
    }),
  ];
  for (const cond of badDeadlineConds) {
    expect(
      evalOffer(
        nov.scenario.north.scope,
        nov.scenario.context,
        cond,
        [nov.offerWithDeadline],
        "2026-11-20",
        nowAtT.getTime(),
      ),
    ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_assertion" });
  }

  const plain = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
  });
  const plainPins = plain.reviewPins;
  const bogus = adaptExactSavedOfferConditions(plain, {
    confirmations: [
      confirmExact(plain.north.reference, "a".repeat(64), t, plainPins),
    ],
  });
  expect(
    evalOffer(plain.north.scope, plain.context, bogus, [plain.north.offer]),
  ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_assertion" });
});

it("F2: rejects extra, duplicate, future and fingerprint-mismatched pins", () => {
  const sc = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
  });
  const validPins = sc.reviewPins;
  const makeCond = (reviewPins: readonly SavedOfferCitationPin[]) =>
    adaptExactSavedOfferConditions(sc, {
      confirmations: [confirmExact(sc.north.reference, null, t, reviewPins)],
    });
  expect(
    evalOffer(sc.north.scope, sc.context, makeCond(validPins), [sc.north.offer])
      .status,
  ).toBe("accredited");

  const [scopePin, agreementPin, callPin] = validPins;
  if (!scopePin || !agreementPin || !callPin) throw new Error("expected pins");
  const badSets: readonly (readonly SavedOfferCitationPin[])[] = [
    [
      ...validPins,
      {
        role: "deadline:phantom",
        extractionId: "extraction-phantom",
        captureId: "capture-phantom",
        fragmentId: "phantom",
        textFingerprint: "b".repeat(64),
        reviewId: "review-future-bogus",
        reviewDecidedAt: t + 999n,
      },
    ],
    [...validPins, { ...scopePin, fragmentId: "item" }],
    [...validPins, { ...scopePin }],
    [{ ...scopePin, role: "call" }, agreementPin, callPin],
    [
      { ...scopePin, role: undefined } as unknown as SavedOfferCitationPin,
      agreementPin,
      callPin,
    ],
    [...validPins, { ...scopePin, fragmentId: "SCOPE" }],
    [{ ...scopePin, textFingerprint: "c".repeat(64) }, agreementPin, callPin],
    [{ ...scopePin, textFingerprint: "" }, agreementPin, callPin],
    [{ ...scopePin, reviewDecidedAt: t + 1n }, agreementPin, callPin],
  ];
  for (const pins of badSets) {
    expect(
      evalOffer(sc.north.scope, sc.context, makeCond(pins), [sc.north.offer]),
    ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_assertion" });
  }
});

it("F2: rejects switching fragmentId within the same extraction even with identical quote text", () => {
  const sc = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
  });
  const dupFragCap = {
    ...structuredClone(sc.capture),
    fragments: [
      ...sc.capture.fragments,
      {
        id: "scope-frag-alt",
        field: "section",
        text: sc.north.offer.sourceQuote,
      },
    ],
  };
  const altCond = adaptExactSavedOfferConditions(sc, {
    confirmations: [confirmExact(sc.north.reference, null, t, sc.reviewPins)],
  });
  altCond.reviews = [
    {
      ...sc.north.review,
      scopeCitation: { ...ref("scope"), fragmentId: "scope-frag-alt" },
    },
  ];
  altCond.captures = [dupFragCap];
  expect(
    evalOffer(sc.north.scope, sc.context, altCond, [sc.north.offer]),
  ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_assertion" });
});

function makeTaggedSite(
  sc: Scenario,
  siteScope: Scenario["north"]["scope"],
  tag: string,
  reviewId: string,
) {
  const cap: PublicSourceCaptureRecord = {
    ...structuredClone(sc.capture),
    captureId: `capture-${tag}`,
    extractionId: `extraction-${tag}`,
    fragments: sc.capture.fragments.map((f) => ({
      ...f,
      id: `${f.id}-${tag}`,
    })),
  };
  const rev = {
    ...sc.north.review,
    scope: siteScope,
    scopeCitation: {
      ...ref("scope"),
      extractionId: cap.extractionId,
      fragmentId: `scope-${tag}`,
    },
    agreementCitation: {
      ...ref("agreement"),
      extractionId: cap.extractionId,
      fragmentId: `agreement-${tag}`,
    },
    callCitation: {
      ...ref("call"),
      extractionId: cap.extractionId,
      fragmentId: `call-${tag}`,
    },
  };
  const checked = createOfferConditionsVerifier([rev], [cap])(siteScope, {
    offers: [sc.north.offer],
    context: sc.context,
    asOf: "2026-11-20",
  });
  if (checked.status !== "accredited") throw new Error("expected accredited");
  const head = {
    id: reviewId,
    captureId: cap.captureId,
    decision: "published" as const,
    decidedAt: sc.exactCapture.reviewDecidedAt,
  };
  const exactCap = {
    ...sc.exactCapture,
    captureId: cap.captureId,
    extractionId: cap.extractionId,
    reviewId,
  };
  const confirmation = confirmExact(
    checked.reference,
    null,
    t,
    pinsFor(cap, reviewId, sc.exactCapture.reviewDecidedAt, [
      ["scope", `scope-${tag}`],
      ["agreement", `agreement-${tag}`],
      ["call", `call-${tag}`],
    ]),
  );
  return { cap, rev, head, exactCap, confirmation };
}

function buildThreeSiteFixture(mode: "clean" | "misbound" | "duplicate") {
  const sc = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
    southConfirmedAt: t,
  });
  const eastScope = {
    ...sc.north.scope,
    siteId: "77777777-7777-4777-8777-7777777777cd",
  };
  const a = makeTaggedSite(sc, sc.north.scope, "north", "rev-a");
  const b = makeTaggedSite(sc, eastScope, "east", "rev-b");
  const c = makeTaggedSite(sc, sc.south.scope, "south", "rev-c");
  const siblingB = {
    ...structuredClone(b.cap),
    extractionId: "extraction-east-sibling",
    fragments: [],
  };
  const siblingExact =
    mode === "misbound"
      ? [
          {
            ...a.exactCap,
            extractionId: siblingB.extractionId,
          },
        ]
      : mode === "duplicate"
        ? [
            { ...b.exactCap, extractionId: siblingB.extractionId },
            { ...a.exactCap, extractionId: siblingB.extractionId },
          ]
        : [{ ...b.exactCap, extractionId: siblingB.extractionId }];
  const heads = [a.head, b.head, c.head];
  const conditions: SavedOfferConditions = {
    reviews: [a.rev, b.rev, c.rev],
    captures: [a.cap, b.cap, siblingB, c.cap],
    exactInstants: {
      observedAt: t,
      confirmations: [a.confirmation, b.confirmation, c.confirmation],
      captures: [a.exactCap, b.exactCap, ...siblingExact, c.exactCap],
      latestReviews: heads,
      reviewHistory: {
        observedAt: t,
        completeCaptureIds: [a.cap.captureId, b.cap.captureId, c.cap.captureId],
        decisions: heads,
      },
    },
  };
  return { sc, eastScope, conditions };
}

it("F3: withholds BOTH captures affected by a misbound or duplicate sibling extraction while preserving an independent neighbor", async () => {
  const clean = buildThreeSiteFixture("clean");
  mountStore(clean.sc);
  const trial = createSavedOfferTrial();
  const savedA = await trial(clean.conditions).save(
    first,
    clean.sc.north.scope,
    nowAtT,
  );
  const savedB = await trial(clean.conditions).save(
    first,
    clean.eastScope,
    nowAtT,
  );
  const savedC = await trial(clean.conditions).save(
    first,
    clean.sc.south.scope,
    nowAtT,
  );
  if (!savedA.ok || !savedB.ok || !savedC.ok)
    throw new Error("expected clean saves");

  for (const mode of ["misbound", "duplicate"] as const) {
    const broken = buildThreeSiteFixture(mode);
    expect(await trial(broken.conditions).list(first, nowAtT)).toStrictEqual({
      ok: true,
      selections: [
        { ...savedA.selection, reason: "unreviewed_source" },
        { ...savedB.selection, reason: "unreviewed_source" },
        { ...savedC.selection, reason: null },
      ],
    });
  }
});

it("F3 actor negative control: second actor cannot read or remove intact neighbor", async () => {
  const clean = buildThreeSiteFixture("clean");
  mountStore(clean.sc);
  const trial = createSavedOfferTrial();
  const savedC = await trial(clean.conditions).save(
    first,
    clean.sc.south.scope,
    nowAtT,
  );
  if (!savedC.ok) throw new Error(savedC.error);
  const misbound = buildThreeSiteFixture("misbound");
  expect(
    await trial(misbound.conditions).get(second, savedC.selection.id, nowAtT),
  ).toStrictEqual({ ok: false, error: "forbidden" });
  expect(
    await trial(misbound.conditions).remove(
      second,
      savedC.selection.id,
      nowAtT,
    ),
  ).toStrictEqual({ ok: false, error: "forbidden" });
});

it("F4: distinguishes legacy absence (undefined) from invalid exactInstants runtime values (null, primitive, array, empty object)", async () => {
  const future = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t + 1n,
  });
  const legacy = projectLegacySavedOfferConditions(future);
  expect(
    evalOffer(future.north.scope, future.context, legacy, [future.north.offer])
      .status,
  ).toBe("accredited");
  expect(
    evalOffer(
      future.north.scope,
      future.context,
      { ...legacy, exactInstants: undefined },
      [future.north.offer],
    ).status,
  ).toBe("accredited");

  const invalidValues: unknown[] = [null, false, 0, "", "exact", [], {}];
  for (const invalid of invalidValues) {
    const badCond: SavedOfferConditions = {
      ...legacy,
      exactInstants: invalid as SavedOfferExactInstants,
    };
    expect(
      evalOffer(future.north.scope, future.context, badCond, [
        future.north.offer,
      ]),
    ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_source" });
    const store = mountStore(future);
    expect(
      await createSavedOfferTrial()(badCond).save(
        first,
        future.north.scope,
        nowAtT,
      ),
    ).toStrictEqual({ ok: false, error: "unavailable" });
    expect(store.rows).toHaveLength(0);
  }
});

it("T1: exercises real UUID case aliases with hex letters (a-f)", () => {
  const sc = buildSyntheticExactScenario({
    observedAt: t,
    northConfirmedAt: t,
    northSiteId: "55555555-5555-4555-8555-5555555555ab",
  });
  const lowerSite = sc.north.scope.siteId;
  const upperSite = lowerSite.toUpperCase();
  expect(upperSite).not.toBe(lowerSite);

  const lowerConf = confirmExact(sc.north.reference, null, t, sc.reviewPins);
  const upperConf = confirmExact(
    { ...sc.north.reference, scope: { ...sc.north.scope, siteId: upperSite } },
    null,
    t,
    sc.reviewPins,
  );
  expect(
    evalOffer(
      sc.north.scope,
      sc.context,
      adaptExactSavedOfferConditions(sc, { confirmations: [lowerConf] }),
      [sc.north.offer],
    ).status,
  ).toBe("accredited");
  expect(
    evalOffer(
      sc.north.scope,
      sc.context,
      adaptExactSavedOfferConditions(sc, { confirmations: [upperConf] }),
      [sc.north.offer],
    ),
  ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_assertion" });
  expect(
    evalOffer(
      sc.north.scope,
      sc.context,
      adaptExactSavedOfferConditions(sc, {
        confirmations: [lowerConf, upperConf],
      }),
      [sc.north.offer],
    ),
  ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_assertion" });
});

function buildLiteralScopeExact() {
  const oct1Us = 1_790_856_000_000_000n;
  const lowerLit = { ...baseScope, siteId: "campus-north" };
  const upperLit = { ...baseScope, siteId: "CAMPUS-NORTH" };
  const rec = {
    ...baseCapture(),
    extractedAt: floorMicrosToDate(oct1Us - 20n),
    reviewDecidedAt: floorMicrosToDate(oct1Us - 10n),
  };
  const plainOffer = { ...baseOffer(), callDeadlines: [] };
  const revs = [
    review({ scope: lowerLit, offer: plainOffer, deadlines: [] }),
    review({ scope: upperLit, offer: plainOffer, deadlines: [] }),
  ];
  const data = {
    asOf: "2026-10-01",
    context: baseContext,
    offers: [plainOffer],
  };
  const baseVer = createOfferConditionsVerifier(revs, [rec]);
  const rLow = baseVer(lowerLit, data);
  const rUp = baseVer(upperLit, data);
  if (rLow.status !== "accredited" || rUp.status !== "accredited")
    throw new Error("expected accredited literal scopes");
  const head = {
    id: "review-lit-1",
    captureId: rec.captureId,
    decision: "published" as const,
    decidedAt: oct1Us - 10n,
  };
  const litPins = pinsFor(rec, head.id, head.decidedAt, [
    ["scope", "scope"],
    ["agreement", "agreement"],
    ["call", "call"],
  ]);
  return {
    oct1Us,
    lowerLit,
    upperLit,
    rec,
    revs,
    data,
    rLow,
    rUp,
    head,
    litPins,
  };
}

it("T1: preserves distinct case-sensitive non-UUID literal scopes", () => {
  const fx = buildLiteralScopeExact();
  const verifyLit = createSavedOfferConditions({
    reviews: fx.revs,
    captures: [fx.rec],
    exactInstants: {
      observedAt: fx.oct1Us,
      confirmations: [
        confirmExact(fx.rLow.reference, null, fx.oct1Us, fx.litPins),
        confirmExact(fx.rUp.reference, null, fx.oct1Us, fx.litPins),
      ],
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
  expect(verifyLit(fx.lowerLit, fx.data)).toStrictEqual({
    status: "accredited",
    reference: fx.rLow.reference,
  });
  expect(verifyLit(fx.upperLit, fx.data)).toStrictEqual({
    status: "accredited",
    reference: fx.rUp.reference,
  });
});

async function expectIsolatedReopening(
  sc: Scenario,
  offer: Scenario["north"]["offer"],
  original: SavedOfferConditions,
  broken: SavedOfferConditions,
  reason: "unreviewed_assertion" | "unreviewed_source",
) {
  const store = mountStore(sc, [offer]);
  const trial = createSavedOfferTrial();
  const north = await trial(original).save(first, sc.north.scope, nowAtT);
  const south = await trial(original).save(first, sc.south.scope, nowAtT);
  if (!north.ok || !south.ok) throw new Error("expected both sites");
  expect(north.selection.reason).toBeNull();
  expect(south.selection.reason).toBeNull();
  expect(north.selection.original.scope).toStrictEqual(sc.north.scope);
  expect(south.selection.original.scope).toStrictEqual(sc.south.scope);
  const rows = structuredClone(store.rows);
  const affected = { ...north.selection, reason };
  expect(await trial(broken).list(first, nowAtT)).toStrictEqual({
    ok: true,
    selections: [affected, south.selection],
  });
  expect(
    await trial(broken).get(first, north.selection.id, nowAtT),
  ).toStrictEqual({
    ok: true,
    selection: affected,
  });
  expect(await trial(broken).save(first, sc.north.scope, nowAtT)).toStrictEqual(
    {
      ok: false,
      error: "unavailable",
    },
  );
  expect(await trial(original).list(first, nowAtT)).toStrictEqual({
    ok: true,
    selections: [north.selection, south.selection],
  });
  expect(store.rows).toStrictEqual(rows);
}

it("R1: swapping equally quoted agreement and call fragments affects only the unconfirmed site", async () => {
  const sc = buildSyntheticExactScenario();
  const sourceQuote =
    "Texto comun vigente 2026-27 para convenio y convocatoria.";
  const offer = {
    ...sc.north.offer,
    agreementSourceQuote: sourceQuote,
    callSourceQuote: sourceQuote,
  };
  const cap = {
    ...sc.capture,
    fragments: sc.capture.fragments.map((f) =>
      f.id === "agreement" || f.id === "call" ? { ...f, text: sourceQuote } : f,
    ),
  };
  const north = {
    ...sc.north.review,
    offer,
    agreementCitation: { ...ref("agreement"), sourceQuote },
    callCitation: { ...ref("call"), sourceQuote },
  };
  const south = { ...north, scope: sc.south.scope };
  const swapped = {
    ...north,
    agreementCitation: north.callCitation,
    callCitation: north.agreementCitation,
  };
  const data = { offers: [offer], context: sc.context, asOf: "2026-11-20" };
  const confirmations = [north, south].map((rev) => {
    const checked = createOfferConditionsVerifier([rev], [cap])(
      rev.scope,
      data,
    );
    if (checked.status !== "accredited") throw new Error(checked.reason);
    return confirmExact(checked.reference, null, t, sc.reviewPins.toReversed());
  });
  const clean = {
    ...adaptExactSavedOfferConditions(sc, { confirmations }),
    reviews: [north, south],
    captures: [cap],
  };
  const broken = { ...clean, reviews: [swapped, south] };
  expect(
    createOfferConditionsVerifier([swapped], [cap])(north.scope, data),
  ).toMatchObject({
    status: "accredited",
    reference: confirmations[0]?.reference,
  });
  await expectIsolatedReopening(
    sc,
    offer,
    clean,
    broken,
    "unreviewed_assertion",
  );
});

it.each(["future", "ordered"])(
  "R2: rejects a %s exact-only sibling even with matching capture facts",
  async (kind) => {
    const { sc, conditions } = buildThreeSiteFixture("clean");
    const exact = conditions.exactInstants;
    const north = exact?.captures[0];
    if (!exact || !north) throw new Error("missing north capture");
    const orphan = {
      ...north,
      extractionId: "extraction-orphan-only-in-exact",
      extractedAt: kind === "future" ? t + 500n : north.extractedAt,
    };
    const broken = {
      ...conditions,
      exactInstants: { ...exact, captures: [orphan, ...exact.captures] },
    };
    await expectIsolatedReopening(
      sc,
      sc.north.offer,
      conditions,
      broken,
      "unreviewed_source",
    );
  },
);

it("R2: checks uncited siblings at both microsecond boundaries and against the projected Date", () => {
  const sc = buildSyntheticExactScenario({
    capturedAt: t - 200n,
    extractedAt: t - 100n,
    reviewDecidedAt: t,
  });
  const sibling = {
    ...sc.capture,
    extractionId: "extraction-sibling",
    fragments: [],
  };
  const check = (extractedAt: bigint, projected = sibling.extractedAt) =>
    evalOffer(
      sc.north.scope,
      sc.context,
      adaptExactSavedOfferConditions(sc, {
        extraCaptures: [{ ...sibling, extractedAt: projected }],
        captures: [
          {
            ...sc.exactCapture,
            extractionId: sibling.extractionId,
            extractedAt,
          },
          sc.exactCapture,
        ],
      }),
      [sc.north.offer],
    );
  for (const instant of [t - 200n, t]) {
    expect(check(instant)).toStrictEqual({
      status: "accredited",
      reference: sc.north.reference,
    });
  }
  const rejected = { status: "not_analyzed", reason: "unreviewed_source" };
  expect(check(t + 1n)).toStrictEqual(rejected);
  expect(check(t - 201n)).toStrictEqual(rejected);
  expect(check(t, floorMicrosToDate(t - 1000n))).toStrictEqual(rejected);
  expect(check(t, new Date(Number.NaN))).toStrictEqual(rejected);
  expect(check(null as unknown as bigint)).toStrictEqual(rejected);
});

it("R2: isolates duplicate projections and out-of-range history on an uncited sibling", () => {
  const { sc, eastScope, conditions } = buildThreeSiteFixture("clean");
  const exact = conditions.exactInstants;
  const history = exact?.reviewHistory;
  const sibling = conditions.captures.find(
    (row) => row.extractionId === "extraction-east-sibling",
  );
  if (!sibling || !history || !exact)
    throw new Error("missing sibling history");
  const invalid = {
    captureId: sibling.captureId,
    id: "invalid-earlier-review",
    decidedAt: -100_000_000_000_000_000_000n,
    decision: "rejected" as const,
  };
  for (const broken of [
    { ...conditions, captures: [...conditions.captures, sibling] },
    {
      ...conditions,
      exactInstants: {
        ...exact,
        reviewHistory: {
          ...history,
          decisions: [...history.decisions, invalid],
        },
      },
    },
  ]) {
    const verify = createSavedOfferConditions(broken);
    const data = {
      context: sc.context,
      offers: [sc.north.offer],
      asOf: "2026-11-20",
    };
    expect(verify(eastScope, data)).toStrictEqual({
      status: "not_analyzed",
      reason: "unreviewed_source",
    });
    expect(verify(sc.north.scope, data)).toStrictEqual({
      status: "accredited",
      reference: sc.north.reference,
    });
  }
});

it("R3: pins each deadline by key and checks independently fixed assignments regardless of order", () => {
  const sc = buildSyntheticExactScenario();
  const offer = {
    ...sc.north.offer,
    applicationClosesAt: null,
    callDeadlines: [
      { ...item, startsAt: "2026-09-01", endsAt: "2026-12-15" },
      { ...other, startsAt: "2026-09-01", endsAt: "2026-12-20" },
    ],
  };
  const rev = review({
    scope: sc.north.scope,
    offer,
    deadlines: [
      {
        key: other.key,
        relation: "independent",
        citation: { ...ref("other"), procedureId: "proc-b" },
      },
      application,
    ],
  });
  const reference = {
    scope: rev.scope,
    revision:
      "5002576490eb73198f98cf4506e9406f8e8250ee68f78c405ebbdb7d0c8a67db",
  };
  const check = (digest: string, swap = false) => {
    const confirmation = confirmExact(reference, digest, t, [
      ...sc.reviewPins,
      {
        ...sc.reviewPin,
        role: "deadline:other",
        fragmentId: swap ? "item" : "other",
      },
      {
        ...sc.reviewPin,
        role: "deadline:registration",
        fragmentId: swap ? "other" : "item",
      },
    ]);
    return evalOffer(
      rev.scope,
      sc.context,
      {
        ...adaptExactSavedOfferConditions(sc, {
          confirmations: [confirmation],
        }),
        reviews: [rev],
      },
      [offer],
    );
  };
  expect(check(assignmentDigests.multi)).toStrictEqual({
    status: "accredited",
    reference,
  });
  const rejected = { status: "not_analyzed", reason: "unreviewed_assertion" };
  expect(check(assignmentDigests.wrongProcedure)).toStrictEqual(rejected);
  expect(check(assignmentDigests.multi, true)).toStrictEqual(rejected);
});

it("D09 rejects an earlier decision one microsecond before capture only for its site", async () => {
  const { sc, conditions } = buildThreeSiteFixture("clean");
  const exact = conditions.exactInstants;
  const history = exact?.reviewHistory;
  const north = exact?.captures[0];
  const head = history?.decisions[0];
  if (!exact || !history || !head || north?.capturedAt == null)
    throw new Error("Missing north capture");
  const since = north.capturedAt;
  const store = mountStore(sc);
  const apiAt = (decidedAt: bigint) =>
    createSavedOfferTrial()({
      async readConditions() {
        return {
          ...conditions,
          exactInstants: {
            ...exact,
            reviewHistory: {
              ...history,
              decisions: [
                ...history.decisions,
                { ...head, id: "prior", decidedAt },
              ],
            },
          },
        };
      },
    });
  const clean = apiAt(since);
  const a = await clean.save(first, sc.north.scope, nowAtT);
  const b = await clean.save(first, sc.south.scope, nowAtT);
  if (!a.ok || !b.ok) throw new Error("Missing positive controls");
  const rows = structuredClone(store.rows);
  const broken = apiAt(since - 1n);
  const affected = { ...a.selection, reason: "unreviewed_source" };
  expect.soft(await broken.list(first, nowAtT)).toStrictEqual({
    ok: true,
    selections: [affected, b.selection],
  });
  expect.soft(await broken.get(first, a.selection.id, nowAtT)).toStrictEqual({
    ok: true,
    selection: affected,
  });
  const unavailable = { ok: false, error: "unavailable" };
  expect
    .soft(await broken.save(first, sc.north.scope, nowAtT))
    .toStrictEqual(unavailable);
  expect
    .soft(await broken.save(second, sc.north.scope, nowAtT))
    .toStrictEqual(unavailable);
  expect.soft(store.rows).toStrictEqual(rows);
  expect(mocks.recordAuditEvent).toHaveBeenCalledTimes(2);
});
