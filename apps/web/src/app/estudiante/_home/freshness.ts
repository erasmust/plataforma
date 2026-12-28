import { calendarDaysBetween, madridDate } from "../../../lib/madrid-date";

/**
 * How old the analysis in view is (M6-04 polish): «Analizado hace 2 horas».
 * The unit and value are chosen here; the words come from
 * Intl.RelativeTimeFormat in Spanish, so nothing is hand-written per unit.
 */

export type Age =
  | { kind: "ahora" }
  | { kind: "relativa"; value: number; unit: Intl.RelativeTimeFormatUnit };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Whole months between two calendar dates. */
function monthsBetween(from: string, to: string): number {
  const [fromYear = 0, fromMonth = 0, fromDay = 0] = from
    .split("-")
    .map(Number);
  const [toYear = 0, toMonth = 0, toDay = 0] = to.split("-").map(Number);
  const months = (toYear - fromYear) * 12 + toMonth - fromMonth;
  return toDay < fromDay ? months - 1 : months;
}

export function ageOf(iso: string, now: Date): Age | null {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  // A clock a little ahead of the database still reads «ahora mismo».
  const elapsed = Math.max(0, now.getTime() - at);
  if (elapsed < MINUTE) return { kind: "ahora" };
  if (elapsed < HOUR)
    return {
      kind: "relativa",
      value: -Math.floor(elapsed / MINUTE),
      unit: "minute",
    };
  // From a day on, dates of the calendar in Madrid: «ayer» is always the day
  // before, whatever the time.
  const from = madridDate(new Date(at));
  const to = madridDate(now);
  const days = calendarDaysBetween(from, to);
  if (elapsed < DAY || days < 1)
    return {
      kind: "relativa",
      value: -Math.floor(elapsed / HOUR),
      unit: "hour",
    };
  const months = monthsBetween(from, to);
  if (days < 30 || months < 1)
    return { kind: "relativa", value: -days, unit: "day" };
  if (months < 12) return { kind: "relativa", value: -months, unit: "month" };
  return { kind: "relativa", value: -Math.floor(months / 12), unit: "year" };
}

const relative = new Intl.RelativeTimeFormat("es", { numeric: "auto" });

/** «hace 2 horas», «ayer», «hace 3 días»; null when there is no date. */
export function formatAge(age: Age | null): string | null {
  if (!age) return null;
  return age.kind === "ahora" ? null : relative.format(age.value, age.unit);
}
