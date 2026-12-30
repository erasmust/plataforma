import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AGH_CONNECTOR_ID, BERGEN_CONNECTOR_ID } from "@ea/sources";
import { describe, expect, it } from "vitest";
import {
  DESTINATION_CONNECTORS,
  destinationGuides,
  isDestinationTarget,
} from "./destination-sync.ts";
import { detectPiiLeaks, PilotBatchError } from "./pilot-batch-core.ts";
import { parseSourceSyncTargets } from "./source-sync.ts";

const infra = (file: string) =>
  readFileSync(resolve(import.meta.dirname, "../../../infra", file), "utf8");

const UUID = "00000000-0000-4000-8000-000000000001";
const bergen = {
  connector: BERGEN_CONNECTOR_ID,
  academicYear: "2026-27",
  courses: { FIC101: "2026H", FIC102: "2027V" },
};
const agh = {
  connector: AGH_CONNECTOR_ID,
  academicYear: "2026-27",
  courses: { "FIC.A1.00001.26": UUID },
};
const parse = (...targets: object[]) =>
  parseSourceSyncTargets(JSON.stringify(targets));

describe("destination targets", () => {
  it("applies the defaults and builds the official address of each edition", () => {
    const [first, second] = parse(bergen, agh).filter(isDestinationTarget);
    if (!first || !second) throw new Error("targets");
    expect(first).toEqual({
      ...bergen,
      maxNewFetchesPerRun: 10,
      retryFailed: true,
      retryUnavailable: false,
    });
    expect(second.maxNewFetchesPerRun).toBe(15);
    expect(destinationGuides(first).map((guide) => guide.guideUrl)).toEqual([
      "https://www.uib.no/en/studies/courses/fic101?start_semester=2026H",
      "https://www.uib.no/en/studies/courses/fic102?start_semester=2027V",
    ]);
    expect(destinationGuides(second).map((guide) => guide.guideUrl)).toEqual([
      `https://sylabusy.agh.edu.pl/en/document/${UUID}.html`,
    ]);
  });

  it.each([
    ["an address", { ...bergen, baseUrl: "https://example.test" }],
    ["an unknown key", { ...agh, planCode: "147" }],
    ["another reader", { ...agh, connector: "lodz-sylabus-html" }],
    ["an inherited name as reader", { ...agh, connector: "toString" }],
    ["a malformed university", { ...bergen, institutionId: "uib" }],
    [
      "two codes that only differ in case",
      { ...bergen, courses: { FIC101: "2026H", fic101: "2027V" } },
    ],
    ["a list of courses", { ...bergen, courses: ["FIC101"] }],
    ["no courses", { ...bergen, courses: {} }],
    ["a path as course", { ...bergen, courses: { "../admin": "2026H" } }],
    ["an edition of another year", { ...bergen, courses: { FIC101: "2027H" } }],
    ["a malformed edition", { ...bergen, courses: { FIC101: 2026 } }],
    [
      "an address as document",
      { ...agh, courses: { "FIC.26": "//evil.test" } },
    ],
    ["a document of another cycle", { ...agh, courses: { "FIC.A.25": UUID } }],
    [
      "one document for two courses",
      { ...agh, courses: { "FIC.A.26": UUID, "FIC.B.26": UUID } },
    ],
    ["one year only", { ...bergen, academicYear: "2026" }],
    ["too many downloads", { ...bergen, maxNewFetchesPerRun: 11 }],
    ["a recheck every day", { ...agh, recheckAfterDays: 1 }],
  ])("rejects %s", (_case, target) => {
    expect(() => parse(target)).toThrow(PilotBatchError);
  });

  it("applies the limit to the server and not to each entry", () => {
    const entry = { ...bergen, maxNewFetchesPerRun: 5 };
    expect(parse(entry, entry, agh)).toHaveLength(3);
    expect(() => parse(entry, { ...entry, maxNewFetchesPerRun: 6 })).toThrow(
      PilotBatchError,
    );
    expect(() => parse(bergen, bergen)).toThrow(PilotBatchError);
  });

  it("keeps the pending targets of the operations guide valid and inactive", () => {
    const block =
      /<!-- destination-targets:[^\n]*-->\n```json\n([^`]+)```/.exec(
        infra("README.md"),
      )?.[1];
    const targets = parseSourceSyncTargets(block).filter(isDestinationTarget);
    expect(
      targets.map((target) => [
        target.connector,
        Object.keys(target.courses).length,
        target.maxNewFetchesPerRun,
      ]),
    ).toEqual([
      [BERGEN_CONNECTOR_ID, 40, 10],
      [AGH_CONNECTOR_ID, 59, 15],
    ]);

    const active = JSON.parse(infra("worker.parameters.json")).parameters
      .sourceSyncTargetsJson.value;
    expect(parseSourceSyncTargets(active).filter(isDestinationTarget)).toEqual(
      [],
    );
  });

  it("finds a staff label left in a quote and accepts the word in prose", () => {
    const leaks = (text: string) =>
      Object.values(DESTINATION_CONNECTORS).map(
        ({ spec }) =>
          detectPiiLeaks(
            [{ id: "1", field: "contents", text }],
            spec.piiLeakChecks,
          ).length,
      );
    for (const label of [
      "Course coordinator",
      "Course coordinators",
      "Coordinator",
      "Lecturer(s)",
      "Course lecturers",
      "Instructor",
      "Course administrator",
    ]) {
      expect(leaks(`${label}: Persona Ficticia`), label).toEqual([1, 1]);
      expect(leaks(`${label}\nPersona Ficticia`), label).toEqual([1, 1]);
    }
    expect(leaks("The lecturer presents each algorithm.")).toEqual([0, 0]);
  });
});
