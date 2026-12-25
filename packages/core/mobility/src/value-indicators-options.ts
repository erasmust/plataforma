import { z } from "zod";
import {
  InvalidValueIndicatorsOptionsError,
  MIN_VALUE_INDICATORS_GROUP_SIZE,
  type ResolvedValueIndicatorsOptions,
  type ValueIndicatorsReportOptions,
} from "./value-indicators-types.ts";

/** Strict academic year validator (`AAAA-AA` with consecutive years, e.g. `2026-27`). */
export const valueIndicatorsAcademicYearSchema = z
  .string()
  .trim()
  .regex(/^[1-9]\d{3}-\d{2}$/)
  .refine(
    (year) => (Number(year.slice(0, 4)) + 1) % 100 === Number(year.slice(5)),
  );

/**
 * A fixed threshold prevents probing cohort sizes. Errors never echo input.
 */
export function resolveValueIndicatorsOptions(
  options: ValueIndicatorsReportOptions = {},
): ResolvedValueIndicatorsOptions {
  let academicYear: string | null = null;
  if (options.academicYear !== undefined && options.academicYear !== null) {
    const parsedYear = valueIndicatorsAcademicYearSchema.safeParse(
      options.academicYear,
    );
    if (!parsedYear.success) {
      throw new InvalidValueIndicatorsOptionsError(
        "academicYear must match AAAA-AA with consecutive years",
      );
    }
    academicYear = parsedYear.data;
  }

  if (
    options.minGroupSize !== undefined &&
    options.minGroupSize !== null &&
    options.minGroupSize !== MIN_VALUE_INDICATORS_GROUP_SIZE
  ) {
    throw new InvalidValueIndicatorsOptionsError("minGroupSize must be 5");
  }

  const generatedAt = options.generatedAt ?? new Date();
  if (!(generatedAt instanceof Date) || Number.isNaN(generatedAt.getTime())) {
    throw new InvalidValueIndicatorsOptionsError(
      "generatedAt must be a valid Date",
    );
  }

  return {
    academicYear,
    minGroupSize: MIN_VALUE_INDICATORS_GROUP_SIZE,
    generatedAt,
  };
}
