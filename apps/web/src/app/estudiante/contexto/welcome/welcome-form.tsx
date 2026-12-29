"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  FormErrorSummary,
  type FormErrors,
} from "../../../../components/form-error";
import { Alert } from "../../../../components/ui/alert";
import { Button } from "../../../../components/ui/button";
import { accountFetch } from "../../../../lib/account-fetch";
import {
  reportSessionEnded,
  useInterruption,
} from "../../../../lib/session-ended";
import { welcomeAnswers } from "../../../../lib/welcome-answers";
import { Icon } from "../../_home/icons";
import {
  formatCredits,
  type SelectableOriginCourse,
  summarizeSelectedCredits,
} from "../../asignaturas/courses-model";
import {
  ConfirmChangeDialog,
  type PendingChange,
} from "../confirm-change-dialog";
import { profileDeleted } from "../profile-deleted";
import {
  applyDegreeChange,
  buildContextPayload,
  type ContextDegreeOption,
  type ContextInstitutionOption,
  type ContextPlanCohortOption,
  type ContextStudyPlanOption,
  createEmptyDraft,
  needsDegreeChangeConfirmation,
  type ProfileDraft,
  resolveAcademicYear,
  type StepValidationError,
} from "../profile-model";
import { readProfileSaveResponse } from "../profile-save";
import {
  chooseInstitution,
  coursesQuery,
  institutionChangeLosesAnswers,
  keepOffered,
  resolveScreen,
  restoreAnswers,
  resumeScreen,
  stepOfScreen,
  storeAnswers,
  validateWhen,
  WELCOME_SCREENS,
  WELCOME_STEPS,
  type WelcomeAnswers,
  type WelcomeScreen,
} from "./welcome-model";
import {
  CoursesStep,
  DegreeStep,
  InstitutionStep,
  WhenStep,
} from "./welcome-steps";
import { WelcomeTicket } from "./welcome-ticket";

/** One MA-06 drawing per step. They decorate: no destination is suggested. */
const PHOTOS = [
  { src: "/images/cities/bolonia.webp", position: "28% 50%" },
  { src: "/images/cities/berlin.webp", position: "36% 50%" },
  { src: "/images/cities/oporto.webp", position: "32% 50%" },
];

const PROFILE_API = "/api/estudiante/contexto";
const NO_COURSES: readonly SelectableOriginCourse[] = [];
/** Longer than a double click, so its second half reaches no new screen. */
const NEW_SCREEN_MS = 600;
const subscribeNever = () => () => {};

type Catalog = {
  query: string;
  courses: readonly SelectableOriginCourse[];
};

type WelcomeFormProps = {
  accountId: string;
  institutions: readonly ContextInstitutionOption[];
  degrees: readonly ContextDegreeOption[];
  studyPlans: readonly ContextStudyPlanOption[];
  planCohorts: readonly ContextPlanCohortOption[];
  yearPresets: readonly string[];
  /** The most courses the server accepts. */
  maxCourses: number;
};

/**
 * The server cannot see what this tab keeps, so the form is drawn without it
 * and, if there is something, drawn again with it as soon as React arrives.
 */
export function WelcomeForm(props: WelcomeFormProps) {
  const hydrated = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once; afterwards the form itself writes it.
  const restored = useMemo(
    () =>
      hydrated
        ? restoreAnswers(welcomeAnswers.read(), props.accountId, props)
        : null,
    [hydrated],
  );
  return (
    <WelcomeQuestions
      key={restored ? "restored" : "new"}
      {...props}
      hydrated={hydrated}
      restored={restored}
    />
  );
}

