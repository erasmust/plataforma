import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireAccess } from "../../../../lib/access";
import { countryName } from "../../_home/country";
import { DestinationArt } from "../../_home/destination-art";
import { formatCredits } from "../../_home/hero";
import { Icon } from "../../_home/icons";
import { MenuPopover } from "../../shell/menu-popover";
import {
  currentRows,
  type ExplorerFilter,
  type ExplorerSearchParams,
  parseExplorerQuery,
} from "../_explorer/explorer";
import {
  buttonClass,
  quietButton,
  targetLink,
  UnreadNotice,
} from "../_explorer/explorer-parts";
import { loadExplorer } from "../_explorer/load-explorer";
import {
  countryPoint,
  MAP_STATUSES,
  type MapCountry,
  type MapDestination,
  type MapStatus,
  mapFrame,
  mapView,
  STATUS_DOT,
  statusCounts,
} from "../_explorer/map";
import { MapPane } from "../_explorer/map-pane";
import { NoContext } from "../_explorer/no-context";
import { MAP_PATH } from "../_explorer/paths";
import { SavedBoard } from "../_explorer/saved-board";
import { savedItemOf } from "../_explorer/saved-item";
import { DestinationInterestToggle } from "../destination-interest-toggle";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StudentMap");
  return { title: t("metaTitle") };
}

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const CHIP = `inline-flex min-h-11 max-w-full shrink-0 items-center gap-1.5 rounded-[7px] px-[11px] text-sm text-foreground md:pointer-fine:min-h-[34px] ${FOCUS}`;
const CHIP_OFF = "border border-border-strong bg-surface hover:bg-soft";
const CHIP_ON = "border-[1.5px] border-accent-text bg-accent-soft";
/** The two filters of the Explorer that make sense on a map. */
const FILTERS = ["ingles", "estudio"] as const;

const names = new Intl.ListFormat("es", { type: "conjunction" });
const one = (v: string | string[] | undefined) =>
  (Array.isArray(v) ? v[0] : v) ?? "";

function Dot({ status }: { status: MapStatus }) {
  return (
    <span
      aria-hidden="true"
      data-swatch=""
      className={`size-[9px] shrink-0 rounded-full ${STATUS_DOT[status]}`}
    />
  );
}

async function figureOf({ row }: MapDestination) {
  const t = await getTranslations("StudentExplorer");
  return row.analysis.kind === "resultado"
    ? t("figureShort", {
        recommended: formatCredits(row.analysis.recommended),
        total: formatCredits(row.analysis.total),
        system: row.analysis.system,
      })
    : null;
}

async function DestinationCard({
  destination,
  open,
}: {
  destination: MapDestination;
  open: boolean;
}) {
  const t = await getTranslations("StudentMap");
  const { row, cell, status } = destination;
  const figure = await figureOf(destination);
  return (
    <li className="relative min-w-0">
      <Link
        href={row.href}
        className={`group flex flex-col rounded-[10px] text-sm leading-[1.4] ${FOCUS}`}
      >
        <span
          className={`mb-[9px] block aspect-[4/3] overflow-hidden rounded-[10px] ${open ? "ring-2 ring-accent-text ring-offset-2 ring-offset-surface" : "ring-accent-text ring-offset-2 ring-offset-surface group-hover:ring-2"}`}
        >
          <DestinationArt name={row.name} />
        </span>
        <span className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="min-w-0 text-[15px] font-semibold [overflow-wrap:anywhere] text-foreground">
            {row.name}
          </span>
          {figure ? (
            <span className="whitespace-nowrap text-foreground [font-variant-numeric:tabular-nums]">
              {figure}
            </span>
          ) : null}
        </span>
        <span className="text-muted-foreground">{row.country}</span>
        <span className="flex items-center gap-[7px] text-muted-foreground">
          <Dot status={status} />
          {t("status", { status })}
        </span>
        {cell?.titles.length && !cell.previous ? (
          <span className="[overflow-wrap:anywhere] text-foreground">
            {cell.titles.join(" + ")}
          </span>
        ) : null}
      </Link>
      <span className="absolute top-2.5 right-2.5 rounded-[8px] bg-surface/95">
        <DestinationInterestToggle
          appearance="bookmark"
          item={savedItemOf(row)}
        />
      </span>
    </li>
  );
}

