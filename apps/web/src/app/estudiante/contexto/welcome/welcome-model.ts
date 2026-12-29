import type { SelectableOriginCourse } from "../../asignaturas/courses-model";
import {
  ACADEMIC_YEAR_OTHER,
  ACADEMIC_YEAR_UNKNOWN,
  applyDegreeChange,
  applyUniversityChange,
  type ContextDegreeOption,
  type ContextPlanCohortOption,
  type ContextStudyPlanOption,
  MOBILITY_PERIODS,
  needsUniversityChangeConfirmation,
  PRESET_LANGUAGES,
  type ProfileDraft,
  resolveAcademicYear,
  type StepValidationError,
  validateStep,
} from "../profile-model";

/** Screens of the welcome, in order. They are the values of `?paso=`. */
export const WELCOME_SCREENS = [
  "universidad",
  "titulacion",
  "cuando",
  "asignaturas",
] as const;

export type WelcomeScreen = (typeof WELCOME_SCREENS)[number];

export const WELCOME_STEPS = 3;

/** University and degree are the two halves of the first step. */
export function stepOfScreen(screen: WelcomeScreen): number {
  return Math.max(1, WELCOME_SCREENS.indexOf(screen));
}

/** Only universities where a student can find a degree. */
export function institutionsWithDegrees<T extends { id: string }>(
  institutions: readonly T[],
  degrees: readonly ContextDegreeOption[],
): T[] {
  const withDegrees = new Set(degrees.map((entry) => entry.institutionId));
  return institutions.filter((entry) => withDegrees.has(entry.id));
}

/** Proposes the degree when the university has only one; the student confirms. */
export function chooseInstitution(
  draft: ProfileDraft,
  institutionId: string,
  degrees: readonly ContextDegreeOption[],
): ProfileDraft {
  if (institutionId === draft.institutionId) return draft;
  const next = applyUniversityChange(draft, institutionId);
  const own = degrees.filter((entry) => entry.institutionId === institutionId);
  return own.length === 1 && own[0] ? applyDegreeChange(next, own[0].id) : next;
}

/**
 * Whether another university would clear answers. A degree that was only
 * proposed is not one yet, so looking through the list does not ask.
 */
export function institutionChangeLosesAnswers(
  draft: ProfileDraft,
  nextInstitutionId: string,
  confirmedDegreeId: string,
  degrees: readonly ContextDegreeOption[],
): boolean {
  const own = degrees.filter(
    (entry) => entry.institutionId === draft.institutionId,
  );
  const proposed = own.length === 1 && draft.degreeId !== confirmedDegreeId;
  return needsUniversityChangeConfirmation(
    proposed ? { ...draft, degreeId: "" } : draft,
    nextInstitutionId,
  );
}

/** What is wrong with the answers about when to go, in the order shown. */
export function validateWhen(draft: ProfileDraft): StepValidationError | null {
  return (
    validateStep(3, draft) ?? validateStep(2, draft) ?? validateStep(4, draft)
  );
}

/**
 * The screen to show for `?paso=`. An address never skips an answer: without
 * them it starts again from the first one missing.
 * Nor does it move on by itself: `reached` is the last screen opened by the
 * student, and answering in one does not open the next.
 */
export function resolveScreen(
  requested: string | null,
  draft: ProfileDraft,
  confirmedDegreeId: string,
  first: WelcomeScreen,
  reached: WelcomeScreen,
): WelcomeScreen {
  const furthest = !draft.institutionId
    ? 0
    : !draft.degreeId || draft.degreeId !== confirmedDegreeId
      ? 1
      : validateWhen(draft)
        ? 2
        : 3;
  const asked = WELCOME_SCREENS.indexOf(requested as WelcomeScreen);
  const index = asked < 0 ? WELCOME_SCREENS.indexOf(first) : asked;
  return (
    WELCOME_SCREENS[
      Math.min(index, furthest, WELCOME_SCREENS.indexOf(reached))
    ] ?? first
  );
}

/** What a reload brings back. */
export type WelcomeAnswers = {
  draft: ProfileDraft;
  confirmedDegreeId: string;
  reached: WelcomeScreen;
};

/**
 * Where to go on when the student comes back to the home, whose address names
 * no screen, with answers kept in this tab. Null to stay: an address that
 * names one is respected, and with nothing answered the first one is right.
 */
