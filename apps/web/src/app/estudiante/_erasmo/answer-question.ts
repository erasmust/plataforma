import { type Actor, authorize, GLOBAL_RESOURCE } from "@ea/identity";
import { z } from "zod";
import { getStudentHome } from "../_home/get-student-home";
import type { StudentHome } from "../_home/types";
import { loadExplorer } from "../comparar/_explorer/load-explorer";
import { EXPLORER_PATH } from "../comparar/_explorer/paths";
import { loadOwnGuides, loadRules } from "../fuentes/_sources/load";
import { loadAgenda } from "../plazos/load-agenda";
import { answerFor, nextTitle, type Sources } from "./answers";
import type { Names } from "./entities";
import { guideFor } from "./guides";
import { type IntentModel, intentModel } from "./model";
import { say } from "./say";
import { ask, screenSuggestions } from "./suggestions";
import {
  type Answer,
  type Ask,
  type ErasmoReply,
  type ErasmoRequest,
  GUIDES,
  type Hello,
  INTENTS,
  type Intent,
  MAX_QUESTION,
  PLACES,
} from "./types";
import { type Question, understand } from "./understand";

/**
 * Answers a question of the student about their own mobility. Every read goes
 * through the owning module, which authorises the actor; the ids of the
 * request only pick among what those reads bring, so an id of somebody else is
 * the same as none. Nothing is written, neither the question nor the answer.
 */

const t = say.erasmo;

const id = z.string().min(1).max(100);
const askInput = z.strictObject({
  intent: z.enum(INTENTS),
  destinationId: id.optional(),
  courseId: id.optional(),
  otherId: id.optional(),
  place: z.enum(PLACES).optional(),
});
const erasmoInput = z
  .strictObject({
    text: z.string().trim().min(1).max(MAX_QUESTION).optional(),
    ask: askInput.optional(),
    guide: z.enum(GUIDES).optional(),
    hello: z.literal(true).optional(),
    at: z
      .strictObject({
        path: z.string().max(300).optional(),
        block: id.optional(),
        destinationId: id.optional(),
        courseId: id.optional(),
      })
      .optional(),
    last: askInput.optional(),
  })
  .refine(
    (r) =>
      [r.text, r.ask, r.guide, r.hello].filter((v) => v !== undefined)
        .length === 1,
  );

export type ErasmoResult =
  | { ok: true; reply: ErasmoReply }
  | {
      ok: false;
      error: "unauthenticated" | "forbidden" | "mfa_required" | "invalid";
    };

const namesOf = (home: StudentHome): Names => ({
  courses: (home.origin?.courses ?? []).map((c) => ({
    id: c.courseId,
    names: [c.title, c.code].filter(Boolean),
  })),
  destinations: home.destinations.map((d) => ({
    id: d.institutionId,
    names: [d.name, d.code].filter(Boolean),
  })),
});

type Here = { destinationId: string | null; courseId: string | null };

