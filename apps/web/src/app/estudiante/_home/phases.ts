import type { MobilityPeriod } from "@ea/mobility";
import { STUDENT_DEADLINES_PATH } from "../shell/navigation";
import { type AnalysisStage, journeyStages, type Stage } from "./journey";
import type { StudentHome } from "./types";

/** What a step of the first phase still needs (M6-29). */
export type MissingStep =
  | "asignaturas"
  | "plan"
  | "analisis"
  | "terminar_analisis"
  | "repetir_analisis"
  | "revisar_analisis"
  | "evaluacion"
  | "guia"
  | "guias_destino"
  | "comparar_creditos"
  | "propuesta"
  | "guardar_propuesta"
  | "asignaturas_pendientes"
  | "unir_asignaturas";

/** An analysis that exists is never called missing: each state says why. */
const MISSING_ANALYSIS: Record<
  Exclude<AnalysisStage, "analizado">,
  MissingStep
> = {
  sin_analisis: "analisis",
  analizando: "terminar_analisis",
  fallido: "repetir_analisis",
  sin_comparar: "repetir_analisis",
  a_revisar: "revisar_analisis",
  parcial: "evaluacion",
  sin_guias: "guia",
  sin_guias_destino: "guias_destino",
  fuera_plan: "comparar_creditos",
  plan_desconocido: "comparar_creditos",
};

function missingStep(stage: Stage): MissingStep[] {
  if (stage.status === "hecho") return [];
  switch (stage.key) {
    case "perfil":
      return [];
    case "asignaturas":
      return [stage.planUnknown ? "plan" : "asignaturas"];
    case "analisis":
      return stage.state === "analizado" ? [] : [MISSING_ANALYSIS[stage.state]];
    case "propuesta":
      if (stage.state === "sin_empezar") return ["propuesta"];
      if (stage.pending > 0 || stage.state !== "guardada")
        return [
          ...(stage.pending > 0 ? (["asignaturas_pendientes"] as const) : []),
          ...(stage.state === "guardada"
            ? []
            : (["guardar_propuesta"] as const)),
        ];
      return stage.toJoin > 0 ? ["unir_asignaturas"] : [];
  }
}

/**
 * The five phases of a mobility, along the bottom of the main piece of the
 * home (M6-23). The platform works on the first one and never claims to know
 * whether the student applied, signed or left: the others only show what has
 * a source (the application deadline) or what the student chose (the period).
 */
export type Phase =
  | {
      key: "elegir";
      current: true;
      href: string;
      done: number;
      steps: number;
      missing: MissingStep[];
    }
  | {
      key: "solicitar";
      href: string;
      date: { endsAt: string; closed: boolean } | null;
    }
  | { key: "acordar"; href: string }
  | { key: "vivir"; period: MobilityPeriod }
  | { key: "volver" };

export function phasesOf(home: StudentHome): Phase[] | null {
  const stages = journeyStages(home);
  if (!stages || !home.context) return null;
  const pending = stages.find((s) => s.status === "actual");
  return [
    {
      key: "elegir",
      current: true,
      href: (pending ?? stages[stages.length - 1])?.href ?? "/estudiante",
      done: stages.filter((s) => s.status === "hecho").length,
      steps: stages.length,
      missing: stages.flatMap(missingStep),
    },
    {
      key: "solicitar",
      href: STUDENT_DEADLINES_PATH,
      date: home.application ?? null,
    },
    { key: "acordar", href: "/estudiante/propuestas" },
    { key: "vivir", period: home.context.period },
    { key: "volver" },
  ];
}
