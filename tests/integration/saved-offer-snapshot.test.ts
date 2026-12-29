import { randomUUID } from "node:crypto";
import { closeDb, getDb } from "@ea/db";
import type { Actor } from "@ea/identity";
import pg from "pg";
import { afterAll, expect, it } from "vitest";
import type { OfferScope } from "../../packages/core/mobility/src/offer-scope.ts";
import {
  createSavedOfferService,
  createSavedOfferTrial,
} from "../../packages/core/mobility/src/saved-offer.ts";
import { savedOffer } from "../../packages/core/mobility/src/schema.ts";
import {
  newProgramme,
  savedOfferScenario,
} from "../fixtures/saved-offer-snapshot.ts";
import { closeSql, sql } from "./helpers.ts";

afterAll(closeDb);
afterAll(closeSql);

const now = new Date("2026-09-20T12:00:00Z");
const denied = { ok: false, error: "forbidden" };
type Service = ReturnType<typeof createSavedOfferService>;

async function save(service: Service, actor: Actor, scope: OfferScope) {
  const result = await service.save(actor, scope, now);
  if (!result.ok) throw new Error(result.error);
  expect(result.selection).toStrictEqual({
    id: expect.any(String),
    original: { scope, revision: expect.stringMatching(/^[a-f0-9]{64}$/) },
    reason: null,
  });
  return result.selection;
}

// Lock, but do not modify, the context. Once PostgreSQL reports the service
// waiting on our row it has taken its first snapshot, before listOffers.
// Publish on that same blocking connection and release the reader at COMMIT.
async function publishDuring<T>(
  userId: string,
  programmeId: string,
  run: () => Promise<T>,
) {
  const writer = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await writer.connect();
  let settled: Promise<unknown> | undefined;
  try {
    await writer.query("BEGIN");
    const lock = await writer.query(
      "SELECT current_user FROM mobility.student_context WHERE user_id = $1 FOR UPDATE",
      [userId],
    );
    expect(lock.rows).toEqual([{ current_user: "ea_app" }]);
    const pending = run();
    // Observe rejections even if the operation fails before reaching the lock.
    settled = Promise.allSettled([pending]);
    await expect
      .poll(
        async () => {
          await writer.query("SELECT pg_stat_clear_snapshot()");
          const waiters = await writer.query(
            `SELECT usename FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock'
               AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
               AND query ILIKE '%student_context%'`,
          );
          return waiters.rows;
        },
        { timeout: 5000 },
      )
      .toEqual([{ usename: "ea_app" }]);
    const changed = await writer.query(
      "UPDATE institutions.programme SET name = $1 WHERE id = $2",
      [newProgramme, programmeId],
    );
    expect(changed.rowCount).toBe(1);
    await writer.query("COMMIT");
    return pending;
  } finally {
    await writer.end();
    await settled;
  }
}

it("saves the original revision across publication and sees the change on retry", async () => {
  const { owner, other, centre, programmeId, initial, updated } =
    await savedOfferScenario();
  const service = createSavedOfferService(initial);
  const control = await save(service, other, centre);
  const saved = await publishDuring(owner.userId, programmeId, () =>
    save(service, owner, centre),
  );
  expect(saved.original).toStrictEqual(control.original);
  expect(saved.id).not.toBe(control.id);
  const changed = { ...saved, reason: "changed" };
  expect(await service.get(owner, saved.id, now)).toStrictEqual({
    ok: true,
    selection: { ...saved, reason: "conditions_changed" },
  });
  const reopened = createSavedOfferService(updated);
  expect(await reopened.save(owner, centre, now)).toStrictEqual({
    ok: true,
    selection: changed,
  });
  expect(await reopened.list(owner, now)).toStrictEqual({
    ok: true,
    selections: [changed],
  });
  const persisted = await sql().query(
    "SELECT id, revision FROM mobility.saved_offer WHERE user_id = $1",
    [owner.userId],
  );
  expect(persisted.rows).toEqual([
    { id: saved.id, revision: control.original.revision },
  ]);
});

