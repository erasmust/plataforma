"use client";

import type { MobilityPeriod } from "@ea/mobility";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { cn } from "../../../lib/utils";
import { CommandTrigger } from "./command-palette";
import { isWideStudentPage, STUDENT_HOME_PATH } from "./navigation";

/**
 * Main landmark of the student frame. The home page uses the full width; the
 * pages that already existed keep their previous reading width until their own
 * section is redesigned (PLAN.md, section 7.3).
 */
export function StudentMain({
  course,
  children,
}: {
  /** Course and period of the context, shown on the home (canvas Main). */
  course: { academicYear: string; period: MobilityPeriod } | null;
  children: ReactNode;
}) {
  const t = useTranslations("StudentHome");
  const pathname = usePathname();
  const wide = isWideStudentPage(pathname);
  // The course line belongs to the home (canvas Main); other wide pages put
  // their own route there (canvas Motor).
  const home = pathname.replace(/\/+$/, "") === STUDENT_HOME_PATH;
  return (
    <main
      id="contenido"
      tabIndex={-1}
      className="min-w-0 flex-1 px-4 py-6 focus:outline-none sm:px-8 lg:px-14 lg:py-8"
    >
      <div
        className={cn("mx-auto w-full", wide ? "max-w-[1200px]" : "max-w-3xl")}
      >
        <div className="mb-8 hidden flex-wrap items-center justify-between gap-3 lg:flex">
          {home && course ? (
            <p className="font-data text-xs tracking-[0.06em] text-muted-foreground uppercase">
              {t("eyebrow", {
                year: course.academicYear,
                period: course.period,
              })}
            </p>
          ) : (
            <span />
          )}
          <CommandTrigger />
        </div>
        {home && course ? (
          <p className="mb-6 font-data text-xs tracking-[0.06em] text-muted-foreground uppercase lg:hidden">
            {t("eyebrow", {
              year: course.academicYear,
              period: course.period,
            })}
          </p>
        ) : null}
        {children}
      </div>
    </main>
  );
}
