import type { OfferDetail } from "@ea/institutions";
import { expect, it, vi } from "vitest";
import {
  item,
  ref,
  review,
} from "../../../../tests/fixtures/offer-conditions.ts";
import {
  adaptExactSavedOfferConditions,
  buildSyntheticExactScenario,
  createInMemorySavedOfferStore,
  createSyntheticActor,
  floorMicrosToDate,
} from "../../../../tests/fixtures/saved-offer-exact-instants.ts";
import {
  createSavedOfferService,
  createSavedOfferTrial,
} from "./saved-offer.ts";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  listOffers: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@ea/audit", () => ({ recordAuditEvent: mocks.audit }));
vi.mock("@ea/db", async (load) => ({
  ...(await load<typeof import("@ea/db")>()),
  getDb: mocks.getDb,
}));
vi.mock("@ea/institutions", async (load) => ({
  ...(await load<typeof import("@ea/institutions")>()),
  listOffers: mocks.listOffers,
}));

const owner = createSyntheticActor("owner-a");
const other = createSyntheticActor("owner-b");
const scenario = buildSyntheticExactScenario();
const { north, context } = scenario;
const now = floorMicrosToDate(scenario.observedAt);
const claims = [
  {
    scope: north.scope,
    evidence: {
      ...ref("scope"),
      excerpt: ref("scope").sourceQuote,
      public: true,
    },
  },
];

function mount() {
  const store = createInMemorySavedOfferStore({
    [owner.userId]: context,
    [other.userId]: context,
  });
  mocks.getDb.mockReturnValue(store.db);
  mocks.listOffers.mockReset().mockResolvedValue([north.offer]);
  mocks.audit.mockClear();
  return store;
}

function barrier() {
  let signal: () => void;
  let resume: () => void;
  const entered = new Promise<void>((resolve) => {
    signal = resolve;
  });
  const released = new Promise<void>((resolve) => {
    resume = resolve;
  });
  return {
    entered,
    release: () => resume(),
    wait: () => {
      signal();
      return released;
    },
  };
}

it.each(["save", "get", "list"] as const)(
  "%s keeps the first catalogue while a later operation sees the edit and withdrawal",
  async (operation) => {
    const store = mount();
    const trial = createSavedOfferTrial();
    const first = trial(adaptExactSavedOfferConditions(scenario));
    const saved = await first.save(owner, north.scope, now);
    if (!saved.ok) throw Error(saved.error);
    const { id } = saved.selection;
    const gate = barrier();
    const rows = [structuredClone(north.offer)];
    // Model statement visibility vs transaction visibility. The context
    // query precedes the paused catalogue query in all three operations.
    const transaction = store.db.transaction;
    mocks.getDb.mockReturnValue({
      transaction: (
        run: (tx: unknown) => Promise<unknown>,
        config?: { isolationLevel?: string },
      ) =>
        transaction(async (tx) => {
          const snapshot =
            config?.isolationLevel === "repeatable read"
              ? structuredClone(rows)
              : rows;
          mocks.listOffers.mockImplementationOnce(async (_filter, executor) => {
            expect(executor).toBe(tx);
            await gate.wait();
            return structuredClone(snapshot);
          });
          return run(tx);
        }),
    });
    const pending =
      operation === "save"
        ? first.save(owner, north.scope, now)
        : operation === "get"
          ? first.get(owner, id, now)
          : first.list(owner, now);
    await gate.entered;
    rows.splice(0, 1, { ...north.offer, places: 3 });
    const current = trial(async () => claims);
    gate.release();
    expect(await pending).toStrictEqual(
      operation === "list"
        ? { ok: true, selections: [saved.selection] }
        : saved,
    );
    const changed = { ...saved.selection, reason: "changed" };
    expect(await current.get(owner, id, now)).toStrictEqual({
      ok: true,
      selection: changed,
    });
    rows.length = 0;
    expect(await first.list(owner, now)).toStrictEqual({
      ok: true,
      selections: [{ ...saved.selection, reason: "unavailable" }],
    });
    expect(await current.save(owner, north.scope, now)).toStrictEqual({
      ok: false,
      error: "unavailable",
    });
    expect(store.rows).toHaveLength(1);
    expect(mocks.audit).toHaveBeenCalledTimes(1);
  },
);

it("does not let a suspended claims reader rewrite the offer selected by save", async () => {
  mount();
  const gate = barrier();
  const service = createSavedOfferService(async (offers) => {
    await gate.wait();
    offers[0]?.languages.push("de");
    return claims;
  });
  mocks.listOffers.mockResolvedValue([structuredClone(north.offer)]);
  const saving = service.save(owner, north.scope, now);
  await gate.entered;
  gate.release();
  expect(await saving).toMatchObject({
    ok: true,
    selection: { original: north.reference },
  });
});