/** What the page shows, only when it is one of the student's own things. */
export function lookingAt(home: StudentHome, at: ErasmoRequest["at"]): Here {
  const [, section, thing] =
    /^\/estudiante\/(analisis|propuestas)\/([^/?#]+)/.exec(at?.path ?? "") ??
    [];
  const draftOf = (destinationId: string) =>
    home.savedVersions?.some(
      (v) => v.draftId === thing && v.destinationId === destinationId,
    ) ||
    (home.proposal?.draftId === thing &&
      home.focus.destinationId === destinationId);
  const destination = home.destinations.find((d) => {
    if (section === "analisis") return d.analysis?.id === thing;
    if (section === "propuestas") return draftOf(d.institutionId);
    return d.institutionId === at?.destinationId;
  });
  const block = at?.block;
  const course = home.matrix.find(({ course: { courseId }, cells }) =>
    block
      ? block === `curso-${courseId}` ||
        cells.some((c) => c.kind === "bloque" && c.blockId === block)
      : courseId === at?.courseId,
  );
  return {
    destinationId: destination?.institutionId ?? null,
    courseId: course?.course.courseId ?? null,
  };
}

const ABOUT_COURSE: ReadonlySet<Intent> = new Set([
  "why",
  "fit",
  "guides",
  "credits",
]);
/** They speak of the destination in view even if nobody names it. */
const ABOUT_DESTINATION: ReadonlySet<Intent> = new Set([
  "proposal",
  "why",
  "fit",
  "credits",
  "questions",
  "analysis",
]);

type Asked = {
  actor: Extract<Actor, { kind: "user" }>;
  now: Date;
  home: StudentHome;
  here: Here;
  last: Ask | undefined;
};

/** The city is not one of theirs: answering about another would be a lie. */
const otherCity = (home: StudentHome, intent: Intent): Answer => ({
  intent,
  text: [t("otherCity")],
  actions: [{ kind: "link", label: t("exploreAction"), href: EXPLORER_PATH }],
  choices: home.destinations
    .slice(0, 3)
    .map((d) => ask(intent, d.name, { destinationId: d.institutionId })),
});

const whichCourse = (home: StudentHome, question: Question): Answer => ({
  intent: question.intent,
  text: [t("whichCourse")],
  choices: (home.origin?.courses ?? [])
    .filter((c) => question.courses.includes(c.courseId))
    .slice(0, 5)
    .map((c) =>
      ask(question.intent, c.title, {
        courseId: c.courseId,
        ...(question.destinations[0]
          ? { destinationId: question.destinations[0] }
          : {}),
      }),
    ),
});

async function answer(question: Question, asked: Asked): Promise<Answer> {
  const { actor, now, home, here, last } = asked;
  const { intent, courses, destinations } = question;
  const aboutDestination =
    ABOUT_DESTINATION.has(intent) ||
    intent === "guides" ||
    intent === "deadlines" ||
    intent === "compare";
  if (question.elsewhere && aboutDestination && home.destinations.length > 0)
    return otherCity(home, intent);
  if (courses.length > 1 && ABOUT_COURSE.has(intent))
    return whichCourse(home, question);

  // «¿Y en Brno?» keeps the course; «¿y Redes?», the destination.
  const before = last?.intent === intent ? last : undefined;
  const [named] = destinations;
  const destinationId =
    named ??
    (ABOUT_DESTINATION.has(intent)
      ? (home.destinations.find(
          (d) => d.institutionId === before?.destinationId,
        )?.institutionId ?? here.destinationId)
      : null);
  const courseId = !ABOUT_COURSE.has(intent)
    ? null
    : (courses[0] ??
      (named ? before?.courseId : undefined) ??
      (intent === "why" || (intent === "fit" && !named)
        ? here.courseId
        : null));

  const focusedAlready =
    (destinationId === null || destinationId === home.focus.destinationId) &&
    (courseId === null || courseId === home.focus.courseId);
  const focused = focusedAlready
    ? home
    : await getStudentHome(
        actor,
        {
          destinationId: destinationId ?? home.focus.destinationId,
          courseId,
        },
        now,
      );
  const sources: Sources = {
    explorer: () => loadExplorer(actor),
    agenda: () => loadAgenda(actor, now),
    ownGuides: () => loadOwnGuides(actor),
    rules: () => loadRules(actor, null),
  };
  return answerFor(
    intent,
    {
      home: focused,
      destination:
        focused.destinations.find(
          (d) => d.institutionId === focused.focus.destinationId,
        ) ?? null,
      named: destinations,
      against: [],
      courseId:
        focused.origin?.courses.find((c) => c.courseId === courseId)
          ?.courseId ?? null,
      explicit: destinationId !== null,
      ...(question.place ? { place: question.place } : {}),
      ...(question.outside ? { outside: question.outside } : {}),
      ...(question.task ? { task: question.task } : {}),
    },
    sources,
  );
}

function greet(home: StudentHome, here: Here, path: string): Hello {
  const course = home.origin?.courses.find((c) => c.courseId === here.courseId);
  const destination = home.destinations.find(
    (d) => d.institutionId === here.destinationId,
  );
  return {
    text: t("helloNext", { title: nextTitle(home) }),
    viewing:
      course && destination
        ? t("viewingCell", {
            course: course.title,
            destination: destination.name,
          })
        : (course?.title ?? destination?.name ?? null),
    suggestions: screenSuggestions(home, path),
  };
}

/** A button carries the question already understood; its ids are checked. */
function fromAsk(home: StudentHome, wanted: Ask): Question {
  const { intent, place, destinationId, courseId, otherId } = wanted;
  return {
    intent,
    ...(place ? { place } : {}),
    courses: (home.origin?.courses ?? [])
      .map((c) => c.courseId)
      .filter((c) => c === courseId),
    destinations: home.destinations
      .map((d) => d.institutionId)
      .filter((d) => d === destinationId || d === otherId),
    elsewhere: false,
    sure: true,
  };
}

async function fromText(
  home: StudentHome,
  text: string,
  last: Ask | undefined,
  model: IntentModel | null,
): Promise<Question> {
  const question = understand(text, namesOf(home), last);
  if (question.intent !== "unknown" || !model) return question;
  const guess = await model(text).catch(() => null);
  return guess && INTENTS.includes(guess)
    ? { ...question, intent: guess }
    : question;
}

export async function answerQuestion(
  actor: Actor,
  input: unknown,
  now: Date = new Date(),
  model: IntentModel | null = intentModel,
): Promise<ErasmoResult> {
  if (actor.kind !== "user") return { ok: false, error: "unauthenticated" };
  const decision = authorize(actor, "student.area.enter", GLOBAL_RESOURCE);
  if (!decision.allowed)
    return {
      ok: false,
      error: decision.reason === "mfa_required" ? "mfa_required" : "forbidden",
    };
  const parsed = erasmoInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { at, last, text, ask: wanted, guide } = parsed.data;

  let home = await getStudentHome(
    actor,
    {
      destinationId: at?.destinationId ?? null,
      courseId: at?.courseId ?? null,
    },
    now,
  );
  const here = lookingAt(home, at as ErasmoRequest["at"]);

  if (!text && !wanted) {
    if (here.destinationId && here.destinationId !== home.focus.destinationId)
      home = await getStudentHome(actor, here, now);
    return {
      ok: true,
      reply: guide
        ? { kind: "guide", guide: guideFor(guide, home) }
        : { kind: "hello", hello: greet(home, here, at?.path ?? "") },
    };
  }

  const before = last as Ask | undefined;
  const question = wanted
    ? fromAsk(home, wanted as Ask)
    : await fromText(home, text ?? "", before, model);
  const found = await answer(question, {
    actor,
    now,
    home,
    here,
    last: before,
  });
  const rows = found.rows?.map((row) =>
    row.status
      ? { ...row, word: say.evidence("status", { value: row.status }) }
      : row,
  );
  const doubtful = !question.sure && question.intent !== "unknown";
  return {
    ok: true,
    reply: {
      kind: "answer",
      answer: {
        ...found,
        ...(rows ? { rows } : {}),
        ...(doubtful ? { text: [t("unsure"), ...found.text] } : {}),
      },
    },
  };
}
