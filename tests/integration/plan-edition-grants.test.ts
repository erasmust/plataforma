import { randomUUID } from "node:crypto";
import { closeDb, getDb } from "@ea/db";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { insertPlanCourseEdition } from "../../packages/core/catalog/src/plan-course-edition.ts";
import { closeSql, sql } from "./helpers.ts";

const app = new pg.Client({ connectionString: process.env.DATABASE_URL });
const courseId = randomUUID();
const otherCourse = randomUUID();
const studyPlanId = randomUUID();
const secondPlan = randomUUID();
const otherPlan = randomUUID();
const editionId = randomUUID();
const draft = randomUUID();
const extractionId = randomUUID();
const academicYear = "2030-31";
const link = { studyPlanId, courseId, academicYear, editionId, extractionId };
const insert = `
  INSERT INTO catalog.plan_course_edition
    (study_plan_id, course_id, academic_year, edition_id, extraction_id)
  VALUES ($1, $2, $3, $4, $5)
`;

beforeAll(async () => {
  await app.connect();
  expect((await app.query("SELECT current_user")).rows).toEqual([
    { current_user: "ea_app" },
  ]);
  await app.query(
    `INSERT INTO catalog.course (id, institution_id, code, title)
     VALUES ($1, $3, 'A', 'Synthetic A'), ($2, $3, 'B', 'Synthetic B')`,
    [courseId, otherCourse, randomUUID()],
  );
  await app.query(
    `INSERT INTO catalog.plan_course (study_plan_id, course_id, year_of_study, credits_value, credits_system)
     VALUES ($1, $3, 1, 4, 'test'), ($2, $3, 2, 5, 'test'), ($5, $4, 3, 6, 'test')`,
    [studyPlanId, secondPlan, courseId, otherCourse, otherPlan],
  );
  await app.query(
    `INSERT INTO catalog.course_edition
       (id, course_id, academic_year, credits_value, credits_system, period_normalized,
        languages, extraction_id, field_fragment_refs, status, published_at, published_by)
     VALUES ($1, $2, $3, 4, 'test', 'S1', '{}', gen_random_uuid(), '{}', 'published', now(), 'test')`,
    [editionId, courseId, academicYear],
  );
  await app.query(
    `INSERT INTO catalog.course_edition
       (id, course_id, academic_year, credits_value, credits_system, period_normalized,
        languages, extraction_id, field_fragment_refs)
     VALUES ($1, $2, $3, 6, 'test', 'S1', '{}', gen_random_uuid(), '{}')`,
    [draft, otherCourse, academicYear],
  );
});

afterAll(async () => {
  await app.end();
  await closeDb();
  await closeSql();
});

it("allows only SELECT and INSERT and rejects mutations as ea_app", async () => {
  const { rows } = await app.query(`
    SELECT privilege_type, is_grantable FROM information_schema.role_table_grants
    WHERE grantee = current_user AND table_schema = 'catalog'
      AND table_name = 'plan_course_edition' ORDER BY privilege_type
  `);
  expect(rows).toEqual([
    { privilege_type: "INSERT", is_grantable: "NO" },
    { privilege_type: "SELECT", is_grantable: "NO" },
  ]);
  for (const statement of [
    "UPDATE catalog.plan_course_edition SET extraction_id = gen_random_uuid() WHERE false",
    "DELETE FROM catalog.plan_course_edition WHERE false",
    "TRUNCATE catalog.plan_course_edition",
    "ALTER TABLE catalog.plan_course_edition ADD COLUMN unexpected integer",
  ]) {
    await app.query("BEGIN");
    try {
      await expect(app.query(statement)).rejects.toMatchObject({
        code: "42501",
      });
    } finally {
      await app.query("ROLLBACK");
    }
  }
});

