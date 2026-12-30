import type { CellStatus } from "../_home/matrix";
import { hasMissingGuides } from "../_home/missing-guides";
import { pendingCourses } from "../_home/pending";
import type { StudentHome } from "../_home/types";
import { say } from "./say";
import type { Ask, Explanation, Intent, Suggestion } from "./types";

/**
 * Questions worth asking now, from the student's own situation. None is
 * offered when its answer would only be «no data».
 */

const t = say.erasmo;

export const ask = (
  intent: Intent,
  label: string,
  more: Omit<Ask, "intent"> = {},
): Suggestion => ({ label, ask: { intent, ...more } });

export const askWhy = (
  course: { courseId: string; title: string },
  status: CellStatus,
  destinationId: string,
) =>
  ask("why", t("askWhy", { course: course.title, status }), {
    courseId: course.courseId,
    destinationId,
  });

function candidates(home: StudentHome): Partial<Record<Intent, Suggestion>> {
  const focusId = home.focus.destinationId;
  const found: Partial<Record<Intent, Suggestion>> = {
    next: ask("next", t("askNext")),
    abilities: ask("abilities", t("askAbilities")),
    decision: ask("decision", t("askDecision")),
  };
  if (home.state === "sin_contexto") return found;
  found.rules = ask("rules", t("askRules"));
  if (home.state === "sin_asignaturas") return found;
  found.guides = ask("guides", t("askGuides"));
  found.credits = ask("credits", t("askCredits"));
  if (home.state === "sin_destinos") return found;

  const focus = home.destinations.find((d) => d.institutionId === focusId);
  if (focusId && focus) {
    const [pending] = pendingCourses(home);
    if (pending) found.why = askWhy(pending, pending.kind, focusId);
    if (focus.totals) {
      found.fit = ask("fit", t("askFit", { destination: focus.name }), {
        destinationId: focusId,
      });
      found.questions = ask("questions", t("askQuestions"), {
        destinationId: focusId,
      });
    }
  }
  found.proposal = ask("proposal", t("askProposal"));
  found.analysis = ask("analysis", t("askAnalysis"));
  if (home.deadlines.length > 0)
    found.deadlines = ask("deadlines", t("askDeadlines"));
  const ready = home.destinations.filter((d) => d.totals?.comparable);
  const [first, second] = ready;
  if (first && second)
    found.compare =
      ready.length === 2
        ? ask(
            "compare",
            t("askCompare", { first: first.name, second: second.name }),
            {
              destinationId: first.institutionId,
              otherId: second.institutionId,
            },
          )
        : ask("compare", t("askCompareAll"));
  return found;
}

/** What usually comes after an answer, among what makes sense now. */
export function afterwards(
  home: StudentHome,
  order: readonly Intent[],
  count = 2,
): Suggestion[] {
  const all = candidates(home);
  return [...new Set(order)]
    .flatMap((intent) => all[intent] ?? [])
    .slice(0, count);
}

/** Under the bar of the home: the state of the student decides which. */
export const homeSuggestions = (home: StudentHome): Suggestion[] =>
  afterwards(
    home,
    [
      "next",
      "why",
      ...(hasMissingGuides(home) ? (["guides"] as const) : []),
      "compare",
      "deadlines",
      "proposal",
      "abilities",
    ],
    3,
  );

const BY_SCREEN: readonly (readonly [RegExp, readonly Intent[]])[] = [
  [/^\/estudiante\/comparar/, ["compare", "fit", "deadlines"]],
  [/^\/estudiante\/plan/, ["proposal", "why", "credits"]],
  [/^\/estudiante\/asignaturas/, ["guides", "credits", "next"]],
  [/^\/estudiante\/analisis/, ["why", "analysis", "questions"]],
  [
    /^\/estudiante\/(propuestas|documentos)/,
    ["proposal", "questions", "decision"],
  ],
  [/^\/estudiante\/plazos/, ["deadlines", "next", "decision"]],
  [/^\/(estudiante\/fuentes|catalogo)/, ["guides", "rules", "decision"]],
];

export function screenSuggestions(
  home: StudentHome,
  path: string,
): Suggestion[] {
  const order = BY_SCREEN.find(([pattern]) => pattern.test(path))?.[1];
  return order
    ? afterwards(home, [...order, "next", "abilities"], 3)
    : homeSuggestions(home);
}

/** Beside a question without an answer: what is known of the same subject. */
export function closeTo(
  home: StudentHome,
  near: readonly Intent[],
): Suggestion[] {
  const explained = (explanation: Explanation) =>
    ask("explain", t("askExplain", { about: explanation }), { explanation });
  const about: Partial<Record<Intent, Suggestion[]>> = {
    proposal: [explained("agreementSigns"), explained("agreementChanges")],
    credits: [explained("credits")],
    missing: [explained("credits")],
    fit: [explained("uncovered")],
    guides: [explained("guideChanged")],
  };
  const of = near.flatMap((intent) => [
    ...afterwards(home, [intent], 1),
    ...(about[intent] ?? []),
  ]);
  const all = [
    ...of,
    ...afterwards(home, ["next", "proposal", "abilities"], 3),
  ];
  return all
    .filter((s, i) => all.findIndex((x) => x.label === s.label) === i)
    .slice(0, 3);
}
