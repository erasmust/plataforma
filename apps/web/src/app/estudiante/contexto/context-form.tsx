"use client";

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
import { accountFetch } from "../../../lib/account-fetch";
import { reportSessionEnded } from "../../../lib/session-ended";
import { Icon } from "../_home/icons";
import {
  ACADEMIC_YEAR_OTHER,
  applyDegreeChange,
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
  needsDegreeChangeConfirmation,
  needsUniversityChangeConfirmation,
  PROFILE_STEP_KEYS,
  type PresetLanguage,
  type ProfileDraft,
  type ProfileStep,
  parseCustomLanguages,
  type StepValidationError,
  suggestedAcademicYears,
  validateStep,
} from "./profile-model";
import { readProfileSaveResponse } from "./profile-save";
import {
  CRUMB_CLASS,
  PrivacySection,
  ProfileAnswers,
  ProfileCourses,
  ProfileLanguages,
  TOUCH_LINK_CLASS,
} from "./profile-sections";
import { buildProfileSummaryRows } from "./profile-summary";
import { StepFields } from "./step-fields";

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
  { kind: "university"; nextId: string } | { kind: "degree"; nextId: string };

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
    // Each stage reads from its top, also when it opens from a row further down.
    window.scrollTo(0, 0);
  }, [focusTrigger]);

  // Open/close the native confirmation dialog when pendingChange toggles, and
  // restore focus only after dialog.close() clears modal inertness.
  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (!dialog) return;
    if (pendingChange && !dialog.open) {
      dialog.showModal();
    } else if (!pendingChange && dialog.open) {
      dialog.close();
      const target =
        stageFormRef.current?.querySelector<HTMLInputElement>(
          'input[type="radio"]:checked',
        ) ??
        stageFormRef.current?.querySelector<HTMLInputElement>(
          "#institution-filter",
        );
      target?.focus();
    }
  }, [pendingChange]);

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

  function handleAnswer(change: (current: ProfileDraft) => ProfileDraft) {
    setStepError(null);
    setDraft(change);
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

  /** `inPlace`: a change made on the profile itself, which keeps the focus. */
  async function saveProfile(answers: ProfileDraft, inPlace = false) {
    if (submitting || deleting) return;
    const payload = buildContextPayload(answers);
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
      const response = await accountFetch("/api/estudiante/contexto", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      const result = await readProfileSaveResponse(response);
      if ("error" in result) {
        setSaveConflict(result.error === "errorConflict");
        setSaveErrors(
          reportSessionEnded(response) ? null : { summary: t(result.error) },
        );
        if (inPlace && saved) setDraft(draftFromContext(saved, yearPresets));
        setSubmitting(false);
        return;
      }

      const savedContext = result.context;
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
      if (!inPlace) navigateStage("profile");
      router.refresh();
    } catch {
      setSaveErrors({ summary: t("errorGeneric") });
      if (inPlace && saved) setDraft(draftFromContext(saved, yearPresets));
      setSubmitting(false);
    }
  }

  function handleToggleLanguage(language: PresetLanguage) {
    const on = draft.selectedLanguages.includes(language);
    const answers = {
      ...draft,
      selectedLanguages: on
        ? draft.selectedLanguages.filter((l) => l !== language)
        : [...draft.selectedLanguages, language],
    };
    setDraft(answers);
    void saveProfile(answers, true);
  }

  async function handleDelete() {
    if (deleting || submitting || !saved) return;
    setDeleting(true);
    setDeleteErrors(null);
    setStatusMessage(null);

    try {
      // The profile on screen and no other.
      const response = await accountFetch(
        `/api/estudiante/contexto/${saved.id}`,
        {
          method: "DELETE",
        },
      );
      if (!response.ok) {
        const ended = reportSessionEnded(response);
        // Asked again after signing in.
        if (ended) setConfirmDelete(false);
        setDeleteErrors(ended ? null : { summary: t("deleteError") });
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

  const { summaryRows, changedSteps } = useMemo(() => {
    const rowsOf = (answers: ProfileDraft) =>
      buildProfileSummaryRows({
        draft: answers,
        selectedInstitution: institutionById.get(answers.institutionId),
        selectedDegree: degreeById.get(answers.degreeId),
        selectedPlan: studyPlanById.get(answers.studyPlanId),
        selectedCohort: planCohortById.get(answers.planCohortId),
        t,
      });
    const rows = rowsOf(draft);
    const savedRows = saved
      ? rowsOf(draftFromContext(saved, yearPresets))
      : null;
    return {
      summaryRows: rows,
      changedSteps: new Set(
        savedRows
          ? rows
              .filter((row, index) => row.value !== savedRows[index]?.value)
              .map((row) => row.step)
          : [],
      ),
    };
  }, [
    draft,
    saved,
    yearPresets,
    institutionById,
    degreeById,
    studyPlanById,
    planCohortById,
    t,
  ]);

  const showSubmitAsReview =
    (fromReview && !(step === 0 && !draft.degreeId)) || step === 4;

  const headingClass = "text-display wrap-anywhere focus:outline-none";

  return (
    <div className="space-y-6">
      <nav
        aria-label={t("breadcrumbLabel")}
        hidden={screen === "profile"}
        className="flex items-center gap-2 text-sm text-muted-foreground"
      >
        <Link href="/estudiante" className={CRUMB_CLASS}>
          {t("breadcrumbHome")}
        </Link>
        <span aria-hidden="true">/</span>
        <span>
          {saved || screen === "profile"
            ? t("breadcrumbProfile")
            : t("breadcrumbOnboarding")}
        </span>
      </nav>

      {statusMessage ? (
        <Alert
          role="status"
          className="max-w-[960px] border-transparent bg-accent-soft"
        >
          <AlertTitle>{t("statusHeading")}</AlertTitle>
          <AlertDescription>
            <p>{statusMessage}</p>
            {saved ? (
              <div className="mt-1 flex flex-wrap gap-x-5">
                <Link href="/estudiante" className={TOUCH_LINK_CLASS}>
                  {t("backToStudent")}
                </Link>
                <Link href="/estudiante/comparar" className={TOUCH_LINK_CLASS}>
                  {t("nextCompareLink")}
                </Link>
              </div>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <div key={`${screen}-${step}`} className="profile-stage-enter">
        {screen === "step" ? (
          <div className="grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,640px)_minmax(0,260px)]">
            <div className="min-w-0">
              <p className="mb-2 font-data text-sm font-semibold text-accent-text">
                {/* Changing one saved answer is not a step of the onboarding. */}
                {saved
                  ? t(`stepLabel_${currentStepKey}`)
                  : t("stepProgress", {
                      current: step + 1,
                      total: PROFILE_STEP_KEYS.length,
                      label: t(`stepLabel_${currentStepKey}`),
                    })}
              </p>
              {saved ? null : (
                <div aria-hidden="true" className="mb-6 flex h-1 gap-1">
                  {PROFILE_STEP_KEYS.map((key, index) => (
                    <span
                      key={key}
                      className={`h-full flex-1 rounded-full ${
                        index <= step ? "bg-accent-text" : "bg-border"
                      }`}
                    />
                  ))}
                </div>
              )}
              <h1
                id="profile-question"
                ref={headingRef}
                tabIndex={-1}
                className={headingClass}
              >
                {t(`stepQuestion_${currentStepKey}`)}
              </h1>
              <p className="mt-2 max-w-[62ch] text-pretty text-muted-foreground">
                {t(`stepHint_${currentStepKey}`)} {t(`use_${currentStepKey}`)}
              </p>

              <form
                ref={stageFormRef}
                onSubmit={handleStepSubmit}
                noValidate
                className="mt-6 space-y-6"
              >
                <StepFields
                  step={step}
                  draft={draft}
                  onAnswer={handleAnswer}
                  onSelectInstitution={handleSelectInstitution}
                  onSelectDegree={handleSelectDegree}
                  institutions={institutions}
                  degrees={degrees}
                  studyPlans={studyPlans}
                  planCohorts={planCohorts}
                  yearPresets={yearPresets}
                  error={stepError}
                  disabled={busy}
                />

                {stepError ? (
                  <p role="alert" className="font-semibold text-destructive">
                    {t(`validation_${stepError}`)}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleStepBack}
                    disabled={busy}
                  >
                    <ArrowLeftIcon />
                    <span>{t("backButton")}</span>
                  </Button>
                  <Button type="submit" size="lg" disabled={busy}>
                    <span>
                      {showSubmitAsReview
                        ? t("reviewButton")
                        : t("continueButton")}
                    </span>
                    <ArrowRightIcon />
                  </Button>
                </div>
              </form>
            </div>

            <aside
              aria-label={t("railHeading")}
              className="hidden pt-1 lg:block"
            >
              <h2 className="text-lg">{t("railHeading")}</h2>
              <ol className="mt-3 divide-y border-y">
                {summaryRows.map((row) => {
                  const isCurrent = row.step === step;
                  const isDone = !isCurrent && (fromReview || row.step < step);
                  return (
                    <li
                      key={row.step}
                      aria-current={isCurrent ? "step" : undefined}
                      className="flex gap-3 py-3 text-sm"
                    >
                      <span
                        aria-hidden="true"
                        className={`flex size-6 shrink-0 items-center justify-center rounded-full font-data text-xs font-semibold ${
                          isCurrent
                            ? "bg-action text-on-action"
                            : isDone
                              ? "bg-accent-soft text-accent-text"
                              : "bg-stone text-muted-foreground"
                        }`}
                      >
                        {isDone ? <CheckIcon /> : row.step + 1}
                      </span>
                      <span className="min-w-0 pt-0.5 wrap-anywhere">
                        <span
                          className={`block ${
                            isCurrent
                              ? "font-semibold text-accent-text"
                              : "text-muted-foreground"
                          }`}
                        >
                          {row.label}
                        </span>
                        {isDone && row.value ? (
                          <span className="block font-semibold">
                            {row.value}
                          </span>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </aside>
          </div>
        ) : (
          <div className="mx-auto max-w-[1080px] space-y-9">
            <header className="flex items-start gap-[18px]">
              {screen === "profile" ? (
                <span
                  aria-hidden="true"
                  className="grid size-16 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-text"
                >
                  <Icon name="user" size={28} />
                </span>
              ) : null}
              <div className="min-w-0">
                <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
                  {screen === "profile"
                    ? t("profileTitle")
                    : saved
                      ? t("reviewEditedTitle")
                      : t("reviewTitle")}
                </h1>
                {screen === "profile" ? (
                  <p className="mt-1 leading-normal text-pretty wrap-anywhere text-muted-foreground">
                    <span className="block">{summaryRows[1]?.value}</span>
                    <span className="block">{summaryRows[0]?.value}</span>
                  </p>
                ) : (
                  <p className="mt-2 max-w-[62ch] text-pretty text-muted-foreground">
                    {t("reviewLead")}
                  </p>
                )}
              </div>
            </header>

            {saveErrors ? (
              <div className="space-y-3">
                <FormErrorSummary
                  id="student-profile-errors"
                  errors={saveErrors}
                />
                {saveConflict ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => window.location.reload()}
                  >
                    {t("reloadButton")}
                  </Button>
                ) : null}
              </div>
            ) : null}

            {saved && screen === "profile" ? (
              <>
                <ProfileLanguages
                  selected={draft.selectedLanguages}
                  others={
                    draft.otherLanguageEnabled
                      ? parseCustomLanguages(draft.otherLanguageText)
                      : []
                  }
                  onToggle={handleToggleLanguage}
                  busy={busy}
                />
                <ProfileCourses courses={savedSelectedCourses} />
              </>
            ) : null}

            <ProfileAnswers
              rows={summaryRows}
              changed={changedSteps}
              onEdit={handleEditRow}
              disabled={busy}
            />

            {screen === "review" ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-6">
                {saved ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleDiscardChanges}
                    disabled={busy}
                  >
                    {t("discardChangesButton")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => navigateStage("step", 4)}
                    disabled={busy}
                  >
                    <ArrowLeftIcon />
                    <span>{t("backButton")}</span>
                  </Button>
                )}
                <Button
                  type="button"
                  size="lg"
                  onClick={() => saveProfile(draft)}
                  disabled={busy}
                >
                  {submitting ? t("savingButton") : t("saveButton")}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="mx-auto max-w-[1080px] border-t pt-9">
        <PrivacySection>
          {saved && screen === "profile" ? (
            <div className="mt-6 space-y-3">
              <h3 className="text-base">{t("deleteHeading")}</h3>
              <p className="max-w-[62ch] text-pretty text-muted-foreground">
                {t("deleteBody")}
              </p>
              <FormErrorSummary
                id="student-profile-delete-errors"
                errors={deleteErrors}
              />
              {!confirmDelete ? (
                <Button
                  ref={deleteTriggerRef}
                  type="button"
                  variant="outline"
                  className="text-destructive hover:text-destructive"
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
            </div>
          ) : null}
        </PrivacySection>
      </div>

      {/* biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click only; Escape triggers onCancel and Cancel button handles keyboard close. */}
      <dialog
        ref={confirmDialogRef}
        aria-labelledby="confirm-change-title"
        className="profile-confirm-dialog"
        onCancel={(event) => {
          event.preventDefault();
          handleCancelPendingChange();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            handleCancelPendingChange();
          }
        }}
      >
        <h2
          id="confirm-change-title"
          className="font-display text-2xl font-medium text-foreground"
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
