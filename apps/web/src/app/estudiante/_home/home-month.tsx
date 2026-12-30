"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Icon } from "./icons";
import { monthDays, monthOf, shiftMonth } from "./month";
import { BLOCK_TITLE } from "./ui";

const monthName = new Intl.DateTimeFormat("es", {
  month: "long",
  timeZone: "UTC",
});
const dayName = new Intl.DateTimeFormat("es", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const WEEKDAYS = ["L", "M", "X", "J", "V", "S", "D"] as const;

/** Small month of the home: today and the sourced deadlines (M6-23). */
export function HomeMonth({
  today,
  marks,
}: {
  today: string;
  /** Deadlines with a date, named as in the list below. */
  marks: { date: string; label: string }[];
}) {
  const t = useTranslations("StudentHomeMonth");
  const first = monthOf(today);
  const [offset, setOffset] = useState(0);
  const shown = shiftMonth(first, offset);
  const { blanks, days } = monthDays(shown);
  const name = monthName.format(Date.UTC(shown.year, shown.month - 1, 1));
  const step =
    "flex size-11 items-center justify-center rounded-sm text-muted-foreground hover:bg-soft hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-disabled:opacity-35 md:pointer-fine:size-[30px]";
  return (
    // On phones the list of dates below says the same in less room.
    // With two columns it takes the first one: the rest goes beside it.
    <section
      aria-labelledby="mes"
      className="@max-[600px]/home:hidden beside-erasmo:row-span-2 @min-[600px]/home:@max-[820px]/home:row-span-2"
    >
      <div className="mb-2.5 flex items-center justify-between">
        <h2
          id="mes"
          aria-live="polite"
          className={`first-letter:uppercase ${BLOCK_TITLE}`}
        >
          {name} {shown.year}
        </h2>
        <span className="flex gap-0.5">
          <button
            type="button"
            className={step}
            aria-disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - 1))}
          >
            <Icon name="back" />
            <span className="sr-only">{t("previous")}</span>
          </button>
          <button
            type="button"
            className={step}
            onClick={() => setOffset(offset + 1)}
          >
            <Icon name="arrow" />
            <span className="sr-only">{t("next")}</span>
          </button>
        </span>
      </div>
      <div
        aria-hidden="true"
        className="grid h-[26px] grid-cols-7 place-items-center text-xs text-muted-foreground"
      >
        {WEEKDAYS.map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>
      <ol className="grid grid-cols-7 place-items-center gap-y-0.5 pt-0.5 font-data text-xs">
        {days.map((date, index) => {
          const labels = marks
            .filter((mark) => mark.date === date)
            .map((mark) => mark.label);
          const tone =
            date === today
              ? `bg-sun font-semibold text-on-sun ${labels.length > 0 ? "ring-2 ring-accent-text ring-offset-2 ring-offset-surface" : ""}`
              : labels.length > 0
                ? "bg-accent-text font-semibold text-on-action"
                : date < today
                  ? "text-muted-foreground"
                  : "text-foreground";
          return (
            <li
              key={date}
              style={index === 0 ? { gridColumnStart: blanks + 1 } : undefined}
              aria-current={date === today ? "date" : undefined}
              title={labels.join(" · ") || undefined}
              className="flex h-8 w-full items-center justify-center"
            >
              <time
                dateTime={date}
                className={`flex size-[30px] items-center justify-center rounded-full ${tone}`}
              >
                {index + 1}
              </time>
              {labels.length > 0 ? (
                <span className="sr-only">
                  {t("mark", {
                    date: dayName.format(Date.parse(`${date}T00:00:00Z`)),
                    labels: labels.join(", "),
                  })}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
