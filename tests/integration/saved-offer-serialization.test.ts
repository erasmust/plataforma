import { closeDb, type DbTransaction } from "@ea/db";
import pg from "pg";
import { afterAll, expect, it } from "vitest";
import { createSavedOfferTrial } from "../../packages/core/mobility/src/saved-offer.ts";
import { savedOfferScenario } from "../fixtures/saved-offer-snapshot.ts";
import { closeSql, sql } from "./helpers.ts";

afterAll(closeDb);
afterAll(closeSql);

const now = new Date("2026-09-20T12:00:00Z");
const denied = { ok: false, error: "forbidden" };

async function observe(tx: DbTransaction) {
  const { rows } = await tx.execute<{
    pid: number;
    xid: string;
    role: string;
    isolation: string;
  }>(`SELECT pg_backend_pid() AS pid, pg_current_xact_id()::text AS xid,
      current_user AS role, current_setting('transaction_isolation') AS isolation`);
  const [cut] = rows;
  if (!cut) throw new Error("Missing SQL transaction");
  expect(cut).toMatchObject({ role: "ea_app", isolation: "repeatable read" });
  return cut;
}

// The observer runs on the actual transaction after the context and catalogue
// reads. Never substitute a driver, transaction, offer, verifier or SQL error.
function barrier() {
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    async hold() {
      enter();
      await released;
    },
    wait(operation: Promise<unknown>) {
      return Promise.race([
        entered,
        operation.then(() => {
          throw new Error("Service finished before the SQL barrier");
        }),
      ]);
    },
    release,
  };
}

async function persisted(userId: string) {
  const rows = await sql().query(
    "SELECT id, revision FROM mobility.saved_offer WHERE user_id = $1",
    [userId],
  );
  const events = await sql().query(
    `SELECT subject_id FROM audit.event WHERE actor_user_id = $1
     AND subject_type = 'saved_offer' AND action = 'mobility.offer_saved'`,
    [userId],
  );
  return { rows: rows.rows, events: events.rows };
}

it.each(["same", "reuse", "second conflict"])(
  "serializes two real saves of one D39 key (%s)",
  async (mode) => {
    const { owner, centre, campus, initial } = await savedOfferScenario();
    const trial = createSavedOfferTrial();
    const first = barrier();
    const retry = barrier();
    const loserCuts: Awaited<ReturnType<typeof observe>>[] = [];
    const winnerCuts: Awaited<ReturnType<typeof observe>>[] = [];
    const loser = trial({
      async readConditions(tx, ids) {
        expect(ids).toEqual([centre.offerId]);
        loserCuts.push(await observe(tx));
        if (loserCuts.length === 1) await first.hold();
        if (loserCuts.length === 2 && mode === "second conflict")
          await retry.hold();
        return initial;
      },
    });
    const winner = trial({
      async readConditions(tx, ids) {
        expect(ids).toEqual([centre.offerId]);
        winnerCuts.push(await observe(tx));
        return initial;
      },
    });

    const input = { ...centre };
    const pending = loser.save(owner, input, now);
    const settled = Promise.allSettled([pending]);
    try {
      // B1 holds its old snapshot. A1 commits the same unique key first.
      await first.wait(pending);
      const saved = await winner.save(owner, centre, now);
      if (!saved.ok) throw new Error(saved.error);
      expect(saved.selection.original.scope).toStrictEqual(centre);
      expect(saved.selection.reason).toBeNull();
      expect(winnerCuts).toHaveLength(1);
      expect(loserCuts[0]?.pid).not.toBe(winnerCuts[0]?.pid);
      // Diagnostic: reuse of a caller-owned object after validation must
      // not redirect the internal retry to a different accredited site.
      if (mode === "reuse") Object.assign(input, campus);
      first.release();

      if (mode === "second conflict") {
        // B2 now sees A1. Replace it with A2 before B2 reaches INSERT.
        await retry.wait(pending);
        const id = saved.selection.id;
        expect(await winner.remove(owner, id, now)).toStrictEqual({
          ok: true,
          id,
        });
        const next = await winner.save(owner, centre, now);
        if (!next.ok) throw new Error(next.error);
        expect(next.selection.id).not.toBe(id);
        retry.release();
        await expect(pending).rejects.toMatchObject({
          cause: { code: "40001" },
        });
        const db = await persisted(owner.userId);
        expect(db.rows).toStrictEqual([
          {
            id: next.selection.id,
            revision: saved.selection.original.revision,
          },
        ]);
        expect(db.events.map((row) => row.subject_id).sort()).toEqual(
          [id, next.selection.id].sort(),
        );
      } else {
        const result = await pending;
        const db = await persisted(owner.userId);
        expect({ result, ...db }).toStrictEqual({
          result: saved,
          rows: [
            {
              id: saved.selection.id,
              revision: saved.selection.original.revision,
            },
          ],
          events: [{ subject_id: saved.selection.id }],
        });
      }
      expect(loserCuts).toHaveLength(2);
      expect(new Set(loserCuts.map(({ xid }) => xid)).size).toBe(2);
    } finally {
      first.release();
      retry.release();
      await settled;
    }
  },
);

