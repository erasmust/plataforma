import { recordAuditEvent } from "@ea/audit";
import type { DbTransaction } from "@ea/db";
import {
  type CurrentStudyPlanRecord,
  lockCurrentStudyPlans,
} from "@ea/institutions";
import {
  buildUamGuideUrl,
  buildUrjcGuideUrl,
  InvalidSourceUrlError,
  UAM_CONNECTOR_ID,
  URJC_CONNECTOR_ID,
} from "@ea/sources";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { insertPlanCourseEdition } from "./plan-course-edition.ts";
import { validatePublicationPlans } from "./publication-plans.ts";
import { associateReviewedEdition } from "./registry.ts";
import { CatalogError } from "./validation.ts";

vi.mock("@ea/institutions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ea/institutions")>()),
  lockCurrentStudyPlans: vi.fn(),
  getStudyPlanInstitutionId: vi.fn(async () => "institution"),
}));

vi.mock("@ea/audit", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("./plan-course-edition.ts", () => ({
  insertPlanCourseEdition: vi.fn(),
}));

const tx = {} as DbTransaction;
const academicYear = "2026-27";
const subjectCode = "MAT-01";
const guide = {
  institutionId: "institution",
  connector: URJC_CONNECTOR_ID,
  sourceUrl: buildUrjcGuideUrl({ academicYear, planCode: "P-A", subjectCode }),
  extraction: { extractedFields: { code: subjectCode } },
};
const website = new URL(guide.sourceUrl).origin;
const primary: CurrentStudyPlanRecord = {
  id: "00000000-0000-4000-8000-000000000001",
  institutionId: guide.institutionId,
  institutionWebsite: website,
  institutionCode: "EJE",
  institutionName: "Universidad de Ejemplo",
  centreId: null,
  centreName: null,
  degreeId: "degree",
  degreeName: "Grado Ejemplo",
  code: "P-A",
  previousId: null,
  validFrom: null,
  validUntil: null,
  validAcademicYear: academicYear,
  sourceUrl: `${website}/planes/a`,
  sourceQuote: "Plan P-A. Curso 2026/27.",
};
const additional = {
  ...primary,
  id: "00000000-0000-4000-8000-000000000002",
  code: "P-B",
  sourceUrl: `${website}/planes/b`,
  sourceQuote: "Plan P-B. Curso 2026/27. Asignatura MAT-01.",
};
const centreGuide = {
  ...guide,
  connector: UAM_CONNECTOR_ID,
  sourceUrl: buildUamGuideUrl({
    formFields: {
      _anoAcademico: "2026",
      _codAsignatura: subjectCode,
      _centroDesc: "840",
      _codigoPlan: "861",
      _codigoCurso: "2",
    },
  }),
};
const centrePlan = {
  ...primary,
  code: "861",
  institutionWebsite:
    "https://www." +
    new URL(centreGuide.sourceUrl).hostname.split(".").slice(1).join("."),
  centreName: "Escuela de Ejemplo",
  centreId: "centre-a",
  sourceUrl: centreGuide.sourceUrl,
  sourceQuote:
    "Titulación: 861 - Grado Ejemplo Centro: 840 - Escuela de Ejemplo Tipo de enseñanza: Presencial Curso Académico: 2026/27",
};

function verify(
  plans: CurrentStudyPlanRecord[],
  origin: Parameters<typeof validatePublicationPlans>[0] = guide,
) {
  vi.mocked(lockCurrentStudyPlans).mockResolvedValueOnce(plans);
  return validatePublicationPlans(
    origin,
    academicYear,
    plans.map((plan) => plan.id),
    tx,
  );
}

describe("reviewed plans for one edition", () => {
  beforeEach(() => vi.mocked(lockCurrentStudyPlans).mockReset());

  it.each([guide, centreGuide])(
    "requires an explicit selection on $connector",
    async (origin) => {
      await expect(
        validatePublicationPlans(origin, academicYear, [], tx),
      ).rejects.toMatchObject({ reason: "plan_course_conflict" });
      expect(lockCurrentStudyPlans).not.toHaveBeenCalled();
    },
  );

  it("keeps a non-origin guide independent of origin evidence", async () => {
    const destination = {
      ...guide,
      connector: "custom-guide",
      sourceUrl: "https://example.test/guide",
    };
    await expect(
      validatePublicationPlans(destination, academicYear, [], tx),
    ).resolves.toBeUndefined();
    await expect(
      verify([{ ...primary, sourceQuote: "Texto de prueba." }], destination),
    ).resolves.toBeUndefined();
    await expect(
      verify([{ ...primary, sourceUrl: "https://localhost/a" }], destination),
    ).rejects.toBeInstanceOf(InvalidSourceUrlError);
  });

  it("requires the complete set of locked current versions", async () => {
    for (const rows of [
      [primary],
      [primary, { ...additional, id: "different" }],
    ]) {
      vi.mocked(lockCurrentStudyPlans).mockResolvedValueOnce(rows);
      await expect(
        validatePublicationPlans(
          guide,
          academicYear,
          [primary.id, additional.id],
          tx,
        ),
      ).rejects.toMatchObject({ reason: "plan_issuer_mismatch" });
    }
  });

  it("accepts independent evidence for a second plan only alongside the matching plan", async () => {
    await expect(verify([primary, additional])).resolves.toBeUndefined();
    expect(lockCurrentStudyPlans).toHaveBeenCalledWith(
      [primary.id, additional.id],
      tx,
    );
    await expect(verify([additional])).rejects.toBeInstanceOf(CatalogError);
  });

  it.each([
    "Plan P-B. Curso 2026/27.",
    "Plan P-B. Curso 2026/27. Asignatura X-MAT-01.",
    "Plan P-B. Curso 2026/27. Asignatura MAT-01/A.",
    "Plan P-B. Asignatura MAT-01.Curso 2026/27.",
    "Plan P-B. Curso 2026/27. Asignatura MAT-01—2.",
    "Plan P-B. Curso 2026/27. No incluye asignatura MAT-01.",
    "Plan P-B. Curso 2026/27. Tipo de enseñanza: Sin asignatura MAT-01.",
    "Plan P-B. Curso 2026/27. Tipo de enseñanza: Excepto asignatura MAT-01.",
    "Plan P-B. Curso 2026/27. Tipo de enseñanza: Excluye materia: MAT-01.",
    "Plan P-B. Curso 2026/27. Plan P-C. Asignatura MAT-01.",
    "Plan P-B. Curso 2025/26. Asignatura MAT-01. Curso 2026/27.",
    "Plan P-B. Curso 2026/27. Asignatura MAT-01. Materia MAT-02.",
    "Plan P-B. Curso 2026/27. Materia MAT-01. Institución: Otra.",
    "Plan P-C. Curso 2026/27. Materia MAT-01. Centro P-B.",
    "Plan P-B/A. Curso 2026/27. Materia MAT-01.",
    "Plan P-B. Curso 2026/27. Materia MAT-01\u200B.",
  ])("rejects ambiguous additional evidence %s", async (sourceQuote) => {
    await expect(
      verify([primary, { ...additional, sourceQuote }]),
    ).rejects.toMatchObject({ reason: "plan_course_conflict" });
  });

  it("checks a centre code together with its registered name and degree on the primary guide", async () => {
    await expect(verify([centrePlan], centreGuide)).resolves.toBeUndefined();
    const other = {
      ...centrePlan,
      id: additional.id,
      code: "862",
      sourceUrl: new URL("/planes/b", centreGuide.sourceUrl).href,
      sourceQuote: `${centrePlan.sourceQuote.replace("861", "862")} Asignatura MAT-01.`,
    };
    await expect(
      verify([centrePlan, other], centreGuide),
    ).resolves.toBeUndefined();
  });

  it.each([
    ["centre-b", "Escuela Ajena"],
    ["centre-b", "Escuela de Ejemplo"],
    ["centre-a", "Escuela Ajena"],
  ])(
    "rejects a conflicting portal centre in either order (%s, %s)",
    async (centreId, centreName) => {
      const other = {
        ...centrePlan,
        id: additional.id,
        code: "862",
        degreeId: "degree-b",
        centreId,
        centreName,
        sourceUrl: new URL("/planes/b", centreGuide.sourceUrl).href,
        sourceQuote: `Titulación: 862 - Grado Ejemplo Centro: 840 - ${centreName} Curso Académico: 2026/27. Asignatura MAT-01.`,
      };
      for (const plans of [
        [other, centrePlan],
        [centrePlan, other],
      ]) {
        await expect(verify(plans, centreGuide)).rejects.toMatchObject({
          reason: "plan_course_conflict",
        });
      }
    },
  );

  it.each(["Sin", "Excepto", "Excluye"])(
    "rejects a negated academic year after the modality %s",
    async (word) => {
      const sourceQuote = centrePlan.sourceQuote.replace("Presencial", word);
      await expect(
        verify([{ ...centrePlan, sourceQuote }], centreGuide),
      ).rejects.toMatchObject({ reason: "plan_course_conflict" });
    },
  );

  it("recognizes the formal graduate title only on the exact guide with unchanged discipline", async () => {
    const degreeName = "Grado en Estudios de Ejemplo";
    const sourceQuote = centrePlan.sourceQuote.replace(
      centrePlan.degreeName,
      "Graduado/a en Estudios de Ejemplo",
    );
    const plan = { ...centrePlan, degreeName, sourceQuote };
    await expect(verify([plan], centreGuide)).resolves.toBeUndefined();
    for (const change of [
      { degreeName: "Doble Grado en Estudios de Ejemplo" },
      { degreeName: "Grado en Estudios de Ejemplos" },
      { degreeName: "Grado en estudios de ejemplo" },
      { degreeName: "Máster en Estudios de Ejemplo" },
      { sourceQuote: sourceQuote.replace("Graduado/a", "Graduado") },
      { sourceQuote: sourceQuote.replace("Titulación:", "Plan:") },
      {
        sourceQuote: sourceQuote.replace("Ejemplo Centro", "Ejemplo II Centro"),
      },
      { sourceQuote: sourceQuote.replace("861", "860") },
      { sourceQuote: sourceQuote.replace("840", "841") },
      { sourceQuote: sourceQuote.replace("2026/27", "2025/26") },
      { sourceUrl: new URL("/other", plan.sourceUrl).href },
    ]) {
      await expect(
        verify([{ ...plan, ...change }], centreGuide),
      ).rejects.toBeInstanceOf(CatalogError);
    }
  });

  it("allows a registered name to start with a field label after the code", async () => {
    const degreeName = "Titulación de Ejemplo";
    const centreName = "Centro de Ejemplo";
    const sourceQuote = centrePlan.sourceQuote
      .replace(centrePlan.degreeName, degreeName)
      .replace(centrePlan.centreName, centreName);
    await expect(
      verify(
        [{ ...centrePlan, degreeName, centreName, sourceQuote }],
        centreGuide,
      ),
    ).resolves.toBeUndefined();
  });

  it.each([
    { degreeName: "Grado de Otro" },
    { centreName: "840" },
    { centreName: null },
    { centreName: "Otra Escuela" },
    { sourceQuote: centrePlan.sourceQuote.replace("840", "840-2") },
    { sourceQuote: centrePlan.sourceQuote.replace("861", "861-B") },
    {
      sourceQuote: `${centrePlan.sourceQuote} Centro: 840 - Escuela de Ejemplo`,
    },
    { sourceQuote: `${centrePlan.sourceQuote} Asignatura: MAT-02` },
    { sourceQuote: `${centrePlan.sourceQuote} Institución: Ajena` },
    { institutionWebsite: "https://www.institucion.test" },
    {
      sourceUrl: centrePlan.sourceUrl.replace(
        "_codigoPlan=861",
        "_codigoPlan=862",
      ),
    },
  ])("rejects contradictory centre or issuer data %#", async (fields) => {
    await expect(
      verify([{ ...centrePlan, ...fields }], centreGuide),
    ).rejects.toBeInstanceOf(CatalogError);
  });

  it.each([
    { institutionId: "other" },
    { sourceUrl: `${website}.example.test/plan` },
    { sourceUrl: `${website.replace("://", "://fake")}/plan` },
    { sourceUrl: guide.sourceUrl },
    { sourceUrl: `${website}/planes/b${new URL(guide.sourceUrl).search}` },
    { sourceUrl: `${website}/planes/b?version=1&version=2` },
    { code: primary.code, sourceQuote: primary.sourceQuote },
    { validAcademicYear: "2025-26" },
  ])(
    "blocks the whole selection for a conflicting version %#",
    async (fields) => {
      await expect(
        verify([primary, { ...additional, ...fields }]),
      ).rejects.toBeInstanceOf(CatalogError);
    },
  );

  it("accepts the same version under a matching institutional subdomain", async () => {
    await expect(
      verify([
        {
          ...primary,
          sourceUrl: `https://plans.${new URL(website).hostname}/a`,
          sourceQuote:
            "Institución: EJE. Plan P-A vigente en el curso 2026/2027.",
        },
      ]),
    ).resolves.toBeUndefined();
  });

  it("requires the guide year and subject even for one primary plan", async () => {
    for (const params of [
      { academicYear: "2025-26", subjectCode },
      { academicYear, subjectCode: "MAT-02" },
    ]) {
      await expect(
        verify([primary], {
          ...guide,
          sourceUrl: buildUrjcGuideUrl({ ...params, planCode: primary.code }),
        }),
      ).rejects.toMatchObject({ reason: "extraction_invalid" });
    }
  });

  it("requires both complete years and the literal year even for dates", async () => {
    const dated = {
      ...primary,
      validAcademicYear: null,
      validFrom: "2026-01-01",
      validUntil: "2027-12-31",
    };
    await expect(verify([dated])).resolves.toBeUndefined();
    for (const fields of [
      { validFrom: "2026-01-02" },
      { validUntil: "2027-12-30" },
      { validAcademicYear: academicYear },
      { sourceQuote: "Plan P-A." },
    ]) {
      await expect(verify([{ ...dated, ...fields }])).rejects.toMatchObject({
        reason: "plan_course_conflict",
      });
    }
  });
});

it("audits only a new link and uses the extraction proving the effective edition", async () => {
  const courseId = "00000000-0000-4000-8000-000000000003";
  const edition = {
    id: "effective",
    courseId,
    academicYear,
    extractionId: "original",
  };
  // Both course memberships already exist, with their own credits.
  const transaction = {
    transaction: (run: (executor: DbTransaction) => Promise<unknown>) =>
      run(executor),
    select: () => ({
      from: () => ({
        where: async () => [
          { institutionId: guide.institutionId, creditsValue: "6" },
        ],
      }),
    }),
    insert: () => ({
      values: () => ({
        onConflictDoNothing: () => ({ returning: async () => [] }),
      }),
    }),
  };
  const executor = transaction as unknown as DbTransaction;
  vi.mocked(insertPlanCourseEdition)
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  await associateReviewedEdition(
    edition,
    {
      captureId: "capture",
      extractionId: "reviewed",
      studyPlanIds: [primary.id, additional.id],
    },
    "reviewer",
    executor,
  );
  const metadata = {
    studyPlanId: additional.id,
    courseId,
    academicYear,
    extractionId: "reviewed",
  };
  expect(insertPlanCourseEdition).toHaveBeenCalledTimes(2);
  expect(insertPlanCourseEdition).toHaveBeenLastCalledWith(executor, {
    ...metadata,
    editionId: edition.id,
  });
  expect(recordAuditEvent).toHaveBeenCalledExactlyOnceWith(
    {
      action: "catalog.plan_course_edition_associated",
      actorUserId: "reviewer",
      subjectType: "course_edition",
      subjectId: edition.id,
      metadata,
    },
    executor,
  );
});
