// Written by `pnpm facts:import`. Do not edit by hand.
// biome-ignore-all assist/source/organizeImports: written by a command
// biome-ignore-all format: written by a command
import type { FactBase } from "../model.ts";
import datasets from "./datasets.json" with { type: "json" };
import places from "./places.json" with { type: "json" };

/** Checked against its schema by `facts.test.ts`, not on every read. */
export const FACT_BASE = {
  places,
  datasets,
  files: [],
  adapted: [],
} as unknown as FactBase;
