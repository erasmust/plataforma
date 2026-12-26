import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Fragment, type ReactNode } from "react";
import type { OfferDeadline } from "../../offer-deadlines";
import {
  type ExplorerRow,
  type ExplorerView,
  explorerHref,
  MIN_COMPARED,
} from "./explorer";
import { ViewLink, ViewTitle } from "./explorer-keys";
import {
  chip,
  DeadlineList,
  Figure,
  FitStatus,
  Status,
  targetLink,
  UnreadNotice,
} from "./explorer-parts";
import type { CourseFit } from "./fit";

/**
 * Two or three destinations side by side (M6-20). One native table: every
 * destination is a column and every fact a row. On a phone the name of the
 * fact goes above its values, with local scrolling for narrow screens. It never
 * says which one is better: it shows the same facts of each.
 */

type Fact = {
  key: string;
  label: string;
  /** Same text in every column means the row does not change. */
  values: string[];
  cells: ReactNode[];
  shared?: boolean;
};

/** What a deadline shows. Its internal key is not a difference. */
const shownDeadline = (d: OfferDeadline) => [
  d.applicationWindow ? "" : d.label,
  d.callTitle,
  d.conflict,
  d.startsAt,
  d.endsAt,
  d.sourceUrl,
  d.sourceQuote,
];

const COLUMNS: Record<number, string> = {
  2: "grid-cols-2",
  3: "grid-cols-3",
};

