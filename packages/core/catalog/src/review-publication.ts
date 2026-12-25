import { getDb } from "@ea/db";
import {
  assertHttpUrl,
  getExtractionOrigin,
  listFragmentsForExtraction,
  recordCaptureReview,
} from "@ea/sources";
import { z } from "zod";
import {
  type PublishCourseEditionHooks,
  publishEditionFromReview,
} from "./editions.ts";
import { validatePublicationPlans } from "./publication-plans.ts";
import { resolveCourse } from "./registry.ts";
import {
  academicYear,
  CatalogError,
  type FieldFragmentRefs,
  id,
  period,
} from "./validation.ts";

const planId = id.transform((value) => value.toLowerCase());
const publication = z
  .strictObject({
    captureId: id,
    extractionId: id,
    academicYear,
    periodNormalized: period,
    studyPlanId: planId.optional(), // Legacy callers may pass one plan.
    studyPlanIds: z.array(planId).optional(),
  })
  .refine(({ studyPlanId, studyPlanIds }) => !studyPlanId || !studyPlanIds)
  .transform(({ studyPlanId, studyPlanIds, ...values }) => ({
    ...values,
    studyPlanIds: studyPlanIds ?? (studyPlanId ? [studyPlanId] : []),
  }))
  .refine(
    ({ studyPlanIds }) => new Set(studyPlanIds).size === studyPlanIds.length,
  );

/** Called after team.catalog.publish is authorized. All writes and their
 * audit events commit together, including the source's terminal decision. */
export async function publishReviewedCapture(
  input: z.input<typeof publication>,
  actorUserId: string,
  hooks?: PublishCourseEditionHooks,
) {
  const values = publication.parse(input);
  return getDb().transaction(async (tx) => {
    // Lock the original before taking any plan locks. The source service
    // still checks the terminal state and expected extraction when writing.
    const origin = await getExtractionOrigin(values.extractionId, tx, {
      checkReview: true,
    });
    if (!origin || origin.captureId !== values.captureId) {
      throw new CatalogError("extraction_invalid");
    }
    const { code, title } = origin.extraction.extractedFields;
    if (!code?.trim() || !title?.trim()) {
      throw new CatalogError("extraction_invalid");
    }
    assertHttpUrl(origin.sourceUrl);

    const studyPlanIds = values.studyPlanIds.sort();
    await validatePublicationPlans(
      origin,
      values.academicYear,
      studyPlanIds,
      tx,
    );

    await recordCaptureReview(
      {
        captureId: values.captureId,
        decision: "published",
        decidedBy: actorUserId,
        expectedExtractionId: values.extractionId,
      },
      tx,
    );

    const course = await resolveCourse(
      {
        institutionId: origin.institutionId,
        code,
        title,
      },
      actorUserId,
      tx,
    );

    const fieldFragmentRefs: FieldFragmentRefs = {};
    for (const { id, field } of await listFragmentsForExtraction(
      values.extractionId,
      tx,
    )) {
      if (field === "section") continue;
      const refs = fieldFragmentRefs[field] ?? [];
      refs.push(id);
      fieldFragmentRefs[field] = refs;
    }
    return publishEditionFromReview(
      {
        extractionId: values.extractionId,
        academicYear: values.academicYear,
        periodNormalized: values.periodNormalized,
        fieldFragmentRefs,
        review: {
          captureId: origin.captureId,
          connector: origin.connector,
          sourceUrl: origin.sourceUrl,
          studyPlanIds,
        },
      },
      course,
      actorUserId,
      tx,
      hooks,
    );
  });
}
