import type { useTranslations } from "next-intl";
import type { AgendaEvent } from "./agenda";
import { daysBetween } from "./timeline";

export type Copy = ReturnType<typeof useTranslations<"StudentDeadlines">>;

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("es-ES", {
    ...options,
    timeZone: "UTC",
  });
  return (iso: string) => formatter.format(new Date(iso));
};
export const fullDay = format({ dateStyle: "long" });
export const weekday = format({ weekday: "long" });
const longDay = format({ day: "numeric", month: "long" });
const shortDay = format({ day: "numeric", month: "short" });
const shortDayYear = format({
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** Around New Year the month is enough; further away the year is needed. */
const far = (iso: string, today: string) =>
  Math.abs(daysBetween(today, iso)) > 300;
export const dayMonth = (iso: string, today: string) =>
  far(iso, today) ? fullDay(iso) : longDay(iso);
const short = (iso: string, today: string) =>
  far(iso, today) ? shortDayYear(iso) : shortDay(iso);

export function eventLabel(t: Copy, e: AgendaEvent) {
  return e.application ? t("application") : e.label;
}

export const isOpening = (e: AgendaEvent) =>
  e.date !== null && e.date === e.start && e.date !== e.end;

export function interval(
  t: Copy,
  start: string | null,
  end: string | null,
  today: string,
) {
  if (start && end && start !== end)
    return t("range", { start: fullDay(start), end: fullDay(end) });
  if (end) return t(end < today ? "closed" : "closes", { date: fullDay(end) });
  if (start)
    return t(start < today ? "from" : "opens", { date: fullDay(start) });
  return t("unknownDate");
}

export function timing(t: Copy, e: AgendaEvent, today: string) {
  if (e.conflict) return t("conflict");
  if (!e.date) return t(e.start ? "noClosing" : "unknownDate");
  const days = daysBetween(today, e.date);
  if (days < 0) return t("ended");
  if (!days) return t(isOpening(e) ? "startToday" : "endToday");
  return t(isOpening(e) ? "startSoon" : "endSoon", { days });
}

/** Short date of a row: the day, both ends if it has not opened, or the gap. */
export function when(t: Copy, e: AgendaEvent, today: string) {
  if (!e.date) return timing(t, e, today);
  const date = short(e.date, today);
  if (!isOpening(e)) return date;
  return e.end ? `${date} – ${short(e.end, today)}` : t("opensShort", { date });
}

/** Title of the page: the next checked date and the days left. */
export function headline(t: Copy, e: AgendaEvent, today: string) {
  return t(isOpening(e) ? "headlineOpening" : "headlineClosing", {
    label: eventLabel(t, e),
    days: daysBetween(today, e.date ?? today),
  });
}
