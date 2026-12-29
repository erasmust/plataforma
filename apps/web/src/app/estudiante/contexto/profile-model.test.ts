import { describe, expect, it } from "vitest";
import {
  ACADEMIC_YEAR_OTHER,
  ACADEMIC_YEAR_UNKNOWN,
  applyDegreeChange,
  applyStudyPlanChange,
  applyUniversityChange,
  buildContextPayload,
  createEmptyDraft,
  draftFromContext,
  type InitialStudentContext,
  isDraftComplete,
  isDraftEqualToContext,
  isValidAcademicYear,
  needsDegreeChangeConfirmation,
  needsUniversityChangeConfirmation,
  resolveAcademicYear,
  resolveLanguages,
  suggestedAcademicYears,
  validateStep,
} from "./profile-model";

const YEAR_PRESETS = suggestedAcademicYears(2026);

const EXISTING: InitialStudentContext = {
  id: "ctx-1",
  institutionId: "inst-1",
  degreeId: "deg-1",
  studyPlanId: "plan-1",
  planCohortId: "cohort-1",
  academicYear: "2027-28",
  period: "S2",
  languages: ["Inglés", "Polaco"],
  originCourseIds: ["course-1", "course-2"],
  updatedAt: "2026-12-10T10:00:00.000Z",
};