function WelcomeQuestions({
  accountId,
  institutions,
  degrees,
  studyPlans,
  planCohorts,
  yearPresets,
  maxCourses,
  hydrated,
  restored,
}: WelcomeFormProps & {
  /** Sent before React arrives, it would put the answer in the address. */
  hydrated: boolean;
  restored: WelcomeAnswers | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations("StudentWelcome");
  const tProfile = useTranslations("StudentContext");
  const tCourses = useTranslations("StudentCourses");

  const only = institutions.length === 1 ? institutions[0] : undefined;
  // The answers live here and in this tab, never on the server until the end.
  const [draft, setDraft] = useState<ProfileDraft>(
    () =>
      restored?.draft ??
      (only
        ? chooseInstitution(createEmptyDraft(), only.id, degrees)
        : createEmptyDraft()),
  );
  const [confirmedDegreeId, setConfirmedDegreeId] = useState(
    restored?.confirmedDegreeId ?? "",
  );
  const [pendingChange, setPendingChange] = useState<PendingChange | null>(
    null,
  );
  const [error, setError] = useState<StepValidationError | null>(null);
  const [saveErrors, setSaveErrors] = useState<FormErrors | null>(null);
  const [conflict, setConflict] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failedQuery, setFailedQuery] = useState("");
  const [liveMessage, setLiveMessage] = useState("");

  const headingRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const [deleted] = useState(profileDeleted.read);
  useEffect(profileDeleted.clear, []);

  // Each screen has its address, so the browser's Back keeps the answers too.
  const first = only ? "titulacion" : "universidad";
  const [reached, setReached] = useState<WelcomeScreen>(
    restored?.reached ?? first,
  );
  // They went with the session; the ones on the page stay if it comes back.
  const interrupted = useInterruption() !== null;
  useEffect(() => {
    if (hydrated && !interrupted && draft.institutionId)
      welcomeAnswers.write(
        storeAnswers(accountId, { draft, confirmedDegreeId, reached }),
      );
  }, [hydrated, interrupted, accountId, draft, confirmedDegreeId, reached]);
  const requested = searchParams.get("paso");
  const screen = resolveScreen(
    requested,
    draft,
    confirmedDegreeId,
    first,
    reached,
  );
  const step = stepOfScreen(screen);
  const institution = institutions.find(
    (entry) => entry.id === draft.institutionId,
  );
  const degree = degrees.find((entry) => entry.id === draft.degreeId);
  const ownDegrees = useMemo(
    () =>
      degrees.filter((entry) => entry.institutionId === draft.institutionId),
    [degrees, draft.institutionId],
  );

  const go = useCallback((next: WelcomeScreen) => {
    setError(null);
    setSaveErrors(null);
    setReached((current) =>
      WELCOME_SCREENS.indexOf(next) > WELCOME_SCREENS.indexOf(current)
        ? next
        : current,
    );
    window.history.pushState(null, "", `?paso=${next}`);
  }, []);

  const shown = useRef(deleted ? null : screen);
  useEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    setLiveMessage("");
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [screen]);

  // An address ahead of the answers becomes the one on screen. The router does
  // it: right after a load it does not follow the history of the browser yet.
  useEffect(() => {
    if (hydrated && requested !== null && requested !== screen) {
      router.replace(`?paso=${screen}`, { scroll: false });
    }
  }, [hydrated, router, requested, screen]);

  // Only on arrival: the browser's Back to the first screen stays there.
  const resume = useRef(resumeScreen(requested, restored, first));
  useEffect(() => {
    if (!resume.current) return;
    router.replace(`?paso=${resume.current}`, { scroll: false });
    resume.current = null;
  }, [router]);

  const query = coursesQuery(draft);
  const ready = catalog?.query === query;
  const failed = !ready && failedQuery === query;
  const waiting = screen === "asignaturas" && !ready && !failed;
  useEffect(() => {
    if (!waiting) return;
    const controller = new AbortController();
    (async () => {
      const response = await accountFetch(
        `/api/estudiante/asignaturas?${query}`,
        {
          signal: controller.signal,
        },
      );
      if (reportSessionEnded(response)) {
        // Not loading any more: once back, the student can ask for them again.
        if (!controller.signal.aborted) setFailedQuery(query);
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { courses } = (await response.json()) as {
        courses: SelectableOriginCourse[];
      };
      if (controller.signal.aborted) return;
      setCatalog({ query, courses });
    })().catch(() => {
      if (!controller.signal.aborted) setFailedQuery(query);
    });
    return () => controller.abort();
  }, [waiting, query]);

  // What is shown and saved is what the catalogue offers for these answers.
  // The rest stays in the draft: it counts again if they change back.
  const courses = ready ? catalog.courses : NO_COURSES;
  const summarize = useCallback(
    (ids: readonly string[]) =>
      summarizeSelectedCredits(
        ids,
        new Map(courses.map((course) => [course.courseId, course])),
        new Map(),
        courses,
      ),
    [courses],
  );
  const selected = useMemo(
    () => keepOffered(draft.originCourseIds, courses),
    [draft.originCourseIds, courses],
  );
  const credits = useMemo(() => summarize(selected), [summarize, selected]);
  const removed = ready ? draft.originCourseIds.length - selected.length : 0;
  const unchecked = ready ? 0 : draft.originCourseIds.length;
  // Saving now would leave out what was chosen: first it has to load or fail.
  const checking = waiting && unchecked > 0;
  // A new screen, or courses that have just loaded or failed, take the pointer
  // a moment later: the button stays in the same place and one more click would
  // answer without reading. The keyboard never waits.
  // After asking for the courses again it does wait: that same button saves
  // once they arrive, and no press meant to ask again may do that.
  const [askedAgain, setAskedAgain] = useState(false);
  const held = screen === "asignaturas" && askedAgain && !failed;
  const question =
    checking || (held && waiting)
      ? "checking"
      : screen === "asignaturas" && failed
        ? "failed"
        : screen;
  const [settled, setSettled] = useState<string>(question);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(question);
      if (question !== "checking") setAskedAgain(false);
    }, NEW_SCREEN_MS);
    return () => clearTimeout(timer);
  }, [question]);

  const changeDraft = useCallback(
    (change: (current: ProfileDraft) => ProfileDraft) => {
      setError(null);
      setDraft(change);
    },
    [],
  );

  function applyChange({ kind, nextId }: PendingChange) {
    setPendingChange(null);
    changeDraft((current) =>
      kind === "university"
        ? chooseInstitution(current, nextId, degrees)
        : applyDegreeChange(current, nextId),
    );
  }

  /** Clearing other answers is asked first. */
  function requestChange(change: PendingChange) {
    const asks =
      change.kind === "university"
        ? institutionChangeLosesAnswers(
            draft,
            change.nextId,
            confirmedDegreeId,
            degrees,
          )
        : needsDegreeChangeConfirmation(draft, change.nextId);
    if (asks) setPendingChange(change);
    else applyChange(change);
  }

  function toggleCourse(courseId: string, on: boolean) {
    const next = on
      ? [...selected, courseId]
      : selected.filter((id) => id !== courseId);
    setDraft((current) => ({
      ...current,
      originCourseIds: on
        ? [...current.originCourseIds, courseId]
        : current.originCourseIds.filter((id) => id !== courseId),
    }));
    const total = summarize(next);
    setLiveMessage(
      total.count > 0
        ? tCourses("liveSelectionWithCredits", {
            count: total.count,
            credits: total.breakdown
              .map((entry) =>
                tCourses("creditsAmount", {
                  value: formatCredits(entry.total),
                  system: entry.system,
                }),
              )
              .join(" · "),
          })
        : tCourses("liveSelectionCountOnly", { count: 0 }),
    );
  }

  function fail(next: StepValidationError, selector: string) {
    setError(next);
    formRef.current?.querySelector<HTMLElement>(selector)?.focus();
  }

  async function save() {
    if (submitting || checking) return;
    // Two sets of answers can add up to more than the list lets choose.
    if (selected.length > maxCourses) {
      setSaveErrors({ summary: t("coursesOver", { count: maxCourses }) });
      return;
    }
    const payload = buildContextPayload({
      ...draft,
      originCourseIds: selected,
    });
    if (!payload) {
      setSaveErrors({ summary: tProfile("errorInvalid") });
      return;
    }
    setSubmitting(true);
    setSaveErrors(null);
    setConflict(false);
    try {
      // Null: only create. A profile from another tab answers with a conflict.
      const response = await accountFetch(PROFILE_API, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...payload, expectedUpdatedAt: null }),
      });
      if (reportSessionEnded(response)) {
        setSubmitting(false);
        return;
      }
      const result = await readProfileSaveResponse(response);
      if ("error" in result) {
        const exists = result.error === "errorConflict";
        // There is a profile already: these answers will not be asked again.
        if (exists) welcomeAnswers.forget();
        setConflict(exists);
        setSaveErrors({ summary: tProfile(result.error) });
        setSubmitting(false);
        return;
      }
      welcomeAnswers.forget();
      router.replace("/estudiante?perfil=guardado");
      router.refresh();
    } catch {
      setSaveErrors({ summary: tProfile("errorGeneric") });
      setSubmitting(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    switch (screen) {
      case "universidad":
        if (!draft.institutionId) {
          fail("chooseOption", 'input[type="radio"]');
          return;
        }
        go("titulacion");
        return;
      case "titulacion":
        if (!draft.degreeId) {
          fail("chooseOption", 'input[type="radio"]');
          return;
        }
        setConfirmedDegreeId(draft.degreeId);
        go("cuando");
        return;
      case "cuando": {
        const invalid = validateWhen(draft);
        if (invalid) {
          fail(
            invalid,
            invalid === "chooseOption"
              ? 'input[name="period"]'
              : invalid.endsWith("AcademicYear")
                ? "#welcome-other-year"
                : "#welcome-other-language",
          );
          return;
        }
        go("asignaturas");
        return;
      }
      case "asignaturas":
        // What failed is only the list: asking again never drops an answer.
        if (failed) {
          setAskedAgain(true);
          setFailedQuery("");
        } else if (!held) void save();
    }
  }

  const previous = WELCOME_SCREENS[WELCOME_SCREENS.indexOf(screen) - 1];
  // A single university is already chosen: its degree is the first question.
  const back = only && screen === "titulacion" ? undefined : previous;
  const single = ownDegrees.length === 1;
  const titles: Record<WelcomeScreen, string> = {
    universidad: t("institutionTitle"),
    titulacion: t(single ? "degreeOnlyTitle" : "degreeTitle"),
    cuando: t("whenTitle"),
    asignaturas: t("coursesTitle"),
  };
  const submitLabel = submitting
    ? tProfile("savingButton")
    : screen === "asignaturas"
      ? t(
          failed || (held && waiting)
            ? "coursesRetry"
            : selected.length > 0 || checking
              ? "finish"
              : "later",
        )
      : screen === "titulacion" && single
        ? t("degreeConfirm")
        : tProfile("continueButton");

  const heading = (
    <h1
      ref={headingRef}
      tabIndex={-1}
      className="mb-3 text-[clamp(31px,3.5vw,44px)] leading-[1.06] font-bold tracking-[-0.035em] focus:outline-none"
    >
      {titles[screen]}
    </h1>
  );

  return (
    <div className="@container/welcome space-y-5">
      {deleted ? (
        <Alert role="status" className="border-transparent bg-accent-soft">
          {tProfile("deleteSuccess")}
        </Alert>
      ) : null}
      <div className="relative grid overflow-hidden rounded-lg border bg-surface @min-[820px]/welcome:min-h-[720px] @min-[820px]/welcome:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)]">
        <div
          aria-hidden="true"
          className="relative h-[200px] overflow-hidden bg-art @min-[820px]/welcome:absolute @min-[820px]/welcome:inset-y-0 @min-[820px]/welcome:right-0 @min-[820px]/welcome:h-auto @min-[820px]/welcome:w-[46%]"
        >
          {PHOTOS.map((photo, index) => (
            // biome-ignore lint/performance/noImgElement: static decorative drawing, already sized and compressed.
            <img
              key={photo.src}
              src={photo.src}
              alt=""
              data-on={index === step - 1 ? "" : undefined}
              className="welcome-photo"
              style={{ objectPosition: photo.position }}
            />
          ))}
        </div>

        <form
          method="post"
          ref={formRef}
          onSubmit={handleSubmit}
          noValidate
          aria-busy={submitting}
          className={`flex min-w-0 flex-col p-6 @min-[820px]/welcome:p-[clamp(28px,3.4vw,48px)] ${settled === question ? "" : "pointer-events-none"}`}
        >
          <p className="flex min-h-[30px] items-center gap-3 text-sm text-muted-foreground">
            {t("progress", { current: step, total: WELCOME_STEPS })}
            <span aria-hidden="true" className="flex gap-[5px]">
              {PHOTOS.map((photo, index) => (
                <span
                  key={photo.src}
                  className={`h-[7px] rounded-full transition-[width,background-color] duration-400 motion-reduce:transition-none ${
                    index === step - 1 ? "w-[26px]" : "w-[7px]"
                  } ${index < step ? "bg-accent-text" : "bg-border-strong"}`}
                />
              ))}
            </span>
          </p>

          <fieldset disabled={submitting} className="my-auto min-w-0 py-7">
            <div key={screen} className="welcome-in">
              {screen === "universidad" ? (
                <InstitutionStep
                  heading={heading}
                  draft={draft}
                  onSelect={(nextId) =>
                    requestChange({ kind: "university", nextId })
                  }
                  institutions={institutions}
                />
              ) : screen === "titulacion" ? (
                <DegreeStep
                  heading={heading}
                  draft={draft}
                  onChange={changeDraft}
                  onSelect={(nextId) =>
                    requestChange({ kind: "degree", nextId })
                  }
                  onChangeInstitution={() => go("universidad")}
                  institution={institution}
                  degrees={ownDegrees}
                  studyPlans={studyPlans}
                  planCohorts={planCohorts}
                />
              ) : screen === "cuando" ? (
                <WhenStep
                  heading={heading}
                  draft={draft}
                  onChange={changeDraft}
                  yearPresets={yearPresets}
                  error={error}
                />
              ) : (
                <CoursesStep
                  heading={heading}
                  state={ready ? "ready" : failed ? "failed" : "loading"}
                  courses={courses}
                  selected={selected}
                  requestedYear={resolveAcademicYear(draft)}
                  maxCourses={maxCourses}
                  credits={credits}
                  removed={removed}
                  unchecked={unchecked}
                  onToggle={toggleCourse}
                />
              )}
            </div>
          </fieldset>

          <div className="space-y-4">
            {error ? (
              <p
                id="welcome-error"
                role="alert"
                className="font-bold text-destructive"
              >
                {error === "chooseOption" && screen === "cuando"
                  ? t("periodRequired")
                  : tProfile(`validation_${error}`)}
              </p>
            ) : null}
            <FormErrorSummary id="welcome-save-errors" errors={saveErrors} />
            {saveErrors && conflict ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => window.location.reload()}
              >
                {tProfile("reloadButton")}
              </Button>
            ) : null}
            {screen === "asignaturas" && failed ? (
              <button
                type="button"
                disabled={submitting || !hydrated}
                onClick={() => void save()}
                className="block min-h-11 cursor-pointer rounded-sm text-left font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
              >
                {t(unchecked > 0 ? "saveWithoutCourses" : "later")}
              </button>
            ) : null}
            <div className="flex items-center justify-between gap-3">
              {back ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => go(back)}
                  className="-ml-2 min-h-12 cursor-pointer rounded-md px-2 text-base font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
                >
                  {tProfile("backButton")}
                </button>
              ) : null}
              <Button
                type="submit"
                disabled={submitting || checking || !hydrated}
                // Not `disabled`: the keyboard would lose its place.
                aria-disabled={held || undefined}
                className="group aria-disabled:opacity-50 ml-auto h-[54px] gap-3 rounded-full px-[26px] text-lg leading-tight font-bold whitespace-normal lg:pointer-fine:h-[54px]"
              >
                {submitLabel}
                <Icon
                  name="arrow"
                  size={18}
                  strokeWidth={2.2}
                  className="shrink-0 transition-transform group-hover:translate-x-1 motion-reduce:transition-none"
                />
              </Button>
            </div>
          </div>
          <p role="status" className="sr-only">
            {liveMessage}
          </p>
        </form>

        <div className="z-[1] min-w-0 self-end border-t bg-soft p-4 @min-[820px]/welcome:border-0 @min-[820px]/welcome:bg-transparent @min-[820px]/welcome:p-0 @min-[820px]/welcome:m-[clamp(16px,2.2vw,28px)]">
          <WelcomeTicket
            draft={draft}
            // Blank while the university is the question on screen.
            institution={screen === "universidad" ? undefined : institution}
            degree={screen === "universidad" ? undefined : degree}
            credits={
              screen === "universidad"
                ? summarize([])
                : unchecked > 0
                  ? null
                  : credits
            }
          />
        </div>
      </div>
      <ConfirmChangeDialog
        pending={pendingChange}
        courseCount={draft.originCourseIds.length}
        degreeBody={
          draft.originCourseIds.length > 0
            ? t("confirmDegreeBodyWithCourses")
            : t("confirmDegreeBody")
        }
        formRef={formRef}
        filterSelector="#institutionId-filter"
        onCancel={() => setPendingChange(null)}
        onAccept={() => pendingChange && applyChange(pendingChange)}
      />
    </div>
  );
}