export async function ExplorerComparison({
  view,
  path,
  fit,
  unread,
}: {
  view: ExplorerView;
  path: string;
  fit: CourseFit;
  unread: { offer: boolean; own: boolean };
}) {
  const t = await getTranslations("StudentExplorer");
  const tc = await getTranslations("StudentComparison");
  const rows = view.compared;
  const q = view.query;
  const columns = COLUMNS[rows.length] ?? "grid-cols-2";
  const unknown = t("unknown");

  const text = (
    key: string,
    label: string,
    value: (row: ExplorerRow) => string | null,
  ): Fact => {
    const values = rows.map((row) => value(row) ?? unknown);
    return { key, label, values, cells: values };
  };
  const fitness = (key: "period" | "languageFit", label: string) =>
    text(key, label, (row) =>
      row[key] ? tc("compatibilityStatus", { value: row[key] }) : null,
    );

  const facts: Fact[] = [
    {
      key: "credits",
      label: t("columnCredits"),
      values: rows.map((row) => {
        const a = row.analysis;
        return a.kind === "resultado"
          ? `${a.recommended}/${a.total} ${a.system}`
          : a.kind;
      }),
      cells: rows.map((row) => <Figure key={row.id} row={row} size="large" />),
    },
    {
      key: "status",
      label: t("columnStatus"),
      values: rows.map((row) => row.status),
      cells: rows.map((row) => <Status key={row.id} status={row.status} />),
    },
    text("places", t("placesLabel"), (row) =>
      row.status === "sin_oferta"
        ? t("noOfferShort")
        : t("places", { count: row.places }),
    ),
    text("months", t("monthsLabel"), (row) =>
      row.months ? t("months", { months: row.months }) : null,
    ),
    text(
      "language",
      t("languageLabel"),
      (row) =>
        [row.languages.join(" / "), row.languageRequirement]
          .filter(Boolean)
          .join(" · ") || null,
    ),
    fitness("period", t("periodLabel")),
    fitness("languageFit", t("languageFitLabel")),
    text("guides", t("guidesLabel"), (row) =>
      row.coverage
        ? t("guidesShort", {
            withContents: row.coverage.withContents,
            total: row.coverage.total,
          })
        : null,
    ),
  ];

  const courses: Fact[] = fit.courses.map((course, i) => {
    const title = course.title || course.code || t("ruleCourseUnnamed");
    const cells = rows.map(
      (row) =>
        fit.byDestination.get(row.id)?.[i] ?? {
          courseId: course.courseId,
          status: "sin_analisis" as const,
          href: null,
          titles: [],
          doubts: 0,
          needsReview: false,
          previous: false,
        },
    );
    return {
      key: course.courseId,
      label: title,
      values: cells.map((c) =>
        JSON.stringify([
          c.status,
          c.titles,
          c.doubts,
          c.needsReview,
          c.previous,
        ]),
      ),
      cells: cells.map((c, column) => {
        const row = rows[column];
        return (
          <Fragment key={row?.id}>
            <FitStatus
              cell={c}
              course={title}
              destination={row?.name ?? ""}
              narrow={rows.length > 2}
            />
            {c.titles.length ? (
              <span className="block text-sm text-pretty text-ink-2">
                {c.titles.join(" + ")}
              </span>
            ) : null}
          </Fragment>
        );
      }),
    };
  });

  // The evidence key includes the call ID. Matching titles alone are insufficient.
  const firstDates = rows[0]?.deadlines ?? [];
  const shared =
    firstDates.length > 0 &&
    firstDates.every(
      (d) => !d.conflict && (d.startsAt || d.endsAt) && d.sourceQuote.trim(),
    ) &&
    new Set(
      rows.map((row) =>
        JSON.stringify(row.deadlines.map((d) => [d.key, ...shownDeadline(d)])),
      ),
    ).size === 1;
  const own: Fact[] = [
    {
      key: "deadlines",
      shared,
      label: t("deadlinesTitle"),
      values: rows.map((row) =>
        JSON.stringify(row.deadlines.map(shownDeadline)),
      ),
      cells: (shared ? rows.slice(0, 1) : rows).map((row) =>
        row.deadlines.length ? (
          <DeadlineList key={row.id} deadlines={row.deadlines} />
        ) : (
          t("noDeadlines")
        ),
      ),
    },
    ...(rows.some((row) => row.notes)
      ? [text("notes", t("notesTitle"), (row) => row.notes ?? t("noNotes"))]
      : []),
  ];

  const visible = (group: Fact[]) =>
    q.onlyChanges
      ? group.filter((fact) => new Set(fact.values).size > 1)
      : group;
  const groups = [
    { key: "facts", title: null, facts: visible(facts) },
    { key: "courses", title: t("coursesTitle"), facts: visible(courses) },
    { key: "own", title: null, facts: visible(own) },
  ].filter((group) => group.facts.length > 0);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <ViewLink
          href={explorerHref(path, q, { faceToFace: false })}
          className={`${targetLink} self-start text-sm`}
        >
          {t("comparisonBack")}
        </ViewLink>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <ViewTitle key="comparison" view={q.compare.join()}>
            {t("comparisonTitle")}
          </ViewTitle>
          <Link
            href={explorerHref(path, q, { onlyChanges: !q.onlyChanges })}
            replace
            scroll={false}
            className={`${chip} ${q.onlyChanges ? "border-action bg-accent-soft font-medium text-accent-text" : "bg-surface text-ink-2 hover:bg-stone"}`}
          >
            {q.onlyChanges ? (
              <span className="sr-only">{t("filterOn")} </span>
            ) : null}
            {t("onlyChanges")}
          </Link>
        </div>
      </header>

      <UnreadNotice {...unread} />

      {rows.length === 3 ? (
        <p className="text-sm text-muted-foreground min-[560px]:hidden">
          {t("swipe")}
        </p>
      ) : null}
      <div className="relative min-w-0 snap-x snap-proximity overflow-x-auto p-1">
        <table
          aria-label={t("comparisonTitle")}
          className={`block w-full md:table md:table-fixed ${rows.length === 3 ? "min-w-[524px]" : "min-w-[344px]"}`}
        >
          <thead className="block md:table-header-group">
            <tr className={`grid ${columns} gap-x-4 border-b md:table-row`}>
              <td className="hidden w-44 md:table-cell" />
              {rows.map((row) => (
                <th
                  key={row.id}
                  scope="col"
                  className="min-w-0 snap-start pb-4 text-left align-top font-normal md:pr-6"
                >
                  <span className="flex flex-col items-start gap-0.5">
                    <Link
                      href={row.href}
                      className="min-h-11 min-w-11 font-display text-md leading-snug font-semibold [overflow-wrap:anywhere] text-accent-text underline decoration-border-strong underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:text-[24px]"
                    >
                      {row.name}
                    </Link>
                    <span className="text-sm text-muted-foreground">
                      {row.country}
                    </span>
                    <ViewLink
                      href={explorerHref(path, q, {
                        compare: q.compare.filter((id) => id !== row.id),
                        faceToFace: rows.length > MIN_COMPARED,
                      })}
                      aria-label={t("compareRemove", { destination: row.name })}
                      className={`${targetLink} min-w-11 text-sm`}
                    >
                      {t("compareRemoveShort")}
                    </ViewLink>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.key} className="block md:table-row-group">
              {group.title ? (
                <tr className="block md:table-row">
                  <th
                    scope="rowgroup"
                    colSpan={rows.length + 1}
                    className="block max-md:sticky max-md:left-0 max-md:w-fit pt-8 pb-2 text-left font-display text-lg font-semibold text-foreground md:table-cell"
                  >
                    {group.title}
                  </th>
                </tr>
              ) : null}
              {group.facts.map((fact) => (
                <tr
                  key={fact.key}
                  className={`grid ${columns} gap-x-4 border-b py-3 md:table-row md:py-0`}
                >
                  <th
                    scope="row"
                    className="col-span-full max-md:sticky max-md:left-0 max-md:w-fit max-md:max-w-[calc(100vw-4rem)] pb-1 text-left align-top text-sm font-normal text-pretty text-muted-foreground md:py-4 md:pr-6"
                  >
                    {fact.label}
                  </th>
                  {fact.cells.map((content, i) => (
                    <td
                      key={rows[i]?.id}
                      colSpan={fact.shared ? rows.length : 1}
                      className={`min-w-0 align-top text-sm [overflow-wrap:anywhere] text-foreground md:py-4 md:pr-6 ${fact.shared ? "col-span-full" : ""}`}
                    >
                      {fact.key === "deadlines" ? (
                        <div
                          className={
                            fact.shared
                              ? "sticky left-0 max-w-[min(100%,calc(100vw-4rem))] rounded-md bg-accent-soft p-3"
                              : "border-l-2 border-accent-text pl-3"
                          }
                        >
                          {fact.shared ? (
                            <p className="mb-2 font-semibold">
                              {t("sharedDeadlines", { count: rows.length })}
                            </p>
                          ) : null}
                          {content}
                        </div>
                      ) : (
                        content
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      {groups.length === 0 ? (
        <p className="text-sm text-ink-2">{t("nothingChanges")}</p>
      ) : null}
      <p className="max-w-[62ch] text-sm text-pretty text-muted-foreground">
        {t("comparisonNote")}
      </p>
    </div>
  );
}
