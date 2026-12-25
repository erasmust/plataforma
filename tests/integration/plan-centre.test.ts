import { randomUUID } from "node:crypto";
import {
  listCurrentEditions,
  listPublicEditions,
  publishReviewedCapture,
} from "@ea/catalog";
import { closeDb } from "@ea/db";
import { getFileStore } from "@ea/files";
import { type EntryKind, saveEntry } from "@ea/institutions";
import {
  buildUamGuideUrl,
  extractCapture,
  getReviewDetail,
  recordSyntheticCapture,
  registerSource,
  UAM_CONNECTOR_ID,
} from "@ea/sources";
import { afterAll, expect, it, vi } from "vitest";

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
  const source = await registerSource({
    institutionId,
    url: sourceUrl,
    kind: "html",
    connector: UAM_CONNECTOR_ID,
  });
  const files = getFileStore();
  const { captureId } = await recordSyntheticCapture({
    sourceId: source.id,
    bytes: Buffer.from(
      `<h1>Laboratorio ficticio</h1><p>Code: ${code}</p><p>Credits: 6 ECTS</p><p>Period: S1</p><p id="contents">Temario de ejemplo</p>`,
    ),
    contentType: "text/html",
    files,
    env: {},
  });
  const { extraction } = await extractCapture({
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

afterAll(closeDb);

it.each([
  ["Grado de Ejemplo", "Grado de Ejemplo"],
  ["Grado en Estudios de Ejemplo", "Graduado/a en Estudios de Ejemplo"],
])(
  "binds the portal centre and the title of %s to the registered degree",
  async (degree, title) => {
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
    const publish = (studyPlanId: string) =>
      publishReviewedCapture(
        { ...guide, studyPlanId, academicYear, periodNormalized: "S1" },
        actor,
      );
    const record = (name: string) => ({
      degreeId,
      code: "861",
      validAcademicYear: academicYear,
      sourceUrl,
      sourceQuote: `Titulación: 861 - ${title} Centro: 840 - ${name} Tipo de enseñanza: Presencial Curso Académico: 2032/33`,
    });
    const previous = await register("studyPlan", record("Escuela Ajena"));
    const before = await getReviewDetail(guide.captureId);
    await expect(publish(previous)).rejects.toMatchObject({
      reason: "plan_course_conflict",
    });
    expect((await getReviewDetail(guide.captureId))?.reviews).toEqual(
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
