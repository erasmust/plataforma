"use client";

import type { MobilityPeriod } from "@ea/mobility";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { type ReactNode, useMemo, useState } from "react";
import { Input } from "../../../../components/ui/input";
import { Label } from "../../../../components/ui/label";
import { formatAcademicYear } from "../../_home/hero";
import { Icon } from "../../_home/icons";
import {
  availableYearFilters,
  filterOriginCourses,
  formatCredits,
  type SelectableOriginCourse,
  type SelectionCreditsSummary,
  safeGuideUrl,
} from "../../asignaturas/courses-model";
import {
  ACADEMIC_YEAR_OTHER,
  ACADEMIC_YEAR_UNKNOWN,
  applyStudyPlanChange,
  type ContextDegreeOption,
  type ContextInstitutionOption,
  type ContextPlanCohortOption,
  type ContextStudyPlanOption,
  MOBILITY_PERIODS,
  PRESET_LANGUAGES,
  type ProfileDraft,
  type StepValidationError,
} from "../profile-model";
import {
  Chip,
  ChoiceCard,
  ChoiceList,
  ChoiceRow,
  ListFilter,
  LONG_LIST,
  RadioList,
} from "./welcome-choice";

export type ChangeDraft = (
  change: (current: ProfileDraft) => ProfileDraft,
) => void;

const LEAD = "mb-7 max-w-[44ch] text-lg leading-normal text-muted-foreground";
const GROUP_LABEL = "mb-2 text-md font-medium text-muted-foreground";
const TEXT_ACTION =
  "min-h-11 cursor-pointer rounded-sm font-medium text-accent-text underline decoration-1 underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const SELECT =
  "min-h-12 w-full rounded-md border border-input bg-surface px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function CatalogNote({ children }: { children: ReactNode }) {
  const t = useTranslations("StudentWelcome");
  return (
    <p className="mt-4 text-pretty text-muted-foreground">
      {children}{" "}
      <Link
        href="/catalogo"
        className="rounded-sm font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {t("exploreCatalog")}
      </Link>
    </p>
  );
}

export function InstitutionStep({
  heading,
  draft,
  onSelect,
  institutions,
}: {
  heading: ReactNode;
  draft: ProfileDraft;
  onSelect: (institutionId: string) => void;
  institutions: readonly ContextInstitutionOption[];
}) {
  const t = useTranslations("StudentWelcome");
  const tProfile = useTranslations("StudentContext");
  return (
    <>
      {heading}
      <p className={LEAD}>
        {t("institutionLead", { count: institutions.length })}
      </p>
      <div>
        <RadioList
          name="institutionId"
          legend={t("institutionTitle")}
          options={institutions.map((entry) => ({
            id: entry.id,
            label: entry.name,
            detail: entry.code === entry.name ? null : entry.code,
          }))}
          value={draft.institutionId}
          onSelect={onSelect}
          filterLabel={tProfile("institutionFilterLabel")}
          filterPlaceholder={tProfile("institutionFilterPlaceholder")}
          filterEmpty={tProfile("institutionFilterEmpty")}
        />
        <CatalogNote>{t("institutionMissing")}</CatalogNote>
      </div>
    </>
  );
}

