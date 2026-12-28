import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { closeDb, getDb } from "@ea/db";
import type { Actor } from "@ea/identity";
import {
  addDestinationInterest,
  clearDestinationInterests,
  listDestinationInterests,
  listProposalDrafts,
  listProposalVersions,
  recordHomeVisit,
} from "@ea/mobility";
import { afterAll, describe, expect, it } from "vitest";
import { closeSql } from "./helpers.ts";

afterAll(async () => {
  await closeDb();
  await closeSql();
});

const NOTE = "nota privada ficticia";

async function failure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("the query was expected to fail");
}

// What Next.js and the worker print of an error (S-07: no personal data).
const printed = (error: unknown) => inspect(error, { depth: 10 });

const studentActor = (userId: string): Extract<Actor, { kind: "user" }> => ({
  kind: "user",
  userId,
  mfaEnabled: false,
  memberships: [
    {
      role: "student",
      scopeType: "global",
      scopeId: null,
      validFrom: new Date(0),
      validUntil: null,
      revokedAt: null,
    },
  ],
});

describe("database errors reach the logs without personal data", () => {
  const insert = `insert into mobility.home_visit (user_id, last_seen_at)
    values ('${NOTE}', 'not a date')`;

  it.each([
    // PostgreSQL rejects the bound value of a real service query.
    ["bound values", () => recordHomeVisit(studentActor(`${NOTE}\0`)), "22021"],
    ["the statement", () => getDb().execute(insert), "22007"],
    [
      "the statement of a nested transaction",
      () =>
        getDb().transaction((tx) => tx.transaction((sp) => sp.execute(insert))),
      "22007",
    ],
  ])("hides %s", async (_, run, code) => {
    const error = await failure(run);
    const text = printed(error);
    expect(text).not.toContain(NOTE);
    expect(text).not.toContain("not a date");
    expect(text).not.toContain("insert into");
    // Still enough to diagnose it, where callers already look.
    expect(error).toMatchObject({ cause: { code } });
    expect(text).toContain("query-errors.test.ts");
  });

  it("keeps the constraint but not the rejected row", async () => {
    const same = randomUUID();
    const error = await failure(() =>
      getDb().execute(`insert into mobility.destination_interest
        (user_id, origin_institution_id, destination_institution_id, notes)
        values ('${NOTE}', '${same}', '${same}', '${NOTE}')`),
    );
    expect(error).toMatchObject({
      cause: {
        code: "23514",
        constraint: expect.any(String),
        table: "destination_interest",
      },
    });
    expect(printed(error)).not.toContain(NOTE);
  });
});

describe("text PostgreSQL cannot store", () => {
  const userId = randomUUID();
  const actor = studentActor(userId);
  const ownerUserId = `${userId}\0`;
  const invalid = { ok: false, error: "invalid" };

  it("is invalid input, not a database failure", async () => {
    expect(await listDestinationInterests(actor, { ownerUserId })).toEqual(
      invalid,
    );
    expect(await clearDestinationInterests(actor, { ownerUserId })).toEqual(
      invalid,
    );
    expect(await listProposalDrafts(actor, { ownerUserId })).toEqual(invalid);
    expect(await listProposalVersions(actor, { ownerUserId })).toEqual(invalid);
    expect(
      await addDestinationInterest(actor, {
        destinationInstitutionId: randomUUID(),
        notes: "Nota\0",
      }),
    ).toEqual(invalid);
  });
});
