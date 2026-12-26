import { randomUUID } from "node:crypto";
import { closeDb } from "@ea/db";
import type { Actor } from "@ea/identity";
import * as institutions from "@ea/institutions";
import { afterAll, expect, it, vi } from "vitest";
import type { OfferConditionReview } from "../../packages/core/mobility/src/offer-conditions.ts";
import { createSavedOfferService } from "../../packages/core/mobility/src/saved-offer.ts";
import {
  application,
  capture,
  independent,
  offer,
  review,
  scope,
} from "../fixtures/offer-conditions.ts";
import { closeSql, newEmail, sql } from "./helpers.ts";

afterAll(closeDb);
afterAll(closeSql);

const institutionId = randomUUID();
const degreeId = randomUUID();
const selector = {
  ...scope,
  originInstitutionId: institutionId,
  degreeId,
  destinationInstitutionId: randomUUID(),
  siteId: randomUUID(),
  offerId: randomUUID(),
};

// Inject only the catalog boundary. Each snapshot is built separately from
// the synthetic fixture, never from a row returned by the reader.
function snapshot() {
  return {
    ...offer(),
    id: selector.offerId,
    originInstitutionId: institutionId,
    degreeId,
    destinationInstitutionId: selector.destinationInstitutionId,
    destinationCentreId: selector.siteId,
  };
}

function service(
  deadlines: OfferConditionReview["deadlines"],
  current = snapshot(),
) {
  return createSavedOfferService({
    reviews: [review({ scope: selector, offer: current, deadlines })],
    captures: [{ ...capture(), institutionId }],
  });
}

async function student() {
  const userId = randomUUID();
  await sql().query(
    'INSERT INTO identity."user" (id, name, email) VALUES ($1, $2, $3)',
    [userId, "", newEmail()],
  );
  await sql().query(
    `INSERT INTO mobility.student_context
       (user_id, institution_id, degree_id, academic_year, period)
       VALUES ($1, $2, $3, '2026-27', 'S1')`,
    [userId, institutionId, degreeId],
  );
  return {
    kind: "user",
    userId,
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
    mfaEnabled: false,
  } satisfies Actor;
}

const before = new Date("2026-10-31T22:59:59Z");
const midnight = new Date("2026-10-31T23:00:00Z");
const unavailable = { ok: false, error: "unavailable" };
const denied = { ok: false, error: "forbidden" };
const valid = service([independent]);
const pending = [
  [service([application]), "conflicting_application_dates"],
  [service([{ ...independent, relation: null }]), "unknown_deadline_relation"],
] as const;

it("rejects a failed check without inserting and keeps the original through Madrid midnight", async () => {
  using reads = vi
    .spyOn(institutions, "listOffers")
    .mockResolvedValue([snapshot()]);
  const owner = await student();
  for (const [reader] of pending)
    expect(await reader.save(owner, selector, before)).toStrictEqual(
      unavailable,
    );
  expect(await valid.save(owner, selector, midnight)).toStrictEqual(
    unavailable,
  );
  expect(
    await valid.save(owner, { ...selector, siteId: randomUUID() }, before),
  ).toStrictEqual(unavailable);
  expect(
    (
      await sql().query(
        "SELECT id FROM mobility.saved_offer WHERE user_id = $1",
        [owner.userId],
      )
    ).rowCount,
  ).toBe(0);

  reads.mockClear();
  const saved = await valid.save(owner, selector, before);
  if (!saved.ok) throw new Error(saved.error);
  expect(reads).toHaveBeenCalledTimes(1);
  const { id, original } = saved.selection;
  expect(saved.selection).toStrictEqual({
    id,
    original: {
      scope: selector,
      revision: expect.stringMatching(/^[a-f0-9]{64}$/),
    },
    reason: null,
  });

  for (const [reader, reason, date] of [
    ...pending.map(([reader, reason]) => [reader, reason, before] as const),
    [valid, null, before],
    [valid, "expired", midnight],
  ] as const) {
    reads.mockClear();
    const selection = { id, original, reason };
    expect(await reader.get(owner, id, date)).toStrictEqual({
      ok: true,
      selection,
    });
    expect(await reader.list(owner, date)).toStrictEqual({
      ok: true,
      selections: [selection],
    });
    expect(reads).toHaveBeenCalledTimes(2);
  }

  const programmeName = "Programa ficticio actualizado";
  reads.mockResolvedValue([{ ...snapshot(), programmeName }]);
  const changed = service([independent], { ...snapshot(), programmeName });
  expect(await valid.save(owner, selector, before)).toStrictEqual(unavailable);
  expect(await changed.save(owner, selector, before)).toStrictEqual({
    ok: true,
    selection: { id, original, reason: "changed" },
  });
  expect(await valid.get(owner, id, before)).toStrictEqual({
    ok: true,
    selection: { id, original, reason: "conditions_changed" },
  });
});

it("checks ownership before reading evidence and uses each owner's current profile", async () => {
  using reads = vi
    .spyOn(institutions, "listOffers")
    .mockResolvedValue([snapshot()]);
  const first = await student();
  const second = await student();
  const saved = await valid.save(first, selector, before);
  const other = await valid.save(second, selector, before);
  if (!saved.ok || !other.ok) throw new Error("expected both saves");
  const { id } = saved.selection;
  const [reader, reason] = pending[0];
  reads.mockClear();
  for (const target of [id, randomUUID()])
    expect(await reader.get(second, target, before)).toStrictEqual(denied);
  expect(await reader.get({ kind: "visitor" }, id, before)).toStrictEqual({
    ok: false,
    error: "unauthenticated",
  });
  expect(
    await reader.list({ ...first, memberships: [] }, before),
  ).toStrictEqual(denied);
  expect(reads).not.toHaveBeenCalled();

  await sql().query(
    "UPDATE mobility.student_context SET period = 'S2' WHERE user_id = $1",
    [first.userId],
  );
  expect(await reader.get(first, id, before)).toStrictEqual({
    ok: true,
    selection: { ...saved.selection, reason: "context_changed" },
  });
  expect(await valid.save(first, selector, before)).toStrictEqual(unavailable);
  expect(await reader.list(second, before)).toStrictEqual({
    ok: true,
    selections: [{ ...other.selection, reason }],
  });
  expect(await valid.list(second, before)).toStrictEqual({
    ok: true,
    selections: [other.selection],
  });
});