it.each(["get", "list"] as const)(
  "%s keeps its snapshot while the next operation sees the new catalogue",
  async (method) => {
    const { owner, centre, campus, programmeId, initial, updated } =
      await savedOfferScenario();
    const trial = createSavedOfferTrial();
    const service = trial(initial);
    const first = await save(service, owner, centre);
    const second = await save(service, owner, campus);
    const read = async (reader: Service) =>
      method === "get"
        ? reader.get(owner, first.id, now)
        : reader.list(owner, now);
    const expected = (reason: string | null) =>
      method === "get"
        ? { ok: true, selection: { ...first, reason } }
        : {
            ok: true,
            selections: [first, second]
              .sort((a, b) => a.id.localeCompare(b.id))
              .map((row) => ({ ...row, reason })),
          };
    expect(
      await publishDuring(owner.userId, programmeId, () => read(service)),
    ).toStrictEqual(expected(null));
    expect(await read(service)).toStrictEqual(expected("conditions_changed"));
    expect(await read(trial(updated))).toStrictEqual(expected("changed"));
  },
);

it("never infers or backfills the assignment of a historical D39 row", async () => {
  const {
    owner,
    other,
    centre,
    campus,
    second,
    initial,
    reassigned,
    identified,
  } = await savedOfferScenario();
  const trial = createSavedOfferTrial();
  const service = trial(initial);
  const theirs = await save(service, other, centre);
  // Seed the pre-migration shape. Equal D39 revisions alone cannot prove
  // which relation the original reader saw.
  const first = { ...theirs, id: randomUUID() };
  await getDb()
    .insert(savedOffer)
    .values({
      id: first.id,
      userId: owner.userId,
      ...centre,
      revision: first.original.revision,
      createdAt: now,
    });
  const sibling = await save(trial(identified), owner, campus);
  expect(
    await createSavedOfferService(identified).get(owner, sibling.id, now),
  ).toStrictEqual({
    ok: true,
    selection: sibling,
  });
  const reopened = createSavedOfferService(reassigned);
  const unknown = { ...first, reason: "unknown_saved_deadline_relation" };
  expect(
    await createSavedOfferService(initial).get(owner, first.id, now),
  ).toStrictEqual({ ok: true, selection: unknown });
  expect(await reopened.get(owner, first.id, now)).toStrictEqual({
    ok: true,
    selection: unknown,
  });
  expect(await reopened.save(owner, centre, now)).toStrictEqual({
    ok: true,
    selection: unknown,
  });
  expect(await service.save(owner, centre, now)).toStrictEqual({
    ok: true,
    selection: unknown,
  });
  expect(
    (
      await sql().query(
        "SELECT deadline_base_revision, deadline_assignments_v1 FROM mobility.saved_offer WHERE id = $1",
        [first.id],
      )
    ).rows,
  ).toStrictEqual([
    { deadline_base_revision: null, deadline_assignments_v1: null },
  ]);
  expect(
    await reopened.get(owner, first.id, new Date("2026-10-01T12:00:00Z")),
  ).toStrictEqual({
    ok: true,
    selection: { ...first, reason: "expired" },
  });
  await sql().query(
    "UPDATE mobility.student_context SET period = 'S2' WHERE user_id = $1",
    [owner.userId],
  );
  const next = await save(service, owner, second);
  expect(new Set([first.id, sibling.id, theirs.id, next.id]).size).toBe(4);
  for (const id of [first.id, randomUUID()]) {
    expect(await reopened.get(other, id, now)).toStrictEqual(denied);
    expect(await reopened.remove(other, id, now)).toStrictEqual(denied);
  }
  expect(await reopened.remove(owner, first.id, now)).toStrictEqual({
    ok: true,
    id: first.id,
  });
  expect(await service.get(owner, first.id, now)).toStrictEqual(denied);
  expect(await service.list(owner, now)).toStrictEqual({
    ok: true,
    selections: [{ ...sibling, reason: "context_changed" }, next].sort((a, b) =>
      a.id.localeCompare(b.id),
    ),
  });
  expect(await service.list(other, now)).toStrictEqual({
    ok: true,
    selections: [theirs],
  });
});

