import * as React from "react";
import { afterEach, expect, it, vi } from "vitest";
import StudentOriginCoursesPage from "./page";

const data = vi.hoisted(() => ({
  context: vi.fn(),
  summaries: vi.fn(),
  plans: vi.fn(),
  choices: vi.fn(),
  members: vi.fn(),
}));

vi.mock("@ea/catalog", () => ({
  listCourseSummariesByIds: data.summaries,
  listOriginCatalogCoursesForStudyPlans: data.choices,
  listPlanCourses: data.members,
}));
vi.mock("@ea/institutions", () => ({
  getPublicDegree: data.plans,
  listStudyPlanLabels: async () => [],
}));
vi.mock("@ea/mobility", () => ({ getStudentContext: data.context }));
vi.mock("../../../lib/access", () => ({ requireAccess: async () => ({}) }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => vi.fn() }));
vi.mock("./origin-courses-selector", () => ({
  OriginCoursesSelector: () => null,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const current = { id: "current", code: "CUR" };
const other = { id: "other", code: "ALT" };

for (const creditsValue of ["6", null]) {
  it.each([
    {
      name: "no accredited edition",
      plans: [current, other],
      selected: "current",
      outside: false,
    },
    {
      name: "different plan",
      plans: [current, other],
      selected: "other",
      outside: true,
    },
    { name: "unknown scope", plans: [], selected: null, outside: false },
    {
      name: "unresolved version",
      plans: [other],
      selected: "unknown",
      outside: false,
    },
    {
      name: "one degree plan covers the choice",
      plans: [other, current],
      selected: null,
      outside: false,
    },
  ])(
    `retains a choice with institutional credits ${creditsValue} and $name`,
    async ({ plans, selected, outside }) => {
      vi.stubGlobal("React", React);
      data.context.mockResolvedValue({
        ok: true,
        context: {
          institutionId: "issuer",
          degreeId: "degree",
          studyPlanId: selected,
          originCourseIds: ["retained"],
          academicYear: "2031-32",
          updatedAt: new Date(0),
        },
      });
      data.plans.mockResolvedValue({
        plans,
        institution: { name: "Universidad de Ejemplo" },
      });
      data.choices.mockResolvedValue([]);
      data.members.mockImplementation(async (id: string) => [
        { course: { id: id === "current" ? "retained" : "another" } },
      ]);
      data.summaries.mockResolvedValue([
        {
          courseId: "retained",
          code: "E",
          title: "Ejemplo",
          creditsValue,
          creditsSystem: creditsValue ? "ECTS" : null,
        },
      ]);
      const result = await StudentOriginCoursesPage();
      expect(data.choices).toHaveBeenCalledWith({
        institutionId: "issuer",
        studyPlanIds: selected ? [selected] : plans.map((plan) => plan.id),
        academicYear: "2031-32",
      });
      expect(result.props.courses).toEqual([]);
      expect(result.props.unavailableCourses).toEqual([
        {
          courseId: "retained",
          code: "E",
          title: "Ejemplo",
          outsidePlan: outside,
          creditsValue: null,
          creditsSystem: null,
        },
      ]);
    },
  );
}
