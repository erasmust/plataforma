import { describe, expect, it } from "vitest";
import {
  type CalendarTarget,
  calendarMonths,
  calendarTargets,
  daysBetween,
  legendReach,
  timeline,
} from "./timeline";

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
  it("shows the days left up to a closing, and a point for an opening", () => {
    const closing = span("2027-01-10");
    const opening = span("2027-01-10", "2027-01-10", null);
    const { place } = timeline(today, [closing, opening]);
    const left = place(closing);
    // Never a solid bar: nobody published when it opened.
    expect(left).toMatchObject({ open: false, rest: true, from: 0 });
    expect(place(opening)).toMatchObject({
      open: true,
      rest: false,
      from: left?.to,
      to: left?.to,
    });
    expect(place(span(null))).toBeNull();
  });
  it("starts an already open window today and keeps every date on the scale", () => {
    const running = span("2027-03-01", "2026-12-01", "2027-03-01");
    const last = span("2027-04-01");
    const { place, ticks } = timeline(today, [running, last]);
    expect(place(running)).toMatchObject({ from: 0, side: "inside" });
    expect(place(last)?.to).toBeLessThan(100);
    expect(place(last)?.side).toBe("inside");
    expect(place(span("2027-03-28", "2027-03-28", null))?.side).toBe("before");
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
  it("explains only the marks on screen, including a past day of this month", () => {
    const on = (date: string, opens = false): [string, CalendarTarget[]] => [
      date,
      [{ date, id: date, label: date, opens }],
    ];
    const days = new Map([
      on("2026-12-15"),
      on("2027-03-01"),
      on("2027-06-01", true),
    ]);
    const reach = (month: string) =>
      month === "2026-12" ? "always" : month === "2027-03" ? "wide" : "never";
    expect(legendReach(days, today, reach)).toEqual({
      past: "always",
      closing: "wide",
      opening: "never",
    });
    expect(legendReach(days, today, () => "always").opening).toBe("always");
  });
  it("leaves out of the calendar an event without a checkable date", () => {
    const event = { id: "a", label: "Solicitud" };
    expect(
      calendarTargets([{ ...event, date: null, end: "2026-12-22" }]),
    ).toEqual([]);
    expect(
      calendarTargets([{ ...event, date: "2026-12-21", end: "2026-12-22" }]),
    ).toMatchObject([
      { date: "2026-12-21", opens: true },
      { date: "2026-12-22", opens: false },
    ]);
  });
  it("lists the current month and only months with a date", () => {
    expect(
      calendarMonths(today, ["2027-03-01", "2026-10-02", "2027-03-09"]),
    ).toEqual({ past: ["2026-10"], ahead: ["2026-12", "2027-03"] });
  });
});
