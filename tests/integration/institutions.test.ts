import { randomUUID } from "node:crypto";
import { closeDb } from "@ea/db";
import { type EntryKind, listEntries, saveEntry } from "@ea/institutions";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { revisionOf } from "../fixtures/entry-revision.ts";
import { closeSql, sql } from "./helpers.ts";

const actor = "synthetic-team-id";
const source = {
  sourceUrl: "https://example.test/academic",
  sourceQuote: "Fragmento público ficticio.",
};
const revision = {
  sourceUrl: "https://example.test/updated",
  sourceQuote: "Fragmento ficticio actualizado.",
};

async function save(kind: EntryKind, input: object, id: string | null = null) {
  const result = await saveEntry(kind, id, input, actor, {
    expectedRevision: id === null ? undefined : await revisionOf(kind, id),
  });
  expect(result).toMatchObject({ ok: true });
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

afterAll(async () => {
  await closeDb();
  await closeSql();
});

describe("institution curation in PostgreSQL", () => {
  it("adds one record when a creation is sent twice with its reserved identifier", async () => {
    const newId = randomUUID();
    const create = (name: string, id: string = newId) =>
      saveEntry(
        "institution",
        null,
        {
          code: `TWICE-${name}`,
          name,
          country: "País de prueba",
          website: "https://example.test",
          ...source,
        },
        actor,
        { newId: id },
      );
    expect(await create("Primera")).toEqual({ ok: true, id: newId });
    // Not even with other values: the first request is what was saved.
    expect(await create("Segunda")).toEqual({ ok: false, error: "conflict" });
    expect(await create("Tercera", "no-es-un-uuid")).toEqual({
      ok: false,
      error: "invalid",
    });
    const { rows } = await sql().query(
      "SELECT name FROM institutions.institution WHERE code LIKE 'TWICE-%'",
    );
    expect(rows).toEqual([{ name: "Primera" }]);
  });

  it("creates and edits every record as ea_app, preserving and auditing plan revisions", async () => {
    const university = {
      code: "TEST",
      name: "Universidad de prueba",
      country: "País de prueba",
      website: "https://example.test",
    };
    const institutionId = await save("institution", {
      ...university,
      ...source,
    });
    const centre = { institutionId, name: "Centro de prueba" };
    const centreId = await save("centre", { ...centre, ...source });
    const degree = {
      institutionId,
      centreId,
      name: "Titulación de prueba",
      level: "Nivel de prueba",
    };
    const degreeId = await save("degree", { ...degree, ...source });
    const plan = { degreeId, code: "TEST-1", validFrom: "2026-09-01" };
    const studyPlanId = await save("studyPlan", { ...plan, ...source });
    const cohort = { studyPlanId, academicYear: "2026-27" };
    const cohortId = await save("planCohort", { ...cohort, ...source });
    const term = {
      institutionId,
      key: "TEST",
      label: "Término de prueba",
      scope: "Ámbito de prueba",
      validFrom: "2026-09-01",
    };
    const termId = await save("vocabularyTerm", { ...term, ...source });

    const forms = [
      {
        kind: "institution",
        table: "institution",
        id: institutionId,
        values: { ...university, name: "Institución de prueba actualizada" },
      },
      {
        kind: "centre",
        table: "centre",
        id: centreId,
        values: { ...centre, name: "Centro de prueba actualizado" },
      },
      {
        kind: "degree",
        table: "degree",
        id: degreeId,
        values: { ...degree, level: "Nivel de prueba actualizado" },
      },
      {
        kind: "studyPlan",
        table: "study_plan",
        id: studyPlanId,
        values: { ...plan, validUntil: "2030-08-31" },
      },
      {
        kind: "planCohort",
        table: "plan_cohort",
        id: cohortId,
        values: { ...cohort, academicYear: "2027-28" },
      },
      {
        kind: "vocabularyTerm",
        table: "vocabulary_term",
        id: termId,
        values: { ...term, label: "Término de prueba actualizado" },
      },
    ] as const;

    for (const { kind, table, id, values } of forms) {
      expect(
        await saveEntry(kind, id, values, actor, {
          expectedRevision: await revisionOf(kind, id),
        }),
      ).toEqual({
        ok: false,
        error: "invalid",
      });
      const editedId = await save(kind, { ...values, ...revision }, id);
      expect(await listEntries(kind)).toContainEqual(
        expect.objectContaining({ id: editedId, ...values, ...revision }),
      );
      const { rows } = await sql().query(
        "SELECT action, subject_type, subject_id, actor_user_id, metadata FROM audit.event WHERE subject_type = $1 AND subject_id = ANY($2) ORDER BY action",
        [table, [id, editedId]],
      );
      expect(rows).toEqual([
        {
          action: "institutions.created",
          subject_type: table,
          subject_id: id,
          actor_user_id: actor,
          metadata: {},
        },
        {
          action: "institutions.updated",
          subject_type: table,
          subject_id: editedId,
          actor_user_id: actor,
          metadata: {},
        },
      ]);
      if (kind === "studyPlan") {
        expect(editedId).not.toBe(id);
        expect(await listEntries(kind)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id, validUntil: null, ...source }),
            expect.objectContaining({ id: editedId, previousId: id }),
          ]),
        );
        expect(await listEntries("planCohort")).toContainEqual(
          expect.objectContaining({ id: cohortId, studyPlanId: id }),
        );
        expect(
          await saveEntry("studyPlan", id, { ...values, ...revision }, actor),
        ).toEqual({ ok: false, error: "conflict" });
      } else {
        expect(editedId).toBe(id);
      }

      // Try to bypass domain validation using the database owner.
      for (const [field, invalid] of [
        ["source_url", null],
        ["source_quote", " \n\t"],
      ] as const) {
        await expect(
          sql().query(
            `UPDATE institutions.${table} SET ${field} = $1 WHERE id = $2`,
            [invalid, editedId],
          ),
        ).rejects.toMatchObject({ code: invalid === null ? "23502" : "23514" });
      }
    }

    await expect(
      sql().query("DELETE FROM institutions.institution WHERE id = $1", [
        institutionId,
      ]),
    ).rejects.toMatchObject({ code: "23503" });

    const otherInstitution = await save("institution", {
      ...university,
      ...source,
      code: "OTHER",
    });
    expect(
      await saveEntry(
        "degree",
        null,
        { ...degree, ...source, institutionId: otherInstitution },
        actor,
      ),
    ).toEqual({ ok: false, error: "reference" });
    const otherDegree = await save("degree", {
      ...degree,
      ...source,
      institutionId: otherInstitution,
      centreId: null,
    });
    const otherPlan = await save("studyPlan", {
      ...plan,
      ...source,
      degreeId: otherDegree,
    });
    expect(
      await saveEntry(
        "planCohort",
        cohortId,
        { ...cohort, ...source, studyPlanId: otherPlan },
        actor,
        { expectedRevision: await revisionOf("planCohort", cohortId) },
      ),
    ).toEqual({ ok: false, error: "reference" });
  });

  it("never overwrites a change that the editor has not read", async () => {
    const institutionId = await save("institution", {
      code: "STALE-TEST",
      name: "Institución leída",
      country: "País leído",
      website: "https://example.test",
      ...source,
    });
    const centre = { institutionId, name: "Centro leído" };
    const degree = {
      institutionId,
      centreId: null,
      name: "Titulación leída",
      level: "Nivel leído",
    };
    const degreeId = await save("degree", { ...degree, ...source });
    const studyPlanId = await save("studyPlan", {
      degreeId,
      code: "STALE-1",
      validFrom: "2026-09-01",
      ...source,
    });
    const cohort = { studyPlanId, academicYear: "2026-27" };
    const term = {
      institutionId,
      key: "STALE",
      label: "Término leído",
      scope: "Ámbito leído",
      validFrom: "2026-09-01",
      validUntil: null,
    };
    const records = [
      {
        kind: "institution",
        id: institutionId,
        values: {
          code: "STALE-TEST",
          name: "Institución leída",
          country: "País leído",
          website: "https://example.test",
          erasmusCode: null,
        },
        change: { country: "País corregido" },
      },
      {
        kind: "centre",
        id: await save("centre", { ...centre, ...source }),
        values: centre,
        change: { name: "Centro corregido" },
      },
      {
        kind: "degree",
        id: degreeId,
        values: degree,
        change: { level: "Nivel corregido" },
      },
      {
        kind: "planCohort",
        id: await save("planCohort", { ...cohort, ...source }),
        values: cohort,
        change: { academicYear: "2027-28" },
      },
      {
        kind: "vocabularyTerm",
        id: await save("vocabularyTerm", { ...term, ...source }),
        values: term,
        change: { validUntil: "2027-08-31" },
      },
    ] as const;

    for (const { kind, id, values, change } of records) {
      const read = await revisionOf(kind, id);
      const first = { ...values, ...source, ...change };
      // Two people who read the same values save at the same time.
      const results = await Promise.all(
        [first, { ...first, ...revision }].map((input) =>
          saveEntry(kind, id, input, actor, { expectedRevision: read }),
        ),
      );
      expect(results).toContainEqual({ ok: true, id });
      expect(results).toContainEqual({ ok: false, error: "conflict" });
      const saved = await revisionOf(kind, id);

      // An outdated or absent marker cannot restore the values read before.
      for (const outdated of [read, undefined]) {
        expect(
          await saveEntry(kind, id, { ...values, ...source }, actor, {
            // JavaScript callers and forms can still omit it.
            expectedRevision: outdated as string,
          }),
        ).toEqual({ ok: false, error: "conflict" });
      }
      expect(await revisionOf(kind, id)).toBe(saved);
      expect(await listEntries(kind)).toContainEqual(
        expect.objectContaining({ id, ...change }),
      );
      const { rows } = await sql().query(
        "SELECT count(*)::int AS total FROM audit.event WHERE subject_id = $1 AND action = 'institutions.updated'",
        [id],
      );
      expect(rows).toEqual([{ total: 1 }]);
    }

    expect(
      await saveEntry(
        "centre",
        "00000000-0000-4000-8000-000000000000",
        { ...centre, ...source },
        actor,
        { expectedRevision: "synthetic-marker" },
      ),
    ).toEqual({ ok: false, error: "missing" });
  });

  it("rolls back the write when the audit event cannot be recorded", async () => {
    await expect(
      saveEntry(
        "institution",
        null,
        {
          code: "ROLLBACK-TEST",
          name: "Institución ficticia",
          country: "País ficticio",
          website: "https://example.test",
          ...source,
        },
        "synthetic@example.test",
      ),
    ).rejects.toThrow();
    expect(await listEntries("institution")).not.toContainEqual(
      expect.objectContaining({ code: "ROLLBACK-TEST" }),
    );
  });

  it("denies runtime DELETE, DDL, updates of immutable columns and access to future objects", async () => {
    const app = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await app.connect();
    try {
      expect((await app.query("SELECT current_user AS login")).rows).toEqual([
        { login: "ea_app" },
      ]);
      for (const table of [
        "institution",
        "centre",
        "degree",
        "study_plan",
        "plan_cohort",
        "vocabulary_term",
      ]) {
        await expect(
          app.query(`DELETE FROM institutions.${table} WHERE false`),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          app.query(`UPDATE institutions.${table} SET id = id WHERE false`),
        ).rejects.toMatchObject({ code: "42501" });
      }
      await expect(
        app.query(
          "UPDATE institutions.study_plan SET source_quote = source_quote WHERE false",
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        app.query(
          "UPDATE institutions.centre SET institution_id = institution_id WHERE false",
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        app.query("CREATE TABLE institutions.permission_probe (id integer)"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        app.query(
          "ALTER TABLE institutions.institution ADD COLUMN unexpected integer",
        ),
      ).rejects.toMatchObject({ code: "42501" });

      await sql().query(`
        CREATE TABLE institutions.permission_future (id integer);
        CREATE SEQUENCE institutions.permission_future_seq;
        CREATE FUNCTION institutions.permission_future() RETURNS integer LANGUAGE sql AS 'SELECT 1';
      `);
      for (const query of [
        "SELECT * FROM institutions.permission_future",
        "INSERT INTO institutions.permission_future VALUES (1)",
        "SELECT nextval('institutions.permission_future_seq')",
        "SELECT institutions.permission_future()",
      ]) {
        await expect(app.query(query)).rejects.toMatchObject({ code: "42501" });
      }
    } finally {
      await app.end();
      await sql().query(`
        DROP TABLE IF EXISTS institutions.permission_future;
        DROP SEQUENCE IF EXISTS institutions.permission_future_seq;
        DROP FUNCTION IF EXISTS institutions.permission_future();
      `);
    }
  });
});
