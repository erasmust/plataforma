import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { DestinationArt } from "../../_home/destination-art";
import { Icon } from "../../_home/icons";
import { ReanalyzeButton } from "../../analisis/_motor/reanalyze-button";
import { DestinationInterestToggle } from "../destination-interest-toggle";
import {
  type ExplorerOutside,
  type ExplorerRow,
  type ExplorerSort,
  type ExplorerView,
  sortHref,
} from "./explorer";
import { RevealLink } from "./explorer-keys";
import {
  buttonClass,
  CompareTick,
  CreditTicks,
  Figure,
  FitStatus,
  quietButton,
  targetLink,
} from "./explorer-parts";
import type { CourseFit } from "./fit";
import { savedItemOf } from "./saved-item";

/**
 * The results of the Explorer (M6-20, M6-25): analysed destinations against
 * the chosen courses, destinations still without an analysis and the ones the
 * search leaves out, each in its own block.
 *
 * It is one native table at every width. On a phone the same rows are laid
 * out as cards, so nothing is written twice for assistive technology.
 * With the detail beside it (`dest` container) it keeps the essential.
 */

const list = new Intl.ListFormat("es", { type: "conjunction" });

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function Thumb({ name, quiet = false }: { name: string; quiet?: boolean }) {
  return (
    <span
      className={`h-11 w-[52px] shrink-0 overflow-hidden rounded-[5px] md:pointer-fine:h-10 [&_svg]:size-5 md:@max-[860px]/dest:hidden ${quiet ? "opacity-75 saturate-[.35]" : ""}`}
    >
      <DestinationArt name={name} />
    </span>
  );
}

async function DestinationLink({
  row,
  quiet,
}: {
  row: ExplorerRow;
  quiet?: boolean;
}) {
  const t = await getTranslations("StudentExplorer");
  return (
    <Link
      href={row.href}
      id={`destino-${row.id}`}
      scroll={false}
      data-destination-row=""
      data-select=""
      data-sheet=""
      aria-current={row.selected ? "true" : undefined}
      className={`group flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-sm ${FOCUS}`}
    >
      <Thumb name={row.name} quiet={quiet} />
      <span className="flex min-w-0 flex-col">
        <span className="text-base leading-snug font-semibold wrap-break-word max-md:hyphens-auto text-foreground underline-offset-4 group-hover:underline max-md:text-[17px] md:@max-[720px]/dest:text-sm md:@max-[720px]/dest:tracking-tight">
          {row.name}
        </span>
        <span className="text-xs text-muted-foreground md:@max-[720px]/dest:sr-only">
          {row.country}
          {row.status === "sin_oferta" ? ` · ${t("noOfferShort")}` : null}
        </span>
      </span>
    </Link>
  );
}

function RowHead({
  row,
  view,
  path,
  quiet,
}: {
  row: ExplorerRow;
  view: ExplorerView;
  path: string;
  quiet?: boolean;
}) {
  return (
    <div className="flex items-center gap-1 max-md:flex-row-reverse">
      <CompareTick row={row} query={view.query} path={path} />
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <DestinationLink row={row} quiet={quiet} />
        <span className="md:@max-[720px]/dest:hidden">
          <DestinationInterestToggle
            item={savedItemOf(row)}
            appearance="bookmark"
          />
        </span>
      </div>
    </div>
  );
}

const headCell =
  "border-b px-2 pt-2 pb-2.5 text-left align-top text-sm md:@max-[860px]/dest:px-1.5 md:@max-[760px]/dest:px-1 md:@max-[860px]/dest:text-[13px] font-semibold text-foreground";
const cell =
  "md:border-b md:px-2 md:@max-[860px]/dest:px-1.5 md:@max-[760px]/dest:px-1 md:py-1.5 md:align-middle";
/** Columns that go when there is no room for them. */
const PLACES = "md:@max-[900px]/dest:hidden";
const STAY = "@max-[1020px]/dest:hidden";

const SORT_HINT = "explorer-sort-hint";

