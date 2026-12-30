import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SURVEY_LICENSE_PAGE } from "./country-costs.ts";
import { FACT_BASE } from "./data/index.ts";
import { COUNTRY_COSTS_FILE, fileNameOf, indexSource } from "./import.ts";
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
    ).toEqual(factFiles.filter((name) => name !== COUNTRY_COSTS_FILE).sort());
  });

  it("have nothing from the survey while its licence is not confirmed", () => {
    expect(indexSource([COUNTRY_COSTS_FILE])).toContain("[countryCosts]");
    expect(indexSource([])).not.toContain("countryCosts");
    if (!SURVEY_LICENSE_PAGE) {
      expect(factFiles).not.toContain(COUNTRY_COSTS_FILE);
      expect(JSON.stringify(FACT_BASE)).not.toMatch(/eurostudent/i);
    }
  });
});
