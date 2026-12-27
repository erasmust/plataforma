import { randomUUID } from "node:crypto";
import { closeDb, getDb } from "@ea/db";
import type { Actor } from "@ea/identity";
import * as institutions from "@ea/institutions";
import { afterAll, expect, it, vi } from "vitest";
import { createSavedOfferTrial } from "../../packages/core/mobility/src/saved-offer.ts";
import { savedOffer } from "../../packages/core/mobility/src/schema.ts";
import { capture, offer, review, scope } from "../fixtures/offer-conditions.ts";
import { closeSql, newEmail, sql } from "./helpers.ts";

afterAll(closeDb);
afterAll(closeSql);

const now = new Date("2026-09-20T12:00:00Z");
const selector = {
  ...scope,
  offerId: randomUUID(),
  originInstitutionId: randomUUID(),
  degreeId: randomUUID(),
  destinationInstitutionId: randomUUID(),
  siteId: randomUUID(),
};
const snapshot = {
  ...offer(),
  id: selector.offerId,
  originInstitutionId: selector.originInstitutionId,
  degreeId: selector.degreeId,
  destinationInstitutionId: selector.destinationInstitutionId,
  destinationCentreId: selector.siteId,
};

async function student() {
  const userId = randomUUID();
  await sql().query(
    'INSERT INTO identity."user" (id, name, email) VALUES ($1, $2, $3)',
    [userId, "", newEmail()],
  );
  await sql().query(
    `INSERT INTO mobility.student_context
       (user_id, institution_id, degree_id, academic_year, period)
       VALUES ($1, $2, $3, $4, $5)`,
    [
      userId,
      selector.originInstitutionId,
      selector.degreeId,
      selector.academicYear,
      selector.period,
    ],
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

it("does not restore withdrawn deadline evidence when the save reply arrives late", async () => {
  using _catalog = vi
    .spyOn(institutions, "listOffers")
    .mockResolvedValue([snapshot]);
  const owner = await student();
  const trial = createSavedOfferTrial();
  const conditions = {
    reviews: [review({ scope: selector, offer: snapshot })],
    captures: [{ ...capture(), institutionId: selector.originInstitutionId }],
  };
  const writer = trial(conditions);
  const reader = trial(conditions);
  const db = getDb();
  const transaction = db.transaction.bind(db);
  // Let PostgreSQL commit, then complete the withdrawal before delivering the save.
  using _barrier = vi
    .spyOn(db, "transaction")
    .mockImplementationOnce(async (...args) => {
      const result = await transaction(...args);
      const retry = await reader.save(owner, selector, now);
      if (!retry.ok) throw new Error(retry.error);
      const { id, reason } = retry.selection;
      expect(reason).toBe("unknown_saved_deadline_relation");
      expect(await reader.remove(owner, id, now)).toStrictEqual({
        ok: true,
        id,
      });
      return result;
    });

  const saved = await writer.save(owner, selector, now);
  if (!saved.ok) throw new Error(saved.error);
  const { id, original } = saved.selection;
  expect(original.scope).toStrictEqual(selector);
  expect(await reader.get(owner, id, now)).toStrictEqual({
    ok: false,
    error: "forbidden",
  });

  // Replay only the historical row. Any remembered assignment would now be stale.
  await db.insert(savedOffer).values({
    id,
    userId: owner.userId,
    ...selector,
    revision: original.revision,
    createdAt: now,
  });
  expect(await reader.get(owner, id, now)).toStrictEqual({
    ok: true,
    selection: { id, original, reason: "unknown_saved_deadline_relation" },
  });
  expect(await reader.remove(owner, id, now)).toStrictEqual({ ok: true, id });
});
