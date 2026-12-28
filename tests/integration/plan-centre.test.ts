import { randomUUID } from "node:crypto";
import {
  listCurrentEditions,
  listPublicEditions,
  publishReviewedCapture,
} from "@ea/catalog";
import { closeDb, getDb } from "@ea/db";
import { getFileStore } from "@ea/files";
import { type EntryKind, saveEntry } from "@ea/institutions";
import * as sources from "@ea/sources";
import { buildUamGuideUrl } from "@ea/sources";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { closeSql, sql } from "./helpers.ts";

// Keep the real connector grammar and every provenance check. Only the
// portal address changes so synthetic documents stay under .test.
vi.mock(
  import("../../packages/core/sources/src/connectors/uam.ts"),
  async (load) => {
    const connector = await load();
    return {
      ...connector,
      buildUamGuideUrl: (
        input: Parameters<typeof connector.buildUamGuideUrl>[0],
      ) =>
        connector.buildUamGuideUrl({
          baseUrl: "https://portal.example.test/catalogue",
          ...input,
        }),
    };
  },
);

const actor = "synthetic-centre-reviewer";
const academicYear = "2032-33";
const centre = "Escuela de Ejemplo";
// Exercise the connector's URL grammar without fetching any documents.
const guideUrl = (code: string) =>
  buildUamGuideUrl({
    formFields: {
      _anoAcademico: "2032",
      _centroDesc: "840",
      _codAsignatura: code,
      _codigoCurso: "3",
      _codigoPlan: "861",
      _estudioDesc: "1234",
      _numGrupos: "11,12",
      entradaPublica: "true",
      idiomaPais: "es.ES",
      incomingStudent: "N",
    },
  });

async function register(kind: EntryKind, fields: object) {
  const saved = await saveEntry(
    kind,
    null,
    {
      sourceUrl: "https://www.example.test/registry",
      sourceQuote: "Registro ficticio.",
      ...fields,
    },
    actor,
  );
  if (!saved.ok) throw new Error(saved.error);
  return saved.id;
}

async function capture(institutionId: string, sourceUrl: string, code: string) {
  const source = await sources.registerSource({
    institutionId,
    url: sourceUrl,
    kind: "html",
    connector: sources.UAM_CONNECTOR_ID,
  });
  const files = getFileStore();
  const { captureId } = await sources.recordSyntheticCapture({
    sourceId: source.id,
    bytes: Buffer.from(
      `<h1>Laboratorio ficticio</h1><p>Code: ${code}</p><p>Credits: 6 ECTS</p><p>Period: S1</p><p id="contents">Temario de ejemplo</p>`,
    ),
    contentType: "text/html",
    files,
    env: {},
  });
  const { extraction } = await sources.extractCapture({
    captureId,
    files,
    profile: {
      profileId: "synthetic-centre",
      version: "1",
      format: "html",
      fields: {
        code: [{ labelPattern: /^Code$/ }],
        title: [{ selector: "h1" }],
        credits: [{ labelPattern: /^Credits$/ }],
        period: [{ labelPattern: /^Period$/ }],
        contents: [{ selector: "#contents" }],
      },
    },
  });
  return { captureId, extractionId: extraction.id };
}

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

async function snapshot(institutionId: string, captureId: string) {
  const reviews = (await sources.getReviewDetail(captureId))?.reviews;
  if (!reviews) throw new Error("Missing capture review history");
  const { rows } = await sql().query(
    `select
       (select jsonb_agg(c order by id) from catalog.course c where institution_id = $1) courses,
       (select jsonb_agg(e order by e.id) from catalog.course_edition e
          join catalog.course c on c.id = e.course_id where c.institution_id = $1) editions,
       (select jsonb_agg(p order by p.study_plan_id) from catalog.plan_course p
          join catalog.course c on c.id = p.course_id where c.institution_id = $1) memberships,
       (select jsonb_agg(l order by l.study_plan_id, l.edition_id) from catalog.plan_course_edition l
          join catalog.course c on c.id = l.course_id where c.institution_id = $1) links,
       (select jsonb_agg(a order by id) from audit.event a where actor_user_id = $2) events`,
    [institutionId, actor],
  );
  return { reviews, catalog: rows[0] };
}

async function centreFixture(degree: string, title: string) {
  const code = `LAB-${randomUUID()}`;
  const sourceUrl = guideUrl(code);
  const institutionId = await register("institution", {
    name: "Universidad de Ejemplo",
    code: randomUUID(),
    country: "País ficticio",
    website: "https://www.example.test",
  });
  const centreId = await register("centre", { institutionId, name: centre });
  const degreeId = await register("degree", {
    institutionId,
    centreId,
    name: degree,
    level: "Grado",
  });
  const guide = await capture(institutionId, sourceUrl, code);
  const record = (name: string) => ({
    degreeId,
    code: "861",
    validAcademicYear: academicYear,
    sourceUrl,
    sourceQuote: `Titulación: 861 - ${title} Centro: 840 - ${name} Tipo de enseñanza: Presencial Curso Académico: 2032/33`,
  });
  return { code, guide, institutionId, sourceUrl, centreId, record };
}

