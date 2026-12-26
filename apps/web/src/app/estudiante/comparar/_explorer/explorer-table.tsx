import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DestinationInterestToggle } from "../destination-interest-toggle";
import type { ExplorerOutside, ExplorerRow, ExplorerView } from "./explorer";
import {
  CompareTick,
  Figure,
  FitStatus,
  Status,
  targetLink,
} from "./explorer-parts";
import type { CourseFit } from "./fit";

/**
 * The results of the Explorer (M6-20): analysed destinations against the
 * chosen courses, destinations still without an analysis and the ones the
 * search leaves out, each in its own block.
 *
 * It is one native table at every width. On a phone the same rows are laid
 * out as cards, so nothing is written twice for assistive technology.
 */

async function DestinationLink({ row }: { row: ExplorerRow }) {
  const t = await getTranslations("StudentExplorer");
  return (
    <Link
      href={row.href}
      scroll={false}
      data-destination-row=""
      data-select=""
      data-sheet=""
      aria-current={row.selected ? "true" : undefined}
      className="group flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span className="text-base leading-snug font-semibold [overflow-wrap:anywhere] text-foreground underline-offset-4 group-hover:underline">
        {row.name}
      </span>
      <span className="text-xs text-muted-foreground">
        {row.country}
        {" · "}
        {row.status === "sin_oferta"
          ? t("noOfferShort")
          : t("places", { count: row.places })}
      </span>
    </Link>
  );
}

function RowHead({
  row,
  view,
  path,
}: {
  row: ExplorerRow;
  view: ExplorerView;
  path: string;
}) {
  return (
    <div className="flex items-center gap-1">
      <CompareTick row={row} query={view.query} path={path} />
      <DestinationLink row={row} />
      <DestinationInterestToggle
        destinationInstitutionId={row.id}
        offerId={row.offerId}
        interestId={row.interestId}
        appearance="bookmark"
        destination={row.name}
      />
    </div>
  );
}

async function GuidesLine({ row }: { row: ExplorerRow }) {
  if (!row.coverage) return null;
  const t = await getTranslations("StudentExplorer");
  return (
    <span className="text-xs text-muted-foreground">
      {t("guides", {
        withContents: row.coverage.withContents,
        total: row.coverage.total,
      })}
    </span>
  );
}

const headCell =
  "border-b px-2 py-2 text-left align-bottom text-xs font-semibold text-foreground";
const cell = "md:border-b md:px-2 md:py-2 md:align-middle";

