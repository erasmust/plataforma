"use client";

import { useTranslations } from "next-intl";
import { type CSSProperties, type ReactNode, useRef, useState } from "react";
import { Calendar, DETAIL_ID } from "./calendar";
import { calendarTargets, timeline } from "./timeline";
import { fullDay } from "./wording";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const chip =
  "shrink-0 rounded-[5px] px-2 py-0.5 text-[13px] font-semibold whitespace-nowrap";

export type PlannerItem = {
  id: string;
  section: "upcoming" | "pending" | "past";
  label: string;
  /** What the list says about the date: a day, a range or why there is none. */
  when: string;
  timing: string;
  date: string | null;
  start: string | null;
  end: string | null;
  /** Rendered on the server, with its quotes and links. */
  detail: ReactNode;
};

type RowProps = {
  item: PlannerItem;
  current: boolean;
  onSelect: () => void;
};
const rowState = (current: boolean) =>
  ({
    type: "button",
    "aria-controls": DETAIL_ID,
    "aria-current": current ? "true" : undefined,
  }) as const;

const labelSide = {
  inside:
    "@lg/plan:mr-[calc(100%-var(--to)+18px)] @lg/plan:ml-[calc(var(--from)+12px)] @lg/plan:justify-start",
  after: "@lg/plan:ml-[calc(var(--to)+18px)] @lg/plan:justify-start",
  before:
    "@lg/plan:mr-[calc(100%-var(--from)+12px)] @lg/plan:ml-2 @lg/plan:justify-end @lg/plan:text-right",
};

/** A card on phones; on wider containers, a row placed on the time scale. */
function TimelineRow({
  item,
  current,
  onSelect,
  place,
}: RowProps & {
  place: NonNullable<ReturnType<ReturnType<typeof timeline>["place"]>>;
}) {
  const { from, to, side, open, rest } = place;
  // Only a solid bar is filled with the action colour, with its text on top.
  const solid = current && side === "inside" && !rest;
  return (
    <button
      {...rowState(current)}
      onClick={onSelect}
      style={{ "--from": `${from}%`, "--to": `${to}%` } as CSSProperties}
      className={`group relative flex min-h-14 w-full cursor-pointer items-center rounded-md border border-l-[5px] border-l-action bg-surface px-3 py-2 text-left hover:bg-accent-soft aria-current:border-accent-text aria-current:border-l-action aria-current:bg-accent-soft @lg/plan:min-h-[46px] @lg/plan:rounded-sm @lg/plan:border-0 @lg/plan:bg-transparent @lg/plan:px-0 @lg/plan:py-1 @lg/plan:hover:bg-transparent @lg/plan:aria-current:bg-transparent ${focus}`}
    >
      <span
        aria-hidden="true"
        className={`absolute inset-y-1 left-(--from) hidden w-[calc(var(--to)-var(--from))] min-w-1.5 rounded-[7px] @lg/plan:block ${
          rest
            ? `border-r-[5px] border-action bg-linear-to-r from-transparent to-60% ${current ? "to-action/30" : "to-tint group-hover:to-action/20"}`
            : `${solid ? "bg-action" : "bg-tint group-hover:bg-action/20"} border-l-[5px] border-action`
        } ${open ? "rounded-none" : ""}`}
      />
      <span
        className={`relative flex min-w-0 flex-1 items-center justify-between gap-3 ${labelSide[side]} ${solid ? "@lg/plan:text-on-action" : ""}`}
      >
        <span
          className={`min-w-0 [overflow-wrap:anywhere] ${side === "inside" ? "" : "@lg/plan:bg-surface"}`}
        >
          <span
            className={`block text-sm leading-snug font-semibold ${current && !solid ? "@lg/plan:underline @lg/plan:underline-offset-4" : ""}`}
          >
            {item.label}
          </span>
          <span className="block text-sm text-muted-foreground @lg/plan:sr-only">
            {item.timing}
          </span>
        </span>
        <span
          className={`${chip} ${solid ? "bg-surface text-foreground" : current ? "bg-action text-on-action" : "bg-background"}`}
        >
          {item.when}
        </span>
      </span>
    </button>
  );
}

