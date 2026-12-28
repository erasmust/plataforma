import type { StudentContextRecord } from "@ea/mobility";
import { beforeEach, expect, it, vi } from "vitest";
import { getOriginSelection, noGuideReason } from "./origin-selection";

const mocks = vi.hoisted(() => ({
  editions: vi.fn(),
  summaries: vi.fn(),
  planCourses: vi.fn(),
}));
vi.mock("@ea/catalog", () => ({
  listCourseSummariesByIds: mocks.summaries,
  listPlanCourses: mocks.planCourses,
}));
vi.mock("@ea/engine", () => ({
  listOriginAnalysisEditions: mocks.editions,
  selectOneCurrentEditionPerCourse: (editions: unknown[]) => editions,
}));

const context = {
  institutionId: "origin",
  academicYear: "2026-27",
  originCourseIds: ["in", "out"],
} as StudentContextRecord;

beforeEach(() => {
  mocks.summaries.mockResolvedValue([{ courseId: "out", title: "Redes" }]);
  mocks.planCourses.mockResolvedValue([{ course: { id: "in" } }]);
});

it("tells the courses outside a known plan", async () => {
  mocks.editions.mockResolvedValue({ editions: [], studyPlanIds: ["plan"] });
  expect(await getOriginSelection(context)).toMatchObject({
    planKnown: true,
    outsidePlan: new Set(["out"]),
  });
});

it("puts no course outside a plan that is not known", async () => {
  mocks.editions.mockResolvedValue({ editions: [], studyPlanIds: [] });
  const selection = await getOriginSelection(context);
  expect(selection).toMatchObject({
    planKnown: false,
    outsidePlan: new Set(),
  });
  expect(selection.titles.get("out")).toBe("Redes");
});

it("does not know a plan that has no courses yet", async () => {
  mocks.editions.mockResolvedValue({ editions: [], studyPlanIds: ["empty"] });
  mocks.planCourses.mockResolvedValue([]);
  expect(await getOriginSelection(context)).toMatchObject({
    planKnown: false,
    outsidePlan: new Set(),
  });
});

it("says that a guide is missing only of a course of a known plan", () => {
  const outsidePlan = new Set(["out"]);
  const known = { planKnown: true, outsidePlan };
  expect(noGuideReason(known, "in")).toBe("sin_guia");
  expect(noGuideReason(known, "out")).toBe("fuera_plan");
  const unknown = { planKnown: false, outsidePlan: new Set<string>() };
  expect(noGuideReason(unknown, "in")).toBe("plan_desconocido");
});
