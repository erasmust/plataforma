"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import { accountFetch } from "../../../lib/account-fetch";
import { reportSessionEnded } from "../../../lib/session-ended";
import { formatAcademicYear } from "../_home/hero";
import { guardExits, type Leave } from "../shell/exit-guard";
import { STUDENT_HOME_PATH } from "../shell/navigation";
import {
  type AccreditedPeriod,
  availablePeriodFilters,
  availableYearFilters,
  creditDelta,
  filterOriginCourses,
  formatCredits,
  type SelectableOriginCourse,
  safeGuideUrl,
  sameCourseSelection,
  splitHighlightSegments,
  summarizeSelectedCredits,
  type UnavailableSelectedCourse,
} from "./courses-model";

type ModalState =
  | { kind: "detail"; course: SelectableOriginCourse }
  | { kind: "summary" }
  | { kind: "confirm-empty" }
  | { kind: "confirm-leave" };

type SaveErrorKind = "generic" | "reference" | "conflict" | null;

const LINK_CLASS =
  "inline-flex min-h-11 min-w-11 items-center rounded-sm text-sm font-semibold text-accent-text underline underline-offset-4 md:min-h-6 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function SearchIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0 text-muted-foreground"
    >
      <circle cx="10.5" cy="10.5" r="6.8" />
      <path d="m16 16 5 5" />
    </svg>
  );
}

function GuideFileIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 3.5h8l5 5v12H5z" />
      <path d="M13 3.5v5h5M8 12h7m-7 4h6" />
    </svg>
  );
}

function HighlightedText({ text, query }: { text: string; query: string }) {
  const segments = splitHighlightSegments(text, query);
  let cursor = 0;
  const keyed = segments.map((segment) => {
    const start = cursor;
    cursor += segment.text.length;
    return { ...segment, start };
  });
  return (
    <>
      {keyed.map((segment) =>
        segment.match ? (
          <mark key={`m-${segment.start}`} className="courses-mark">
            {segment.text}
          </mark>
        ) : (
          <span key={`p-${segment.start}`}>{segment.text}</span>
        ),
      )}
    </>
  );
}

