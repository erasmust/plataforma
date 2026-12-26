"use client";

import { useTranslations } from "next-intl";
import { type CSSProperties, type ReactNode, useRef, useState } from "react";
import { Calendar, DETAIL_ID } from "./calendar";
import { calendarTargets, timeline } from "./timeline";
import { fullDay } from "./wording";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const chip =
  "shrink-0 rounded-sm px-2 py-0.5 font-data text-sm font-semibold whitespace-nowrap";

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
  const { from, to, side, open } = place;
  return (
    <button
      {...rowState(current)}
      onClick={onSelect}
      style={{ "--from": `${from}%`, "--to": `${to}%` } as CSSProperties}
      className={`group relative flex min-h-14 w-full cursor-pointer items-center rounded-md border border-l-[5px] border-l-action bg-surface px-3 py-2 text-left hover:bg-accent-soft aria-current:border-accent-text aria-current:border-l-action aria-current:bg-accent-soft @lg/plan:min-h-12 @lg/plan:border-0 @lg/plan:bg-transparent @lg/plan:px-0 @lg/plan:py-1 ${focus}`}
    >
      <span
        aria-hidden="true"
        className={`absolute inset-y-1 left-(--from) hidden w-[calc(var(--to)-var(--from))] min-w-1.5 rounded-sm bg-tint @lg/plan:block ${open ? "border-l-6 border-action" : "border-r-6 border-action"}`}
      />
      <span
        className={`relative flex min-w-0 flex-1 items-center justify-between gap-3 ${labelSide[side]}`}
      >
        <span
          className={`min-w-0 [overflow-wrap:anywhere] ${side === "inside" ? "" : "@lg/plan:bg-background @lg/plan:group-hover:bg-accent-soft @lg/plan:group-aria-current:bg-accent-soft"}`}
        >
          <span className="block leading-snug font-semibold">{item.label}</span>
          <span className="block text-sm text-muted-foreground @lg/plan:sr-only">
            {item.timing}
          </span>
        </span>
        <span
          className={`${chip} ${current ? "bg-action text-on-action" : "bg-stone"}`}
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
      [{ borderColor: "var(--accent-text)" }, { borderColor: "var(--border)" }],
      300,
    );
  }
  panel.focus({ preventScroll: true });
  panel.scrollIntoView({ block: "nearest" });
}

export function Planner({
  today,
  items,
  children,
}: {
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
  if (!active) return children;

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
      : lists.current?.querySelector<HTMLElement>("[aria-current]");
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
    <div className="@container">
      <div className="grid gap-x-10 gap-y-9 @4xl:grid-cols-[minmax(0,1fr)_340px] @4xl:grid-rows-[auto_1fr]">
        <div ref={lists} className="flex min-w-0 flex-col gap-8">
          {upcoming.length ? (
            <section aria-labelledby="upcoming" className="@container/plan">
              <h2 id="upcoming" className="text-lg font-semibold">
                {t("upcoming")}
              </h2>
              <div className="relative mt-3">
                <div
                  aria-hidden="true"
                  className="absolute inset-0 hidden border-y font-data text-xs text-muted-foreground @lg/plan:block"
                >
                  <span className="absolute inset-y-0 left-0 z-10 pointer-events-none w-0.5 bg-action" />
                  <span className="absolute top-2 left-2 font-semibold text-accent-text">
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
                <ol className="relative flex flex-col gap-2 @lg/plan:gap-0 @lg/plan:pt-10 @lg/plan:pb-2 @lg/plan:pl-2">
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
            </section>
          ) : null}
          {(["pending", "past"] as const).map((section) => {
            const rows = of(section);
            return rows.length ? (
              <section key={section} aria-labelledby={section}>
                <h2 id={section} className="text-lg font-semibold">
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
        <div className="min-w-0 self-start @4xl:sticky @4xl:top-6 @4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-1">
          <article
            ref={detail}
            id={DETAIL_ID}
            tabIndex={-1}
            aria-labelledby="plazo-titulo"
            className={`scroll-my-24 rounded-lg border bg-surface p-5 [overflow-wrap:anywhere] sm:p-6 @4xl:scroll-my-6 ${focus}`}
          >
            {active.detail}
          </article>
          <button
            type="button"
            onClick={back}
            className={`mt-2 min-h-11 cursor-pointer rounded-sm text-sm font-medium text-accent-text underline underline-offset-4 ${day ? "" : "@4xl:not-focus:sr-only @4xl:not-focus:min-h-0"} ${focus}`}
          >
            <span aria-hidden="true">↑ </span>
            {day ? t("backToDay", { date: fullDay(day) }) : t("back")}
          </button>
        </div>
        {targets.length ? (
          <div ref={months} className="min-w-0">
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
