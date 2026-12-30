import { type Entities, entitiesIn, type Names } from "./entities";
import { classify, dateOf, goneOn, type Understood } from "./intents";
import { fromEnglish, plain, words } from "./language";
import { covers } from "./scope";
import type {
  Ask,
  Aspect,
  Explanation,
  Intent,
  Outside,
  Place,
  Task,
} from "./types";

export type Question = Omit<Entities, "rest"> & {
  intent: Intent;
  place?: Place;
  outside?: Outside;
  task?: Task;
  explanation?: Explanation;
  /** Something else it asks in the same sentence. */
  also: Intent | null;
  /** «Allí», «¿y los plazos?»: it goes on about the same destination. */
  goesOn: boolean;
  /** Little more than a name, «en Brno»: the question before, about it. */
  onlyNames: boolean;
  /** «¿Y qué encaja en Brno?»: it asks for all, whatever came before. */
  asksForAll: boolean;
  /** «Esa asignatura», «¿y su guía?»: about the same course. */
  sameCourse: boolean;
  /** A button of the line that says what it is about. */
  change?: Ask["change"];
  /** Subjects it names, for when it is «unknown». */
  near: Intent[];
  /** The only close answer, which may not be what is asked. */
  perhaps?: true;
  /** The date asked for is that of the application. */
  applying?: true;
  /** A date of the Learning Agreement, without saying to do what with it. */
  agreementDates?: true;
  /** What it asks of a subject without data. */
  aspect?: Aspect;
  /** How sure the rules are. */
  sure: boolean;
};

/** «¿Y en Brno?», «¿y Redes?»: the same question about something else. */
const FOLLOW_UP = /^(y|e|o|pero|ahora)\b/;
const FOLLOWS = /^y\b/;
/** A follow-up, or a pronoun in the place of the subject. */
const GOES_ON = /^(y|e|o|pero|ahora|vale)\b|\b(lo|eso|esto)\b|(ar|er|ir)lo\b/;
/** «¿Y qué más encaja en Brno?», but not «¿y encaja en Brno?». */
const ASKS_FOR_ALL =
  /^((y|e|o|pero|ahora) )*(que|cuales|cuantas) (?!(tal|pasa|hay de)\b)/;
const THERE =
  /\b(alli|alla|ahi|(ese|este|dicho|mismo) (destino|sitio)|(esa|esta|misma) (universidad|ciudad))\b/;
const THAT_COURSE =
  /\b(esa|dicha|misma) (asignatura|materia)\b|^(y )?(la|su|sus|los|que) (guia|creditos)( tiene)?$|\bpor que (no )?(es|sale|esta) (condicional|recomendad[oa]|sin)\b/;

/** «¿Por qué?» and «¿cuántos créditos tiene?», right after a course. */
const OF_THE_SAME =
  /^((y|pero|vale|e|o) )*(eso |esto )?por que( no)?( eso| esto| motivo| razon)?( (la|lo) recomiendas?| encaja| sale| es asi| sale asi)?( en| alli| ahi| alla)?$|^((y|pero|vale|e|o) )*(cuantos|que) creditos (tiene|son|vale|suma)( en| alli| ahi| alla)?$|^((y|pero|vale|e|o) )*(la|su|sus|cual es su|donde esta su) (guia|creditos|temario)$/;

/** Around a name that is the whole answer: «la Universidade de Lisboa». */
const AROUND_A_NAME =
  /^((a|al|en|de|del|la|el|los|las|y|pues|vale|digo|me refiero|quiero decir|quise decir|esa|esta|sobre|con|por|para|universi[a-z]*|univerz[a-z]*) ?)*$/;

/** Intents that make sense again with another course or destination. */
const REPEATABLE: ReadonlySet<Intent> = new Set([
  "proposal",
  "why",
  "fit",
  "guides",
  "credits",
  "missing",
  "questions",
  "analysis",
]);

/** What each part of a sentence asks, when the rules are sure of it. */
function partsOf(text: string, names: Names): Intent[] {
  const parts = text.split(/[?¿;,.!]|\s(?:y|e|pero|ademas|además)\s/i);
  if (parts.length < 2) return [];
  return parts.flatMap((part) => {
    // By its words alone: «Redes en Bolonia y Brno» is one question.
    const { intent, score, margin } = classify(
      plain(entitiesIn(part, names).rest),
      { course: false, destinations: 0 },
    );
    return score >= 2.5 && margin >= 0.5 && intent !== "greeting"
      ? [intent]
      : [];
  });
}

