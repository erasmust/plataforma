import { describe, expect, it } from "vitest";
import { calendarMonths, daysBetween, timeline } from "./timeline";

const today = "2026-12-20";
const span = (
  date: string | null,
  start: string | null = null,
  end: string | null = date,
) => ({ date, start, end });

describe("M6-22 · timeline", () => {
  it("counts calendar days across a year and a clock change", () => {
    expect(daysBetween(today, "2027-01-03")).toBe(14);
    expect(daysBetween("2027-03-27", "2027-03-29")).toBe(2);
  });
  it("draws a point when the source gives a single date", () => {
    const closing = span("2027-01-10");
    const opening = span("2027-01-10", "2027-01-10", null);
    const { place } = timeline(today, [closing, opening]);
    const point = place(closing);
    expect(point).toMatchObject({ open: false });
    expect(point?.from).toBe(point?.to);
    expect(place(opening)).toMatchObject({
      open: true,
      from: point?.from,
      to: point?.to,
    });
    expect(place(span(null))).toBeNull();
  });
  it("starts an already open window today and keeps every date on the scale", () => {
    const running = span("2027-03-01", "2026-12-01", "2027-03-01");
    const last = span("2027-04-01");
    const { place, ticks } = timeline(today, [running, last]);
    expect(place(running)).toMatchObject({ from: 0, side: "inside" });
    expect(place(last)?.to).toBeLessThan(100);
    expect(place(last)?.side).toBe("before");
    expect(place(span("2026-12-29"))?.side).toBe("after");
    expect(ticks.map((t) => t.label)).toEqual([
      "ene 2027",
      "feb",
      "mar",
      "abr",
    ]);
  });
  it("does not stretch a few days and thins the labels of a long scale", () => {
    const near = span("2026-12-21");
    expect(timeline(today, [near]).place(near)?.to).toBeLessThan(5);
    expect(
      timeline(today, [span("2028-12-20")]).ticks.length,
    ).toBeLessThanOrEqual(6);
  });
  it("lists the current month and only months with a date", () => {
    expect(
      calendarMonths(today, ["2027-03-01", "2026-10-02", "2027-03-09"]),
    ).toEqual({ past: ["2026-10"], ahead: ["2026-12", "2027-03"] });
  });
});
