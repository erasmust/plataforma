import { UAM_CONNECTOR_ID, URJC_CONNECTOR_ID } from "@ea/sources";
import { expect, it, vi } from "vitest";
import { reportOriginPlanCoverage } from "./origin-plan-coverage.ts";

// An existing institution with no persisted courses, captures or editions.
vi.mock("@ea/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ea/db")>()),
  getDb: () => ({
    transaction: (run: (db: unknown) => unknown) =>
      run({ select: () => ({ from: () => ({ where: () => [] }) }) }),
  }),
}));
vi.mock("@ea/institutions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ea/institutions")>()),
  listInstitutionsByIds: () => [{ id: "institution" }],
}));
vi.mock("@ea/sources", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ea/sources")>()),
  listGuideCaptureEvidence: () => [],
  listGuideEditionEvidence: () => [],
  listReviewQueue: () => [],
}));

const incident = { code: "PLAN", reason: "sin asignaturas listadas" };
const empty = {
  connectorId: URJC_CONNECTOR_ID,
  institutionId: "institution",
  studyPlanId: null,
  planCode: "2200",
  academicYear: "2026-27",
  expectedCount: null,
  guides: [],
  incidents: [incident],
};

it("reports an empty legacy URJC listing without a phantom course", async () => {
  const report = await reportOriginPlanCoverage(empty);
  expect(report.rows).toEqual([]);
  expect(report.officialCountDelta).toBeNull();
  expect(report.incidents).toEqual([{ ...incident, code: null }]);
  expect(incident.code).toBe("PLAN");
});

it("counts a missing guide once and keeps every incident in a mixed URJC listing", async () => {
  const malformed = {
    code: "PLAN",
    reason: "identificador o título de asignatura no interpretable",
  };
  const pending = { code: "2200011", reason: "Pendiente" };
  const report = await reportOriginPlanCoverage({
    ...empty,
    expectedCount: 2,
    incidents: [malformed, pending, { ...pending, reason: "Conflicto" }],
  });
  expect(report.rows).toMatchObject([
    { code: pending.code, issues: ["guide_not_discovered"] },
  ]);
  expect(report.officialCountDelta).toBe(1);
  expect(report.incidents).toEqual([
    { ...malformed, code: null },
    pending,
    { ...pending, reason: "Conflicto" },
  ]);
});

it("does not interpret the URJC marker in SIGMA incidents", async () => {
  const report = await reportOriginPlanCoverage({
    ...empty,
    connectorId: UAM_CONNECTOR_ID,
  });
  expect(report.rows.map(({ code }) => code)).toEqual(["PLAN"]);
  expect(report.incidents).toEqual([incident]);
});