export async function FitTable({
  rows,
  view,
  path,
  fit,
}: {
  rows: readonly ExplorerRow[];
  view: ExplorerView;
  path: string;
  fit: CourseFit;
}) {
  const t = await getTranslations("StudentExplorer");
  const { courses } = fit;
  const inStudy = view.query.filters.includes("estudio");
  return (
    <div className="md:overflow-x-auto md:border-t">
      <table
        aria-label={t("tableLabel")}
        className="block w-full md:table md:border-separate md:border-spacing-0"
      >
        <thead className="sr-only md:not-sr-only md:table-header-group">
          <tr>
            <th
              scope="col"
              className={`${headCell} md:sticky md:left-0 md:z-10 md:min-w-60 md:bg-background md:pl-11`}
            >
              {t("columnDestination")}
            </th>
            {courses.map((c) => (
              <th
                key={c.courseId}
                scope="col"
                className={`${headCell} md:min-w-[6.5rem]`}
              >
                {c.title || c.code || t("ruleCourseUnnamed")}
              </th>
            ))}
            <th scope="col" className={`${headCell} md:min-w-[6.5rem]`}>
              {t("columnCredits")}
            </th>
            <th scope="col" className={`${headCell} md:min-w-[8.5rem]`}>
              {t("columnStatus")}
            </th>
          </tr>
        </thead>
        <tbody className="flex flex-col gap-3 md:table-row-group">
          {rows.map((row) => {
            const cells = fit.byDestination.get(row.id) ?? [];
            const waiting =
              row.analysis.kind === "analizando" ||
              row.analysis.kind === "fallido";
            const outdated = fit.outdated.get(row.id);
            const tone = row.selected ? "md:bg-accent-soft" : "";
            return (
              <tr
                key={row.id}
                className={`grid grid-cols-2 gap-x-4 rounded-lg border bg-surface px-2 py-2 md:table-row md:bg-transparent ${row.selected ? "border-action" : ""}`}
              >
                <th
                  scope="row"
                  className={`col-span-full text-left font-normal ${cell} md:sticky md:left-0 md:z-10 md:pr-0 md:pl-0 ${row.selected ? "md:bg-accent-soft" : "md:bg-background"}`}
                >
                  <RowHead row={row} view={view} path={path} />
                  {inStudy && row.notes ? (
                    <p className="px-3 pb-2 text-xs text-pretty text-ink-2 md:pl-11">
                      {row.notes}
                    </p>
                  ) : null}
                </th>
                {(waiting || outdated) && courses.length ? (
                  <td
                    colSpan={courses.length}
                    className={`col-span-full px-3 py-2 text-sm text-pretty text-ink-2 ${cell} ${tone}`}
                  >
                    <span className="block md:max-w-[22rem]">
                      {outdated
                        ? t("outdated", { kind: row.analysis.kind })
                        : t("waiting", { kind: row.analysis.kind })}
                    </span>
                    {outdated ? (
                      <Link href={outdated} className={targetLink}>
                        {t("outdatedLink")}
                        <span className="sr-only">: {row.name}</span>
                      </Link>
                    ) : null}
                  </td>
                ) : (
                  courses.map((c, i) => {
                    const fitCell = cells[i];
                    const title = c.title || c.code || t("ruleCourseUnnamed");
                    return (
                      <td
                        key={c.courseId}
                        className={`flex min-w-0 flex-col px-3 py-1.5 md:table-cell ${cell} ${tone}`}
                      >
                        <span
                          aria-hidden="true"
                          className="line-clamp-2 text-xs text-muted-foreground md:hidden"
                        >
                          {title}
                        </span>
                        {fitCell ? (
                          <FitStatus
                            cell={fitCell}
                            course={title}
                            destination={row.name}
                          />
                        ) : null}
                      </td>
                    );
                  })
                )}
                <td
                  className={`col-start-1 mx-3 mt-1 border-t pt-2 pb-1 md:mx-0 md:border-t-0 ${cell} ${tone}`}
                >
                  <span
                    aria-hidden="true"
                    className="block text-xs text-muted-foreground md:hidden"
                  >
                    {t("columnCredits")}
                  </span>
                  <Figure row={row} />
                </td>
                <td
                  className={`col-start-2 mx-3 mt-1 border-t pt-2 pb-1 md:mx-0 md:border-t-0 ${cell} ${tone}`}
                >
                  <span className="flex flex-col gap-0.5">
                    <Status status={row.status} />
                    <GuidesLine row={row} />
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Destinations of the search with no analysis yet, and why. */
export async function UnanalyzedList({
  rows,
  view,
  path,
}: {
  rows: readonly ExplorerRow[];
  view: ExplorerView;
  path: string;
}) {
  const t = await getTranslations("StudentExplorer");
  const inStudy = view.query.filters.includes("estudio");
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h3 className="font-display text-md font-semibold text-foreground">
          {t("unanalyzedTitle", { count: rows.length })}
        </h3>
        <p className="text-sm text-pretty text-muted-foreground">
          {t("unanalyzedBody")}
        </p>
      </div>
      <div
        data-explorer-list=""
        className="max-h-[min(58dvh,27rem)] overflow-y-auto overscroll-contain border-y [scrollbar-gutter:stable]"
      >
        <ul aria-label={t("unanalyzedLabel")} className="flex flex-col">
          {rows.map((row) => (
            <li
              key={row.id}
              className={`grid items-center gap-x-6 border-b py-1.5 last:border-b-0 md:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_minmax(0,3fr)] ${row.selected ? "bg-accent-soft" : ""}`}
            >
              <RowHead row={row} view={view} path={path} />
              <div className="px-3 pb-1 text-sm text-pretty text-ink-2 md:p-0">
                <p>
                  {row.analysis.kind === "sin_analisis"
                    ? t("unanalyzedShort", { reason: row.analysis.reason })
                    : null}
                </p>
                {inStudy && row.notes ? (
                  <p className="text-xs">{row.notes}</p>
                ) : null}
              </div>
              <div className="flex flex-col gap-0.5 px-3 pb-2 md:p-0 md:pr-3">
                <Status status={row.status} />
                <GuidesLine row={row} />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** What the search and the filters leave out, always with the reason. */
export async function OutsideList({
  outside,
}: {
  outside: readonly ExplorerOutside[];
}) {
  const t = await getTranslations("StudentExplorer");
  const counts = new Map<ExplorerOutside["reasons"][number], number>();
  for (const { reasons } of outside)
    for (const reason of reasons)
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return (
    <details className="group border-y py-1">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-x-6 gap-y-1 rounded-sm py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-col">
          <span className="text-base font-semibold text-foreground">
            {t("outsideTitle", { count: outside.length })}
          </span>
          <span className="text-sm text-pretty text-muted-foreground">
            {[...counts]
              .map(([reason, count]) =>
                t("outsideCount", {
                  count,
                  reason: t("outsideReason", { reason }),
                }),
              )
              .join(" · ")}
          </span>
        </span>
        <span className="text-sm font-medium text-accent-text underline underline-offset-4">
          <span className="group-open:hidden">{t("outsideShow")}</span>
          <span className="hidden group-open:inline">{t("outsideHide")}</span>
        </span>
      </summary>
      <ul className="flex flex-col pb-2">
        {outside.map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 border-t py-2.5 text-sm"
          >
            <Link href={row.href} className={targetLink}>
              {row.name}
            </Link>
            <span className="text-pretty text-ink-2">
              {row.reasons
                .map((reason) => t("outsideReason", { reason }))
                .join(" · ")}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
