import { describe, expect, it } from "vitest";
import { monthDays, monthOf, shiftMonth } from "./month";

describe("small calendar of the home", () => {
  it("starts the week on Monday", () => {
    // 1 December 2026 is a Tuesday, 1 February 2027 a Monday.
    expect(monthDays({ year: 2026, month: 12 }).blanks).toBe(1);
    expect(monthDays({ year: 2027, month: 2 }).blanks).toBe(0);
    // 1 August 2027 is a Sunday: the last column.
    expect(monthDays({ year: 2027, month: 8 }).blanks).toBe(6);
  });

  it("lists every day, also in a leap February", () => {
    const { days } = monthDays({ year: 2028, month: 2 });
    expect(days).toHaveLength(29);
    expect(days[0]).toBe("2028-02-01");
    expect(days.at(-1)).toBe("2028-02-29");
  });

  it("crosses the year in both directions", () => {
    const december = monthOf("2026-12-26");
    expect(shiftMonth(december, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth({ year: 2027, month: 1 }, -1)).toEqual(december);
    expect(shiftMonth(december, 13)).toEqual({ year: 2028, month: 1 });
  });
});
