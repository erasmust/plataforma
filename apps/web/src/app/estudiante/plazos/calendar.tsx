"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { monthGrid } from "./agenda";
import { calendarMonths } from "./timeline";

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
/** Months drawn before asking for the rest. */
const PHONE = 2;
const WIDE = 4;

export type CalendarTarget = {
  date: string;
  id: string;
  opens: boolean;
};

const mark = {
  closing: "bg-action text-on-action hover:bg-action-hover",
  opening: "border-2 border-action text-accent-text hover:bg-accent-soft",
  past: "border border-border-strong text-muted-foreground hover:bg-stone",
};

function Month({
  month,
  today,
  targets,
  selected,
  onSelect,
}: {
  month: string;
  today: string;
  targets: ReadonlyMap<string, CalendarTarget[]>;
  selected: string;
  onSelect: (id: string) => void;
}) {
  const t = useTranslations("StudentDeadlines");
  const weekdays = t("weekdays").split(" ");
  const heading = `mes-${month}`;
  return (
    <>
      <h3
        id={heading}
        className="text-base font-semibold tracking-tight first-letter:uppercase"
      >
        {title.format(new Date(`${month}-01T00:00:00Z`))}
      </h3>
      <table
        aria-labelledby={heading}
        className="mt-2 w-full table-fixed text-center font-data text-sm"
      >
        <thead>
          <tr>
            {weekdays.map((day) => (
              <th
                key={day}
                scope="col"
                className="h-8 text-xs font-normal text-muted-foreground"
              >
                {day}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthGrid(month).map((week) => (
            <tr key={week.join("")}>
              {week.map((date, i) => {
                if (!date) return <td key={weekdays[i]} />;
                const items = targets.get(date);
                const day = Number(date.slice(-2));
                const now = date === today;
                const shape =
                  "mx-auto grid h-11 w-full max-w-11 place-items-center rounded-full sm:h-8 sm:max-w-8";
                if (!items)
                  return (
                    <td key={date}>
                      <span
                        aria-current={now ? "date" : undefined}
                        className={`${shape} ${now ? "bg-tint font-bold" : date < today ? "text-muted-foreground" : ""}`}
                      >
                        {day}
                      </span>
                    </td>
                  );
                const current = items.some((item) => item.id === selected);
                const kind =
                  date < today
                    ? "past"
                    : items.every((item) => item.opens)
                      ? "opening"
                      : "closing";
                return (
                  <td key={date}>
                    <button
                      type="button"
                      aria-controls="plazo-detalle"
                      aria-pressed={current}
                      aria-current={now ? "date" : undefined}
                      aria-label={t("calendarLink", {
                        date: full.format(new Date(date)),
                      })}
                      onClick={() => {
                        // Several steps can share a day: each press moves on.
                        const index = items.findIndex((i) => i.id === selected);
                        const next = items[(index + 1) % items.length];
                        if (next) onSelect(next.id);
                      }}
                      className={`${shape} cursor-pointer font-bold ${mark[kind]} ${current ? "ring-2 ring-accent-text ring-offset-2 ring-offset-background" : ""} ${focus}`}
                    >
                      {day}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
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
  onSelect: (id: string) => void;
}) {
  const t = useTranslations("StudentDeadlines");
  const [all, setAll] = useState(false);
  const { past, ahead } = calendarMonths(
    today,
    targets.map((item) => item.date),
  );
  const byDate = new Map<string, CalendarTarget[]>();
  for (const item of targets)
    byDate.set(item.date, [...(byDate.get(item.date) ?? []), item]);
  const visibility = (index: number) =>
    all || index < PHONE ? "" : index < WIDE ? "max-sm:hidden" : "hidden";
  const months = [
    ...past.map((month) => ({ month, className: all ? "" : "hidden" })),
    ...ahead.map((month, i) => ({ month, className: visibility(i) })),
  ];
  const more = past.length > 0 || ahead.length > WIDE;
  const legend = [
    { key: "monthToday", show: true, className: "bg-tint" },
    {
      key: "closing",
      show: targets.some((i) => !i.opens && i.date >= today),
      className: "bg-action",
    },
    {
      key: "opening",
      show: targets.some((i) => i.opens && i.date >= today),
      className: "border-2 border-action",
    },
    {
      key: "ended",
      show: all && past.length > 0,
      className: "border border-border-strong",
    },
  ] as const;
  return (
    <section aria-labelledby="calendario" className="@container min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id="calendario" className="text-lg font-semibold">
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
      <div className="mt-4 grid gap-x-8 gap-y-7 @lg:grid-cols-2 @3xl:grid-cols-3">
        {months.map(({ month, className }) => (
          <div key={month} className={`min-w-0 ${className}`}>
            <Month
              month={month}
              today={today}
              targets={byDate}
              selected={selected}
              onSelect={onSelect}
            />
          </div>
        ))}
      </div>
      <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
        {legend.map(({ key, show, className }) =>
          show ? (
            <li key={key} className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={`size-3.5 rounded-full ${className}`}
              />
              {t(key)}
            </li>
          ) : null,
        )}
      </ul>
    </section>
  );
}
