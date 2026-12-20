import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  isValidEvidenceName,
  resolveEvidenceOutputPath,
} from "./e2e/evidence.ts";
import {
  discoverAppRoutes,
  extractSpecTestNames,
  FEATURE_MAP,
  type FeatureMapEntry,
  validateFeatureMap,
} from "./e2e/feature-map.ts";

const repoRoot = join(import.meta.dirname, "..");
const appDir = join(repoRoot, "apps", "web", "src", "app");
const e2eDir = join(repoRoot, "tests", "e2e");

function readSpecTests(spec: string): Set<string> {
  const fullPath = join(e2eDir, spec);
  if (!existsSync(fullPath)) {
    return new Set();
  }
  return extractSpecTestNames(readFileSync(fullPath, "utf8"));
}

describe("E2E feature map (S-22 #297)", () => {
  it("does not count skipped tests, comments or code samples as evidence", () => {
    const titles = extractSpecTestNames(`
      // test("commented", () => {});
      const example = 'test("quoted", () => {})';
      test.skip("skip", () => {});
      test.fixme("fixme", () => {});
      test.describe.skip("group", () => {
        test("in skipped group", () => {});
      });
      test("active", () => {});
    `);
    expect([...titles]).toEqual(["active"]);
  });

  it("covers all 30 current App Router pages including dynamic routes", () => {
    const discoveredRoutes = discoverAppRoutes(appDir);
    expect(discoveredRoutes).toHaveLength(30);
    expect(discoveredRoutes).toContain("/catalogo/[institutionId]");
    expect(discoveredRoutes).toContain("/catalogo/[institutionId]/[degreeId]");
    expect(discoveredRoutes).toContain("/equipo/instituciones/[seccion]");
    expect(discoveredRoutes).toContain("/estudiante/analisis/[analysisId]");
    expect(discoveredRoutes).toContain("/estudiante/propuestas/[draftId]");

    const specCache = new Map<string, Set<string>>();
    const issues = validateFeatureMap({
      entries: FEATURE_MAP,
      discoveredRoutes,
      specExists: (spec) => existsSync(join(e2eDir, spec)),
      specHasTest: (spec, testName) => {
        let names = specCache.get(spec);
        if (!names) {
          names = readSpecTests(spec);
          specCache.set(spec, names);
        }
        return names.has(testName);
      },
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

  it("enforces safe evidence names and keeps local captures outside tracked repo paths", () => {
    expect(isValidEvidenceName("registration-check-email")).toBe(true);
    expect(isValidEvidenceName("../escape")).toBe(false);
    expect(isValidEvidenceName("UPPER_CASE")).toBe(false);

    expect(
      resolveEvidenceOutputPath(
        "/tmp/local-evidence",
        "student-home-new-account",
        repoRoot,
      ),
    ).toBe("/tmp/local-evidence/student-home-new-account.png");

    expect(
      resolveEvidenceOutputPath(
        join(repoRoot, ".tmp", "evidence"),
        "student-home-new-account",
        repoRoot,
      ),
    ).toBe(join(repoRoot, ".tmp", "evidence", "student-home-new-account.png"));

    expect(() =>
      resolveEvidenceOutputPath(
        join(repoRoot, "tests", "e2e"),
        "student-home-new-account",
        repoRoot,
      ),
    ).toThrow(/ignored|outside/i);

    expect(() =>
      resolveEvidenceOutputPath("/tmp/local-evidence", "../bad", repoRoot),
    ).toThrow(/invalid evidence name/i);
  });
});
