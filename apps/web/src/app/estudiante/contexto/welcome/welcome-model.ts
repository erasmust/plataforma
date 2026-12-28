import type { SelectableOriginCourse } from "../../asignaturas/courses-model";
import {
  applyDegreeChange,
  applyUniversityChange,
  type ContextDegreeOption,
  needsUniversityChangeConfirmation,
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
 * The screen to show for `?paso=`. An address never skips an answer: after a
 * reload the answers are gone, so it starts again from the first one missing.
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
