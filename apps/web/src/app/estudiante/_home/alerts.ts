import type { HomeAlert, StudentHome } from "./types";

/**
 * View model of block 2 of the student home (M6-04): the alerts strip. An
 * alert that is already the next step is left out, so the home never says
 * the same thing twice (critique of the first prototype). Texts live in
 * messages/es.json (StudentHomeTodo).
 */
export type AlertView =
  | {
      kind: "plazo";
      key: string;
      label: string;
      days: number;
      /** ISO day of the deadline: it is shown as a date, not as a step. */
      date: string;
      href: string | null;
    }
  | { kind: "guia_cambiada"; key: string; destination: string; href: string }
  | {
      kind: "guias_incompletas";
      key: string;
      destination: string;
      coverage: "parcial" | "sin_guias";
      href: string;
    };

function isNextStep(alert: HomeAlert, home: StudentHome): boolean {
  const step = home.nextStep;
  if (alert.kind === "guia_cambiada" && step.rule === "revisar_guia_cambiada")
    return step.analysisId === alert.analysisId;
  if (alert.kind === "guias_incompletas" && step.rule === "sin_guias_destino")
    return step.destinationId === alert.destinationId;
  return false;
}

export function httpUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export function alertsView(home: StudentHome): AlertView[] {
  const nameOf = (id: string) =>
    home.destinations.find((d) => d.institutionId === id)?.name ?? "";
  return home.alerts
    .filter((alert) => !isNextStep(alert, home))
    .map((alert): AlertView => {
      if (alert.kind === "plazo")
        return {
          kind: "plazo",
          key: `plazo:${alert.deadline.key}`,
          label: alert.deadline.label,
          days: alert.deadline.daysLeft ?? 0,
          date: alert.deadline.endsAt ?? "",
          href: httpUrl(alert.deadline.sourceUrl),
        };
      if (alert.kind === "guia_cambiada")
        return {
          kind: "guia_cambiada",
          key: `guia:${alert.analysisId}`,
          destination: nameOf(alert.destinationId),
          href: `/estudiante/analisis/${alert.analysisId}`,
        };
      return {
        kind: "guias_incompletas",
        key: `cobertura:${alert.destinationId}`,
        destination: nameOf(alert.destinationId),
        coverage: alert.coverage,
        href: "/estudiante/comparar",
      };
    });
}
