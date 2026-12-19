import { describe, expect, it } from "vitest";
import { madridDate } from "./madrid-date";

describe("madridDate", () => {
  it("switches day at Madrid midnight in winter (CET, UTC+1)", () => {
    expect(madridDate(new Date("2026-01-15T22:59:59Z"))).toBe("2026-01-15");
    expect(madridDate(new Date("2026-01-15T23:00:00Z"))).toBe("2026-01-16");
  });

  it("switches day at Madrid midnight in summer (CEST, UTC+2)", () => {
    expect(madridDate(new Date("2026-07-15T21:59:59Z"))).toBe("2026-07-15");
    expect(madridDate(new Date("2026-07-15T22:00:00Z"))).toBe("2026-07-16");
  });

  it("rolls over the year at Madrid midnight on New Year Eve", () => {
    expect(madridDate(new Date("2026-12-31T22:59:59Z"))).toBe("2026-12-31");
    expect(madridDate(new Date("2026-12-31T23:00:00Z"))).toBe("2027-01-01");
  });

  it("handles DST transitions and leap day in Europe/Madrid", () => {
    // Spring forward (2026-03-29): midnight switches at 23:00Z (CET -> CEST happens at 01:00Z).
    expect(madridDate(new Date("2026-03-28T22:59:59Z"))).toBe("2026-03-28");
    expect(madridDate(new Date("2026-03-28T23:00:00Z"))).toBe("2026-03-29");
    expect(madridDate(new Date("2026-03-29T21:59:59Z"))).toBe("2026-03-29");
    expect(madridDate(new Date("2026-03-29T22:00:00Z"))).toBe("2026-03-30");

    // Autumn back (2026-10-25): midnight switches at 22:00Z into Oct 25, then 23:00Z into Oct 26.
    expect(madridDate(new Date("2026-10-24T21:59:59Z"))).toBe("2026-10-24");
    expect(madridDate(new Date("2026-10-24T22:00:00Z"))).toBe("2026-10-25");
    expect(madridDate(new Date("2026-10-25T22:59:59Z"))).toBe("2026-10-25");
    expect(madridDate(new Date("2026-10-25T23:00:00Z"))).toBe("2026-10-26");

    // Leap day (2028-02-29).
    expect(madridDate(new Date("2028-02-28T23:00:00Z"))).toBe("2028-02-29");
    expect(madridDate(new Date("2028-02-29T23:00:00Z"))).toBe("2028-03-01");
  });
});
