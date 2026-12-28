import { existsSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, resolve } from "node:path";
import type { EntryRecord } from "@ea/institutions";
import { parseSync } from "@swc/core";
import { describe, expect, it } from "vitest";
import messages from "../../../../messages/es.json";
import { formatReviewPlanChoices } from "./plan-choices.ts";
import { selectReviewPlans } from "./plan-options.ts";

const institutionA = "40c5aeb0-bb67-4c94-b3ad-8c82ced87601";
const institutionB = "40c5aeb0-bb67-4c94-b3ad-8c82ced87602";
const centreNorth = "40c5aeb0-bb67-4c94-b3ad-8c82ced87603";
const degreeA = "40c5aeb0-bb67-4c94-b3ad-8c82ced87604";
const degreeNoCentre = "40c5aeb0-bb67-4c94-b3ad-8c82ced87605";
const degreeOtherInstitution = "40c5aeb0-bb67-4c94-b3ad-8c82ced87606";

const centres: EntryRecord[] = [
  { id: centreNorth, institutionId: institutionA, name: "Centro Norte" },
];

const degrees: EntryRecord[] = [
  {
    id: degreeA,
    institutionId: institutionA,
    centreId: centreNorth,
    name: "Grado Alfa",
  },
  {
    id: degreeNoCentre,
    institutionId: institutionA,
    centreId: null,
    name: "Grado Beta",
  },
  {
    id: degreeOtherInstitution,
    institutionId: institutionB,
    centreId: null,
    name: "Grado Ajeno",
  },
];

function reviewLabels() {
  const q = messages.ReviewQueue;
  return {
    planOption: (values: {
      code: string;
      degree: string;
      centre: string;
      validity: string;
    }) =>
      q.planOption
        .replace("{degree}", values.degree)
        .replace("{code}", values.code)
        .replace("{centre}", values.centre)
        .replace("{validity}", values.validity),
    planCentreUnknown: q.planCentreUnknown,
    planValidityFrom: (from: string) =>
      q.planValidityFrom.replace("{from}", from),
    planValidityRange: (from: string, until: string) =>
      q.planValidityRange.replace("{from}", from).replace("{until}", until),
    planValidityAcademicYear: (academicYear: string) =>
      q.planValidityAcademicYear.replace("{academicYear}", academicYear),
    planValidityUnknown: q.planValidityUnknown,
    planOptionWithId: (label: string, id: string) =>
      q.planOptionWithId.replace("{label}", label).replace("{id}", id),
  };
}

function parseModule(filePath: string) {
  const source = readFileSync(filePath, "utf8");
  const ast = parseSync(source, {
    syntax: "typescript",
    tsx: filePath.endsWith(".tsx"),
  });
  const directives: string[] = [];
  for (const item of ast.body) {
    if (
      item.type === "ExpressionStatement" &&
      item.expression.type === "StringLiteral"
    ) {
      directives.push(item.expression.value);
    } else {
      break;
    }
  }
  const runtimeSpecifiers: string[] = [];
  for (const item of ast.body) {
    if (item.type === "ImportDeclaration") {
      if (item.typeOnly) continue;
      if (
        item.specifiers.length > 0 &&
        item.specifiers.every(
          (spec) => spec.type === "ImportSpecifier" && spec.isTypeOnly,
        )
      ) {
        continue;
      }
      runtimeSpecifiers.push(item.source.value);
    } else if (item.type === "ExportNamedDeclaration" && item.source) {
      if (item.typeOnly) continue;
      if (
        item.specifiers.length > 0 &&
        item.specifiers.every(
          (spec) => spec.type === "ExportSpecifier" && spec.isTypeOnly,
        )
      ) {
        continue;
      }
      runtimeSpecifiers.push(item.source.value);
    } else if (item.type === "ExportAllDeclaration") {
      runtimeSpecifiers.push(item.source.value);
    }
  }
  return { directives, runtimeSpecifiers };
}

function resolveLocalFile(fromFile: string, specifier: string): string {
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ];
  const match = candidates.find((candidate) => existsSync(candidate));
  if (!match) {
    throw new Error(`Could not resolve ${specifier} from ${fromFile}`);
  }
  return match;
}

