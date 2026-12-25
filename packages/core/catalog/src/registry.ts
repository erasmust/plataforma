import { recordAuditEvent } from "@ea/audit";
import { type Db, type DbTransaction, getDb } from "@ea/db";
import { getStudyPlanInstitutionId, institutionExists } from "@ea/institutions";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { insertPlanCourseEdition } from "./plan-course-edition.ts";
import { course, planCourse } from "./schema.ts";
import {
  CatalogError,
  canonicalCredit,
  creditValue,
  id,
  nonBlank,
} from "./validation.ts";

export type CourseRecord = typeof course.$inferSelect;
export type PlanCourseRecord = typeof planCourse.$inferSelect;
const courseInput = z.object({
  institutionId: id,
  code: nonBlank,
  title: nonBlank,
});
export type ResolveCourseInput = z.input<typeof courseInput>;

/** Callers authorize writes at their entry point and supply the audit actor. */
export async function resolveCourse(
  input: ResolveCourseInput,
  actorUserId: string | null,
  executor: Db | DbTransaction = getDb(),
): Promise<CourseRecord> {
  const values = courseInput.parse(input);
  return executor.transaction(async (tx) => {
    if (!(await institutionExists(values.institutionId, tx)))
      throw new CatalogError("institution_missing");
    const [inserted] = await tx
      .insert(course)
      .values(values)
      .onConflictDoNothing({ target: [course.institutionId, course.code] })
      .returning();
    if (inserted) {
      await recordAuditEvent(
        {
          actorUserId,
          action: "catalog.course_created",
          subjectType: "course",
          subjectId: inserted.id,
          metadata: { institutionId: inserted.institutionId },
        },
        tx,
      );
      return inserted;
    }
    const [existing] = await tx
      .select()
      .from(course)
      .where(
        and(
          eq(course.institutionId, values.institutionId),
          eq(course.code, values.code),
        ),
      );
    if (!existing) throw new CatalogError("course_missing");
    return existing;
  });
}

export async function loadCourse(courseId: string, tx: DbTransaction) {
  const [record] = await tx
    .select()
    .from(course)
    .where(eq(course.id, courseId));
  if (!record) throw new CatalogError("course_missing");
  return record;
}

const planCourseInput = z.object({
  studyPlanId: id,
  courseId: id,
  yearOfStudy: z.number().int().positive().max(2147483647).nullish(),
  character: nonBlank.nullish(),
  credits: z.object({ value: creditValue, system: nonBlank }).nullish(),
});
export type AssociatePlanCourseInput = z.input<typeof planCourseInput>;

export async function associatePlanCourse(
  input: AssociatePlanCourseInput,
  actorUserId: string | null,
  executor: Db | DbTransaction = getDb(),
): Promise<PlanCourseRecord> {
  return savePlanCourse(input, actorUserId, executor);
}

/** Attach the reviewed extraction to the effective edition, even on reuse. */
export async function associateReviewedEdition(
  edition: { id: string; courseId: string; academicYear: string },
  review: {
    captureId: string;
    extractionId: string;
    studyPlanIds: readonly string[];
  },
  actorUserId: string,
  tx: DbTransaction,
) {
  const { courseId, academicYear } = edition;
  const { captureId, extractionId } = review;
  for (const studyPlanId of review.studyPlanIds) {
    await savePlanCourse({ studyPlanId, courseId }, actorUserId, tx, {
      captureId,
      extractionId,
    });
    const metadata = { studyPlanId, courseId, academicYear, extractionId };
    if (
      await insertPlanCourseEdition(tx, { ...metadata, editionId: edition.id })
    ) {
      await recordAuditEvent(
        {
          actorUserId,
          action: "catalog.plan_course_edition_associated",
          subjectType: "course_edition",
          subjectId: edition.id,
          metadata,
        },
        tx,
      );
    }
  }
}

async function savePlanCourse(
  input: AssociatePlanCourseInput,
  actorUserId: string | null,
  executor: Db | DbTransaction,
  review?: { captureId: string; extractionId: string },
): Promise<PlanCourseRecord> {
  const { credits, ...values } = planCourseInput.parse(input);
  return executor.transaction(async (tx) => {
    const identity = await loadCourse(values.courseId, tx);
    if (
      (await getStudyPlanInstitutionId(values.studyPlanId, tx)) !==
      identity.institutionId
    ) {
      throw new CatalogError("plan_issuer_mismatch");
    }
    const [inserted] = await tx
      .insert(planCourse)
      .values({
        ...values,
        creditsValue: credits?.value,
        creditsSystem: credits?.system,
      })
      .onConflictDoNothing({
        target: [planCourse.studyPlanId, planCourse.courseId],
      })
      .returning();
    if (inserted) {
      await recordAuditEvent(
        {
          actorUserId,
          action: "catalog.plan_course_associated",
          subjectType: "plan_course",
          subjectId: inserted.id,
          metadata: {
            studyPlanId: inserted.studyPlanId,
            courseId: inserted.courseId,
            ...review,
          },
        },
        tx,
      );
      return inserted;
    }
    const [existing] = await tx
      .select()
      .from(planCourse)
      .where(
        and(
          eq(planCourse.studyPlanId, values.studyPlanId),
          eq(planCourse.courseId, values.courseId),
        ),
      );
    if (
      !existing ||
      (!review &&
        (existing.yearOfStudy !== (values.yearOfStudy ?? null) ||
          existing.character !== (values.character ?? null) ||
          existing.creditsSystem !== (credits?.system ?? null) ||
          canonicalCredit(existing.creditsValue ?? "") !==
            canonicalCredit(credits?.value ?? "")))
    ) {
      throw new CatalogError("plan_course_conflict");
    }
    return existing;
  });
}
