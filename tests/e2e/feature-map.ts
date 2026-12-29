import { readdirSync } from "node:fs";
import { join } from "node:path";
import { isValidEvidenceName } from "./evidence.ts";

export type JourneyActor = "visitor" | "student" | "team";

export type FeatureMapCoverage =
  | {
      readonly status: "covered";
      /** Spec file name inside tests/e2e/. */
      readonly spec: string;
      /** Exact Playwright test title inside the spec file. */
      readonly testName: string;
      /** Stable local evidence capture name when this journey records one. */
      readonly evidenceName?: string;
    }
  | {
      readonly status: "excluded";
      readonly reason: string;
    };

export type FeatureMapEntry = {
  /** Next.js App Router route pattern derived from apps/web/src/app/<route>/page.tsx. */
  readonly route: string;
  /** Primary actor for the main journey exercised on this route. */
  readonly actor: JourneyActor;
} & FeatureMapCoverage;

export type FeatureMapValidationIssue =
  | { readonly kind: "duplicate-route"; readonly route: string }
  | {
      readonly kind: "duplicate-evidence";
      readonly route: string;
      readonly evidenceName: string;
    }
  | {
      readonly kind: "invalid-evidence-name";
      readonly route: string;
      readonly evidenceName: string;
    }
  | { readonly kind: "missing-route"; readonly route: string }
  | { readonly kind: "unknown-route"; readonly route: string }
  | {
      readonly kind: "missing-spec";
      readonly route: string;
      readonly spec: string;
    }
  | {
      readonly kind: "missing-test";
      readonly route: string;
      readonly spec: string;
      readonly testName: string;
    }
  | { readonly kind: "empty-exclusion-reason"; readonly route: string };

