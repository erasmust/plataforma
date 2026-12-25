import { parseArgs } from "node:util";
import {
  InvalidValueIndicatorsOptionsError,
  resolveValueIndicatorsOptions,
} from "@ea/mobility";

export type ValueIndicatorsCommandOptions = {
  academicYear: string | null;
  minGroupSize: number | null;
  enqueue: boolean;
};

/** Parses CLI flags for `pnpm jobs:value-indicators` with strict validation. */
export function parseValueIndicatorsArgs(
  argv: readonly string[],
): ValueIndicatorsCommandOptions {
  const args = argv.filter((arg, i) => !(i === 0 && arg === "--"));
  const { values } = parseArgs({
    args,
    options: {
      "academic-year": { type: "string" },
      "min-group-size": { type: "string" },
      enqueue: { type: "boolean", default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  let minGroupSize: number | null = null;
  if (values["min-group-size"] !== undefined) {
    if (!/^[0-9]{1,5}$/.test(values["min-group-size"])) {
      throw new InvalidValueIndicatorsOptionsError("minGroupSize must be 5");
    }
    minGroupSize = Number.parseInt(values["min-group-size"], 10);
  }

  const resolved = resolveValueIndicatorsOptions({
    academicYear: values["academic-year"] ?? null,
    minGroupSize,
  });

  return {
    academicYear: resolved.academicYear,
    minGroupSize: minGroupSize === null ? null : resolved.minGroupSize,
    enqueue: Boolean(values.enqueue),
  };
}