export function OriginCoursesSelector({
  institutionId,
  degreeId,
  institutionName,
  degreeName,
  studyPlanCode,
  initialSelection,
  initialUpdatedAt,
  courses,
  unavailableCourses,
}: {
  institutionId: string;
  degreeId: string;
  institutionName: string | null;
  degreeName: string | null;
  studyPlanCode: string | null;
  initialSelection: readonly string[];
  initialUpdatedAt: string;
  courses: readonly SelectableOriginCourse[];
  unavailableCourses: readonly UnavailableSelectedCourse[];
}) {
  const router = useRouter();
  const t = useTranslations("StudentCourses");
  const format = useFormatter();

  const [savedSelection] = useState<string[]>(() => [...initialSelection]);
  const [draftSelection, setDraftSelection] = useState<string[]>(() => [
    ...initialSelection,
  ]);
  const [query, setQuery] = useState("");
  const [yearFilter, setYearFilter] = useState<number | null>(null);
  const [periodFilter, setPeriodFilter] = useState<AccreditedPeriod | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [errorKind, setErrorKind] = useState<SaveErrorKind>(null);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [liveMessage, setLiveMessage] = useState("");

  const dialogRef = useRef<HTMLDialogElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mobileBarTriggerRef = useRef<HTMLButtonElement>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);

  const availableById = useMemo(
    () => new Map(courses.map((course) => [course.courseId, course])),
    [courses],
  );
  const unavailableById = useMemo(
    () =>
      new Map(unavailableCourses.map((course) => [course.courseId, course])),
    [unavailableCourses],
  );

  const yearOptions = useMemo(() => availableYearFilters(courses), [courses]);
  const periodOptions = useMemo(
    () => availablePeriodFilters(courses),
    [courses],
  );

  const visibleCourses = useMemo(
    () =>
      filterOriginCourses(courses, {
        query,
        year: yearFilter,
        period: periodFilter,
      }),
    [courses, query, yearFilter, periodFilter],
  );

  const selectedSet = useMemo(() => new Set(draftSelection), [draftSelection]);

  const creditsSummary = useMemo(
    () =>
      summarizeSelectedCredits(
        draftSelection,
        availableById,
        unavailableById,
        courses,
      ),
    [draftSelection, availableById, unavailableById, courses],
  );

  const hasUnsavedChanges = useMemo(
    () => !sameCourseSelection(savedSelection, draftSelection),
    [savedSelection, draftSelection],
  );

  const hasActiveFilters =
    query.trim().length > 0 || yearFilter !== null || periodFilter !== null;

  const isEmptyCatalog = courses.length === 0;
  const delta = useMemo(
    () =>
      hasUnsavedChanges
        ? creditDelta(
            summarizeSelectedCredits(
              savedSelection,
              availableById,
              unavailableById,
              courses,
            ),
            creditsSummary,
          )
        : null,
    [
      hasUnsavedChanges,
      savedSelection,
      availableById,
      unavailableById,
      courses,
      creditsSummary,
    ],
  );
  const saveDisabled =
    saving || (savedSelection.length === 0 && draftSelection.length === 0);

  const formatBreakdownText = useCallback(
    (summary: ReturnType<typeof summarizeSelectedCredits>): string | null => {
      if (summary.exact) {
        return t("creditsAmount", {
          value: formatCredits(summary.exact.total),
          system: summary.exact.system,
        });
      }
      const parts = summary.breakdown.map((entry) =>
        t("creditsAmount", {
          value: formatCredits(entry.total),
          system: entry.system,
        }),
      );
      if (summary.missingCreditsCount > 0) {
        parts.push(
          t("summaryMissingCredits", { count: summary.missingCreditsCount }),
        );
      }
      return parts.length > 0 ? parts.join(" · ") : null;
    },
    [t],
  );

  const creditsInlineText = useMemo(
    () => formatBreakdownText(creditsSummary),
    [creditsSummary, formatBreakdownText],
  );

  const openModal = useCallback(
    (next: ModalState, opener?: HTMLElement | null) => {
      if (!dialogRef.current?.open) {
        returnFocusRef.current =
          opener ??
          (document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null);
      }
      setModal(next);
    },
    [],
  );

  // Released before an intentional departure, even if the router has not yet
  // unmounted the selector. A failed save keeps it.
  const releaseExits = useRef<(() => void) | null>(null);
  const leaveRef = useRef<Leave | null>(null);
  const [failedExits, setFailedExits] = useState(0);
  const askToLeave = (leave: Leave, opener?: HTMLElement) => {
    // A submitted selection may already be committed on the server.
    if (saving) return;
    leaveRef.current = leave;
    openModal({ kind: "confirm-leave" }, opener);
  };
  const onExit = useEffectEvent(askToLeave);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a departure that failed leaves the edit here, so the guard goes back up.
  useLayoutEffect(() => {
    if (!hasUnsavedChanges) return;
    const release = guardExits({
      ask: (leave, opener) => onExit(leave, opener),
      push: (href) => router.push(href),
    });
    releaseExits.current = release;
    return () => {
      release();
      releaseExits.current = null;
    };
  }, [hasUnsavedChanges, router, failedExits]);

  const closeModal = useCallback(() => {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
    }
    setModal(null);
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    // The menu a link was in closes under the dialog: go back to its button.
    const menu = target?.closest("[popover]:not(:popover-open)");
    if (menu) {
      document
        .querySelector<HTMLElement>(`[popovertarget="${CSS.escape(menu.id)}"]`)
        ?.focus();
    } else if (target?.isConnected) {
      target.focus();
    } else if (searchInputRef.current) {
      searchInputRef.current.focus();
    } else {
      mobileBarTriggerRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (modal && !dialog.open) {
      dialog.showModal();
    } else if (!modal && dialog.open) {
      dialog.close();
    }
  }, [modal]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (
        event.key !== "/" ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        isEmptyCatalog
      ) {
        return;
      }
      if (document.querySelector("dialog[open]")) return;
      if (
        event.target instanceof Element &&
        event.target.closest("input,textarea,select,[contenteditable=true]")
      ) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isEmptyCatalog]);

  const announceSelection = useCallback(
    (nextIds: readonly string[]) => {
      const nextSummary = summarizeSelectedCredits(
        nextIds,
        availableById,
        unavailableById,
        courses,
      );
      const nextCreditsText = formatBreakdownText(nextSummary);
      setLiveMessage(
        nextCreditsText
          ? t("liveSelectionWithCredits", {
              count: nextSummary.count,
              credits: nextCreditsText,
            })
          : t("liveSelectionCountOnly", { count: nextSummary.count }),
      );
    },
    [availableById, unavailableById, courses, formatBreakdownText, t],
  );

  const toggleCourse = useCallback(
    (courseId: string, checked: boolean) => {
      setErrorKind(null);
      setDraftSelection((current) => {
        const next = checked
          ? current.includes(courseId)
            ? current
            : [...current, courseId]
          : current.filter((id) => id !== courseId);
        announceSelection(next);
        return next;
      });
    },
    [announceSelection],
  );

  const removeFromSummary = useCallback(
    (courseId: string) => {
      toggleCourse(courseId, false);
      if (dialogRef.current?.open) {
        requestAnimationFrame(() => {
          const nextButton = dialogRef.current?.querySelector<HTMLElement>(
            "button[data-remove-course], button[data-modal-close]",
          );
          nextButton?.focus();
        });
      } else {
        requestAnimationFrame(() => {
          const checkbox =
            listContainerRef.current?.querySelector<HTMLInputElement>(
              `input[data-course-id="${courseId}"]`,
            );
          if (checkbox) {
            checkbox.focus();
          } else {
            searchInputRef.current?.focus();
          }
        });
      }
    },
    [toggleCourse],
  );

  const clearAllFilters = useCallback(() => {
    setQuery("");
    setYearFilter(null);
    setPeriodFilter(null);
    searchInputRef.current?.focus();
  }, []);

  const persistSelection = useCallback(
    async (nextSelection: readonly string[]) => {
      if (saving) return;
      setSaving(true);
      setErrorKind(null);

      try {
        const response = await accountFetch("/api/estudiante/contexto", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            originCourseIds: nextSelection,
            expectedUpdatedAt: initialUpdatedAt,
          }),
        });
        const data = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;

        if (!response.ok) {
          if (dialogRef.current?.open) {
            dialogRef.current.close();
          }
          setModal(null);
          if (response.status === 409 || data?.error === "conflict") {
            setErrorKind("conflict");
          } else if (data?.error === "reference") {
            setErrorKind("reference");
          } else if (!reportSessionEnded(response)) {
            setErrorKind("generic");
          }
          setSaving(false);
          return;
        }

        if (dialogRef.current?.open) {
          dialogRef.current.close();
        }
        setModal(null);
        releaseExits.current?.();
        router.push(
          nextSelection.length > 0
            ? "/estudiante?asignaturas=guardadas"
            : "/estudiante?asignaturas=vaciadas",
        );
        router.refresh();
      } catch {
        if (dialogRef.current?.open) {
          dialogRef.current.close();
        }
        setModal(null);
        setErrorKind("generic");
        setSaving(false);
      }
    },
    [initialUpdatedAt, router, saving],
  );

  const handleSaveClick = useCallback(
    (opener?: HTMLElement | null) => {
      if (saveDisabled) return;
      if (draftSelection.length === 0 && savedSelection.length > 0) {
        openModal({ kind: "confirm-empty" }, opener);
        return;
      }
      void persistSelection(draftSelection);
    },
    [
      draftSelection,
      openModal,
      persistSelection,
      saveDisabled,
      savedSelection.length,
    ],
  );

  const chosenEntries = useMemo(
    () =>
      draftSelection.map((courseId) => {
        const available = availableById.get(courseId);
        if (available) {
          return {
            courseId,
            title: available.title,
            code: available.code,
            creditsText: t("creditsAmount", {
              value: formatCredits(available.creditsValue),
              system: available.creditsSystem,
            }),
            unavailable: false,
            outsidePlan: false,
            planUnknown: false,
          };
        }
        const unavailable = unavailableById.get(courseId);
        const title = unavailable?.title ?? t("unavailableFallbackTitle");
        const creditsText =
          unavailable?.creditsValue && unavailable.creditsSystem
            ? t("creditsAmount", {
                value: formatCredits(unavailable.creditsValue),
                system: unavailable.creditsSystem,
              })
            : t("unavailableNoCredits");
        return {
          courseId,
          title,
          code: unavailable?.code ?? null,
          creditsText,
          unavailable: true,
          outsidePlan: unavailable?.outsidePlan,
          planUnknown: unavailable?.planUnknown,
        };
      }),
    [draftSelection, availableById, unavailableById, t],
  );

  // What the plan can count on, and what still has no guide or credits.
  const confirmedEntries = chosenEntries.filter((item) => !item.unavailable);
  const pendingEntries = chosenEntries.filter((item) => item.unavailable);
  const planUnknown = chosenEntries.some((item) => item.planUnknown);
  const outsideCount = chosenEntries.filter((item) => item.outsidePlan).length;

  const chosenItem = (item: (typeof chosenEntries)[number]) => (
    <li
      key={item.courseId}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 py-1"
    >
      <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5">
        <span className="min-w-0 text-sm leading-snug font-medium wrap-break-word text-foreground">
          {item.title}
        </span>
        <span className="font-data text-xs whitespace-nowrap text-muted-foreground">
          {item.creditsText}
        </span>
        {item.unavailable ? (
          <span className="rounded-sm bg-status-conditional-bg px-1.5 py-0.5 text-xs font-medium text-status-conditional">
            {t(
              item.planUnknown
                ? "planUnknownBadge"
                : item.outsidePlan
                  ? "outsidePlanBadge"
                  : "unavailableBadge",
            )}
          </span>
        ) : null}
      </span>
      <button
        type="button"
        data-remove-course={item.courseId}
        aria-label={t("removeCourseAria", { title: item.title })}
        onClick={() => removeFromSummary(item.courseId)}
        disabled={saving}
        className="-mr-2 grid size-11 shrink-0 place-items-center rounded-full text-lg leading-none text-accent-text hover:bg-stone focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-50 md:size-9"
      >
        ×
      </button>
    </li>
  );

  const chosenListNode =
    chosenEntries.length > 0 ? (
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain">
        {confirmedEntries.length > 0 ? (
          <ul aria-label={t("chosenListLabel")} className="divide-y">
            {confirmedEntries.map(chosenItem)}
          </ul>
        ) : null}
        {pendingEntries.length > 0 ? (
          <section aria-label={t("pendingHeading")}>
            <h3 className="font-sans text-sm font-semibold tracking-normal text-foreground">
              {t("pendingHeading")}
            </h3>
            <ul className="divide-y">{pendingEntries.map(chosenItem)}</ul>
          </section>
        ) : null}
      </div>
    ) : (
      <p className="text-sm text-muted-foreground">{t("summaryEmptyHelp")}</p>
    );

  const saveStateNode =
    hasUnsavedChanges || savedSelection.length > 0 ? (
      <p className="text-xs text-muted-foreground">
        {delta
          ? t("creditDelta", delta)
          : t(hasUnsavedChanges ? "unsavedChanges" : "noChanges")}
      </p>
    ) : null;

  const showMobileBar = !isEmptyCatalog || savedSelection.length > 0;

  const homeAction = (label: string) =>
    hasUnsavedChanges ? (
      <button
        type="button"
        disabled={saving}
        onClick={(event) =>
          askToLeave(() => router.push(STUDENT_HOME_PATH), event.currentTarget)
        }
        className={LINK_CLASS}
      >
        {label}
      </button>
    ) : (
      <Link href={STUDENT_HOME_PATH} className={LINK_CLASS}>
        {label}
      </Link>
    );

  return (
    <div className="flex flex-col gap-6">
      <nav
        aria-label={t("breadcrumbLabel")}
        className="flex items-center gap-2 text-sm text-muted-foreground"
      >
        {homeAction(t("breadcrumbHome"))}
        <span aria-hidden="true">/</span>
        <span aria-current="page">{t("breadcrumbCurrent")}</span>
      </nav>

      <section
        aria-labelledby="courses-page-title"
        className="flex flex-col gap-2"
      >
        <h1
          id="courses-page-title"
          tabIndex={-1}
          className="font-display text-display font-bold text-foreground focus:outline-none"
        >
          {t("title")}
        </h1>
        <p className="max-w-[68ch] text-pretty text-muted-foreground">
          {t("description")}
        </p>
        {degreeName || institutionName || studyPlanCode ? (
          <p className="text-sm wrap-anywhere text-muted-foreground">
            {degreeName ? (
              <strong className="font-semibold text-foreground">
                {degreeName}
              </strong>
            ) : null}
            {[
              institutionName,
              studyPlanCode ? t("contextPlan", { plan: studyPlanCode }) : null,
            ]
              .filter((part) => part !== null)
              .map((part, i) => (
                <span key={part}>
                  {i > 0 || degreeName ? " · " : ""}
                  {part}
                </span>
              ))}
          </p>
        ) : null}
      </section>

      {errorKind ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>
            {errorKind === "conflict"
              ? t("errorConflictHeading")
              : t("errorHeading")}
          </AlertTitle>
          <AlertDescription className="space-y-2">
            <p>
              {errorKind === "conflict"
                ? t("errorConflictBody")
                : errorKind === "reference"
                  ? t("errorReference")
                  : t("errorGeneric")}
            </p>
            {errorKind === "conflict" ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => window.location.reload()}
                className="min-h-11 md:min-h-10"
              >
                {t("reloadButton")}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {creditsSummary.unavailableCount > 0 ? (
        <Alert role="note">
          <AlertTitle>
            {t(
              planUnknown
                ? "planUnknownTitle"
                : outsideCount > 0
                  ? "outsidePlanTitle"
                  : "unavailableBannerTitle",
            )}
          </AlertTitle>
          <AlertDescription>
            {!planUnknown && outsideCount > 0
              ? t("outsidePlanBody", { count: outsideCount })
              : t(planUnknown ? "planUnknownBody" : "unavailableBannerBody", {
                  count: creditsSummary.unavailableCount,
                })}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-[minmax(0,1.9fr)_minmax(270px,1fr)] md:gap-8">
        <section
          aria-label={t("catalogRegionLabel")}
          className="min-w-0 overflow-hidden rounded-lg border bg-surface"
        >
          {!isEmptyCatalog ? (
            <div className="grid gap-3 border-b p-4 sm:px-5">
              <div className="grid gap-1.5">
                <label
                  htmlFor="courses-search"
                  className="text-sm font-semibold text-foreground"
                >
                  {t("searchLabel")}
                </label>
                <div className="flex items-center gap-3 rounded-md border border-input bg-background px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
                  <SearchIcon />
                  <input
                    ref={searchInputRef}
                    id="courses-search"
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={t("searchPlaceholder")}
                    autoComplete="off"
                    aria-controls="courses-list"
                    aria-keyshortcuts="/"
                    className="min-h-11 w-full min-w-0 border-0 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none [&::-webkit-search-cancel-button]:hidden"
                  />
                  {!query ? (
                    <span
                      aria-hidden="true"
                      className="hidden rounded border border-border-strong px-1.5 py-0.5 font-data text-xs text-muted-foreground sm:inline-block"
                    >
                      /
                    </span>
                  ) : (
                    <button
                      type="button"
                      aria-label={t("clearSearchAria")}
                      onClick={() => {
                        setQuery("");
                        searchInputRef.current?.focus();
                      }}
                      className="-mr-3 grid size-11 shrink-0 place-items-center rounded-full text-xl leading-none text-accent-text hover:bg-stone focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>

              {yearOptions.length > 0 || periodOptions.length > 0 ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
                  {yearOptions.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span aria-hidden="true">{t("yearFilterLabel")}</span>
                      <fieldset className="flex min-w-0 flex-wrap gap-0.5 rounded-md bg-stone p-1">
                        <legend className="sr-only">
                          {t("yearFilterLabel")}
                        </legend>
                        <label className="courses-seg text-sm max-md:min-h-11!">
                          <input
                            type="radio"
                            name="courseYear"
                            value=""
                            checked={yearFilter === null}
                            onChange={() => setYearFilter(null)}
                            aria-label={t("yearAllAria")}
                            className="sr-only"
                          />
                          {t("yearAll")}
                        </label>
                        {yearOptions.map((year) => (
                          <label
                            key={year}
                            className="courses-seg text-sm max-md:min-h-11!"
                          >
                            <input
                              type="radio"
                              name="courseYear"
                              value={String(year)}
                              checked={yearFilter === year}
                              onChange={() => setYearFilter(year)}
                              aria-label={t("yearAria", { year })}
                              className="sr-only"
                            />
                            {t("yearShort", { year })}
                          </label>
                        ))}
                      </fieldset>
                    </div>
                  ) : null}

                  {periodOptions.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span aria-hidden="true">{t("periodFilterLabel")}</span>
                      <fieldset className="flex min-w-0 flex-wrap gap-0.5 rounded-md bg-stone p-1">
                        <legend className="sr-only">
                          {t("periodFilterLabel")}
                        </legend>
                        <label className="courses-seg text-sm max-md:min-h-11!">
                          <input
                            type="radio"
                            name="coursePeriod"
                            value=""
                            checked={periodFilter === null}
                            onChange={() => setPeriodFilter(null)}
                            aria-label={t("periodAllAria")}
                            className="sr-only"
                          />
                          {t("periodAll")}
                        </label>
                        {periodOptions.map((period) => (
                          <label
                            key={period}
                            className="courses-seg text-sm max-md:min-h-11!"
                          >
                            <input
                              type="radio"
                              name="coursePeriod"
                              value={period}
                              checked={periodFilter === period}
                              onChange={() => setPeriodFilter(period)}
                              aria-label={t("periodAria", { value: period })}
                              className="sr-only"
                            />
                            {t("periodShort", { value: period })}
                          </label>
                        ))}
                      </fieldset>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          <div
            id="courses-list"
            ref={listContainerRef}
            className="flex min-h-0 flex-col"
          >
            {isEmptyCatalog ? (
              <div className="space-y-3 p-5 sm:p-7">
                <h2 className="font-display text-lg font-bold text-foreground">
                  {studyPlanCode
                    ? t("emptyCatalogPlanHeading")
                    : t("emptyCatalogHeading")}
                </h2>
                <p className="max-w-[58ch] text-pretty text-muted-foreground">
                  {t("emptyCatalogBody")}
                </p>
                <div className="flex flex-wrap items-center gap-4 pt-1">
                  {homeAction(t("backToHome"))}
                  <Link href="/estudiante/contexto" className={LINK_CLASS}>
                    {t("editProfileLink")}
                  </Link>
                </div>
              </div>
            ) : (
              <>
                <div className="flex min-h-11 items-center justify-between gap-3 px-4 text-sm text-muted-foreground sm:px-5">
                  <strong role="status" className="font-medium">
                    {t("courseCount", { count: visibleCourses.length })}
                  </strong>
                  {hasActiveFilters ? (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className={LINK_CLASS}
                    >
                      {t("clearFilters")}
                    </button>
                  ) : null}
                </div>

                <section
                  aria-label={t("listRegionLabel")}
                  // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable region must be keyboard-focusable (WCAG 2.1.1 / axe scrollable-region-focusable).
                  tabIndex={0}
                  className="courses-scroller max-h-[56dvh] border-t [scrollbar-gutter:auto]! md:max-h-[max(420px,calc(100dvh-320px))]"
                >
                  {visibleCourses.length > 0 ? (
                    visibleCourses.map((course) => {
                      const checked = selectedSet.has(course.courseId);
                      const periodLabel =
                        course.periodNormalized !== "desconocido"
                          ? t("periodShort", { value: course.periodNormalized })
                          : null;
                      return (
                        <div
                          key={course.courseId}
                          className="courses-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t pr-1.5 pl-3 first:border-t-0 sm:pr-3 sm:pl-4"
                        >
                          <label className="flex min-w-0 cursor-pointer items-center gap-3 py-3">
                            <input
                              type="checkbox"
                              data-course-id={course.courseId}
                              checked={checked}
                              disabled={saving}
                              onChange={(event) =>
                                toggleCourse(
                                  course.courseId,
                                  event.target.checked,
                                )
                              }
                              className="m-0 size-5 shrink-0 accent-[var(--action)]"
                            />
                            <span className="min-w-0">
                              <strong className="block leading-snug font-semibold wrap-break-word text-foreground">
                                <HighlightedText
                                  text={course.title}
                                  query={query}
                                />
                              </strong>
                              <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                                <span className="font-data [font-variant-numeric:tabular-nums]">
                                  <HighlightedText
                                    text={course.code}
                                    query={query}
                                  />
                                </span>
                                {course.yearOfStudy !== null ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>
                                      {t("courseYearMeta", {
                                        year: course.yearOfStudy,
                                      })}
                                    </span>
                                  </>
                                ) : null}
                                {periodLabel ? (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{periodLabel}</span>
                                  </>
                                ) : null}
                              </span>
                            </span>
                          </label>

                          <div className="flex items-center gap-1 sm:gap-2">
                            <span className="font-data text-sm font-medium whitespace-nowrap text-foreground">
                              {t("creditsAmount", {
                                value: formatCredits(course.creditsValue),
                                system: course.creditsSystem,
                              })}
                            </span>
                            <button
                              type="button"
                              aria-label={t("detailButtonAria", {
                                title: course.title,
                              })}
                              onClick={(event) =>
                                openModal(
                                  { kind: "detail", course },
                                  event.currentTarget,
                                )
                              }
                              className="grid size-11 place-items-center rounded-full text-accent-text hover:bg-surface md:size-9 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            >
                              <GuideFileIcon />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="space-y-2 p-5">
                      <h3 className="font-display text-lg font-bold text-foreground">
                        {t("noMatchesHeading")}
                      </h3>
                      <p className="text-sm text-muted-foreground">
                        {t("noMatchesBody")}
                      </p>
                      <button
                        type="button"
                        onClick={clearAllFilters}
                        className={LINK_CLASS}
                      >
                        {t("clearFilters")}
                      </button>
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        </section>

        <aside
          aria-label={t("summaryAsideLabel")}
          className="sticky top-6 hidden max-h-[calc(100dvh-48px)] flex-col gap-4 rounded-lg border bg-surface p-5 md:flex"
        >
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-lg font-bold text-foreground">
              {t("summaryTitle")}
            </h2>
            <p className="flex flex-wrap items-baseline gap-x-2 text-foreground">
              {creditsSummary.count === 0 || creditsSummary.exact ? (
                <>
                  <strong className="font-display text-display font-bold [font-variant-numeric:tabular-nums]">
                    {creditsSummary.exact
                      ? formatCredits(creditsSummary.exact.total)
                      : "0"}
                  </strong>
                  <span>
                    {creditsSummary.exact?.system ??
                      creditsSummary.defaultCatalogSystem ??
                      t("summaryZeroCredits")}
                  </span>
                </>
              ) : (
                <strong className="font-data text-md font-semibold">
                  {creditsInlineText ?? t("summaryUnverifiableCredits")}
                </strong>
              )}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("courseCount", { count: creditsSummary.count })}
            </p>
          </div>
          {chosenListNode}
          <div className="flex flex-col gap-2">
            <Button
              type="button"
              onClick={(event) => handleSaveClick(event.currentTarget)}
              variant={hasUnsavedChanges ? "default" : "outline"}
              disabled={saveDisabled}
              className="min-h-11 w-full font-semibold"
            >
              {saving ? t("savingButton") : t("saveButton")}
            </Button>
            {saveStateNode}
          </div>
        </aside>
      </div>

      {showMobileBar ? (
        <div className="flex flex-col gap-2 rounded-lg border bg-surface p-4 md:hidden">
          <button
            ref={mobileBarTriggerRef}
            type="button"
            onClick={(event) =>
              openModal({ kind: "summary" }, event.currentTarget)
            }
            className="flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-x-3 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span className="font-data font-semibold text-foreground">
              {creditsInlineText
                ? t("mobileBarSummary", {
                    count: creditsSummary.count,
                    credits: creditsInlineText,
                  })
                : t("mobileBarCountOnly", { count: creditsSummary.count })}
            </span>
            <span className="text-sm font-semibold text-accent-text underline underline-offset-4">
              {t("mobileViewSelection")}
            </span>
          </button>
          <Button
            type="button"
            onClick={(event) => handleSaveClick(event.currentTarget)}
            variant={hasUnsavedChanges ? "default" : "outline"}
            disabled={saveDisabled}
            className="min-h-11 w-full font-semibold"
          >
            {saving ? t("savingButton") : t("saveButton")}
          </Button>
          {saveStateNode}
        </div>
      ) : null}

      <div className="sr-only" role="status" aria-live="polite">
        {liveMessage}
      </div>

      {/* biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click only; Escape triggers onCancel and close buttons handle keyboard dismissal. */}
      <dialog
        ref={dialogRef}
        aria-labelledby="courses-modal-title"
        className="courses-dialog"
        onCancel={(event) => {
          event.preventDefault();
          closeModal();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            closeModal();
          }
        }}
      >
        {modal?.kind === "detail" ? (
          <div className="space-y-3">
            <p className="text-sm font-semibold text-accent-text">
              {t("detailKicker")}
            </p>
            <h2
              id="courses-modal-title"
              className="font-display text-lg font-bold text-foreground"
            >
              {modal.course.title}
            </h2>
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
              <span className="font-data">{modal.course.code}</span>
              {modal.course.yearOfStudy !== null ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {t("courseYearMeta", { year: modal.course.yearOfStudy })}
                  </span>
                </>
              ) : null}
              {modal.course.periodNormalized !== "desconocido" ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {t("periodAria", { value: modal.course.periodNormalized })}
                  </span>
                </>
              ) : null}
            </p>

            <dl className="grid grid-cols-1 gap-3 border-y py-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t("detailCreditsLabel")}
                </dt>
                <dd className="font-data font-medium text-foreground [font-variant-numeric:tabular-nums]">
                  {t("creditsAmount", {
                    value: formatCredits(modal.course.creditsValue),
                    system: modal.course.creditsSystem,
                  })}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t("detailAcademicYearLabel")}
                </dt>
                <dd className="font-data text-foreground">
                  {formatAcademicYear(modal.course.academicYear)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t("detailPeriodLabel")}
                </dt>
                <dd className="text-foreground">
                  {modal.course.periodRaw ??
                    (modal.course.periodNormalized !== "desconocido"
                      ? t("periodAria", {
                          value: modal.course.periodNormalized,
                        })
                      : t("detailPeriodUnknown"))}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t("detailLanguagesLabel")}
                </dt>
                <dd className="text-foreground">
                  {modal.course.languages.length > 0
                    ? format.list(modal.course.languages)
                    : t("detailLanguagesUnknown")}
                </dd>
              </div>
              {modal.course.capturedAt ? (
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted-foreground">
                    {t("detailCapturedAtLabel")}
                  </dt>
                  <dd className="text-foreground">
                    <time dateTime={modal.course.capturedAt}>
                      {format.dateTime(new Date(modal.course.capturedAt), {
                        dateStyle: "long",
                        timeZone: "Europe/Madrid",
                      })}
                    </time>
                  </dd>
                </div>
              ) : null}
            </dl>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              {(() => {
                const guideUrl = safeGuideUrl(modal.course.sourceUrl);
                return guideUrl ? (
                  <a
                    href={guideUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={LINK_CLASS}
                  >
                    {t("detailOpenOfficial")}
                    <span className="sr-only"> {t("detailExternalHint")}</span>
                  </a>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {t("detailNoSource")}
                  </span>
                );
              })()}
              <Link
                href={`/catalogo/${institutionId}/${degreeId}`}
                className={LINK_CLASS}
              >
                {t("detailCatalogLink")}
              </Link>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                data-modal-close=""
                onClick={closeModal}
                className="min-h-11"
              >
                {t("detailClose")}
              </Button>
            </div>
          </div>
        ) : null}

        {modal?.kind === "summary" ? (
          <div className="flex max-h-[75dvh] flex-col gap-3">
            <h2
              id="courses-modal-title"
              className="font-display text-lg font-bold text-foreground"
            >
              {t("summaryTitle")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {creditsInlineText
                ? t("mobileBarSummary", {
                    count: creditsSummary.count,
                    credits: creditsInlineText,
                  })
                : t("mobileBarCountOnly", { count: creditsSummary.count })}
            </p>
            {chosenListNode}
            <div className="flex flex-wrap gap-3 pt-1">
              <Button
                type="button"
                variant="outline"
                data-modal-close=""
                onClick={closeModal}
                className="min-h-11"
              >
                {t("summaryModalContinue")}
              </Button>
              <Button
                type="button"
                onClick={(event) => handleSaveClick(event.currentTarget)}
                variant={hasUnsavedChanges ? "default" : "outline"}
                disabled={saveDisabled}
                className="min-h-11 font-semibold"
              >
                {saving ? t("savingButton") : t("saveButton")}
              </Button>
            </div>
          </div>
        ) : null}

        {modal?.kind === "confirm-empty" ? (
          <div className="space-y-3">
            <h2
              id="courses-modal-title"
              className="font-display text-lg font-bold text-foreground"
            >
              {t("confirmEmptyTitle")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t("confirmEmptyBody")}
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                data-modal-close=""
                onClick={closeModal}
                disabled={saving}
                className="min-h-11"
              >
                {t("confirmEmptyKeep")}
              </Button>
              <Button
                type="button"
                onClick={() => void persistSelection([])}
                disabled={saving}
                className="min-h-11 font-semibold"
              >
                {saving ? t("savingButton") : t("confirmEmptyAccept")}
              </Button>
            </div>
          </div>
        ) : null}

        {modal?.kind === "confirm-leave" ? (
          <div className="space-y-3">
            <h2
              id="courses-modal-title"
              className="font-display text-lg font-bold text-foreground"
            >
              {t("confirmLeaveTitle")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t("confirmLeaveBody")}
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                data-modal-close=""
                onClick={closeModal}
                className="min-h-11"
              >
                {t("confirmLeaveKeep")}
              </Button>
              <Button
                type="button"
                onClick={() => {
                  if (dialogRef.current?.open) dialogRef.current.close();
                  setModal(null);
                  releaseExits.current?.();
                  Promise.resolve(leaveRef.current?.()).catch(() =>
                    setFailedExits((count) => count + 1),
                  );
                }}
                className="min-h-11 font-semibold"
              >
                {t("confirmLeaveDiscard")}
              </Button>
            </div>
          </div>
        ) : null}
      </dialog>
    </div>
  );
}
