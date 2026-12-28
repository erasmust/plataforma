import { randomUUID } from "node:crypto";
import { closeDb } from "@ea/db";
import {
  getAuth,
  loadUserActorByEmail,
  registerAccountDeletionCleanup,
  runAccountDeletionCleanups,
} from "@ea/identity";
import {
  purgeMutableStudentDataForUser,
  recordHomeVisit,
  registerMobilityAccountDeletionCleanup,
} from "@ea/mobility";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeSql,
  cookieHeaders,
  newEmail,
  PASSWORD,
  sql,
  verificationTokenFor,
} from "./helpers.ts";

const NOTE = "Nota privada ficticia sobre la preferencia de destino";
const TITLE = "Título privado ficticio de la propuesta";

let unregisterMobility: (() => void) | undefined;

beforeAll(() => {
  // The web gate does this when authentication starts (apps/web auth route).
  unregisterMobility = registerMobilityAccountDeletionCleanup();
});

afterAll(async () => {
  unregisterMobility?.();
  await closeSql();
  await closeDb();
});

async function signUpVerified() {
  const email = newEmail();
  const { user } = await getAuth().api.signUpEmail({
    body: { email, password: PASSWORD, name: "" },
  });
  await getAuth().api.verifyEmail({
    query: { token: verificationTokenFor(email) },
  });
  return { email, userId: user.id };
}

async function signInHeaders(email: string): Promise<Headers> {
  const { headers } = await getAuth().api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  return cookieHeaders(headers);
}

/** Synthetic mutable and immutable mobility rows for one fictitious user. */
async function seedMobility(userId: string) {
  const origin = randomUUID();
  const destA = randomUUID();
  const destB = randomUUID();
  await sql().query(
    `INSERT INTO mobility.saved_offer
       (user_id, offer_id, origin_institution_id, degree_id, destination_institution_id,
        site_type, site_id, academic_year, period, revision)
     VALUES ($1, $2, $3, $4, $5, 'centre', $6, '2026-27', 'S1', $7)`,
    [
      userId,
      randomUUID(),
      origin,
      randomUUID(),
      destA,
      randomUUID(),
      "a".repeat(64),
    ],
  );
  await sql().query(
    `INSERT INTO mobility.student_context (user_id, institution_id, degree_id, period)
     VALUES ($1, $2, $3, 'S1')`,
    [userId, origin, randomUUID()],
  );
  await sql().query(
    `INSERT INTO mobility.destination_interest
       (user_id, origin_institution_id, destination_institution_id, notes)
     VALUES ($1, $2, $3, $5), ($1, $2, $4, NULL)`,
    [userId, origin, destA, destB, NOTE],
  );
  await sql().query(
    `INSERT INTO mobility.proposal_draft
       (user_id, origin_institution_id, destination_institution_id, period, title)
     VALUES ($1, $2, $3, 'S1', $4)`,
    [userId, origin, destA, TITLE],
  );
  const {
    rows: [version],
  } = await sql().query(
    `INSERT INTO mobility.proposal_version
       (user_id, origin_institution_id, destination_institution_id,
        version_number, idempotency_key, snapshot)
     VALUES ($1, $2, $3, 1, $4, '{}'::jsonb)
     RETURNING id`,
    [userId, origin, destA, `key-${userId}`],
  );
  await sql().query(
    `INSERT INTO mobility.proposal_export
       (version_id, user_id, origin_institution_id, file_key, size_bytes)
     VALUES ($1, $2, $3, $4, 10)`,
    [version.id, userId, origin, `exports/${"a".repeat(64)}`],
  );
  await sql().query(
    `INSERT INTO mobility.home_visit (user_id, last_seen_at, since_at)
     VALUES ($1, now(), now() - interval '2 days')`,
    [userId],
  );
}

async function countRows(table: string, userId: string): Promise<number> {
  const { rows } = await sql().query(
    `SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1`,
    [userId],
  );
  return rows[0].n;
}

const MUTABLE_TABLES = [
  "mobility.saved_offer",
  "mobility.student_context",
  "mobility.destination_interest",
  "mobility.proposal_draft",
  "mobility.home_visit",
] as const;

// Deferred to the legal consultation Q-06 (#56): the first phase of S-17 must
// leave them exactly as they were.
const DEFERRED_TABLES = [
  "mobility.proposal_version",
  "mobility.proposal_export",
] as const;