export function resumeScreen(
  requested: string | null,
  answers: WelcomeAnswers | null,
  first: WelcomeScreen,
): WelcomeScreen | null {
  if (requested !== null || !answers) return null;
  const { draft, confirmedDegreeId, reached } = answers;
  const last = resolveScreen(reached, draft, confirmedDegreeId, first, reached);
  return last === first ? null : last;
}

const ANSWERS_VERSION = 1;

export function storeAnswers(
  accountId: string,
  answers: WelcomeAnswers,
): string {
  return JSON.stringify({ version: ANSWERS_VERSION, accountId, ...answers });
}

/**
 * The stored answers of this account, only as far as they are still offered.
 * Null when there are none to bring back: of another account, or unreadable.
 */
export function restoreAnswers(
  stored: string | null,
  accountId: string,
  offered: {
    institutions: readonly { id: string }[];
    degrees: readonly ContextDegreeOption[];
    studyPlans: readonly ContextStudyPlanOption[];
    planCohorts: readonly ContextPlanCohortOption[];
    yearPresets: readonly string[];
  },
): WelcomeAnswers | null {
  let value: Partial<Record<string, unknown>> | null;
  try {
    value = JSON.parse(stored ?? "null");
  } catch {
    return null;
  }
  if (value?.version !== ANSWERS_VERSION || value.accountId !== accountId)
    return null;
  const raw = (value.draft ?? {}) as Partial<Record<string, unknown>>;
  const text = (key: string) =>
    typeof raw[key] === "string" ? (raw[key] as string) : "";
  const list = (key: string) =>
    Array.isArray(raw[key])
      ? (raw[key] as unknown[]).filter((v) => typeof v === "string")
      : [];

  const institution = offered.institutions.find(
    (i) => i.id === text("institutionId"),
  );
  if (!institution) return null;
  const degree = offered.degrees.find(
    (d) => d.id === text("degreeId") && d.institutionId === institution.id,
  );
  const plan = offered.studyPlans.find(
    (p) => p.id === text("studyPlanId") && p.degreeId === degree?.id,
  );
  // The cohort can be chosen without its plan, among those of the degree.
  const cohort = offered.planCohorts.find(
    (c) =>
      c.id === text("planCohortId") &&
      c.degreeId === degree?.id &&
      (!text("studyPlanId") || c.studyPlanId === plan?.id),
  );
  const year = text("academicYearChoice");
  const languages = list("selectedLanguages");
  return {
    draft: {
      institutionId: institution.id,
      degreeId: degree?.id ?? "",
      studyPlanId: plan?.id ?? "",
      planCohortId: cohort?.id ?? "",
      academicYearChoice:
        year === ACADEMIC_YEAR_OTHER || offered.yearPresets.includes(year)
          ? year
          : ACADEMIC_YEAR_UNKNOWN,
      customAcademicYear: text("customAcademicYear"),
      period: MOBILITY_PERIODS.find((p) => p === raw.period) ?? "",
      selectedLanguages: PRESET_LANGUAGES.filter((l) => languages.includes(l)),
      otherLanguageEnabled: raw.otherLanguageEnabled === true,
      otherLanguageText: text("otherLanguageText"),
      // The ones no longer published are left out when the list loads.
      originCourseIds: degree ? list("originCourseIds") : [],
    },
    confirmedDegreeId:
      degree && value.confirmedDegreeId === degree.id ? degree.id : "",
    reached:
      WELCOME_SCREENS.find((s) => s === value.reached) ?? WELCOME_SCREENS[0],
  };
}

/** Address of the published courses for these answers; also identifies them. */
export function coursesQuery(draft: ProfileDraft): string {
  const params = new URLSearchParams({
    institutionId: draft.institutionId,
    degreeId: draft.degreeId,
  });
  if (draft.studyPlanId) params.set("studyPlanId", draft.studyPlanId);
  if (draft.planCohortId) params.set("planCohortId", draft.planCohortId);
  const year = resolveAcademicYear(draft);
  if (year) params.set("academicYear", year);
  return params.toString();
}

/** Keeps the chosen courses that the catalogue still offers. */
export function keepOffered(
  selectedIds: readonly string[],
  courses: readonly SelectableOriginCourse[],
): string[] {
  const offered = new Set(courses.map((course) => course.courseId));
  return selectedIds.filter((id) => offered.has(id));
}
