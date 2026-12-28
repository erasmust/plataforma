"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { SettingsSection } from "../../../components/settings-section";
import { Button } from "../../../components/ui/button";
import { Icon } from "../_home/icons";
import {
  type ContextSelectedCourseSummary,
  PRESET_LANGUAGES,
  PROFILE_STEP_KEYS,
  type PresetLanguage,
  type ProfileStep,
} from "./profile-model";
import type { buildProfileSummaryRows } from "./profile-summary";

export type SummaryRows = ReturnType<typeof buildProfileSummaryRows>;

export const LINK_CLASS =
  "rounded-sm font-semibold text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** A link on its own line: 44 px to touch, its text height with a mouse. */
export const TOUCH_LINK_CLASS = `inline-flex min-h-11 items-center lg:pointer-fine:min-h-8 ${LINK_CLASS}`;

/** First step of the route; short words still get 44 px of width. */
export const CRUMB_CLASS = `-mx-1.5 px-1.5 ${TOUCH_LINK_CLASS}`;

const GROUPS = [
  { key: "studies", steps: [0, 1] },
  { key: "mobility", steps: [2, 3, 4] },
] as const;

/** Every answer with what it is used for and its own edit button. */
export function ProfileAnswers({
  rows,
  changed,
  onEdit,
  disabled,
}: {
  rows: SummaryRows;
  /** Steps whose answer differs from the saved profile. */
  changed: ReadonlySet<ProfileStep>;
  onEdit: (step: ProfileStep) => void;
  disabled: boolean;
}) {
  const t = useTranslations("StudentContext");
  return GROUPS.map(({ key, steps }) => (
    <SettingsSection
      key={key}
      headingId={`profile-${key}`}
      title={t(`group_${key}`)}
    >
      <ul className="-mt-3 divide-y">
        {rows
          .filter((row) => steps.some((step) => step === row.step))
          .map((row) => (
            <li
              key={row.step}
              className="flex items-start justify-between gap-4 py-3.5 last:pb-0"
            >
              <div className="min-w-0 wrap-anywhere">
                <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                  {row.label}
                  {changed.has(row.step) ? (
                    <span className="rounded-sm bg-accent-soft px-1.5 text-xs font-semibold text-accent-text">
                      {t("changedBadge")}
                    </span>
                  ) : null}
                </p>
                <p className="font-semibold">{row.value}</p>
                <p className="mt-0.5 text-sm text-pretty text-muted-foreground">
                  {t(`use_${PROFILE_STEP_KEYS[row.step]}`)}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => onEdit(row.step)}
                disabled={disabled}
                aria-label={t("summaryEditAria", { label: row.label })}
                className="shrink-0"
              >
                {t("summaryEditButton")}
              </Button>
            </li>
          ))}
      </ul>
    </SettingsSection>
  ));
}

/**
 * The languages as switches, each stored at once. Others written by hand are
 * changed where they were written.
 */
export function ProfileLanguages({
  selected,
  others,
  onToggle,
  busy,
}: {
  selected: readonly PresetLanguage[];
  others: readonly string[];
  onToggle: (language: PresetLanguage) => void;
  busy: boolean;
}) {
  const t = useTranslations("StudentContext");
  const chip =
    "inline-flex min-h-11 items-center gap-2.5 rounded-[8px] px-3.5 lg:pointer-fine:min-h-[38px]";
  return (
    <section aria-labelledby="profile-languages">
      <h2 id="profile-languages" className="text-base font-semibold">
        {t("languagesHeading")}
      </h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        {PRESET_LANGUAGES.map((language) => {
          const on = selected.includes(language);
          return (
            <li key={language}>
              <button
                type="button"
                aria-pressed={on}
                // Disabling it would drop the keyboard focus on every change.
                aria-disabled={busy || undefined}
                onClick={() => {
                  if (!busy) onToggle(language);
                }}
                className={`${chip} cursor-pointer border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                  on
                    ? "border-transparent bg-accent-soft hover:border-accent-text"
                    : "bg-surface hover:border-border-strong"
                }`}
              >
                <Icon
                  name={on ? "check" : "plus"}
                  size={16}
                  className={on ? "text-accent-text" : "text-muted-foreground"}
                />
                {t("languageOption", { value: language })}
              </button>
            </li>
          );
        })}
        {others.map((language) => (
          <li key={language} className={`${chip} bg-accent-soft`}>
            <Icon name="check" size={16} className="text-accent-text" />
            {language}
          </li>
        ))}
      </ul>
      <p className="mt-2.5 text-sm text-pretty text-muted-foreground">
        {t("languagesHint")}
      </p>
    </section>
  );
}

export function ProfileCourses({
  courses,
}: {
  courses: readonly ContextSelectedCourseSummary[];
}) {
  const t = useTranslations("StudentContext");
  const tCourses = useTranslations("StudentCourses");
  const some = courses.length > 0;
  return (
    <section
      id="asignaturas"
      aria-labelledby="courses-section-heading"
      className="scroll-mt-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 id="courses-section-heading" className="text-base font-semibold">
          {t("coursesSectionTitle")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {some
            ? t("coursesSummaryCount", { count: courses.length })
            : t("coursesSummaryEmpty")}
        </p>
      </div>
      {some ? (
        <ul className="mt-2 mb-4 divide-y border-b">
          {courses.map((course) => (
            <li key={course.courseId}>
              <Link
                href={`/estudiante/plan?${new URLSearchParams({ asignatura: course.courseId })}`}
                className="flex min-h-16 items-center justify-between gap-4 rounded-sm py-2.5 hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="min-w-0 leading-normal wrap-anywhere">
                  <span className="block font-medium">
                    {course.title ?? tCourses("unavailableFallbackTitle")}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
                    {[
                      course.creditsValue && course.creditsSystem
                        ? tCourses("creditsAmount", {
                            value: course.creditsValue.replace(".", ","),
                            system: course.creditsSystem,
                          })
                        : t("coursesSummaryNoCredits"),
                      course.code,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    {course.available ? null : (
                      <span className="rounded-sm bg-status-conditional-bg px-1.5 text-xs font-semibold text-status-conditional">
                        {tCourses("unavailableBadge")}
                      </span>
                    )}
                  </span>
                </span>
                <Icon
                  name="arrow"
                  size={16}
                  className="shrink-0 text-muted-foreground"
                />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <Button
        asChild
        variant={some ? "outline" : "default"}
        className={some ? "" : "mt-3"}
      >
        <Link href="/estudiante/asignaturas">
          {some ? t("coursesSummaryEditCta") : t("coursesSummaryChooseCta")}
        </Link>
      </Button>
    </section>
  );
}

/** What is kept and why. Shown in every state of the profile. */
export function PrivacySection({ children }: { children?: ReactNode }) {
  const t = useTranslations("StudentContext");
  return (
    <SettingsSection headingId="profile-privacy" title={t("privacyTitle")}>
      <p className="max-w-[62ch] text-pretty text-muted-foreground">
        {t("privacyBody")}
      </p>
      {children}
    </SettingsSection>
  );
}