/** What there is in the open country, over the map. */
async function CountryCard({
  country,
  closeHref,
}: {
  country: MapCountry;
  closeHref: string;
}) {
  const t = await getTranslations("StudentMap");
  const label = t("countryCard", {
    country: country.name,
    count: country.destinations.length,
  });
  return (
    <section
      aria-label={label}
      className="flex w-full flex-col overflow-hidden rounded-[10px] bg-surface shadow-[0_12px_40px_rgb(14_24_30/0.28)]"
    >
      <header className="flex items-center justify-between gap-2 border-b py-1.5 pr-1.5 pl-4">
        <h2 className="font-semibold text-foreground">{country.name}</h2>
        <Link
          href={closeHref}
          scroll={false}
          className={`flex size-11 items-center justify-center rounded-md text-foreground hover:bg-soft md:pointer-fine:size-9 ${FOCUS}`}
        >
          <Icon name="close" size={16} strokeWidth={1.8} />
          <span className="sr-only">{t("close")}</span>
        </Link>
      </header>
      <ul className="min-h-0 divide-y overflow-y-auto">
        {country.destinations.map(async (destination) => {
          const { row, cell, status } = destination;
          const figure = await figureOf(destination);
          return (
            <li key={row.id} className="flex gap-3 px-4 py-3 text-sm">
              <span className="size-12 shrink-0 overflow-hidden rounded-md">
                <DestinationArt name={row.name} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="min-w-0 font-semibold [overflow-wrap:anywhere] text-foreground">
                    {row.name}
                  </span>
                  {figure ? (
                    <span className="whitespace-nowrap">{figure}</span>
                  ) : null}
                </span>
                <span className="flex items-center gap-[7px] text-muted-foreground">
                  <Dot status={status} />
                  {t("status", { status })}
                </span>
                <span className="flex flex-wrap gap-x-4">
                  <Link href={row.href} className={targetLink}>
                    {t("openDestination")}
                    <span className="sr-only">: {row.name}</span>
                  </Link>
                  {cell?.href ? (
                    <Link href={cell.href} className={targetLink}>
                      {t("seeAnalysis")}
                      <span className="sr-only">: {row.name}</span>
                    </Link>
                  ) : null}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Where a chosen course fits (M7-05, D24): the same destinations in a list
 * and on a map of countries. The address holds the course, the filters and
 * the open country, so it also works without JavaScript.
 */
async function MapScreen({
  searchParams,
}: {
  searchParams: Promise<ExplorerSearchParams & { [key: string]: unknown }>;
}) {
  const actor = await requireAccess("student.area.enter", MAP_PATH);
  const [params, data, t] = await Promise.all([
    searchParams as Promise<Record<string, string | string[] | undefined>>,
    loadExplorer(actor),
    getTranslations("StudentMap"),
  ]);
  if (!data) return <NoContext title={t("metaTitle")} />;

  const { courses, byDestination } = data.fit;
  const index = Math.max(
    0,
    courses.findIndex((c) => c.courseId === one(params.asignatura)),
  );
  const course = courses[index] ?? null;
  const filters = parseExplorerQuery(params).filters.filter(
    (f): f is (typeof FILTERS)[number] =>
      (FILTERS as readonly ExplorerFilter[]).includes(f),
  );
  const explorer = data.viewOf({
    ...parseExplorerQuery({}),
    filters,
    compare: parseExplorerQuery(params).compare,
  });
  // From «Comparar»: only those, until the student takes the filter out.
  const chosen = explorer.query.compare;
  const map = mapView(
    currentRows(
      chosen.length
        ? explorer.rows.filter((r) => chosen.includes(r.id))
        : explorer.rows,
      data.fit.outdated,
    ),
    (id) => byDestination.get(id)?.[index] ?? null,
  );
  const open = map.countries.find((c) => c.code === one(params.pais)) ?? null;
  const origin = countryPoint(data.originCountry);

  const href = (
    change: {
      course?: string;
      filters?: readonly string[];
      chosen?: readonly string[];
      country?: string;
    } = {},
  ) => {
    const next = new URLSearchParams();
    const id = change.course ?? (index > 0 ? course?.courseId : undefined);
    if (id && id !== courses[0]?.courseId) next.set("asignatura", id);
    const kept = change.filters ?? filters;
    if (kept.length) next.set("filtro", kept.join(","));
    const only = change.chosen ?? chosen;
    if (only.length) next.set("elegidos", only.join(","));
    if (change.country) next.set("pais", change.country);
    const search = next.toString();
    return search ? `${MAP_PATH}?${search}` : MAP_PATH;
  };
  const nameOf = (c: { title: string; code: string }) =>
    c.title || c.code || t("course");

  return (
    // The map is between the filters and the list, as seen on a phone, so the
    // keyboard follows the same order; from 1024 px it stays on the right, out
    // of the column that scrolls.
    <div className="bg-surface lg:relative lg:h-dvh">
      <div className="lg:h-full lg:w-[max(360px,42%)] lg:overflow-x-hidden lg:overflow-y-auto lg:pt-6 lg:pr-6 lg:pb-10 lg:pl-7">
        <header className="px-4 pt-[18px] pb-3.5 sm:px-7 lg:p-0 lg:pb-3.5">
          <h1
            tabIndex={-1}
            className="text-[20px] leading-[1.3] font-semibold tracking-[-0.02em] text-balance text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {course ? t("title") : t("titleEmpty")}
          </h1>
          <div className="mt-3.5 flex flex-wrap gap-2">
            {course ? (
              <MenuPopover
                label={t("coursePanel")}
                closeOn={course.courseId}
                buttonClassName={`${CHIP} ${CHIP_ON}`}
                button={
                  <>
                    <span className="sr-only">{t("course")} </span>
                    <span className="truncate">{nameOf(course)}</span>
                    <Icon name="chevron" size={14} className="shrink-0" />
                  </>
                }
              >
                <p className="px-2.5 pt-2 pb-1.5 font-semibold text-foreground">
                  {t("coursePanel")}
                </p>
                <ul>
                  {courses.map((c) => (
                    <li key={c.courseId}>
                      <Link
                        href={href({ course: c.courseId })}
                        scroll={false}
                        aria-current={
                          c.courseId === course.courseId ? "true" : undefined
                        }
                        className={`flex min-h-11 items-center justify-between gap-3 rounded-md px-2.5 text-foreground hover:bg-stone aria-current:font-semibold md:pointer-fine:min-h-9 ${FOCUS}`}
                      >
                        {nameOf(c)}
                        {c.courseId === course.courseId ? (
                          <Icon name="check" size={16} className="shrink-0" />
                        ) : null}
                      </Link>
                    </li>
                  ))}
                </ul>
              </MenuPopover>
            ) : null}
            {chosen.length ? (
              <Link
                href={href({ chosen: [] })}
                replace
                scroll={false}
                className={`${CHIP} ${CHIP_ON}`}
              >
                <span className="sr-only">{t("filterOn")} </span>
                <Icon name="check" size={14} />
                {t("onlyCompared", { count: chosen.length })}
              </Link>
            ) : null}
            {FILTERS.map((f) => {
              const on = filters.includes(f);
              return (
                <Link
                  key={f}
                  href={href({
                    filters: on
                      ? filters.filter((o) => o !== f)
                      : [...filters, f],
                  })}
                  replace
                  scroll={false}
                  className={`${CHIP} ${on ? CHIP_ON : CHIP_OFF}`}
                >
                  {on ? (
                    <>
                      <span className="sr-only">{t("filterOn")} </span>
                      <Icon name="check" size={14} />
                    </>
                  ) : null}
                  {t(f === "ingles" ? "inEnglish" : "saved")}
                </Link>
              );
            })}
          </div>
          {course && map.destinations.length ? (
            <p className="mt-4 text-[15px] text-pretty text-muted-foreground">
              {t.rich("summary", {
                fits: map.counts.encaja,
                open: map.counts.aclarar,
                b: (text) => (
                  <b className="font-semibold text-foreground">{text}</b>
                ),
              })}
              {map.counts.sin_evaluar ? (
                <> {t("unevaluated", { count: map.counts.sin_evaluar })}</>
              ) : null}
              {map.counts.analizando ? (
                <> {t("analysing", { count: map.counts.analizando })}</>
              ) : null}
              {map.counts.sin_analizar ? (
                <> {t("unanalyzed", { count: map.counts.sin_analizar })}</>
              ) : null}
            </p>
          ) : null}
          {data.unread.offer || data.unread.own ? (
            <div className="mt-4">
              <UnreadNotice {...data.unread} />
            </div>
          ) : null}
        </header>

        <MapPane
          // Other countries on the map, another frame.
          key={map.countries.map((c) => c.code).join()}
          closeHref={href()}
          className="h-[56dvh] min-h-[340px] lg:absolute lg:inset-y-0 lg:right-0 lg:left-[max(360px,42%)] lg:h-full"
          pins={map.countries.map((c) => ({
            code: c.code,
            name: c.name,
            count: c.destinations.length,
            status: c.status,
            statuses: statusCounts(c),
            x: c.x,
            y: c.y,
            href: c.code === open?.code ? href() : href({ country: c.code }),
          }))}
          origin={origin ? { ...origin, name: countryName(origin.code) } : null}
          frame={mapFrame([...map.countries, ...(origin ? [origin] : [])])}
          selected={open?.code ?? null}
          legend={
            <ul
              aria-label={t("legend")}
              className="flex flex-wrap gap-x-3 gap-y-0.5 rounded-[8px] bg-surface/95 px-2.5 py-1.5 text-xs lg:gap-x-4 lg:px-3 lg:py-2 lg:text-[13px] text-muted-foreground"
            >
              {MAP_STATUSES.map((status) => (
                <li key={status} className="flex items-center gap-1.5">
                  <Dot status={status} />
                  {t("status", { status })}
                </li>
              ))}
            </ul>
          }
        >
          {open ? <CountryCard country={open} closeHref={href()} /> : null}
        </MapPane>

        <div className="px-4 pt-5 pb-28 sm:px-7 lg:p-0">
          {map.destinations.length ? (
            <ul
              aria-label={t("listLabel")}
              className="grid gap-x-[18px] gap-y-[22px] min-[480px]:grid-cols-2"
            >
              {map.destinations.map((d) => (
                <DestinationCard
                  key={d.row.id}
                  destination={d}
                  open={open?.destinations.includes(d) ?? false}
                />
              ))}
            </ul>
          ) : filters.length || chosen.length ? (
            <div className="flex flex-col items-start gap-1.5">
              <h2 className="text-[17px] font-semibold text-foreground">
                {t("emptyTitle")}
              </h2>
              <p className="text-muted-foreground">{t("emptyBody")}</p>
              <Link
                href={href({ filters: [], chosen: [] })}
                className={`${buttonClass} ${quietButton} mt-2`}
              >
                {t("clear")}
              </Link>
            </div>
          ) : data.unread.offer ? null : (
            <p className="text-pretty text-muted-foreground">{t("noOffer")}</p>
          )}
          <div className="mt-7 flex flex-col gap-1.5 text-[13px] text-pretty text-muted-foreground">
            {map.offMap.length ? (
              <p>
                {t("offMap", {
                  names: names.format(
                    map.offMap.map(({ row }) =>
                      row.country ? `${row.name} (${row.country})` : row.name,
                    ),
                  ),
                })}
              </p>
            ) : null}
            <p>{t("countryNote")}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function MapPage(props: Parameters<typeof MapScreen>[0]) {
  return (
    <SavedBoard className="contents">
      <MapScreen {...props} />
    </SavedBoard>
  );
}
