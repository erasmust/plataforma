import { planHref } from "../plan/_plan/join";
import {
  formatCourseList,
  hasMissingGuides,
  missingGuideTitles,
  type PlanIssue,
  planIssue,
} from "./missing-guides";
import type {
  HomeDestinationTotals,
  NextStep,
  NoFigure,
  StudentHome,
} from "./types";

/**
 * View model of the first block of the student home (M6-04, block 1): the
 * headline about the destination in focus and the next step.
 * It only chooses which message to show and with which values; every text
 * lives in messages/es.json. Conditional credits are never counted as
 * recommended (ficha, sections 5.1 and 5.3).
 */

/** "2026-27" → "2026/27"; anything else is shown as stored. */
export function formatAcademicYear(value: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  return match ? `${match[1]}/${match[2]}` : value;
}

/** Exact decimal string → Spanish notation, without going through floats. */
export function formatCredits(value: string): string {
  const [whole = "0", fraction = ""] = value.split(".");
  const trimmed = fraction.replace(/0+$/, "");
  return trimmed ? `${whole},${trimmed}` : whole;
}

export type Headline =
  | { kind: "sin_contexto" }
  | { kind: "sin_asignaturas" }
  | { kind: "sin_destinos" }
  | { kind: "sin_analisis"; destination: string; coverage: Coverage }
  | { kind: "analizando"; destination: string; others: boolean }
  | { kind: "fallido"; destination: string }
  /** The analysis cannot be compared with today's credits (Motor rule). */
  | { kind: "sin_comparar"; destination: string; outdated: boolean }
  | { kind: PlanIssue; destination: string }
  /** Up to date, but with no figure to give; analysing again won't help. */
  | {
      kind: NoFigure;
      destination: string;
      partial: boolean;
      needsReview: boolean;
    }
  /** A chosen course has no published guide: analysing again won't help. */
  | { kind: "sin_guias"; destination: string; courses: string[] }
  /** The analysis had no guide of the destination to compare with. */
  | { kind: "sin_guias_destino"; destination: string; needsReview: boolean }
  | {
      kind: "parcial";
      destination: string;
      notEvaluated: string;
      total: string;
    }
  /** Finished, and no chosen course has a candidate. */
  | {
      kind: "sin_candidatas";
      destination: string;
      total: string;
      needsReview: boolean;
    }
  | {
      kind: "resultado";
      destination: string;
      recommended: string;
      conditional: string;
      notEvaluated: string;
      uncovered: string;
      uncoveredTitles: string[];
      total: string;
      system: string;
      needsReview: boolean;
    };

type Coverage = "disponible" | "parcial" | "sin_guias" | "desconocida";

/** The analysis found no candidate for any of the chosen courses. */
export function withoutCandidates(totals: HomeDestinationTotals): boolean {
  return [totals.recomendada, totals.condicional, totals.sinEvaluar].every(
    isZero,
  );
}

function isZero(value: string): boolean {
  return /^0+(\.0+)?$/.test(value);
}