export const FEATURE_MAP: readonly FeatureMapEntry[] = [
  {
    route: "/",
    actor: "visitor",
    status: "covered",
    spec: "landing-hero.spec.ts",
    testName: "the descending entrance respects the system motion preference",
  },
  {
    route: "/catalogo",
    actor: "visitor",
    status: "covered",
    spec: "public-catalog.spec.ts",
    testName: "a visitor can browse current editions and their original guides",
  },
  {
    route: "/catalogo/[institutionId]",
    actor: "visitor",
    status: "covered",
    spec: "public-catalog.spec.ts",
    testName: "a visitor can browse current editions and their original guides",
  },
  {
    route: "/catalogo/[institutionId]/[degreeId]",
    actor: "visitor",
    status: "covered",
    spec: "public-catalog.spec.ts",
    testName: "a visitor can browse current editions and their original guides",
  },
  {
    route: "/cuenta/eliminada",
    actor: "visitor",
    status: "covered",
    spec: "visitor-and-student.spec.ts",
    testName:
      "a user can delete their account on request from security settings (S-07)",
  },
  {
    route: "/cuenta/seguridad",
    actor: "student",
    status: "covered",
    spec: "visitor-and-student.spec.ts",
    testName:
      "a user can delete their account on request from security settings (S-07)",
  },
  {
    route: "/entrar",
    actor: "visitor",
    status: "covered",
    spec: "visitor-and-student.spec.ts",
    testName: "the sign-in form reports empty fields accessibly",
  },
  {
    route: "/entrar/verificacion",
    actor: "team",
    status: "covered",
    spec: "team.spec.ts",
    testName: "signing in again asks for the second factor",
  },
  {
    route: "/equipo",
    actor: "team",
    status: "covered",
    spec: "team.spec.ts",
    testName:
      "a team member must enable two-factor before entering the back-office",
  },
  {
    route: "/equipo/cobertura",
    actor: "team",
    status: "covered",
    spec: "review-backoffice.spec.ts",
    testName:
      "team with MFA reviews guides, publishes to the public catalog and checks coverage",
  },
  {
    route: "/equipo/coste",
    actor: "team",
    status: "covered",
    spec: "ai-cost.spec.ts",
    testName:
      "team with MFA inspects /equipo/coste with metrics, runs table, no prompt texts, and WCAG 2.2 AA compliance",
  },
  {
    route: "/equipo/fuentes",
    actor: "team",
    status: "covered",
    spec: "review-backoffice.spec.ts",
    testName:
      "team with MFA reviews guides, publishes to the public catalog and checks coverage",
  },
  {
    route: "/equipo/instituciones",
    actor: "team",
    status: "covered",
    spec: "institutions.spec.ts",
    testName:
      "global team with 2FA can curate sourced institutions and their academic records",
  },
  {
    route: "/equipo/instituciones/[seccion]",
    actor: "team",
    status: "covered",
    spec: "institutions.spec.ts",
    testName:
      "global team with 2FA can curate sourced institutions and their academic records",
  },
  {
    route: "/equipo/normas",
    actor: "team",
    status: "covered",
    spec: "rules.spec.ts",
    testName: "global team with 2FA can curate and publish sourced rules",
  },
  {
    route: "/equipo/revision",
    actor: "team",
    status: "covered",
    spec: "review-backoffice.spec.ts",
    testName:
      "team with MFA reviews guides, publishes to the public catalog and checks coverage",
  },
  {
    route: "/estudiante",
    actor: "student",
    status: "covered",
    spec: "student-home.spec.ts",
    testName:
      "after the profile, one main action and the route to the destinations, in light and dark",
    evidenceName: "student-home-new-account",
  },
  {
    route: "/estudiante/[...unknown]",
    actor: "student",
    status: "covered",
    spec: "student-shell.spec.ts",
    testName: "an unknown address says so in Spanish and offers a way out",
  },
  {
    route: "/estudiante/analisis",
    actor: "student",
    status: "covered",
    spec: "student-analysis.spec.ts",
    testName:
      "student launches an analysis, sees progress, reads verified evidence and doubts with WCAG 2.2 AA, and another student gets 403",
  },
  {
    route: "/estudiante/analisis/[analysisId]",
    actor: "student",
    status: "covered",
    spec: "student-analysis.spec.ts",
    testName:
      "student launches an analysis, sees progress, reads verified evidence and doubts with WCAG 2.2 AA, and another student gets 403",
  },
  {
    route: "/estudiante/asignaturas",
    actor: "student",
    status: "covered",
    spec: "student-courses.spec.ts",
    testName:
      "enforces degree/plan accreditation, search/filters/credits/modals, concurrency protection, empty confirmation, legacy fragment, and flow to Explorer",
  },
  {
    route: "/estudiante/plan",
    actor: "student",
    status: "covered",
    spec: "student-plan.spec.ts",
    testName:
      "the semester joins what the analysis offers, undoes it and keeps what is joined by hand unevaluated",
  },
  {
    route: "/estudiante/comparar",
    actor: "student",
    status: "covered",
    spec: "student-comparison.spec.ts",
    testName:
      "student compares studied destinations with viability, unknown metadata kept as No confirmado, sourced deadlines, WCAG 2.2 AA, and private isolation",
  },
  {
    route: "/estudiante/comparar/mapa",
    actor: "student",
    status: "covered",
    spec: "student-destinations.spec.ts",
    testName:
      "the map says in which countries a course fits, with the list beside it (M7-05)",
  },
  {
    route: "/estudiante/comparar/guardados",
    actor: "student",
    status: "covered",
    spec: "student-destinations.spec.ts",
    testName:
      "the saved destinations keep notes, up to three finalists and a way back (M6-25)",
  },
  {
    route: "/estudiante/comparar/frente-a-frente",
    actor: "student",
    status: "covered",
    spec: "student-destinations.spec.ts",
    testName:
      "the table shows how each course fits and compares destinations side by side by keyboard and on a phone (M6-20)",
  },
  {
    route: "/estudiante/contexto",
    actor: "student",
    status: "covered",
    spec: "student-context.spec.ts",
    testName:
      "completes step-by-step onboarding, error retry, course preservation, editing, deletion and student isolation",
  },
  {
    route: "/estudiante/documentos",
    actor: "student",
    status: "covered",
    spec: "student-documents.spec.ts",
    testName:
      "versions from deleted drafts stay searchable and accessible across viewports without exports",
  },
  {
    route: "/estudiante/fuentes",
    actor: "student",
    status: "covered",
    spec: "student-sources.spec.ts",
    testName:
      "each guide shows its facts, what is quoted from it and where it comes from",
  },
  {
    route: "/estudiante/fuentes/normas",
    actor: "student",
    status: "covered",
    spec: "student-sources.spec.ts",
    testName:
      "each rule shows its quote, whom it reaches and what the analyses found",
  },
  {
    route: "/estudiante/fuentes/tuyas",
    actor: "student",
    status: "covered",
    spec: "student-sources.spec.ts",
    testName:
      "the student sees which of their guides are there and never uploads one",
  },
  {
    route: "/estudiante/plazos",
    actor: "student",
    status: "covered",
    spec: "student-deadlines.spec.ts",
    testName:
      "one call across four destinations, full dates, evidence, filtering and keyboard access",
  },
  {
    route: "/estudiante/propuestas",
    actor: "student",
    status: "covered",
    spec: "student-proposals.spec.ts",
    testName:
      "student creates, edits, saves with conflict handling, versions, exports and deletes a proposal draft with WCAG 2.1 AA, and another student is refused",
    evidenceName: "student-proposal-unofficial-notice",
  },
  {
    route: "/estudiante/propuestas/[draftId]",
    actor: "student",
    status: "covered",
    spec: "student-proposals.spec.ts",
    testName:
      "student creates, edits, saves with conflict handling, versions, exports and deletes a proposal draft with WCAG 2.1 AA, and another student is refused",
  },
  {
    route: "/estudiante/propuestas/versiones/[versionId]",
    actor: "student",
    status: "covered",
    spec: "student-coordination-brief.spec.ts",
    testName:
      "the student takes one sheet to coordination and copies the questions already written (M6-34)",
  },
  {
    route: "/recuperar-contrasena",
    actor: "visitor",
    status: "covered",
    spec: "visitor-and-student.spec.ts",
    testName:
      "password recovery via email resets the password and rejects the old one (S-05)",
  },
  {
    route: "/registro",
    actor: "visitor",
    status: "covered",
    spec: "visitor-and-student.spec.ts",
    testName: "sign-up, email link and sign-out",
  },
  {
    route: "/registro/revisa-tu-correo",
    actor: "visitor",
    status: "covered",
    spec: "visitor-and-student.spec.ts",
    testName: "sign-up, email link and sign-out",
    evidenceName: "registration-check-email",
  },
  {
    route: "/restablecer-contrasena",
    actor: "visitor",
    status: "covered",
    spec: "visitor-and-student.spec.ts",
    testName:
      "password recovery via email resets the password and rejects the old one (S-05)",
  },
];