it("reopens unidentified assignments by owner and site until withdrawal", async () => {
  const { owner, other, centre, campus, initial, reassigned } =
    await savedOfferScenario();
  const first = await save(createSavedOfferService(initial), owner, centre);
  const sibling = await save(
    createSavedOfferService(reassigned),
    owner,
    campus,
  );
  const theirs = await save(createSavedOfferService(reassigned), other, centre);
  expect(theirs.original).toStrictEqual(first.original);
  expect(
    await save(createSavedOfferService(initial), owner, centre),
  ).toStrictEqual(first);
  await closeDb();

  const same = createSavedOfferService(initial);
  const changed = createSavedOfferService(reassigned);
  const warning = { ...first, reason: "changed" };
  expect(await same.get(owner, first.id, now)).toStrictEqual({
    ok: true,
    selection: first,
  });
  expect(await changed.get(owner, first.id, now)).toStrictEqual({
    ok: true,
    selection: warning,
  });
  expect(await changed.save(owner, centre, now)).toStrictEqual({
    ok: true,
    selection: warning,
  });
  expect(await changed.list(owner, now)).toStrictEqual({
    ok: true,
    selections: [warning, sibling].sort((a, b) => a.id.localeCompare(b.id)),
  });
  expect(await changed.list(other, now)).toStrictEqual({
    ok: true,
    selections: [theirs],
  });
  expect(await changed.get(other, first.id, now)).toStrictEqual(denied);
  expect(await changed.remove(other, first.id, now)).toStrictEqual(denied);
  expect(await same.list(owner, now)).toStrictEqual({
    ok: true,
    selections: [first, { ...sibling, reason: "changed" }].sort((a, b) =>
      a.id.localeCompare(b.id),
    ),
  });
  expect(await save(same, owner, centre)).toStrictEqual(first);
  expect(await changed.remove(owner, first.id, now)).toStrictEqual({
    ok: true,
    id: first.id,
  });
  expect(await same.get(owner, first.id, now)).toStrictEqual(denied);
  const replacement = await save(changed, owner, centre);
  expect(replacement.id).not.toBe(first.id);
  expect(replacement.original).toStrictEqual(first.original);
  await closeDb();
  const reopened = createSavedOfferService(reassigned);
  expect(await reopened.list(owner, now)).toStrictEqual({
    ok: true,
    selections: [replacement, sibling].sort((a, b) => a.id.localeCompare(b.id)),
  });
  expect(await reopened.list(other, now)).toStrictEqual({
    ok: true,
    selections: [theirs],
  });
  expect(
    await createSavedOfferService(initial).get(owner, replacement.id, now),
  ).toStrictEqual({
    ok: true,
    selection: { ...replacement, reason: "changed" },
  });
});

it("rejects orphaned, malformed or inconsistent deadline evidence", async () => {
  const { owner, centre } = await savedOfferScenario();
  const revision = "a".repeat(64);
  const digest = "b".repeat(64);
  for (const [deadlineBaseRevision, deadlineAssignmentsV1] of [
    [null, digest],
    ["invalid", digest],
    [revision, "invalid"],
    [digest, null],
  ] as const) {
    await expect(
      getDb()
        .insert(savedOffer)
        .values({
          ...centre,
          userId: owner.userId,
          revision,
          deadlineBaseRevision,
          deadlineAssignmentsV1,
        }),
    ).rejects.toMatchObject({
      cause: { code: "23514", constraint: "saved_offer_deadline_evidence" },
    });
  }
});
