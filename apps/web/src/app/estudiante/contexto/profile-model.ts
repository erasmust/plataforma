import type { MobilityPeriod } from "@ea/mobility";

export type ContextInstitutionOption = {
  id: string;
  code: string;
  name: string;
};

export type ContextDegreeOption = {
  id: string;
  institutionId: string;
  name: string;
};

export type ContextStudyPlanOption = {
  id: string;
  degreeId: string;
  code: string;
};

export type ContextPlanCohortOption = {
  id: string;
  degreeId: string;
  studyPlanId: string;
  academicYear: string;
};

export type ContextSelectedCourseSummary = {
  courseId: string;
  code: string | null;
  title: string | null;
  creditsValue: string | null;
  creditsSystem: string | null;
  available: boolean;
};

export type InitialStudentContext = {
  id: string;
  institutionId: string;
  degreeId: string;
  studyPlanId: string | null;
  planCohortId: string | null;
  academicYear: string | null;
  period: MobilityPeriod;
  languages: string[];
  originCourseIds: string[];
  updatedAt: string;
};

export type ProfileStep = 0 | 1 | 2 | 3 | 4;

export const PROFILE_STEP_KEYS = [
  "institution",
  "degree",
  "academicYear",
  "period",
  "languages",
] as const;

export const MOBILITY_PERIODS: readonly MobilityPeriod[] = [
  "S1",
  "S2",
  "anual",
];

export const PRESET_LANGUAGES = [
  "Español",
  "Inglés",
  "Francés",
  "Alemán",
  "Italiano",
  "Portugués",
] as const;

export type PresetLanguage = (typeof PRESET_LANGUAGES)[number];

export const ACADEMIC_YEAR_UNKNOWN = "";
export const ACADEMIC_YEAR_OTHER = "__other__";

export const MAX_LANGUAGE_LENGTH = 80;
export const MAX_LANGUAGES_COUNT = 20;

export type ProfileDraft = {
  institutionId: string;
  degreeId: string;
  studyPlanId: string;
  planCohortId: string;
  /** Preset academic year ("2026-27"), ACADEMIC_YEAR_OTHER, or ACADEMIC_YEAR_UNKNOWN. */
  academicYearChoice: string;
  /** Free-text academic year when academicYearChoice === ACADEMIC_YEAR_OTHER. */
  customAcademicYear: string;
  period: MobilityPeriod | "";
  selectedLanguages: PresetLanguage[];
  otherLanguageEnabled: boolean;
  otherLanguageText: string;
  originCourseIds: string[];
};

export type StepValidationError =
  | "chooseOption"
  | "enterAcademicYear"
  | "invalidAcademicYear"
  | "enterOtherLanguage"
  | "otherLanguageTooLong"
  | "tooManyLanguages";

export type StudentContextPayload = {
  institutionId: string;
  degreeId: string;
  studyPlanId: string | null;
  planCohortId: string | null;
  academicYear: string | null;
  period: MobilityPeriod;
  languages: string[];
  originCourseIds: string[];
};

/**
 * Formats an academic year range starting at `startYear`, e.g. 2026 -> "2026-27".
 */
