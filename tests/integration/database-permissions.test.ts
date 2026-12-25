import { grantRuntimeAccess } from "@ea/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeSql, sql } from "./helpers.ts";

const app = new pg.Client({ connectionString: process.env.DATABASE_URL });

beforeAll(async () => {
  await app.connect();
});

afterAll(async () => {
  await app.end();
  await closeSql();
});

describe("application database login (S-02)", () => {
  it("provisions and authenticates a password using only a SCRAM verifier in SQL", async () => {
    const original = process.env.DATABASE_URL;
    if (!original) throw new Error("DATABASE_URL is required");
    const password = "synthetic-'\\-½-password";
    const testUrl = new URL(original);
    testUrl.password = encodeURIComponent(password);
    process.env.DATABASE_URL = testUrl.toString();

    const query = vi.spyOn(pg.Client.prototype, "query");
    try {
      // This also signs in as ea_app with the original, unnormalized password.
      await grantRuntimeAccess();
      const statements = query.mock.calls.map(([statement]) => statement);
      const validVerifier = statements.some(
        (statement) =>
          typeof statement === "string" &&
          /^ALTER ROLE ea_app PASSWORD 'SCRAM-SHA-256\$\d+:[\w+/=]+\$[\w+/=]+:[\w+/=]+'$/.test(
            statement,
          ),
      );
      expect(validVerifier).toBe(true);
      expect(
        statements.some(
          (statement) =>
            typeof statement === "string" && statement.includes("synthetic-"),
        ),
      ).toBe(false);
    } finally {
      query.mockRestore();
      process.env.DATABASE_URL = original;
      await grantRuntimeAccess();
    }
  });

  it("authenticates as a login without elevated role attributes or ownership", async () => {
    const { rows } = await app.query(`
      SELECT current_user AS login,
             NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) AS restricted,
             NOT EXISTS (SELECT FROM pg_auth_members WHERE member = r.oid) AS no_memberships,
             NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid = 'pg_authid'::regclass
                         AND refobjid = r.oid AND deptype = 'o') AS no_ownership
      FROM pg_roles r WHERE rolname = current_user
    `);
    expect(rows).toEqual([
      {
        login: "ea_app",
        restricted: true,
        no_memberships: true,
        no_ownership: true,
      },
    ]);
  });

  it("can delete an expired rate limit row as ea_app", async () => {
    const key = "rate-limit-permission-check";
    await app.query("BEGIN");
    try {
      await app.query(
        "INSERT INTO identity.rate_limit (id, key, count, last_request) VALUES ($1, $1, 1, 0)",
        [key],
      );
      const { rowCount } = await app.query(
        "DELETE FROM identity.rate_limit WHERE key = $1",
        [key],
      );
      expect(rowCount).toBe(1);
    } finally {
      await app.query("ROLLBACK");
    }
  });

  it("can insert and read rule versions with only SELECT and INSERT as ea_app", async () => {
    await app.query("BEGIN");
    try {
      const {
        rows: [institution],
      } = await app.query<{ id: string }>(`
        INSERT INTO institutions.institution (code, name, country, website, source_url, source_quote)
        VALUES ('RULE-PERMISSION', 'Test', 'Test', 'https://example.test', 'https://example.test', 'Synthetic source.')
        RETURNING id
      `);
      const insert = `
        INSERT INTO institutions.rule (institution_id, previous_id, type, status, params, valid_from, source_url, source_quote)
        VALUES ($1, $2, 'language', $3, '{"evidence":"accredited","match":"any"}', '2030-01-01',
          'https://example.test/rules', 'Synthetic source.')
        RETURNING id
      `;
      const {
        rows: [original],
      } = await app.query<{ id: string }>(insert, [
        institution?.id,
        null,
        "draft",
      ]);
      await app.query(insert, [institution?.id, original?.id, "published"]);
      const result = await app.query(
        "SELECT status FROM institutions.rule WHERE institution_id = $1 ORDER BY status",
        [institution?.id],
      );
      expect(result.rows).toEqual([
        { status: "draft" },
        { status: "published" },
      ]);
    } finally {
      await app.query("ROLLBACK");
    }

    for (const statement of [
      "UPDATE institutions.rule SET source_quote = source_quote WHERE false",
      "DELETE FROM institutions.rule WHERE false",
      "TRUNCATE institutions.rule",
      "ALTER TABLE institutions.rule ADD COLUMN unexpected integer",
    ]) {
      await expect(app.query(statement)).rejects.toMatchObject({
        code: "42501",
      });
    }
    const { rows } = await app.query(`
      SELECT privilege_type FROM information_schema.role_table_grants
      WHERE grantee = current_user AND table_schema = 'institutions' AND table_name = 'rule'
      ORDER BY privilege_type
    `);
    expect(rows).toEqual([
      { privilege_type: "INSERT" },
      { privilege_type: "SELECT" },
    ]);
  });

  it("enforces least-privilege column updates and blocks DELETE/TRUNCATE on offer tables as ea_app (I3-01)", async () => {
    for (const table of ["programme", "call", "agreement", "offer"]) {
      for (const statement of [
        `DELETE FROM institutions.${table} WHERE false`,
        `TRUNCATE institutions.${table}`,
        `ALTER TABLE institutions.${table} ADD COLUMN unexpected integer`,
      ]) {
        await expect(app.query(statement)).rejects.toMatchObject({
          code: "42501",
        });
      }
    }

    // Parent/scope keys must remain immutable to ea_app.
    for (const statement of [
      "UPDATE institutions.call SET institution_id = institution_id WHERE false",
      "UPDATE institutions.call SET programme_id = programme_id WHERE false",
      "UPDATE institutions.call SET academic_year = academic_year WHERE false",
      "UPDATE institutions.agreement SET origin_institution_id = origin_institution_id WHERE false",
      "UPDATE institutions.agreement SET destination_institution_id = destination_institution_id WHERE false",
      "UPDATE institutions.offer SET call_id = call_id WHERE false",
      "UPDATE institutions.offer SET agreement_id = agreement_id WHERE false",
      "UPDATE institutions.offer SET degree_id = degree_id WHERE false",
    ]) {
      await expect(app.query(statement)).rejects.toMatchObject({
        code: "42501",
      });
    }
  });

  it("grants student_context CRUD without user_id/id reassignment and keeps new mobility objects private (I2-08)", async () => {
    await app.query("BEGIN");
    try {
      const {
        rows: [row],
      } = await app.query<{ id: string }>(`
        INSERT INTO mobility.student_context
          (user_id, institution_id, degree_id, period, languages, origin_course_ids)
        VALUES ('synthetic-perm-user', gen_random_uuid(), gen_random_uuid(), 'S1', ARRAY['Inglés'], '{}')
        RETURNING id
      `);
      await app.query(
        "UPDATE mobility.student_context SET period = 'S2' WHERE id = $1",
        [row?.id],
      );
      const { rowCount } = await app.query(
        "DELETE FROM mobility.student_context WHERE id = $1",
        [row?.id],
      );
      expect(rowCount).toBe(1);
    } finally {
      await app.query("ROLLBACK");
    }

    for (const statement of [
      "UPDATE mobility.student_context SET user_id = user_id WHERE false",
      "UPDATE mobility.student_context SET id = id WHERE false",
      "UPDATE mobility.student_context SET created_at = created_at WHERE false",
      "TRUNCATE mobility.student_context",
      "ALTER TABLE mobility.student_context ADD COLUMN unexpected integer",
    ]) {
      await expect(app.query(statement)).rejects.toMatchObject({
        code: "42501",
      });
    }

    try {
      await sql().query(`
        ALTER DEFAULT PRIVILEGES IN SCHEMA mobility GRANT SELECT ON TABLES TO ea_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA mobility GRANT USAGE ON SEQUENCES TO ea_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA mobility GRANT EXECUTE ON ROUTINES TO ea_app;
      `);
      await grantRuntimeAccess();
      await sql().query(`
        CREATE TABLE mobility.ungranted_probe (id integer);
        CREATE SEQUENCE mobility.ungranted_probe_seq;
        CREATE FUNCTION mobility.ungranted_probe_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';
      `);
      await expect(
        app.query("SELECT * FROM mobility.ungranted_probe"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        app.query("SELECT nextval('mobility.ungranted_probe_seq')"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        app.query("SELECT mobility.ungranted_probe_fn()"),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await sql().query(`
        DROP FUNCTION IF EXISTS mobility.ungranted_probe_fn();
        DROP SEQUENCE IF EXISTS mobility.ungranted_probe_seq;
        DROP TABLE IF EXISTS mobility.ungranted_probe;
      `);
    }
  });

  it("limits saved offers to SELECT, INSERT and DELETE for ea_app (M7-07)", async () => {
    const table = "mobility.saved_offer";
    const { rows } = await app.query(`
      SELECT privilege_type FROM information_schema.role_table_grants
      WHERE grantee = current_user AND table_schema = 'mobility' AND table_name = 'saved_offer'
      ORDER BY privilege_type`);
    expect(rows.map((row) => row.privilege_type)).toEqual([
      "DELETE",
      "INSERT",
      "SELECT",
    ]);
    for (const statement of [
      `UPDATE ${table} SET revision = revision WHERE false`,
      `UPDATE ${table} SET user_id = user_id WHERE false`,
      `TRUNCATE ${table}`,
      `ALTER TABLE ${table} ADD COLUMN unexpected integer`,
    ]) {
      await expect(app.query(statement)).rejects.toMatchObject({
        code: "42501",
      });
    }
    const {
      rows: [privileges],
    } = await app.query(
      `
      SELECT has_any_column_privilege(current_user,$1,'UPDATE') AS can_update,
        has_any_column_privilege(current_user,$1,'REFERENCES') AS can_reference,
        has_table_privilege(current_user,$1,'TRIGGER') AS can_trigger`,
      [table],
    );
    expect(privileges).toEqual({
      can_update: false,
      can_reference: false,
      can_trigger: false,
    });
  });

  it("grants destination_interest CRUD with column-scoped UPDATE and blocks immutable column changes as ea_app (I3-03)", async () => {
    await app.query("BEGIN");
    try {
      const {
        rows: [row],
      } = await app.query<{ id: string }>(`
        INSERT INTO mobility.destination_interest
          (user_id, origin_institution_id, destination_institution_id, priority, notes)
        VALUES ('synthetic-perm-dest-user', gen_random_uuid(), gen_random_uuid(), 1, 'Synthetic note')
        RETURNING id
      `);
      const { rows: selected } = await app.query<{ priority: number }>(
        "SELECT priority FROM mobility.destination_interest WHERE id = $1",
        [row?.id],
      );
      expect(selected).toEqual([{ priority: 1 }]);

      await app.query(
        "UPDATE mobility.destination_interest SET offer_id = gen_random_uuid(), priority = 2, notes = 'Updated', updated_at = now() WHERE id = $1",
        [row?.id],
      );
      const { rowCount } = await app.query(
        "DELETE FROM mobility.destination_interest WHERE id = $1",
        [row?.id],
      );
      expect(rowCount).toBe(1);
    } finally {
      await app.query("ROLLBACK");
    }

    for (const statement of [
      "UPDATE mobility.destination_interest SET id = id WHERE false",
      "UPDATE mobility.destination_interest SET user_id = user_id WHERE false",
      "UPDATE mobility.destination_interest SET origin_institution_id = origin_institution_id WHERE false",
      "UPDATE mobility.destination_interest SET destination_institution_id = destination_institution_id WHERE false",
      "UPDATE mobility.destination_interest SET created_at = created_at WHERE false",
      "TRUNCATE mobility.destination_interest",
      "ALTER TABLE mobility.destination_interest ADD COLUMN unexpected integer",
    ]) {
      await expect(app.query(statement), statement).rejects.toMatchObject({
        code: "42501",
      });
    }
  });

  it("grants home_visit SELECT, INSERT, DELETE and UPDATE of its two instants only (M6-08)", async () => {
    await app.query("BEGIN");
    try {
      await app.query(`
        INSERT INTO mobility.home_visit (user_id, last_seen_at, since_at)
        VALUES ('synthetic-perm-visit-user', now(), NULL)
      `);
      await app.query(
        `UPDATE mobility.home_visit
         SET since_at = last_seen_at, last_seen_at = now() + interval '1 hour'
         WHERE user_id = 'synthetic-perm-visit-user'`,
      );
      const { rows } = await app.query<{ ordered: boolean }>(
        `SELECT since_at <= last_seen_at AS ordered
         FROM mobility.home_visit WHERE user_id = 'synthetic-perm-visit-user'`,
      );
      expect(rows).toEqual([{ ordered: true }]);

      // The previous visit can never end after the latest one.
      await app.query("SAVEPOINT order_check");
      await expect(
        app.query(
          `UPDATE mobility.home_visit SET since_at = last_seen_at + interval '1 second'
           WHERE user_id = 'synthetic-perm-visit-user'`,
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO SAVEPOINT order_check");

      const { rowCount } = await app.query(
        "DELETE FROM mobility.home_visit WHERE user_id = 'synthetic-perm-visit-user'",
      );
      expect(rowCount).toBe(1);
    } finally {
      await app.query("ROLLBACK");
    }

    for (const statement of [
      "UPDATE mobility.home_visit SET user_id = user_id WHERE false",
      "TRUNCATE mobility.home_visit",
    ]) {
      await expect(app.query(statement), statement).rejects.toMatchObject({
        code: "42501",
      });
    }
  });

  it("grants proposal_draft CRUD with column-scoped UPDATE, append-only version/export grants, and enforces proposal_version_immutable for both ea_app and owner (I2-10)", async () => {
    const exportKey = `exports/${"a".repeat(64)}`;
    const captureKey = `captures/${"a".repeat(64)}`;

    await app.query("BEGIN");
    try {
      const {
        rows: [draft],
      } = await app.query<{ id: string }>(`
        INSERT INTO mobility.proposal_draft
          (user_id, origin_institution_id, destination_institution_id, period, title)
        VALUES ('synthetic-perm-prop-user', gen_random_uuid(), gen_random_uuid(), 'S1', 'Borrador sintético')
        RETURNING id
      `);
      await app.query(
        `UPDATE mobility.proposal_draft
         SET academic_year = '2026-27', period = 'S2', title = 'Borrador actualizado',
             revision = 2, blocks = '[]'::jsonb, doubts = '[]'::jsonb, updated_at = now()
         WHERE id = $1`,
        [draft?.id],
      );
      const { rowCount } = await app.query(
        "DELETE FROM mobility.proposal_draft WHERE id = $1",
        [draft?.id],
      );
      expect(rowCount).toBe(1);

      const {
        rows: [version],
      } = await app.query<{ id: string }>(`
        INSERT INTO mobility.proposal_version
          (draft_id, user_id, origin_institution_id, destination_institution_id,
           version_number, idempotency_key, snapshot)
        VALUES (NULL, 'synthetic-perm-prop-user', gen_random_uuid(), gen_random_uuid(),
                1, 'perm-key-1', '{"schemaVersion":1}'::jsonb)
        RETURNING id
      `);
      const { rows: versionRows } = await app.query<{ version_number: number }>(
        "SELECT version_number FROM mobility.proposal_version WHERE id = $1",
        [version?.id],
      );
      expect(versionRows).toEqual([{ version_number: 1 }]);

      await app.query(
        `INSERT INTO mobility.proposal_export
           (version_id, user_id, origin_institution_id, format, file_key, size_bytes)
         VALUES ($1, 'synthetic-perm-prop-user', gen_random_uuid(), 'pdf', $2, 1024)`,
        [version?.id, exportKey],
      );
      const { rows: exportRows } = await app.query<{ file_key: string }>(
        "SELECT file_key FROM mobility.proposal_export WHERE version_id = $1",
        [version?.id],
      );
      expect(exportRows).toEqual([{ file_key: exportKey }]);

      // Constraints block captures/ keys and non-PDF formats at the database layer.
      await app.query("SAVEPOINT export_checks");
      await expect(
        app.query(
          `INSERT INTO mobility.proposal_export
             (version_id, user_id, origin_institution_id, format, file_key, size_bytes)
           VALUES ($1, 'synthetic-perm-prop-user', gen_random_uuid(), 'pdf', $2, 512)`,
          [version?.id, captureKey],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO SAVEPOINT export_checks");
      await expect(
        app.query(
          `INSERT INTO mobility.proposal_export
             (version_id, user_id, origin_institution_id, format, file_key, size_bytes)
           VALUES ($1, 'synthetic-perm-prop-user', gen_random_uuid(), 'docx', $2, 512)`,
          [version?.id, exportKey],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO SAVEPOINT export_checks");
    } finally {
      await app.query("ROLLBACK");
    }

    for (const statement of [
      "UPDATE mobility.proposal_draft SET id = id WHERE false",
      "UPDATE mobility.proposal_draft SET user_id = user_id WHERE false",
      "UPDATE mobility.proposal_draft SET origin_institution_id = origin_institution_id WHERE false",
      "UPDATE mobility.proposal_draft SET destination_institution_id = destination_institution_id WHERE false",
      "UPDATE mobility.proposal_draft SET created_at = created_at WHERE false",
      "TRUNCATE mobility.proposal_draft",
      "UPDATE mobility.proposal_version SET snapshot = '{}'::jsonb WHERE false",
      "DELETE FROM mobility.proposal_version WHERE false",
      "TRUNCATE mobility.proposal_version",
      "UPDATE mobility.proposal_export SET file_key = file_key WHERE false",
      "DELETE FROM mobility.proposal_export WHERE false",
      "TRUNCATE mobility.proposal_export",
      "SELECT mobility.prevent_proposal_version_mutation()",
    ]) {
      await expect(app.query(statement), statement).rejects.toMatchObject({
        code: "42501",
      });
    }

    // Even the schema owner (ea / eaadmin) is blocked by the proposal_version_immutable trigger.
    const adminClient = await sql().connect();
    try {
      await adminClient.query("BEGIN");
      const {
        rows: [ownedVersion],
      } = await adminClient.query<{ id: string }>(`
        INSERT INTO mobility.proposal_version
          (draft_id, user_id, origin_institution_id, destination_institution_id,
           version_number, idempotency_key, snapshot)
        VALUES (NULL, 'synthetic-owner-immutability', gen_random_uuid(), gen_random_uuid(),
                1, 'owner-immut-key', '{"schemaVersion":1}'::jsonb)
        RETURNING id
      `);

      for (const ownerStmt of [
        `UPDATE mobility.proposal_version SET snapshot = '{"tampered":true}'::jsonb WHERE id = '${ownedVersion?.id}'`,
        `DELETE FROM mobility.proposal_version WHERE id = '${ownedVersion?.id}'`,
        "TRUNCATE mobility.proposal_version, mobility.proposal_export",
      ]) {
        await adminClient.query("SAVEPOINT owner_guard");
        await expect(
          adminClient.query(ownerStmt),
          ownerStmt,
        ).rejects.toMatchObject({
          code: "42501",
          message: expect.stringMatching(/immutable/),
        });
        await adminClient.query("ROLLBACK TO SAVEPOINT owner_guard");
      }
    } finally {
      await adminClient.query("ROLLBACK");
      adminClient.release();
    }
  });

  it("enforces least-privilege access, immutability guards and private defaults on memory schema as ea_app (I2-07)", async () => {
    const completeDigest = "a".repeat(64);
    const partialDigest = "b".repeat(64);
    await app.query("BEGIN");
    try {
      const {
        rows: [completeRow],
      } = await app.query<{ id: string }>(
        `
        INSERT INTO memory.analysis_memory
          (analysis_id, input_fingerprint, is_partial, similarity_model_version, llm_model_version, prompt_version)
        VALUES (gen_random_uuid(), $1, false, 'sim-v1', 'llm-v1', 'prompt-v1')
        RETURNING id
      `,
        [completeDigest],
      );
      const {
        rows: [partialRow],
      } = await app.query<{ id: string }>(
        `
        INSERT INTO memory.analysis_memory
          (analysis_id, input_fingerprint, is_partial, similarity_model_version, llm_model_version, prompt_version)
        VALUES (gen_random_uuid(), $1, true, 'sim-v1', NULL, NULL)
        RETURNING id
      `,
        [partialDigest],
      );
      expect(completeRow?.id).toBeTruthy();
      expect(partialRow?.id).toBeTruthy();

      const prevVersion = "11111111-1111-4111-8111-111111111111";
      const nextVersion = "22222222-2222-4222-8222-222222222222";
      await app.query(
        `
        INSERT INTO memory.analysis_dependency (analysis_memory_id, dependency_kind, dependency_id)
        VALUES ($1, 'course_edition', $2)
      `,
        [completeRow?.id, prevVersion],
      );
      await app.query(
        `
        INSERT INTO memory.invalidation_event (analysis_memory_id, trigger_kind, previous_version_id, new_version_id)
        VALUES ($1, 'course_edition_superseded', $2, $3)
      `,
        [completeRow?.id, prevVersion, nextVersion],
      );

      const { rows: updated } = await app.query<{ review_status: string }>(
        `
        UPDATE memory.analysis_memory
        SET review_status = 'needs_review',
            needs_review_reason = 'course_edition_superseded',
            marked_for_review_at = now()
        WHERE id = $1
        RETURNING review_status
      `,
        [completeRow?.id],
      );
      expect(updated).toEqual([{ review_status: "needs_review" }]);

      // Once marked as needs_review, reverting to current is rejected by the guard trigger.
      await app.query("SAVEPOINT before_revert");
      await expect(
        app.query(
          `
          UPDATE memory.analysis_memory
          SET review_status = 'current',
              needs_review_reason = NULL,
              marked_for_review_at = NULL
          WHERE id = $1
        `,
          [completeRow?.id],
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await app.query("ROLLBACK TO SAVEPOINT before_revert");

      // DB CHECK rejects partial/complete coherence violations.
      await app.query("SAVEPOINT before_check_partial");
      await expect(
        app.query(
          `
          INSERT INTO memory.analysis_memory
            (analysis_id, input_fingerprint, is_partial, similarity_model_version, llm_model_version)
          VALUES (gen_random_uuid(), $1, true, 'sim-v1', 'llm-v1')
        `,
          [partialDigest],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO SAVEPOINT before_check_partial");

      await app.query("SAVEPOINT before_check_complete");
      await expect(
        app.query(
          `
          INSERT INTO memory.analysis_memory
            (analysis_id, input_fingerprint, is_partial, similarity_model_version, llm_model_version)
          VALUES (gen_random_uuid(), $1, false, 'sim-v1', NULL)
        `,
          [completeDigest],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO SAVEPOINT before_check_complete");
    } finally {
      await app.query("ROLLBACK");
    }

    // Immutable columns on analysis_memory and write operations on append-only tables are blocked.
    for (const statement of [
      "UPDATE memory.analysis_memory SET id = id WHERE false",
      "UPDATE memory.analysis_memory SET analysis_id = analysis_id WHERE false",
      "UPDATE memory.analysis_memory SET input_fingerprint = input_fingerprint WHERE false",
      "UPDATE memory.analysis_memory SET is_partial = is_partial WHERE false",
      "UPDATE memory.analysis_memory SET similarity_model_version = similarity_model_version WHERE false",
      "UPDATE memory.analysis_memory SET llm_model_version = llm_model_version WHERE false",
      "UPDATE memory.analysis_memory SET prompt_version = prompt_version WHERE false",
      "UPDATE memory.analysis_memory SET created_at = created_at WHERE false",
      "DELETE FROM memory.analysis_memory WHERE false",
      "TRUNCATE memory.analysis_memory",
      "ALTER TABLE memory.analysis_memory ADD COLUMN unexpected integer",
      "UPDATE memory.analysis_dependency SET dependency_id = dependency_id WHERE false",
      "DELETE FROM memory.analysis_dependency WHERE false",
      "TRUNCATE memory.analysis_dependency",
      "UPDATE memory.invalidation_event SET new_version_id = new_version_id WHERE false",
      "DELETE FROM memory.invalidation_event WHERE false",
      "TRUNCATE memory.invalidation_event",
      "CREATE TABLE memory.forbidden (id integer)",
      "SELECT memory.guard_analysis_memory()",
      "SELECT memory.prevent_append_only_mutation()",
    ]) {
      await expect(app.query(statement), statement).rejects.toMatchObject({
        code: "42501",
      });
    }

    // Future ungranted objects in schema memory must remain inaccessible to ea_app.
    try {
      await sql().query(`
        ALTER DEFAULT PRIVILEGES IN SCHEMA memory GRANT SELECT ON TABLES TO ea_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA memory GRANT USAGE ON SEQUENCES TO ea_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA memory GRANT EXECUTE ON ROUTINES TO ea_app;
      `);
      await grantRuntimeAccess();
      await sql().query(`
        CREATE TABLE memory.ungranted_probe (id integer);
        CREATE SEQUENCE memory.ungranted_probe_seq;
        CREATE FUNCTION memory.ungranted_probe_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';
      `);
      await expect(
        app.query("SELECT * FROM memory.ungranted_probe"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        app.query("SELECT nextval('memory.ungranted_probe_seq')"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        app.query("SELECT memory.ungranted_probe_fn()"),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await sql().query(`
        DROP FUNCTION IF EXISTS memory.ungranted_probe_fn();
        DROP SEQUENCE IF EXISTS memory.ungranted_probe_seq;
        DROP TABLE IF EXISTS memory.ungranted_probe;
      `);
    }
  });

  it("enforces SELECT/INSERT-only access, private defaults, and ai_run append-only trigger on ai_port (I2-02a)", async () => {
    const digest = "f".repeat(64);
    await app.query("BEGIN");
    try {
      const {
        rows: [runRow],
      } = await app.query<{ id: string; cost_micro_eur: number }>(
        `
        INSERT INTO ai_port.ai_run
          (operation, provider, model, input_hash, cache_hit, status,
           input_tokens, output_tokens, cost_micro_eur, duration_ms)
        VALUES ('structured_generation', 'fake', 'fake-v1', $1, false, 'succeeded', 100, 40, 1250, 12)
        RETURNING id, cost_micro_eur
      `,
        [digest],
      );
      expect(runRow).toEqual({
        id: expect.any(String),
        cost_micro_eur: 1250,
      });

      const { rows: selectedRuns } = await app.query<{ id: string }>(
        "SELECT id FROM ai_port.ai_run WHERE id = $1",
        [runRow?.id],
      );
      expect(selectedRuns).toEqual([{ id: runRow?.id }]);

      const {
        rows: [cacheRow],
      } = await app.query<{ id: string }>(
        `
        INSERT INTO ai_port.ai_cache
          (operation, provider, model, schema_version, input_hash, response_json)
        VALUES ('structured_generation', 'fake', 'fake-v1', 'v1', $1, '{"status":"sin_evaluar"}'::jsonb)
        RETURNING id
      `,
        [digest],
      );
      expect(cacheRow?.id).toBeTruthy();

      const { rows: selectedCache } = await app.query<{ id: string }>(
        "SELECT id FROM ai_port.ai_cache WHERE id = $1",
        [cacheRow?.id],
      );
      expect(selectedCache).toEqual([{ id: cacheRow?.id }]);

      const {
        rows: [reservationRow],
      } = await app.query<{ id: string; reserved_micro_eur: number }>(
        `
        INSERT INTO ai_port.ai_budget_reservation
          (month_utc, operation, provider, model, input_hash, reserved_micro_eur)
        VALUES ('2099-01', 'structured_generation', 'fake', 'fake-v1', $1, 2000)
        RETURNING id, reserved_micro_eur
      `,
        [digest],
      );
      expect(reservationRow).toEqual({
        id: expect.any(String),
        reserved_micro_eur: 2000,
      });

      const {
        rows: [settlementRow],
      } = await app.query<{ id: string }>(
        `
        INSERT INTO ai_port.ai_budget_settlement
          (reservation_id, run_id, settled_cost_micro_eur)
        VALUES ($1, $2, 1250)
        RETURNING id
      `,
        [reservationRow?.id, runRow?.id],
      );
      expect(settlementRow?.id).toBeTruthy();

      const {
        rows: [reconciliationRow],
      } = await app.query<{ id: string }>(
        `
        INSERT INTO ai_port.ai_budget_reconciliation
          (reservation_id, status, input_tokens, output_tokens, cost_micro_eur, duration_ms)
        VALUES ($1, 'succeeded', 100, 40, 1250, 12)
        RETURNING id
      `,
        [reservationRow?.id],
      );
      expect(reconciliationRow?.id).toBeTruthy();

      const { rows: selectedLedger } = await app.query<{ id: string }>(
        `
        SELECT r.id
        FROM ai_port.ai_budget_reservation r
        JOIN ai_port.ai_budget_settlement s ON s.reservation_id = r.id
        JOIN ai_port.ai_budget_reconciliation rec ON rec.reservation_id = r.id
        WHERE r.id = $1
      `,
        [reservationRow?.id],
      );
      expect(selectedLedger).toEqual([{ id: reservationRow?.id }]);

      // CHECK and UNIQUE constraints reject negative costs, malformed fields, and duplicate settlements.
      await app.query("SAVEPOINT ai_port_checks");
      await expect(
        app.query(
          `
          INSERT INTO ai_port.ai_run
            (operation, provider, model, input_hash, cache_hit, status,
             input_tokens, output_tokens, cost_micro_eur, duration_ms)
          VALUES ('structured_generation', 'fake', 'fake-v1', $1, false, 'succeeded', 10, 5, -1, 1)
        `,
          [digest],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO SAVEPOINT ai_port_checks");

      await expect(
        app.query(`
          INSERT INTO ai_port.ai_cache
            (operation, provider, model, schema_version, input_hash, response_json)
          VALUES ('structured_generation', 'fake', 'fake-v1', 'v1', 'not-a-sha256', '{}'::jsonb)
        `),
      ).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO SAVEPOINT ai_port_checks");

      await expect(
        app.query(
          `
          INSERT INTO ai_port.ai_budget_reservation
            (month_utc, operation, provider, model, input_hash, reserved_micro_eur)
          VALUES ('2099-13', 'structured_generation', 'fake', 'fake-v1', $1, 100)
        `,
          [digest],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO SAVEPOINT ai_port_checks");

      await expect(
        app.query(
          `
          INSERT INTO ai_port.ai_budget_reservation
            (month_utc, operation, provider, model, input_hash, reserved_micro_eur)
          VALUES ('2099-01', 'structured_generation', 'fake', 'fake-v1', $1, -1)
        `,
          [digest],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO SAVEPOINT ai_port_checks");

      await expect(
        app.query(
          `
          INSERT INTO ai_port.ai_budget_settlement
            (reservation_id, run_id, settled_cost_micro_eur)
          VALUES ($1, $2, 1250)
        `,
          [reservationRow?.id, runRow?.id],
        ),
      ).rejects.toMatchObject({ code: "23505" });
      await app.query("ROLLBACK TO SAVEPOINT ai_port_checks");

      await expect(
        app.query(
          `
          INSERT INTO ai_port.ai_budget_reconciliation
            (reservation_id, status, input_tokens, output_tokens, cost_micro_eur, duration_ms)
          VALUES ($1, 'succeeded', 10, 5, -1, 1)
        `,
          [reservationRow?.id],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO SAVEPOINT ai_port_checks");
    } finally {
      await app.query("ROLLBACK");
    }

    for (const statement of [
      "UPDATE ai_port.ai_run SET cost_micro_eur = 0 WHERE false",
      "DELETE FROM ai_port.ai_run WHERE false",
      "TRUNCATE ai_port.ai_run",
      "ALTER TABLE ai_port.ai_run ADD COLUMN unexpected integer",
      "UPDATE ai_port.ai_cache SET response_json = '{}'::jsonb WHERE false",
      "DELETE FROM ai_port.ai_cache WHERE false",
      "TRUNCATE ai_port.ai_cache",
      "ALTER TABLE ai_port.ai_cache ADD COLUMN unexpected integer",
      "UPDATE ai_port.ai_budget_reservation SET reserved_micro_eur = 0 WHERE false",
      "DELETE FROM ai_port.ai_budget_reservation WHERE false",
      "TRUNCATE ai_port.ai_budget_reservation",
      "ALTER TABLE ai_port.ai_budget_reservation ADD COLUMN unexpected integer",
      "UPDATE ai_port.ai_budget_settlement SET settled_cost_micro_eur = 0 WHERE false",
      "DELETE FROM ai_port.ai_budget_settlement WHERE false",
      "TRUNCATE ai_port.ai_budget_settlement",
      "ALTER TABLE ai_port.ai_budget_settlement ADD COLUMN unexpected integer",
      "UPDATE ai_port.ai_budget_reconciliation SET cost_micro_eur = 0 WHERE false",
      "DELETE FROM ai_port.ai_budget_reconciliation WHERE false",
      "TRUNCATE ai_port.ai_budget_reconciliation",
      "ALTER TABLE ai_port.ai_budget_reconciliation ADD COLUMN unexpected integer",
      "CREATE TABLE ai_port.forbidden (id integer)",
      "SELECT ai_port.prevent_ai_run_mutation()",
      "SELECT ai_port.prevent_ai_budget_ledger_mutation()",
    ]) {
      await expect(app.query(statement), statement).rejects.toMatchObject({
        code: "42501",
      });
    }

    const { rows: grants } = await app.query<{
      table_name: string;
      privilege_type: string;
    }>(`
      SELECT table_name, privilege_type FROM information_schema.role_table_grants
      WHERE grantee = current_user AND table_schema = 'ai_port'
      ORDER BY table_name, privilege_type
    `);
    expect(grants).toEqual([
      { table_name: "ai_budget_reconciliation", privilege_type: "INSERT" },
      { table_name: "ai_budget_reconciliation", privilege_type: "SELECT" },
      { table_name: "ai_budget_reservation", privilege_type: "INSERT" },
      { table_name: "ai_budget_reservation", privilege_type: "SELECT" },
      { table_name: "ai_budget_settlement", privilege_type: "INSERT" },
      { table_name: "ai_budget_settlement", privilege_type: "SELECT" },
      { table_name: "ai_cache", privilege_type: "INSERT" },
      { table_name: "ai_cache", privilege_type: "SELECT" },
      { table_name: "ai_run", privilege_type: "INSERT" },
      { table_name: "ai_run", privilege_type: "SELECT" },
    ]);

    // Even the schema owner is blocked from updating, deleting or truncating append-only ai_port ledgers.
    const adminClient = await sql().connect();
    try {
      await adminClient.query("BEGIN");
      const {
        rows: [ownedRun],
      } = await adminClient.query<{ id: string }>(
        `
        INSERT INTO ai_port.ai_run
          (operation, provider, model, input_hash, cache_hit, status,
           input_tokens, output_tokens, cost_micro_eur, duration_ms)
        VALUES ('embeddings', 'fake', 'fake-emb', $1, false, 'succeeded', 10, 0, 50, 2)
        RETURNING id
      `,
        [digest],
      );
      const {
        rows: [ownedReservation],
      } = await adminClient.query<{ id: string }>(
        `
        INSERT INTO ai_port.ai_budget_reservation
          (month_utc, operation, provider, model, input_hash, reserved_micro_eur)
        VALUES ('2099-02', 'embeddings', 'fake', 'fake-emb', $1, 50)
        RETURNING id
      `,
        [digest],
      );
      const {
        rows: [ownedSettlement],
      } = await adminClient.query<{ id: string }>(
        `
        INSERT INTO ai_port.ai_budget_settlement
          (reservation_id, run_id, settled_cost_micro_eur)
        VALUES ($1, $2, 50)
        RETURNING id
      `,
        [ownedReservation?.id, ownedRun?.id],
      );
      const {
        rows: [ownedReconciliation],
      } = await adminClient.query<{ id: string }>(
        `
        INSERT INTO ai_port.ai_budget_reconciliation
          (reservation_id, status, input_tokens, output_tokens, cost_micro_eur, duration_ms)
        VALUES ($1, 'succeeded', 10, 0, 50, 2)
        RETURNING id
      `,
        [ownedReservation?.id],
      );

      for (const ownerStmt of [
        `UPDATE ai_port.ai_run SET cost_micro_eur = 0 WHERE id = '${ownedRun?.id}'`,
        `DELETE FROM ai_port.ai_run WHERE id = '${ownedRun?.id}'`,
        "TRUNCATE ai_port.ai_run, ai_port.ai_budget_settlement",
        `UPDATE ai_port.ai_budget_reservation SET reserved_micro_eur = 0 WHERE id = '${ownedReservation?.id}'`,
        `DELETE FROM ai_port.ai_budget_reservation WHERE id = '${ownedReservation?.id}'`,
        "TRUNCATE ai_port.ai_budget_reservation, ai_port.ai_budget_settlement, ai_port.ai_budget_reconciliation",
        `UPDATE ai_port.ai_budget_settlement SET settled_cost_micro_eur = 0 WHERE id = '${ownedSettlement?.id}'`,
        `DELETE FROM ai_port.ai_budget_settlement WHERE id = '${ownedSettlement?.id}'`,
        "TRUNCATE ai_port.ai_budget_settlement",
        `UPDATE ai_port.ai_budget_reconciliation SET cost_micro_eur = 0 WHERE id = '${ownedReconciliation?.id}'`,
        `DELETE FROM ai_port.ai_budget_reconciliation WHERE id = '${ownedReconciliation?.id}'`,
        "TRUNCATE ai_port.ai_budget_reconciliation",
      ]) {
        await adminClient.query("SAVEPOINT ai_run_owner_guard");
        await expect(
          adminClient.query(ownerStmt),
          ownerStmt,
        ).rejects.toMatchObject({
          code: "42501",
          message: expect.stringMatching(/append-only/),
        });
        await adminClient.query("ROLLBACK TO SAVEPOINT ai_run_owner_guard");
      }
    } finally {
      await adminClient.query("ROLLBACK");
      adminClient.release();
    }

    // Future ungranted objects in schema ai_port must stay private to ea_app.
    try {
      await sql().query(`
        ALTER DEFAULT PRIVILEGES IN SCHEMA ai_port GRANT SELECT ON TABLES TO ea_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA ai_port GRANT USAGE ON SEQUENCES TO ea_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA ai_port GRANT EXECUTE ON ROUTINES TO ea_app;
      `);
      await grantRuntimeAccess();
      await sql().query(`
        CREATE TABLE ai_port.ungranted_probe (id integer);
        CREATE SEQUENCE ai_port.ungranted_probe_seq;
        CREATE FUNCTION ai_port.ungranted_probe_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';
      `);
      await expect(
        app.query("SELECT * FROM ai_port.ungranted_probe"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        app.query("SELECT nextval('ai_port.ungranted_probe_seq')"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        app.query("SELECT ai_port.ungranted_probe_fn()"),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await sql().query(`
        DROP FUNCTION IF EXISTS ai_port.ungranted_probe_fn();
        DROP SEQUENCE IF EXISTS ai_port.ungranted_probe_seq;
        DROP TABLE IF EXISTS ai_port.ungranted_probe;
      `);
    }
  });

  it("enforces least-privilege access, column-scoped UPDATE, and private defaults on engine schema as ea_app (I2-06a)", async () => {
    const digest = "e".repeat(64);
    await app.query("BEGIN");
    try {
      const {
        rows: [analysisRow],
      } = await app.query<{ id: string }>(
        `
        INSERT INTO engine.analysis
          (user_id, origin_institution_id, destination_institution_id, context_id,
           input_fingerprint, status, is_partial, similarity_model_version,
           llm_model_version, prompt_version, disclaimer)
        VALUES ('synthetic-engine-perm', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
                $1, 'queued', false, 'base-lexical-v1', 'fake-analysis-v1', 'i2-06a.v1',
                'Esto es una recomendación. Decide tu universidad.')
        RETURNING id
      `,
        [digest],
      );
      expect(analysisRow?.id).toBeTruthy();

      const {
        rows: [blockRow],
      } = await app.query<{ id: string }>(
        `
        INSERT INTO engine.analysis_block
          (analysis_id, block_index, origin_course_edition_ids, destination_course_edition_ids,
           status, origin_credits_total, destination_credits_total, credits_system, rule_verdicts)
        VALUES ($1, 0, ARRAY[gen_random_uuid()], ARRAY[gen_random_uuid()],
                'recomendada', '4.35', '4.35', 'ECTS', '[]'::jsonb)
        RETURNING id
      `,
        [analysisRow?.id],
      );
      expect(blockRow?.id).toBeTruthy();

      await app.query(
        `
        INSERT INTO engine.analysis_claim (block_id, fragment_id, quoted_text, rationale)
        VALUES ($1, gen_random_uuid(), 'SQL optimization', 'Coincidencia de temario.')
      `,
        [blockRow?.id],
      );
      await app.query(
        `
        INSERT INTO engine.analysis_doubt (analysis_id, block_id, code, message, source_url)
        VALUES ($1, $2, 'synthetic_doubt', 'Duda sintética.', 'https://example.test/source')
      `,
        [analysisRow?.id, blockRow?.id],
      );

      // Column-scoped UPDATE on engine.analysis lifecycle columns is permitted.
      await app.query(
        `
        UPDATE engine.analysis
        SET status = 'completed',
            is_partial = true,
            llm_model_version = NULL,
            prompt_version = NULL,
            rule_verdicts = '[]'::jsonb,
            completed_at = now()
        WHERE id = $1
      `,
        [analysisRow?.id],
      );

      const { rows: selected } = await app.query<{
        status: string;
        is_partial: boolean;
      }>("SELECT status, is_partial FROM engine.analysis WHERE id = $1", [
        analysisRow?.id,
      ]);
      expect(selected).toEqual([{ status: "completed", is_partial: true }]);

      // CHECK constraints reject same origin/destination, bad fingerprint and zero credits.
      await app.query("SAVEPOINT engine_checks");
      const sameInst = "11111111-1111-4111-8111-111111111111";
      await expect(
        app.query(
          `
          INSERT INTO engine.analysis
            (user_id, origin_institution_id, destination_institution_id, context_id,
             input_fingerprint, similarity_model_version, disclaimer)
          VALUES ('u', $1, $1, gen_random_uuid(), $2, 'base-lexical-v1',
                  'Esto es una recomendación. Decide tu universidad.')
        `,
          [sameInst, digest],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO SAVEPOINT engine_checks");

      await expect(
        app.query(`
          INSERT INTO engine.analysis
            (user_id, origin_institution_id, destination_institution_id, context_id,
             input_fingerprint, similarity_model_version, disclaimer)
          VALUES ('u', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
                  'not-a-sha256', 'base-lexical-v1',
                  'Esto es una recomendación. Decide tu universidad.')
        `),
      ).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO SAVEPOINT engine_checks");

      await expect(
        app.query(
          `
          INSERT INTO engine.analysis_block
            (analysis_id, block_index, origin_course_edition_ids, destination_course_edition_ids,
             status, origin_credits_total, destination_credits_total, credits_system)
          VALUES ($1, 1, ARRAY[gen_random_uuid()], ARRAY[gen_random_uuid()],
                  'sin_evaluar', '0', '6', 'ECTS')
        `,
          [analysisRow?.id],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await app.query("ROLLBACK TO SAVEPOINT engine_checks");
    } finally {
      await app.query("ROLLBACK");
    }

    // Immutable columns on engine.analysis, all updates on child tables, and all DELETE/TRUNCATE/DDL are blocked.
    for (const statement of [
      "UPDATE engine.analysis SET id = id WHERE false",
      "UPDATE engine.analysis SET user_id = user_id WHERE false",
      "UPDATE engine.analysis SET origin_institution_id = origin_institution_id WHERE false",
      "UPDATE engine.analysis SET destination_institution_id = destination_institution_id WHERE false",
      "UPDATE engine.analysis SET context_id = context_id WHERE false",
      "UPDATE engine.analysis SET input_fingerprint = input_fingerprint WHERE false",
      "UPDATE engine.analysis SET similarity_model_version = similarity_model_version WHERE false",
      "UPDATE engine.analysis SET disclaimer = disclaimer WHERE false",
      "UPDATE engine.analysis SET created_at = created_at WHERE false",
      "DELETE FROM engine.analysis WHERE false",
      "TRUNCATE engine.analysis",
      "ALTER TABLE engine.analysis ADD COLUMN unexpected integer",
      "UPDATE engine.analysis_block SET status = 'sin_evaluar' WHERE false",
      "DELETE FROM engine.analysis_block WHERE false",
      "TRUNCATE engine.analysis_block",
      "UPDATE engine.analysis_claim SET quoted_text = quoted_text WHERE false",
      "DELETE FROM engine.analysis_claim WHERE false",
      "TRUNCATE engine.analysis_claim",
      "UPDATE engine.analysis_doubt SET message = message WHERE false",
      "DELETE FROM engine.analysis_doubt WHERE false",
      "TRUNCATE engine.analysis_doubt",
      "CREATE TABLE engine.forbidden (id integer)",
    ]) {
      await expect(app.query(statement), statement).rejects.toMatchObject({
        code: "42501",
      });
    }

    // Future ungranted objects in schema engine must stay private to ea_app.
    try {
      await sql().query(`
        ALTER DEFAULT PRIVILEGES IN SCHEMA engine GRANT SELECT ON TABLES TO ea_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA engine GRANT USAGE ON SEQUENCES TO ea_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA engine GRANT EXECUTE ON ROUTINES TO ea_app;
      `);
      await grantRuntimeAccess();
      await sql().query(`
        CREATE TABLE engine.ungranted_probe (id integer);
        CREATE SEQUENCE engine.ungranted_probe_seq;
        CREATE FUNCTION engine.ungranted_probe_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';
      `);
      await expect(
        app.query("SELECT * FROM engine.ungranted_probe"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        app.query("SELECT nextval('engine.ungranted_probe_seq')"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        app.query("SELECT engine.ungranted_probe_fn()"),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await sql().query(`
        DROP FUNCTION IF EXISTS engine.ungranted_probe_fn();
        DROP SEQUENCE IF EXISTS engine.ungranted_probe_seq;
        DROP TABLE IF EXISTS engine.ungranted_probe;
      `);
    }
  });

  it("can insert and read one purge mark per capture as ea_app", async () => {
    await app.query("BEGIN");
    try {
      const {
        rows: [source],
      } = await app.query<{ id: string }>(`
        INSERT INTO sources.source (institution_id, url, kind, connector)
        VALUES (gen_random_uuid(), 'https://example.test/permission', 'html', 'test')
        RETURNING id
      `);
      const {
        rows: [capture],
      } = await app.query<{ id: string }>(
        `
        INSERT INTO sources.capture (source_id, source_url, status)
        VALUES ($1, 'https://example.test/permission', 'downloaded')
        RETURNING id
      `,
        [source?.id],
      );
      const id = capture?.id;
      const insert =
        "INSERT INTO sources.capture_purge (capture_id, reason) VALUES ($1, 'retention_expired')";
      await app.query(insert, [id]);
      const { rows } = await app.query(
        "SELECT * FROM sources.capture_purge WHERE capture_id = $1",
        [id],
      );
      expect(rows).toEqual([
        {
          capture_id: id,
          reason: "retention_expired",
          purged_at: expect.any(Date),
        },
      ]);
      await expect(app.query(insert, [id])).rejects.toMatchObject({
        code: "23505",
      });
    } finally {
      await app.query("ROLLBACK");
    }
  });

  it("can read and insert catalog records and transition a draft to published", async () => {
    await app.query("BEGIN");
    try {
      const {
        rows: [course],
      } = await app.query<{ id: string }>(`
        INSERT INTO catalog.course (institution_id, code, title)
        VALUES (gen_random_uuid(), 'PERMISSION-01', 'Synthetic catalog course') RETURNING id
      `);
      const {
        rows: [draft],
      } = await app.query<{ id: string }>(
        `
        INSERT INTO catalog.course_edition
          (course_id, academic_year, credits_value, credits_system, period_normalized,
           languages, extraction_id, field_fragment_refs)
        VALUES ($1, '2026-27', 4.35, 'hp', 'desconocido', '{}', gen_random_uuid(), '{}')
        RETURNING id
      `,
        [course?.id],
      );
      await app.query(
        "INSERT INTO catalog.plan_course (study_plan_id, course_id) VALUES (gen_random_uuid(), $1)",
        [course?.id],
      );
      const { rows } = await app.query(
        `
        UPDATE catalog.course_edition
        SET status = 'published', published_at = now(), published_by = 'test'
        WHERE id = $1 RETURNING status, credits_value
      `,
        [draft?.id],
      );
      expect(rows).toEqual([{ status: "published", credits_value: "4.35" }]);
      await expect(
        app.query("SELECT id FROM catalog.plan_course WHERE course_id = $1", [
          course?.id,
        ]),
      ).resolves.toMatchObject({ rowCount: 1 });
      await app.query(
        `
        INSERT INTO catalog.course_edition_embedding
          (course_edition_id, model_version, content_hash, dimensions, embedding)
        VALUES ($1, 'perm-embed-v1', repeat('a', 64), 2, ARRAY[0.6, 0.8]::double precision[])
      `,
        [draft?.id],
      );
      await expect(
        app.query(
          "SELECT dimensions FROM catalog.course_edition_embedding WHERE course_edition_id = $1",
          [draft?.id],
        ),
      ).resolves.toMatchObject({ rowCount: 1, rows: [{ dimensions: 2 }] });
      await expect(
        app.query(
          "UPDATE catalog.course_edition SET published_at = now() WHERE id = $1",
          [draft?.id],
        ),
      ).rejects.toMatchObject({
        code: "42501",
        message: "published course editions are immutable",
      });
    } finally {
      await app.query("ROLLBACK");
    }
  });

  it("keeps new catalog objects private even with previously granted schema defaults", async () => {
    try {
      await sql().query(`
        ALTER DEFAULT PRIVILEGES IN SCHEMA catalog GRANT SELECT ON TABLES TO ea_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA catalog GRANT USAGE ON SEQUENCES TO ea_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA catalog GRANT EXECUTE ON ROUTINES TO ea_app;
      `);
      await grantRuntimeAccess();
      await sql().query(`
        CREATE TABLE catalog.permission_future_table (id integer);
        CREATE SEQUENCE catalog.permission_future_seq;
        CREATE FUNCTION catalog.permission_future() RETURNS integer LANGUAGE sql AS 'SELECT 1';
      `);
      for (const statement of [
        "SELECT * FROM catalog.permission_future_table",
        "SELECT nextval('catalog.permission_future_seq')",
        "SELECT catalog.permission_future()",
        "SELECT catalog.guard_course_edition()",
        "SELECT catalog.prevent_course_edition_embedding_mutation()",
      ]) {
        await expect(app.query(statement), statement).rejects.toMatchObject({
          code: "42501",
        });
      }
    } finally {
      await sql().query(`
        DROP TABLE IF EXISTS catalog.permission_future_table;
        DROP SEQUENCE IF EXISTS catalog.permission_future_seq;
        DROP FUNCTION IF EXISTS catalog.permission_future();
      `);
    }
  });

  it("can delete a user and account on self-deletion while direct membership deletion stays blocked (S-07)", async () => {
    await app.query("BEGIN");
    try {
      await expect(
        app.query('DELETE FROM identity."user" WHERE false'),
      ).resolves.toMatchObject({ command: "DELETE" });
      await expect(
        app.query("DELETE FROM identity.account WHERE false"),
      ).resolves.toMatchObject({ command: "DELETE" });
      await expect(
        app.query("DELETE FROM identity.membership WHERE false"),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await app.query("ROLLBACK");
    }
  });

  it("revokes existing grants and keeps new objects private by default", async () => {
    try {
      await sql().query(`
        CREATE SEQUENCE identity.permission_existing_seq;
        CREATE FUNCTION identity.permission_existing() RETURNS integer LANGUAGE sql AS 'SELECT 1';
        CREATE FUNCTION audit.permission_existing() RETURNS integer LANGUAGE sql AS 'SELECT 1';
        GRANT USAGE ON SEQUENCE identity.permission_existing_seq TO PUBLIC, ea_app;
        GRANT EXECUTE ON FUNCTION identity.permission_existing(), audit.permission_existing() TO PUBLIC, ea_app;
        ALTER DEFAULT PRIVILEGES GRANT USAGE ON SEQUENCES TO ea_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA audit GRANT EXECUTE ON ROUTINES TO ea_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA audit GRANT SELECT ON TABLES TO PUBLIC;
      `);
      await grantRuntimeAccess();
      await sql().query(`
        CREATE TABLE audit.permission_future_table (id integer);
        CREATE SEQUENCE identity.permission_future_seq;
        CREATE FUNCTION identity.permission_future() RETURNS integer LANGUAGE sql AS 'SELECT 1';
        CREATE FUNCTION audit.permission_future() RETURNS integer LANGUAGE sql AS 'SELECT 1';
      `);

      for (const statement of [
        "SELECT nextval('identity.permission_existing_seq')",
        "SELECT nextval('identity.permission_future_seq')",
        "SELECT identity.permission_existing()",
        "SELECT identity.permission_future()",
        "SELECT audit.permission_existing()",
        "SELECT audit.permission_future()",
        "SELECT * FROM audit.permission_future_table",
      ]) {
        await expect(app.query(statement), statement).rejects.toMatchObject({
          code: "42501",
        });
      }
    } finally {
      await sql().query(`
        DROP TABLE IF EXISTS audit.permission_future_table;
        DROP SEQUENCE IF EXISTS identity.permission_existing_seq, identity.permission_future_seq;
        DROP FUNCTION IF EXISTS identity.permission_existing(), identity.permission_future(), audit.permission_existing(), audit.permission_future();
      `);
    }
  });

  it.each([
    ["create a schema", "CREATE SCHEMA forbidden"],
    ["create a table in public", "CREATE TABLE public.forbidden (id integer)"],
    [
      "create a table in identity",
      "CREATE TABLE identity.forbidden (id integer)",
    ],
    ["create a table in jobs", "CREATE TABLE jobs.forbidden (id integer)"],
    ["create a temporary table", "CREATE TEMP TABLE forbidden (id integer)"],
    [
      "alter a table",
      "ALTER TABLE identity.session ADD COLUMN forbidden integer",
    ],
    ["drop a table", "DROP TABLE jobs.job_common"],
    ["create a role", "CREATE ROLE forbidden"],
    ["grant a role", "GRANT pg_read_all_data TO ea_app"],
    ["disable triggers", "ALTER TABLE identity.session DISABLE TRIGGER ALL"],
    ["bypass triggers", "SET session_replication_role = replica"],
    [
      "create a queue with a new partition",
      `SELECT jobs.create_queue('test.forbidden', '{"partition":true,"policy":"exclusive"}')`,
    ],
    ["truncate the job table", "TRUNCATE jobs.job_common"],
    [
      "read the migration journal",
      "SELECT * FROM drizzle.__drizzle_migrations",
    ],
    [
      "change the pg-boss schema version",
      "UPDATE jobs.version SET version = 0",
    ],
    ["read audit events", "SELECT * FROM audit.event"],
    [
      "update audit events",
      "UPDATE audit.event SET action = 'changed' WHERE false",
    ],
    ["delete audit events", "DELETE FROM audit.event WHERE false"],
    ["truncate audit events", "TRUNCATE audit.event"],
    [
      "update team permissions",
      "UPDATE identity.membership SET revoked_at = now() WHERE false",
    ],
    ["delete memberships", "DELETE FROM identity.membership WHERE false"],
    [
      "create a table in sources",
      "CREATE TABLE sources.forbidden (id integer)",
    ],
    ["delete sources", "DELETE FROM sources.source WHERE false"],
    [
      "update captures",
      "UPDATE sources.capture SET status = 'reserved' WHERE false",
    ],
    ["delete captures", "DELETE FROM sources.capture WHERE false"],
    [
      "update purge marks",
      "UPDATE sources.capture_purge SET reason = 'changed' WHERE false",
    ],
    ["delete purge marks", "DELETE FROM sources.capture_purge WHERE false"],
    ["truncate purge marks", "TRUNCATE sources.capture_purge"],
    [
      "update capture reviews",
      "UPDATE sources.capture_review SET decision = 'rejected' WHERE false",
    ],
    [
      "delete capture reviews",
      "DELETE FROM sources.capture_review WHERE false",
    ],
    ["delete fetch attempts", "DELETE FROM sources.fetch_attempt WHERE false"],
    [
      "update extractions",
      "UPDATE sources.extraction SET pii_removed_count = 0 WHERE false",
    ],
    ["delete extractions", "DELETE FROM sources.extraction WHERE false"],
    [
      "update fragments",
      "UPDATE sources.fragment SET text = 'changed' WHERE false",
    ],
    ["delete fragments", "DELETE FROM sources.fragment WHERE false"],
    [
      "update private course cards",
      "UPDATE sources.private_course_card SET title = 'changed' WHERE false",
    ],
    [
      "delete private course cards",
      "DELETE FROM sources.private_course_card WHERE false",
    ],
    ["truncate private course cards", "TRUNCATE sources.private_course_card"],
    ["create catalog objects", "CREATE TABLE catalog.forbidden (id integer)"],
    [
      "change course identity",
      "UPDATE catalog.course SET code = 'x' WHERE false",
    ],
    [
      "change edition contents",
      "UPDATE catalog.course_edition SET contents = 'x' WHERE false",
    ],
    [
      "change plan associations",
      "UPDATE catalog.plan_course SET year_of_study = 3 WHERE false",
    ],
    [
      "change stored course edition embeddings",
      "UPDATE catalog.course_edition_embedding SET dimensions = 4 WHERE false",
    ],
    ...[
      "course",
      "course_edition",
      "plan_course",
      "course_edition_embedding",
    ].flatMap((table) => [
      [`delete catalog.${table}`, `DELETE FROM catalog.${table} WHERE false`],
      [`truncate catalog.${table}`, `TRUNCATE catalog.${table}`],
    ]),
  ])("cannot %s", async (_label, statement) => {
    await app.query("BEGIN");
    try {
      await expect(app.query(statement)).rejects.toMatchObject({
        code: "42501",
      });
    } finally {
      await app.query("ROLLBACK");
    }
  });

  it("cannot grant or revoke table privileges", async () => {
    // PostgreSQL may accept the statement with a warning and leave the ACL intact.
    const tableAcl = () =>
      sql().query(
        "SELECT relacl::text AS acl FROM pg_class WHERE oid = 'audit.event'::regclass",
      );
    const before = await tableAcl();
    const { rows } = await app.query(`
      SELECT has_table_privilege('audit.event', 'INSERT') AS can_insert,
             has_table_privilege('audit.event', 'INSERT WITH GRANT OPTION') AS can_grant
    `);
    expect(rows).toEqual([{ can_insert: true, can_grant: false }]);
    await app.query("GRANT INSERT ON audit.event TO PUBLIC");
    await app.query("REVOKE INSERT ON audit.event FROM ea_app");
    expect((await tableAcl()).rows).toEqual(before.rows);
  });

  it("can update only password and updated_at on account", async () => {
    const { rows } = await app.query<{ column_name: string }>(`
      SELECT attname AS column_name FROM pg_attribute
      WHERE attrelid = 'identity.account'::regclass AND attnum > 0 AND NOT attisdropped
        AND attname NOT IN ('password', 'updated_at')
    `);
    expect(rows.length).toBeGreaterThan(0);
    for (const { column_name } of rows) {
      const column = app.escapeIdentifier(column_name);
      await expect(
        app.query(
          `UPDATE identity.account SET ${column} = DEFAULT WHERE false`,
        ),
        column_name,
      ).rejects.toMatchObject({ code: "42501" });
    }
    await expect(
      app.query(
        "UPDATE identity.account SET password = NULL, updated_at = now() WHERE false",
      ),
    ).resolves.toMatchObject({ command: "UPDATE" });
  });

  it.each([
    ["jobs.delete_queue(text)", "SELECT jobs.delete_queue('test.forbidden')"],
    [
      "jobs.job_table_run(text,text,text)",
      "SELECT jobs.job_table_run('SELECT 1', 'job_common')",
    ],
    [
      "jobs.job_table_run_async(text,integer,text,text,text)",
      "SELECT jobs.job_table_run_async('test.forbidden', 1, 'SELECT 1', 'job_common')",
    ],
  ])(
    "cannot execute the internal function %s",
    async (signature, statement) => {
      const { rows } = await app.query(
        "SELECT has_function_privilege(current_user, $1, 'EXECUTE') AS allowed",
        [signature],
      );
      expect(rows).toEqual([{ allowed: false }]);
      await app.query("BEGIN");
      try {
        await expect(app.query(statement)).rejects.toMatchObject({
          code: "42501",
        });
      } finally {
        await app.query("ROLLBACK");
      }
    },
  );

  it("cannot modify an instance registry row even though it can lock it", async () => {
    const {
      rows: [instance],
    } = await sql().query<{ id: string }>(`
      INSERT INTO jobs.instance (
        id, host, pid, version, node_version, heartbeat_seconds, supervise,
        schedule, migrate, persist_queue_stats, persist_warnings
      ) VALUES (gen_random_uuid(), 'test', 1, 'test', 'test', 60, false, false, false, false, false)
      RETURNING id
    `);
    if (!instance) throw new Error("instance fixture was not inserted");

    try {
      await app.query("BEGIN");
      try {
        await expect(
          app.query("SELECT id FROM jobs.instance WHERE id = $1 FOR UPDATE", [
            instance.id,
          ]),
        ).resolves.toMatchObject({ rows: [instance] });
        await expect(
          app.query(
            "UPDATE jobs.instance SET id = gen_random_uuid() WHERE id = $1",
            [instance.id],
          ),
        ).rejects.toMatchObject({ code: "42501" });
      } finally {
        await app.query("ROLLBACK");
      }
    } finally {
      await sql().query("DELETE FROM jobs.instance WHERE id = $1", [
        instance.id,
      ]);
    }
  });

  it.each([
    ["team role", "'team', 'global', NULL, NULL, NULL, NULL"],
    ["institution scope", "'student', 'institution', 'test', NULL, NULL, NULL"],
    ["a scope ID", "'student', 'global', 'test', NULL, NULL, NULL"],
    [
      "a granting user",
      "'student', 'global', NULL, 'privilege-check', NULL, NULL",
    ],
    [
      "an expiry",
      "'student', 'global', NULL, NULL, now() + interval '1 day', NULL",
    ],
    ["a revocation", "'student', 'global', NULL, NULL, NULL, now()"],
  ])("cannot insert a membership with %s", async (_label, fields) => {
    await app.query("BEGIN");
    try {
      await app.query(`INSERT INTO identity."user" (id, name, email)
                       VALUES ('privilege-check', '', 'privilege-check@example.test')`);
      await expect(
        app.query(`
        INSERT INTO identity.membership (user_id, role, scope_type, scope_id, granted_by, valid_until, revoked_at)
        VALUES ('privilege-check', ${fields})
      `),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await app.query("ROLLBACK");
    }
  });
});
