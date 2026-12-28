import { randomUUID } from "node:crypto";
import {
  associatePlanCourse,
  createCourseDraft,
  type FieldFragmentRefs,
  getPublicationOutcome,
  publishCourseEdition,
  publishReviewedCapture,
  resolveCourse,
} from "@ea/catalog";
import { closeDb, getDb } from "@ea/db";
import { getFileStore } from "@ea/files";
import { type EntryKind, saveEntry } from "@ea/institutions";
import * as sources from "@ea/sources";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { closeSql, sql } from "./helpers.ts";

// recordSyntheticCapture only accepts .test. Keep the connector grammar,
// including the server's round trip, and change only its default portal.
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
          baseUrl: "https://portal.origin.test",
          ...input,
        }),
    };
  },
);

const academicYear = "2026-27";
const website = "https://www.origin.test";
const reviewer = "synthetic-publication-reviewer";
const curator = "synthetic-publication-curator";

beforeAll(async () => {
  const role = await getDb().execute("select current_user, session_user");
  expect(role.rows).toEqual([
    { current_user: "ea_app", session_user: "ea_app" },
  ]);
});

afterAll(async () => {
  await closeDb();
  await closeSql();
});

async function save(
  kind: EntryKind,
  values: object,
  previousId: string | null = null,
) {
  const result = await saveEntry(
    kind,
    previousId,
    {
      sourceUrl: website,
      sourceQuote: "Registro ficticio.",
      ...values,
    },
    curator,
    // Only study plans are edited here, and their versions need no marker.
    { expectedRevision: undefined },
  );
  if (!result.ok) throw new Error(`${kind}: ${result.error}`);
  return result.id;
}

async function registerDegree() {
  const institutionId = await save("institution", {
    code: randomUUID(),
    name: "Universidad ficticia",
    country: "España",
    website,
  });
  const degreeId = await save("degree", {
    institutionId,
    name: "Grado ficticio",
    level: "Grado",
  });
  return { institutionId, degreeId };
}