describe("profile-model (M6-12)", () => {
  it("computes consecutive academic year suggestions and validates AAAA-AA", () => {
    expect(YEAR_PRESETS).toEqual(["2026-27", "2027-28", "2028-29"]);
    expect(isValidAcademicYear("2026-27")).toBe(true);
    expect(isValidAcademicYear("2029/30")).toBe(true);
    expect(isValidAcademicYear("2099-00")).toBe(true);
    expect(isValidAcademicYear("2026-28")).toBe(false);
    expect(isValidAcademicYear("26-27")).toBe(false);
    expect(isValidAcademicYear("")).toBe(false);
  });

  it("preserves existing valid values including future years, custom languages, plan, cohort and courses", () => {
    const customContext: InitialStudentContext = {
      ...EXISTING,
      academicYear: "2030-31",
      languages: ["Inglés", "Inglés B2", "Italiano A2"],
    };
    const draft = draftFromContext(customContext, YEAR_PRESETS);

    expect(draft.academicYearChoice).toBe(ACADEMIC_YEAR_OTHER);
    expect(draft.customAcademicYear).toBe("2030-31");
    expect(draft.selectedLanguages).toEqual(["Inglés"]);
    expect(draft.otherLanguageEnabled).toBe(true);
    expect(draft.otherLanguageText).toBe("Inglés B2, Italiano A2");
    expect(draft.studyPlanId).toBe("plan-1");
    expect(draft.planCohortId).toBe("cohort-1");
    expect(draft.originCourseIds).toEqual(["course-1", "course-2"]);

    expect(isDraftEqualToContext(draft, customContext)).toBe(true);
    expect(buildContextPayload(draft)).toEqual({
      institutionId: "inst-1",
      degreeId: "deg-1",
      studyPlanId: "plan-1",
      planCohortId: "cohort-1",
      academicYear: "2030-31",
      period: "S2",
      languages: ["Inglés", "Inglés B2", "Italiano A2"],
      originCourseIds: ["course-1", "course-2"],
    });
  });

  it("does not take the languages in another order for a change", () => {
    const saved = { ...EXISTING, languages: ["Polaco", "Inglés", "Español"] };
    const draft = draftFromContext(saved, YEAR_PRESETS);
    expect(isDraftEqualToContext(draft, saved)).toBe(true);
    expect(
      isDraftEqualToContext({ ...draft, selectedLanguages: ["Inglés"] }, saved),
    ).toBe(false);
  });

  it("matches preset academic years and handles null academicYear cleanly", () => {
    const withPreset = draftFromContext(EXISTING, YEAR_PRESETS);
    expect(withPreset.academicYearChoice).toBe("2027-28");
    expect(withPreset.customAcademicYear).toBe("");
    expect(resolveAcademicYear(withPreset)).toBe("2027-28");

    const withoutYear = draftFromContext(
      { ...EXISTING, academicYear: null },
      YEAR_PRESETS,
    );
    expect(withoutYear.academicYearChoice).toBe(ACADEMIC_YEAR_UNKNOWN);
    expect(resolveAcademicYear(withoutYear)).toBeNull();
  });

  it("validates each step without auto-filling required choices", () => {
    const empty = createEmptyDraft();
    expect(validateStep(0, empty)).toBe("chooseOption");
    expect(validateStep(1, empty)).toBe("chooseOption");
    expect(validateStep(2, empty)).toBeNull();
    expect(validateStep(3, empty)).toBe("chooseOption");
    expect(validateStep(4, empty)).toBeNull();
    expect(isDraftComplete(empty)).toBe(false);

    expect(
      validateStep(2, {
        ...empty,
        academicYearChoice: ACADEMIC_YEAR_OTHER,
        customAcademicYear: " ",
      }),
    ).toBe("enterAcademicYear");
    expect(
      validateStep(2, {
        ...empty,
        academicYearChoice: ACADEMIC_YEAR_OTHER,
        customAcademicYear: "2028-30",
      }),
    ).toBe("invalidAcademicYear");
    expect(
      validateStep(2, {
        ...empty,
        academicYearChoice: ACADEMIC_YEAR_OTHER,
        customAcademicYear: "2029-30",
      }),
    ).toBeNull();

    expect(
      validateStep(4, {
        ...empty,
        otherLanguageEnabled: true,
        otherLanguageText: "   ",
      }),
    ).toBe("enterOtherLanguage");
    expect(
      validateStep(4, {
        ...empty,
        otherLanguageEnabled: true,
        otherLanguageText: "a".repeat(81),
      }),
    ).toBe("otherLanguageTooLong");
    expect(
      validateStep(4, {
        ...empty,
        otherLanguageEnabled: true,
        otherLanguageText: "Sueco, Neerlandés",
      }),
    ).toBeNull();
  });

  it("deduplicates preset and custom languages case-insensitively", () => {
    const draft = {
      ...createEmptyDraft(),
      selectedLanguages: ["Inglés" as const, "Español" as const],
      otherLanguageEnabled: true,
      otherLanguageText: "inglés, Polaco, polaco, Sueco",
    };
    expect(resolveLanguages(draft)).toEqual([
      "Inglés",
      "Español",
      "Polaco",
      "Sueco",
    ]);
  });

  it("asks confirmation before discarding dependent selections on university change", () => {
    const empty = createEmptyDraft();
    expect(needsUniversityChangeConfirmation(empty, "inst-1")).toBe(false);

    const onlyUni = { ...empty, institutionId: "inst-1" };
    expect(needsUniversityChangeConfirmation(onlyUni, "inst-2")).toBe(false);

    const withDegree = { ...onlyUni, degreeId: "deg-1" };
    expect(needsUniversityChangeConfirmation(withDegree, "inst-1")).toBe(false);
    expect(needsUniversityChangeConfirmation(withDegree, "inst-2")).toBe(true);

    const full = draftFromContext(EXISTING, YEAR_PRESETS);
    expect(needsUniversityChangeConfirmation(full, "inst-2")).toBe(true);

    const changed = applyUniversityChange(full, "inst-2");
    expect(changed.institutionId).toBe("inst-2");
    expect(changed.degreeId).toBe("");
    expect(changed.studyPlanId).toBe("");
    expect(changed.planCohortId).toBe("");
    expect(changed.originCourseIds).toEqual([]);
    // Non-dependent answers are preserved.
    expect(changed.academicYearChoice).toBe("2027-28");
    expect(changed.period).toBe("S2");
    expect(changed.selectedLanguages).toEqual(["Inglés"]);
    expect(changed.otherLanguageText).toBe("Polaco");
  });

  it("asks confirmation on degree change only when plan or cohort would be cleared, and preserves courses", () => {
    const noPlan = draftFromContext(
      { ...EXISTING, studyPlanId: null, planCohortId: null },
      YEAR_PRESETS,
    );
    expect(needsDegreeChangeConfirmation(noPlan, "deg-2")).toBe(false);

    const withPlan = draftFromContext(EXISTING, YEAR_PRESETS);
    expect(needsDegreeChangeConfirmation(withPlan, "deg-1")).toBe(false);
    expect(needsDegreeChangeConfirmation(withPlan, "deg-2")).toBe(true);

    const changed = applyDegreeChange(withPlan, "deg-2");
    expect(changed.degreeId).toBe("deg-2");
    expect(changed.studyPlanId).toBe("");
    expect(changed.planCohortId).toBe("");
    expect(changed.originCourseIds).toEqual(["course-1", "course-2"]);
  });

  it("keeps cohort only when compatible with the selected study plan", () => {
    const cohorts = [
      {
        id: "cohort-1",
        degreeId: "deg-1",
        studyPlanId: "plan-1",
        academicYear: "2025-26",
      },
      {
        id: "cohort-2",
        degreeId: "deg-1",
        studyPlanId: "plan-2",
        academicYear: "2026-27",
      },
    ];
    const draft = draftFromContext(EXISTING, YEAR_PRESETS);
    expect(applyStudyPlanChange(draft, "plan-1", cohorts).planCohortId).toBe(
      "cohort-1",
    );
    expect(applyStudyPlanChange(draft, "plan-2", cohorts).planCohortId).toBe(
      "",
    );
    expect(applyStudyPlanChange(draft, "", cohorts).planCohortId).toBe(
      "cohort-1",
    );
  });

  it("preserves selected courses when editing unrelated profile fields", () => {
    const draft = draftFromContext(EXISTING, YEAR_PRESETS);
    const edited = { ...draft, period: "anual" as const };
    expect(isDraftEqualToContext(edited, EXISTING)).toBe(false);
    expect(buildContextPayload(edited)?.originCourseIds).toEqual([
      "course-1",
      "course-2",
    ]);
  });
});
