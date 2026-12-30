import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Icon } from "../_home/icons";
import { StatusIcon, VerdictIcon } from "../_home/status-icon";
import { type CourseFit, type FitState, fitText } from "./fit-text";

const MARK: Record<FitState, { text: string; icon: ReactNode }> = {
  encaja: {
    text: "text-status-recommended",
    icon: <VerdictIcon verdict="cumple" />,
  },
  choca: {
    text: "text-status-conditional",
    icon: <StatusIcon status="condicional" size={14} />,
  },
  no_consta: {
    text: "text-status-not-evaluated",
    icon: <VerdictIcon verdict="no_se_puede_comprobar" />,
  },
};

/**
 * One line under a suggested course (M6-38): when it is taught, in which
 * language and what it asks for, against what the student told us. The quotes
 * of its guide are one tap away.
 */
export function FitLine({
  fit,
  course,
  brief = false,
}: {
  fit: CourseFit;
  /** Names it for whoever reaches the line out of its place. */
  course: string;
  /** In a list: only what does not fit or is not known, when there is any. */
  brief?: boolean;
}) {
  const t = useTranslations("StudentFit");
  const [period, language, ...rest] = fitText(fit, t);
  const mark = MARK[fit.state];
  const said =
    brief && fit.state !== "encaja"
      ? [
          fit.period.state === "encaja" ? null : period,
          fit.language.state === "encaja" ? null : language,
          ...rest,
        ].filter((text) => text !== null)
      : [period, language, ...rest];
  const quotes = [
    { field: "period", ...fit.period },
    { field: "language", ...fit.language },
    ...fit.requirements.map(({ kind, quote }) => ({
      field: "requirement",
      kind,
      quotes: [quote],
    })),
  ];
  const rules = [...fit.period.rules, ...fit.language.rules];
  return (
    <details className="group/fit min-w-0">
      <summary
        className={`flex min-h-11 cursor-pointer list-none items-start gap-1.5 rounded-sm py-1 text-left text-pretty focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:pointer-fine:min-h-6 [&::-webkit-details-marker]:hidden ${brief ? "text-xs" : "text-sm"}`}
      >
        <span className={`mt-[0.25em] shrink-0 ${mark.text}`}>{mark.icon}</span>
        <span className="min-w-0 wrap-break-word">
          <span className="sr-only">{course}: </span>
          <span className={brief ? "sr-only" : `font-medium ${mark.text}`}>
            {t("state", { value: fit.state })}.
          </span>{" "}
          <span className={brief ? "text-muted-foreground" : "text-foreground"}>
            {said.join(". ")}.
          </span>
        </span>
        <Icon
          name="chevron"
          size={16}
          className="mt-[0.15em] shrink-0 text-muted-foreground transition-transform group-open/fit:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="flex flex-col gap-1 pt-1 pb-2 pl-5 text-sm">
        <dl className="flex flex-col gap-1">
          {quotes.map(({ field, quotes: own, kind }) =>
            own.length > 0 || kind === "no_indica" ? (
              <div key={`${field}:${kind}:${own.join()}`}>
                <dt className="inline text-muted-foreground">
                  {t("quote", { field })}:
                </dt>{" "}
                {own.length === 0 ? (
                  <dd className="inline text-ink-quote">{t("silent")}</dd>
                ) : null}
                {own.map((quote, i) => (
                  <dd
                    key={quote}
                    className={`wrap-break-word text-ink-quote ${i === 0 ? "inline" : ""}`}
                  >
                    <Quote>{quote}</Quote>
                  </dd>
                ))}
              </div>
            ) : null,
          )}
          {rules.map(({ quote, href }) => (
            <div key={`${quote}:${href}`}>
              <dt className="inline text-muted-foreground">{t("rule")}:</dt>{" "}
              <dd className="inline wrap-break-word text-ink-quote">
                <Quote>{quote}</Quote>{" "}
                <SourceLink href={href}>{t("ruleLink")}</SourceLink>
              </dd>
            </div>
          ))}
        </dl>
        {fit.href ? (
          <SourceLink href={fit.href}>{t("guide")}</SourceLink>
        ) : null}
      </div>
    </details>
  );
}

function Quote({ children }: { children: string }) {
  return <q className="[quotes:'«'_'»']">{children}</q>;
}

function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  const t = useTranslations("StudentFit");
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center self-start rounded-sm font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:pointer-fine:min-h-6"
    >
      {children}
      <span className="sr-only"> {t("newTab")}</span>
    </a>
  );
}