async function fixture(
  options: {
    destination?: boolean;
    otherSubject?: boolean;
    duplicateYear?: boolean;
    subjectCode?: string;
  } = {},
) {
  const { institutionId, degreeId } = await registerDegree();
  const code = options.subjectCode ?? `MAT-${randomUUID()}`;
  function plan(
    planCode: string,
    values: object = {},
    previousId: string | null = null,
  ) {
    return save(
      "studyPlan",
      {
        degreeId,
        code: planCode,
        validAcademicYear: academicYear,
        sourceUrl: `${website}/planes/${planCode}`,
        sourceQuote: `Plan ${planCode}. Curso 2026/27.${planCode === "P-A" ? "" : ` Asignatura ${code}.`}`,
        ...values,
      },
      previousId,
    );
  }
  async function capture(planCode: string) {
    const url = options.destination
      ? `https://destination.example.test/${code}`
      : sources.buildUrjcGuideUrl({
          academicYear,
          planCode,
          subjectCode: options.otherSubject ? `${code}-X` : code,
        }) + (options.duplicateYear ? "&txtCursoAcademico=2026-27" : "");
    const source = await sources.registerSource({
      institutionId,
      url,
      kind: "html",
      connector: options.destination
        ? sources.AGH_CONNECTOR_ID
        : sources.URJC_CONNECTOR_ID,
    });
    const files = getFileStore();
    const { captureId } = await sources.recordSyntheticCapture({
      sourceId: source.id,
      files,
      contentType: "text/html",
      env: {},
      bytes: Buffer.from(
        `<h1>Materia ficticia</h1><p>Code: ${code}</p><p>Credits: 6 ECTS</p><p id="contents">Temario ficticio</p>`,
      ),
    });
    const { extraction } = await sources.extractCapture({
      captureId,
      files,
      profile: {
        profileId: "synthetic-publication",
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
    return {
      captureId,
      extractionId: extraction.id,
      academicYear,
      periodNormalized: "desconocido",
    } as const;
  }
  const input = await capture("P-A");
  return { institutionId, code, input, plan, capture };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
type Publication = Parameters<typeof publishReviewedCapture>[0];

// Read-only inspection includes pre-existing metadata, drafts and successes.
// A rollback alone would hide a premature call to recordCaptureReview.
async function snapshot({ institutionId, input }: Fixture) {
  const reviews = (await sources.getReviewDetail(input.captureId))?.reviews;
  if (!reviews) throw new Error("Missing capture review history");
  const result = await sql().query(
    `select
       (select jsonb_agg(c order by id) from catalog.course c where institution_id = $1) courses,
       (select jsonb_agg(e order by e.id) from catalog.course_edition e
          join catalog.course c on c.id = e.course_id where c.institution_id = $1) editions,
       (select jsonb_agg(p order by p.study_plan_id) from catalog.plan_course p
          join catalog.course c on c.id = p.course_id where c.institution_id = $1) memberships,
       (select jsonb_agg(l order by l.study_plan_id, l.edition_id) from catalog.plan_course_edition l
          join catalog.course c on c.id = l.course_id where c.institution_id = $1) links,
       (select jsonb_agg(a order by id) from audit.event a where actor_user_id = $2) events`,
    [institutionId, reviewer],
  );
  return { reviews, catalog: result.rows[0] };
}

async function rejectBatch(
  f: Fixture,
  selection: Partial<Publication>,
  reason: string,
  detail?: string,
) {
  const before = await snapshot(f);
  expect(before.reviews.filter((row) => row.decision !== "in_review")).toEqual(
    [],
  );
  const review = vi.spyOn(sources, "recordCaptureReview");
  try {
    await expect(
      publishReviewedCapture({ ...f.input, ...selection }, reviewer),
    ).rejects.toMatchObject({
      name: "CatalogError",
      reason,
      detail,
    });
    expect(review).not.toHaveBeenCalled();
    expect(await snapshot(f)).toEqual(before);
  } finally {
    review.mockRestore();
  }
}

it("requires the server's origin plan even with a custom profile and an existing membership", async () => {
  const f = await fixture();
  expect((await snapshot(f)).reviews).toEqual([]);
  await rejectBatch(f, {}, "plan_course_conflict", "plan_missing");
  const a = await f.plan("P-A");
  const course = await resolveCourse(
    { institutionId: f.institutionId, code: f.code, title: "Materia ficticia" },
    curator,
  );
  await associatePlanCourse(
    { studyPlanId: a, courseId: course.id, yearOfStudy: 2 },
    curator,
  );
  await rejectBatch(
    f,
    { studyPlanIds: [] },
    "plan_course_conflict",
    "plan_missing",
  );
  const forged = { ...f.input, connector: sources.AGH_CONNECTOR_ID };
  const before = await snapshot(f);
  await expect(publishReviewedCapture(forged, reviewer)).rejects.toMatchObject({
    name: "ZodError",
  });
  expect(await snapshot(f)).toEqual(before);
  const review = vi.spyOn(sources, "recordCaptureReview");
  try {
    await expect(
      publishReviewedCapture({ ...f.input, studyPlanId: a }, reviewer),
    ).resolves.toMatchObject({ changed: true });
    expect(review).toHaveBeenCalledOnce();
  } finally {
    review.mockRestore();
  }
});

it("requires a literal centre for a known school and permits correction before review", async () => {
  const f = await fixture();
  const centreId = await save("centre", {
    institutionId: f.institutionId,
    name: "Escuela de Ejemplo",
  });
  const degreeId = await save("degree", {
    institutionId: f.institutionId,
    centreId,
    name: "Grado de Ejemplo",
    level: "Grado",
  });
  const incomplete = await f.plan("P-A", { degreeId });
  await expect(
    publishReviewedCapture({ ...f.input, studyPlanId: incomplete }, reviewer),
  ).rejects.toMatchObject({
    reason: "plan_course_conflict",
    detail: "plan_quote",
  });
  const corrected = await f.plan(
    "P-A",
    {
      degreeId,
      sourceQuote: "Plan P-A. Centro: Escuela de Ejemplo. Curso 2026/27.",
    },
    incomplete,
  );
  const { edition } = await publishReviewedCapture(
    { ...f.input, studyPlanId: corrected },
    reviewer,
  );
  expect((await snapshot(f)).catalog.links).toEqual([
    expect.objectContaining({
      study_plan_id: corrected,
      edition_id: edition.id,
    }),
  ]);
});

it("rejects foreign, missing and superseded plan versions even alongside two proven plans", async () => {
  const f = await fixture();
  await sources.recordCaptureReview({
    captureId: f.input.captureId,
    decision: "in_review",
    decidedBy: reviewer,
  });
  expect((await snapshot(f)).reviews.map((row) => row.decision)).toEqual([
    "in_review",
  ]);
  const a = await f.plan("P-A");
  const b = await f.plan("P-B");
  const foreign = await f.plan("P-C", {
    degreeId: (await registerDegree()).degreeId,
  });
  const old = await f.plan("P-D");
  await f.plan("P-D", {}, old);
  for (const [invalid, detail] of [
    [foreign, "plan_institution"],
    [randomUUID(), "plan_unavailable"],
    [old, "plan_unavailable"],
  ]) {
    await rejectBatch(
      f,
      { studyPlanIds: [a, invalid as string, b] },
      "plan_issuer_mismatch",
      detail,
    );
  }
  await rejectBatch(
    f,
    { studyPlanIds: [b] },
    "plan_course_conflict",
    "plan_code",
  );
  const duplicate = await f.plan("P-A");
  await rejectBatch(
    f,
    { studyPlanIds: [a, duplicate] },
    "plan_course_conflict",
    "plan_repeated",
  );
});

it("rejects an invalid additional citation or URL without consuming the review", async () => {
  const f = await fixture();
  const a = await f.plan("P-A");
  for (const sourceQuote of [
    "Plan P-B. Curso 2026/27.",
    `Plan P-B. Curso 2026/27. Asignatura ${f.code}-X.`,
    `Plan P-B. Curso 2026/27. Asignatura ${f.code}. Materia OTRA.`,
  ]) {
    const b = await f.plan("P-B", { sourceQuote });
    await rejectBatch(
      f,
      { studyPlanIds: [a, b] },
      "plan_course_conflict",
      "plan_quote",
    );
  }
  const impostor = await f.plan("P-B", {
    sourceUrl: "https://origin.test.foreign.test/planes/b",
  });
  await rejectBatch(
    f,
    { studyPlanIds: [a, impostor] },
    "plan_issuer_mismatch",
    "plan_source",
  );
  for (const unproven of [
    sources.buildUrjcGuideUrl({
      academicYear,
      planCode: "P-A",
      subjectCode: f.code,
    }),
    // A repeated parameter is ambiguous even when both values agree.
    `${website}/planes/P-B?version=1&version=1`,
  ]) {
    const b = await f.plan("P-B", { sourceUrl: unproven });
    await rejectBatch(
      f,
      { studyPlanIds: [a, b] },
      "plan_course_conflict",
      "plan_source_scope",
    );
  }
});

it("rejects exclusions disguised as teaching mode without closing the capture", async () => {
  const f = await fixture({ subjectCode: "MAT-01" });
  await sources.recordCaptureReview({
    captureId: f.input.captureId,
    decision: "in_review",
    decidedBy: reviewer,
  });
  expect((await snapshot(f)).reviews.map((row) => row.decision)).toEqual([
    "in_review",
  ]);
  const primary = await f.plan("P-A");
  for (const exclusion of ["Sin", "Excepto"]) {
    const additional = await f.plan("P-B", {
      sourceQuote: `Plan P-B. Curso 2026/27. Tipo de enseñanza: ${exclusion} asignatura ${f.code}.`,
    });
    await rejectBatch(
      f,
      { studyPlanIds: [primary, additional] },
      "plan_course_conflict",
      "plan_quote",
    );
  }

  const additional = await f.plan("P-B", {
    sourceQuote: `Plan P-B. Tipo de enseñanza: Presencial Curso Académico: 2026/27. Asignatura ${f.code}.`,
  });
  const review = vi.spyOn(sources, "recordCaptureReview");
  try {
    const { edition, changed } = await publishReviewedCapture(
      { ...f.input, studyPlanIds: [primary, additional] },
      reviewer,
    );
    expect(changed).toBe(true);
    expect(review).toHaveBeenCalledOnce();
    const after = await snapshot(f);
    expect(after.reviews.map((row) => row.decision)).toEqual([
      "published",
      "in_review",
    ]);
    expect(after.catalog.links).toEqual(
      [primary, additional]
        .sort()
        .map((study_plan_id) =>
          expect.objectContaining({ study_plan_id, edition_id: edition.id }),
        ),
    );
    expect(after.catalog.events).toEqual(
      expect.arrayContaining(
        [primary, additional].map((studyPlanId) =>
          expect.objectContaining({
            action: "catalog.plan_course_edition_associated",
            subject_id: edition.id,
            metadata: expect.objectContaining({ studyPlanId }),
          }),
        ),
      ),
    );
  } finally {
    review.mockRestore();
  }
});

it("distinguishes degree ordinal, expired validity, partial dates and the literal academic year", async () => {
  const f = await fixture();
  const a = await f.plan("P-A");
  const dates = {
    validAcademicYear: null,
    validFrom: "2026-01-01",
    validUntil: "2027-12-31",
  };
  for (const evidence of [
    {
      validAcademicYear: "2025-26",
      sourceQuote: `Plan P-B. Curso 2025/26. Asignatura ${f.code}.`,
    },
    { ...dates, validFrom: "2024-01-01", validUntil: "2025-12-31" },
    { ...dates, validFrom: "2026-01-02" },
    { ...dates, validUntil: "2027-12-30" },
    { ...dates, sourceQuote: `Plan P-B. Curso 2º. Asignatura ${f.code}.` },
    { ...dates, sourceQuote: `Plan P-B. Curso 2025/26. Asignatura ${f.code}.` },
  ]) {
    const b = await f.plan("P-B", evidence);
    await rejectBatch(
      f,
      { studyPlanIds: [a, b] },
      "plan_course_conflict",
      "sourceQuote" in evidence &&
        !("validAcademicYear" in evidence && evidence.validAcademicYear)
        ? "plan_quote"
        : "plan_validity",
    );
  }
  const b = await f.plan("P-B", dates);
  await expect(
    publishReviewedCapture({ ...f.input, studyPlanIds: [a, b] }, reviewer),
  ).resolves.toMatchObject({ changed: true });
});

it("checks subject and academic year against the unambiguous guide URL", async () => {
  for (const options of [{ otherSubject: true }, { duplicateYear: true }, {}]) {
    const f = await fixture(options);
    const studyPlanId = await f.plan("P-A");
    await rejectBatch(
      f,
      {
        studyPlanId,
        academicYear:
          options.otherSubject || options.duplicateYear
            ? academicYear
            : "2025-26",
      },
      "extraction_invalid",
      options.otherSubject || options.duplicateYear ? undefined : "guide_year",
    );
  }
});

it("commits exactly one simultaneous submission, both links and their audit records", async () => {
  const f = await fixture();
  const a = await f.plan("P-A");
  const b = await f.plan("P-B");
  const submit = () =>
    publishReviewedCapture({ ...f.input, studyPlanIds: [b, a] }, reviewer);
  const results = await Promise.allSettled([submit(), submit()]);
  const wins = results.filter((r) => r.status === "fulfilled");
  expect(wins).toHaveLength(1);
  expect(results.find((r) => r.status === "rejected")?.reason).toBeInstanceOf(
    sources.CaptureReviewConflictError,
  );
  const edition = wins[0]?.value.edition;
  if (!edition) throw new Error("Missing edition");
  const state = await snapshot(f);
  expect(state.catalog.editions).toHaveLength(1);
  expect(state.catalog.memberships).toHaveLength(2);
  expect(state.reviews.filter((r) => r.decision === "published")).toHaveLength(
    1,
  );
  expect(state.catalog.links).toEqual(
    [a, b].sort().map((study_plan_id) => ({
      study_plan_id,
      course_id: edition.courseId,
      academic_year: academicYear,
      extraction_id: f.input.extractionId,
      edition_id: edition.id,
    })),
  );
  const events = await sql().query(
    `select subject_id, metadata from audit.event where subject_id = $1
       and action = 'catalog.plan_course_edition_associated' and actor_user_id = $2
       order by metadata->>'studyPlanId'`,
    [edition.id, reviewer],
  );
  expect(events.rows).toEqual(
    [a, b].sort().map((studyPlanId) => ({
      subject_id: edition.id,
      metadata: {
        studyPlanId,
        courseId: edition.courseId,
        academicYear,
        extractionId: f.input.extractionId,
      },
    })),
  );
  await expect(submit()).rejects.toBeInstanceOf(
    sources.CaptureReviewConflictError,
  );
  expect(await snapshot(f)).toEqual(state);
});

it("reuses equivalent content and retains the extraction proving each plan", async () => {
  const f = await fixture();
  const a = await f.plan("P-A");
  const b = await f.plan("P-B", { sourceQuote: "Plan P-B. Curso 2026/27." });
  const { edition } = await publishReviewedCapture(
    { ...f.input, studyPlanId: a },
    reviewer,
  );
  const second = await f.capture("P-B");
  await rejectBatch(
    { ...f, input: second },
    { studyPlanIds: [a, b] },
    "plan_course_conflict",
    "plan_quote",
  );
  await expect(
    publishReviewedCapture({ ...second, studyPlanId: b }, reviewer),
  ).resolves.toEqual({ changed: false, edition });
  expect(await getPublicationOutcome(f.input.extractionId)).toBe("published");
  expect(await getPublicationOutcome(second.extractionId)).toBe("unchanged");
  const state = await snapshot(f);
  expect(state.catalog.editions).toEqual([
    expect.objectContaining({
      id: edition.id,
      extraction_id: f.input.extractionId,
    }),
  ]);
  expect(state.catalog.links).toHaveLength(2);
  expect(state.catalog.links).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        study_plan_id: a,
        edition_id: edition.id,
        extraction_id: f.input.extractionId,
      }),
      expect.objectContaining({
        study_plan_id: b,
        edition_id: edition.id,
        extraction_id: second.extractionId,
      }),
    ]),
  );
});