export function headlineFor(home: StudentHome): Headline {
  if (home.state === "sin_contexto") return { kind: "sin_contexto" };
  if (home.state === "sin_asignaturas") return { kind: "sin_asignaturas" };
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  if (home.state === "sin_destinos" || !focus) return { kind: "sin_destinos" };

  const destination = focus.name;
  const issue = planIssue(home.origin?.courses);
  if (issue) return { kind: issue, destination };
  const analysis = focus.analysis;
  if (!analysis)
    return {
      kind: "sin_analisis",
      destination,
      coverage: focus.coverage ?? "desconocida",
    };
  if (analysis.status === "queued" || analysis.status === "running")
    return {
      kind: "analizando",
      destination,
      others: home.destinations.length > 1,
    };
  if (analysis.status === "failed" || !focus.totals)
    return { kind: "fallido", destination };

  const needsReview = analysis.status === "needs_review";
  if (focus.unread)
    return { kind: "sin_guias_destino", destination, needsReview };
  if (focus.totals.noFigure)
    return {
      kind: focus.totals.noFigure,
      destination,
      partial: analysis.isPartial,
      needsReview,
    };
  if (!focus.totals.comparable) {
    return hasMissingGuides(home) && !focus.repeatable
      ? { kind: "sin_guias", destination, courses: missingGuideTitles(home) }
      : {
          kind: "sin_comparar",
          destination,
          outdated: analysis.outdated ?? false,
        };
  }

  const total = home.origin?.creditsTotal ?? "0";
  if (analysis.isPartial)
    return {
      kind: "parcial",
      destination,
      notEvaluated: focus.totals.sinEvaluar,
      total,
    };

  if (withoutCandidates(focus.totals))
    return { kind: "sin_candidatas", destination, total, needsReview };

  const column = home.destinations.indexOf(focus);
  const uncoveredTitles = home.matrix
    .filter((row) => row.cells[column]?.kind === "sin_bloque")
    .map((row) => row.course.title);
  return {
    kind: "resultado",
    destination,
    recommended: focus.totals.recomendada,
    conditional: focus.totals.condicional,
    notEvaluated: focus.totals.sinEvaluar,
    uncovered: focus.totals.sinBloque,
    uncoveredTitles,
    total,
    system: home.origin?.creditsSystem ?? "",
    needsReview,
  };
}

/** Which of the optional sentences under a result headline apply. */
export function resultDetails(
  headline: Extract<Headline, { kind: "resultado" }>,
) {
  return {
    conditional: !isZero(headline.conditional),
    uncovered:
      !isZero(headline.uncovered) && headline.uncoveredTitles.length > 0,
    notEvaluated: !isZero(headline.notEvaluated),
    noneRecommended: isZero(headline.recommended),
  };
}

export type NextStepView = {
  rule: NextStep["rule"];
  /** Values for the message of the rule. */
  values: Record<string, string | number>;
  /** Always a page of the platform: a source is read from its own date. */
  href: string;
  /** The step is about another destination, so its button has to name it. */
  elsewhere: boolean;
  /** The primary action label depends on the rule and, for drafts, on whether one exists. */
  primaryLabel: NextStep["rule"] | "abrir_borrador" | "unir_a_mano";
};

function homeLink(destinationId: string, courseId?: string): string {
  const query = new URLSearchParams({ destino: destinationId });
  if (courseId) query.set("asignatura", courseId);
  return `/estudiante?${query.toString()}#evidencia`;
}

/** What the button of the home and «Te toca» say, from the same step. */
export function nextStepView(home: StudentHome): NextStepView {
  const step = home.nextStep;
  return {
    ...stepView(home, step),
    elsewhere:
      "destinationId" in step &&
      step.destinationId !== home.focus.destinationId,
  };
}

