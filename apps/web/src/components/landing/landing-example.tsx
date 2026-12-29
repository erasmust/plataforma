import { useTranslations } from "next-intl";
import { StatusLabel } from "./status-label";

/** One course in two destinations, with fictitious data and the question left. */
export function LandingExample() {
  const t = useTranslations("Home");
  return (
    <div className="mt-8 overflow-hidden rounded-lg border bg-surface">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b px-5 py-4 sm:px-7">
        <h3 className="text-lg font-semibold">{t("exampleCourse")}</h3>
        <p className="text-sm text-muted-foreground">{t("exampleBadge")}</p>
      </div>
      <div className="grid md:grid-cols-2">
        {(["A", "B"] as const).map((key) => (
          <article
            key={key}
            className="px-5 py-6 not-first:border-t sm:px-7 md:not-first:border-t-0 md:not-first:border-l"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h4 className="text-[21px] leading-7 font-semibold tracking-[-0.02em]">
                {t(`example${key}City`)}
              </h4>
              <StatusLabel
                status={key === "A" ? "conditional" : "recommended"}
              />
            </div>
            <p className="mt-4 text-base font-semibold">
              {t(`example${key}Course`)}
            </p>
            <p className="mt-0.5 font-data text-sm text-muted-foreground">
              {t(`example${key}Facts`)}
            </p>
            <blockquote className="mt-4 rounded-md bg-soft px-4 py-3 text-body">
              {t(`example${key}Quote`)}
              <footer className="mt-1.5 text-xs text-muted-foreground">
                {t(`example${key}Source`)}
              </footer>
            </blockquote>
            <p className="mt-4 text-body">{t(`example${key}Reading`)}</p>
          </article>
        ))}
      </div>
      <div className="grid gap-x-8 gap-y-1 border-t bg-accent-soft px-5 py-5 sm:px-7 md:grid-cols-[auto_minmax(0,1fr)] md:items-baseline">
        <p className="text-sm font-semibold text-accent-text">
          {t("exampleQuestionLabel")}
        </p>
        <p className="text-[17px] leading-6 font-semibold">
          {t("exampleQuestion")}
        </p>
      </div>
    </div>
  );
}
