import type { Actor } from "@ea/identity";
import { expect, it, vi } from "vitest";
import {
  application,
  capture,
  context,
  independent,
  offer,
  review,
  scope,
} from "../../../../tests/fixtures/offer-conditions.ts";
import { createSavedOfferService } from "./saved-offer.ts";

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), listOffers: vi.fn() }));
vi.mock("@ea/db", async (load) => ({
  ...(await load<typeof import("@ea/db")>()),
  getDb: mocks.getDb,
}));
vi.mock("@ea/institutions", async (load) => ({
  ...(await load<typeof import("@ea/institutions")>()),
  listOffers: mocks.listOffers,
}));

const owner = {
  kind: "user",
  userId: "owner",
  mfaEnabled: false,
  memberships: [
    {
      role: "student",
      scopeType: "global",
      scopeId: null,
      validFrom: new Date("2026-01-01"),
      validUntil: null,
      revokedAt: null,
    },
  ],
} satisfies Actor;

it("reads one batch for two sites and preserves the legacy missing_scope response", async () => {
  const originals = [
    { scope, revision: "a".repeat(64) },
    { scope: { ...scope, siteId: "south" }, revision: "b".repeat(64) },
  ];
  const rows = originals.map(({ scope, revision }, index) => ({
    ...scope,
    revision,
    userId: owner.userId,
    id: String(index),
    createdAt: new Date("2026-10-01"),
  }));
  const tx = {
    select: () => ({
      from: () => ({
        where: () => ({
          for: () => [context],
          orderBy: () => rows,
        }),
      }),
    }),
  };
  mocks.getDb.mockReturnValue({
    transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  });
  mocks.listOffers.mockResolvedValue([offer()]);
  const trial = createSavedOfferService({
    reviews: [review()],
    captures: [capture()],
  });
  const legacy = createSavedOfferService(async () => []);
  const midnight = new Date("2026-10-31T23:00:00Z");
  const expected = (reasons: string[]) => ({
    ok: true,
    selections: originals.map((original, i) => ({
      id: String(i),
      original,
      reason: reasons[i],
    })),
  });

  expect(
    await trial.list(owner, new Date("2026-10-31T22:59:59Z")),
  ).toStrictEqual(expected(["changed", "missing_review"]));
  expect(mocks.listOffers).toHaveBeenCalledExactlyOnceWith(
    { offerIds: [scope.offerId] },
    tx,
  );
  expect(await trial.list(owner, midnight)).toStrictEqual(
    expected(["expired", "missing_review"]),
  );
  expect(await legacy.list(owner, midnight)).toStrictEqual(
    expected(["missing_scope", "missing_scope"]),
  );
  for (const [deadline, reason] of [
    [application, "conflicting_application_dates"],
    [{ ...independent, relation: null }, "unknown_deadline_relation"],
  ] as const) {
    const pending = createSavedOfferService({
      reviews: [review({ deadlines: [deadline] })],
      captures: [capture()],
    });
    expect(await pending.list(owner, midnight)).toStrictEqual(
      expected([reason, "missing_review"]),
    );
  }
});
