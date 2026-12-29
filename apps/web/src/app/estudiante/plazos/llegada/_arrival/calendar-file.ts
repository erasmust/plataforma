/** All-day events in the iCalendar format (RFC 5545) that every calendar reads. */
export type CalendarEvent = {
  id: string;
  /** First and last day, both included. */
  from: string;
  to?: string;
  title: string;
  description: string;
  url?: string;
};

const escapeText = (text: string) =>
  text
    .replace(/\\/g, "\\\\")
    .replace(/([,;])/g, "\\$1")
    .replace(/\r?\n/g, "\\n");

/** Lines hold 75 bytes at most; the rest goes below, after a space. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  let out = "";
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > 75) {
      out += "\r\n ";
      size = 1;
    }
    out += char;
    size += bytes;
  }
  return out;
}

const compact = (day: string) => day.replaceAll("-", "");

function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
}

export function calendarFile(
  events: readonly CalendarEvent[],
  now: Date,
): string {
  // An event that is imported again replaces the one with its UID if it is newer.
  const sequence = Math.floor(now.getTime() / 60_000);
  const stamp = `${now.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Erasmust//Tu llegada//ES",
    "CALSCALE:GREGORIAN",
    ...events.flatMap((e) => [
      "BEGIN:VEVENT",
      `UID:${e.id}@erasmust`,
      `DTSTAMP:${stamp}`,
      `SEQUENCE:${sequence}`,
      `DTSTART;VALUE=DATE:${compact(e.from)}`,
      // The end of an all-day event is the day after its last one.
      `DTEND;VALUE=DATE:${compact(nextDay(e.to ?? e.from))}`,
      `SUMMARY:${escapeText(e.title)}`,
      `DESCRIPTION:${escapeText(e.description)}`,
      ...(e.url ? [`URL:${e.url}`] : []),
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ]
    .map(fold)
    .join("\r\n")
    .concat("\r\n");
}
