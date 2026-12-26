import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatCredits } from "./hero";
import { journeyStages, type Stage } from "./journey";
import type { StudentHome } from "./types";

function Mark({ stage, index }: { stage: Stage; index: number }) {
  const tone =
    stage.status === "actual"
      ? "bg-action text-on-action"
      : stage.status === "hecho"
        ? "bg-accent-soft text-accent-text"
        : "border border-border-strong text-muted-foreground";
  return (
    <span
      aria-hidden="true"
      className={`flex size-7 shrink-0 items-center justify-center rounded-full font-data text-xs font-semibold ${tone}`}
    >
      {stage.status === "hecho" ? (
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3.5 8.4l3 3 6-6.4" />
        </svg>
      ) : (
        index + 1
      )}
    </span>
  );
}

async function StageDetail({ stage }: { stage: Stage }) {
  const t = await getTranslations("StudentHomeJourney");
  switch (stage.key) {
    case "perfil": {
      const period = t("period", { value: stage.period });
      return stage.academicYear ? `${stage.academicYear} · ${period}` : period;
    }
    case "asignaturas":
      return stage.credits
        ? t("coursesWithCredits", {
            count: stage.count,
            credits: formatCredits(stage.credits.total),
            system: stage.credits.system,
          })
        : t("courses", { count: stage.count });
    case "analisis":
      return t("analysis", { state: stage.state });
    case "propuesta":
      return t("proposal", {
        state: stage.state,
        version: stage.version ?? 0,
      });
  }
}

/** The route of the destination in focus, along the bottom of the main piece. */
export async function HomeJourney({ home }: { home: StudentHome }) {
  const stages = journeyStages(home);
  if (!stages) return null;
  const t = await getTranslations("StudentHomeJourney");
  return (
    <ol
      aria-label={t("label")}
      className="grid grid-cols-1 gap-px border-t bg-border @xs:grid-cols-2 @2xl:grid-cols-4"
    >
      {stages.map((stage, index) => (
        <li
          key={stage.key}
          aria-current={stage.status === "actual" ? "step" : undefined}
          className="flex bg-surface"
        >
          <Link
            href={stage.href}
            className="flex min-h-16 w-full items-center gap-3 px-4 py-3 transition-colors hover:bg-background focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none"
          >
            <Mark stage={stage} index={index} />
            <span className="flex min-w-0 flex-col">
              <span className="text-sm font-semibold text-foreground">
                {t(`${stage.key}Title`)}
                <span className="sr-only">
                  {" "}
                  {t("status", { value: stage.status })}
                </span>
              </span>
              <span className="text-xs text-muted-foreground">
                <StageDetail stage={stage} />
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ol>
  );
}
