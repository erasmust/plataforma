import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FACT_BASE } from "./data/index.ts";
import { fileNameOf, indexSource } from "./import.ts";
import { factBaseProblems } from "./model.ts";

const dataDir = join(import.meta.dirname, "data");
const factFiles = readdirSync(dataDir).filter(
  (name) =>
    name.endsWith(".json") && !["places.json", "datasets.json"].includes(name),
);

describe("the stored facts", () => {
  it("have a quote or a record, dates and scope, and no personal data", () => {
    const today = new Date().toISOString().slice(0, 10);
    expect(factBaseProblems(FACT_BASE, today)).toEqual([]);
  });

  it("are all in the index, each file with the name of its scope", () => {
    expect(readFileSync(join(dataDir, "index.ts"), "utf8")).toBe(
      indexSource(factFiles),
    );
    expect(
      FACT_BASE.files.map(({ scope }) => fileNameOf(scope)).sort(),
    ).toEqual([...factFiles].sort());
  });
});
