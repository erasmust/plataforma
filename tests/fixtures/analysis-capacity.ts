import type pg from "pg";

/** Grow a synthetic catalogue in one statement, using an existing test guide. */
export async function addDestinationEditions(
  pool: pg.Pool,
  templateEditionId: string,
  count: number,
) {
  const result = await pool.query(
    `WITH courses AS (
       INSERT INTO catalog.course (institution_id, code, title)
       SELECT c.institution_id, gen_random_uuid()::text, c.title
       FROM catalog.course c JOIN catalog.course_edition e ON e.course_id = c.id
       CROSS JOIN generate_series(1, $2::int)
       WHERE e.id = $1
       RETURNING id
     )
     INSERT INTO catalog.course_edition
       (course_id, academic_year, credits_value, credits_system, period_normalized,
        languages, extraction_id, field_fragment_refs, status, published_at, published_by)
     SELECT courses.id, academic_year, credits_value, credits_system, period_normalized,
            languages, extraction_id, field_fragment_refs, status, published_at, published_by
     FROM courses CROSS JOIN catalog.course_edition WHERE catalog.course_edition.id = $1`,
    [templateEditionId, count],
  );
  if (result.rowCount !== count) throw new Error("Missing synthetic editions");
}
