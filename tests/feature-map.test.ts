import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JSONReport, JSONReportSuite } from "@playwright/test/reporter";
import { describe, expect, it } from "vitest";
import { isValidEvidenceName } from "./e2e/evidence.ts";
import {
  discoverAppRoutes,
  FEATURE_MAP,
  type FeatureMapEntry,
  validateFeatureMap,
} from "./e2e/feature-map.ts";

const require = createRequire(import.meta.url);
const repoRoot = join(import.meta.dirname, "..");
const appDir = join(repoRoot, "apps", "web", "src", "app");
const e2eDir = join(repoRoot, "tests", "e2e");

// Ask Playwright for its registered tests, without the app config, setup,
// database, browser or web server. Skips are reported via expectedStatus.
function registeredTests(dir: string): Map<string, Set<string>> {
  const report: JSONReport = JSON.parse(
    execFileSync(
      process.execPath,
      [
        require.resolve("@playwright/test/cli"),
        "test",
        "--list",
        "--reporter=json",
        "--config",
        dir,
      ],
      { encoding: "utf8", timeout: 25_000 },
    ),
  );
  const files = new Map<string, Set<string>>();
  function collect(suite: JSONReportSuite) {
    for (const spec of suite.specs) {
      if (!spec.tests.some((test) => test.expectedStatus === "passed"))
        continue;
      const names = files.get(spec.file) ?? new Set<string>();
      names.add(spec.title);
      files.set(spec.file, names);
    }
    suite.suites?.forEach(collect);
  }
  report.suites.forEach(collect);
  return files;
}

