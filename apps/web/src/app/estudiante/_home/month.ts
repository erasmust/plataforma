/** Days of a month for the small calendar of the home. Plain days, UTC. */

export type Month = { year: number; month: number };

export function monthOf(iso: string): Month {
  return { year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)) };
}

export function shiftMonth({ year, month }: Month, by: number): Month {
  const index = year * 12 + (month - 1) + by;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** ISO days of the month, and the empty cells before the first Monday. */
export function monthDays({ year, month }: Month): {
  blanks: number;
  days: string[];
} {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prefix = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
  return {
    blanks: (first.getUTCDay() + 6) % 7,
    days: Array.from(
      { length: count },
      (_, i) => `${prefix}-${String(i + 1).padStart(2, "0")}`,
    ),
  };
}