it("keeps deadline evidence for a pending read without restoring it after removal", async () => {
  const store = mount();
  const offer: OfferDetail = { ...north.offer, callDeadlines: [item] };
  const api = createSavedOfferService({
    reviews: [review({ scope: north.scope, offer })],
    captures: [scenario.capture],
  });
  mocks.listOffers.mockResolvedValue([offer]);
  const saved = await api.save(owner, north.scope, now);
  if (!saved.ok) throw Error(saved.error);
  const gate = barrier();
  mocks.listOffers.mockImplementationOnce(async () => {
    await gate.wait();
    return [offer];
  });
  const { id } = saved.selection;
  const pending = api.get(owner, id, now);
  await gate.entered;
  expect(await api.remove(owner, id, now)).toStrictEqual({ ok: true, id });
  gate.release();
  expect(await pending).toStrictEqual(saved);
  expect(await api.get(owner, id, now)).toStrictEqual({
    ok: false,
    error: "forbidden",
  });
  expect(store.rows).toHaveLength(0);
});

it.each(["old", "new"])(
  "binds the exact review to its transaction when %s finishes first",
  async (order) => {
    mount();
    const gate = barrier();
    let published = adaptExactSavedOfferConditions(scenario);
    let pause = false;
    const readConditions = vi.fn(
      async (tx: unknown, ids: readonly string[]) => {
        expect(mocks.listOffers.mock.lastCall?.[1]).toBe(tx);
        expect(ids).toEqual([north.scope.offerId]);
        const snapshot = published;
        if (pause) await gate.wait();
        return snapshot;
      },
    );
    const api = createSavedOfferTrial()({ readConditions });
    const saved = await api.save(owner, north.scope, now);
    if (!saved.ok) throw Error(saved.error);
    const { id } = saved.selection;
    expect(await api.get(other, id, now)).toStrictEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await api.list(other, now)).toStrictEqual({
      ok: true,
      selections: [],
    });
    expect(readConditions).toHaveBeenCalledTimes(1);
    pause = true;
    const pending = api.get(owner, id, now);
    await gate.entered;
    pause = false;
    published = adaptExactSavedOfferConditions(scenario, {
      confirmations: [
        {
          reference: north.reference,
          head: north.reference.revision,
          status: "withdrawn",
        },
      ],
    });
    const finishOld = async () => {
      gate.release();
      expect(await pending).toStrictEqual(saved);
    };
    if (order === "old") await finishOld();
    expect(await api.list(owner, now)).toStrictEqual({
      ok: true,
      selections: [{ ...saved.selection, reason: "unreviewed_assertion" }],
    });
    if (order === "new") await finishOld();
    expect(await api.save(owner, north.scope, now)).toStrictEqual({
      ok: false,
      error: "unavailable",
    });
    expect(readConditions).toHaveBeenCalledTimes(4);
    expect(mocks.audit).toHaveBeenCalledTimes(1);
  },
);

it("restarts at the account lock after serialization failure and never retries an uncertain outcome", async () => {
  const store = mount();
  const api = createSavedOfferService(adaptExactSavedOfferConditions(scenario));
  const conflict = new Error("serialization failure", {
    cause: { code: "40001" },
  });
  const transaction = vi.spyOn(store.db, "transaction");
  mocks.listOffers.mockImplementationOnce(async () => {
    store.accounts.delete(owner.userId);
    throw conflict;
  });
  expect(await api.save(owner, north.scope, now)).toStrictEqual({
    ok: false,
    error: "forbidden",
  });
  expect(transaction).toHaveBeenCalledTimes(2);
  expect(store.rows).toEqual([]);
  expect(mocks.audit).not.toHaveBeenCalled();
  transaction.mockRejectedValue(conflict);
  await expect(api.list(owner, now)).rejects.toBe(conflict);
  expect(transaction).toHaveBeenCalledTimes(4);
  const disconnected = new Error("connection lost");
  transaction.mockRejectedValue(disconnected);
  await expect(api.list(owner, now)).rejects.toBe(disconnected);
  expect(transaction).toHaveBeenCalledTimes(5);
});

it("keeps removal bound to the actor at entry while the account lock is pending", async () => {
  const store = mount();
  const api = createSavedOfferService(adaptExactSavedOfferConditions(scenario));
  const saved = await api.save(owner, north.scope, now);
  if (!saved.ok) throw Error(saved.error);
  const { id } = saved.selection;
  const actor = structuredClone(other);
  const pending = api.remove(actor, id, now);
  actor.userId = owner.userId;
  expect.soft(await pending).toStrictEqual({ ok: false, error: "forbidden" });
  expect.soft(await api.get(owner, id, now)).toStrictEqual(saved);
  expect.soft(store.rows).toHaveLength(1);
  expect(mocks.audit).toHaveBeenCalledTimes(1);
});
