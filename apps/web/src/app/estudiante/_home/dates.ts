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

/** NaN for impossible days too: `Date.parse` turns 29 Feb 2027 into 1 Mar. */
function dayTime(iso: string): number {
  const day = iso.slice(0, 10);
  const time = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(day)
    ? time
    : Number.NaN;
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
