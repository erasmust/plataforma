import type { MobilityPeriod } from "@ea/mobility";
import { STUDENT_DEADLINES_PATH } from "../shell/navigation";
import { journeyStages } from "./journey";
import type { StudentHome } from "./types";

/**
 * The five phases of a mobility, along the bottom of the main piece of the
 * home (M6-23). The platform works on the first one and never claims to know
 * whether the student applied, signed or left: the others only show what has
 * a source (the application deadline) or what the student chose (the period).
 */
export type Phase =
  | { key: "elegir"; current: true; href: string; done: number; steps: number }
  | { key: "solicitar"; href: string; until: string | null }
  | { key: "acordar"; href: string }
  | { key: "vivir"; period: MobilityPeriod }
  | { key: "volver" };

export function phasesOf(home: StudentHome): Phase[] | null {
  const stages = journeyStages(home);
  if (!stages || !home.context) return null;
  const pending = stages.find((s) => s.status === "actual");
  const until =
    home.deadlines
      .filter((d) => d.applicationWindow && d.endsAt && d.endsAt >= home.asOf)
      .map((d) => d.endsAt as string)
      .sort()[0] ?? null;
  return [
    {
      key: "elegir",
      current: true,
      href: (pending ?? stages[stages.length - 1])?.href ?? "/estudiante",
      done: stages.filter((s) => s.status === "hecho").length,
      steps: stages.length,
    },
    { key: "solicitar", href: STUDENT_DEADLINES_PATH, until },
    { key: "acordar", href: "/estudiante/propuestas" },
    { key: "vivir", period: home.context.period },
    { key: "volver" },
  ];
}
