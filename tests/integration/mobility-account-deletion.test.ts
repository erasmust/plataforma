import { randomUUID } from "node:crypto";
import { closeDb } from "@ea/db";
import { type FileStore, getFileStore } from "@ea/files";
import {
  type Actor,
  getAuth,
  grantTeamRole,
  hasBeenInTeam,
  loadUserActorByEmail,
  registerAccountDeletionCleanup,
  revokeTeamRole,
  runAccountDeletionCleanups,
} from "@ea/identity";
import { saveEntry } from "@ea/institutions";
import {
  addDestinationInterest,
  exportProposalVersion,
  purgeMutableStudentDataForUser,
  recordHomeVisit,
  registerMobilityAccountDeletionCleanup,
  saveProposalDraft,
  saveProposalVersion,
  saveStudentContext,
} from "@ea/mobility";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seedPublicCatalog } from "../fixtures/public-catalog.ts";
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

/** The same for who has been in the team (`DeleteAccount.teamNote`). */
const KEPT_TEAM_TABLES = [
  "audit.event",
  "catalog.course_edition",
  "sources.capture_review",
];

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

  it("keeps only what a team member reviewed and published", async () => {
    const { email, userId } = await signUpVerified();
    expect(await hasBeenInTeam(userId)).toBe(false);
    await grantTeamRole({ email });
    expect(await hasBeenInTeam(userId)).toBe(true);
    await revokeTeamRole({ email });
    // What they did stays after leaving the team, and so does the notice.
    expect(await hasBeenInTeam(userId)).toBe(true);
    await seedPublicCatalog(userId);
    const headers = await signInHeaders(email);

    const deleted = await getAuth().api.deleteUser({
      body: { password: PASSWORD },
      headers,
    });
    expect(deleted.success).toBe(true);

    expect(await tablesMentioning(userId)).toEqual(KEPT_TEAM_TABLES);
    expect(await tablesMentioning(email)).toEqual([]);
  });
});

