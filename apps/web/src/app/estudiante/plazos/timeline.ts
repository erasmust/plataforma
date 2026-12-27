const DAY = 86_400_000;
const monthName = new Intl.DateTimeFormat("es-ES", {
  month: "short",
  timeZone: "UTC",
});

/** Whole days between two ISO calendar days. */
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY);
}

type Span = { date: string | null; start: string | null; end: string | null };

/** Horizontal scale from today to the last upcoming date, in percentages. */
export function timeline(today: string, events: readonly Span[]) {
  const reach = events.flatMap((e) =>
    [e.date, e.end].flatMap((d) => (d ? [daysBetween(today, d)] : [])),
  );
  // Leave air after the last date, and never stretch a few days into months.
  const total = Math.max(30, Math.ceil(Math.max(0, ...reach) * 1.06));
  const at = (iso: string) =>
    Math.min(100, Math.max(0, (daysBetween(today, iso) / total) * 100));

  const ticks: { month: string; label: string; at: number }[] = [];
  const cursor = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  for (;;) {
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    const first = cursor.toISOString().slice(0, 10);
    if (daysBetween(today, first) > total) break;
    const name = monthName.format(cursor).replace(".", "");
    ticks.push({
      month: first.slice(0, 7),
      label: first.slice(5, 7) === "01" ? `${name} ${first.slice(0, 4)}` : name,
      at: at(first),
    });
  }
  const step = Math.ceil(ticks.length / 6);
  return {
    ticks: ticks.filter((_, index) => index % step === 0),
    place: (event: Span) => placement(event, at),
  };
}

/**
 * A solid bar needs both ends in the source. With only the closing, the row
 * shows the days left from today, fading in (`rest`), so it never suggests an
 * opening nobody published; with only the opening, the event is a point.
 */
function placement({ date, start, end }: Span, at: (iso: string) => number) {
  if (!date) return null;
  const rest = !start && end !== null;
  const from = rest ? 0 : at(start && end ? start : date);
  const to = at(end ?? date);
  const room = { inside: to - from, after: 100 - to, before: from };
  const side: keyof typeof room =
    room.inside >= 45 && !rest
      ? "inside"
      : room.after >= 45 || (!rest && room.after >= room.before)
        ? "after"
        : rest
          ? "inside"
          : "before";
  return { from, to, side, open: !end, rest };
}

/** Months worth drawing: the current one and those with a sourced date. */
export function calendarMonths(today: string, dates: readonly string[]) {
  const current = today.slice(0, 7);
  const months = [
    ...new Set([current, ...dates.map((d) => d.slice(0, 7))]),
  ].sort();
  return {
    past: months.filter((m) => m < current),
    ahead: months.filter((m) => m >= current),
  };
}

export type CalendarTarget = {
  date: string;
  id: string;
  label: string;
  opens: boolean;
};

/** An event without a checkable date never reaches the calendar. */
export function calendarTargets(
  events: readonly (Pick<Span, "date" | "end"> & {
    id: string;
    label: string;
  })[],
): CalendarTarget[] {
  return events.flatMap(({ id, label, date, end }) =>
    date
      ? [...new Set([date, end])].flatMap((day) =>
          day ? [{ date: day, id, label, opens: day !== end }] : [],
        )
      : [],
  );
}

export type DayMark = "closing" | "opening" | "past";

export function dayMark(
  date: string,
  items: readonly CalendarTarget[],
  today: string,
): DayMark {
  if (date < today) return "past";
  return items.every((item) => item.opens) ? "opening" : "closing";
}

/** Where a month is drawn: on every screen, only on wide ones or nowhere. */
export type Reach = "always" | "wide" | "never";

/** The legend explains the marks of the months on screen, and only those. */
export function legendReach(
  days: ReadonlyMap<string, readonly CalendarTarget[]>,
  today: string,
  reach: (month: string) => Reach,
) {
  const result: Record<DayMark, Reach> = {
    closing: "never",
    opening: "never",
    past: "never",
  };
  for (const [date, items] of days) {
    const mark = dayMark(date, items, today);
    const seen = reach(date.slice(0, 7));
    if (seen === "always" || (seen === "wide" && result[mark] === "never"))
      result[mark] = seen;
  }
  return result;
}