export function formatAcademicYearRange(startYear: number): string {
  const next = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${next}`;
}

/**
 * Returns three consecutive upcoming academic years from `baseYear`
 * (never hardcoded to a fixed calendar year).
 */
export function suggestedAcademicYears(baseYear: number): string[] {
  return [
    formatAcademicYearRange(baseYear),
    formatAcademicYearRange(baseYear + 1),
    formatAcademicYearRange(baseYear + 2),
  ];
}

/** Normalizes "2029/30" -> "2029-30" and trims whitespace. */
export function normalizeAcademicYearInput(raw: string): string {
  return raw.trim().replace(/\s*\/\s*/g, "-");
}

/**
 * Same validation invariant as `@ea/mobility`: AAAA-AA with consecutive years.
 */
export function isValidAcademicYear(value: string): boolean {
  const normalized = normalizeAcademicYearInput(value);
  if (!/^[1-9]\d{3}-\d{2}$/.test(normalized)) return false;
  const start = Number(normalized.slice(0, 4));
  const end = Number(normalized.slice(5));
  return (start + 1) % 100 === end;
}

export function createEmptyDraft(): ProfileDraft {
  return {
    institutionId: "",
    degreeId: "",
    studyPlanId: "",
    planCohortId: "",
    academicYearChoice: ACADEMIC_YEAR_UNKNOWN,
    customAcademicYear: "",
    period: "",
    selectedLanguages: [],
    otherLanguageEnabled: false,
    otherLanguageText: "",
    originCourseIds: [],
  };
}

const PRESET_LANGUAGE_MAP = new Map<string, PresetLanguage>(
  PRESET_LANGUAGES.map((lang) => [lang.toLowerCase(), lang]),
);

/**
 * Builds a draft from an existing saved context without losing any valid value:
 * past/future academic years outside the quick presets go into «Otro curso»,
 * non-preset languages (including ones with levels like "Inglés B2") go into
 * «Otro», and studyPlanId / planCohortId / originCourseIds are all preserved.
 */
export function draftFromContext(
  context: InitialStudentContext,
  yearPresets: readonly string[],
): ProfileDraft {
  let academicYearChoice = ACADEMIC_YEAR_UNKNOWN;
  let customAcademicYear = "";
  if (context.academicYear) {
    if (yearPresets.includes(context.academicYear)) {
      academicYearChoice = context.academicYear;
    } else {
      academicYearChoice = ACADEMIC_YEAR_OTHER;
      customAcademicYear = context.academicYear;
    }
  }

  const selectedLanguages: PresetLanguage[] = [];
  const otherLanguages: string[] = [];
  for (const raw of context.languages) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const preset = PRESET_LANGUAGE_MAP.get(trimmed.toLowerCase());
    if (preset) {
      if (!selectedLanguages.includes(preset)) selectedLanguages.push(preset);
    } else {
      otherLanguages.push(trimmed);
    }
  }

  return {
    institutionId: context.institutionId,
    degreeId: context.degreeId,
    studyPlanId: context.studyPlanId ?? "",
    planCohortId: context.planCohortId ?? "",
    academicYearChoice,
    customAcademicYear,
    period: context.period,
    selectedLanguages,
    otherLanguageEnabled: otherLanguages.length > 0,
    otherLanguageText: otherLanguages.join(", "),
    originCourseIds: [...context.originCourseIds],
  };
}

export function parseCustomLanguages(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

export function resolveAcademicYear(draft: ProfileDraft): string | null {
  if (draft.academicYearChoice === ACADEMIC_YEAR_OTHER) {
    const normalized = normalizeAcademicYearInput(draft.customAcademicYear);
    return normalized || null;
  }
  return draft.academicYearChoice || null;
}

export function resolveLanguages(draft: ProfileDraft): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const preset of draft.selectedLanguages) {
    const key = preset.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(preset);
    }
  }
  if (draft.otherLanguageEnabled) {
    for (const entry of parseCustomLanguages(draft.otherLanguageText)) {
      const key = entry.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(entry);
      }
    }
  }
  return result;
}

export function validateStep(
  step: ProfileStep,
  draft: ProfileDraft,
): StepValidationError | null {
  switch (step) {
    case 0:
      return draft.institutionId ? null : "chooseOption";
    case 1:
      return draft.degreeId ? null : "chooseOption";
    case 2: {
      if (draft.academicYearChoice !== ACADEMIC_YEAR_OTHER) return null;
      const trimmed = draft.customAcademicYear.trim();
      if (!trimmed) return "enterAcademicYear";
      return isValidAcademicYear(trimmed) ? null : "invalidAcademicYear";
    }
    case 3:
      return draft.period ? null : "chooseOption";
    case 4: {
      if (!draft.otherLanguageEnabled) return null;
      const parts = parseCustomLanguages(draft.otherLanguageText);
      if (parts.length === 0) return "enterOtherLanguage";
      if (parts.some((entry) => entry.length > MAX_LANGUAGE_LENGTH)) {
        return "otherLanguageTooLong";
      }
      if (resolveLanguages(draft).length > MAX_LANGUAGES_COUNT) {
        return "tooManyLanguages";
      }
      return null;
    }
  }
}

/**
 * Returns true when switching institution would discard dependent selections
 * (degree, study plan, cohort, or selected origin courses).
 */
export function needsUniversityChangeConfirmation(
  draft: ProfileDraft,
  nextInstitutionId: string,
): boolean {
  if (!nextInstitutionId || nextInstitutionId === draft.institutionId) {
    return false;
  }
  return Boolean(
    draft.degreeId ||
      draft.studyPlanId ||
      draft.planCohortId ||
      draft.originCourseIds.length > 0,
  );
}

/**
 * Applies an institution change, clearing only selections that belong to the
 * previous institution (degree, plan, cohort, and origin courses) while
 * keeping academic year, period, and languages.
 */
export function applyUniversityChange(
  draft: ProfileDraft,
  nextInstitutionId: string,
): ProfileDraft {
  if (nextInstitutionId === draft.institutionId) return draft;
  return {
    ...draft,
    institutionId: nextInstitutionId,
    degreeId: "",
    studyPlanId: "",
    planCohortId: "",
    originCourseIds: [],
  };
}

/**
 * Returns true when switching degree within the same institution would discard
 * dependent selections (study plan or cohort).
 */
export function needsDegreeChangeConfirmation(
  draft: ProfileDraft,
  nextDegreeId: string,
): boolean {
  if (!nextDegreeId || nextDegreeId === draft.degreeId) {
    return false;
  }
  return Boolean(draft.studyPlanId || draft.planCohortId);
}

/**
 * Applies a degree change, clearing only study plan and cohort (which belong
 * to the previous degree) while preserving origin courses and other answers.
 */
export function applyDegreeChange(
  draft: ProfileDraft,
  nextDegreeId: string,
): ProfileDraft {
  if (nextDegreeId === draft.degreeId) return draft;
  return {
    ...draft,
    degreeId: nextDegreeId,
    studyPlanId: "",
    planCohortId: "",
  };
}

/**
 * Updates studyPlanId and clears planCohortId only if the previously chosen
 * cohort does not belong to the newly chosen study plan.
 */
export function applyStudyPlanChange(
  draft: ProfileDraft,
  nextStudyPlanId: string,
  planCohorts: readonly ContextPlanCohortOption[],
): ProfileDraft {
  const keepCohort =
    !draft.planCohortId ||
    planCohorts.some(
      (entry) =>
        entry.id === draft.planCohortId &&
        entry.degreeId === draft.degreeId &&
        (!nextStudyPlanId || entry.studyPlanId === nextStudyPlanId),
    );
  return {
    ...draft,
    studyPlanId: nextStudyPlanId,
    planCohortId: keepCohort ? draft.planCohortId : "",
  };
}

export function isDraftComplete(draft: ProfileDraft): boolean {
  return (
    validateStep(0, draft) === null &&
    validateStep(1, draft) === null &&
    validateStep(2, draft) === null &&
    validateStep(3, draft) === null &&
    validateStep(4, draft) === null
  );
}

export function buildContextPayload(
  draft: ProfileDraft,
): StudentContextPayload | null {
  if (!isDraftComplete(draft) || !draft.period) return null;
  return {
    institutionId: draft.institutionId,
    degreeId: draft.degreeId,
    studyPlanId: draft.studyPlanId || null,
    planCohortId: draft.planCohortId || null,
    academicYear: resolveAcademicYear(draft),
    period: draft.period,
    languages: resolveLanguages(draft),
    originCourseIds: [...draft.originCourseIds],
  };
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function isDraftEqualToContext(
  draft: ProfileDraft,
  saved: InitialStudentContext | null,
): boolean {
  if (!saved) return false;
  return (
    draft.institutionId === saved.institutionId &&
    draft.degreeId === saved.degreeId &&
    (draft.studyPlanId || null) === saved.studyPlanId &&
    (draft.planCohortId || null) === saved.planCohortId &&
    resolveAcademicYear(draft) === saved.academicYear &&
    draft.period === saved.period &&
    // In any order: the form puts the ones it lists first.
    sameStringList(
      resolveLanguages(draft).sort(),
      [...saved.languages].sort(),
    ) &&
    sameStringList(draft.originCourseIds, saved.originCourseIds)
  );
}
