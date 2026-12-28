import type { getTranslations } from "next-intl/server";
import { destinationTabs } from "../_home/destinations";
import { formatCredits } from "../_home/hero";
import { cellHref, matrixView } from "../_home/matrix";
import type { StudentHome } from "../_home/types";
import type { SearchIndex } from "./commands";
import { STUDENT_COURSES_PATH } from "./navigation";

type Copy<N extends "StudentCommands" | "StudentHomeEvidence"> = Awaited<
  ReturnType<typeof getTranslations<N>>
>;

/**
 * The student's own destinations and courses for the search, the same on every
 * page. The frame already reads the home for the foot of its menu, so this
 * asks for nothing else, and only the names, the status and the links travel.
 */
export function searchIndex(
  home: StudentHome,
  t: Copy<"StudentCommands">,
  status: Copy<"StudentHomeEvidence">,
): SearchIndex {
  if (home.state === "sin_contexto" || home.state === "sin_asignaturas")
    return { commands: [], courses: [], destinations: [], status: [] };
  if (home.state === "sin_destinos")
    return {
      // Without a destination there is no result to open yet.
      commands: (home.origin?.courses ?? []).map((course) => ({
        id: `course:${course.courseId}`,
        group: "asignaturas",
        label: course.title,
        href: STUDENT_COURSES_PATH,
        keywords: [course.code],
      })),
      courses: [],
      destinations: [],
      status: [],
    };
  const view = matrixView(home);
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  const index: SearchIndex = {
    commands: [],
    courses: view.rows.map((r) => [r.courseId, r.title, r.code]),
    destinations: view.columns.map((c) => [c.id, c.name]),
    status: view.rows.map((r) =>
      r.cells.map((c) => status("status", { value: c.status })),
    ),
  };
  for (const tab of destinationTabs(home)) {
    const d = home.destinations.find((x) => x.institutionId === tab.id);
    index.commands.push({
      id: `destination:${tab.id}`,
      group: "destinos",
      label: tab.name,
      hint:
        tab.metric.kind === "resultado"
          ? t("destinationHint", {
              recommended: formatCredits(tab.metric.recommended),
              total: formatCredits(tab.metric.total),
            })
          : status("status", {
              value:
                tab.metric.kind === "parcial" ? "sin_evaluar" : tab.metric.kind,
            }),
      href: tab.href,
      keywords: d ? [d.code, d.country] : [],
    });
  }
  if (focus)
    for (const row of view.rows)
      index.commands.push({
        id: `course:${row.courseId}`,
        group: "asignaturas",
        label: row.title,
        hint: t("courseHint", { destination: focus.name }),
        href: cellHref(focus.institutionId, row.courseId),
        keywords: [row.code],
        reveal: true,
      });
  return index;
}