describe("account deletion removes mutable mobility data (S-07, S-17)", () => {
  it("deletes the context, destinations, drafts and home visit of the deleted account only, keeps the Q-06 tables and leaves no personal data in audit.event", async () => {
    const target = await signUpVerified();
    const control = await signUpVerified();
    await seedMobility(target.userId);
    await seedMobility(control.userId);
    const targetHeaders = await signInHeaders(target.email);
    const saved = (userId: string) =>
      sql().query("SELECT * FROM mobility.saved_offer WHERE user_id = $1", [
        userId,
      ]);
    expect((await saved(target.userId)).rows).toHaveLength(1);
    const controlOffers = (await saved(control.userId)).rows;
    expect(controlOffers).toHaveLength(1);

    expect(await countRows("mobility.student_context", target.userId)).toBe(1);
    expect(
      await countRows("mobility.destination_interest", target.userId),
    ).toBe(2);
    expect(await countRows("mobility.proposal_draft", target.userId)).toBe(1);

    const deleted = await getAuth().api.deleteUser({
      body: { password: PASSWORD },
      headers: targetHeaders,
    });
    expect(deleted.success).toBe(true);

    for (const table of MUTABLE_TABLES) {
      expect(await countRows(table, target.userId), table).toBe(0);
    }
    // Other accounts keep every row.
    expect((await saved(control.userId)).rows).toStrictEqual(controlOffers);
    expect(await countRows("mobility.student_context", control.userId)).toBe(1);
    expect(
      await countRows("mobility.destination_interest", control.userId),
    ).toBe(2);
    expect(await countRows("mobility.proposal_draft", control.userId)).toBe(1);
    expect(await countRows("mobility.home_visit", control.userId)).toBe(1);

    // Saved versions and exports wait for Q-06: neither touched nor weakened.
    for (const table of DEFERRED_TABLES) {
      expect(await countRows(table, target.userId), table).toBe(1);
    }
    const { rows: triggers } = await sql().query(
      `SELECT tgenabled FROM pg_trigger
       WHERE tgname = 'proposal_version_immutable'
         AND tgrelid = 'mobility.proposal_version'::regclass`,
    );
    expect(triggers).toEqual([{ tgenabled: "O" }]);

    const { rows: auditRows } = await sql().query(
      "SELECT t::text AS row FROM audit.event t",
    );
    const aboutTarget = auditRows.filter(({ row }) =>
      (row as string).includes(target.userId),
    );
    expect(aboutTarget.length).toBeGreaterThan(0);
    expect(aboutTarget.map(({ row }) => row).join("\n")).toContain(
      "user.deleted",
    );
    for (const { row } of auditRows) {
      expect(row).not.toContain(target.email);
      expect(row).not.toContain(NOTE);
      expect(row).not.toContain(TITLE);
    }
    for (const { row } of aboutTarget) {
      expect(row).not.toContain("@");
    }
  });

  it("deletes an account without any mobility data", async () => {
    const empty = await signUpVerified();
    const headers = await signInHeaders(empty.email);

    const deleted = await getAuth().api.deleteUser({
      body: { password: PASSWORD },
      headers,
    });

    expect(deleted.success).toBe(true);
    const { rows } = await sql().query(
      "SELECT count(*)::int AS n FROM identity.user WHERE id = $1",
      [empty.userId],
    );
    expect(rows[0].n).toBe(0);
  });

  it("keeps the account when a cleanup fails, so the deletion can be retried", async () => {
    const student = await signUpVerified();
    await seedMobility(student.userId);
    const headers = await signInHeaders(student.email);
    const unregisterFailing = registerAccountDeletionCleanup(
      "s07-failing-test",
      async () => {
        throw new Error("synthetic cleanup failure");
      },
    );

    try {
      await expect(
        getAuth().api.deleteUser({ body: { password: PASSWORD }, headers }),
      ).rejects.toThrow();
    } finally {
      unregisterFailing();
    }

    const { rows } = await sql().query(
      "SELECT count(*)::int AS n FROM identity.user WHERE id = $1",
      [student.userId],
    );
    expect(rows[0].n).toBe(1);

    // Retry once the failure is gone: the cleanups are idempotent.
    const retried = await getAuth().api.deleteUser({
      body: { password: PASSWORD },
      headers,
    });
    expect(retried.success).toBe(true);
    for (const table of MUTABLE_TABLES) {
      expect(await countRows(table, student.userId), table).toBe(0);
    }
  });
});

/**
 * Kept on purpose until Q-06 (#56), and described to the student before the
 * deletion (`DeleteAccount.auditNote`). A table that starts to hold a user id
 * must be cleaned with the account or be declared here and in that notice.
 */
const KEPT_TABLES = [
  "audit.event",
  "engine.analysis",
  ...DEFERRED_TABLES,
].sort();

/** Tables with a row that mentions the text, in any column. */
async function tablesMentioning(value: string): Promise<string[]> {
  const { rows: tables } = await sql().query<{ name: string }>(
    `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
     WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
     ORDER BY 1`,
  );
  const found: string[] = [];
  for (const { name } of tables) {
    const { rowCount } = await sql().query(
      `SELECT 1 FROM ${name} t WHERE strpos(t::text, $1) > 0 LIMIT 1`,
      [value],
    );
    if (rowCount) found.push(name);
  }
  return found;
}

