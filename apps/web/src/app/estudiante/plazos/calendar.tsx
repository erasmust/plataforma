"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { monthGrid } from "./agenda";
import {
  type CalendarTarget,
  calendarMonths,
  type DayMark,
  dayMark,
  legendReach,
  type Reach,
} from "./timeline";
import { fullDay } from "./wording";

const title = new Intl.DateTimeFormat("es-ES", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const full = new Intl.DateTimeFormat("es-ES", {
  dateStyle: "full",
  timeZone: "UTC",
});
const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
export const DETAIL_ID = "plazo-detalle";
/** Months drawn before asking for the rest. */
const PHONE = 2;
const WIDE = 4;
const reachClass: Record<Reach, string> = {
  always: "",
  wide: "max-sm:hidden",
  never: "hidden",
};

const mark: Record<DayMark, string> = {
  closing: "bg-action text-on-action group-hover/day:bg-action-hover",
  opening:
    "border-2 border-action text-accent-text group-hover/day:bg-accent-soft",
  past: "border border-border-strong text-muted-foreground group-hover/day:bg-stone",
};
/** Below the day, clear of the mark of a step and of its selection ring. */
const todayMark = "h-[3px] w-5 rounded-full bg-coral";

function Month({
  month,
  today,
  targets,
  selected,
  onSelect,
  open,
  onOpen,
}: {
  month: string;
  today: string;
  targets: ReadonlyMap<string, CalendarTarget[]>;
  selected: string;
  onSelect: (id: string, date: string) => void;
  /** The day whose steps are listed, when several share it. */
  open: string | null;
  onOpen: (date: string | null) => void;
}) {
  const t = useTranslations("StudentDeadlines");
  const choices = useRef<HTMLFieldSetElement>(null);
  const days = useRef<HTMLTableSectionElement>(null);
  const shared = open?.startsWith(month) ? targets.get(open) : undefined;
  function press(date: string, items: readonly CalendarTarget[]) {
    const [only, another] = items;
    if (only && !another) {
      onOpen(null);
      onSelect(only.id, date);
      return;
    }
    onOpen(open === date ? null : date);
    if (open !== date) requestAnimationFrame(() => choices.current?.focus());
  }
  const weekdays = t("weekdays").split(" ");
  const heading = `mes-${month}`;
  return (
    <>
      <h3
        id={heading}
        className="text-[15px] font-semibold tracking-tight first-letter:uppercase"
      >
        {title.format(new Date(`${month}-01T00:00:00Z`))}
      </h3>
      <table
        aria-labelledby={heading}
        className="mt-2 w-full max-[340px]:-mx-2.5 max-[340px]:w-[calc(100%+1.25rem)] table-fixed text-center text-[13px]"
      >
        <thead>
          <tr>
            {weekdays.map((day) => (
              <th
                key={day}
                scope="col"
                className="h-7 text-xs font-normal text-muted-foreground"
              >
                {day}
              </th>
            ))}
          </tr>
        </thead>
        <tbody ref={days}>
          {monthGrid(month).map((week) => (
            <tr key={week.join("")} className="align-top">
              {week.map((date, i) => {
                if (!date) return <td key={weekdays[i]} />;
                const items = targets.get(date);
                const day = Number(date.slice(-2));
                const now = date === today;
                const shape =
                  "mx-auto grid h-11 w-full max-w-11 place-items-center rounded-full sm:pointer-fine:h-[30px] sm:pointer-fine:max-w-[30px]";
                // A column can be narrower than the target is tall: the target
                // keeps its height and the circle inside is always round.
                const circle =
                  "relative grid aspect-square w-full place-items-center rounded-full";
                const cell = `relative mx-auto max-w-11 sm:pointer-fine:max-w-9 ${now ? "pb-2.5" : ""}`;
                const bar = now ? (
                  <span
                    aria-hidden="true"
                    data-today-mark
                    className={`absolute bottom-0 left-1/2 -translate-x-1/2 ${todayMark}`}
                  />
                ) : null;
                if (!items)
                  return (
                    <td key={date}>
                      <div className={cell}>
                        <span
                          aria-current={now ? "date" : undefined}
                          className={`${shape} ${now ? "font-bold" : date < today ? "text-muted-foreground" : ""}`}
                        >
                          {day}
                        </span>
                        {bar}
                      </div>
                    </td>
                  );
                const current = items.some((item) => item.id === selected);
                const several = items.length > 1;
                return (
                  <td key={date}>
                    <div className={cell}>
                      <button
                        type="button"
                        data-day={date}
                        aria-controls={several ? `dia-${month}` : DETAIL_ID}
                        aria-expanded={several ? open === date : undefined}
                        aria-pressed={several ? undefined : current}
                        aria-current={now ? "date" : undefined}
                        aria-label={t("calendarLink", {
                          count: items.length,
                          date: full.format(new Date(date)),
                        })}
                        onClick={() => press(date, items)}
                        className={`group/day cursor-pointer font-bold ${shape} ${focus}`}
                      >
                        <span
                          data-day-mark=""
                          className={`${circle} ${mark[dayMark(date, items, today)]} ${current ? "outline-2 outline-offset-2 outline-accent-text group-focus-visible/day:outline-none" : ""}`}
                        >
                          {day}
                        </span>
                      </button>
                      {bar}
                      {/* The name of the button already says how many: outside
                          it, over the corner of its circle. */}
                      {several ? (
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute inset-x-0 top-0 ${shape}`}
                        >
                          <span className={circle}>
                            <span className="absolute -top-2.5 -right-2.5 grid size-5 place-items-center rounded-full border border-border-strong bg-surface text-xs font-bold text-foreground">
                              {items.length}
                            </span>
                          </span>
                        </span>
                      ) : null}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {open && shared ? (
        <fieldset
          ref={choices}
          id={`dia-${month}`}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            onOpen(null);
            days.current
              ?.querySelector<HTMLElement>(`[data-day="${open}"]`)
              ?.focus();
          }}
          className={`mt-3 min-w-0 scroll-my-24 rounded-md border bg-surface px-1 pb-1 ${focus}`}
        >
          <legend className="ml-2 px-1 text-sm font-semibold">
            {t("sameDay", { count: shared.length, date: fullDay(open) })}
          </legend>
          <ul className="divide-y">
            {shared.map((item) => (
              <li key={item.id} className="py-0.5">
                <button
                  type="button"
                  aria-controls={DETAIL_ID}
                  aria-current={item.id === selected ? "true" : undefined}
                  onClick={() => onSelect(item.id, open)}
                  className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-sm px-3 py-1.5 text-left hover:bg-accent-soft aria-current:bg-accent-soft ${focus}`}
                >
                  <span className="min-w-0 leading-snug font-semibold [overflow-wrap:anywhere]">
                    {item.label}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {t(item.opens ? "opening" : "closing")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}
    </>
  );
}

export function Calendar({
  today,
  targets,
  selected,
  onSelect,
}: {
  today: string;
  targets: readonly CalendarTarget[];
  selected: string;
  /** Keeps the day, to be able to come back to it from the detail. */
  onSelect: (id: string, date: string) => void;
}) {
  const t = useTranslations("StudentDeadlines");
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const { past, ahead } = calendarMonths(
    today,
    targets.map((item) => item.date),
  );
  const byDate = new Map<string, CalendarTarget[]>();
  for (const item of targets)
    byDate.set(item.date, [...(byDate.get(item.date) ?? []), item]);
  const months = [...past, ...ahead];
  const reach = (month: string): Reach => {
    if (all) return "always";
    const index = ahead.indexOf(month);
    if (index < 0 || index >= WIDE) return "never";
    return index < PHONE ? "always" : "wide";
  };
  const more = past.length > 0 || ahead.length > WIDE;
  const seen = legendReach(byDate, today, reach);
  const legend = [
    { key: "monthToday", reach: "always", className: todayMark },
    {
      key: "closing",
      reach: seen.closing,
      className: "size-3.5 rounded-full bg-action",
    },
    {
      key: "opening",
      reach: seen.opening,
      className: "size-3.5 rounded-full border-2 border-action",
    },
    {
      key: "ended",
      reach: seen.past,
      className: "size-3.5 rounded-full border border-border-strong",
    },
  ] as const;
  return (
    <section aria-labelledby="calendario" className="@container min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id="calendario" className="text-base font-semibold">
          {t("month")}
        </h2>
        {more || ahead.length > PHONE ? (
          <button
            type="button"
            aria-expanded={all}
            onClick={() => setAll(!all)}
            className={`min-h-11 cursor-pointer rounded-sm text-sm font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover ${more ? "" : "sm:hidden"} ${focus}`}
          >
            {t(all ? "fewerMonths" : "allMonths")}
          </button>
        ) : null}
      </div>
      <div className="mt-4 grid gap-x-6 gap-y-7 @md:grid-cols-2 @xl:grid-cols-3 @3xl:grid-cols-4">
        {months.map((month) => (
          <div key={month} className={`min-w-0 ${reachClass[reach(month)]}`}>
            <Month
              month={month}
              today={today}
              targets={byDate}
              selected={selected}
              onSelect={onSelect}
              open={open}
              onOpen={setOpen}
            />
          </div>
        ))}
      </div>
      <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
        {legend.map(({ key, reach, className }) =>
          reach === "never" ? null : (
            <li
              key={key}
              className={`flex items-center gap-2 ${reachClass[reach]}`}
            >
              <span aria-hidden="true" className={className} />
              {t(key)}
            </li>
          ),
        )}
      </ul>
    </section>
  );
}
