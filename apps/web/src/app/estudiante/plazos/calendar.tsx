"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { monthGrid } from "./agenda";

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

export type CalendarTarget = {
  date: string;
  id: string;
  label: string;
  opens: boolean;
};

export function Calendar({
  today,
  targets,
  initial,
}: {
  today: string;
  targets: CalendarTarget[];
  initial: string;
}) {
  const t = useTranslations("StudentDeadlines");
  const months = [
    ...new Set(targets.map(({ date }) => date.slice(0, 7))),
  ].sort();
  const [selected, setSelected] = useState(initial);
  const month = months.includes(selected) ? selected : initial;
  const index = months.indexOf(month);
  const items = targets
    .filter((item) => item.date.startsWith(month))
    .sort((a, b) => a.date.localeCompare(b.date));
  const links = new Map<string, string>();
  for (const item of items) {
    if (!links.has(item.date)) links.set(item.date, item.id);
  }
  const weekdays = t("weekdays").split(" ");
  function turn(direction: -1 | 1) {
    const next = months[index + direction];
    return (
      <button
        type="button"
        aria-label={t(direction === -1 ? "previous" : "next")}
        disabled={!next}
        onClick={() => next && setSelected(next)}
        className={`grid size-9 place-items-center rounded-full border text-ink-2 enabled:cursor-pointer enabled:hover:bg-stone disabled:opacity-40 ${focus}`}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden="true"
        >
          <path d={direction === 1 ? "m6 3 5 5-5 5" : "m10 3-5 5 5 5"} />
        </svg>
      </button>
    );
  }
  return (
    <section
      aria-label={t("month")}
      id="calendario"
      tabIndex={-1}
      className="scroll-mt-24 rounded-[18px] border bg-surface px-4 py-5 focus-visible:outline-ring sm:px-5"
    >
      <div className="flex items-center justify-between gap-1">
        <h2
          id="mes"
          aria-live="polite"
          className="font-serif text-[22px] font-semibold tracking-tight first-letter:uppercase"
        >
          {title.format(new Date(`${month}-01T00:00:00Z`))}
        </h2>
        {months.length > 1 ? (
          <div className="flex shrink-0 gap-1">
            {turn(-1)}
            {turn(1)}
          </div>
        ) : null}
      </div>
      <table
        aria-labelledby="mes"
        className="my-3 w-full table-fixed text-center text-sm"
      >
        <thead>
          <tr>
            {weekdays.map((day) => (
              <th
                key={day}
                scope="col"
                className="h-8 text-xs font-medium text-muted-foreground"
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
                const id = links.get(date);
                const day = Number(date.slice(-2));
                const active = date === today;
                const style = `mx-auto grid aspect-square w-full max-w-9 place-items-center rounded-full font-mono ${active ? "outline-2 outline-offset-1 outline-gold-text" : ""}`;
                return (
                  <td className="py-1" key={date}>
                    {id ? (
                      <a
                        href={`#${id}`}
                        aria-current={active ? "date" : undefined}
                        aria-label={t("calendarLink", {
                          date: full.format(new Date(date)),
                        })}
                        className={`${style} font-semibold ring-1 ring-accent-text ${date < today ? "text-accent-text hover:bg-stone" : "bg-burgundy text-on-burgundy hover:bg-burgundy-hover"} ${focus}`}
                      >
                        {day}
                      </a>
                    ) : (
                      <span
                        aria-current={active ? "date" : undefined}
                        className={style}
                      >
                        {day}
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap gap-x-4 gap-y-2 border-t pt-4 text-xs text-ink-2">
        {today.startsWith(month) ? (
          <span className="flex items-center gap-2">
            <span className="size-3 rounded-full border-2 border-gold-text" />
            {t("monthToday")}
          </span>
        ) : null}
        {items.some((item) => item.date >= today) ? (
          <span className="flex items-center gap-2">
            <span className="size-3 rounded-full border border-accent-text bg-burgundy" />
            {t("marked")}
          </span>
        ) : null}
        {items.some((item) => item.date < today) ? (
          <span className="flex items-center gap-2">
            <span className="size-3 rounded-full border border-accent-text" />
            {t("ended")}
          </span>
        ) : null}
      </div>
      <ul className="mt-4 divide-y">
        {items.map(({ date, id, label, opens }) => (
          <li key={date + id}>
            <a
              href={`#${id}`}
              className={`group flex items-baseline gap-3 rounded-sm py-2.5 text-sm hover:text-accent-text ${focus}`}
            >
              <time
                dateTime={date}
                className="font-mono font-medium text-accent-text"
              >
                {date.slice(-2)}
              </time>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere] group-hover:underline">
                {label}
              </span>
              <span className="text-xs text-muted-foreground">
                {t(opens ? "opening" : "closing")}
              </span>
            </a>
          </li>
        ))}
      </ul>
      <a
        className={`mt-3 inline-block rounded-sm text-sm text-accent-text underline underline-offset-4 xl:hidden ${focus}`}
        href="#agenda"
      >
        {t("back")}
      </a>
    </section>
  );
}
