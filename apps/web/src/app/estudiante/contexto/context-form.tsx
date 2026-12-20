"use client";

import type { MobilityPeriod } from "@ea/mobility";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  FormErrorSummary,
  type FormErrors,
} from "../../../components/form-error";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import {
  ACADEMIC_YEAR_OTHER,
  ACADEMIC_YEAR_UNKNOWN,
  applyDegreeChange,
  applyStudyPlanChange,
  applyUniversityChange,
  buildContextPayload,
  type ContextDegreeOption,
  type ContextInstitutionOption,
  type ContextPlanCohortOption,
  type ContextSelectedCourseSummary,
  type ContextStudyPlanOption,
  createEmptyDraft,
  draftFromContext,
  type InitialStudentContext,
  isDraftEqualToContext,
  MOBILITY_PERIODS,
  needsDegreeChangeConfirmation,
  needsUniversityChangeConfirmation,
  PRESET_LANGUAGES,
  PROFILE_STEP_KEYS,
  type PresetLanguage,
  type ProfileDraft,
  type ProfileStep,
  resolveAcademicYear,
  resolveLanguages,
  type StepValidationError,
  suggestedAcademicYears,
  validateStep,
} from "./profile-model";

export type {
  ContextDegreeOption,
  ContextInstitutionOption,
  ContextPlanCohortOption,
  ContextSelectedCourseSummary,
  ContextStudyPlanOption,
  InitialStudentContext,
} from "./profile-model";

type Screen = "step" | "review" | "profile";

type PendingChange =
  | { kind: "university"; nextId: string }
  | { kind: "degree"; nextId: string };

const SELECT_CLASS =
  "flex h-10 w-full rounded-md border border-input bg-surface px-3 py-2 text-sm text-foreground ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

const OPTION_CARD_CLASS =
  "flex min-h-11 cursor-pointer items-center gap-3 rounded-[8px] border border-input bg-surface px-3.5 py-2.5 text-left transition-colors hover:bg-stone has-[:checked]:border-accent-text has-[:checked]:bg-burgundy-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring";

const PILL_CLASS =
  "inline-flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[8px] border border-input bg-surface px-3.5 py-2 text-sm font-medium transition-colors hover:bg-stone has-[:checked]:border-accent-text has-[:checked]:bg-burgundy-soft has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring";

const LINK_CLASS =
  "rounded-sm text-sm font-semibold text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function CheckIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.5 8.4l3 3 6-6.4" />
    </svg>
  );
}

function ArrowLeftIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M13 8H3M6.5 4.5 3 8l3.5 3.5" />
    </svg>
  );
}

function ArrowRightIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M3 8h10M9.5 4.5 13 8l-3.5 3.5" />
    </svg>
  );
}

function parseContextResponse(raw: unknown): InitialStudentContext | null {
  if (!raw || typeof raw !== "object") return null;
  const ctx = raw as Partial<InitialStudentContext>;
  if (
    typeof ctx.id !== "string" ||
    typeof ctx.institutionId !== "string" ||
    typeof ctx.degreeId !== "string" ||
    (ctx.period !== "S1" && ctx.period !== "S2" && ctx.period !== "anual")
  ) {
    return null;
  }
  return {
    id: ctx.id,
    institutionId: ctx.institutionId,
    degreeId: ctx.degreeId,
    studyPlanId: typeof ctx.studyPlanId === "string" ? ctx.studyPlanId : null,
    planCohortId:
      typeof ctx.planCohortId === "string" ? ctx.planCohortId : null,
    academicYear:
      typeof ctx.academicYear === "string" ? ctx.academicYear : null,
    period: ctx.period,
    languages: Array.isArray(ctx.languages)
      ? ctx.languages.filter((x): x is string => typeof x === "string")
      : [],
    originCourseIds: Array.isArray(ctx.originCourseIds)
      ? ctx.originCourseIds.filter((x): x is string => typeof x === "string")
      : [],
    updatedAt:
      typeof ctx.updatedAt === "string"
        ? ctx.updatedAt
        : new Date().toISOString(),
  };
}