/** Heading of a column: a link that orders by it or turns it round. */
function SortHead({
  sort,
  view,
  path,
  className = "",
  children,
  note,
}: {
  sort: ExplorerSort;
  view: ExplorerView;
  path: string;
  className?: string;
  children: ReactNode;
  note?: ReactNode;
}) {
  const { query } = view;
  const on = query.sort === sort;
  // Names go up from A; every other column goes down from the most.
  const up = (sort === "nombre") !== query.reversed;
  return (
    <th
      scope="col"
      aria-sort={on ? (up ? "ascending" : "descending") : undefined}
      className={`${headCell} ${className}`}
    >
      {/* On a phone the heading is only heard; «Buscar y filtrar» orders. */}
      <span className="md:hidden">{children}</span>
      <Link
        href={sortHref(path, query, sort)}
        scroll={false}
        replace
        aria-describedby={SORT_HINT}
        className={`group inline-flex max-md:hidden min-h-6 max-w-full items-start gap-1 rounded-sm underline-offset-4 hover:underline ${FOCUS}`}
      >
        <span className="line-clamp-3 min-w-0 wrap-break-word">{children}</span>
        {on ? (
          <Icon
            name="chevron"
            size={14}
            strokeWidth={2}
            className={`mt-[3px] shrink-0 text-muted-foreground ${up ? "rotate-180" : ""}`}
          />
        ) : null}
      </Link>
      {note}
    </th>
  );
}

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
  const { query } = view;
  const inStudy = query.filters.includes("estudio");
  const sorted = { view, path };
  return (
    <div className="md:overflow-x-auto md:border-t">
      {/* Described and not named by it: a reader repeats the name on each cell. */}
      <span id={SORT_HINT} hidden>
        {t("sortHint")}
      </span>
      <table
        aria-label={t("tableLabel")}
        className="block w-full md:table md:border-separate md:border-spacing-0"
      >
        <thead className="sr-only md:not-sr-only md:table-header-group">
          <tr>
            <SortHead
              {...sorted}
              sort="nombre"
              className="md:sticky md:left-0 md:z-10 md:bg-surface md:pl-9"
            >
              {t("columnDestination")}
            </SortHead>
            {courses.map((c) => {
              const must = query.must.includes(c.courseId);
              return (
                <SortHead
                  key={c.courseId}
                  {...sorted}
                  sort={`asignatura:${c.courseId}`}
                  className={`${must ? "bg-accent-soft" : ""}`}
                  note={
                    must ? (
                      <span className="block text-xs font-medium text-accent-text">
                        {t("mustMark")}
                      </span>
                    ) : null
                  }
                >
                  {c.title || c.code || t("ruleCourseUnnamed")}
                </SortHead>
              );
            })}
            <SortHead {...sorted} sort="recomendados">
              {t.rich("columnCreditsShort", {
                more: (chunks) => <span className="sr-only">{chunks}</span>,
              })}
            </SortHead>
            <SortHead {...sorted} sort="plazas" className={PLACES}>
              {t("placesLabel")}
            </SortHead>
            <th
              scope="col"
              className={`${headCell} font-normal text-muted-foreground ${STAY}`}
            >
              {t("columnStay")}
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
            const stay = [
              row.months ? t("months", { months: row.months }) : null,
              row.languages.join(" / ") || null,
            ];
            return (
              <tr
                key={row.id}
                data-glide={row.id}
                className={`grid grid-cols-6 gap-x-2.5 rounded-lg border bg-surface px-3.5 pt-3 pb-2.5 md:table-row md:bg-transparent ${row.selected ? "border-action" : ""}`}
              >
                <th
                  scope="row"
                  className={`col-span-full text-left font-normal ${cell} md:sticky md:left-0 md:z-10 md:pr-0 md:pl-0 ${row.selected ? "md:bg-accent-soft" : "md:bg-surface"}`}
                >
                  <RowHead row={row} view={view} path={path} />
                  {inStudy && row.notes ? (
                    <p className="pb-1 text-xs text-pretty text-ink-2 md:pl-9">
                      {row.notes}
                    </p>
                  ) : null}
                </th>
                {(waiting || outdated) && courses.length ? (
                  <td
                    colSpan={courses.length}
                    className={`col-span-full py-2 text-sm text-pretty text-muted-foreground ${cell} ${tone}`}
                  >
                    <span className="block max-w-[56ch]">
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
                        className={`col-span-2 flex min-w-0 flex-col py-1.5 max-md:*:last:mt-auto max-[359px]:col-span-3 md:table-cell ${cell} ${tone || (query.must.includes(c.courseId) ? "md:bg-accent-soft" : "")}`}
                      >
                        <span
                          aria-hidden="true"
                          className="line-clamp-2 text-xs wrap-break-word text-muted-foreground md:hidden"
                        >
                          {title}
                        </span>
                        {fitCell ? (
                          <FitStatus
                            cell={fitCell}
                            course={title}
                            credits={c.credits}
                            destination={row.name}
                            compact
                          />
                        ) : null}
                      </td>
                    );
                  })
                )}
                <td
                  className={`col-span-3 self-center pt-2 max-md:col-start-1 ${cell} ${tone}`}
                >
                  <Figure row={row} />
                </td>
                <td
                  className={`col-span-3 self-center pt-2 text-sm max-md:text-right ${cell} ${tone} ${PLACES}`}
                >
                  {row.status === "sin_oferta" ? (
                    <span className="text-muted-foreground">
                      {t("noOfferShort")}
                    </span>
                  ) : (
                    <>
                      {row.places}
                      <span className="text-muted-foreground md:sr-only">
                        {" "}
                        {t("placesWord", { count: row.places })}
                      </span>
                    </>
                  )}
                </td>
                <td className={`max-md:hidden text-sm ${cell} ${tone} ${STAY}`}>
                  {stay.some(Boolean) ? (
                    <span className="flex flex-col">
                      <span>{stay[0] ?? t("unknown")}</span>
                      <span className="text-xs text-muted-foreground">
                        {stay[1] ?? t("unknown")}
                      </span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">
                      {t("unknown")}
                    </span>
                  )}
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
    <div>
      <h3 className="pb-2.5 text-sm font-semibold text-foreground">
        {t("unanalyzedTitle")}{" "}
        <span className="ml-1 text-xs font-normal text-muted-foreground">
          {rows.length}
        </span>
      </h3>
      <div
        data-explorer-list=""
        className="max-h-[min(58dvh,27rem)] overflow-y-auto overscroll-contain border-y"
      >
        <ul aria-label={t("unanalyzedLabel")} className="flex flex-col">
          {rows.map((row) => (
            <li
              key={row.id}
              className={`grid items-center gap-x-6 border-b py-1.5 last:border-b-0 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_auto] ${row.selected ? "bg-accent-soft" : ""}`}
            >
              <RowHead row={row} view={view} path={path} quiet />
              <div className="py-1 text-sm text-pretty text-muted-foreground">
                <p>
                  <strong className="font-semibold text-foreground">
                    {t("unanalyzedLead")}
                  </strong>{" "}
                  {row.analysis.kind === "sin_analisis"
                    ? t("unanalyzedShort", { reason: row.analysis.reason })
                    : null}
                </p>
                {inStudy && row.notes ? (
                  <p className="text-xs">{row.notes}</p>
                ) : null}
              </div>
              {row.status === "sin_oferta" ? null : (
                <div className="flex flex-wrap items-center gap-x-2 pb-1 md:max-w-56 md:justify-end md:p-0 md:pr-1.5">
                  <ReanalyzeButton
                    destinationId={row.id}
                    currentId={null}
                    destination={row.name}
                    short
                  />
                </div>
              )}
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
  fit,
}: {
  outside: readonly ExplorerOutside[];
  fit: CourseFit;
}) {
  const t = await getTranslations("StudentExplorer");
  const titles = new Map(
    fit.courses.map((c) => [
      c.courseId,
      c.title || c.code || t("ruleCourseUnnamed"),
    ]),
  );
  const counts = new Map<ExplorerOutside["reasons"][number], number>();
  for (const { reasons } of outside)
    for (const reason of reasons)
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return (
    <details className="group border-b">
      <summary
        className={`flex cursor-pointer list-none flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-sm py-2.5 [&::-webkit-details-marker]:hidden ${FOCUS}`}
      >
        <span className="flex min-w-0 flex-col">
          <span className="text-sm font-semibold text-foreground">
            {t("outsideTitle", { count: outside.length })}
          </span>
          <span className="text-xs text-pretty text-muted-foreground">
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
        <span className={`${buttonClass} ${quietButton}`}>
          <span className="group-open:hidden">{t("outsideShow")}</span>
          <span className="hidden group-open:inline">{t("outsideHide")}</span>
        </span>
      </summary>
      <ul>
        {outside.map((row) => (
          <li
            key={row.id}
            className="grid items-center gap-x-6 border-t py-1.5 text-sm md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]"
          >
            <RevealLink
              href={row.href}
              className={`group/row flex min-h-11 min-w-0 items-center gap-2.5 rounded-sm ${FOCUS}`}
            >
              <Thumb name={row.name} quiet />
              <span className="flex min-w-0 flex-col">
                <span className="font-semibold [overflow-wrap:anywhere] text-ink-2 underline-offset-4 group-hover/row:underline">
                  {row.name}
                </span>
                <span className="text-xs text-muted-foreground">
                  {row.country}
                </span>
              </span>
            </RevealLink>
            <span className="text-pretty text-status-unconfirmed">
              {row.reasons
                .map((reason) =>
                  reason === "sin_asignatura"
                    ? t("outsideCourses", {
                        courses: list.format(
                          row.lackedCourses.map((id) => titles.get(id) ?? id),
                        ),
                      })
                    : t("outsideReason", { reason }),
                )
                .join(" · ")}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** What the bars of a cell mean. */
export async function Legend() {
  const t = await getTranslations("StudentExplorer");
  const entry = "inline-flex items-center gap-2";
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
      <li className={entry}>
        <CreditTicks credits="1" status="recomendada" />
        {t("legendRecommended")}
      </li>
      <li className={entry}>
        <CreditTicks credits="1" status="condicional" />
        {t("legendConditional")}
      </li>
      <li className={entry}>
        <CreditTicks credits="1" status="sin_evaluar" />
        {t("legendUnknown")}
      </li>
    </ul>
  );
}
