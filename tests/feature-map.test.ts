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
import type {
  JSONReport,
  JSONReportSpec,
  JSONReportSuite,
} from "@playwright/test/reporter";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { assert, beforeAll, describe, expect, it } from "vitest";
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
function registeredTests(dir: string) {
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
  const active: JSONReportSpec[] = [];
  function collect(suite: JSONReportSuite) {
    for (const spec of suite.specs) {
      if (spec.tests.some((test) => test.expectedStatus === "passed"))
        active.push(spec);
    }
    suite.suites?.forEach(collect);
  }
  report.suites.forEach(collect);
  return active;
}

// Check the direct, awaited calls used by these journeys. Only a local run
// can show that execution reaches the call and produces a screenshot.
function evidenceNames(dir: string, spec: JSONReportSpec) {
  using api = new API();
  using file = api.createSourceFile(
    spec.file,
    readFileSync(join(dir, spec.file), "utf8"),
  );
  const source = file.sourceFile;
  const position = source.getPositionOfLineAndCharacter(
    spec.line - 1,
    spec.column - 1,
  );
  const registration = ts.getTokenAtPosition(source, position).parent;
  if (
    !ts.isCallExpression(registration) ||
    registration.expression.getText() !== "test"
  )
    return [];
  const callback = registration.arguments.at(-1);
  if (!callback || !ts.isArrowFunction(callback) || !ts.isBlock(callback.body))
    return [];

  const names: string[] = [];
  for (const statement of callback.body.statements) {
    if (
      !ts.isExpressionStatement(statement) ||
      !ts.isAwaitExpression(statement.expression)
    )
      continue;
    const call = statement.expression.expression;
    if (
      !ts.isCallExpression(call) ||
      call.expression.getText() !== "captureJourneyEvidence"
    )
      continue;
    const name = call.arguments[2];
    if (name && ts.isStringLiteral(name)) names.push(name.text);
  }
  return names;
}

describe("E2E feature map (S-22 #297)", () => {
  let specs: JSONReportSpec[];
  beforeAll(() => {
    specs = registeredTests(e2eDir);
  }, 30_000);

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
      test.skip("skip", async () => { await captureJourneyEvidence(page, testInfo, "skipped"); });
      test.fixme("fixme", () => {});
      test.describe.skip("group", () => {
        test("in skipped group", () => {});
        test("active", async () => { await captureJourneyEvidence(page, testInfo, "same-title"); });
      });
      test("other", async () => { await captureJourneyEvidence(page, testInfo, "other"); });
      test("active", async () => {
        // await captureJourneyEvidence(page, testInfo, "comment");
        const sample = 'await captureJourneyEvidence(page, testInfo, "quoted")';
        const unused = async () => { await captureJourneyEvidence(page, testInfo, "nested"); };
        await anotherHelper(page, testInfo, "wrong-helper");
        await captureJourneyEvidence("wrong-position", page, testInfo);
        await captureJourneyEvidence(page, testInfo, "valid");
      });
    `,
      );
      const tests = registeredTests(dir);
      expect(tests.map((test) => test.title).sort()).toEqual([
        "active",
        "other",
      ]);
      const active = tests.find((test) => test.title === "active");
      assert(active);
      expect(evidenceNames(dir, active)).toEqual(["valid"]);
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

    const issues = validateFeatureMap({
      entries: FEATURE_MAP,
      discoveredRoutes,
      specExists: (spec) => existsSync(join(e2eDir, spec)),
      specHasTest: (file, title) =>
        specs.some((spec) => spec.file === file && spec.title === title),
    });

    expect(issues).toEqual([]);
  });

  it.each([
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
  ])(
    "wires the local evidence capture for $route in its registered test",
    (item) => {
      const entry = FEATURE_MAP.find((e) => e.route === item.route);
      assert(entry?.status === "covered", item.route);
      expect(entry).toMatchObject({
        spec: item.spec,
        evidenceName: item.evidenceName,
      });
      const [spec, duplicate] = specs.filter(
        (spec) => spec.file === entry.spec && spec.title === entry.testName,
      );
      assert(spec && !duplicate, `Expected one active test: ${entry.testName}`);
      expect(evidenceNames(e2eDir, spec), item.route).toContain(
        item.evidenceName,
      );
    },
  );

  it("reports missing routes, unknown routes, missing specs, missing tests, duplicates, and empty exclusions", () => {
    const routes = ["/", "/registro", "/estudiante/[id]"];
    const validEntries = [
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
    ] as const satisfies readonly FeatureMapEntry[];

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
