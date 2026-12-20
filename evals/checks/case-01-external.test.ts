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

describe("External check · Case 1 (K deduplication numeric ascending order)", () => {
  it("deduplicates K values and sorts them numerically ascending", async () => {
    const { parseEvalEngineArgs } = await import(moduleUrl);
    expect(parseEvalEngineArgs(["--k", "10,5,15,10"]).kValues).toEqual([
      5, 10, 15,
    ]);
    expect(parseEvalEngineArgs(["--k", "20,3,10,3,2"]).kValues).toEqual([
      2, 3, 10, 20,
    ]);
  });
});