export function StudentContextForm({
  initialContext,
  institutions,
  degrees,
  studyPlans,
  planCohorts,
  selectedCourses,
  baseYear,
}: {
  initialContext: InitialStudentContext | null;
  institutions: readonly ContextInstitutionOption[];
  degrees: readonly ContextDegreeOption[];
  studyPlans: readonly ContextStudyPlanOption[];
  planCohorts: readonly ContextPlanCohortOption[];
  selectedCourses: readonly ContextSelectedCourseSummary[];
  baseYear: number;
}) {
  const router = useRouter();
  const t = useTranslations("StudentContext");
  const tCourses = useTranslations("StudentCourses");

  const yearPresets = useMemo(
    () => suggestedAcademicYears(baseYear),
    [baseYear],
  );

  const [saved, setSaved] = useState<InitialStudentContext | null>(
    initialContext,
  );
  const [draft, setDraft] = useState<ProfileDraft>(() =>
    initialContext
      ? draftFromContext(initialContext, yearPresets)
      : createEmptyDraft(),
  );
  const [screen, setScreen] = useState<Screen>(
    initialContext ? "profile" : "step",
  );
  const [step, setStep] = useState<ProfileStep>(0);
  const [fromReview, setFromReview] = useState(false);

  const [institutionQuery, setInstitutionQuery] = useState("");
  const [stepError, setStepError] = useState<StepValidationError | null>(null);
  const [saveErrors, setSaveErrors] = useState<FormErrors | null>(null);
  const [saveConflict, setSaveConflict] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pendingChange, setPendingChange] = useState<PendingChange | null>(
    null,
  );

  // Self-deletion state.
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteErrors, setDeleteErrors] = useState<FormErrors | null>(null);

  // Legacy `#asignaturas` bookmark forwarding: when a student with a saved
  // profile visits `/estudiante/contexto#asignaturas`, open the dedicated selector.
  useEffect(() => {
    if (saved && window.location.hash === "#asignaturas") {
      router.replace("/estudiante/asignaturas");
    }
  }, [saved, router]);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const [focusTrigger, setFocusTrigger] = useState(0);
  const stageFormRef = useRef<HTMLFormElement>(null);
  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const pendingChangeKindRef = useRef<PendingChange["kind"] | null>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);
  const deleteCancelRef = useRef<HTMLButtonElement>(null);
  const deleteFocusTargetRef = useRef<"cancel" | "trigger" | null>(null);

  const navigateStage = useCallback(
    (nextScreen: Screen, nextStep?: ProfileStep) => {
      setStepError(null);
      setSaveErrors(null);
      if (nextStep !== undefined) setStep(nextStep);
      setScreen(nextScreen);
      setFocusTrigger((count) => count + 1);
    },
    [],
  );

  useEffect(() => {
    if (focusTrigger === 0) return;
    headingRef.current?.focus({ preventScroll: true });
  }, [focusTrigger]);

  const restorePendingChangeFocus = useCallback(
    (kind: PendingChange["kind"]) => {
      const checked = stageFormRef.current?.querySelector<HTMLInputElement>(
        'input[type="radio"]:checked',
      );
      if (checked) {
        checked.focus();
        return;
      }
      if (kind === "university") {
        stageFormRef.current
          ?.querySelector<HTMLInputElement>("#institution-filter")
          ?.focus();
      }
    },
    [],
  );

  // Open/close the native confirmation dialog when pendingChange toggles, and
  // restore focus only after dialog.close() clears modal inertness.
  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (!dialog) return;
    if (pendingChange) {
      pendingChangeKindRef.current = pendingChange.kind;
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      const closedKind = pendingChangeKindRef.current;
      pendingChangeKindRef.current = null;
      dialog.close();
      if (closedKind) {
        restorePendingChangeFocus(closedKind);
      }
    }
  }, [pendingChange, restorePendingChangeFocus]);

  // Move focus intentionally when opening or cancelling inline profile
  // deletion, without stealing focus on initial load or after saving.
  useEffect(() => {
    const target = deleteFocusTargetRef.current;
    if (!target) return;
    deleteFocusTargetRef.current = null;
    if (target === "cancel" && confirmDelete) {
      deleteCancelRef.current?.focus();
    } else if (target === "trigger" && !confirmDelete) {
      deleteTriggerRef.current?.focus();
    }
  }, [confirmDelete]);

  const institutionById = useMemo(
    () => new Map(institutions.map((entry) => [entry.id, entry])),
    [institutions],
  );
  const degreeById = useMemo(
    () => new Map(degrees.map((entry) => [entry.id, entry])),
    [degrees],
  );
  const studyPlanById = useMemo(
    () => new Map(studyPlans.map((entry) => [entry.id, entry])),
    [studyPlans],
  );
  const planCohortById = useMemo(
    () => new Map(planCohorts.map((entry) => [entry.id, entry])),
    [planCohorts],
  );

  const filteredInstitutions = useMemo(() => {
    const query = institutionQuery.trim().toLowerCase();
    if (!query) return institutions;
    return institutions.filter(
      (entry) =>
        entry.name.toLowerCase().includes(query) ||
        entry.code.toLowerCase().includes(query),
    );
  }, [institutions, institutionQuery]);

  const degreesForInstitution = useMemo(
    () =>
      degrees.filter((entry) => entry.institutionId === draft.institutionId),
    [degrees, draft.institutionId],
  );
  const plansForDegree = useMemo(
    () => studyPlans.filter((entry) => entry.degreeId === draft.degreeId),
    [studyPlans, draft.degreeId],
  );
  const cohortsForSelection = useMemo(
    () =>
      planCohorts.filter(
        (entry) =>
          entry.degreeId === draft.degreeId &&
          (!draft.studyPlanId || entry.studyPlanId === draft.studyPlanId),
      ),
    [planCohorts, draft.degreeId, draft.studyPlanId],
  );

  const savedSelectedCourses = useMemo(() => {
    if (!saved) return [];
    const byId = new Map(
      selectedCourses.map((entry) => [entry.courseId, entry]),
    );
    return saved.originCourseIds.map(
      (courseId) =>
        byId.get(courseId) ?? {
          courseId,
          code: null,
          title: null,
          creditsValue: null,
          creditsSystem: null,
          available: false,
        },
    );
  }, [saved, selectedCourses]);

  function handleSelectInstitution(nextInstitutionId: string) {
    setStepError(null);
    if (needsUniversityChangeConfirmation(draft, nextInstitutionId)) {
      setPendingChange({ kind: "university", nextId: nextInstitutionId });
      return;
    }
    setDraft((current) => applyUniversityChange(current, nextInstitutionId));
  }

  function handleSelectDegree(nextDegreeId: string) {
    setStepError(null);
    if (needsDegreeChangeConfirmation(draft, nextDegreeId)) {
      setPendingChange({ kind: "degree", nextId: nextDegreeId });
      return;
    }
    setDraft((current) => applyDegreeChange(current, nextDegreeId));
  }

  function handleCancelPendingChange() {
    setPendingChange(null);
  }

  function handleAcceptPendingChange() {
    if (!pendingChange) return;
    if (pendingChange.kind === "university") {
      setDraft((current) =>
        applyUniversityChange(current, pendingChange.nextId),
      );
    } else {
      setDraft((current) => applyDegreeChange(current, pendingChange.nextId));
    }
    setPendingChange(null);
  }

  function handleTogglePresetLanguage(language: PresetLanguage) {
    setStepError(null);
    setDraft((current) => {
      const exists = current.selectedLanguages.includes(language);
      return {
        ...current,
        selectedLanguages: exists
          ? current.selectedLanguages.filter((item) => item !== language)
          : [...current.selectedLanguages, language],
      };
    });
  }

  function handleToggleOtherLanguage(checked: boolean) {
    setStepError(null);
    setDraft((current) => ({
      ...current,
      otherLanguageEnabled: checked,
      otherLanguageText: checked ? current.otherLanguageText : "",
    }));
  }

  function handleStepSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const error = validateStep(step, draft);
    if (error) {
      setStepError(error);
      if (step === 2 && draft.academicYearChoice === ACADEMIC_YEAR_OTHER) {
        stageFormRef.current
          ?.querySelector<HTMLInputElement>("#other-academic-year")
          ?.focus();
      } else if (step === 4 && draft.otherLanguageEnabled) {
        stageFormRef.current
          ?.querySelector<HTMLInputElement>("#other-language")
          ?.focus();
      } else {
        stageFormRef.current?.querySelector<HTMLInputElement>("input")?.focus();
      }
      return;
    }

    if (fromReview && step === 0 && !draft.degreeId) {
      navigateStage("step", 1);
      return;
    }

    if (fromReview || step === 4) {
      setFromReview(false);
      navigateStage("review");
      return;
    }

    navigateStage("step", (step + 1) as ProfileStep);
  }

  function handleStepBack() {
    if (fromReview && draft.degreeId) {
      setFromReview(false);
      if (saved && isDraftEqualToContext(draft, saved)) {
        navigateStage("profile");
      } else {
        navigateStage("review");
      }
      return;
    }
    if (step > 0) {
      navigateStage("step", (step - 1) as ProfileStep);
      return;
    }
    router.push("/estudiante");
  }

  function handleEditRow(index: ProfileStep) {
    setFromReview(true);
    setStatusMessage(null);
    navigateStage("step", index);
  }

  function handleDiscardChanges() {
    if (!saved) return;
    setDraft(draftFromContext(saved, yearPresets));
    setFromReview(false);
    setStatusMessage(null);
    navigateStage("profile");
  }

  async function handleSaveProfile() {
    if (submitting || deleting) return;
    const payload = buildContextPayload(draft);
    if (!payload) {
      setSaveErrors({ summary: t("errorInvalid") });
      return;
    }

    const wasSavedBefore = saved !== null;
    setSubmitting(true);
    setSaveErrors(null);
    setSaveConflict(false);
    setStatusMessage(null);

    const requestBody = saved
      ? { ...payload, expectedUpdatedAt: saved.updatedAt }
      : payload;

    try {
      const response = await fetch("/api/estudiante/contexto", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      const data = (await response.json().catch(() => null)) as {
        context?: unknown;
        error?: string;
      } | null;
      const savedContext = parseContextResponse(data?.context);

      if (!response.ok || !savedContext) {
        if (response.status === 409 || data?.error === "conflict") {
          setSaveConflict(true);
          setSaveErrors({ summary: t("errorConflict") });
        } else {
          switch (data?.error) {
            case "reference":
              setSaveErrors({ summary: t("errorReference") });
              break;
            case "invalid":
              setSaveErrors({ summary: t("errorInvalid") });
              break;
            default:
              setSaveErrors({ summary: t("errorGeneric") });
              break;
          }
        }
        setSubmitting(false);
        return;
      }

      setSaved(savedContext);
      setDraft(draftFromContext(savedContext, yearPresets));
      setConfirmDelete(false);
      setSubmitting(false);

      if (!wasSavedBefore) {
        router.push("/estudiante?perfil=guardado");
        router.refresh();
        return;
      }

      setStatusMessage(t("saveSuccess"));
      navigateStage("profile");
      router.refresh();
    } catch {
      setSaveErrors({ summary: t("errorGeneric") });
      setSubmitting(false);
    }
  }

  async function handleDelete() {
    if (deleting || submitting) return;
    setDeleting(true);
    setDeleteErrors(null);
    setStatusMessage(null);

    try {
      const response = await fetch("/api/estudiante/contexto", {
        method: "DELETE",
      });
      if (!response.ok) {
        setDeleteErrors({ summary: t("deleteError") });
        setDeleting(false);
        return;
      }

      setSaved(null);
      setDraft(createEmptyDraft());
      setFromReview(false);
      setConfirmDelete(false);
      setStatusMessage(t("deleteSuccess"));
      setDeleting(false);
      navigateStage("step", 0);
      router.refresh();
    } catch {
      setDeleteErrors({ summary: t("deleteError") });
      setDeleting(false);
    }
  }

  const busy = submitting || deleting;
  const currentStepKey = PROFILE_STEP_KEYS[step];
  const selectedInstitution = institutionById.get(draft.institutionId);
  const selectedDegree = degreeById.get(draft.degreeId);
  const selectedPlan = draft.studyPlanId
    ? studyPlanById.get(draft.studyPlanId)
    : undefined;
  const selectedCohort = draft.planCohortId
    ? planCohortById.get(draft.planCohortId)
    : undefined;

  const summaryRows = useMemo(() => {
    const degreeParts = [
      selectedDegree?.name ??
        (draft.degreeId ? t("summaryUnavailableValue") : ""),
      selectedPlan ? t("summaryPlanDetail", { plan: selectedPlan.code }) : null,
      selectedCohort
        ? t("summaryCohortDetail", { cohort: selectedCohort.academicYear })
        : null,
    ].filter((part): part is string => Boolean(part));

    const resolvedYear = resolveAcademicYear(draft);
    const resolvedLangs = resolveLanguages(draft);

    return [
      {
        step: 0 as ProfileStep,
        label: t("stepLabel_institution"),
        value:
          selectedInstitution?.name ??
          (draft.institutionId ? t("summaryUnavailableValue") : ""),
      },
      {
        step: 1 as ProfileStep,
        label: t("stepLabel_degree"),
        value: degreeParts.join(" · "),
      },
      {
        step: 2 as ProfileStep,
        label: t("stepLabel_academicYear"),
        value: resolvedYear ?? t("academicYearUnknown"),
      },
      {
        step: 3 as ProfileStep,
        label: t("stepLabel_period"),
        value: draft.period
          ? t("periodOption", { value: draft.period })
          : t("optionalUnselected"),
      },
      {
        step: 4 as ProfileStep,
        label: t("stepLabel_languages"),
        value:
          resolvedLangs.length > 0
            ? resolvedLangs.join(", ")
            : t("languagesEmpty"),
      },
    ];
  }, [
    draft,
    selectedCohort,
    selectedDegree,
    selectedInstitution,
    selectedPlan,
    t,
  ]);

  const showSubmitAsReview =
    (fromReview && !(step === 0 && !draft.degreeId)) || step === 4;

  return (
    <div className="space-y-6">
      <nav
        aria-label={t("breadcrumbLabel")}
        className="flex items-center gap-2 text-sm text-muted-foreground"
      >
        <Link href="/estudiante" className={LINK_CLASS}>
          {t("breadcrumbHome")}
        </Link>
        <span aria-hidden="true">/</span>
        <span>
          {screen === "profile"
            ? t("breadcrumbProfile")
            : t("breadcrumbOnboarding")}
        </span>
      </nav>

      {statusMessage ? (
        <Alert role="status">
          <AlertTitle>{t("statusHeading")}</AlertTitle>
          <AlertDescription className="space-y-2">
            <p>{statusMessage}</p>
            {saved ? (
              <div className="flex flex-wrap gap-4 pt-1">
                <Link href="/estudiante" className={LINK_CLASS}>
                  {t("backToStudent")}
                </Link>
                <Link href="/estudiante/comparar" className={LINK_CLASS}>
                  {t("nextCompareLink")}
                </Link>
                <Link href="/estudiante/analisis" className={LINK_CLASS}>
                  {t("nextAnalysisLink")}
                </Link>
              </div>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <section className="grid grid-cols-1 overflow-hidden rounded-[14px] border border-border-strong bg-surface md:grid-cols-[minmax(196px,0.72fr)_minmax(0,1.8fr)]">
        <aside
          aria-label={t("railHeading")}
          className="hidden border-r border-border-strong bg-stone p-7 md:block"
        >
          <h2 className="font-serif text-[22px] leading-tight font-medium text-foreground">
            {t("railHeading")}
          </h2>
          <ol className="mt-7 flex flex-col gap-3.5">
            {PROFILE_STEP_KEYS.map((key, index) => {
              const isCurrent = screen === "step" && index === step;
              const isDone = screen !== "step" || index < step;
              return (
                <li
                  key={key}
                  aria-current={isCurrent ? "step" : undefined}
                  className={`flex items-center gap-3 text-sm ${
                    isCurrent
                      ? "font-semibold text-accent-text"
                      : "text-muted-foreground"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`flex size-[26px] shrink-0 items-center justify-center rounded-full border font-mono text-xs ${
                      isCurrent
                        ? "border-burgundy bg-burgundy text-on-burgundy"
                        : isDone
                          ? "border-accent-text text-accent-text"
                          : "border-input text-muted-foreground"
                    }`}
                  >
                    {isDone ? <CheckIcon /> : index + 1}
                  </span>
                  <span>{t(`stepLabel_${key}`)}</span>
                </li>
              );
            })}
          </ol>
        </aside>

        <div
          key={`${screen}-${step}`}
          className="profile-stage-enter min-w-0 p-6 sm:p-10 lg:p-12"
        >
          {screen === "step" ? (
            <>
              <p className="font-mono text-xs font-semibold tracking-[0.12em] text-accent-text uppercase">
                {t("stepProgress", {
                  current: step + 1,
                  total: PROFILE_STEP_KEYS.length,
                  label: t(`stepLabel_${currentStepKey}`),
                })}
              </p>
              <div aria-hidden="true" className="mt-3 mb-6 flex h-1 gap-1">
                {PROFILE_STEP_KEYS.map((key, index) => (
                  <span
                    key={key}
                    className={`h-full flex-1 rounded-full ${
                      index <= step ? "bg-accent-text" : "bg-border"
                    }`}
                  />
                ))}
              </div>

              <h1
                id="profile-question"
                ref={headingRef}
                tabIndex={-1}
                className="font-serif text-[clamp(30px,3.6vw,46px)] leading-[1.13] font-medium tracking-[-0.03em] text-balance text-foreground focus:outline-none"
              >
                {t(`stepQuestion_${currentStepKey}`)}
              </h1>
              <p className="mt-2.5 mb-6 max-w-[50ch] text-base text-muted-foreground">
                {t(`stepHint_${currentStepKey}`)}
              </p>

              <form
                ref={stageFormRef}
                onSubmit={handleStepSubmit}
                noValidate
                className="space-y-5"
              >
                {step === 0 ? (
                  <div className="space-y-3">
                    {institutions.length > 8 ? (
                      <div className="space-y-1.5">
                        <Label htmlFor="institution-filter">
                          {t("institutionFilterLabel")}
                        </Label>
                        <Input
                          id="institution-filter"
                          value={institutionQuery}
                          onChange={(event) =>
                            setInstitutionQuery(event.target.value)
                          }
                          placeholder={t("institutionFilterPlaceholder")}
                          disabled={busy}
                        />
                      </div>
                    ) : null}

                    {filteredInstitutions.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        {t("institutionFilterEmpty")}
                      </p>
                    ) : (
                      <fieldset className="grid gap-2.5">
                        <legend className="sr-only">
                          {t("stepQuestion_institution")}
                        </legend>
                        {filteredInstitutions.map((entry) => (
                          <label key={entry.id} className={OPTION_CARD_CLASS}>
                            <input
                              type="radio"
                              name="institutionId"
                              value={entry.id}
                              checked={draft.institutionId === entry.id}
                              onChange={() => handleSelectInstitution(entry.id)}
                              disabled={busy}
                              className="size-[18px] shrink-0 accent-[var(--accent-text)]"
                            />
                            <span className="min-w-0">
                              <span className="block font-medium text-foreground">
                                {entry.name}
                              </span>
                              {entry.code && entry.code !== entry.name ? (
                                <span className="block font-mono text-xs text-muted-foreground">
                                  {entry.code}
                                </span>
                              ) : null}
                            </span>
                          </label>
                        ))}
                      </fieldset>
                    )}
                  </div>
                ) : null}

                {step === 1 ? (
                  <div className="space-y-5">
                    {degreesForInstitution.length === 0 ? (
                      <div className="rounded-[10px] border border-border-strong bg-background p-4">
                        <h2 className="font-serif text-lg font-medium text-foreground">
                          {t("noDegreesTitle")}
                        </h2>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {t("noDegreesBody")}
                        </p>
                      </div>
                    ) : (
                      <fieldset className="grid gap-2.5">
                        <legend className="sr-only">
                          {t("stepQuestion_degree")}
                        </legend>
                        {degreesForInstitution.map((entry) => (
                          <label key={entry.id} className={OPTION_CARD_CLASS}>
                            <input
                              type="radio"
                              name="degreeId"
                              value={entry.id}
                              checked={draft.degreeId === entry.id}
                              onChange={() => handleSelectDegree(entry.id)}
                              disabled={busy}
                              className="size-[18px] shrink-0 accent-[var(--accent-text)]"
                            />
                            <span className="min-w-0">
                              <span className="block font-medium text-foreground">
                                {entry.name}
                              </span>
                              {selectedInstitution ? (
                                <span className="block text-xs text-muted-foreground">
                                  {selectedInstitution.name}
                                </span>
                              ) : null}
                            </span>
                          </label>
                        ))}
                      </fieldset>
                    )}

                    {draft.degreeId &&
                    (plansForDegree.length > 0 ||
                      cohortsForSelection.length > 0) ? (
                      <div className="space-y-3 rounded-[10px] border border-border bg-background p-4">
                        <p className="text-sm font-semibold text-foreground">
                          {t("degreeDetailsHeading")}
                        </p>
                        <div className="grid gap-4 sm:grid-cols-2">
                          {plansForDegree.length > 0 ? (
                            <div className="space-y-1.5">
                              <Label htmlFor="context-study-plan">
                                {t("studyPlanLabel")}
                              </Label>
                              <select
                                id="context-study-plan"
                                name="studyPlanId"
                                value={draft.studyPlanId}
                                onChange={(event) => {
                                  const nextPlanId = event.target.value;
                                  setDraft((current) =>
                                    applyStudyPlanChange(
                                      current,
                                      nextPlanId,
                                      planCohorts,
                                    ),
                                  );
                                }}
                                disabled={busy}
                                className={SELECT_CLASS}
                              >
                                <option value="">
                                  {t("optionalUnselected")}
                                </option>
                                {plansForDegree.map((entry) => (
                                  <option key={entry.id} value={entry.id}>
                                    {entry.code}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ) : null}

                          {cohortsForSelection.length > 0 ? (
                            <div className="space-y-1.5">
                              <Label htmlFor="context-cohort">
                                {t("cohortLabel")}
                              </Label>
                              <select
                                id="context-cohort"
                                name="planCohortId"
                                value={draft.planCohortId}
                                onChange={(event) => {
                                  const nextCohortId = event.target.value;
                                  setDraft((current) => ({
                                    ...current,
                                    planCohortId: nextCohortId,
                                  }));
                                }}
                                disabled={busy}
                                className={SELECT_CLASS}
                              >
                                <option value="">
                                  {t("optionalUnselected")}
                                </option>
                                {cohortsForSelection.map((entry) => (
                                  <option key={entry.id} value={entry.id}>
                                    {entry.academicYear}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {step === 2 ? (
                  <div className="space-y-3">
                    <fieldset className="grid gap-2.5">
                      <legend className="sr-only">
                        {t("stepQuestion_academicYear")}
                      </legend>
                      {yearPresets.map((year) => (
                        <label key={year} className={OPTION_CARD_CLASS}>
                          <input
                            type="radio"
                            name="academicYearChoice"
                            value={year}
                            checked={draft.academicYearChoice === year}
                            onChange={() => {
                              setStepError(null);
                              setDraft((current) => ({
                                ...current,
                                academicYearChoice: year,
                              }));
                            }}
                            disabled={busy}
                            className="size-[18px] shrink-0 accent-[var(--accent-text)]"
                          />
                          <span className="font-medium text-foreground">
                            {year}
                          </span>
                        </label>
                      ))}

                      <label className={OPTION_CARD_CLASS}>
                        <input
                          type="radio"
                          name="academicYearChoice"
                          value={ACADEMIC_YEAR_OTHER}
                          checked={
                            draft.academicYearChoice === ACADEMIC_YEAR_OTHER
                          }
                          onChange={() => {
                            setStepError(null);
                            setDraft((current) => ({
                              ...current,
                              academicYearChoice: ACADEMIC_YEAR_OTHER,
                            }));
                          }}
                          disabled={busy}
                          className="size-[18px] shrink-0 accent-[var(--accent-text)]"
                        />
                        <span className="font-medium text-foreground">
                          {t("academicYearOther")}
                        </span>
                      </label>

                      <label className={OPTION_CARD_CLASS}>
                        <input
                          type="radio"
                          name="academicYearChoice"
                          value={ACADEMIC_YEAR_UNKNOWN}
                          checked={
                            draft.academicYearChoice === ACADEMIC_YEAR_UNKNOWN
                          }
                          onChange={() => {
                            setStepError(null);
                            setDraft((current) => ({
                              ...current,
                              academicYearChoice: ACADEMIC_YEAR_UNKNOWN,
                            }));
                          }}
                          disabled={busy}
                          className="size-[18px] shrink-0 accent-[var(--accent-text)]"
                        />
                        <span className="font-medium text-foreground">
                          {t("academicYearUnknown")}
                        </span>
                      </label>
                    </fieldset>

                    {draft.academicYearChoice === ACADEMIC_YEAR_OTHER ? (
                      <div className="space-y-1.5 pt-1">
                        <Label htmlFor="other-academic-year">
                          {t("academicYearOtherLabel")}
                        </Label>
                        <Input
                          id="other-academic-year"
                          name="customAcademicYear"
                          value={draft.customAcademicYear}
                          onChange={(event) => {
                            setStepError(null);
                            const value = event.target.value;
                            setDraft((current) => ({
                              ...current,
                              customAcademicYear: value,
                            }));
                          }}
                          placeholder={t("academicYearPlaceholder")}
                          aria-describedby="other-academic-year-help"
                          aria-invalid={
                            stepError === "enterAcademicYear" ||
                            stepError === "invalidAcademicYear"
                              ? true
                              : undefined
                          }
                          disabled={busy}
                        />
                        <p
                          id="other-academic-year-help"
                          className="text-xs text-muted-foreground"
                        >
                          {t("academicYearHelp")}
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {step === 3 ? (
                  <fieldset className="grid gap-2.5">
                    <legend className="sr-only">
                      {t("stepQuestion_period")}
                    </legend>
                    {MOBILITY_PERIODS.map((value) => (
                      <label key={value} className={OPTION_CARD_CLASS}>
                        <input
                          type="radio"
                          name="period"
                          value={value}
                          checked={draft.period === value}
                          onChange={() => {
                            setStepError(null);
                            setDraft((current) => ({
                              ...current,
                              period: value as MobilityPeriod,
                            }));
                          }}
                          disabled={busy}
                          className="size-[18px] shrink-0 accent-[var(--accent-text)]"
                        />
                        <span className="min-w-0">
                          <span className="block font-medium text-foreground">
                            {t("periodOption", { value })}
                          </span>
                          <span className="block font-mono text-xs text-muted-foreground">
                            {t("periodOptionCode", { value })}
                          </span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                ) : null}

                {step === 4 ? (
                  <div className="space-y-3">
                    <fieldset className="flex flex-wrap gap-2.5">
                      <legend className="sr-only">
                        {t("stepQuestion_languages")}
                      </legend>
                      {PRESET_LANGUAGES.map((lang) => (
                        <label key={lang} className={PILL_CLASS}>
                          <input
                            type="checkbox"
                            name="language"
                            value={lang}
                            checked={draft.selectedLanguages.includes(lang)}
                            onChange={() => handleTogglePresetLanguage(lang)}
                            disabled={busy}
                            className="size-[18px] shrink-0 accent-[var(--accent-text)]"
                          />
                          <span>{t("languageOption", { value: lang })}</span>
                        </label>
                      ))}
                      <label className={PILL_CLASS}>
                        <input
                          type="checkbox"
                          name="languageOther"
                          checked={draft.otherLanguageEnabled}
                          onChange={(event) =>
                            handleToggleOtherLanguage(event.target.checked)
                          }
                          disabled={busy}
                          className="size-[18px] shrink-0 accent-[var(--accent-text)]"
                        />
                        <span>{t("languageOther")}</span>
                      </label>
                    </fieldset>

                    {draft.otherLanguageEnabled ? (
                      <div className="space-y-1.5 pt-1">
                        <Label htmlFor="other-language">
                          {t("languageOtherLabel")}
                        </Label>
                        <Input
                          id="other-language"
                          name="otherLanguageText"
                          maxLength={400}
                          value={draft.otherLanguageText}
                          onChange={(event) => {
                            setStepError(null);
                            const value = event.target.value;
                            setDraft((current) => ({
                              ...current,
                              otherLanguageText: value,
                            }));
                          }}
                          placeholder={t("languageOtherPlaceholder")}
                          aria-describedby="other-language-help"
                          aria-invalid={
                            stepError === "enterOtherLanguage" ||
                            stepError === "otherLanguageTooLong" ||
                            stepError === "tooManyLanguages"
                              ? true
                              : undefined
                          }
                          disabled={busy}
                        />
                        <p
                          id="other-language-help"
                          className="text-xs text-muted-foreground"
                        >
                          {t("languageOtherHelp")}
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {stepError ? (
                  <p
                    role="alert"
                    className="text-sm font-semibold text-destructive"
                  >
                    {t(`validation_${stepError}`)}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleStepBack}
                    disabled={busy}
                    className="min-h-11 rounded-[8px] px-4"
                  >
                    <ArrowLeftIcon />
                    <span>{t("backButton")}</span>
                  </Button>
                  <Button
                    type="submit"
                    disabled={busy}
                    className="min-h-11 rounded-[8px] px-5 font-semibold"
                  >
                    <span>
                      {showSubmitAsReview
                        ? t("reviewButton")
                        : t("continueButton")}
                    </span>
                    <ArrowRightIcon />
                  </Button>
                </div>
              </form>
            </>
          ) : (
            <>
              <p className="font-mono text-xs font-semibold tracking-[0.12em] text-accent-text uppercase">
                {screen === "profile"
                  ? t("profileKicker")
                  : saved
                    ? t("reviewEditedKicker")
                    : t("reviewKicker")}
              </p>
              <h1
                ref={headingRef}
                tabIndex={-1}
                className="mt-2 font-serif text-[clamp(30px,3.6vw,46px)] leading-[1.13] font-medium tracking-[-0.03em] text-balance text-foreground focus:outline-none"
              >
                {screen === "profile"
                  ? t("profileTitle")
                  : saved
                    ? t("reviewEditedTitle")
                    : t("reviewTitle")}
              </h1>
              <p className="mt-2.5 mb-5 max-w-[50ch] text-base text-muted-foreground">
                {t("summaryLead")}
              </p>

              <FormErrorSummary
                id="student-profile-errors"
                errors={saveErrors}
              />
              {saveConflict ? (
                <div className="mt-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => window.location.reload()}
                    className="min-h-10 rounded-[8px]"
                  >
                    {t("reloadButton")}
                  </Button>
                </div>
              ) : null}

              <ul className="mt-4 divide-y divide-border border-y border-border">
                {summaryRows.map((row) => (
                  <li
                    key={row.step}
                    className="flex items-center justify-between gap-4 py-3.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-muted-foreground">
                        {row.label}
                      </p>
                      <p className="mt-0.5 text-base font-medium break-words text-foreground">
                        {row.value}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleEditRow(row.step)}
                      disabled={busy}
                      aria-label={t("summaryEditAria", { label: row.label })}
                      className={`shrink-0 py-1 ${LINK_CLASS}`}
                    >
                      {t("summaryEditButton")}
                    </button>
                  </li>
                ))}
              </ul>

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                {screen === "profile" ? (
                  <Button
                    asChild
                    variant="outline"
                    className="min-h-11 rounded-[8px] px-4"
                  >
                    <Link href="/estudiante">{t("backToStudent")}</Link>
                  </Button>
                ) : saved ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleDiscardChanges}
                      disabled={busy}
                      className="min-h-11 rounded-[8px] px-4"
                    >
                      {t("discardChangesButton")}
                    </Button>
                    <Button
                      type="button"
                      onClick={handleSaveProfile}
                      disabled={busy}
                      className="min-h-11 rounded-[8px] px-5 font-semibold"
                    >
                      {submitting ? t("savingButton") : t("saveButton")}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => navigateStage("step", 4)}
                      disabled={busy}
                      className="min-h-11 rounded-[8px] px-4"
                    >
                      <ArrowLeftIcon />
                      <span>{t("backButton")}</span>
                    </Button>
                    <Button
                      type="button"
                      onClick={handleSaveProfile}
                      disabled={busy}
                      className="min-h-11 rounded-[8px] px-5 font-semibold"
                    >
                      {submitting ? t("savingButton") : t("saveButton")}
                    </Button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </section>

      {saved && screen === "profile" ? (
        <section
          id="asignaturas"
          aria-labelledby="courses-section-heading"
          className="scroll-mt-6 space-y-4 rounded-[14px] border border-border-strong bg-surface p-6 sm:p-8"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <h2
                id="courses-section-heading"
                className="font-serif text-2xl font-medium text-foreground"
              >
                {t("coursesSectionTitle")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {savedSelectedCourses.length === 0
                  ? t("coursesSummaryEmpty")
                  : t("coursesSummaryCount", {
                      count: savedSelectedCourses.length,
                    })}
              </p>
            </div>
            <Button
              asChild
              variant={savedSelectedCourses.length > 0 ? "outline" : "default"}
              className="min-h-11 rounded-[8px] px-4 font-semibold"
            >
              <Link href="/estudiante/asignaturas">
                {savedSelectedCourses.length > 0
                  ? t("coursesSummaryEditCta")
                  : t("coursesSummaryChooseCta")}
              </Link>
            </Button>
          </div>

          {savedSelectedCourses.length > 0 ? (
            <ul className="divide-y divide-border rounded-[10px] border border-border bg-background">
              {savedSelectedCourses.map((course) => (
                <li
                  key={course.courseId}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-foreground">
                      {course.title ?? tCourses("unavailableFallbackTitle")}
                    </span>
                    {course.code ? (
                      <span className="ml-2 font-mono text-xs text-muted-foreground">
                        {course.code}
                      </span>
                    ) : null}
                    {!course.available ? (
                      <span className="ml-2 inline-block rounded bg-status-conditional-bg px-1.5 py-0.5 text-xs font-medium text-status-conditional">
                        {tCourses("unavailableBadge")}
                      </span>
                    ) : null}
                  </div>
                  <span className="font-mono text-xs text-muted-foreground [font-variant-numeric:tabular-nums]">
                    {course.creditsValue && course.creditsSystem
                      ? tCourses("creditsAmount", {
                          value: course.creditsValue.replace(".", ","),
                          system: course.creditsSystem,
                        })
                      : t("coursesSummaryNoCredits")}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}

          {savedSelectedCourses.length > 0 ? (
            <div className="flex flex-wrap items-center gap-4 pt-1">
              <Link href="/estudiante/comparar" className={LINK_CLASS}>
                {t("nextCompareLink")}
              </Link>
              <Link href="/estudiante/analisis" className={LINK_CLASS}>
                {t("nextAnalysisLink")}
              </Link>
            </div>
          ) : null}
        </section>
      ) : null}

      <Alert role="note">
        <AlertTitle>{t("privacyTitle")}</AlertTitle>
        <AlertDescription>{t("privacyBody")}</AlertDescription>
      </Alert>

      {saved && screen === "profile" ? (
        <section
          aria-labelledby="delete-context-heading"
          className="space-y-3 rounded-[14px] border border-destructive/40 bg-surface p-6"
        >
          <h2
            id="delete-context-heading"
            className="font-serif text-lg font-medium text-foreground"
          >
            {t("deleteHeading")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("deleteBody")}</p>
          <FormErrorSummary
            id="student-profile-delete-errors"
            errors={deleteErrors}
          />
          {!confirmDelete ? (
            <Button
              ref={deleteTriggerRef}
              type="button"
              variant="outline"
              onClick={() => {
                deleteFocusTargetRef.current = "cancel";
                setConfirmDelete(true);
              }}
              disabled={busy}
            >
              {t("deleteButton")}
            </Button>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="destructive"
                onClick={handleDelete}
                disabled={busy}
              >
                {deleting ? t("deletingButton") : t("deleteConfirmButton")}
              </Button>
              <Button
                ref={deleteCancelRef}
                type="button"
                variant="outline"
                onClick={() => {
                  deleteFocusTargetRef.current = "trigger";
                  setConfirmDelete(false);
                }}
                disabled={busy}
              >
                {t("deleteCancelButton")}
              </Button>
            </div>
          )}
        </section>
      ) : null}

      {/* biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click only; Escape triggers onCancel and Cancel button handles keyboard close. */}
      <dialog
        ref={confirmDialogRef}
        aria-labelledby="confirm-change-title"
        className="profile-confirm-dialog"
        onCancel={(event) => {
          event.preventDefault();
          handleCancelPendingChange();
        }}
        onClose={() => {
          const closedKind = pendingChangeKindRef.current;
          if (!closedKind) return;
          pendingChangeKindRef.current = null;
          setPendingChange(null);
          restorePendingChangeFocus(closedKind);
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            handleCancelPendingChange();
          }
        }}
      >
        <h2
          id="confirm-change-title"
          className="font-serif text-2xl font-medium text-foreground"
        >
          {pendingChange?.kind === "degree"
            ? t("confirmDegreeTitle")
            : t("confirmUniTitle")}
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          {pendingChange?.kind === "degree"
            ? t("confirmDegreeBody")
            : draft.originCourseIds.length > 0
              ? t("confirmUniBodyWithCourses", {
                  count: draft.originCourseIds.length,
                })
              : t("confirmUniBody")}
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={handleCancelPendingChange}
          >
            {t("confirmCancel")}
          </Button>
          <Button type="button" onClick={handleAcceptPendingChange}>
            {pendingChange?.kind === "degree"
              ? t("confirmDegreeAccept")
              : t("confirmUniAccept")}
          </Button>
        </div>
      </dialog>
    </div>
  );
}
