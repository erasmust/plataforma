import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  associatePlanCourse,
  listPlanCourses,
  publishReviewedCapture,
  reportOriginPlanCoverage,
  resolveCourse,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import { getFileStore } from "@ea/files";
import { type EntryKind, saveEntry } from "@ea/institutions";
import {
  type ConnectorExtractionProfile,
  extractCapture,
  getReviewDetail,
  recordCaptureReview,
  recordSyntheticCapture,
  registerSource,
} from "@ea/sources";
import { afterAll, expect, it } from "vitest";
import { closeSql, sql } from "./helpers.ts";

const actor = "synthetic-origin-coverage";
const connectorId = "uam-sigma-html";
const urjcConnectorId = "urjc-guias-pdf";
const academicYear = "2026-27";
const suffix = randomUUID();
const baseUrl = `https://coverage.example.test/${suffix}`;
const profile: ConnectorExtractionProfile = {
  profileId: "synthetic-coverage",
  version: "1",
  format: "html",
  fields: {
    code: [{ labelPattern: /^Code$/ }],
    title: [{ selector: "h1" }],
    credits: [{ labelPattern: /^Credits$/ }],
    contents: [{ selector: "#contents" }],
  },
};

async function save(kind: EntryKind, values: object) {
  const result = await saveEntry(
    kind,
    null,
    {
      ...values,
      sourceUrl: baseUrl,
      sourceQuote: "Registro académico ficticio.",
    },
    actor,
  );
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

async function saveInstitution(name: string) {
  return save("institution", {
    name,
    code: randomUUID(),
    country: "España",
    website: baseUrl,
  });
}

async function captureGuide(
  institutionId: string,
  plan: string,
  code: string,
  options: {
    connector?: string;
    extractedCode?: string;
    skipExtraction?: boolean;
    contents?: string;
    editorialNote?: string;
  } = {},
) {
  const guideUrl = `${baseUrl}/${plan}/${code}`;
  const source = await registerSource({
    institutionId,
    url: guideUrl,
    kind: "html",
    connector: options.connector ?? connectorId,
  });
  const bytes = Buffer.from(
    `<h1>Guía ficticia ${code}</h1><p>Code: ${options.extractedCode ?? code}</p>` +
      `<p>Credits: 6 ECTS</p><p id="contents">${options.contents ?? "Temario académico ficticio"}</p>` +
      (options.editorialNote ? `<p>${options.editorialNote}</p>` : ""),
  );
  const files = getFileStore();
  const { captureId } = await recordSyntheticCapture({
    sourceId: source.id,
    bytes,
    contentType: "text/html",
    files,
    env: {},
  });
  const extractionId = options.skipExtraction
    ? null
    : (await extractCapture({ captureId, profile, files })).extraction.id;
  return { code, guideUrl, captureId, extractionId };
}

async function publish(
  guide: Awaited<ReturnType<typeof captureGuide>>,
  studyPlanId?: string,
  year = academicYear,
) {
  if (!guide.extractionId) throw new Error("fixture extraction missing");
  return publishReviewedCapture(
    {
      captureId: guide.captureId,
      extractionId: guide.extractionId,
      academicYear: year,
      periodNormalized: "desconocido",
      studyPlanId,
    },
    actor,
  );
}

afterAll(async () => {
  await closeDb();
  await closeSql();
});

it("rolls back plan links for different provenance and reuses an equivalent guide", async () => {
  const institutionId = await saveInstitution(
    "Institución ficticia con guía compartida",
  );
  const foreignId = await saveInstitution(
    "Institución ficticia fuera del ámbito",
  );
  const createPlan = async (issuer: string, code: string) => {
    const degreeId = await save("degree", {
      institutionId: issuer,
      name: `Titulación ficticia ${code}`,
      level: "Grado",
    });
    return save("studyPlan", { degreeId, code, validFrom: "2026-09-01" });
  };
  const planA = await createPlan(institutionId, "SHARED-A");
  const planB = await createPlan(institutionId, "SHARED-B");
  const planC = await createPlan(institutionId, "SHARED-C");
  const foreignPlan = await createPlan(foreignId, "SHARED-FUERA");
  const first = await captureGuide(institutionId, "SHARED-A", "REUSE");
  const alias = await captureGuide(institutionId, "SHARED-B", "REUSE");
  if (!alias.extractionId) throw new Error("fixture extraction missing");
  const { edition } = await publish(first);
  const originalMembership = await associatePlanCourse(
    { studyPlanId: planA, courseId: edition.courseId, yearOfStudy: 2 },
    actor,
  );
  const publication = {
    captureId: alias.captureId,
    extractionId: alias.extractionId,
    academicYear,
    periodNormalized: "desconocido",
  } as const;
  await expect(
    publishReviewedCapture(
      { ...publication, studyPlanIds: [planA, planB, foreignPlan] },
      actor,
    ),
  ).rejects.toMatchObject({ reason: "plan_issuer_mismatch" });
  expect(await listPlanCourses(planB)).toEqual([]);
  expect(await listPlanCourses(foreignPlan)).toEqual([]);

  const different = await captureGuide(institutionId, "SHARED-B-ALT", "REUSE", {
    editorialNote: "Nota editorial ficticia fuera del temario.",
  });
  if (!different.extractionId) throw new Error("fixture extraction missing");
  const differentBefore = await getReviewDetail(different.captureId);
  expect(differentBefore?.extraction?.extractedFields).toEqual(
    (await getReviewDetail(first.captureId))?.extraction?.extractedFields,
  );

  const provenanceConflict = {
    name: "CatalogError",
    reason: "edition_provenance_conflict",
  };
  await expect(
    publishReviewedCapture(
      {
        ...publication,
        captureId: different.captureId,
        extractionId: different.extractionId,
        studyPlanIds: [planB, planC],
      },
      actor,
    ),
  ).rejects.toMatchObject(provenanceConflict);
  await expect(publish(different, planB)).rejects.toMatchObject(
    provenanceConflict,
  );
  expect((await getReviewDetail(different.captureId))?.reviews).toEqual(
    differentBefore?.reviews,
  );
  expect(await listPlanCourses(planB)).toEqual([]);
  expect(await listPlanCourses(planC)).toEqual([]);
  const rolledBackEvents = await sql().query(
    `select action from audit.event
     where (action = 'source.capture_reviewed' and subject_id = $1)
        or (action = 'catalog.plan_course_associated' and metadata->>'captureId' = $1)`,
    [different.captureId],
  );
  expect(rolledBackEvents.rows).toEqual([]);
  const { rows } = await reportOriginPlanCoverage({
    connectorId,
    academicYear,
    institutionId,
    studyPlanId: planB,
    planCode: "SHARED-B",
    expectedCount: 1,
    guides: [different],
    incidents: [],
  });
  expect(rows[0]).toMatchObject({
    associated: false,
    inReviewQueue: true,
    publicationMatchesGuide: false,
    publishedEditionId: edition.id,
    issues: ["published_edition_origin_mismatch", "plan_course_missing"],
  });

  const bothPlans = { ...publication, studyPlanIds: [planB, planA] };
  await expect(publishReviewedCapture(bothPlans, actor)).resolves.toEqual({
    edition,
    changed: false,
  });
  // An existing link is not proof that a different capture backs this edition.
  await expect(publish(different, planB)).rejects.toMatchObject(
    provenanceConflict,
  );
  await expect(publish(different)).rejects.toMatchObject(provenanceConflict);
  expect((await getReviewDetail(different.captureId))?.reviews).toEqual(
    differentBefore?.reviews,
  );
  const afterLink = await reportOriginPlanCoverage({
    connectorId,
    academicYear,
    institutionId,
    studyPlanId: planB,
    planCode: "SHARED-B",
    expectedCount: 1,
    guides: [different],
    incidents: [],
  });
  expect(afterLink.rows[0]).toMatchObject({
    associated: true,
    inReviewQueue: true,
    publicationMatchesGuide: false,
    issues: ["published_edition_origin_mismatch"],
  });
  expect(await listPlanCourses(planA)).toEqual([
    {
      association: originalMembership,
      course: expect.objectContaining({ id: edition.courseId }),
    },
  ]);
  expect(await listPlanCourses(planB)).toEqual([
    {
      association: expect.objectContaining({
        studyPlanId: planB,
        courseId: edition.courseId,
      }),
      course: expect.objectContaining({ id: edition.courseId }),
    },
  ]);
  const persisted = await sql().query(
    `select id, extraction_id, field_fragment_refs from catalog.course_edition where course_id = $1`,
    [edition.courseId],
  );
  expect(persisted.rows).toEqual([
    {
      id: edition.id,
      extraction_id: first.extractionId,
      field_fragment_refs: edition.fieldFragmentRefs,
    },
  ]);
  const events = await sql().query(
    `select metadata->>'studyPlanId' as plan from audit.event
     where action = 'catalog.plan_course_associated' and metadata->>'courseId' = $1`,
    [edition.courseId],
  );
  expect(events.rows.map(({ plan }) => plan).sort()).toEqual(
    [planA, planB].sort(),
  );

  const updated = await captureGuide(institutionId, "SHARED-C", "REUSE", {
    contents: "Temario académico ficticio actualizado",
  });
  await expect(publish(updated, planC)).resolves.toMatchObject({
    changed: true,
    edition: {
      supersedesEditionId: edition.id,
      extractionId: updated.extractionId,
    },
  });
  expect(await listPlanCourses(planC)).toEqual([
    expect.objectContaining({
      association: expect.objectContaining({
        studyPlanId: planC,
        courseId: edition.courseId,
      }),
    }),
  ]);
});

it("reconciles persisted guide stages and keeps shared publication, plan membership and academic year separate", async () => {
  const institutionId = await saveInstitution(
    "Universidad de cobertura ficticia",
  );
  const foreignId = await saveInstitution("Universidad ajena ficticia");
  const degreeId = await save("degree", {
    institutionId,
    name: "Titulación ficticia",
    level: "Grado",
  });
  const planA = await save("studyPlan", {
    degreeId,
    code: "A",
    validFrom: "2026-09-01",
  });
  const planB = await save("studyPlan", {
    degreeId,
    code: "B",
    validFrom: "2026-09-01",
  });
  const planC = await save("studyPlan", {
    degreeId,
    code: "C",
    validFrom: "2026-09-01",
  });

  const shared = await captureGuide(institutionId, "A", "SHARED");
  const alias = await captureGuide(institutionId, "B", "SHARED");
  const variant = await captureGuide(institutionId, "C", "SHARED", {
    contents: "Temario diferente",
  });
  const sharedEdition = (await publish(shared, planA)).edition;
  for (const studyPlanId of [planB, planC]) {
    await associatePlanCourse(
      { studyPlanId, courseId: sharedEdition.courseId },
      actor,
    );
  }
  const unlinked = await captureGuide(institutionId, "A", "UNLINKED");
  await publish(unlinked);
  const older = await captureGuide(institutionId, "A", "OLDER");
  await publish(older, planA, "2025-26");
  const downloaded = await captureGuide(institutionId, "A", "DOWNLOADED", {
    skipExtraction: true,
  });
  const pending = await captureGuide(institutionId, "A", "PENDING");
  const wrongCode = await captureGuide(institutionId, "A", "WRONG", {
    extractedCode: "OTHER",
  });
  const rejected = await captureGuide(institutionId, "A", "REJECTED");
  await recordCaptureReview({
    captureId: rejected.captureId,
    decision: "rejected",
    decidedBy: actor,
  });
  const reviewedWithoutEdition = await captureGuide(
    institutionId,
    "A",
    "REVIEWED",
  );
  await recordCaptureReview({
    captureId: reviewedWithoutEdition.captureId,
    decision: "published",
    decidedBy: actor,
  });
  const absent = { code: "ABSENT", guideUrl: `${baseUrl}/A/ABSENT` };
  const unavailable = {
    code: "UNAVAILABLE-SOURCE",
    guideUrl: `${baseUrl}/A/UNAVAILABLE-SOURCE`,
  };
  const unavailableSource = await registerSource({
    institutionId,
    url: unavailable.guideUrl,
    kind: "html",
    connector: connectorId,
  });
  await sql().query(
    "insert into sources.capture (source_id, source_url, status, http_status) values ($1, $2, 'unavailable', 404)",
    [unavailableSource.id, unavailable.guideUrl],
  );
  await sql().query(
    "insert into sources.fetch_attempt (source_id, target_url, host, outcome, duration_ms) values ($1, $2, 'coverage.example.test', 'unavailable', 1)",
    [unavailableSource.id, unavailable.guideUrl],
  );
  const foreign = await captureGuide(foreignId, "A", "FOREIGN", {
    connector: urjcConnectorId,
  });
  await publish(foreign);
  const extra = await resolveCourse(
    { institutionId, code: "EXTRA", title: "Materia adicional" },
    actor,
  );
  await associatePlanCourse({ studyPlanId: planA, courseId: extra.id }, actor);

  const guides = [
    shared,
    unlinked,
    older,
    downloaded,
    pending,
    wrongCode,
    rejected,
    reviewedWithoutEdition,
    absent,
    unavailable,
    foreign,
  ];
  const incidents = [
    { code: "UNAVAILABLE", reason: "Guía ficticia pendiente en el listado" },
  ];
  const input = {
    connectorId,
    academicYear,
    institutionId,
    planCode: "A",
    studyPlanId: planA,
    expectedCount: 13,
    guides,
    incidents,
  };
  const report = await reportOriginPlanCoverage(input);
  expect(report.officialCountDelta).toBe(1);
  expect(report.counts).toEqual({
    discovered: 11,
    captured: 8,
    extracted: 7,
    extractedCodeMatches: 6,
    inReviewQueue: 3,
    published: 2,
    associated: 2,
    selectableForYear: 1,
    selectableWithMatchingGuide: 1,
  });
  const byCode = new Map(report.rows.map((row) => [row.code, row]));
  expect(byCode.get("SHARED")).toMatchObject({
    captureId: shared.captureId,
    reviewDecision: "published",
    hasCitableAcademicContent: true,
    selectableEditionId: sharedEdition.id,
    issues: [],
  });
  expect(byCode.get("UNLINKED")).toMatchObject({
    publicationMatchesGuide: true,
    selectableEditionId: null,
    issues: ["plan_course_missing"],
  });
  expect(byCode.get("OLDER")).toMatchObject({
    publicationMatchesGuide: false,
    selectableAcademicYear: "2025-26",
    issues: [
      "review_published_without_matching_edition",
      "selector_year_fallback",
    ],
  });
  expect(byCode.get("DOWNLOADED")).toMatchObject({
    captured: true,
    extracted: false,
    inReviewQueue: true,
  });
  expect(byCode.get("PENDING")).toMatchObject({
    extracted: true,
    inReviewQueue: true,
    publicationMatchesGuide: false,
  });
  expect(byCode.get("WRONG")?.issues).toContain("extracted_code_mismatch");
  expect(byCode.get("REJECTED")).toMatchObject({
    inReviewQueue: false,
    reviewDecision: "rejected",
  });
  expect(byCode.get("REVIEWED")?.issues).toContain(
    "review_published_without_matching_edition",
  );
  expect(byCode.get("ABSENT")?.issues).toContain("source_missing");
  expect(byCode.get("UNAVAILABLE-SOURCE")).toMatchObject({
    lastAttempt: "unavailable",
    captureStatus: "unavailable",
    captured: false,
  });
  expect(byCode.get("UNAVAILABLE")?.issues).toContain("guide_not_discovered");
  expect(byCode.get("FOREIGN")).toMatchObject({
    courseId: null,
    publishedEditionId: null,
  });
  expect(byCode.get("FOREIGN")?.issues).toContain("source_identity_mismatch");
  expect(report.associatedOutsideInventory).toEqual([
    { code: "EXTRA", courseId: extra.id, issuerMatches: true },
  ]);

  const reportB = await reportOriginPlanCoverage({
    ...input,
    planCode: "B",
    studyPlanId: planB,
    expectedCount: null,
    guides: [alias],
    incidents: [],
  });
  expect(reportB.officialCountDelta).toBeNull();
  expect(reportB.rows[0]).toMatchObject({
    inReviewQueue: true,
    publicationMatchesGuide: true,
    selectableEditionId: sharedEdition.id,
  });
  const reportC = await reportOriginPlanCoverage({
    ...input,
    planCode: "C",
    studyPlanId: planC,
    expectedCount: 1,
    guides: [variant],
    incidents: [],
  });
  expect(reportC.rows[0]).toMatchObject({
    publicationMatchesGuide: false,
    associated: true,
    issues: ["published_edition_origin_mismatch"],
  });
  await expect(
    reportOriginPlanCoverage({ ...input, institutionId: foreignId }),
  ).rejects.toThrow("coverage_plan_identity_mismatch");
  const uncurated = await reportOriginPlanCoverage({
    ...input,
    studyPlanId: null,
  });
  expect(uncurated.counts).toMatchObject({
    captured: 8,
    published: 2,
    associated: 0,
    selectableForYear: 0,
  });

  const urjcInput = {
    connectorId: urjcConnectorId,
    institutionId: foreignId,
    studyPlanId: null,
    academicYear,
    planCode: "URJC-TEST",
    expectedCount: 1,
    guides: [foreign],
    incidents: [],
  };
  const urjcReport = await reportOriginPlanCoverage(urjcInput);
  expect(urjcReport.counts).toMatchObject({
    discovered: 1,
    extractedCodeMatches: 1,
    published: 1,
    associated: 0,
    selectableForYear: 0,
  });

  const directory = await mkdtemp(join(tmpdir(), "origin-plan-coverage-"));
  try {
    const manifestPath = join(directory, "manifest.json");
    const bindingsPath = join(directory, "bindings.json");
    const legacyIncident = {
      code: "PLAN",
      reason: "identificador o título de asignatura no interpretable",
      evidence: { url: baseUrl, quote: "Listado ficticio" },
    };
    const urjcEvidence = { url: baseUrl, quote: "Listado ficticio" };
    const urjcPlan = {
      ...urjcInput,
      centerCode: null,
      listingUrl: baseUrl,
      evidence: urjcEvidence,
    };
    const itinerary = {
      ...urjcPlan,
      relation: "official_itinerary",
      variantLabel: "GRADO EN CIENCIA FICTICIA",
    };
    const variantEvidence = {
      url: baseUrl,
      quote: "GRADO EN CIENCIA FICTICIA (INGLÉS)",
    };
    const scope = {
      connectorId,
      academicYear,
      centerCode: "TEST",
      planCode: "A",
      listingUrl: baseUrl,
    };
    await writeFile(
      manifestPath,
      JSON.stringify({
        version: 1,
        plans: [
          {
            ...input,
            ...scope,
            evidence: { url: baseUrl, quote: "Listado ficticio" },
          },
          itinerary,
          {
            ...urjcPlan,
            planCode: "URJC-LEGACY",
            incidents: [legacyIncident],
          },
          {
            ...urjcPlan,
            planCode: "URJC-VARIANT",
            evidence: variantEvidence,
            relation: "portal_variant",
            variantLabel: variantEvidence.quote,
          },
        ],
      }),
    );
    await writeFile(
      bindingsPath,
      JSON.stringify({
        institutions: {
          [connectorId]: institutionId,
          [urjcConnectorId]: foreignId,
        },
        plans: [{ ...scope, studyPlanId: planA }],
      }),
    );
    const { stdout } = await promisify(execFile)(process.execPath, [
      "--experimental-transform-types",
      "scripts/origin-plan-coverage.ts",
      manifestPath,
      bindingsPath,
    ]);
    const unknown = (quote: string) => ({
      method: "unknown",
      evidence: { url: baseUrl, quote },
      variantLabel: null,
    });
    expect(JSON.parse(stdout)).toEqual({
      version: 1,
      // A selector hypothesis or an undetermined plan never counts as accredited.
      provenance: {
        official_itinerary: { plans: 1, boundToStudyPlan: 0 },
        portal_variant: { plans: 1, boundToStudyPlan: 0 },
        unknown: { plans: 2, boundToStudyPlan: 1 },
      },
      plans: [
        {
          centerCode: "TEST",
          listingUrl: baseUrl,
          provenance: unknown("Listado ficticio"),
          ...report,
        },
        {
          centerCode: null,
          listingUrl: baseUrl,
          provenance: {
            method: "official_itinerary",
            evidence: urjcEvidence,
            variantLabel: itinerary.variantLabel,
          },
          ...urjcReport,
          incidents: [],
        },
        {
          centerCode: null,
          listingUrl: baseUrl,
          provenance: unknown("Listado ficticio"),
          ...urjcReport,
          planCode: "URJC-LEGACY",
          incidents: [{ code: null, reason: legacyIncident.reason }],
        },
        {
          centerCode: null,
          listingUrl: baseUrl,
          provenance: {
            method: "portal_variant",
            evidence: variantEvidence,
            variantLabel: variantEvidence.quote,
          },
          ...urjcReport,
          planCode: "URJC-VARIANT",
          incidents: [],
        },
      ],
    });
    expect(stdout).not.toContain("Temario académico ficticio");
    expect(stdout).not.toContain("captures/");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