function ListRow({ item, current, onSelect }: RowProps) {
  const pending = item.section === "pending";
  return (
    <button
      {...rowState(current)}
      onClick={onSelect}
      className={`flex min-h-12 w-full cursor-pointer flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md px-3 py-2 text-left hover:bg-accent-soft aria-current:bg-accent-soft ${focus}`}
    >
      <span
        className={`min-w-0 leading-snug [overflow-wrap:anywhere] ${pending ? "font-semibold" : ""}`}
      >
        {item.label}
      </span>
      <span
        className={
          pending
            ? "flex items-center gap-1.5 rounded-sm border border-status-conditional-border bg-status-conditional-bg px-2 py-0.5 text-sm text-status-conditional"
            : "font-data text-sm text-muted-foreground"
        }
      >
        {pending ? <span aria-hidden="true">?</span> : null}
        {item.when}
      </span>
    </button>
  );
}

export function revealDetail(
  panel: Pick<HTMLElement, "animate" | "focus" | "scrollIntoView">,
  motionAllowed: boolean,
) {
  if (motionAllowed) {
    panel.animate(
      [
        { backgroundColor: "var(--accent-soft)" },
        { backgroundColor: "transparent" },
      ],
      400,
    );
  }
  panel.focus({ preventScroll: true });
  panel.scrollIntoView({ block: "nearest" });
}

