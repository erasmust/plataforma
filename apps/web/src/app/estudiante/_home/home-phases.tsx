import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatShortDate } from "./dates";
import { formatCourseList } from "./missing-guides";
import { type Phase, phasesOf } from "./phases";
import type { StudentHome } from "./types";

async function Detail({ phase }: { phase: Phase }) {
  const t = await getTranslations("StudentHomePhases");
  switch (phase.key) {
    case "elegir": {
      const missing = phase.missing.map((step) => t(`missing_${step}`));
      return (
        <>
          {t("steps", { done: phase.done, steps: phase.steps })}
          {missing.length > 0 ? (
            <span className="block">
              {t("missing", {
                steps: formatCourseList(missing),
                count: missing.length,
              })}
            </span>
          ) : null}
        </>
      );
    }
    case "solicitar":
      return phase.date
        ? t(phase.date.closed ? "closed" : "until", {
            date: formatShortDate(phase.date.endsAt),
          })
        : t("noApplicationDate");
    case "vivir":
      return t("period", { value: phase.period });
    case "acordar":
      return t("withUniversity");
    case "volver":
      return t("atTheEnd");
  }
}

/**
 * The five phases of the mobility (M6-23). On phones, only the current one;
 * in the narrow row, only the current one shows its detail.
 */
export async function HomePhases({ home }: { home: StudentHome }) {
  const phases = phasesOf(home);
  if (!phases) return null;
  const t = await getTranslations("StudentHomePhases");
  return (
    <ol
      aria-label={t("label")}
      className="border-t @min-[600px]/home:grid @min-[600px]/home:grid-cols-[repeat(3,1fr)_1.12fr_1fr]"
    >
      {phases.map((phase, index) => {
        const current = "current" in phase;
        const body = (
          <>
            <span
              aria-hidden="true"
              className={`flex size-[26px] shrink-0 items-center justify-center rounded-full text-xs font-semibold @min-[600px]/home:@max-[1000px]/home:hidden ${
                current
                  ? "bg-accent-text text-on-action"
                  : "border-[1.5px] border-border-strong text-muted-foreground"
              }`}
            >
              {index + 1}
            </span>
            <span className="flex min-w-0 flex-col leading-[1.3]">
              <span
                className={`text-sm font-semibold ${current ? "text-foreground" : "text-muted-foreground"}`}
              >
                {t(`${phase.key}Title`)}
              </span>
              <span
                className={`text-xs text-pretty wrap-break-word text-muted-foreground ${current ? "" : "@min-[600px]/home:@max-[820px]/home:sr-only"}`}
              >
                <Detail phase={phase} />
              </span>
            </span>
          </>
        );
        const row =
          "flex h-full w-full items-center gap-2 px-2.5 py-3 @max-[600px]/home:px-[18px]";
        return (
          <li
            key={phase.key}
            aria-current={current ? "step" : undefined}
            className={
              current
                ? "bg-accent-soft"
                : "relative border-l @max-[600px]/home:hidden"
            }
          >
            {"href" in phase ? (
              <Link
                href={phase.href}
                className={`${row} transition-colors hover:bg-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring`}
              >
                {body}
              </Link>
            ) : (
              <span className={row}>{body}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
