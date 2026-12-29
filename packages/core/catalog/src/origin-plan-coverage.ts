import { getDb } from "@ea/db";
import { listInstitutionsByIds, listStudyPlanLabels } from "@ea/institutions";
import {
  listGuideCaptureEvidence,
  listGuideEditionEvidence,
  listReviewQueue,
  normalizeUrjcIncidentCode,
} from "@ea/sources";
import { and, eq, inArray } from "drizzle-orm";
import { sameGuidePage, sameGuideProvenance } from "./guide-provenance.ts";
import {
  listCurrentAnalysisEditions,
  listOriginCatalogCoursesForStudyPlans,
  listPlanCourses,
} from "./queries.ts";
import { course } from "./schema.ts";

export type OriginPlanCoverageInput = {
  connectorId: string;
  institutionId: string;
  studyPlanId: string | null;
  academicYear: string;
  planCode: string;
  expectedCount: number | null;
  guides: readonly { code: string; guideUrl: string }[];
  incidents: readonly { code: string | null; reason: string }[];
};

/** Coverage is anchored to the official listing, independently of catalogue membership. */
export function reportOriginPlanCoverage(input: OriginPlanCoverageInput) {
  return getDb().transaction(
    async (db) => {
      const [institution] = await listInstitutionsByIds(
        [input.institutionId],
        db,
      );
      if (!institution) throw new Error("coverage_institution_missing");
      if (input.studyPlanId) {
        const plans = await listStudyPlanLabels(input.institutionId, db);
        if (
          !plans.some(
            (plan) =>
              plan.id === input.studyPlanId && plan.code === input.planCode,
          )
        ) {
          throw new Error("coverage_plan_identity_mismatch");
        }
      }

      const byCode = new Map(
        input.guides.map((guide) => [guide.code, guide.guideUrl]),
      );
      const incidents = input.incidents.map(({ code, reason }) => ({
        code: normalizeUrjcIncidentCode(input.connectorId, code),
        reason,
      }));
      const codes = [
        ...new Set([
          ...byCode.keys(),
          ...incidents.flatMap(({ code }) => (code === null ? [] : [code])),
        ]),
      ].sort();
      if (
        byCode.size !== input.guides.length ||
        new Set(byCode.values()).size !== byCode.size
      ) {
        throw new Error("coverage_duplicate_guides");
      }

      const sourceRows = await listGuideCaptureEvidence(
        [...byCode.values()],
        db,
      );
      const courses = await db
        .select({ id: course.id, code: course.code })
        .from(course)
        .where(
          and(
            eq(course.institutionId, input.institutionId),
            inArray(course.code, codes),
          ),
        );
      const members = input.studyPlanId
        ? await listPlanCourses(input.studyPlanId, db)
        : [];
      const selectable = await listOriginCatalogCoursesForStudyPlans(
        {
          institutionId: input.institutionId,
          studyPlanIds: input.studyPlanId ? [input.studyPlanId] : [],
          academicYear: input.academicYear,
        },
        db,
      );
      // Diagnose the institutional publication even when this plan cannot
      // select it. Only the plan-scoped selector can credit it to the plan.
      const editions = await listCurrentAnalysisEditions(
        {
          institutionId: input.institutionId,
          academicYear: input.academicYear,
          courseIds: courses.map(({ id }) => id),
        },
        db,
      );
      const queueRows = await listReviewQueue(
        db,
        sourceRows.flatMap((row) =>
          row.capture?.captureId ? [row.capture.captureId] : [],
        ),
      );
      const origins = await listGuideEditionEvidence(
        editions.map(({ extractionId }) => extractionId),
        db,
      );
      const originByExtraction = new Map(
        origins.map((row) => [row.extractionId, row]),
      );
      const editionByCode = new Map(editions.map((row) => [row.code, row]));
      const sourceByUrl = new Map(sourceRows.map((row) => [row.url, row]));
      const selectableByCode = new Map(
        selectable.map((row) => [row.code, row]),
      );
      const courseByCode = new Map(courses.map((row) => [row.code, row.id]));
      const memberIds = new Set(members.map((row) => row.course.id));
      const queued = new Set(queueRows.map(({ id }) => id));

      const rows = codes.map((code) => {
        const url = byCode.get(code);
        const registered = url ? sourceByUrl.get(url) : undefined;
        const source =
          registered?.institutionId === input.institutionId &&
          registered.connector === input.connectorId
            ? registered
            : undefined;
        const capture = source?.capture;
        const edition = editionByCode.get(code);
        const origin = edition && originByExtraction.get(edition.extractionId);
        const courseId = courseByCode.get(code) ?? null;
        const associated = courseId !== null && memberIds.has(courseId);
        const selection = selectableByCode.get(code);
        const captured = capture?.captureStatus === "downloaded";
        const extracted = Boolean(capture?.extractionId);
        const inReviewQueue = capture?.captureId
          ? queued.has(capture.captureId)
          : false;
        const identity = {
          code,
          institutionId: input.institutionId,
          connector: input.connectorId,
        };
        // A new reading waiting for review does not undo the published one, and
        // a reviewed one may confirm it without another edition. Until it is
        // extracted, its code is still unknown.
        const publicationMatchesGuide = Boolean(
          source &&
            captured &&
            (!extracted || capture.extractedCode === code) &&
            capture.reviewDecision !== "rejected" &&
            origin?.reviewed &&
            (sameGuideProvenance(origin, { ...capture, ...identity }) ||
              sameGuidePage(origin, {
                ...identity,
                sourceId: source.sourceId,
              })),
        );
        const hasCitableAcademicContent = Boolean(
          (edition?.contents && edition.fieldFragmentRefs.contents?.length) ||
            (edition?.learningOutcomes &&
              edition.fieldFragmentRefs.learningOutcomes?.length),
        );
        const issues: string[] = [];
        if (!url) issues.push("guide_not_discovered");
        else if (!registered) issues.push("source_missing");
        else if (!source) issues.push("source_identity_mismatch");
        else if (!captured) issues.push("capture_missing");
        else if (!extracted) issues.push("extraction_missing");
        else if (capture.extractedCode !== code)
          issues.push("extracted_code_mismatch");
        if (capture?.reviewDecision === "rejected")
          issues.push("capture_rejected");
        if (
          capture?.reviewDecision === "published" &&
          !publicationMatchesGuide
        ) {
          issues.push("review_published_without_matching_edition");
        }
        if (edition && !publicationMatchesGuide)
          issues.push("published_edition_origin_mismatch");
        if (input.studyPlanId && !associated)
          issues.push("plan_course_missing");
        if (
          associated &&
          publicationMatchesGuide &&
          selection?.editionId !== edition?.editionId
        )
          issues.push("plan_course_edition_missing");
        if (selection && selection.academicYear !== input.academicYear)
          issues.push("selector_year_fallback");
        if (publicationMatchesGuide && !hasCitableAcademicContent)
          issues.push("academic_citations_missing");

        return {
          code,
          discovered: Boolean(url),
          sourceId: source?.sourceId ?? null,
          sourceStatus: source?.sourceStatus ?? null,
          lastAttempt: source?.lastAttempt ?? null,
          captureId: capture?.captureId ?? null,
          captureStatus: capture?.captureStatus ?? null,
          captured,
          extractionId: capture?.extractionId ?? null,
          extracted,
          extractedCodeMatches: extracted && capture?.extractedCode === code,
          inReviewQueue,
          reviewDecision: capture?.reviewDecision ?? null,
          courseId,
          associated,
          publishedEditionId: edition?.editionId ?? null,
          publicationMatchesGuide,
          selectableEditionId: selection?.editionId ?? null,
          selectableAcademicYear: selection?.academicYear ?? null,
          hasCitableAcademicContent,
          issues,
        };
      });
      const associatedOutsideInventory = members
        .filter(
          ({ course }) =>
            course.institutionId !== input.institutionId ||
            !codes.includes(course.code),
        )
        .map(({ course }) => ({
          code: course.code,
          courseId: course.id,
          issuerMatches: course.institutionId === input.institutionId,
        }));

      return {
        connectorId: input.connectorId,
        institutionId: input.institutionId,
        studyPlanId: input.studyPlanId,
        planCode: input.planCode,
        academicYear: input.academicYear,
        expectedCount: input.expectedCount,
        officialCountDelta:
          input.expectedCount === null
            ? null
            : input.expectedCount - codes.length,
        counts: {
          discovered: input.guides.length,
          captured: rows.filter((row) => row.captured).length,
          extracted: rows.filter((row) => row.extracted).length,
          extractedCodeMatches: rows.filter((row) => row.extractedCodeMatches)
            .length,
          inReviewQueue: rows.filter((row) => row.inReviewQueue).length,
          published: rows.filter((row) => row.publicationMatchesGuide).length,
          associated: rows.filter((row) => row.associated).length,
          selectableForYear: rows.filter(
            (row) => row.selectableAcademicYear === input.academicYear,
          ).length,
          selectableWithMatchingGuide: rows.filter(
            (row) =>
              row.publicationMatchesGuide &&
              row.selectableEditionId === row.publishedEditionId,
          ).length,
        },
        rows,
        associatedOutsideInventory,
        incidents,
      };
    },
    { accessMode: "read only", isolationLevel: "repeatable read" },
  );
}
