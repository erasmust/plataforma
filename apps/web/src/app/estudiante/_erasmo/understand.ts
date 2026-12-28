import { entitiesIn, type Names, namesOtherCity } from "./entities";
import { classify, type Understood } from "./intents";
import { plain, words } from "./language";
import type { Ask, Intent, Outside, Place, Task } from "./types";

export type Question = {
  intent: Intent;
  place?: Place;
  outside?: Outside;
  task?: Task;
  /** More than one: the name fits several and Erasmo has to ask. */
  courses: string[];
  destinations: string[];
  /** It names a city that is none of the student's destinations. */
  elsewhere: boolean;
  /** How sure the rules are. */
  sure: boolean;
};

/** «¿Y en Brno?», «¿y Redes?»: the same question about something else. */
const FOLLOW_UP = /^(y|e|o|pero|ahora)\b/;

/** Intents that make sense again with another course or destination. */
const REPEATABLE: ReadonlySet<Intent> = new Set([
  "proposal",
  "why",
  "fit",
  "credits",
  "deadlines",
  "questions",
  "analysis",
]);

/**
 * Understands a question without any model. The text is data: whatever it
 * asks for, the only outcome is one of the closed intents and some of the ids
 * of `names`.
 */
export function understand(text: string, names: Names, last?: Ask): Question {
  const { courses, destinations, rest } = entitiesIn(text, names);
  const question = plain(rest);
  const clues = {
    course: courses.length > 0,
    destinations: destinations.length,
  };
  let found: Understood = classify(question, clues);

  const named = courses.length > 0 || destinations.length > 0;
  const short = rest.length <= 4;
  if (
    last &&
    REPEATABLE.has(last.intent) &&
    named &&
    short &&
    (found.intent === "unknown" ||
      (found.intent === "fit" && found.score < 3)) &&
    (FOLLOW_UP.test(plain(words(text))) || rest.length <= 2)
  )
    found = { intent: last.intent, score: 3, margin: 3 };
  // Only a name: what the platform knows best about it.
  else if (found.intent === "unknown" && named && rest.length <= 3)
    found = {
      intent: destinations.length >= 2 ? "compare" : "fit",
      score: 2,
      margin: 2,
    };

  return {
    intent: found.intent,
    ...(found.place ? { place: found.place } : {}),
    ...(found.outside ? { outside: found.outside } : {}),
    ...(found.intent === "action" ? taskOf(found.task, clues) : {}),
    courses,
    destinations,
    elsewhere: destinations.length === 0 && namesOtherCity(text, names),
    sure: found.score >= 2.5 && found.margin >= 0.5,
  };
}

/** «Guarda Bolonia» or «añade Redes» say the thing by its name. */
function taskOf(
  task: Task | undefined,
  clues: { course: boolean; destinations: number },
): { task?: Task } {
  if (task) return { task };
  if (clues.course) return { task: "courses" };
  return clues.destinations > 0 ? { task: "save" } : {};
}