export function discoverAppRoutes(appDir: string): string[] {
  const routes: string[] = [];

  function walk(dir: string, segments: string[]): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const nextSegments = /^\([^)]+\)$/.test(entry.name)
          ? segments
          : [...segments, entry.name];
        walk(join(dir, entry.name), nextSegments);
      } else if (entry.isFile() && entry.name === "page.tsx") {
        routes.push(segments.length === 0 ? "/" : `/${segments.join("/")}`);
      }
    }
  }

  walk(appDir, []);
  return routes.sort();
}

export function validateFeatureMap(options: {
  entries: readonly FeatureMapEntry[];
  discoveredRoutes: readonly string[];
  specExists: (spec: string) => boolean;
  specHasTest: (spec: string, testName: string) => boolean;
}): FeatureMapValidationIssue[] {
  const issues: FeatureMapValidationIssue[] = [];
  const discoveredSet = new Set(options.discoveredRoutes);
  const seenRoutes = new Set<string>();
  const seenEvidence = new Set<string>();

  for (const entry of options.entries) {
    if (seenRoutes.has(entry.route)) {
      issues.push({ kind: "duplicate-route", route: entry.route });
      continue;
    }
    seenRoutes.add(entry.route);

    if (!discoveredSet.has(entry.route)) {
      issues.push({ kind: "unknown-route", route: entry.route });
    }

    if (entry.status === "excluded") {
      if (entry.reason.trim().length === 0) {
        issues.push({ kind: "empty-exclusion-reason", route: entry.route });
      }
      continue;
    }

    if (entry.evidenceName !== undefined) {
      if (!isValidEvidenceName(entry.evidenceName)) {
        issues.push({
          kind: "invalid-evidence-name",
          route: entry.route,
          evidenceName: entry.evidenceName,
        });
      } else if (seenEvidence.has(entry.evidenceName)) {
        issues.push({
          kind: "duplicate-evidence",
          route: entry.route,
          evidenceName: entry.evidenceName,
        });
      } else {
        seenEvidence.add(entry.evidenceName);
      }
    }

    if (!options.specExists(entry.spec)) {
      issues.push({
        kind: "missing-spec",
        route: entry.route,
        spec: entry.spec,
      });
    } else if (!options.specHasTest(entry.spec, entry.testName)) {
      issues.push({
        kind: "missing-test",
        route: entry.route,
        spec: entry.spec,
        testName: entry.testName,
      });
    }
  }

  for (const route of options.discoveredRoutes) {
    if (!seenRoutes.has(route)) {
      issues.push({ kind: "missing-route", route });
    }
  }

  return issues;
}