it("blocks standalone publication even after review and course membership", async () => {
  const f = await fixture();
  const studyPlanId = await f.plan("P-A");
  const course = await resolveCourse(
    { institutionId: f.institutionId, code: f.code, title: "Materia ficticia" },
    curator,
  );
  await associatePlanCourse({ studyPlanId, courseId: course.id }, curator);
  const { captureId, extractionId } = f.input;
  await sources.recordCaptureReview({
    captureId,
    decision: "published",
    decidedBy: reviewer,
  });
  const fieldFragmentRefs: FieldFragmentRefs = {};
  for (const { id, field } of await sources.listFragmentsForExtraction(
    extractionId,
  )) {
    if (field !== "section") {
      fieldFragmentRefs[field] ??= [];
      fieldFragmentRefs[field].push(id);
    }
  }
  const draft = await createCourseDraft(
    {
      courseId: course.id,
      academicYear,
      extractionId,
      fieldFragmentRefs,
      periodNormalized: "desconocido",
    },
    reviewer,
  );
  const before = await snapshot(f);
  await expect(publishCourseEdition(draft.id, reviewer)).rejects.toMatchObject({
    reason: "plan_course_conflict",
  });
  expect(await snapshot(f)).toEqual(before);
});

it("publishes a destination without a plan using the same extraction profile", async () => {
  const f = await fixture({ destination: true });
  const { edition } = await publishReviewedCapture(f.input, reviewer);
  expect(edition).toMatchObject({
    status: "published",
    extractionId: f.input.extractionId,
  });
  expect((await snapshot(f)).catalog).toMatchObject({
    memberships: null,
    links: null,
  });
  expect(await getPublicationOutcome(f.input.extractionId)).toBe("unlisted");
});

