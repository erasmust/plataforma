import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import {
  listPlanCourses,
  listPublicEditions,
  listReviewCoverage,
  publishReviewedCapture,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import { localFileStore } from "@ea/files";
import {
  CaptureReviewConflictError,
  getCapturePurge,
  getReviewDetail,
  getReviewOriginalStatus,
  listReviewQueue,
  listSourceSummaries,
  readReviewOriginal,
  recordCaptureReview,
} from "@ea/sources";
import { afterAll, expect, it } from "vitest";
import {
  removedEmail,
  reviewFixtureActor,
  seedReviewBackoffice,
} from "../fixtures/review-backoffice.ts";
import { closeSql, sql } from "./helpers.ts";

afterAll(async () => {
  await closeDb();
  await closeSql();
});

it("reviews, serves originals and publishes atomically using the application grants", async () => {
  await mkdir(".tmp", { recursive: true });
  const folder = await mkdtemp(resolve(".tmp", "integration-review-"));
  const files = localFileStore(folder);
  try {
    const {
      source,
      institutionId,
      planId,
      sharedPlanId,
      otherPlanId,
      rejected,
      published,
      absent,
      purged,
    } = await seedReviewBackoffice(files);
    expect(
      (await listSourceSummaries()).find(
        (item) => item.source.id === source.id,
      ),
    ).toMatchObject({
      source: {
        institutionId,
        robotsStatus: "allowed",
        robotsCheckedAt: expect.any(Date),
        legalNoticeUrl: "https://example.test/condiciones",
        legalNoticeSummary: "Resumen de condiciones ficticio.",
        tdmReservation: "none",
      },
      lastAttempt: { outcome: "downloaded", attemptedAt: expect.any(Date) },
      captureCount: 4,
    });
    const initialQueue = (await listReviewQueue()).filter(
      (item) => item.institutionId === institutionId,
    );
    expect(
      new Map(initialQueue.map(({ id, decision }) => [id, decision])),
    ).toEqual(
      new Map([
        [rejected.id, "in_review"],
        [published.id, "in_review"],
        [absent.id, null],
        [purged.id, null],
      ]),
    );

    const detail = await getReviewDetail(rejected.id);
    expect(detail?.extraction).toMatchObject({
      extractedFields: {
        code: rejected.code,
        credits: { value: "4.35", system: "ECTS" },
      },
      qualityReport: {
        needsReview: true,
        missingFields: expect.arrayContaining(["languages"]),
      },
      piiRemovedCount: expect.any(Number),
    });
    expect(detail?.extraction?.piiRemovedCount).toBeGreaterThan(0);
    expect(JSON.stringify(detail)).not.toContain(removedEmail);
    expect(detail?.fragments.map(({ orderIndex }) => orderIndex)).toEqual(
      detail?.fragments
        .map(({ orderIndex }) => orderIndex)
        .sort((a, b) => a - b),
    );
    expect(detail?.fragments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: "contents",
          locator: expect.objectContaining({ startOffset: expect.any(Number) }),
        }),
      ]),
    );

    expect(await getReviewOriginalStatus(rejected.id, files)).toBe("available");
    const original = await readReviewOriginal(rejected.id, files);
    if (typeof original === "string") throw new Error(original);
    expect(Buffer.from(original)).toEqual(rejected.bytes);
    expect(await getCapturePurge(purged.id)).toMatchObject({
      reason: "retention_expired",
    });
    expect(await getReviewOriginalStatus(purged.id, files)).toBe("purged");
    expect(await readReviewOriginal(purged.id, files)).toBe("purged");
    expect(await getReviewOriginalStatus(absent.id, files)).toBe("unavailable");
    expect(await readReviewOriginal(absent.id, files)).toBe("unavailable");

    const expectedExtractionId = rejected.extracted?.extraction.id;
    const publishExtractionId = published.extracted?.extraction.id;
    if (!expectedExtractionId || !publishExtractionId)
      throw new Error("Missing fixture extraction");
    const rejectInput = {
      captureId: rejected.id,
      decidedBy: reviewFixtureActor,
      expectedExtractionId,
    };
    const note = {
      ...rejectInput,
      decision: "in_review",
      notes: "Nota ficticia",
      newId: randomUUID(),
    } as const;
    await recordCaptureReview(note);
    await expect(recordCaptureReview(note)).rejects.toBeInstanceOf(
      CaptureReviewConflictError,
    );
    await recordCaptureReview({
      ...rejectInput,
      decision: "rejected",
      notes: "Motivo ficticio",
    });
    expect(
      (await getReviewDetail(rejected.id))?.reviews
        .map(({ notes }) => notes)
        .slice(0, 2),
    ).toEqual(["Motivo ficticio", "Nota ficticia"]);
    await expect(
      recordCaptureReview({ ...rejectInput, decision: "in_review" }),
    ).rejects.toThrow(CaptureReviewConflictError);

    const publication = {
      captureId: published.id,
      extractionId: publishExtractionId,
      academicYear: "2026-27",
      periodNormalized: "S1",
    } as const;
    const studyPlanIds = [sharedPlanId, planId];
    await expect(
      publishReviewedCapture(
        { ...publication, studyPlanIds: [planId, source.id] },
        reviewFixtureActor,
      ),
    ).rejects.toMatchObject({ reason: "plan_issuer_mismatch" });
    const hookFailure = new Error("synthetic publication hook failure");
    await expect(
      publishReviewedCapture(
        { ...publication, studyPlanIds },
        reviewFixtureActor,
        {
          async onEditionPublished({ courseId }, tx) {
            for (const studyPlanId of studyPlanIds) {
              expect(await listPlanCourses(studyPlanId, tx)).toEqual(
                expect.arrayContaining([
                  {
                    association: expect.objectContaining({
                      courseId,
                      studyPlanId,
                    }),
                    course: expect.objectContaining({ id: courseId }),
                  },
                ]),
              );
            }
            throw hookFailure;
          },
        },
      ),
    ).rejects.toBe(hookFailure);
    expect((await getReviewDetail(published.id))?.reviews[0]?.decision).toBe(
      "in_review",
    );
    expect(await listPublicEditions({ institutionId })).toEqual([]);
    expect(await listPlanCourses(planId)).toHaveLength(1);
    expect(await listPlanCourses(sharedPlanId)).toEqual([]);
    const rolledBackAudit = await sql().query(
      `select action from audit.event
       where (action = 'source.capture_reviewed' and subject_id = $1)
          or (action in ('catalog.edition_drafted', 'catalog.edition_published', 'catalog.plan_course_associated')
              and metadata->>'extractionId' = $2)`,
      [published.id, publishExtractionId],
    );
    expect(rolledBackAudit.rows).toEqual([]);
    const rolledBack = await sql().query(
      "select count(*)::int as count from catalog.course where institution_id = $1 and code = $2",
      [institutionId, published.code],
    );
    expect(rolledBack.rows[0]?.count).toBe(0);
    await expect(
      publishReviewedCapture(
        { ...publication, academicYear: "2026-28" },
        reviewFixtureActor,
      ),
    ).rejects.toThrow();

    const attempts = await Promise.allSettled([
      publishReviewedCapture(
        { ...publication, studyPlanIds },
        reviewFixtureActor,
      ),
      publishReviewedCapture(
        { ...publication, studyPlanIds },
        reviewFixtureActor,
      ),
    ]);
    const result = attempts.find((attempt) => attempt.status === "fulfilled");
    expect(result?.value).toMatchObject({
      changed: true,
      edition: { publishedBy: reviewFixtureActor, status: "published" },
    });
    expect(
      attempts.find((attempt) => attempt.status === "rejected")?.reason,
    ).toBeInstanceOf(CaptureReviewConflictError);
    await expect(
      publishReviewedCapture(
        { ...publication, studyPlanIds: [otherPlanId] },
        reviewFixtureActor,
      ),
    ).rejects.toBeInstanceOf(CaptureReviewConflictError);
    expect(
      (await listReviewQueue())
        .filter((item) => item.institutionId === institutionId)
        .map(({ id }) => id)
        .sort(),
    ).toEqual([absent.id, purged.id].sort());
    expect(await listPlanCourses(planId)).toHaveLength(2);
    expect(await listPlanCourses(otherPlanId)).toEqual([]);
    const planEditions = await listPublicEditions({ studyPlanId: planId });
    expect(planEditions).toEqual([
      expect.objectContaining({
        title: published.title,
        sourceUrl: published.url,
        creditsValue: "4.35",
      }),
    ]);
    expect(await listPublicEditions({ studyPlanId: sharedPlanId })).toEqual(
      planEditions,
    );
    const associationEvents = await sql().query(
      `select actor_user_id, metadata from audit.event
       where action = 'catalog.plan_course_associated' and metadata->>'captureId' = $1`,
      [published.id],
    );
    expect(associationEvents.rows).toHaveLength(2);
    expect(associationEvents.rows).toEqual(
      expect.arrayContaining(
        studyPlanIds.map((studyPlanId) => ({
          actor_user_id: reviewFixtureActor,
          metadata: {
            studyPlanId,
            courseId: result?.value.edition.courseId,
            captureId: published.id,
            extractionId: publishExtractionId,
          },
        })),
      ),
    );
    const editions = await sql().query(
      "select action, actor_user_id from audit.event where subject_id = any($1)",
      [[published.id, result?.value.edition.id]],
    );
    expect(editions.rows).toEqual(
      expect.arrayContaining([
        {
          action: "source.capture_reviewed",
          actor_user_id: reviewFixtureActor,
        },
        {
          action: "catalog.edition_published",
          actor_user_id: reviewFixtureActor,
        },
      ]),
    );
    expect(
      editions.rows.filter(
        ({ action }) => action === "source.capture_reviewed",
      ),
    ).toHaveLength(1);
    const coverage = await listReviewCoverage();
    expect(
      coverage.institutions.find(({ id }) => id === institutionId),
    ).toMatchObject({
      expected: 1,
      downloaded: 4,
      inReview: 0,
      rejected: 1,
      published: 1,
    });
    expect(coverage.plans.find(({ id }) => id === planId)).toMatchObject({
      expected: 2,
      downloaded: 2,
      inReview: 0,
      rejected: 1,
      published: 1,
    });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