export function Planner({
  header,
  today,
  items,
  children,
}: {
  /** Title and filters, at the top of the main column. */
  header: ReactNode;
  today: string;
  items: readonly PlannerItem[];
  /** Destinations without a usable call, after the lists. */
  children: ReactNode;
}) {
  const t = useTranslations("StudentDeadlines");
  const [selected, setSelected] = useState(items[0]?.id ?? "");
  /** The calendar day that opened the detail; null when it was a list. */
  const [day, setDay] = useState<string | null>(null);
  const detail = useRef<HTMLElement>(null);
  const months = useRef<HTMLDivElement>(null);
  const lists = useRef<HTMLDivElement>(null);
  const active = items.find((item) => item.id === selected) ?? items[0];
  if (!active)
    return (
      <div className="flex max-w-[860px] flex-col gap-8 px-4 pt-5 pb-28 sm:px-7 lg:px-9 lg:pt-7 lg:pb-12">
        {header}
        {children}
      </div>
    );

  function show(id: string, from: string | null = null) {
    setSelected(id);
    setDay(from);
    // Below the lists on phones, beside them on wide screens: in both cases
    // reading continues in the detail that has just changed.
    requestAnimationFrame(() => {
      if (detail.current)
        revealDetail(
          detail.current,
          window.matchMedia("(prefers-reduced-motion: no-preference)").matches,
        );
    });
  }
  function back() {
    const origin = day
      ? months.current?.querySelector<HTMLElement>(`[data-day="${day}"]`)
      : null;
    // The month may have been folded since: the list is always there.
    const target = origin?.checkVisibility()
      ? origin
      : lists.current?.querySelector<HTMLElement>("ol button[aria-current]");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }

  const of = (section: PlannerItem["section"]) =>
    items.filter((item) => item.section === section);
  const upcoming = of("upcoming");
  const { ticks, place } = timeline(today, upcoming);
  const targets = calendarTargets(items);
  const row = (item: PlannerItem) => ({
    item,
    current: item.id === active.id,
    onSelect: () => show(item.id),
  });
  return (
    <div className="@container/page">
      <div className="grid min-h-[calc(100dvh-52px)] @min-[900px]/page:grid-cols-[minmax(0,1fr)_340px] @min-[900px]/page:grid-rows-[auto_1fr] lg:min-h-dvh">
        <div
          ref={lists}
          className="flex min-w-0 flex-col gap-7 px-4 pt-5 pb-8 sm:px-7 lg:px-9 lg:pt-7"
        >
          {header}
          {upcoming.length ? (
            <section aria-labelledby="upcoming" className="@container/plan">
              <h2 id="upcoming" className="text-base font-semibold">
                {t("upcoming")}
              </h2>
              <div className="relative mt-3">
                <div
                  aria-hidden="true"
                  className="absolute inset-0 hidden border-y text-[13px] text-muted-foreground @lg/plan:block"
                >
                  <span className="absolute inset-y-0 left-0 z-10 pointer-events-none w-0.5 bg-coral" />
                  <span className="absolute top-2 left-2 font-semibold text-error">
                    {t("monthToday")}
                  </span>
                  {ticks.map((tick) => (
                    <span
                      key={tick.month}
                      style={{ left: `${tick.at}%` }}
                      className="absolute inset-y-0 border-l pt-2 pl-2 whitespace-nowrap"
                    >
                      {/* Too close to «Hoy» or to the edge to be read. */}
                      {tick.at > 9 && tick.at < 92 ? tick.label : null}
                    </span>
                  ))}
                </div>
                <ol className="relative flex flex-col gap-2 @lg/plan:gap-0 @lg/plan:pt-10 @lg/plan:pb-2">
                  {upcoming.map((item) => {
                    const at = place(item);
                    return at ? (
                      <li key={item.id}>
                        <TimelineRow {...row(item)} place={at} />
                      </li>
                    ) : null;
                  })}
                </ol>
              </div>
              <p className="mt-3 hidden text-sm text-pretty text-muted-foreground @lg/plan:block">
                {t("scaleNote")}
              </p>
            </section>
          ) : null}
          {(["pending", "past"] as const).map((section) => {
            const rows = of(section);
            return rows.length ? (
              <section key={section} aria-labelledby={section}>
                <h2 id={section} className="text-base font-semibold">
                  {t(section)}
                </h2>
                {section === "past" ? (
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t("pastNote")}
                  </p>
                ) : null}
                <ol className="mt-2 divide-y border-y">
                  {rows.map((item) => (
                    <li key={item.id} className="py-0.5">
                      <ListRow {...row(item)} />
                    </li>
                  ))}
                </ol>
              </section>
            ) : null;
          })}
          {children}
        </div>
        <div className="min-w-0 border-t @min-[900px]/page:col-start-2 @min-[900px]/page:row-span-2 @min-[900px]/page:row-start-1 @min-[900px]/page:border-t-0 @min-[900px]/page:border-l">
          <div className="px-4 pt-7 pb-5 sm:px-7 @min-[900px]/page:sticky @min-[900px]/page:top-0 @min-[900px]/page:max-h-dvh @min-[900px]/page:overflow-y-auto @min-[900px]/page:px-[26px]">
            <article
              ref={detail}
              id={DETAIL_ID}
              tabIndex={-1}
              aria-labelledby="plazo-titulo"
              className={`scroll-my-24 rounded-md [overflow-wrap:anywhere] focus-visible:outline-offset-8 @min-[900px]/page:scroll-my-7 ${focus}`}
            >
              {active.detail}
            </article>
            <button
              type="button"
              onClick={back}
              className={`mt-4 min-h-11 cursor-pointer rounded-sm text-sm font-medium text-accent-text underline underline-offset-4 ${day ? "" : "@min-[900px]/page:not-focus:sr-only @min-[900px]/page:not-focus:min-h-0"} ${focus}`}
            >
              <span aria-hidden="true">↑ </span>
              {day ? t("backToDay", { date: fullDay(day) }) : t("back")}
            </button>
          </div>
        </div>
        {targets.length ? (
          <div
            ref={months}
            className="min-w-0 border-t px-4 pt-7 pb-28 sm:px-7 @min-[900px]/page:border-t-0 @min-[900px]/page:pt-2 lg:px-9 lg:pb-12"
          >
            <Calendar
              today={today}
              targets={targets}
              selected={active.id}
              onSelect={show}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