describe("E2E feature map (S-22 #297)", () => {
  it("does not count skipped tests, comments or code samples as evidence", {
    timeout: 30_000,
  }, () => {
    const dir = mkdtempSync(join(tmpdir(), "journey-map-"));
    try {
      writeFileSync(
        join(dir, "list.spec.cjs"),
        `
      const { test } = require(${JSON.stringify(require.resolve("@playwright/test"))});
      // test("commented", () => {});
      const example = 'test("quoted", () => {})';
      test.skip("skip", () => {});
      test.fixme("fixme", () => {});
      test.describe.skip("group", () => {
        test("in skipped group", () => {});
      });
      test("active", () => {});
    `,
      );
      expect(registeredTests(dir).get("list.spec.cjs")).toEqual(
        new Set(["active"]),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("covers all current App Router pages including dynamic routes", {
    timeout: 30_000,
  }, () => {
    const discoveredRoutes = discoverAppRoutes(appDir);
    expect(discoveredRoutes).toHaveLength(FEATURE_MAP.length);
    expect(discoveredRoutes).toContain("/catalogo/[institutionId]");
    expect(discoveredRoutes).toContain("/catalogo/[institutionId]/[degreeId]");
    expect(discoveredRoutes).toContain("/equipo/instituciones/[seccion]");
    expect(discoveredRoutes).toContain("/estudiante/analisis/[analysisId]");
    expect(discoveredRoutes).toContain("/estudiante/propuestas/[draftId]");

    const specs = registeredTests(e2eDir);
    const issues = validateFeatureMap({
      entries: FEATURE_MAP,
      discoveredRoutes,
      specExists: (spec) => existsSync(join(e2eDir, spec)),
      specHasTest: (spec, testName) => specs.get(spec)?.has(testName) ?? false,
    });

    expect(issues).toEqual([]);
  });

  it("wires the three required stable local evidence captures in their specs", () => {
    const expectedEvidence = [
      {
        route: "/registro/revisa-tu-correo",
        spec: "visitor-and-student.spec.ts",
        evidenceName: "registration-check-email",
      },
      {
        route: "/estudiante",
        spec: "student-home.spec.ts",
        evidenceName: "student-home-new-account",
      },
      {
        route: "/estudiante/propuestas",
        spec: "student-proposals.spec.ts",
        evidenceName: "student-proposal-unofficial-notice",
      },
    ] as const;

    for (const item of expectedEvidence) {
      const entry = FEATURE_MAP.find((e) => e.route === item.route);
      expect(entry).toMatchObject({
        status: "covered",
        spec: item.spec,
        evidenceName: item.evidenceName,
      });
      const specSource = readFileSync(join(e2eDir, item.spec), "utf8");
      expect(specSource).toContain(`"${item.evidenceName}"`);
    }
  });

  it("reports missing routes, unknown routes, missing specs, missing tests, duplicates, and empty exclusions", () => {
    const routes = ["/", "/registro", "/estudiante/[id]"];
    const validEntries: FeatureMapEntry[] = [
      {
        route: "/",
        actor: "visitor",
        status: "covered",
        spec: "landing.spec.ts",
        testName: "renders home",
      },
      {
        route: "/registro",
        actor: "visitor",
        status: "covered",
        spec: "auth.spec.ts",
        testName: "registers user",
      },
      {
        route: "/estudiante/[id]",
        actor: "student",
        status: "excluded",
        reason: "Covered by integration test until UI stabilizes.",
      },
    ];

    const specExists = (spec: string) =>
      spec === "landing.spec.ts" || spec === "auth.spec.ts";
    const specHasTest = (spec: string, testName: string) =>
      (spec === "landing.spec.ts" && testName === "renders home") ||
      (spec === "auth.spec.ts" && testName === "registers user");

    expect(
      validateFeatureMap({
        entries: validEntries,
        discoveredRoutes: routes,
        specExists,
        specHasTest,
      }),
    ).toEqual([]);

    // Missing page
    expect(
      validateFeatureMap({
        entries: validEntries.slice(0, 2),
        discoveredRoutes: routes,
        specExists,
        specHasTest,
      }),
    ).toEqual([{ kind: "missing-route", route: "/estudiante/[id]" }]);

    // Non-existent spec and non-existent test
    expect(
      validateFeatureMap({
        entries: [
          {
            route: "/",
            actor: "visitor",
            status: "covered",
            spec: "ghost.spec.ts",
            testName: "renders home",
          },
          {
            route: "/registro",
            actor: "visitor",
            status: "covered",
            spec: "auth.spec.ts",
            testName: "does not exist",
          },
          validEntries[2],
        ],
        discoveredRoutes: routes,
        specExists,
        specHasTest,
      }),
    ).toEqual([
      { kind: "missing-spec", route: "/", spec: "ghost.spec.ts" },
      {
        kind: "missing-test",
        route: "/registro",
        spec: "auth.spec.ts",
        testName: "does not exist",
      },
    ]);

    // Duplicate route entry
    expect(
      validateFeatureMap({
        entries: [...validEntries, validEntries[0]],
        discoveredRoutes: routes,
        specExists,
        specHasTest,
      }),
    ).toEqual([{ kind: "duplicate-route", route: "/" }]);

    // Unknown route and empty exclusion reason
    expect(
      validateFeatureMap({
        entries: [
          validEntries[0],
          validEntries[1],
          {
            route: "/estudiante/[id]",
            actor: "student",
            status: "excluded",
            reason: "   ",
          },
          {
            route: "/obsolete",
            actor: "visitor",
            status: "excluded",
            reason: "Removed route.",
          },
        ],
        discoveredRoutes: routes,
        specExists,
        specHasTest,
      }),
    ).toEqual([
      { kind: "empty-exclusion-reason", route: "/estudiante/[id]" },
      { kind: "unknown-route", route: "/obsolete" },
    ]);
  });

  it("keeps local evidence names to a single safe path component", () => {
    expect(isValidEvidenceName("registration-check-email")).toBe(true);
    for (const name of [
      "../escape",
      "a/b",
      "a\\b",
      "UPPER_CASE",
      "a.png",
      "",
    ]) {
      expect(isValidEvidenceName(name)).toBe(false);
    }
  });
});