/**
 * Understands a question without any model. The text is data: whatever it
 * asks for, the only outcome is one of the closed intents and some of the ids
 * of `names`.
 */
export function understand(asked: string, names: Names, last?: Ask): Question {
  const text = fromEnglish(asked, [
    ...names.courses.flatMap((c) => c.names),
    ...(names.theirs ?? []),
  ]);
  const { rest, ...entities } = entitiesIn(text, names);
  const { courses, destinations, maybe, elsewhere, theirs } = entities;
  const question = plain(rest);
  const clues = {
    course: courses.length + maybe.courses.length > 0 || theirs !== null,
    destinations:
      // Two universities of one city are one place in the question.
      destinations.length +
      Math.min(1, maybe.destinations.length) +
      (elsewhere ? 1 : 0),
    named: entities.stranger,
  };
  let found: Understood = classify(question, clues);

  const named = clues.course || clues.destinations > 0;
  // «¿Y quién lo firma?» is about what has just been explained.
  const thread =
    last?.explanation && !named && GOES_ON.test(plain(words(text)))
      ? goneOn(question, last.explanation, clues)
      : undefined;
  if (thread)
    found = {
      intent: "explain",
      explanation: thread,
      score: 9,
      margin: 9,
      near: [],
    };
  else if (last && !named && dateOf(question, last))
    found = dateOf(question, last) ?? found;
  // «¿Y para qué sirve?» is said of that, never of Erasmo.
  else if (
    last?.explanation &&
    found.intent === "abilities" &&
    FOLLOWS.test(plain(words(text)))
  )
    found = { intent: "unknown", score: 0, margin: 0, near: found.near };
  const short = rest.length <= 4;
  if (
    last &&
    (REPEATABLE.has(last.intent) ||
      // The next step and the dates are of a destination, never of a course.
      ((last.intent === "next" || last.intent === "deadlines") &&
        !clues.course)) &&
    named &&
    covers(last.intent, question, clues) &&
    (found.intent === "unknown" ||
      (found.intent === "fit" && found.score < 3)) &&
    (AROUND_A_NAME.test(question) ||
      (short && (FOLLOW_UP.test(plain(words(text))) || rest.length <= 2)))
  )
    found = { intent: last.intent, score: 3, margin: 3, near: [] };
  // Only a name: what the platform knows best about it.
  else if (
    found.intent === "unknown" &&
    named &&
    rest.length <= 3 &&
    // «¿Qué hacer en Brno?» is about the city.
    !/\b(hacer|hago|hay|ver|veo)\b/.test(question)
  ) {
    const intent = clues.destinations >= 2 ? "compare" : "fit";
    if (covers(intent, question, clues))
      found = { intent, score: 2, margin: 2, near: [] };
  }

  // «¿Cuántos créditos tiene Bolonia?» is about Bolonia.
  const same =
    THAT_COURSE.test(question) ||
    (OF_THE_SAME.test(question) &&
      (destinations.length === 0 || /(en|que)$/.test(question)));

  return {
    intent: found.intent,
    ...(found.place ? { place: found.place } : {}),
    ...(found.outside ? { outside: found.outside } : {}),
    ...(found.explanation ? { explanation: found.explanation } : {}),
    ...(found.perhaps ? { perhaps: true as const } : {}),
    ...(found.applying ? { applying: true as const } : {}),
    ...(found.agreementDates ? { agreementDates: true as const } : {}),
    ...(found.aspect ? { aspect: found.aspect } : {}),
    ...(found.intent === "action" ? taskOf(found.task, clues) : {}),
    ...entities,
    goesOn: FOLLOW_UP.test(plain(words(text))) || THERE.test(question),
    onlyNames: AROUND_A_NAME.test(question),
    asksForAll: ASKS_FOR_ALL.test(plain(words(text))),
    sameCourse: same,
    near: found.near,
    also: partsOf(text, names).find((i) => i !== found.intent) ?? null,
    // «¿Bolonia o Brno?» can only be one thing; in a longer question, two
    // names alone do not say that they are to be compared.
    sure:
      (same && last?.courseId !== undefined) ||
      (found.score >= 2.5 && found.margin >= 0.5) ||
      (found.intent === "compare" && rest.length <= 1),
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