it("keeps the additional version locked against real succession until publication commits", async () => {
  const f = await fixture();
  const a = await f.plan("P-A");
  const b = await f.plan("P-B");
  let successor: Promise<string> | undefined;
  try {
    await publishReviewedCapture(
      { ...f.input, studyPlanIds: [a, b] },
      reviewer,
      {
        async onEditionPublished(_, tx) {
          const { rows } = await tx.execute("select pg_backend_pid() as pid");
          successor = f.plan("P-B", {}, b);
          await vi.waitFor(
            async () => {
              const waiters = await sql().query(
                `select pid from pg_stat_activity where usename = 'ea_app'
               and wait_event = 'advisory' and $1::integer = any(pg_blocking_pids(pid))`,
                [rows[0]?.pid],
              );
              expect(waiters.rowCount).toBe(1);
            },
            { timeout: 5000 },
          );
        },
      },
    );
  } finally {
    await successor;
  }
  expect(successor).toBeDefined();
  const state = await snapshot(f);
  expect(
    state.catalog.links.map(
      (row: { study_plan_id: string }) => row.study_plan_id,
    ),
  ).toEqual([a, b].sort());
  const alias = await f.capture("P-B");
  await rejectBatch(
    { ...f, input: alias },
    { studyPlanIds: [b] },
    "plan_issuer_mismatch",
    "plan_unavailable",
  );
});
