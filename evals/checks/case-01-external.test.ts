import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const targetDir = process.env.EVAL_TARGET_DIR;
if (!targetDir) {
  throw new Error("EVAL_TARGET_DIR is required");
}

const moduleUrl = pathToFileURL(
  resolve(targetDir, "apps/worker/src/commands/eval-engine-args.ts"),
).href;

const { parseEvalEngineArgs } = await import(moduleUrl);
if (typeof parseEvalEngineArgs !== "function") {
  throw new TypeError("parseEvalEngineArgs export is missing");
}

describe("External check · Case 1 (K deduplication and CLI flag contract)", () => {
  it("deduplicates K values and sorts them numerically ascending", () => {
    expect(parseEvalEngineArgs(["--k", "10,5,15,10"]).kValues).toEqual([
      5, 10, 15,
    ]);
    expect(parseEvalEngineArgs(["--k", "20,3,10,3,2"]).kValues).toEqual([
      2, 3, 10, 20,
    ]);
  });

  it("preserves defaults, other CLI flags, and validation errors", () => {
    expect(parseEvalEngineArgs([])).toEqual({
      suitePath: null,
      validateCsvPath: null,
      kValues: [5, 10, 15, 20],
      primaryK: 10,
      minRecallAtK: undefined,
      maxP95LatencyMs: 120_000,
      aiDisabled: false,
      json: false,
    });
    expect(
      parseEvalEngineArgs([
        "--",
        "--suite",
        "eval/pilot.json",
        "--k",
        "5,10,15",
        "--primary-k",
        "10",
        "--min-recall",
        "0.85",
        "--max-p95-ms",
        "60000",
        "--ai-disabled",
        "--json",
      ]),
    ).toEqual({
      suitePath: "eval/pilot.json",
      validateCsvPath: null,
      kValues: [5, 10, 15],
      primaryK: 10,
      minRecallAtK: 0.85,
      maxP95LatencyMs: 60_000,
      aiDisabled: true,
      json: true,
    });
    expect(() =>
      parseEvalEngineArgs(["--suite", "a.json", "--validate-csv", "b.csv"]),
    ).toThrow("not both");
    expect(() => parseEvalEngineArgs(["--min-recall", "1.5"])).toThrow(
      "between 0 and 1",
    );
    expect(() => parseEvalEngineArgs(["--k", "0"])).toThrow("positive integer");
  });
});