function stepView(
  home: StudentHome,
  step: NextStep,
): Omit<NextStepView, "elsewhere"> {
  const nameOf = (id: string) =>
    home.destinations.find((d) => d.institutionId === id)?.name ?? "";
  const courseOf = (id: string) =>
    home.origin?.courses.find((c) => c.courseId === id)?.title ?? "";
  const analysisOf = (id: string) =>
    home.destinations.find((d) => d.institutionId === id)?.analysis?.id ?? null;

  switch (step.rule) {
    case "completar_contexto":
      return {
        rule: step.rule,
        values: {},
        href: "/estudiante/contexto",
        primaryLabel: step.rule,
      };
    case "elegir_asignaturas":
      return {
        rule: step.rule,
        values: {},
        href: "/estudiante/asignaturas",
        primaryLabel: step.rule,
      };
    case "anadir_destinos":
      return {
        rule: step.rule,
        values: {},
        href: "/estudiante/comparar",
        primaryLabel: step.rule,
      };
    case "revisar_asignaturas":
      return {
        rule: step.rule,
        values: {},
        href: "/estudiante/asignaturas",
        primaryLabel: step.rule,
      };
    case "revisar_plan":
      return {
        rule: step.rule,
        values: {},
        href: "/estudiante/contexto",
        primaryLabel: step.rule,
      };
    case "falta_guia": {
      const courses = missingGuideTitles(home);
      return {
        rule: step.rule,
        values: { courses: formatCourseList(courses), count: courses.length },
        href: "/estudiante/asignaturas",
        primaryLabel: step.rule,
      };
    }
    case "sin_guias_destino":
      return {
        rule: step.rule,
        values: { destination: nameOf(step.destinationId) },
        href: "/estudiante/comparar",
        primaryLabel: step.rule,
      };
    case "revisar_guia_cambiada":
    case "repetir_analisis":
      return {
        rule: step.rule,
        values: {
          destination: nameOf(step.destinationId),
          why: ("why" in step && step.why) || "other",
        },
        href: `/estudiante/analisis/${step.analysisId}`,
        primaryLabel: step.rule,
      };
    case "analizar_destino":
    case "reintentar_analisis":
      return {
        rule: step.rule,
        values: {
          destination: nameOf(step.destinationId),
          joined: String(
            step.destinationId === home.focus.destinationId &&
              (home.proposal?.blockCount ?? 0) > 0,
          ),
        },
        href: "/estudiante/analisis",
        primaryLabel: step.rule,
      };
    case "esperar_analisis": {
      const analysisId = analysisOf(step.destinationId);
      return {
        rule: step.rule,
        values: {
          destination: nameOf(step.destinationId),
          outdated: String(step.outdated ?? false),
        },
        href: analysisId
          ? `/estudiante/analisis/${analysisId}`
          : "/estudiante/analisis",
        primaryLabel: step.rule,
      };
    }
    case "resolver_condicional":
    case "buscar_alternativa":
    case "comprobar_equivalencia":
      return {
        rule: step.rule,
        values: {
          destination: nameOf(step.destinationId),
          course: courseOf(step.courseId),
        },
        href: homeLink(step.destinationId, step.courseId),
        primaryLabel: step.rule,
      };
    case "crear_borrador": {
      const analysisId = analysisOf(step.destinationId);
      const focus = home.destinations.find(
        (d) => d.institutionId === step.destinationId,
      );
      const totals = focus?.totals;
      // It recommends nothing, so there is nothing to start a draft from.
      const partial = focus?.analysis?.isPartial === true && !step.draftId;
      const values = {
        destination: nameOf(step.destinationId),
        empty: partial
          ? "partial"
          : String(totals ? withoutCandidates(totals) : false),
      };
      if (partial)
        return {
          rule: step.rule,
          values,
          href: planHref(step.destinationId),
          primaryLabel: "unir_a_mano",
        };
      return {
        rule: step.rule,
        values,
        href: step.draftId
          ? `/estudiante/propuestas/${step.draftId}`
          : analysisId
            ? `/estudiante/propuestas?analysisId=${analysisId}`
            : "/estudiante/propuestas",
        primaryLabel: step.draftId ? "abrir_borrador" : step.rule,
      };
    }
    case "unir_asignaturas":
      return {
        rule: step.rule,
        values: {
          destination: nameOf(step.destinationId),
          count: step.count,
          version: home.proposal?.versions.at(-1)?.versionNumber ?? 0,
        },
        href: planHref(step.destinationId),
        primaryLabel: step.rule,
      };
    case "guardar_version":
    case "propuesta_al_dia":
      return {
        rule: step.rule,
        values: {
          destination: nameOf(step.destinationId),
          version: home.proposal?.versions.at(-1)?.versionNumber ?? 0,
          left: ("withoutGuide" in step && step.withoutGuide) || 0,
          older: String("older" in step && step.older === true),
        },
        href: `/estudiante/propuestas/${step.draftId}`,
        primaryLabel: step.rule,
      };
  }
}