describe("student writes while the account is deleted (S-07, S-17)", () => {
  const source = {
    sourceUrl: "https://account-deletion.example.test/fuente",
    sourceQuote: "Fuente ficticia.",
  };
  let institutionId: string;
  let destinationInstitutionId: string;
  let degreeId: string;

  beforeAll(async () => {
    const entry = async (...args: Parameters<typeof saveEntry>) => {
      const saved = await saveEntry(...args);
      if (!saved.ok) throw new Error(saved.error);
      return saved.id;
    };
    const institution = (name: string) => {
      const code = `${name}-${randomUUID().slice(0, 8)}`;
      return entry(
        "institution",
        null,
        {
          code,
          name: `Universidad ficticia ${name}`,
          country: "España",
          website: `https://${code.toLowerCase()}.example.test`,
          ...source,
        },
        "synthetic",
      );
    };
    institutionId = await institution("ORIGEN");
    destinationInstitutionId = await institution("DESTINO");
    degreeId = await entry(
      "degree",
      null,
      { institutionId, name: "Grado ficticio", level: "Grado", ...source },
      "synthetic",
    );
  });

  async function signedIn() {
    const { email, userId } = await signUpVerified();
    const headers = await signInHeaders(email);
    return {
      userId,
      actor: await loadUserActorByEmail(email),
      deleteAccount: () =>
        getAuth().api.deleteUser({ body: { password: PASSWORD }, headers }),
    };
  }

  const saveContext = (actor: Actor) =>
    saveStudentContext(actor, {
      institutionId,
      degreeId,
      period: "S1",
      languages: ["Inglés"],
      originCourseIds: [],
    });
  const addDestination = (actor: Actor) =>
    addDestinationInterest(actor, {
      destinationInstitutionId,
      priority: 1,
      notes: NOTE,
    });
  const draft = () => ({
    destinationInstitutionId,
    period: "S1",
    title: TITLE,
  });

  /** Resolves once a query like this one waits for a lock. */
  const waitForBlocked = (query: string) =>
    expect
      .poll(
        async () =>
          (
            await sql().query(
              `SELECT 1 FROM pg_stat_activity
               WHERE datname = current_database() AND wait_event_type = 'Lock'
                 AND query ILIKE $1`,
              [query],
            )
          ).rowCount,
        { timeout: 5000 },
      )
      .toBe(1);
  const ACCOUNT_LOCK = 'select%"identity"."user"%for update%';

  async function expectNothingLeft(userId: string) {
    for (const table of [...MUTABLE_TABLES, 'identity."session"']) {
      expect(await countRows(table, userId), table).toBe(0);
    }
  }

  it("refuses every write of a session read before the deletion", async () => {
    const { userId, actor, deleteAccount } = await signedIn();
    expect((await deleteAccount()).success).toBe(true);

    const refused = { ok: false, error: "unauthenticated" };
    expect(await saveContext(actor)).toEqual(refused);
    expect(await addDestination(actor)).toEqual(refused);
    expect(await saveProposalDraft(actor, draft())).toEqual(refused);
    expect(await recordHomeVisit(actor)).toEqual(refused);
    await expectNothingLeft(userId);
  });

  it("removes every row written between the cleanup and the deletion", async () => {
    const student = await signedIn();
    const control = await signUpVerified();
    await seedMobility(control.userId);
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
      expect((await student.deleteAccount()).success).toBe(true);
    } finally {
      unregister();
    }
    for (const table of MUTABLE_TABLES) {
      expect(await countRows(table, student.userId), table).toBe(0);
      expect(await countRows(table, control.userId), table).toBeGreaterThan(0);
    }

    // A request that resolved its session before the deletion ends up here.
    expect(await recordHomeVisit(student.actor)).toEqual({
      ok: false,
      error: "unauthenticated",
    });
    expect(await countRows("mobility.home_visit", student.userId)).toBe(0);
  });

  it("removes a destination that was being added", async () => {
    const { userId, actor, deleteAccount } = await signedIn();
    expect(await saveContext(actor)).toMatchObject({ ok: true });
    const barrier = await sql().connect();
    const key = `ea.mobility.finalists:${userId}`;
    try {
      await barrier.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [
        key,
      ]);
      const adding = addDestination(actor);
      await waitForBlocked("select pg_advisory_xact_lock%");
      const deleting = deleteAccount();
      await Promise.race([deleting, waitForBlocked(ACCOUNT_LOCK)]);
      await barrier.query(
        "SELECT pg_advisory_unlock(hashtextextended($1, 0))",
        [key],
      );
      expect(await adding).toMatchObject({ ok: true });
      expect((await deleting).success).toBe(true);
    } finally {
      // Ends the session, and with it the lock if the test stopped early.
      barrier.release(true);
    }
    await expectNothingLeft(userId);
  });

  it("removes a draft that was being saved", async () => {
    const { userId, actor, deleteAccount } = await signedIn();
    expect(await saveContext(actor)).toMatchObject({ ok: true });
    let deleting: ReturnType<typeof deleteAccount> | undefined;
    const saved = await saveProposalDraft(actor, draft(), {
      attribute: async (_tx, _actor, _scope, blocks) => {
        deleting = deleteAccount();
        await Promise.race([deleting, waitForBlocked(ACCOUNT_LOCK)]);
        return blocks;
      },
    });
    expect(saved).toMatchObject({ ok: true });
    expect((await deleting)?.success).toBe(true);
    await expectNothingLeft(userId);
  });

  describe("the PDF of a version", () => {
    async function withVersion() {
      const student = await signedIn();
      expect(await saveContext(student.actor)).toMatchObject({ ok: true });
      const course = (code: string) => ({
        code,
        title: "Asignatura ficticia",
        creditsValue: "6",
        creditsSystem: "ECTS",
        period: "S1",
      });
      const saved = await saveProposalDraft(student.actor, {
        ...draft(),
        blocks: [
          {
            id: "bloque",
            status: "sin_evaluar",
            originItems: [course("ORIGEN")],
            destinationItems: [course("DESTINO")],
          },
        ],
      });
      if (!saved.ok) throw new Error(saved.error);
      const version = await saveProposalVersion(student.actor, saved.draft.id, {
        idempotencyKey: randomUUID(),
        expectedRevision: 1,
      });
      if (!version.ok) throw new Error(version.error);
      return { ...student, versionId: version.version.id };
    }

    /** The real store, with something that happens before each file. */
    function storeAfter(before: () => Promise<unknown>) {
      const store = getFileStore();
      const stored: string[] = [];
      const files: FileStore = {
        get: (key) => store.get(key),
        exists: (key) => store.exists(key),
        async put(bytes, options) {
          await before();
          const key = await store.put(bytes, options);
          stored.push(key);
          return key;
        },
      };
      return { files, stored };
    }

    it("is not stored once the account is gone", async () => {
      const { userId, actor, versionId, deleteAccount } = await withVersion();
      expect((await deleteAccount()).success).toBe(true);
      const { files, stored } = storeAfter(async () => {});
      expect(await exportProposalVersion(actor, versionId, { files })).toEqual({
        ok: false,
        error: "unauthenticated",
      });
      expect(stored).toEqual([]);
      expect(await countRows("mobility.proposal_export", userId)).toBe(0);
    });

    it("gives up on a store that does not answer, and can be asked again", async () => {
      const { userId, actor, versionId } = await withVersion();
      const deadline = new AbortController();
      const timeout = vi
        .spyOn(AbortSignal, "timeout")
        .mockReturnValue(deadline.signal);
      const lockAccount = () =>
        sql().query(
          'SELECT 1 FROM identity."user" WHERE id = $1 FOR UPDATE NOWAIT',
          [userId],
        );
      const files: FileStore = {
        ...getFileStore(),
        put: (_bytes, options) =>
          new Promise((_, reject) => {
            const stop = () => reject(new Error("synthetic deadline"));
            // Without a deadline this store would never answer.
            if (!options?.signal) return stop();
            options.signal.addEventListener("abort", stop);
            void expect(lockAccount())
              .rejects.toMatchObject({ code: "55P03" })
              .finally(() => deadline.abort());
          }),
      };
      try {
        await expect(
          exportProposalVersion(actor, versionId, { files }),
        ).rejects.toThrow("synthetic deadline");
        expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000);
      } finally {
        timeout.mockRestore();
      }
      // Nothing is held or recorded, and the next attempt works.
      expect((await lockAccount()).rowCount).toBe(1);
      expect(await countRows("mobility.proposal_export", userId)).toBe(0);
      expect(await exportProposalVersion(actor, versionId)).toMatchObject({
        ok: true,
        created: true,
      });
    });

    it("is stored with its record before the account goes", async () => {
      const { userId, actor, versionId, deleteAccount } = await withVersion();
      let deleting: ReturnType<typeof deleteAccount> | undefined;
      const { files, stored } = storeAfter(async () => {
        deleting = deleteAccount();
        await Promise.race([deleting, waitForBlocked(ACCOUNT_LOCK)]);
      });
      const exported = await exportProposalVersion(actor, versionId, { files });
      expect(exported).toMatchObject({ ok: true, created: true });
      expect((await deleting)?.success).toBe(true);
      // Versions and exports are kept until Q-06, always with their record.
      const { rows } = await sql().query(
        "SELECT file_key FROM mobility.proposal_export WHERE user_id = $1",
        [userId],
      );
      expect(rows).toEqual(stored.map((file_key) => ({ file_key })));
    });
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
