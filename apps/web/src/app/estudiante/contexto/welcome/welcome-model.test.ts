import { containsForbiddenAcademicStatusTerm } from "@ea/mobility";
import { describe, expect, it } from "vitest";
import es from "../../../../../messages/es.json";
import type { SelectableOriginCourse } from "../../asignaturas/courses-model";
import { createEmptyDraft, type ProfileDraft } from "../profile-model";
import {
  chooseInstitution,
  coursesQuery,
  institutionChangeLosesAnswers,
  institutionsWithDegrees,
  keepOffered,
  resolveScreen,
  restoreAnswers,
  resumeScreen,
  stepOfScreen,
  storeAnswers,
  validateWhen,
} from "./welcome-model";

const degrees = [
  { id: "a1", institutionId: "a", name: "Grado A1" },
  { id: "b1", institutionId: "b", name: "Grado B1" },
  { id: "b2", institutionId: "b", name: "Grado B2" },
];

const draft = (values: Partial<ProfileDraft> = {}): ProfileDraft => ({
  ...createEmptyDraft(),
  ...values,
});

describe("welcome model (M6-26)", () => {
  it("offers only universities with degrees", () => {
    expect(
      institutionsWithDegrees([{ id: "a" }, { id: "b" }, { id: "c" }], degrees),
    ).toEqual([{ id: "a" }, { id: "b" }]);
  });

  it("counts university and degree as one step", () => {
    expect(
      (["universidad", "titulacion", "cuando", "asignaturas"] as const).map(
        stepOfScreen,
      ),
    ).toEqual([1, 1, 2, 3]);
  });

  it("proposes the degree only when there is a single one", () => {
    expect(chooseInstitution(draft(), "a", degrees).degreeId).toBe("a1");
    expect(chooseInstitution(draft(), "b", degrees).degreeId).toBe("");
  });

  it("asks before a university change clears an answer, not a proposal", () => {
    const proposed = chooseInstitution(draft(), "a", degrees);
    const asks = (current: ProfileDraft, confirmed: string) =>
      institutionChangeLosesAnswers(current, "b", confirmed, degrees);
    expect(asks(draft(), "")).toBe(false);
    expect(asks(proposed, "")).toBe(false);
    expect(asks({ ...proposed, studyPlanId: "p" }, "")).toBe(true);
    expect(asks({ ...proposed, originCourseIds: ["x"] }, "")).toBe(true);
    expect(asks(proposed, "a1")).toBe(true);
    expect(
      institutionChangeLosesAnswers(
        draft({ institutionId: "b", degreeId: "b1" }),
        "a",
        "",
        degrees,
      ),
    ).toBe(true);
    expect(institutionChangeLosesAnswers(proposed, "a", "a1", degrees)).toBe(
      false,
    );
  });

  it("keeps the other answers when the university changes", () => {
    const next = chooseInstitution(
      draft({
        institutionId: "a",
        degreeId: "a1",
        studyPlanId: "p",
        period: "S1",
        academicYearChoice: "2027-28",
        selectedLanguages: ["Inglés"],
        originCourseIds: ["x"],
      }),
      "b",
      degrees,
    );
    expect(next).toMatchObject({
      institutionId: "b",
      degreeId: "",
      studyPlanId: "",
      originCourseIds: [],
      period: "S1",
      academicYearChoice: "2027-28",
      selectedLanguages: ["Inglés"],
    });
  });

  it("requires the period but neither the year nor the languages", () => {
    expect(validateWhen(draft())).toBe("chooseOption");
    expect(validateWhen(draft({ period: "S2" }))).toBeNull();
  });

  it("never skips an unanswered or unconfirmed question", () => {
    const answers = draft({
      institutionId: "a",
      degreeId: "a1",
      period: "S1",
    });
    const at = (asked: string | null, value: ProfileDraft, confirmed = "") =>
      resolveScreen(asked, value, confirmed, "universidad", "asignaturas");
    expect(at("asignaturas", draft())).toBe("universidad");
    // A proposed degree is not an answer until the student confirms it.
    expect(at("asignaturas", answers)).toBe("titulacion");
    expect(at("asignaturas", { ...answers, period: "" }, "a1")).toBe("cuando");
    expect(at("asignaturas", answers, "a1")).toBe("asignaturas");
    expect(at("titulacion", answers, "a1")).toBe("titulacion");
    expect(at("otra-cosa", answers, "a1")).toBe("universidad");
    // Answering does not open the next screen, whatever the address says.
    expect(
      resolveScreen(
        "asignaturas",
        draft({ institutionId: "b" }),
        "",
        "universidad",
        "universidad",
      ),
    ).toBe("universidad");
  });

  it("asks for the courses of exactly these studies", () => {
    expect(coursesQuery(draft({ institutionId: "a", degreeId: "a1" }))).toBe(
      "institutionId=a&degreeId=a1",
    );
    expect(
      coursesQuery(
        draft({
          institutionId: "a",
          degreeId: "a1",
          studyPlanId: "p",
          planCohortId: "c",
          academicYearChoice: "2027-28",
        }),
      ),
    ).toBe(
      "institutionId=a&degreeId=a1&studyPlanId=p&planCohortId=c&academicYear=2027-28",
    );
  });

  it("drops chosen courses the catalogue no longer offers", () => {
    const courses = [{ courseId: "x" }] as SelectableOriginCourse[];
    expect(keepOffered(["y", "x"], courses)).toEqual(["x"]);
  });

  it("never uses academic endorsement terms", () => {
    for (const [key, value] of Object.entries(es.StudentWelcome)) {
      expect(containsForbiddenAcademicStatusTerm(value), key).toBe(false);
    }
  });
});

