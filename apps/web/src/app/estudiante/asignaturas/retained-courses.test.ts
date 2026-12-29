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

it("puts a choice the catalogue does not name outside the known plan, as the plan page does", async () => {
  vi.stubGlobal("React", React);
  data.context.mockResolvedValue({
    ok: true,
    context: {
      institutionId: "issuer",
      degreeId: "degree",
      studyPlanId: current.id,
      originCourseIds: ["unknown", "outside", "member"],
      academicYear: "2031-32",
      updatedAt: new Date(0),
    },
  });
  data.plans.mockResolvedValue({
    plans: [current, other],
    institution: { name: "Universidad de Ejemplo" },
  });
  data.choices.mockResolvedValue([]);
  data.members.mockImplementation(async (planId: string) =>
    planId === current.id
      ? [{ course: { id: "member" } }]
      : [{ course: { id: "outside" } }],
  );
  data.summaries.mockResolvedValue([
    {
      courseId: "member",
      code: "M",
      title: "Ejemplo del plan",
      creditsValue: "3",
      creditsSystem: "ECTS",
    },
    {
      courseId: "outside",
      code: "O",
      title: "Ejemplo de otro plan",
      creditsValue: "6",
      creditsSystem: "ECTS",
    },
  ]);

  const result = await StudentOriginCoursesPage();

  expect(result.props.courses).toEqual([]);
  expect(result.props.initialSelection).toEqual([
    "unknown",
    "outside",
    "member",
  ]);
  expect(result.props.unavailableCourses).toEqual([
    {
      courseId: "unknown",
      code: null,
      title: null,
      outsidePlan: true,
      planUnknown: false,
      creditsValue: null,
      creditsSystem: null,
    },
    {
      courseId: "outside",
      code: "O",
      title: "Ejemplo de otro plan",
      outsidePlan: true,
      planUnknown: false,
      creditsValue: null,
      creditsSystem: null,
    },
    {
      courseId: "member",
      code: "M",
      title: "Ejemplo del plan",
      outsidePlan: false,
      planUnknown: false,
      creditsValue: null,
      creditsSystem: null,
    },
  ]);
});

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
    {
      name: "unknown scope",
      plans: [],
      selected: null,
      outside: false,
      unknown: true,
    },
    {
      name: "unresolved version",
      plans: [other],
      selected: "unknown",
      outside: false,
      unknown: true,
    },
    {
      name: "a plan without courses yet",
      plans: [current],
      selected: "current",
      outside: false,
      unknown: true,
      empty: true,
    },
    {
      name: "one degree plan covers the choice",
      plans: [other, current],
      selected: null,
      outside: false,
    },
  ])(
    `retains a choice with institutional credits ${creditsValue} and $name`,
    async ({ plans, selected, outside, unknown = false, empty = false }) => {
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
      data.members.mockImplementation(async (id: string) =>
        empty
          ? []
          : [{ course: { id: id === "current" ? "retained" : "another" } }],
      );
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
          planUnknown: unknown,
          creditsValue: null,
          creditsSystem: null,
        },
      ]);
    },
  );
}
