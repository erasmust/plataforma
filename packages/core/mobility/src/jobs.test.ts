import { assertIdOnlyPayload, idempotencyKeyFor } from "@ea/jobs";
import { describe, expect, it } from "vitest";
import {
  buildValueIndicatorsJobPayload,
  mobilityValueIndicatorsReportJob,
  valueIndicatorsJobPayloadSchema,
} from "./jobs.ts";

describe("mobilityValueIndicatorsReportJob", () => {
  it("uses the canonical job name and defaults optional filters to null", () => {
    expect(mobilityValueIndicatorsReportJob.name).toBe(
      "mobility.value_indicators_report",
    );

    const empty = buildValueIndicatorsJobPayload();
    expect(empty).toEqual({ academicYear: null, minGroupSize: null });
    expect(() => assertIdOnlyPayload(empty)).not.toThrow();

    const filtered = buildValueIndicatorsJobPayload({
      academicYear: "2026-27",
      minGroupSize: 5,
    });
    expect(filtered).toEqual({ academicYear: "2026-27", minGroupSize: 5 });
    expect(() => assertIdOnlyPayload(filtered)).not.toThrow();
    expect(
      idempotencyKeyFor(mobilityValueIndicatorsReportJob.name, filtered),
    ).toBe(
      idempotencyKeyFor(mobilityValueIndicatorsReportJob.name, {
        minGroupSize: 5,
        academicYear: "2026-27",
      }),
    );
  });

  it("rejects thresholds other than 5, invalid academic years, emails and unknown fields", () => {
    expect(
      valueIndicatorsJobPayloadSchema.safeParse({ minGroupSize: 8 }).success,
    ).toBe(false);
    expect(
      valueIndicatorsJobPayloadSchema.safeParse({ minGroupSize: 4 }).success,
    ).toBe(false);
    expect(
      valueIndicatorsJobPayloadSchema.safeParse({ minGroupSize: 0 }).success,
    ).toBe(false);
    expect(
      valueIndicatorsJobPayloadSchema.safeParse({ minGroupSize: 5.5 }).success,
    ).toBe(false);

    expect(
      valueIndicatorsJobPayloadSchema.safeParse({ academicYear: "2026-28" })
        .success,
    ).toBe(false);
    expect(
      valueIndicatorsJobPayloadSchema.safeParse({
        academicYear: "student@example.test",
      }).success,
    ).toBe(false);
    expect(
      valueIndicatorsJobPayloadSchema.safeParse({
        academicYear: "free text note",
      }).success,
    ).toBe(false);

    expect(
      valueIndicatorsJobPayloadSchema.safeParse({
        email: "student@example.test",
      }).success,
    ).toBe(false);
    expect(
      valueIndicatorsJobPayloadSchema.safeParse({ userId: "u-1" }).success,
    ).toBe(false);
  });
});