it("rejects missing membership, crossed subjects, wrong years and absent evidence", async () => {
  const membership = "plan_course_edition_membership_fk";
  const edition = "plan_course_edition_edition_fk";
  for (const [plan, course, year, id, constraint] of [
    [otherPlan, courseId, academicYear, editionId, membership],
    [otherPlan, otherCourse, academicYear, editionId, edition],
    [otherPlan, otherCourse, "2031-32", draft, edition],
  ]) {
    await expect(
      app.query(insert, [plan, course, year, id, extractionId]),
    ).rejects.toMatchObject({ code: "23503", constraint });
  }
  await expect(
    app.query(insert, [otherPlan, otherCourse, academicYear, draft, null]),
  ).rejects.toMatchObject({ code: "23502", column: "extraction_id" });
});

it("restricts deletion of both parents, including an otherwise deletable draft", async () => {
  // Isolate the FK check from the existing published-edition deletion trigger.
  const owner = await sql().connect();
  try {
    await owner.query("BEGIN");
    await owner.query(insert, [
      otherPlan,
      otherCourse,
      academicYear,
      draft,
      randomUUID(),
    ]);
    await owner.query("SAVEPOINT linked");
    await expect(
      owner.query(
        "DELETE FROM catalog.plan_course WHERE study_plan_id = $1 AND course_id = $2",
        [otherPlan, otherCourse],
      ),
    ).rejects.toMatchObject({
      code: "23503",
      constraint: "plan_course_edition_membership_fk",
    });
    await owner.query("ROLLBACK TO linked");
    await expect(
      owner.query("DELETE FROM catalog.course_edition WHERE id = $1", [draft]),
    ).rejects.toMatchObject({
      code: "23503",
      constraint: "plan_course_edition_edition_fk",
    });
  } finally {
    await owner.query("ROLLBACK");
    owner.release();
  }
});

async function snapshot() {
  const { rows } = await app.query(
    `SELECT p.*, e.id AS edition_id, e.academic_year, e.extraction_id AS original,
            e.status, e.published_at, l.extraction_id AS evidence
       FROM catalog.plan_course p JOIN catalog.course_edition e ON e.course_id = p.course_id
       LEFT JOIN catalog.plan_course_edition l ON l.study_plan_id = p.study_plan_id AND l.edition_id = e.id
      WHERE e.id = $1 ORDER BY p.year_of_study`,
    [editionId],
  );
  return rows;
}

it("preserves links and history through a read-only fallback and resumption", async () => {
  const before = await snapshot();
  expect(before.map((row) => row.evidence)).toEqual([null, null]);
  await getDb().transaction(async (tx) => {
    expect(await insertPlanCourseEdition(tx, link)).toBe(true);
    expect(
      await insertPlanCourseEdition(tx, {
        ...link,
        extractionId: randomUUID(),
      }),
    ).toBe(false);
  });
  const linked = [{ ...before[0], evidence: extractionId }, before[1]];
  expect(await snapshot()).toEqual(linked);
  await expect(
    app.query(insert, [
      studyPlanId,
      courseId,
      academicYear,
      editionId,
      randomUUID(),
    ]),
  ).rejects.toMatchObject({ code: "23505" });

  const additional = {
    ...link,
    studyPlanId: secondPlan,
    extractionId: randomUUID(),
  };
  await app.query("BEGIN READ ONLY");
  try {
    expect(await snapshot()).toEqual(linked);
    await expect(
      app.query(insert, [
        secondPlan,
        courseId,
        academicYear,
        editionId,
        additional.extractionId,
      ]),
    ).rejects.toMatchObject({ code: "25006" });
  } finally {
    await app.query("ROLLBACK");
  }

  await expect(
    getDb().transaction(async (tx) => {
      await insertPlanCourseEdition(tx, additional);
      throw new Error("synthetic publication failure");
    }),
  ).rejects.toThrow("synthetic publication failure");
  expect(await snapshot()).toEqual(linked);
  const resume = () =>
    getDb().transaction(async (tx) => {
      expect(await insertPlanCourseEdition(tx, link)).toBe(false);
      return insertPlanCourseEdition(tx, additional);
    });
  const results = await Promise.all([resume(), resume()]);
  expect(results.sort()).toEqual([false, true]);
  expect(await snapshot()).toEqual([
    linked[0],
    { ...before[1], evidence: additional.extractionId },
  ]);
});
