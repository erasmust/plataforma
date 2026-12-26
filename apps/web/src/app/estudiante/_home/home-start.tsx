import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "../../../components/ui/button";
import { formatCredits } from "./hero";
import { type StartStep, startSteps } from "./start";
import type { StudentHome } from "./types";

/** Done: check on the recommended tint; next: number on the action colour; pending: outline. */
function StepMark({ step, index }: { step: StartStep; index: number }) {
  if (step.status === "hecho")
    return (
      <span
        aria-hidden="true"
        className="flex size-7 shrink-0 items-center justify-center self-start rounded-full bg-status-recommended-bg sm:self-center text-status-recommended"
      >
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
      </span>
    );
  return (
    <span
      aria-hidden="true"
      className={`flex size-7 shrink-0 items-center justify-center self-start rounded-full font-data sm:self-center text-[13px] ${
        step.status === "siguiente"
          ? "bg-action text-on-action"
          : "border border-border-strong text-muted-foreground"
      }`}
    >
      {index + 1}
    </span>
  );
}

async function StepDetail({ step }: { step: StartStep }) {
  const t = await getTranslations("StudentHomeStart");
  if (step.key === "contexto" && step.summary) {
    const s = step.summary;
    return [
      s.institution,
      s.degree,
      s.academicYear,
      t("period", { value: s.period }),
    ]
      .filter((part): part is string => Boolean(part))
      .join(" · ");
  }
  if (step.key === "asignaturas" && step.status === "hecho")
    return step.credits
      ? t("coursesWithCredits", {
          count: step.courses,
          credits: formatCredits(step.credits.total),
          system: step.credits.system,
        })
      : t("courses", { count: step.courses });
  return t(`${step.key}Body`);
}

/**
 * Block 0 of the student home, «Empieza aquí» (M6-04, ficha section 5.0,
 * canvas InicioV2): the three steps of a first visit, with what is done, what
 * comes next and what is still pending. Only the next step has a button.
 */
export async function HomeStart({ home }: { home: StudentHome }) {
  const steps = startSteps(home);
  if (!steps) return null;
  const t = await getTranslations("StudentHomeStart");
  return (
    <section
      aria-labelledby="empieza"
      className="flex flex-col gap-4 rounded-lg border bg-surface p-6"
    >
      <div className="flex flex-col gap-1">
        <p className="font-data text-xs tracking-[0.08em] text-label uppercase">
          {t("eyebrow")}
        </p>
        <h2
          id="empieza"
          className="font-display text-[22px] leading-tight font-semibold text-foreground"
        >
          {t("title")}
        </h2>
      </div>
      <ol className="flex flex-col">
        {steps.map((step, index) => (
          <li
            key={step.key}
            aria-current={step.status === "siguiente" ? "step" : undefined}
            className={`grid grid-cols-[28px_minmax(0,1fr)] items-center gap-x-3.5 gap-y-2.5 border-t border-stone py-3.5 sm:grid-cols-[28px_minmax(0,1fr)_auto] ${
              step.status === "pendiente" ? "text-muted-foreground" : ""
            }`}
          >
            <StepMark step={step} index={index} />
            <span className="flex min-w-0 flex-col">
              <span
                className={`font-medium ${step.status === "pendiente" ? "" : "text-foreground"}`}
              >
                {t(`${step.key}Title`)}
              </span>
              <span className="text-[13px] text-pretty text-muted-foreground">
                <StepDetail step={step} />
              </span>
            </span>
            {step.status === "siguiente" ? (
              <Button
                asChild
                className="col-start-2 min-h-10 justify-self-start rounded-[9px] px-4 sm:col-start-auto"
              >
                <Link href={step.href}>{t(`${step.key}Cta`)}</Link>
              </Button>
            ) : (
              <span
                className={`col-start-2 text-[13px] sm:col-start-auto ${step.status === "hecho" ? "text-status-recommended" : ""}`}
              >
                {t(step.status === "hecho" ? "done" : "pending")}
                {step.status === "hecho" ? (
                  <>
                    {" · "}
                    <Link
                      href={step.href}
                      className="rounded-sm text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      {t("change")}
                      <span className="sr-only"> {t(`${step.key}Title`)}</span>
                    </Link>
                  </>
                ) : null}
              </span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
