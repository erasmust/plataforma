"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "../../../components/ui/button";
import {
  type ContextSelectedCourseSummary,
  PROFILE_STEP_KEYS,
  type ProfileStep,
} from "./profile-model";
import type { buildProfileSummaryRows } from "./profile-summary";

export type SummaryRows = ReturnType<typeof buildProfileSummaryRows>;

export const LINK_CLASS =
  "rounded-sm font-semibold text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** A link on its own line: 44 px to touch, its text height with a mouse. */
export const TOUCH_LINK_CLASS = `inline-flex min-h-11 items-center lg:min-h-8 ${LINK_CLASS}`;

/** First step of the route; short words still get 44 px of width. */
export const CRUMB_CLASS = `-mx-1.5 px-1.5 ${TOUCH_LINK_CLASS}`;

/** Title on the left and content on the right; stacked on small screens. */
export function ProfileSection({
  id,
  headingId,
  title,
  lead,
  children,
}: {
  id?: string;
  headingId: string;
  title: string;
  lead?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className="grid scroll-mt-6 gap-x-12 gap-y-3 border-t pt-7 md:grid-cols-[220px_minmax(0,1fr)]"
    >
      <div>
        <h2 id={headingId} className="text-lg">
          {title}
        </h2>
        {lead ? (
          <p className="mt-1 text-sm text-muted-foreground">{lead}</p>
        ) : null}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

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
    <ProfileSection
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
    </ProfileSection>
  ));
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
    <ProfileSection
      id="asignaturas"
      headingId="courses-section-heading"
      title={t("coursesSectionTitle")}
      lead={
        some
          ? t("coursesSummaryCount", { count: courses.length })
          : t("coursesSummaryEmpty")
      }
    >
      {some ? (
        <ul className="-mt-3 mb-4 divide-y border-b">
          {courses.map((course) => (
            <li
              key={course.courseId}
              className="flex items-baseline justify-between gap-4 py-3"
            >
              <div className="min-w-0 wrap-anywhere">
                <p className="font-semibold">
                  {course.title ?? tCourses("unavailableFallbackTitle")}
                </p>
                <p className="flex flex-wrap items-center gap-x-2 font-data text-sm text-muted-foreground">
                  {course.code}
                  {course.available ? null : (
                    <span className="rounded-sm bg-status-conditional-bg px-1.5 text-xs font-semibold text-status-conditional">
                      {tCourses("unavailableBadge")}
                    </span>
                  )}
                </p>
              </div>
              <p className="shrink-0 font-data text-sm text-muted-foreground max-sm:max-w-24 max-sm:text-right">
                {course.creditsValue && course.creditsSystem
                  ? tCourses("creditsAmount", {
                      value: course.creditsValue.replace(".", ","),
                      system: course.creditsSystem,
                    })
                  : t("coursesSummaryNoCredits")}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Button asChild variant={some ? "outline" : "default"}>
          <Link href="/estudiante/asignaturas">
            {some ? t("coursesSummaryEditCta") : t("coursesSummaryChooseCta")}
          </Link>
        </Button>
        {some ? (
          <>
            <Link
              href="/estudiante/comparar"
              className={`text-sm ${TOUCH_LINK_CLASS}`}
            >
              {t("nextCompareLink")}
            </Link>
            <Link
              href="/estudiante/analisis"
              className={`text-sm ${TOUCH_LINK_CLASS}`}
            >
              {t("nextAnalysisLink")}
            </Link>
          </>
        ) : null}
      </div>
    </ProfileSection>
  );
}

/** What is kept and why. Shown in every state of the profile. */
export function PrivacySection({ children }: { children?: ReactNode }) {
  const t = useTranslations("StudentContext");
  return (
    <ProfileSection headingId="profile-privacy" title={t("privacyTitle")}>
      <p className="max-w-[62ch] text-pretty text-muted-foreground">
        {t("privacyBody")}
      </p>
      {children}
    </ProfileSection>
  );
}
