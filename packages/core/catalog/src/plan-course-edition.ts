import type { DbTransaction } from "@ea/db";
import { planCourseEdition } from "./schema.ts";

/** The caller validates the review and audits new links in this transaction. */
export async function insertPlanCourseEdition(
  tx: DbTransaction,
  values: typeof planCourseEdition.$inferInsert,
): Promise<boolean> {
  const inserted = await tx
    .insert(planCourseEdition)
    .values(values)
    .onConflictDoNothing({
      target: [planCourseEdition.studyPlanId, planCourseEdition.editionId],
    })
    .returning({ editionId: planCourseEdition.editionId });
  return inserted.length === 1;
}