describe("every table with student data (S-07, S-17)", () => {
  it("is emptied with the account or declared as kept", async () => {
    const { email, userId } = await signUpVerified();
    await seedMobility(userId);
    await sql().query(
      `INSERT INTO engine.analysis
         (user_id, origin_institution_id, destination_institution_id,
          context_id, input_fingerprint, similarity_model_version, disclaimer)
       VALUES ($1, $2, $3, $4, $5, 'synthetic', 'Decide tu universidad.')`,
      [userId, randomUUID(), randomUUID(), randomUUID(), "b".repeat(64)],
    );
    const headers = await signInHeaders(email);
    await sql().query(
      `INSERT INTO identity.two_factor (id, secret, backup_codes, user_id)
       VALUES ($1, 'synthetic', 'synthetic', $2)`,
      [randomUUID(), userId],
    );

    // The check means nothing for a table this test forgot to fill.
    const { rows: owned } = await sql().query<{ name: string }>(
      `SELECT DISTINCT format('%I.%I', table_schema, table_name) AS name
       FROM information_schema.columns c
       JOIN information_schema.tables USING (table_schema, table_name)
       WHERE c.column_name = 'user_id' AND table_type = 'BASE TABLE'`,
    );
    expect(owned.length).toBeGreaterThan(0);
    expect(await tablesMentioning(userId)).toEqual(
      expect.arrayContaining(owned.map(({ name }) => name)),
    );

    const deleted = await getAuth().api.deleteUser({
      body: { password: PASSWORD },
      headers,
    });
    expect(deleted.success).toBe(true);

    expect(await tablesMentioning(userId)).toEqual(KEPT_TABLES);
    expect(await tablesMentioning(email)).toEqual([]);
  });

  it("stays empty when the student writes while the account is deleted", async () => {
    const student = await signUpVerified();
    const control = await signUpVerified();
    await seedMobility(control.userId);
    const headers = await signInHeaders(student.email);
    const actor = await loadUserActorByEmail(student.email);
    // Runs after the cleanup of mobility and before the account is removed.
    const unregister = registerAccountDeletionCleanup(
      "synthetic-late-write",
      async (userId) => {
        if (userId !== student.userId) return;
        await seedMobility(userId);
        await sql().query(
          "DELETE FROM mobility.student_context WHERE user_id = $1",
          [userId],
        );
      },
    );
    try {
      const deleted = await getAuth().api.deleteUser({
        body: { password: PASSWORD },
        headers,
      });
      expect(deleted.success).toBe(true);
    } finally {
      unregister();
    }
    for (const table of MUTABLE_TABLES) {
      expect(await countRows(table, student.userId), table).toBe(0);
      expect(await countRows(table, control.userId), table).toBeGreaterThan(0);
    }

    // A request that resolved its session before the deletion ends up here.
    expect(await recordHomeVisit(actor)).toEqual({
      ok: false,
      error: "unauthenticated",
    });
    expect(await countRows("mobility.home_visit", student.userId)).toBe(0);
  });
});

describe("purgeMutableStudentDataForUser (S-17)", () => {
  it("is idempotent, counts what it deletes and rejects an empty id", async () => {
    const student = await signUpVerified();
    const other = await signUpVerified();
    await seedMobility(student.userId);
    await seedMobility(other.userId);

    expect(await purgeMutableStudentDataForUser(student.userId)).toEqual({
      studentContexts: 1,
      destinationInterests: 2,
      savedOffers: 1,
      proposalDrafts: 1,
      homeVisits: 1,
    });
    expect(await purgeMutableStudentDataForUser(student.userId)).toEqual({
      studentContexts: 0,
      destinationInterests: 0,
      savedOffers: 0,
      proposalDrafts: 0,
      homeVisits: 0,
    });
    expect(
      await purgeMutableStudentDataForUser(`ghost-${randomUUID()}`),
    ).toEqual({
      studentContexts: 0,
      destinationInterests: 0,
      savedOffers: 0,
      proposalDrafts: 0,
      homeVisits: 0,
    });
    expect(await countRows("mobility.proposal_draft", other.userId)).toBe(1);
    await expect(purgeMutableStudentDataForUser("")).rejects.toThrow(
      "needs a user id",
    );

    // The running registry reaches the same purge through the identity hook.
    await runAccountDeletionCleanups(other.userId);
    for (const table of MUTABLE_TABLES) {
      expect(await countRows(table, other.userId), table).toBe(0);
    }
  });
});
