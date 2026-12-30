import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SURVEY_LICENSE_PAGE } from "./country-costs.ts";
import { FACT_BASE } from "./data/index.ts";
import { COUNTRY_COSTS_FILE, fileNameOf, indexSource } from "./import.ts";
import { factBaseProblems } from "./model.ts";
import { buildSheet } from "./sheet.ts";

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

  it("warn every student about rental scams, wherever they come from", () => {
    const destinations = Object.keys(FACT_BASE.places).filter((scope) =>
      scope.startsWith("city:"),
    );
    expect(destinations).not.toEqual([]);
    for (const city of destinations)
      for (const country of ["ES", "PT", null]) {
        const { topics } = buildSheet(FACT_BASE, {
          destination: { city },
          origin: country ? { country } : null,
          course: "2027-28",
          semester: "S1",
          today: "2026-12-30",
        });
        const answer = topics
          .flatMap(({ answers }) => answers)
          .find(({ question }) => question === "scam_signs");
        expect(answer?.facts, `${city} ${country}`).not.toEqual([]);
        expect(answer?.basis, `${city} ${country}`).toBe("published");
      }
  });

  it("never show the id of a fact on screen", () => {
    const ids = FACT_BASE.files.flatMap(({ facts }) =>
      facts.map(({ id }) => id),
    );
    // Any id inside the sentence counts, also after a prefix of its scope.
    const shown = (said: string) => ids.filter((id) => said.includes(id));
    expect(shown(`Ver universidad-${ids[0]}.`)).toContain(ids[0]);
    for (const { scope, facts, unchecked } of FACT_BASE.files) {
      for (const { id, text, about, audienceNote, notes, evidence } of facts) {
        const said = [text, about, audienceNote, notes].map((t) => t?.es ?? "");
        const titles = evidence.map((e) => (e.kind === "quote" ? e.title : ""));
        expect(shown([...said, ...titles].join(" · ")), id).toEqual([]);
      }
      for (const { question, asked, lookedAt } of unchecked)
        expect(
          shown(`${asked.es} · ${lookedAt.es}`),
          `${scope} ${question}`,
        ).toEqual([]);
    }
  });
});
