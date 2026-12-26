import { randomUUID } from "node:crypto";
import {
  associatePlanCourse,
  listCurrentAnalysisEditions,
  listCurrentEditions,
  listEditionHistory,
  listOriginCatalogCoursesForStudyPlans,
  listPublicEditions,
  listReviewCoverage,
  publishReviewedCapture,
  reportOriginPlanCoverage,
  resolveCourse,
  verifyCoursesAccreditedForStudyPlans,
} from "@ea/catalog";
import { closeDb, getDb } from "@ea/db";
import { getFileStore } from "@ea/files";
import { type EntryKind, saveEntry } from "@ea/institutions";
import {
  AGH_CONNECTOR_ID,
  buildUrjcGuideUrl,
  extractCapture,
  getReviewDetail,
  recordCaptureReview,
  recordSyntheticCapture,
  registerSource,
  URJC_CONNECTOR_ID,
} from "@ea/sources";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { closeSql, sql } from "./helpers.ts";

vi.mock(
  import("../../packages/core/sources/src/connectors/urjc.ts"),
  async (load) => {
    const connector = await load();
    return {
      ...connector,
      buildUrjcGuideUrl: (
        input: Parameters<typeof connector.buildUrjcGuideUrl>[0],
      ) =>
        connector.buildUrjcGuideUrl({
          baseUrl: "https://portal.isolation.test",
          ...input,
        }),
    };
  },
);

const actor = "synthetic-isolation-reviewer";
const website = "https://www.isolation.test";
const year = "2026-27";
const previous = "2025-26";

beforeAll(async () => {
  expect((await getDb().execute("select current_user")).rows).toEqual([
    { current_user: "ea_app" },
  ]);
});

afterAll(async () => {
  await closeDb();
  await closeSql();
});