it("rechecks the account after a concurrent delete before writing anything", async () => {
  const { owner, centre, initial } = await savedOfferScenario();
  const api = createSavedOfferTrial()(initial);
  const writer = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await writer.connect();
  let settled: Promise<unknown> | undefined;
  try {
    await writer.query("BEGIN");
    const lock = await writer.query(
      'SELECT current_user FROM identity."user" WHERE id = $1 FOR UPDATE',
      [owner.userId],
    );
    expect(lock.rows).toEqual([{ current_user: "ea_app" }]);
    const pending = api.save(owner, centre, now);
    settled = Promise.allSettled([pending]);
    await expect
      .poll(
        async () => {
          await writer.query("SELECT pg_stat_clear_snapshot()");
          const waiters = await writer.query(
            `SELECT usename FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'
           AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
           AND query ILIKE '%identity%user%for key share%'`,
          );
          return waiters.rows;
        },
        { timeout: 5000 },
      )
      .toStrictEqual([{ usename: "ea_app" }]);
    // Isolate the account lock. Keep the synthetic context deliberately:
    // a missing context would also deny the save and mask a missing recheck.
    const removed = await writer.query(
      'DELETE FROM identity."user" WHERE id = $1',
      [owner.userId],
    );
    expect(removed.rowCount).toBe(1);
    await writer.query("COMMIT");
    expect(await pending).toStrictEqual(denied);
    expect(
      (
        await writer.query(
          "SELECT 1 FROM mobility.student_context WHERE user_id = $1",
          [owner.userId],
        )
      ).rowCount,
    ).toBe(1);
    expect(await persisted(owner.userId)).toStrictEqual({
      rows: [],
      events: [],
    });
  } finally {
    await writer.end();
    await settled;
  }
});

it("keeps a reader's cut through withdrawal and denies the following read", async () => {
  const { owner, centre, initial } = await savedOfferScenario();
  const trial = createSavedOfferTrial();
  const writer = trial(initial);
  const saved = await writer.save(owner, centre, now);
  if (!saved.ok) throw new Error(saved.error);
  const { id } = saved.selection;
  const gate = barrier();
  let batches = 0;
  const reader = trial({
    async readConditions(tx, ids) {
      expect(ids).toEqual([centre.offerId]);
      batches++;
      const before = await observe(tx);
      await gate.hold();
      expect(await observe(tx)).toStrictEqual(before);
      return initial;
    },
  });
  const pending = reader.get(owner, id, now);
  try {
    await gate.wait(pending);
    expect(await writer.remove(owner, id, now)).toStrictEqual({ ok: true, id });
    gate.release();
    expect(await pending).toStrictEqual(saved);
    expect(await reader.get(owner, id, now)).toStrictEqual(denied);
    expect(await reader.list(owner, now)).toStrictEqual({
      ok: true,
      selections: [],
    });
    expect(batches).toBe(1);
  } finally {
    gate.release();
    await Promise.allSettled([pending]);
  }
});