it.each([
  ["Grado de Ejemplo", "Grado de Ejemplo"],
  ["Grado en Estudios de Ejemplo", "Graduado/a en Estudios de Ejemplo"],
])(
  "binds the portal centre and the title of %s to the registered degree",
  async (degree, title) => {
    const { code, guide, institutionId, sourceUrl, record } =
      await centreFixture(degree, title);
    const publish = (studyPlanId: string) =>
      publishReviewedCapture(
        { ...guide, studyPlanId, academicYear, periodNormalized: "S1" },
        actor,
      );
    const previous = await register("studyPlan", record("Escuela Ajena"));
    const before = await sources.getReviewDetail(guide.captureId);
    await expect(publish(previous)).rejects.toMatchObject({
      reason: "plan_course_conflict",
    });
    expect((await sources.getReviewDetail(guide.captureId))?.reviews).toEqual(
      before?.reviews,
    );
    expect(await listPublicEditions({ institutionId })).toEqual([]);

    const current = await saveEntry(
      "studyPlan",
      previous,
      record(centre),
      actor,
    );
    if (!current.ok) throw new Error(current.error);

    await expect(publish(current.id)).resolves.toMatchObject({ changed: true });
    expect(await listPublicEditions({ studyPlanId: previous })).toEqual([]);
    expect(await listPublicEditions({ studyPlanId: current.id })).toEqual([
      expect.objectContaining({ code, sourceUrl, periodNormalized: "S1" }),
    ]);
    expect(await listCurrentEditions({ studyPlanId: current.id })).toEqual([
      expect.objectContaining({
        academicYear,
        extractionId: guide.extractionId,
      }),
    ]);
  },
);

it("rejects two registered centres for one portal code and publishes two degrees in the same centre", async () => {
  const { code, guide, institutionId, centreId, record } = await centreFixture(
    "Grado en Estudios de Ejemplo",
    "Graduado/a en Estudios de Ejemplo",
  );
  const primary = await register("studyPlan", record(centre));
  await sources.recordCaptureReview({
    captureId: guide.captureId,
    decision: "in_review",
    decidedBy: actor,
  });
  const otherCentreId = await register("centre", {
    institutionId,
    name: "Escuela Ajena",
  });
  const otherDegree = "Grado en Laboratorios de Ejemplo";
  async function additionalPlan(registeredCentreId: string, name: string) {
    const additionalDegreeId = await register("degree", {
      institutionId,
      centreId: registeredCentreId,
      name: otherDegree,
      level: "Grado",
    });
    return register("studyPlan", {
      degreeId: additionalDegreeId,
      code: "862",
      validAcademicYear: academicYear,
      sourceUrl: "https://www.example.test/planes/862",
      sourceQuote: `Titulación: 862 - ${otherDegree} Centro: 840 - ${name} Tipo de enseñanza: Presencial Curso Académico: 2032/33. Asignatura ${code}.`,
    });
  }

  const conflicting = await additionalPlan(otherCentreId, "Escuela Ajena");
  const compatible = await additionalPlan(centreId, centre);
  const publishBatch = (studyPlanIds: string[]) =>
    publishReviewedCapture(
      { ...guide, studyPlanIds, academicYear, periodNormalized: "S1" },
      actor,
    );
  const open = await snapshot(institutionId, guide.captureId);
  expect(open.reviews.map((row) => row.decision)).toEqual(["in_review"]);
  const review = vi.spyOn(sources, "recordCaptureReview");
  try {
    for (const batch of [
      [primary, conflicting],
      [conflicting, primary],
    ]) {
      await expect(publishBatch(batch)).rejects.toMatchObject({
        name: "CatalogError",
        reason: "plan_course_conflict",
        detail: "plan_centre",
      });
      expect(review).not.toHaveBeenCalled();
      expect(await snapshot(institutionId, guide.captureId)).toEqual(open);
    }

    const { edition, changed } = await publishBatch([primary, compatible]);
    expect(changed).toBe(true);
    expect(review).toHaveBeenCalledOnce();
    const published = await snapshot(institutionId, guide.captureId);
    expect(published.reviews.map((row) => row.decision)).toEqual([
      "published",
      "in_review",
    ]);
    expect(published.catalog.links).toEqual(
      [primary, compatible]
        .sort()
        .map((study_plan_id) =>
          expect.objectContaining({ study_plan_id, edition_id: edition.id }),
        ),
    );
    expect(published.catalog.events).toEqual(
      expect.arrayContaining(
        [primary, compatible].map((studyPlanId) =>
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