function collectClientRuntimeGraph(entryFile: string) {
  const visitedLocal = new Set<string>();
  const externalSpecifiers = new Set<string>();
  const queue: string[] = [entryFile];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visitedLocal.has(current)) continue;
    const parsed = parseModule(current);
    if (current !== entryFile && parsed.directives.includes("use server")) {
      continue;
    }
    visitedLocal.add(current);
    for (const specifier of parsed.runtimeSpecifiers) {
      if (specifier.startsWith(".")) {
        queue.push(resolveLocalFile(current, specifier));
      } else {
        externalSpecifiers.add(specifier);
      }
    }
  }

  return { visitedLocal, externalSpecifiers };
}

describe("review plan options", () => {
  it("includes both academic-year and exact-date plans for the institution and preserves public evidence", () => {
    const plans: EntryRecord[] = [
      {
        id: "plan-year-1",
        degreeId: degreeA,
        code: "841",
        validFrom: null,
        validUntil: null,
        validAcademicYear: "2026-27",
        sourceUrl: "https://example.test/plan-841",
        sourceQuote: "Plan 841 vigente en 2026/27.",
      },
      {
        id: "plan-date-range",
        degreeId: degreeA,
        code: "841",
        validFrom: "2025-09-01",
        validUntil: "2026-08-31",
        validAcademicYear: null,
        sourceUrl: "https://example.test/plan-841-dates",
        sourceQuote: "Plan 841 del 2025-09-01 al 2026-08-31.",
      },
      {
        id: "plan-date-open",
        degreeId: degreeNoCentre,
        code: "2034",
        validFrom: "2024-09-01",
        validUntil: null,
        validAcademicYear: null,
        sourceUrl: "javascript:alert(1)",
        sourceQuote: "Plan 2034 desde 2024-09-01.",
      },
      {
        id: "plan-other-institution",
        degreeId: degreeOtherInstitution,
        code: "999",
        validFrom: null,
        validUntil: null,
        validAcademicYear: "2026-27",
        sourceUrl: "https://example.test/other",
        sourceQuote: "Plan 999 en 2026-27.",
      },
      {
        id: "plan-mixed-corrupt",
        degreeId: degreeA,
        code: "772",
        validFrom: "2026-09-01",
        validUntil: null,
        validAcademicYear: "2026-27",
        sourceUrl: "https://example.test/mixed",
        sourceQuote: "Mezcla inválida.",
      },
      {
        id: "plan-empty-validity",
        degreeId: degreeA,
        code: "773",
        validFrom: null,
        validUntil: null,
        validAcademicYear: null,
        sourceUrl: "https://example.test/empty",
        sourceQuote: "Sin vigencia.",
      },
    ];

    const selected = selectReviewPlans({
      institutionId: institutionA,
      centres,
      degrees,
      plans,
    });

    expect(selected.map((plan) => plan.id)).toEqual([
      "plan-date-range",
      "plan-year-1",
      "plan-date-open",
    ]);
    expect(selected[1]).toEqual({
      id: "plan-year-1",
      code: "841",
      degreeName: "Grado Alfa",
      centreName: "Centro Norte",
      validFrom: null,
      validUntil: null,
      validAcademicYear: "2026-27",
      sourceUrl: "https://example.test/plan-841",
      sourceQuote: "Plan 841 vigente en 2026/27.",
    });
    expect(selected[2]?.sourceUrl).toBeNull();
  });

  it("offers only the current version of a plan", () => {
    const version = {
      degreeId: degreeA,
      code: "841",
      validFrom: null,
      validUntil: null,
      validAcademicYear: "2026-27",
      sourceUrl: "https://example.test/841",
      sourceQuote: "Plan 841 · 2026-27.",
    };
    expect(
      selectReviewPlans({
        institutionId: institutionA,
        centres,
        degrees,
        plans: [
          { ...version, id: "first", previousId: null },
          { ...version, id: "second", previousId: "first" },
          { ...version, id: "third", previousId: "second" },
        ],
      }).map(({ id }) => id),
    ).toEqual(["third"]);
  });

  it("formats academic-year and date labels distinctly and disambiguates duplicate labels with ID", () => {
    const selected = selectReviewPlans({
      institutionId: institutionA,
      centres,
      degrees,
      plans: [
        {
          id: "plan-year-b",
          degreeId: degreeA,
          code: "841",
          validFrom: null,
          validUntil: null,
          validAcademicYear: "2026-27",
          sourceUrl: "https://example.test/841-v2",
          sourceQuote: "Plan 841 · 2026-27 versión 2.",
        },
        {
          id: "plan-year-a",
          degreeId: degreeA,
          code: "841",
          validFrom: null,
          validUntil: null,
          validAcademicYear: "2026-27",
          sourceUrl: "https://example.test/841-v1",
          sourceQuote: "Plan 841 · 2026-27 versión 1.",
        },
        {
          id: "plan-date-range",
          degreeId: degreeA,
          code: "841",
          validFrom: "2025-09-01",
          validUntil: "2026-08-31",
          validAcademicYear: null,
          sourceUrl: "https://example.test/841-dates",
          sourceQuote: "Plan 841 por fechas.",
        },
        {
          id: "plan-date-open",
          degreeId: degreeNoCentre,
          code: "2034",
          validFrom: "2026-09-01",
          validUntil: null,
          validAcademicYear: null,
          sourceUrl: "https://example.test/2034",
          sourceQuote: "Plan 2034 abierto.",
        },
      ],
    });

    const formatted = formatReviewPlanChoices(selected, reviewLabels());
    expect(
      formatted.map(({ id, displayLabel }) => ({ id, displayLabel })),
    ).toEqual([
      {
        id: "plan-date-range",
        displayLabel:
          "Grado Alfa · 841 · Centro Norte · Vigencia del 2025-09-01 al 2026-08-31",
      },
      {
        id: "plan-year-a",
        displayLabel:
          "Grado Alfa · 841 · Centro Norte · Vigencia en el curso 2026-27 · ID plan-year-a",
      },
      {
        id: "plan-year-b",
        displayLabel:
          "Grado Alfa · 841 · Centro Norte · Vigencia en el curso 2026-27 · ID plan-year-b",
      },
      {
        id: "plan-date-open",
        displayLabel:
          "Grado Beta · 2034 · Centro sin registrar · Vigencia desde el 2026-09-01",
      },
    ]);
  });

  it("keeps team plan messages free of prohibited academic approval terms", () => {
    const prohibited = /\b(aprobad[oa]s?|convalidad[oa]s?|reconocid[oa]s?)\b/i;
    const namespaces = [
      messages.Institutions,
      messages.InstitutionFields,
      messages.InstitutionErrors,
      messages.Rules,
      messages.ReviewQueue,
      messages.ReviewCoverage,
    ];
    for (const namespace of namespaces) {
      for (const text of Object.values(namespace)) {
        expect(text).not.toMatch(prohibited);
      }
    }
  });

  it("keeps review-forms client bundle graph free of server-only and Node dependencies", () => {
    const revisionDir = import.meta.dirname;
    const reviewFormsPath = join(revisionDir, "review-forms.tsx");
    const planChoicesPath = join(revisionDir, "plan-choices.ts");
    const planOptionsPath = join(revisionDir, "plan-options.ts");
    const sourceLinkPath = resolve(revisionDir, "../source-link.ts");
    const planValidityPath = resolve(revisionDir, "../plan-validity.ts");

    const root = parseModule(reviewFormsPath);
    expect(root.directives).toContain("use client");

    const { visitedLocal, externalSpecifiers } =
      collectClientRuntimeGraph(reviewFormsPath);

    expect(visitedLocal.has(planChoicesPath)).toBe(true);
    expect(visitedLocal.has(planValidityPath)).toBe(true);
    expect(visitedLocal.has(planOptionsPath)).toBe(false);
    expect(visitedLocal.has(sourceLinkPath)).toBe(false);

    const forbiddenExternals = [...externalSpecifiers].filter(
      (specifier) =>
        isBuiltin(specifier) ||
        specifier.startsWith("@ea/") ||
        specifier === "pg" ||
        specifier.startsWith("pg/") ||
        specifier === "drizzle-orm" ||
        specifier.startsWith("drizzle-orm/"),
    );
    expect(forbiddenExternals).toEqual([]);
  });
});