describe("coming back to the home halfway through", () => {
  const answers = {
    draft: draft({ institutionId: "b", degreeId: "b1" }),
    confirmedDegreeId: "b1",
    reached: "cuando" as const,
  };

  it("goes on where the student was", () => {
    expect(resumeScreen(null, answers, "universidad")).toBe("cuando");
  });

  it("respects an address that names a screen, and an empty welcome", () => {
    expect(resumeScreen("universidad", answers, "universidad")).toBeNull();
    expect(resumeScreen(null, null, "universidad")).toBeNull();
    expect(
      resumeScreen(null, { ...answers, reached: "universidad" }, "universidad"),
    ).toBeNull();
  });

  it("never skips an answer that is no longer there", () => {
    expect(
      resumeScreen(null, { ...answers, confirmedDegreeId: "" }, "universidad"),
    ).toBe("titulacion");
  });
});

describe("the answers a reload brings back", () => {
  const offered = {
    institutions: [{ id: "a" }, { id: "b" }],
    degrees,
    studyPlans: [{ id: "p1", degreeId: "b1", code: "P1" }],
    planCohorts: [
      { id: "c1", degreeId: "b1", studyPlanId: "p1", academicYear: "2024-25" },
    ],
    yearPresets: ["2027-28"],
  };
  const answers = {
    draft: draft({
      institutionId: "b",
      degreeId: "b1",
      studyPlanId: "p1",
      planCohortId: "c1",
      academicYearChoice: "2027-28",
      period: "S1",
      selectedLanguages: ["Inglés"],
      originCourseIds: ["course"],
    }),
    confirmedDegreeId: "b1",
    reached: "asignaturas" as const,
  };
  const stored = storeAnswers("ana", answers);

  it("are the same ones, for the same account only", () => {
    expect(restoreAnswers(stored, "ana", offered)).toEqual(answers);
    expect(restoreAnswers(stored, "luis", offered)).toBeNull();
  });

  it("keep a cohort that was chosen without its plan", () => {
    const alone = {
      ...answers,
      draft: { ...answers.draft, studyPlanId: "" },
    };
    expect(restoreAnswers(storeAnswers("ana", alone), "ana", offered)).toEqual(
      alone,
    );
    expect(
      restoreAnswers(storeAnswers("ana", alone), "ana", {
        ...offered,
        planCohorts: [],
      })?.draft.planCohortId,
    ).toBe("");
  });

  it("leave out what is not offered any more", () => {
    expect(
      restoreAnswers(stored, "ana", { ...offered, studyPlans: [] })?.draft,
    ).toMatchObject({ degreeId: "b1", studyPlanId: "", planCohortId: "" });
    expect(
      restoreAnswers(stored, "ana", { ...offered, degrees: [] }),
    ).toMatchObject({
      draft: { institutionId: "b", degreeId: "", originCourseIds: [] },
      confirmedDegreeId: "",
    });
    expect(
      restoreAnswers(stored, "ana", { ...offered, institutions: [] }),
    ).toBeNull();
    expect(
      restoreAnswers(stored, "ana", { ...offered, yearPresets: [] })?.draft
        .academicYearChoice,
    ).toBe("");
  });

  it("are none when what is stored cannot be read", () => {
    for (const value of [null, "", "{", "3", "[]", '{"version":1}'])
      expect(restoreAnswers(value, "ana", offered)).toBeNull();
    expect(
      restoreAnswers(
        '{"version":1,"accountId":"ana","draft":{"institutionId":"b","period":"nunca","selectedLanguages":7,"originCourseIds":[1]},"reached":"x"}',
        "ana",
        offered,
      ),
    ).toEqual({
      draft: draft({ institutionId: "b" }),
      confirmedDegreeId: "",
      reached: "universidad",
    });
  });
});