/** Plan and year of entry: only some students need them, all can skip them. */
function StudyDetails({
  draft,
  onChange,
  plans,
  cohorts,
}: {
  draft: ProfileDraft;
  onChange: ChangeDraft;
  plans: readonly ContextStudyPlanOption[];
  cohorts: readonly ContextPlanCohortOption[];
}) {
  const t = useTranslations("StudentWelcome");
  const tProfile = useTranslations("StudentContext");
  const shown = cohorts.filter(
    (entry) => !draft.studyPlanId || entry.studyPlanId === draft.studyPlanId,
  );
  return (
    <details
      // With several plans the choice changes the courses: show it at once.
      open={
        plans.length > 1 || Boolean(draft.studyPlanId || draft.planCohortId)
      }
      className="group/details mt-4 mb-4 border-b pb-3"
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-sm font-medium hover:text-accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <Icon
          name="chevron"
          size={18}
          className="shrink-0 -rotate-90 text-muted-foreground transition-transform group-open/details:rotate-0 motion-reduce:transition-none"
        />
        {t("detailsSummary")}
      </summary>
      <p className="mb-3 text-sm text-pretty text-muted-foreground">
        {t("detailsHint")}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {plans.length > 0 ? (
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="welcome-plan">{tProfile("studyPlanLabel")}</Label>
            <select
              id="welcome-plan"
              value={draft.studyPlanId}
              onChange={({ target: { value } }) =>
                onChange((current) =>
                  applyStudyPlanChange(current, value, cohorts),
                )
              }
              className={SELECT}
            >
              <option value="">{tProfile("optionalUnselected")}</option>
              {plans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.code}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {shown.length > 0 ? (
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="welcome-cohort">{tProfile("cohortLabel")}</Label>
            <select
              id="welcome-cohort"
              value={draft.planCohortId}
              onChange={({ target: { value } }) =>
                onChange((current) => ({ ...current, planCohortId: value }))
              }
              className={SELECT}
            >
              <option value="">{tProfile("optionalUnselected")}</option>
              {shown.map((cohort) => (
                <option key={cohort.id} value={cohort.id}>
                  {formatAcademicYear(cohort.academicYear)}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>
    </details>
  );
}

export function DegreeStep({
  heading,
  draft,
  onChange,
  onSelect,
  onChangeInstitution,
  institution,
  degrees,
  studyPlans,
  planCohorts,
}: {
  heading: ReactNode;
  draft: ProfileDraft;
  onChange: ChangeDraft;
  onSelect: (degreeId: string) => void;
  onChangeInstitution: () => void;
  institution: ContextInstitutionOption | undefined;
  /** Degrees of this university. */
  degrees: readonly ContextDegreeOption[];
  studyPlans: readonly ContextStudyPlanOption[];
  planCohorts: readonly ContextPlanCohortOption[];
}) {
  const t = useTranslations("StudentWelcome");
  const tProfile = useTranslations("StudentContext");
  const [missing, setMissing] = useState(false);
  const plans = studyPlans.filter((entry) => entry.degreeId === draft.degreeId);
  const cohorts = planCohorts.filter(
    (entry) => entry.degreeId === draft.degreeId,
  );
  const only = degrees.length === 1 ? degrees[0] : undefined;
  const name = institution?.name ?? "";
  return (
    <>
      {heading}
      <p className={LEAD}>
        {t(only ? "degreeOnlyLead" : "degreeLead", { institution: name })}
      </p>
      <div>
        {only ? (
          <fieldset>
            <legend className="sr-only">{t("degreeOnlyTitle")}</legend>
            <ChoiceCard
              type="radio"
              name="degreeId"
              value={only.id}
              checked={draft.degreeId === only.id}
              onChange={() => onSelect(only.id)}
              badge={(institution?.code || name).slice(0, 6)}
              detail={[
                name,
                plans.length === 1 && plans[0]
                  ? tProfile("summaryPlanDetail", { plan: plans[0].code })
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            >
              {only.name}
            </ChoiceCard>
          </fieldset>
        ) : (
          <RadioList
            name="degreeId"
            legend={t("degreeTitle")}
            options={degrees.map((entry) => ({
              id: entry.id,
              label: entry.name,
            }))}
            value={draft.degreeId}
            onSelect={onSelect}
            filterLabel={t("degreeFilterLabel")}
            filterPlaceholder={t("degreeFilterPlaceholder")}
            filterEmpty={t("degreeFilterEmpty")}
          />
        )}
        {plans.length > 0 || cohorts.length > 0 ? (
          <StudyDetails
            key={draft.degreeId}
            draft={draft}
            onChange={onChange}
            plans={plans}
            cohorts={cohorts}
          />
        ) : null}
        <div className="mt-2 flex flex-wrap gap-x-6">
          <button
            type="button"
            aria-expanded={missing}
            onClick={() => setMissing(!missing)}
            className={TEXT_ACTION}
          >
            {t("degreeMissing")}
          </button>
          <button
            type="button"
            onClick={onChangeInstitution}
            className={TEXT_ACTION}
          >
            {t("institutionChange")}
          </button>
        </div>
        <div role="status">
          {missing ? <CatalogNote>{t("degreeMissingBody")}</CatalogNote> : null}
        </div>
      </div>
    </>
  );
}

/** Which halves of the year each period fills, only as a drawing. */
const HALVES: Partial<Record<MobilityPeriod, readonly boolean[]>> = {
  S1: [true, false],
  S2: [false, true],
  anual: [true, true],
};

export function WhenStep({
  heading,
  draft,
  onChange,
  yearPresets,
  error,
}: {
  heading: ReactNode;
  draft: ProfileDraft;
  onChange: ChangeDraft;
  yearPresets: readonly string[];
  error: StepValidationError | null;
}) {
  const t = useTranslations("StudentWelcome");
  const tProfile = useTranslations("StudentContext");
  const years = [
    ...yearPresets.map((year) => ({
      value: year,
      label: formatAcademicYear(year),
    })),
    { value: ACADEMIC_YEAR_OTHER, label: tProfile("academicYearOther") },
    { value: ACADEMIC_YEAR_UNKNOWN, label: tProfile("academicYearUnknown") },
  ];
  const yearError =
    error === "enterAcademicYear" || error === "invalidAcademicYear";
  const languageError =
    error === "enterOtherLanguage" ||
    error === "otherLanguageTooLong" ||
    error === "tooManyLanguages";
  return (
    <>
      {heading}
      <p className={LEAD}>{t("whenLead")}</p>
      <div className="grid gap-6">
        <fieldset
          aria-describedby={
            error === "chooseOption" ? "welcome-error" : undefined
          }
        >
          <legend className="sr-only">{t("periodLegend")}</legend>
          <div className="grid gap-2 min-[360px]:grid-cols-3 sm:gap-2.5">
            {MOBILITY_PERIODS.map((value) => (
              <label
                key={value}
                className="group relative cursor-pointer rounded-lg border border-input px-[11px] py-3.5 leading-tight font-medium transition-colors hover:border-foreground has-[:checked]:border-accent-text has-[:checked]:bg-tint has-[:checked]:inset-ring has-[:checked]:inset-ring-accent-text has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring sm:px-3 sm:py-4 sm:text-base"
              >
                <input
                  type="radio"
                  name="period"
                  value={value}
                  checked={draft.period === value}
                  onChange={() =>
                    onChange((current) => ({ ...current, period: value }))
                  }
                  className="absolute inset-0 m-0 size-full cursor-pointer opacity-0"
                />
                <span
                  aria-hidden="true"
                  className="mb-4 grid grid-cols-2 gap-1 sm:mb-[26px]"
                >
                  {HALVES[value]?.map((filled, index) => (
                    <span
                      key={index === 0 ? "first" : "second"}
                      className={`h-2 rounded-sm ${filled ? "bg-sun" : "bg-border-strong group-has-[:checked]:bg-fit-partial"}`}
                    />
                  ))}
                </span>
                {tProfile("periodOption", { value })}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className={GROUP_LABEL}>{t("yearLegend")}</legend>
          <div className="flex flex-wrap gap-2">
            {years.map(({ value, label }) => (
              <Chip
                key={value}
                type="radio"
                name="academicYearChoice"
                value={value}
                checked={draft.academicYearChoice === value}
                onChange={() =>
                  onChange((current) => ({
                    ...current,
                    academicYearChoice: value,
                  }))
                }
              >
                {label}
              </Chip>
            ))}
          </div>
          {draft.academicYearChoice === ACADEMIC_YEAR_OTHER ? (
            <div className="mt-3 max-w-xs space-y-1.5">
              <Label htmlFor="welcome-other-year">
                {tProfile("academicYearOtherLabel")}
              </Label>
              <Input
                id="welcome-other-year"
                value={draft.customAcademicYear}
                onChange={({ target: { value } }) =>
                  onChange((current) => ({
                    ...current,
                    customAcademicYear: value,
                  }))
                }
                placeholder={tProfile("academicYearPlaceholder")}
                aria-invalid={yearError || undefined}
                aria-describedby={yearError ? "welcome-error" : undefined}
              />
            </div>
          ) : null}
        </fieldset>

        <fieldset>
          <legend className={GROUP_LABEL}>{t("languagesLegend")}</legend>
          <div className="flex flex-wrap gap-2">
            {PRESET_LANGUAGES.map((language) => (
              <Chip
                key={language}
                type="checkbox"
                name="language"
                value={language}
                checked={draft.selectedLanguages.includes(language)}
                onChange={(on) =>
                  onChange((current) => ({
                    ...current,
                    selectedLanguages: on
                      ? [...current.selectedLanguages, language]
                      : current.selectedLanguages.filter(
                          (entry) => entry !== language,
                        ),
                  }))
                }
              >
                {tProfile("languageOption", { value: language })}
              </Chip>
            ))}
            <Chip
              type="checkbox"
              name="languageOther"
              value="other"
              checked={draft.otherLanguageEnabled}
              onChange={(on) =>
                onChange((current) => ({
                  ...current,
                  otherLanguageEnabled: on,
                }))
              }
            >
              {tProfile("languageOther")}
            </Chip>
          </div>
          {draft.otherLanguageEnabled ? (
            <div className="mt-3 max-w-sm space-y-1.5">
              <Label htmlFor="welcome-other-language">
                {tProfile("languageOtherLabel")}
              </Label>
              <Input
                id="welcome-other-language"
                maxLength={400}
                value={draft.otherLanguageText}
                onChange={({ target: { value } }) =>
                  onChange((current) => ({
                    ...current,
                    otherLanguageText: value,
                  }))
                }
                placeholder={tProfile("languageOtherPlaceholder")}
                aria-invalid={languageError || undefined}
                aria-describedby={languageError ? "welcome-error" : undefined}
              />
              <p className="text-sm text-muted-foreground">
                {tProfile("languageOtherHelp")}
              </p>
            </div>
          ) : null}
        </fieldset>
      </div>
    </>
  );
}

/** The running total, large. Different credit systems are never added up. */
function CreditsFigure({ credits }: { credits: SelectionCreditsSummary }) {
  const t = useTranslations("StudentWelcome");
  const figures =
    credits.breakdown.length > 0
      ? credits.breakdown
      : [{ system: credits.defaultCatalogSystem ?? t("credits"), total: "0" }];
  return (
    <p className="flex shrink-0 gap-4 text-right">
      {figures.map((figure) => (
        <span
          key={figure.system}
          className="text-sm leading-tight text-muted-foreground"
        >
          <span
            className={`block font-data leading-[0.95] font-bold tracking-[-0.045em] text-sun ${figures.length > 1 ? "text-[28px]" : "text-[46px]"}`}
          >
            {formatCredits(figure.total)}
          </span>
          {figure.system}
        </span>
      ))}
    </p>
  );
}

/** The public guide where the credits of the row were read. */
function GuideLink({ course }: { course: SelectableOriginCourse }) {
  const t = useTranslations("StudentWelcome");
  const url = safeGuideUrl(course.sourceUrl);
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={t("courseGuide")}
      className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-soft hover:text-accent-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
    >
      <Icon name="document" size={18} />
      <span className="sr-only">
        {t("courseGuideOf", {
          title: course.title,
          year: formatAcademicYear(course.academicYear),
        })}
      </span>
    </a>
  );
}

function CourseList({
  courses,
  selected,
  requestedYear,
  maxCourses,
  onToggle,
}: {
  courses: readonly SelectableOriginCourse[];
  selected: readonly string[];
  /** Academic year answered, or null. An edition can be of another one. */
  requestedYear: string | null;
  maxCourses: number;
  onToggle: (courseId: string, on: boolean) => void;
}) {
  const t = useTranslations("StudentWelcome");
  const tCourses = useTranslations("StudentCourses");
  const [query, setQuery] = useState("");
  const [year, setYear] = useState<number | null>(null);
  const long = courses.length > LONG_LIST;
  const years = useMemo(
    () => (long ? availableYearFilters(courses) : []),
    [courses, long],
  );
  const full = selected.length >= maxCourses;
  const visible = useMemo(
    () => filterOriginCourses(courses, { query, year, period: null }),
    [courses, query, year],
  );
  return (
    <div>
      {long ? (
        <ListFilter
          id="welcome-course-filter"
          label={tCourses("searchLabel")}
          placeholder={tCourses("searchPlaceholder")}
          value={query}
          onChange={setQuery}
        />
      ) : null}
      {years.length > 0 ? (
        <fieldset className="mb-3 flex flex-wrap gap-2">
          <legend className="sr-only">{tCourses("yearFilterLabel")}</legend>
          {[null, ...years].map((option) => (
            <Chip
              key={option ?? "all"}
              type="radio"
              name="courseYear"
              value={String(option ?? "")}
              checked={year === option}
              onChange={() => setYear(option)}
            >
              {option === null
                ? tCourses("yearAll")
                : tCourses("yearAria", { year: option })}
            </Chip>
          ))}
        </fieldset>
      ) : null}
      {long ? (
        <p role="status" className="mb-2 text-sm text-muted-foreground">
          {tCourses("courseCount", { count: visible.length })}
        </p>
      ) : null}
      <p
        role="status"
        className={
          full ? "mb-3 rounded-md bg-accent-soft px-3 py-2 text-sm" : undefined
        }
      >
        {full ? t("coursesFull", { count: maxCourses }) : null}
      </p>
      {visible.length === 0 ? (
        <p className="border-y py-4 text-muted-foreground">
          {tCourses("noMatchesBody")}
        </p>
      ) : (
        <ChoiceList
          legend={t("coursesTitle")}
          items={visible}
          isChosen={(course) => selected.includes(course.courseId)}
        >
          {(course) => (
            <ChoiceRow
              key={course.courseId}
              type="checkbox"
              name="originCourseIds"
              value={course.courseId}
              checked={selected.includes(course.courseId)}
              disabled={full && !selected.includes(course.courseId)}
              onChange={(on) => onToggle(course.courseId, on)}
              detail={[
                course.code,
                course.yearOfStudy === null
                  ? null
                  : tCourses("courseYearMeta", { year: course.yearOfStudy }),
                course.academicYear === requestedYear
                  ? null
                  : t("courseEdition", {
                      year: formatAcademicYear(course.academicYear),
                    }),
              ]
                .filter(Boolean)
                .join(" · ")}
              end={
                <span className="shrink-0 font-data text-sm text-muted-foreground">
                  {tCourses("creditsAmount", {
                    value: formatCredits(course.creditsValue),
                    system: course.creditsSystem,
                  })}
                </span>
              }
              aside={<GuideLink course={course} />}
            >
              {course.title}
            </ChoiceRow>
          )}
        </ChoiceList>
      )}
    </div>
  );
}

export function CoursesStep({
  heading,
  state,
  courses,
  selected,
  requestedYear,
  maxCourses,
  credits,
  removed,
  unchecked,
  onToggle,
  onRetry,
}: {
  heading: ReactNode;
  state: "loading" | "ready" | "failed";
  courses: readonly SelectableOriginCourse[];
  selected: readonly string[];
  /** Academic year answered, or null. An edition can be of another one. */
  requestedYear: string | null;
  maxCourses: number;
  credits: SelectionCreditsSummary;
  /** Chosen before, but not offered for the studies chosen now. */
  removed: number;
  /** Chosen before, while the catalogue has not said if it offers them. */
  unchecked: number;
  onToggle: (courseId: string, on: boolean) => void;
  onRetry: () => void;
}) {
  const t = useTranslations("StudentWelcome");
  const tCourses = useTranslations("StudentCourses");
  const listed = state === "ready" && courses.length > 0;
  return (
    <>
      <div className="mb-3 flex items-end justify-between gap-5">
        {heading}
        {listed ? <CreditsFigure credits={credits} /> : null}
      </div>
      {listed ? <p className={LEAD}>{t("coursesLead")}</p> : null}
      {removed > 0 && state === "ready" ? (
        <p
          role="status"
          className="mb-4 rounded-md bg-accent-soft px-3 py-2 text-sm"
        >
          {t("coursesRemoved", { count: removed })}
        </p>
      ) : null}
      {state === "loading" ? (
        <p role="status" className="border-y py-6 text-muted-foreground">
          {t("coursesLoading")}
        </p>
      ) : null}
      {state === "failed" ? (
        <div role="alert" className="border-y py-5">
          <p className="font-bold">{t("coursesFailedTitle")}</p>
          <p className="mt-1 text-pretty text-muted-foreground">
            {unchecked > 0
              ? t("coursesFailedWithSelection", { count: unchecked })
              : t("coursesFailedBody")}
          </p>
          <button type="button" onClick={onRetry} className={TEXT_ACTION}>
            {t("coursesRetry")}
          </button>
        </div>
      ) : null}
      {state === "ready" && courses.length === 0 ? (
        <div role="status" className="border-y py-5">
          <h2 className="text-lg">{tCourses("emptyCatalogHeading")}</h2>
          <p className="mt-1 text-pretty text-muted-foreground">
            {t("coursesEmptyBody")}
          </p>
        </div>
      ) : null}
      {listed ? (
        <CourseList
          courses={courses}
          selected={selected}
          requestedYear={requestedYear}
          maxCourses={maxCourses}
          onToggle={onToggle}
        />
      ) : null}
    </>
  );
}
