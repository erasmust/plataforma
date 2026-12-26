/** Calendar dates of the home: plain days (UTC), never shifted by time zone. */

const shortDate = new Intl.DateTimeFormat("es", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const shortMonth = new Intl.DateTimeFormat("es", {
  month: "short",
  timeZone: "UTC",
});

function dayTime(iso: string): number {
  return Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
}

/** «12 feb 2027»; anything that is not a date is shown as stored. */
export function formatShortDate(iso: string): string {
  const time = dayTime(iso);
  return Number.isNaN(time) ? iso : shortDate.format(time).replace(".", "");
}

/** Day and month for a calendar tile; null when it is not a date. */
export function tileDate(iso: string): { day: string; month: string } | null {
  const time = dayTime(iso);
  if (Number.isNaN(time)) return null;
  return {
    day: String(new Date(time).getUTCDate()),
    month: shortMonth.format(time).replace(".", ""),
  };
}
