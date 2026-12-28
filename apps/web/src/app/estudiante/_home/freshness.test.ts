import { describe, expect, it } from "vitest";
import { ageOf, formatAge } from "./freshness";

const now = new Date("2026-12-08T12:00:00.000Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

describe("ageOf", () => {
  it("picks the largest whole unit", () => {
    expect(ageOf(ago(20_000), now)).toEqual({ kind: "ahora" });
    expect(ageOf(ago(5 * 60_000), now)).toEqual({
      kind: "relativa",
      value: -5,
      unit: "minute",
    });
    expect(ageOf(ago(2.5 * 3_600_000), now)).toMatchObject({
      value: -2,
      unit: "hour",
    });
    expect(ageOf(ago(3 * 86_400_000), now)).toMatchObject({
      value: -3,
      unit: "day",
    });
    expect(ageOf(ago(70 * 86_400_000), now)).toMatchObject({
      value: -2,
      unit: "month",
    });
    expect(ageOf(ago(800 * 86_400_000), now)).toMatchObject({
      value: -2,
      unit: "year",
    });
  });

  it("counts days, months and years of the calendar in Madrid", () => {
    const age = (from: string, to: string) =>
      formatAge(ageOf(from, new Date(to)));
    expect(age("2026-12-21T09:00:00Z", "2026-12-23T08:00:00Z")).toBe(
      "anteayer",
    );
    expect(age("2026-12-21T09:00:00Z", "2026-12-22T21:00:00Z")).toBe("ayer");
    // Under a day it is told in hours, also after midnight.
    expect(age("2026-12-21T20:00:00Z", "2026-12-22T08:00:00Z")).toBe(
      "hace 12 horas",
    );
    // 22:30 UTC on the 20th is 00:30 on the 21st in Madrid (summer time).
    expect(age("2026-07-20T22:30:00Z", "2026-07-22T21:00:00Z")).toBe("ayer");
    // The 25-hour day: 24 hours later it is still the same date.
    expect(age("2026-10-24T22:00:00Z", "2026-10-25T22:30:00Z")).toBe(
      "hace 24 horas",
    );
    expect(age("2026-01-01T10:00:00Z", "2026-12-28T10:00:00Z")).toBe(
      "hace 11 meses",
    );
    expect(age("2025-12-28T10:00:00Z", "2026-12-28T10:00:00Z")).toBe(
      "el año pasado",
    );
  });

  it("reads a date slightly in the future as now and ignores bad dates", () => {
    expect(ageOf(new Date(now.getTime() + 5_000).toISOString(), now)).toEqual({
      kind: "ahora",
    });
    expect(ageOf("not a date", now)).toBeNull();
  });
});

describe("formatAge", () => {
  it("speaks Spanish through Intl", () => {
    expect(formatAge(ageOf(ago(2 * 3_600_000), now))).toBe("hace 2 horas");
    expect(formatAge(ageOf(ago(86_400_000), now))).toBe("ayer");
    expect(formatAge({ kind: "ahora" })).toBeNull();
    expect(formatAge(null)).toBeNull();
  });
});
