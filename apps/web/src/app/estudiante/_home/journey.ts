import type { AnalysisStatus } from "@ea/engine";
import type { MobilityPeriod } from "@ea/mobility";
import { destinationTabs, type TabMetric } from "./destinations";
import { formatAcademicYear } from "./hero";
import { planIssue } from "./missing-guides";
import { coursesToJoin, pendingCourses } from "./pending";
import type { Decimal, NoFigure, StudentHome } from "./types";

/**
 * Stages of the route for the destination in focus (M6-19). Only stages the
 * platform has data for: it does not know whether the student applied, was
 * accepted or signed anything, so the route ends at the saved proposal.
 */

export type StageStatus = "hecho" | "actual" | "pendiente";

export type AnalysisStage =
  | "analizado"
  | "a_revisar"
  | Exclude<TabMetric["kind"], "resultado" | "sin_candidatas" | NoFigure>;

export type Stage = { status: StageStatus; href: string } & (
  | {
      key: "perfil";
      academicYear: string | null;
      period: MobilityPeriod;
    }
  | {
      key: "asignaturas";
      count: number;
      /** What has to be reviewed is the plan, not the selection. */
      planUnknown: boolean;
      /** Only when every course has credits in the same system. */
      credits: { total: Decimal; system: string } | null;
    }
  | { key: "analisis"; state: AnalysisStage }
  | {
      key: "propuesta";
      state: "sin_empezar" | "borrador" | "con_cambios" | "guardada";
      version: number | null;
      /** Courses still to decide: a saved version does not close them. */
      pending: number;
      /** Neither to decide nor in the draft yet. */
      toJoin: number;
    }
);

function analysisStage(
  metric: TabMetric,
  status: AnalysisStatus | undefined,
): AnalysisStage {
  if (metric.kind === "fuera_plan" || metric.kind === "plan_desconocido")
    return metric.kind;
  // First of all, as in the next step: what it says may no longer hold.
  if (status === "needs_review") return "a_revisar";
  return "review" in metric ? "analizado" : metric.kind;
}

function proposalStage(home: StudentHome) {
  const p = home.proposal;
  const version = p?.versions.at(-1)?.versionNumber ?? null;
  // An empty draft cannot be saved, even if an earlier version was.
  if (!p || p.blockCount === 0)
    return { state: "sin_empezar", version } as const;
  if (version === null) return { state: "borrador", version } as const;
  return {
    state: p.hasUnversionedChanges ? "con_cambios" : "guardada",
    version,
  } as const;
}

/** Null until there is a destination in focus: the first visit has its own route. */
export function journeyStages(home: StudentHome): Stage[] | null {
  const tab = destinationTabs(home).find((d) => d.current);
  if (home.state !== "en_marcha" || !home.context || !home.origin || !tab)
    return null;
  const { courses, creditsTotal, creditsSystem } = home.origin;
  const issue = planIssue(courses);
  const planUnknown = issue === "plan_desconocido";
  const proposal = proposalStage(home);
  const pending = pendingCourses(home).length;
  const toJoin = coursesToJoin(home).ready;
  const latest = home.destinations.find(
    (d) => d.institutionId === tab.id,
  )?.analysis;
  const analysisId = latest?.id;
  const analysis = analysisStage(tab.metric, latest?.status);

  const done = [
    true,
    issue === null,
    analysis === "analizado",
    proposal.state === "guardada" && pending === 0 && toJoin === 0,
  ];
  const current = done.indexOf(false);
  const status = (index: number): StageStatus =>
    index === current ? "actual" : done[index] ? "hecho" : "pendiente";

  return [
    {
      key: "perfil",
      status: status(0),
      href: "/estudiante/contexto",
      academicYear: home.context.academicYear
        ? formatAcademicYear(home.context.academicYear)
        : null,
      period: home.context.period,
    },
    {
      key: "asignaturas",
      status: status(1),
      href: planUnknown ? "/estudiante/contexto" : "/estudiante/asignaturas",
      count: courses.length,
      planUnknown,
      credits:
        creditsSystem && courses.every((c) => c.credits !== null)
          ? { total: creditsTotal, system: creditsSystem }
          : null,
    },
    {
      key: "analisis",
      status: status(2),
      href: analysisId
        ? `/estudiante/analisis/${analysisId}`
        : "/estudiante/analisis",
      state: analysis,
    },
    {
      key: "propuesta",
      status: status(3),
      href: home.proposal
        ? `/estudiante/propuestas/${home.proposal.draftId}`
        : "/estudiante/propuestas",
      ...proposal,
      pending,
      toJoin,
    },
  ];
}
