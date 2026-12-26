"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import {
  type AccreditedPeriod,
  availablePeriodFilters,
  availableYearFilters,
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
  "rounded-sm text-sm font-semibold text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function SearchIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0 text-accent-text"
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

  const closeModal = useCallback(() => {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
    }
    setModal(null);
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (target?.isConnected) {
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
        const response = await fetch("/api/estudiante/contexto", {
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
          } else {
            setErrorKind("generic");
          }
          setSaving(false);
          return;
        }

        if (dialogRef.current?.open) {
          dialogRef.current.close();
        }
        setModal(null);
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

  const handleHomeNavClick = useCallback(
    (opener?: HTMLElement | null) => {
      if (hasUnsavedChanges) {
        openModal({ kind: "confirm-leave" }, opener);
        return;
      }
      router.push("/estudiante");
    },
    [hasUnsavedChanges, openModal, router],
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
        };
      }),
    [draftSelection, availableById, unavailableById, t],
  );

  const chosenListNode =
    chosenEntries.length > 0 ? (
      <ul
        aria-label={t("chosenListLabel")}
        className="mb-3 min-h-0 flex-1 divide-y divide-border overflow-y-auto overscroll-contain pr-1"
      >
        {chosenEntries.map((item) => (
          <li
            key={item.courseId}
            className="flex items-center justify-between gap-2 py-2 text-sm"
          >
            <div className="min-w-0 flex-1">
              <span className="block leading-snug text-foreground">
                {item.title}
              </span>
              {item.unavailable ? (
                <span className="mt-0.5 inline-block rounded bg-status-conditional-bg px-1.5 py-0.5 text-xs font-medium text-status-conditional">
                  {t(
                    item.outsidePlan ? "outsidePlanBadge" : "unavailableBadge",
                  )}
                </span>
              ) : null}
            </div>
            <small className="shrink-0 font-data text-xs text-muted-foreground [font-variant-numeric:tabular-nums]">
              {item.creditsText}
            </small>
            <button
              type="button"
              data-remove-course={item.courseId}
              aria-label={t("removeCourseAria", { title: item.title })}
              onClick={() => removeFromSummary(item.courseId)}
              disabled={saving}
              className="grid size-8 shrink-0 place-items-center rounded-full text-lg leading-none text-accent-text hover:bg-stone focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    ) : (
      <p className="mb-3 text-sm leading-relaxed text-muted-foreground">
        {t("summaryEmptyHelp")}
      </p>
    );

  const showMobileBar = !isEmptyCatalog || savedSelection.length > 0;

  return (
    <div className="flex flex-col gap-4 pb-6">
      <nav
        aria-label={t("breadcrumbLabel")}
        className="flex items-center gap-2 text-sm text-muted-foreground"
      >
        {hasUnsavedChanges ? (
          <button
            type="button"
            onClick={(event) => handleHomeNavClick(event.currentTarget)}
            className={LINK_CLASS}
          >
            {t("breadcrumbHome")}
          </button>
        ) : (
          <Link href="/estudiante" className={LINK_CLASS}>
            {t("breadcrumbHome")}
          </Link>
        )}
        <span aria-hidden="true">/</span>
        <span aria-current="page">{t("breadcrumbCurrent")}</span>
      </nav>

      <section aria-labelledby="courses-page-title" className="space-y-1.5">
        <p className="font-data text-xs font-semibold tracking-[0.11em] text-accent-text uppercase">
          {t("kicker")}
        </p>
        <h1
          id="courses-page-title"
          tabIndex={-1}
          className="font-display text-[clamp(30px,3.3vw,46px)] leading-[1.13] font-medium tracking-[-0.03em] text-foreground focus:outline-none"
        >
          {t("title")}
        </h1>
        <p className="max-w-[72ch] text-[15px] leading-relaxed text-muted-foreground sm:text-base">
          {t("description")}
        </p>
        {degreeName || institutionName || studyPlanCode ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-sm text-muted-foreground">
            {degreeName ? (
              <strong className="font-semibold text-ink-2">{degreeName}</strong>
            ) : null}
            {degreeName && institutionName ? (
              <span aria-hidden="true">·</span>
            ) : null}
            {institutionName ? <span>{institutionName}</span> : null}
            {studyPlanCode ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{t("contextPlan", { plan: studyPlanCode })}</span>
              </>
            ) : null}
          </div>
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
                className="min-h-10 rounded-[8px]"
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
              chosenEntries.some((item) => item.outsidePlan)
                ? "outsidePlanTitle"
                : "unavailableBannerTitle",
            )}
          </AlertTitle>
          <AlertDescription>
            {t("unavailableBannerBody", {
              count: creditsSummary.unavailableCount,
            })}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-[minmax(0,1.9fr)_minmax(270px,0.87fr)] md:gap-6">
        <section
          aria-label={t("catalogRegionLabel")}
          className={`courses-panel rounded-[14px] border border-border-strong bg-surface ${
            isEmptyCatalog ? "courses-panel--empty" : ""
          }`}
        >
          {!isEmptyCatalog ? (
            <div className="grid gap-3 border-b border-border bg-surface px-3.5 pt-3 pb-2.5 sm:px-5 sm:pt-4 sm:pb-3">
              <div className="grid gap-1.5">
                <label
                  htmlFor="courses-search"
                  className="text-[15px] font-semibold text-foreground"
                >
                  {t("searchLabel")}
                </label>
                <div className="courses-searchbox flex items-center gap-3 rounded-[10px] px-3">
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
                    className="min-h-11 w-full min-w-0 border-0 bg-transparent py-2.5 text-base font-normal text-foreground placeholder:text-muted-foreground focus:outline-none"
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
                      className="grid size-8 shrink-0 place-items-center rounded-full text-xl leading-none text-accent-text hover:bg-stone focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>

              {yearOptions.length > 0 || periodOptions.length > 0 ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground sm:text-sm">
                  {yearOptions.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span aria-hidden="true">{t("yearFilterLabel")}</span>
                      <fieldset className="flex min-w-0 flex-wrap gap-0.5 rounded-[8px] border border-border bg-background p-0.5">
                        <legend className="sr-only">
                          {t("yearFilterLabel")}
                        </legend>
                        <label className="courses-seg text-xs sm:text-sm">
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
                            className="courses-seg text-xs sm:text-sm"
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
                      <fieldset className="flex min-w-0 flex-wrap gap-0.5 rounded-[8px] border border-border bg-background p-0.5">
                        <legend className="sr-only">
                          {t("periodFilterLabel")}
                        </legend>
                        <label className="courses-seg text-xs sm:text-sm">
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
                            className="courses-seg text-xs sm:text-sm"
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
                <h2 className="font-display text-2xl font-medium text-foreground">
                  {studyPlanCode
                    ? t("emptyCatalogPlanHeading")
                    : t("emptyCatalogHeading")}
                </h2>
                <p className="max-w-[58ch] text-sm leading-relaxed text-muted-foreground sm:text-base">
                  {t("emptyCatalogBody")}
                </p>
                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <Link href="/estudiante" className={LINK_CLASS}>
                    {t("backToHome")}
                  </Link>
                  <Link href="/estudiante/contexto" className={LINK_CLASS}>
                    {t("editProfileLink")}
                  </Link>
                </div>
              </div>
            ) : (
              <>
                <div className="flex min-h-[37px] flex-none items-baseline justify-between gap-3 bg-background px-3.5 py-1.5 text-xs text-muted-foreground sm:px-5 sm:text-sm">
                  <strong role="status" className="font-semibold text-ink-2">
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
                  className="courses-scroller"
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
                          className="courses-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t border-border py-0.5 pr-1.5 pl-2.5 sm:pr-3 sm:pl-4"
                        >
                          <label className="flex min-w-0 cursor-pointer items-center gap-2.5 py-2.5 sm:gap-3">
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
                              className="m-0 size-[19px] shrink-0 accent-[var(--action)]"
                            />
                            <span className="min-w-0">
                              <strong className="block text-sm leading-snug font-medium text-foreground sm:text-[15px]">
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
                            <span className="courses-credits-pill rounded-[5px] bg-stone px-1.5 py-0.5 font-data text-xs font-semibold whitespace-nowrap text-foreground [font-variant-numeric:tabular-nums] sm:px-2">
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
                              className="grid size-9 place-items-center rounded-full text-accent-text hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            >
                              <GuideFileIcon />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="space-y-2 p-5">
                      <h3 className="font-display text-xl font-medium text-foreground">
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
          className="courses-summary hidden self-start overflow-hidden rounded-[14px] border border-border-strong bg-surface md:flex md:flex-col"
        >
          <div className="flex-none bg-action px-6 py-5 text-on-action">
            <h2 className="font-display text-[26px] leading-tight font-medium text-on-action">
              {t("summaryTitle")}
            </h2>
            <div className="mt-2 flex flex-wrap items-baseline gap-2">
              {creditsSummary.count === 0 ? (
                <>
                  <strong className="font-display text-[38px] leading-[1.08] font-medium [font-variant-numeric:tabular-nums]">
                    0
                  </strong>
                  <span className="text-sm text-on-action/90">
                    {creditsSummary.defaultCatalogSystem ??
                      t("summaryZeroCredits")}
                  </span>
                </>
              ) : creditsSummary.exact ? (
                <>
                  <strong className="font-display text-[38px] leading-[1.08] font-medium [font-variant-numeric:tabular-nums]">
                    {formatCredits(creditsSummary.exact.total)}
                  </strong>
                  <span className="text-sm text-on-action/90">
                    {creditsSummary.exact.system}
                  </span>
                </>
              ) : (
                <span className="text-base font-medium text-on-action [font-variant-numeric:tabular-nums]">
                  {creditsInlineText ?? t("summaryUnverifiableCredits")}
                </span>
              )}
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col p-5">
            <p className="mb-2.5 text-sm font-medium text-foreground">
              {t("courseCount", { count: creditsSummary.count })}
            </p>
            {chosenListNode}
            <Button
              type="button"
              onClick={(event) => handleSaveClick(event.currentTarget)}
              disabled={saveDisabled}
              className="mt-auto min-h-11 w-full flex-none rounded-[8px] text-[15px] font-semibold"
            >
              {saving ? t("savingButton") : t("saveButton")}
            </Button>
          </div>
        </aside>
      </div>

      {showMobileBar ? (
        <div className="sticky bottom-0 z-20 flex items-center justify-between gap-2 rounded-[10px] border border-border-strong bg-surface px-3 py-2 shadow-sm md:hidden">
          <button
            ref={mobileBarTriggerRef}
            type="button"
            onClick={(event) =>
              openModal({ kind: "summary" }, event.currentTarget)
            }
            className="min-w-0 rounded-sm text-left text-sm font-semibold text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span className="block truncate">
              {creditsInlineText
                ? t("mobileBarSummary", {
                    count: creditsSummary.count,
                    credits: creditsInlineText,
                  })
                : t("mobileBarCountOnly", { count: creditsSummary.count })}
            </span>
            <small className="block text-xs font-normal text-muted-foreground no-underline">
              {t("mobileViewSelection")}
            </small>
          </button>
          <Button
            type="button"
            onClick={(event) => handleSaveClick(event.currentTarget)}
            disabled={saveDisabled}
            className="min-h-11 shrink-0 rounded-[8px] px-3.5 text-sm font-semibold"
          >
            {saving ? t("savingButton") : t("saveButton")}
          </Button>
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
            <p className="font-data text-xs font-semibold tracking-[0.11em] text-accent-text uppercase">
              {t("detailKicker")}
            </p>
            <h2
              id="courses-modal-title"
              className="font-display text-2xl leading-tight font-medium text-foreground"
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

            <dl className="grid grid-cols-1 gap-2.5 rounded-[10px] border border-border bg-background p-3.5 text-sm sm:grid-cols-2">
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
                  {modal.course.academicYear}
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
                className="min-h-11 rounded-[8px]"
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
              className="font-display text-2xl font-medium text-foreground"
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
                className="min-h-11 rounded-[8px]"
              >
                {t("summaryModalContinue")}
              </Button>
              <Button
                type="button"
                onClick={(event) => handleSaveClick(event.currentTarget)}
                disabled={saveDisabled}
                className="min-h-11 rounded-[8px] font-semibold"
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
              className="font-display text-2xl font-medium text-foreground"
            >
              {t("confirmEmptyTitle")}
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t("confirmEmptyBody")}
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                data-modal-close=""
                onClick={closeModal}
                disabled={saving}
                className="min-h-11 rounded-[8px]"
              >
                {t("confirmEmptyKeep")}
              </Button>
              <Button
                type="button"
                onClick={() => void persistSelection([])}
                disabled={saving}
                className="min-h-11 rounded-[8px] font-semibold"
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
              className="font-display text-2xl font-medium text-foreground"
            >
              {t("confirmLeaveTitle")}
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t("confirmLeaveBody")}
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                data-modal-close=""
                onClick={closeModal}
                className="min-h-11 rounded-[8px]"
              >
                {t("confirmLeaveKeep")}
              </Button>
              <Button
                type="button"
                onClick={() => {
                  if (dialogRef.current?.open) dialogRef.current.close();
                  setModal(null);
                  router.push("/estudiante");
                }}
                className="min-h-11 rounded-[8px] font-semibold"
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
