"use client";

import type { listPublicEditions } from "@ea/catalog";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { formatAcademicYear } from "../estudiante/_home/hero";
import {
  CatalogNoResults,
  CatalogSearch,
  SEARCH_FROM,
  useSearchReset,
} from "./catalog-search";
import { filterByText } from "./filter";
import { unmatchedPeriod } from "./period";

type Edition = Awaited<ReturnType<typeof listPublicEditions>>[number];
type Plan = { id: string; code: string; editions: readonly Edition[] };

function Guide({ edition }: { edition: Edition }) {
  const t = useTranslations("PublicCatalog");
  const format = useFormatter();
  const { code, title } = edition;
  const facts = [
    {
      label: t("credits"),
      value: t("creditAmount", {
        value: edition.creditsValue.replace(".", ","),
        system: edition.creditsSystem,
      }),
    },
    {
      label: t("period"),
      value:
        unmatchedPeriod(edition) ??
        t("normalizedPeriod", { value: edition.periodNormalized }),
    },
    {
      label: t("languages"),
      value: edition.languages.length
        ? format.list(edition.languages)
        : t("notDeclared"),
    },
    {
      label: t("academicYear"),
      value: formatAcademicYear(edition.academicYear),
    },
  ];
  return (
    <li className="py-5 wrap-anywhere">
      <h4 className="font-display text-md font-bold">
        <span className="block font-data text-sm font-normal text-muted-foreground">
          {code}
          <span className="sr-only"> · </span>
        </span>
        {title}
      </h4>
      <dl className="mt-2 flex flex-wrap gap-x-7 gap-y-2 text-sm">
        {facts.map(({ label, value }) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-data font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 flex flex-wrap items-center gap-x-5 text-sm">
        <a
          href={edition.sourceUrl}
          rel="noopener noreferrer"
          aria-label={t("originalFor", { code, title })}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-sm font-semibold text-accent-text hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:pointer-fine:min-h-8"
        >
          <span className="underline underline-offset-4">{t("original")}</span>
          <span aria-hidden="true">↗</span>
        </a>
        <p className="text-muted-foreground">
          {t("capturedAt")}{" "}
          <time dateTime={edition.capturedAt.toISOString()}>
            {format.dateTime(edition.capturedAt, {
              dateStyle: "long",
              timeZone: "Europe/Madrid",
            })}
          </time>
        </p>
      </div>
    </li>
  );
}

/** Published guides of a degree, by study plan, each with its original link. */
export function CourseGuides({ plans }: { plans: readonly Plan[] }) {
  const t = useTranslations("PublicCatalog");
  const [query, setQuery] = useState("");
  const { inputRef, reset } = useSearchReset(setQuery);
  const total = plans.reduce((sum, plan) => sum + plan.editions.length, 0);
  const filtered = plans.map((plan) => ({
    ...plan,
    visible: filterByText(
      plan.editions,
      query,
      ({ code, title }) => `${code} ${title}`,
    ),
  }));
  const count = filtered.reduce((sum, plan) => sum + plan.visible.length, 0);
  // Without a search, a plan with no guides says so; while searching, only
  // the plans with matches matter.
  const shown = query.trim()
    ? filtered.filter((plan) => plan.visible.length)
    : filtered;
  return (
    <section aria-labelledby="courses-title" className="space-y-6">
      {total >= SEARCH_FROM ? (
        <CatalogSearch
          label={t("coursesSearch")}
          query={query}
          onChange={setQuery}
          inputRef={inputRef}
        />
      ) : null}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 id="courses-title" className="text-lg">
          {t("courses")}
        </h2>
        {total ? (
          <p
            aria-live="polite"
            className="font-data text-sm text-muted-foreground"
          >
            {t("coursesCount", { count })}
          </p>
        ) : null}
      </div>
      {!plans.length ? (
        <p className="border-t pt-4 text-muted-foreground">{t("noCourses")}</p>
      ) : shown.length ? (
        <div className="space-y-8">
          {shown.map((plan) => (
            <section key={plan.id} aria-labelledby={`plan-${plan.id}`}>
              <h3
                id={`plan-${plan.id}`}
                className="border-b pb-2 font-sans text-sm font-semibold tracking-normal text-muted-foreground wrap-anywhere"
              >
                {t("plan", { code: plan.code })}
              </h3>
              {plan.visible.length ? (
                <ul className="divide-y border-b">
                  {plan.visible.map((edition) => (
                    <Guide
                      key={`${edition.code}-${edition.academicYear}-${edition.sourceUrl}`}
                      edition={edition}
                    />
                  ))}
                </ul>
              ) : (
                <p className="pt-4 text-muted-foreground">{t("noCourses")}</p>
              )}
            </section>
          ))}
        </div>
      ) : (
        <CatalogNoResults onReset={reset} />
      )}
    </section>
  );
}
