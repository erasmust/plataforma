import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import {
  STUDENT_CONTEXT_PATH,
  STUDENT_COURSES_PATH,
} from "../shell/navigation";
import { formatAcademicYear } from "./hero";
import { Icon } from "./icons";
import type { StudentHome } from "./types";
import { TEXT_LINK } from "./ui";

const languages = new Intl.ListFormat("es", {
  style: "long",
  type: "conjunction",
});

function Choice({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline border-b-[1.5px] border-accent-text pb-px font-semibold text-foreground transition-colors hover:bg-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {children}
      <span className="whitespace-nowrap">
        {"\u2060"}
        <Icon
          name="chevron"
          size={12}
          strokeWidth={2}
          className="ml-[3px] inline align-[-1px]"
        />
      </span>
    </Link>
  );
}

/** What the whole home is calculated with; each part leads to its editor. */
export async function HomePreferences({ home }: { home: StudentHome }) {
  if (!home.context || !home.origin) return null;
  const t = await getTranslations("StudentHomePreferences");
  const { degreeName, academicYear, period } = home.context;
  const profile = (chunks: ReactNode) => (
    <Choice href={STUDENT_CONTEXT_PATH}>{chunks}</Choice>
  );
  const when = [
    t("period", { value: period }),
    academicYear ? formatAcademicYear(academicYear) : null,
  ];
  return (
    <>
      {/* The sentence took five lines on a phone. */}
      <p className="-my-2 flex flex-wrap gap-x-5 px-1 text-sm @min-[600px]/home:hidden">
        <Link href={STUDENT_COURSES_PATH} className={TEXT_LINK}>
          {t("courses", { count: home.origin.courses.length })}
        </Link>
        <Link href={STUDENT_CONTEXT_PATH} className={TEXT_LINK}>
          {when.filter(Boolean).join(" · ")}
        </Link>
      </p>
      <p className="@max-[600px]/home:hidden px-1 text-[14.5px] wrap-anywhere leading-[1.75] text-muted-foreground">
        {t.rich("sentence", {
          degree: degreeName ?? "",
          hasDegree: String(Boolean(degreeName)),
          courses: home.origin.courses.length,
          languages: languages
            .format(home.context.languages)
            .toLocaleLowerCase("es"),
          hasLanguages: String(home.context.languages.length > 0),
          length:
            period === "S1" || period === "S2" ? "semestre" : String(period),
          period: t("period", { value: period }).toLocaleLowerCase("es"),
          year: academicYear ? formatAcademicYear(academicYear) : "",
          hasYear: String(Boolean(academicYear)),
          profile,
          selection: (chunks) => (
            <Choice href={STUDENT_COURSES_PATH}>{chunks}</Choice>
          ),
        })}
      </p>
    </>
  );
}
