import { getDb } from "@ea/db";
import {
  listCentresByIds,
  listInstitutionsByIds,
  listOffers,
  listPublicInstitutions,
  listStudyPlanLabels,
} from "@ea/institutions";
import {
  listActiveSourceCounts,
  listCaptureCoverage,
  listDestinationGuideEvidence,
} from "@ea/sources";
import { and, count, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  buildDestinationMatrix,
  type DestinationCoverageContext,
  type DestinationCoverageScope,
  validateContext,
  validateScopes,
} from "./destination-matrix.ts";
import { isCurrentEdition, planEditionJoin } from "./queries.ts";
import { course, courseEdition, planCourse } from "./schema.ts";

function zeroTotals() {
  return { expected: 0, downloaded: 0, inReview: 0, rejected: 0, published: 0 };
}

type Totals = ReturnType<typeof zeroTotals>;

function addCaptures(
  totals: Totals,
  captures: Pick<Totals, "downloaded" | "inReview" | "rejected">,
) {
  totals.downloaded += captures.downloaded;
  totals.inReview += captures.inReview;
  totals.rejected += captures.rejected;
}

function issuerCode(institutionId: string, code: string) {
  return `${institutionId}:${code}`;
}

export async function listReviewCoverage() {
  const db = getDb();
  const [institutions, plans, activeSources, captures, members, editions] =
    await Promise.all([
      listPublicInstitutions(),
      listStudyPlanLabels(),
      listActiveSourceCounts(),
      listCaptureCoverage(),
      db
        .select({
          studyPlanId: planCourse.studyPlanId,
          institutionId: course.institutionId,
          code: course.code,
          published: count(courseEdition.id),
        })
        .from(planCourse)
        .innerJoin(course, eq(planCourse.courseId, course.id))
        .leftJoin(courseEdition, and(planEditionJoin(db), isCurrentEdition(db)))
        .groupBy(planCourse.studyPlanId, course.id),
      db
        .select({
          institutionId: course.institutionId,
          total: count(),
        })
        .from(courseEdition)
        .innerJoin(course, eq(courseEdition.courseId, course.id))
        .where(isCurrentEdition(db))
        .groupBy(course.institutionId),
    ]);
  const institutionTotals = new Map(
    institutions.map((item) => [item.id, { ...item, ...zeroTotals() }]),
  );
  const planTotals = new Map(
    plans.map((item) => [item.id, { ...item, ...zeroTotals() }]),
  );
  const byCode = new Map<string, (typeof captures)[number]>();
  for (const { institutionId, total } of activeSources) {
    const row = institutionTotals.get(institutionId);
    if (row) row.expected = total;
  }
  for (const item of captures) {
    const row = institutionTotals.get(item.institutionId);
    if (row) addCaptures(row, item);
    if (item.code) byCode.set(issuerCode(item.institutionId, item.code), item);
  }
  for (const { institutionId, total } of editions) {
    const row = institutionTotals.get(institutionId);
    if (row) row.published += total;
  }
  for (const member of members) {
    const row = planTotals.get(member.studyPlanId);
    if (!row) continue;
    row.expected += 1;
    row.published += member.published;
    const matched = byCode.get(issuerCode(member.institutionId, member.code));
    if (matched) addCaptures(row, matched);
  }
  return {
    institutions: [...institutionTotals.values()],
    plans: [...planTotals.values()],
  };
}

/** One read-only snapshot for every stage, including the predecessor comparison. */
export async function listDestinationCoverage(
  input: readonly DestinationCoverageScope[],
  context: DestinationCoverageContext,
) {
  const reviewedContext = validateContext(context);
  const scopes = validateScopes(input);
  if (!scopes.length) return [];
  const urls = [
    ...new Set(
      scopes.flatMap((scope) =>
        scope.guides.flatMap((guide) => (guide.url ? [guide.url] : [])),
      ),
    ),
  ];
  return getDb().transaction(
    async (db) => {
      const institutions = await listInstitutionsByIds(
        scopes.map((scope) => scope.institutionId),
        db,
      );
      const centres = await listCentresByIds(
        scopes.flatMap((scope) =>
          scope.destinationCentreId ? [scope.destinationCentreId] : [],
        ),
        db,
      );
      const offers = await listOffers(
        {
          offerIds: scopes.flatMap((scope) =>
            scope.offerId ? [scope.offerId] : [],
          ),
        },
        db,
      );
      const sources = await listDestinationGuideEvidence(urls, db);
      const ids = sources.flatMap((row) =>
        row.capture?.extractionId ? [row.capture.extractionId] : [],
      );
      const previous = alias(courseEdition, "previous_edition");
      const publications = ids.length
        ? await db
            .select({
              institutionId: course.institutionId,
              code: course.code,
              current: {
                id: courseEdition.id,
                creditsValue: courseEdition.creditsValue,
                creditsSystem: courseEdition.creditsSystem,
                periodNormalized: courseEdition.periodNormalized,
                periodRaw: courseEdition.periodRaw,
                languages: courseEdition.languages,
                contents: courseEdition.contents,
                learningOutcomes: courseEdition.learningOutcomes,
                extractionId: courseEdition.extractionId,
                academicYear: courseEdition.academicYear,
              },
              previous: {
                id: previous.id,
                creditsValue: previous.creditsValue,
                creditsSystem: previous.creditsSystem,
                periodNormalized: previous.periodNormalized,
                periodRaw: previous.periodRaw,
                languages: previous.languages,
                contents: previous.contents,
                learningOutcomes: previous.learningOutcomes,
              },
            })
            .from(courseEdition)
            .innerJoin(course, eq(courseEdition.courseId, course.id))
            .leftJoin(
              previous,
              eq(courseEdition.supersedesEditionId, previous.id),
            )
            .where(
              and(
                isCurrentEdition(db),
                inArray(courseEdition.extractionId, ids),
              ),
            )
        : [];
      return buildDestinationMatrix(
        scopes,
        {
          institutions: new Set(institutions.map((row) => row.id)),
          centres: new Map(centres.map((row) => [row.id, row.institutionId])),
          offers: new Map(offers.map((row) => [row.id, row])),
          sources: new Map(sources.map((row) => [row.url, row])),
          publications,
        },
        reviewedContext,
      );
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