async function save(kind: EntryKind, values: object) {
  const result = await saveEntry(
    kind,
    null,
    {
      sourceUrl: website,
      sourceQuote: "Registro ficticio.",
      ...values,
    },
    actor,
  );
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

async function fixture() {
  const institutionId = await save("institution", {
    code: randomUUID(),
    name: "Universidad ficticia",
    website,
    country: "España",
  });
  const degreeId = await save("degree", {
    institutionId,
    name: "Grado ficticio",
    level: "Grado",
  });
  const code = `MAT-${randomUUID()}`;
  const title = "Materia ficticia";
  const { id: courseId } = await resolveCourse(
    { institutionId, code, title },
    actor,
  );
  async function plan(
    planCode: string,
    academicYear: string,
    yearOfStudy: number,
  ) {
    const studyPlanId = await save("studyPlan", {
      degreeId,
      code: planCode,
      validAcademicYear: academicYear,
      sourceUrl: `${website}/planes/${planCode}`,
      sourceQuote: `Plan ${planCode}. Curso ${academicYear.replace("-", "/")}.`,
    });
    await associatePlanCourse(
      { studyPlanId, courseId, yearOfStudy, character: planCode },
      actor,
    );
    return studyPlanId;
  }
  async function guide(
    planCode: string | null,
    academicYear: string,
    contents = "Temario ficticio",
  ) {
    const guideUrl = planCode
      ? buildUrjcGuideUrl({ academicYear, planCode, subjectCode: code })
      : `https://destination.example.test/${code}`;
    const source = await registerSource({
      institutionId,
      url: guideUrl,
      kind: "html",
      connector: planCode ? URJC_CONNECTOR_ID : AGH_CONNECTOR_ID,
    });
    const files = getFileStore();
    const { captureId } = await recordSyntheticCapture({
      sourceId: source.id,
      files,
      contentType: "text/html",
      env: {},
      bytes: Buffer.from(
        `<h1>${title}</h1><p>Code: ${code}</p><p>Credits: 6 ECTS</p><p id="contents">${contents}</p>`,
      ),
    });
    const { extraction } = await extractCapture({
      captureId,
      files,
      profile: {
        profileId: "synthetic-isolation",
        version: "1",
        format: "html",
        fields: {
          code: [{ labelPattern: /^Code$/ }],
          title: [{ selector: "h1" }],
          credits: [{ labelPattern: /^Credits$/ }],
          contents: [{ selector: "#contents" }],
        },
      },
    });
    const input = {
      captureId,
      extractionId: extraction.id,
      academicYear,
      periodNormalized: "desconocido",
    } as const;
    const capture = await getReviewDetail(captureId);
    if (!capture) throw new Error("Missing synthetic capture");
    return {
      publicFields: {
        code,
        academicYear,
        sourceUrl: guideUrl,
        capturedAt: capture.capturedAt,
      },
      input,
      publish: (studyPlanId?: string) =>
        publishReviewedCapture({ ...input, studyPlanId }, actor),
    };
  }
  return { institutionId, courseId, code, plan, guide };
}

it("isolates years and metadata, permits explicit reuse and keeps replaced editions only in their plans' history", async () => {
  const { institutionId, courseId, plan, guide } = await fixture();
  const prior = await plan("P-A", previous, 1);
  const a = await plan("P-A", year, 2);
  const b = await plan("P-B", year, 3);
  const c = await plan("P-C", year, 4);
  const earlier = await guide("P-A", previous);
  const { edition: older } = await earlier.publish(prior);
  const first = await guide("P-A", year);
  const { edition } = await first.publish(a);
  const scope = { institutionId, studyPlanIds: [prior, a, b] };
  expect(await listPublicEditions({ courseId })).toMatchObject([
    first.publicFields,
    earlier.publicFields,
  ]);
  expect(await listPublicEditions({ studyPlanId: a })).toMatchObject([
    first.publicFields,
  ]);
  expect(
    await listPublicEditions({ studyPlanId: prior, academicYear: year }),
  ).toEqual([]);
  expect(
    await listCurrentEditions({ studyPlanId: prior, academicYear: year }),
  ).toEqual([]);
  expect(await listPublicEditions({ studyPlanId: b })).toEqual([]);
  expect(await listPublicEditions({ institutionId, studyPlanId: b })).toEqual(
    [],
  );
  expect(await listEditionHistory({ courseId, studyPlanId: b })).toEqual([]);
  expect(
    await listCurrentAnalysisEditions({
      ...scope,
      studyPlanIds: [a],
      academicYear: previous,
    }),
  ).toEqual([]);
  expect(
    await verifyCoursesAccreditedForStudyPlans(institutionId, [b], [courseId]),
  ).toBe(false);
  expect(await listOriginCatalogCoursesForStudyPlans(scope)).toMatchObject([
    { editionId: edition.id, character: "P-A", yearOfStudy: 2 },
  ]);
  expect(
    await listOriginCatalogCoursesForStudyPlans({
      ...scope,
      academicYear: previous,
    }),
  ).toMatchObject([{ editionId: older.id, character: "P-A", yearOfStudy: 1 }]);

  const alias = await guide("P-B", year);
  expect(alias.input.extractionId).not.toBe(first.input.extractionId);
  expect(await alias.publish(b)).toEqual({ edition, changed: false });
  expect(await listPublicEditions({ studyPlanId: b })).toMatchObject([
    first.publicFields,
  ]);
  expect(await listCurrentAnalysisEditions(scope)).toMatchObject([
    { editionId: edition.id },
    { editionId: older.id },
  ]);
  expect(await listOriginCatalogCoursesForStudyPlans(scope)).toMatchObject([
    { editionId: edition.id, character: null, yearOfStudy: null },
  ]);
  const shared = await listReviewCoverage();
  expect(
    shared.institutions.find((row) => row.id === institutionId)?.published,
  ).toBe(2);
  for (const id of [prior, a, b]) {
    expect(shared.plans.find((row) => row.id === id)).toMatchObject({
      expected: 1,
      published: 1,
    });
  }
  expect(shared.plans.find((row) => row.id === c)?.published).toBe(0);

  const changed = await guide("P-C", year, "Temario nuevo");
  const { edition: successor } = await changed.publish(c);
  expect(successor.supersedesEditionId).toBe(edition.id);
  for (const studyPlanId of [a, b]) {
    expect(await listPublicEditions({ studyPlanId })).toEqual([]);
    expect(await listCurrentEditions({ studyPlanId })).toEqual([]);
    expect(await listEditionHistory({ studyPlanId })).toEqual([edition]);
  }
  expect(await listPublicEditions({ studyPlanId: c })).toMatchObject([
    changed.publicFields,
  ]);
  expect(await listPublicEditions({ studyPlanId: prior })).toMatchObject([
    earlier.publicFields,
  ]);
  expect(await listPublicEditions({ courseId })).toMatchObject([
    changed.publicFields,
    earlier.publicFields,
  ]);
  expect(await listEditionHistory({ studyPlanId: c })).toEqual([successor]);
  expect(
    await verifyCoursesAccreditedForStudyPlans(
      institutionId,
      [a, b],
      [courseId],
    ),
  ).toBe(false);
  expect(
    await verifyCoursesAccreditedForStudyPlans(institutionId, [c], [courseId]),
  ).toBe(true);
  expect(await listCurrentAnalysisEditions(scope)).toMatchObject([
    { editionId: older.id },
  ]);
  expect(await listCurrentAnalysisEditions({ institutionId })).toMatchObject([
    { editionId: successor.id },
    { editionId: older.id },
  ]);
  const replaced = await listReviewCoverage();
  expect(replaced.plans.find((row) => row.id === b)?.published).toBe(0);
  expect(replaced.plans.find((row) => row.id === c)?.published).toBe(1);
});

it("keeps an unlinked legacy origin visible institutionally and falls back only to a linked year", async () => {
  const { institutionId, courseId, code, plan, guide } = await fixture();
  const prior = await plan("P-A", previous, 1);
  const current = await plan("P-A", year, 2);
  const { edition } = await (await guide("P-A", previous)).publish(prior);
  const legacy = await guide("P-A", year);
  await recordCaptureReview({
    captureId: legacy.input.captureId,
    decision: "published",
    decidedBy: actor,
  });
  // Recreate a pre-0021 publication without fabricating a link in the new table.
  const legacyId = randomUUID();
  await sql().query(
    `insert into catalog.course_edition
      (id, course_id, academic_year, credits_value, credits_system, period_normalized,
       languages, extraction_id, field_fragment_refs, status, published_at, published_by)
     values ($1,$2,$3,6,'ECTS','desconocido','{}',$4,'{}','published',now(),$5)`,
    [legacyId, courseId, year, legacy.input.extractionId, actor],
  );
  expect(
    await listPublicEditions({ institutionId, academicYear: year }),
  ).toMatchObject([legacy.publicFields]);
  expect(await listCurrentEditions({ courseId })).toMatchObject([
    { id: legacyId },
    { id: edition.id },
  ]);
  expect(await listPublicEditions({ studyPlanId: current })).toEqual([]);
  expect(await listEditionHistory({ studyPlanId: prior })).toEqual([edition]);
  const scope = {
    institutionId,
    studyPlanIds: [current, prior],
    academicYear: year,
  };
  expect(await listCurrentAnalysisEditions(scope)).toEqual([]);
  expect(await listOriginCatalogCoursesForStudyPlans(scope)).toMatchObject([
    { editionId: edition.id, academicYear: previous, yearOfStudy: 1 },
  ]);
  const report = await reportOriginPlanCoverage({
    connectorId: URJC_CONNECTOR_ID,
    institutionId,
    studyPlanId: prior,
    planCode: "P-A",
    academicYear: year,
    expectedCount: 1,
    guides: [{ code, guideUrl: legacy.publicFields.sourceUrl }],
    incidents: [],
  });
  expect(report.rows).toMatchObject([
    {
      associated: true,
      publishedEditionId: legacyId,
      publicationMatchesGuide: true,
      selectableEditionId: edition.id,
      selectableAcademicYear: previous,
      issues: expect.arrayContaining([
        "plan_course_edition_missing",
        "selector_year_fallback",
      ]),
    },
  ]);
  expect(report.counts).toMatchObject({
    published: 1,
    selectableForYear: 0,
    selectableWithMatchingGuide: 0,
  });
  const coverage = await listReviewCoverage();
  expect(coverage.plans.find((row) => row.id === current)?.published).toBe(0);
  expect(coverage.plans.find((row) => row.id === prior)?.published).toBe(1);
  expect(
    coverage.institutions.find((row) => row.id === institutionId)?.published,
  ).toBe(2);
});

it("preserves generic membership and unscoped reads for destinations published without a plan", async () => {
  const { institutionId, courseId, guide, plan } = await fixture();
  const destination = await guide(null, year);
  const { edition } = await destination.publish();
  expect(await listCurrentEditions({ institutionId })).toEqual([edition]);
  const studyPlanId = await plan("P-D", year, 1);
  const scope = { institutionId, studyPlanIds: [studyPlanId] };
  expect(await listPublicEditions({ studyPlanId })).toMatchObject([
    destination.publicFields,
  ]);
  expect(await listCurrentAnalysisEditions(scope)).toMatchObject([
    { editionId: edition.id },
  ]);
  expect(await listOriginCatalogCoursesForStudyPlans(scope)).toMatchObject([
    { editionId: edition.id },
  ]);
  expect(
    await verifyCoursesAccreditedForStudyPlans(
      institutionId,
      [studyPlanId],
      [courseId],
    ),
  ).toBe(true);
  expect(
    (await listReviewCoverage()).plans.find((row) => row.id === studyPlanId)
      ?.published,
  ).toBe(1);
});
