import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  adaptExactSavedOfferConditions,
  buildSyntheticExactScenario,
  createInMemorySavedOfferStore,
  createSyntheticActor,
  floorMicrosToDate,
  projectLegacySavedOfferConditions,
  SAVED_OFFER_EXACT_CUT_US,
} from "../../../../tests/fixtures/saved-offer-exact-instants.ts";
import {
  createSavedOfferService,
  createSavedOfferTrial,
} from "./saved-offer.ts";
import { createSavedOfferConditions } from "./saved-offer-conditions.ts";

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

const first = createSyntheticActor("owner-a");
const second = createSyntheticActor("owner-b");
const nonexistentId = "99999999-9999-4999-8999-999999999999";
const t = SAVED_OFFER_EXACT_CUT_US;

beforeEach(() => {
  mocks.getDb.mockReset();
  mocks.listOffers.mockReset();
  mocks.recordAuditEvent.mockReset();
});

function mountStore(
  scenario: ReturnType<typeof buildSyntheticExactScenario>,
  users: readonly string[] = [first.userId, second.userId],
) {
  const contexts = Object.fromEntries(
    users.map((userId) => [userId, scenario.context]),
  );
  const store = createInMemorySavedOfferStore(contexts);
  mocks.getDb.mockReturnValue(store.db);
  mocks.listOffers.mockResolvedValue([scenario.north.offer]);
  return store;
}

