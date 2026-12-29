import type { StudentHome } from "../_home/types";
import { EXPLORER_PATH } from "../comparar/_explorer/paths";
import {
  STUDENT_CONTEXT_PATH,
  STUDENT_COURSES_PATH,
  STUDENT_ENGINE_PATH,
  STUDENT_PLAN_PATH,
} from "../shell/navigation";
import { say } from "./say";
import type { Guide, GuideKey, GuideStep } from "./types";

/**
 * The steps of what a student can be guided through. A step is done when the
 * data say so, never because it was clicked. The last one, downloading, leaves
 * no trace the home reads: the page ticks it when the file arrives.
 */

const t = say.erasmo;

/** What to point at. `data-erasmo` marks the controls without an id. */
export const TARGETS = {
  profile: "main form",
  courses: "#courses-search, #courses-list",
  save: "main [data-interest]",
  saveSecond: 'main [data-interest][aria-pressed="false"]',
  analyse: '[data-erasmo="analyse"], #destination-institution',
  analyses: "#contenido ul",
  join: "#por-que",
  version: '[data-erasmo="version"]',
  pdf: '[data-erasmo="pdf"]',
} as const;

const planOf = (destino?: string, asignatura?: string) => {
  const query = new URLSearchParams({
    ...(destino ? { destino } : {}),
    ...(asignatura ? { asignatura } : {}),
  }).toString();
  return query ? `${STUDENT_PLAN_PATH}?${query}` : STUDENT_PLAN_PATH;
};

export function guideFor(key: GuideKey, home: StudentHome): Guide {
  const focus = home.destinations.find(
    (d) => d.institutionId === home.focus.destinationId,
  );
  const { proposal } = home;
  const saved = home.destinations.length;
  const joined = (proposal?.blockCount ?? 0) > 0;
  const left = home.origin?.courses.find(
    (c) => !proposal?.courseIds.includes(c.courseId),
  );
  const plan = planOf(focus?.institutionId);
  const draft = proposal ? `/estudiante/propuestas/${proposal.draftId}` : plan;

  const profile: GuideStep = {
    key: "profile",
    label: t("stepProfile"),
    done: home.context !== null,
    href: STUDENT_CONTEXT_PATH,
    target: TARGETS.profile,
    tip: t("stepProfileTip"),
  };
  const courses: GuideStep = {
    key: "courses",
    label: t("stepCourses"),
    done: (home.origin?.courses.length ?? 0) > 0,
    href: STUDENT_COURSES_PATH,
    target: TARGETS.courses,
    tip: t("stepCoursesTip"),
  };
  const save: GuideStep = {
    key: "save",
    label: t("stepSave"),
    done: saved > 0,
    href: EXPLORER_PATH,
    target: TARGETS.save,
    tip: t("stepSaveTip"),
  };
  const analyse: GuideStep = {
    key: "analyse",
    label: t("stepAnalyse", { destination: focus?.name ?? "none" }),
    done: Boolean(focus?.analysis) && focus?.analysis?.status !== "failed",
    href: STUDENT_ENGINE_PATH,
    target: TARGETS.analyse,
    tip: t("stepAnalyseTip"),
  };
  const join: GuideStep = {
    key: "join",
    label: t("stepJoin"),
    done: joined,
    href: plan,
    target: TARGETS.join,
    tip: t("stepJoinTip"),
  };
  const steps: Record<GuideKey, GuideStep[]> = {
    courses: [profile, courses],
    save: [
      courses,
      save,
      {
        ...save,
        key: "second",
        label: t("stepSaveSecond"),
        done: saved > 1,
        target: TARGETS.saveSecond,
      },
    ],
    analyse: [
      courses,
      save,
      analyse,
      {
        key: "wait",
        label: t("stepWait"),
        done: Boolean(focus?.totals),
        href: STUDENT_ENGINE_PATH,
        target: TARGETS.analyses,
        tip: t("stepWaitTip"),
      },
    ],
    proposal: [
      analyse,
      join,
      {
        key: "rest",
        label: t("stepRest"),
        done: joined && left === undefined,
        href: planOf(focus?.institutionId, left?.courseId),
        target: TARGETS.join,
        tip: t("stepRestTip"),
      },
    ],
    pdf: [
      join,
      {
        key: "version",
        label: t("stepVersion"),
        done:
          proposal !== null &&
          proposal.versions.length > 0 &&
          !proposal.hasUnversionedChanges,
        href: draft,
        target: proposal ? TARGETS.version : TARGETS.join,
        tip: t("stepVersionTip"),
      },
      {
        key: "pdf",
        label: t("stepPdf"),
        done: false,
        href: draft,
        target: TARGETS.pdf,
        tip: t("stepPdfTip"),
      },
    ],
  };
  return { key, title: t("guideTitle", { guide: key }), steps: steps[key] };
}

/** The guide that solves a next step, when there is one. */
export function guideOfStep(home: StudentHome): GuideKey | null {
  switch (home.nextStep.rule) {
    case "completar_contexto":
    case "elegir_asignaturas":
    case "revisar_asignaturas":
      return "courses";
    case "anadir_destinos":
      return "save";
    case "analizar_destino":
      return "analyse";
    case "crear_borrador":
      return "proposal";
    case "guardar_version":
    case "propuesta_al_dia":
      return "pdf";
    default:
      return null;
  }
}
