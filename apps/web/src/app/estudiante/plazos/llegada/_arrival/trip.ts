import type { KeyDesk } from "./arrival-data";

/**
 * Dates of the student's own journey. It runs in the browser only: the day and
 * time of arrival never reach the server.
 */
const DAY = 86_400_000;

/** From this hour the dawn belongs to a new day; before it, to last night. */
const DAWN = "06:00";

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY)
    .toISOString()
    .slice(0, 10);
}

/** Same day of a later month, or its last day when that one is shorter. */
export function addMonths(day: string, months: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  const wanted = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const last = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  date.setUTCDate(Math.min(wanted, last));
  return date.toISOString().slice(0, 10);
}

export function isDay(value: string): boolean {
  const time = Date.parse(`${value}T00:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(time) &&
    new Date(time).toISOString().slice(0, 10) === value
  );
}

export type Trip = { day: string; time: string | null; housing: string };

/**
 * Nights to sleep somewhere before the room is yours, each named by the day it
 * begins. Landing at two in the morning also needs the night already running.
 */
export function nightsWithoutHousing({ day, time, housing }: Trip): string[] {
  if (!isDay(day) || !isDay(housing)) return [];
  const nights: string[] = [];
  const first = time && time < DAWN ? addDays(day, -1) : day;
  // More than two months is a mistyped year, not a gap to list night by night.
  for (let night = first; night < housing; night = addDays(night, 1)) {
    if (nights.length > 60) return nights;
    nights.push(night);
  }
  return nights;
}

/** When keys are given that day, as published; null where nobody says it. */
export function deskHours(
  desk: KeyDesk | null,
  day: string,
): { open: string; close: string } | "closed" | null {
  if (!desk) return null;
  const special = desk.except.find((e) => e.from <= day && day <= e.to);
  if (special) return "closed" in special ? "closed" : special;
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
  return desk.hours.find((h) => h.days.includes(weekday)) ?? "closed";
}

type Opening = { open: string; close: string };
export type TripWarning =
  | { kind: "housingAfterActivity" | "arrivalAfterActivity" }
  /** Whether keys are given at that time, or that nobody has published it. */
  | { kind: "keysClosed" | "keysUnknown" }
  | ({ kind: "keysOutside" | "keysHours" } & Opening);

/** What to look at besides the nights; never says that a plan is fine. */
export function tripWarnings(
  { day, time, housing }: Trip,
  activity: string | null,
  /** Opening hours of the desk on a day; null when they are not known. */
  hoursOn: (day: string) => Opening | "closed" | null,
): TripWarning[] {
  if (!isDay(day)) return [];
  const warnings: TripWarning[] = [];
  if (activity && day > activity)
    warnings.push({ kind: "arrivalAfterActivity" });
  if (!isDay(housing)) return warnings;
  if (activity && housing > activity)
    warnings.push({ kind: "housingAfterActivity" });
  // The key is collected on arrival only if the room is already yours.
  if (day >= housing && time) {
    const hours = hoursOn(day);
    warnings.push(
      hours === null
        ? { kind: "keysUnknown" }
        : hours === "closed"
          ? { kind: "keysClosed" }
          : {
              kind:
                time < hours.open || time >= hours.close
                  ? "keysOutside"
                  : "keysHours",
              open: hours.open,
              close: hours.close,
            },
    );
  }
  return warnings;
}

export const dueDay = (
  arrival: string,
  due: { days: number } | { months: number },
) =>
  "days" in due ? addDays(arrival, due.days) : addMonths(arrival, due.months);