describe("saved-offer exact microsecond confirmations (M7-07 / #421)", () => {
  it.each([
    {
      label: "anterior (-1 us)",
      observedAt: t,
      confirmedAt: t - 1n,
      expectedReason: null,
    },
    {
      label: "igualdad (0 us)",
      observedAt: t,
      confirmedAt: t,
      expectedReason: null,
    },
    {
      label: "futuro (+1 us)",
      observedAt: t,
      confirmedAt: t + 1n,
      expectedReason: "unreviewed_assertion",
    },
    {
      label: "futuro (+1000 us / +1 ms)",
      observedAt: t,
      confirmedAt: t + 1000n,
      expectedReason: "unreviewed_assertion",
    },
    {
      label: "corte anterior (-1 us)",
      observedAt: t - 1n,
      confirmedAt: t,
      expectedReason: "unreviewed_assertion",
    },
    {
      label: "corte posterior (+1 us)",
      observedAt: t + 1n,
      confirmedAt: t,
      expectedReason: null,
    },
  ] as const)(
    "discriminates get, list, retry and fresh save at exact boundary: $label",
    async ({ observedAt, confirmedAt, expectedReason }) => {
      // Seed initial valid save at t - 2 us.
      const seedScenario = buildSyntheticExactScenario({
        observedAt: t - 2n,
        northConfirmedAt: t - 2n,
      });
      const store = mountStore(seedScenario);
      const trial = createSavedOfferTrial();
      const seedConditions = adaptExactSavedOfferConditions(seedScenario);
      const saved = await trial(seedConditions).save(
        first,
        seedScenario.north.scope,
        floorMicrosToDate(seedScenario.observedAt),
      );
      if (!saved.ok) throw new Error(saved.error);
      expect(saved.selection.reason).toBeNull();
      expect(store.rows).toHaveLength(1);
      expect(mocks.recordAuditEvent).toHaveBeenCalledTimes(1);

      // Evaluate at exact (observedAt, confirmedAt) on the real service.
      const currentScenario = buildSyntheticExactScenario({
        observedAt,
        northConfirmedAt: confirmedAt,
      });
      const currentConditions = adaptExactSavedOfferConditions(currentScenario);
      const api = trial(currentConditions);
      const now = floorMicrosToDate(observedAt);
      const expectedSelection = {
        ...saved.selection,
        reason: expectedReason,
      };

      expect(await api.get(first, saved.selection.id, now)).toStrictEqual({
        ok: true,
        selection: expectedSelection,
      });
      expect(await api.list(first, now)).toStrictEqual({
        ok: true,
        selections: [expectedSelection],
      });

      const retry = await api.save(first, currentScenario.north.scope, now);
      expect(retry).toStrictEqual(
        expectedReason === null ? saved : { ok: false, error: "unavailable" },
      );
      // Retry never creates duplicates or extra audit events.
      expect(store.rows).toHaveLength(1);
      expect(mocks.recordAuditEvent).toHaveBeenCalledTimes(1);

      // Actor isolation remains intact (D39 negative controls).
      expect(await api.get(second, saved.selection.id, now)).toStrictEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await api.get(first, nonexistentId, now)).toStrictEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await api.list(second, now)).toStrictEqual({
        ok: true,
        selections: [],
      });

      // Fresh save in a clean store.
      mocks.recordAuditEvent.mockClear();
      const freshStore = mountStore(currentScenario, [first.userId]);
      const freshApi = createSavedOfferService(currentConditions);
      const freshSave = await freshApi.save(
        first,
        currentScenario.north.scope,
        now,
      );
      if (expectedReason === null) {
        expect(freshSave).toMatchObject({
          ok: true,
          selection: {
            original: saved.selection.original,
            reason: null,
          },
        });
        expect(freshStore.rows).toHaveLength(1);
        expect(mocks.recordAuditEvent).toHaveBeenCalledTimes(1);
      } else {
        expect(freshSave).toStrictEqual({ ok: false, error: "unavailable" });
        expect(freshStore.rows).toHaveLength(0);
        expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
      }
    },
  );

  it("allows removal by the owner even when current confirmation is future", async () => {
    const seedScenario = buildSyntheticExactScenario({
      observedAt: t - 2n,
      northConfirmedAt: t - 2n,
    });
    const store = mountStore(seedScenario);
    const trial = createSavedOfferTrial();
    const saved = await trial(
      adaptExactSavedOfferConditions(seedScenario),
    ).save(
      first,
      seedScenario.north.scope,
      floorMicrosToDate(seedScenario.observedAt),
    );
    if (!saved.ok) throw new Error(saved.error);

    const futureScenario = buildSyntheticExactScenario({
      observedAt: t,
      northConfirmedAt: t + 1n,
    });
    const api = trial(adaptExactSavedOfferConditions(futureScenario));
    const now = floorMicrosToDate(t);
    expect(await api.get(first, saved.selection.id, now)).toStrictEqual({
      ok: true,
      selection: { ...saved.selection, reason: "unreviewed_assertion" },
    });
    expect(await api.remove(first, saved.selection.id, now)).toStrictEqual({
      ok: true,
      id: saved.selection.id,
    });
    expect(store.rows).toHaveLength(0);
    expect(await api.list(first, now)).toStrictEqual({
      ok: true,
      selections: [],
    });
  });

  it("shows legacy projection without exactInstants cannot separate +1 us future confirmation", async () => {
    const equalScenario = buildSyntheticExactScenario({
      observedAt: t,
      northConfirmedAt: t,
    });
    const futureScenario = buildSyntheticExactScenario({
      observedAt: t,
      northConfirmedAt: t + 1n,
    });
    const equalLegacy = projectLegacySavedOfferConditions(equalScenario);
    const futureLegacy = projectLegacySavedOfferConditions(futureScenario);
    expect(futureLegacy).toStrictEqual(equalLegacy);

    mountStore(futureScenario, [first.userId]);
    const legacyResult = await createSavedOfferService(futureLegacy).save(
      first,
      futureScenario.north.scope,
      floorMicrosToDate(t),
    );
    expect(legacyResult.ok).toBe(true);
  });

  it("isolates exact confirmations per site in a single batch read and rejects ambiguity", async () => {
    const seedScenario = buildSyntheticExactScenario({
      observedAt: t - 2n,
      northConfirmedAt: t - 2n,
      southConfirmedAt: t - 2n,
    });
    mountStore(seedScenario, [first.userId]);
    const trial = createSavedOfferTrial();
    const seedService = trial(
      adaptExactSavedOfferConditions(seedScenario, {
        sites: ["north", "south"],
      }),
    );
    const seedNow = floorMicrosToDate(t - 2n);
    const savedNorth = await seedService.save(
      first,
      seedScenario.north.scope,
      seedNow,
    );
    const savedSouth = await seedService.save(
      first,
      seedScenario.south.scope,
      seedNow,
    );
    if (!savedNorth.ok || !savedSouth.ok) throw new Error("expected saves");

    // North confirmed at t, south confirmed at t + 1 us.
    const splitScenario = buildSyntheticExactScenario({
      observedAt: t,
      northConfirmedAt: t,
      southConfirmedAt: t + 1n,
    });
    mocks.listOffers.mockClear();
    const splitApi = trial(
      adaptExactSavedOfferConditions(splitScenario, {
        sites: ["north", "south"],
      }),
    );
    const now = floorMicrosToDate(t);
    const listed = await splitApi.list(first, now);
    expect(listed).toStrictEqual({
      ok: true,
      selections: [
        { ...savedNorth.selection, reason: null },
        { ...savedSouth.selection, reason: "unreviewed_assertion" },
      ],
    });
    expect(mocks.listOffers).toHaveBeenCalledTimes(1);

    // Missing confirmation for south does not borrow north's confirmation.
    const partialApi = trial(
      adaptExactSavedOfferConditions(splitScenario, {
        sites: ["north", "south"],
        confirmations: [{ scope: splitScenario.north.scope, confirmedAt: t }],
      }),
    );
    expect(await partialApi.list(first, now)).toStrictEqual({
      ok: true,
      selections: [
        { ...savedNorth.selection, reason: null },
        { ...savedSouth.selection, reason: "unreviewed_assertion" },
      ],
    });

    // Duplicate confirmation for north is rejected as ambiguous.
    const duplicateApi = trial(
      adaptExactSavedOfferConditions(splitScenario, {
        sites: ["north"],
        confirmations: [
          { scope: splitScenario.north.scope, confirmedAt: t - 1n },
          { scope: splitScenario.north.scope, confirmedAt: t },
        ],
      }),
    );
    expect(
      await duplicateApi.get(first, savedNorth.selection.id, now),
    ).toStrictEqual({
      ok: true,
      selection: { ...savedNorth.selection, reason: "unreviewed_assertion" },
    });
  });

  it("enforces sub-millisecond capture ordering, clock coherence and caller immutability", async () => {
    const now = floorMicrosToDate(t);

    // 1. extractedAt > reviewDecidedAt by 1 us within the same millisecond.
    const invertedCapture = buildSyntheticExactScenario({
      observedAt: t,
      northConfirmedAt: t,
      capturedAt: t - 100n,
      extractedAt: t - 10n,
      reviewDecidedAt: t - 11n,
    });
    mountStore(invertedCapture, [first.userId]);
    expect(
      await createSavedOfferService(
        adaptExactSavedOfferConditions(invertedCapture),
      ).save(first, invertedCapture.north.scope, now),
    ).toStrictEqual({ ok: false, error: "unavailable" });
    expect(
      createSavedOfferConditions(
        adaptExactSavedOfferConditions(invertedCapture),
      )(invertedCapture.north.scope, {
        offers: [invertedCapture.north.offer],
        context: invertedCapture.context,
        asOf: "2026-11-20",
      }),
    ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_source" });

    // 2. reviewDecidedAt > confirmedAt by 1 us (even though confirmedAt <= observedAt).
    const prematureConfirmation = buildSyntheticExactScenario({
      observedAt: t,
      northConfirmedAt: t - 1n,
      capturedAt: t - 100n,
      extractedAt: t - 50n,
      reviewDecidedAt: t,
    });
    expect(
      createSavedOfferConditions(
        adaptExactSavedOfferConditions(prematureConfirmation),
      )(prematureConfirmation.north.scope, {
        offers: [prematureConfirmation.north.offer],
        context: prematureConfirmation.context,
        asOf: "2026-11-20",
      }),
    ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_assertion" });

    // 3. Disputed exact capture across extractions differing by 1 us.
    const base = buildSyntheticExactScenario({
      observedAt: t,
      northConfirmedAt: t,
    });
    const rivalRecord = {
      ...structuredClone(base.capture),
      extractionId: "extraction-rival",
      fragments: [],
    };
    const disputed = adaptExactSavedOfferConditions(base, {
      extraCaptures: [rivalRecord],
      captures: [
        base.exactCapture,
        {
          ...base.exactCapture,
          extractionId: rivalRecord.extractionId,
          reviewDecidedAt: base.exactCapture.reviewDecidedAt + 1n,
        },
      ],
    });
    expect(
      createSavedOfferConditions(disputed)(base.north.scope, {
        offers: [base.north.offer],
        context: base.context,
        asOf: "2026-11-20",
      }),
    ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_source" });

    // 4. Clock mismatch: now shifted by +1 ms from floor(observedAt / 1000n).
    mountStore(base, [first.userId]);
    const service = createSavedOfferService(
      adaptExactSavedOfferConditions(base),
    );
    expect(
      await service.save(first, base.north.scope, new Date(now.getTime() + 1)),
    ).toStrictEqual({ ok: false, error: "unavailable" });

    // 5. Context and offer checks still take priority over editorial confirmation.
    const future = buildSyntheticExactScenario({
      observedAt: t,
      northConfirmedAt: t + 1n,
    });
    const futureConditions = adaptExactSavedOfferConditions(future);
    expect(
      createSavedOfferConditions(futureConditions)(future.north.scope, {
        offers: [future.north.offer],
        context: null,
        asOf: "2026-11-20",
      }),
    ).toStrictEqual({ status: "not_analyzed", reason: "context_changed" });

    // 6. Mutating caller exactInstants after creating the verifier has no effect.
    const mutable = adaptExactSavedOfferConditions(future);
    const verify = createSavedOfferConditions(mutable);
    if (mutable.exactInstants?.confirmations[0]) {
      (
        mutable.exactInstants.confirmations[0] as { confirmedAt: bigint }
      ).confirmedAt = t - 1n;
    }
    expect(
      verify(future.north.scope, {
        offers: [future.north.offer],
        context: future.context,
        asOf: "2026-11-20",
      }),
    ).toStrictEqual({ status: "not_analyzed", reason: "unreviewed_assertion" });
  });
});
