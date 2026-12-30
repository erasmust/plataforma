import { type Actor, authorize, GLOBAL_RESOURCE } from "@ea/identity";
import { z } from "zod";
import { getStudentHome } from "../_home/get-student-home";
import { formatCredits } from "../_home/hero";
import { formatCourseList } from "../_home/missing-guides";
import type { StudentHome } from "../_home/types";
import { loadExplorer } from "../comparar/_explorer/load-explorer";
import { EXPLORER_PATH } from "../comparar/_explorer/paths";
import { loadOwnGuides, loadRules } from "../fuentes/_sources/load";
import { loadAgenda } from "../plazos/load-agenda";
import { answerFor, nextTitle, type Sources } from "./answers";
import { withDraftToday } from "./draft-today";
import type { Names } from "./entities";
import { guideFor } from "./guides";
import { type IntentModel, intentModel } from "./model";
import { say } from "./say";
import { afterwards, ask, screenSuggestions } from "./suggestions";
import {
  type Answer,
  type Ask,
  type ErasmoReply,
  type ErasmoRequest,
  EXPLANATIONS,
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
  change: z.enum(["course", "destination"]).optional(),
  explanation: z.enum(EXPLANATIONS).optional(),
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

/** The courses of the destinations that the last analyses propose. */
const proposed = (home: StudentHome) =>
  home.matrix.flatMap(({ course: { courseId }, cells }) =>
    cells.flatMap((cell) =>
      cell.kind === "bloque" || cell.kind === "anterior"
        ? (cell.destinationCourses ?? []).map((course, _, { length }) => ({
            course,
            courseId,
            destinationId: cell.destinationId,
            together: length > 1,
            previous: cell.kind === "anterior",
          }))
        : [],
    ),
  );

const namesOf = (home: StudentHome): Names => ({
  courses: (home.origin?.courses ?? []).map((c) => ({
    id: c.courseId,
    names: [c.title, c.code].filter(Boolean),
  })),
  destinations: home.destinations.map((d) => ({
    id: d.institutionId,
    names: [d.name, d.code].filter(Boolean),
  })),
  theirs: [...new Set(proposed(home).map((p) => p.course.title))].filter(
    Boolean,
  ),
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
  "missing",
  "questions",
  "analysis",
]);

/** Of every destination, unless the question goes on about one. */
const GOES_ON: ReadonlySet<Intent> = new Set(["deadlines", "guides"]);

type Asked = {
  actor: Extract<Actor, { kind: "user" }>;
  now: Date;
  home: StudentHome;
  here: Here;
  last: Ask | undefined;
};

/** They speak of the student's own things, so a wrong name is a wrong answer. */
const ABOUT_THEIRS: ReadonlySet<Intent> = new Set([
  ...ABOUT_COURSE,
  ...ABOUT_DESTINATION,
  "deadlines",
  "compare",
  "next",
]);

const pickDestination = (
  home: StudentHome,
  { intent, courses, destinations }: Question,
  among: readonly string[],
) =>
  home.destinations
    .filter((d) => among.includes(d.institutionId))
    .slice(0, 6)
    .map((d) =>
      ask(intent, d.name, {
        destinationId: d.institutionId,
        ...(courses.length === 1 ? { courseId: courses[0] } : {}),
        ...(intent === "compare" && destinations[0]
          ? { otherId: destinations[0] }
          : {}),
      }),
    );
const pickCourse = (
  home: StudentHome,
  { intent, destinations }: Question,
  among: readonly string[],
) =>
  (home.origin?.courses ?? [])
    .filter((c) => among.includes(c.courseId))
    .slice(0, 8)
    .map((c) =>
      ask(intent === "compare" ? "fit" : intent, c.title, {
        courseId: c.courseId,
        ...(destinations[0] ? { destinationId: destinations[0] } : {}),
      }),
    );

/**
 * What has to be asked before answering: a name that is only alike, one that
 * is not theirs, or several at once. Taking one for another would give the
 * data of something else as if it were the answer.
 */
function toClarify(question: Question, home: StudentHome): Answer | null {
  const { intent, courses, destinations, maybe, elsewhere } = question;
  // «Quiero ir a Turku» asks for no page of the platform.
  const lost =
    elsewhere !== null &&
    (intent === "unknown" || (intent === "where" && !question.place));
  const all = home.destinations.map((d) => d.institutionId);
  const mine = (home.origin?.courses ?? []).map((c) => c.courseId);
  const others = all.filter((d) => !question.against.includes(d));
  const aboutCourse = ABOUT_COURSE.has(intent) || intent === "compare";
  const say = (text: string, choices: Answer["choices"]): Answer => ({
    intent,
    text: [text],
    choices,
  });

  // Its button goes first: whatever the topic, it asks for another one.
  if (question.change === "destination")
    return say(
      t("whichDestination"),
      pickDestination(
        home,
        question,
        all.filter((d) => !destinations.includes(d)),
      ),
    );
  if (question.change === "course")
    return say(
      t("otherCourse"),
      pickCourse(
        home,
        question,
        mine.filter((c) => !courses.includes(c)),
      ),
    );
  if (!ABOUT_THEIRS.has(intent) && !lost) return null;
  if (elsewhere && home.destinations.length > 0) {
    if (intent === "compare" && destinations.length >= 2) return null;
    return {
      ...say(
        t("otherCity", { city: elsewhere }),
        pickDestination(
          home,
          question,
          destinations.length > 0 ? destinations : others,
        ),
      ),
      actions: [
        { kind: "link", label: t("exploreAction"), href: EXPLORER_PATH },
      ],
    };
  }
  if (maybe.destinations.length > 0)
    return say(
      t(maybe.destinations.length > 1 ? "whichOne" : "didYouMean"),
      pickDestination(home, question, maybe.destinations),
    );
  if (aboutCourse && maybe.courses.length > 0)
    return say(
      t("didYouMean"),
      pickCourse(home, question, [...courses, ...maybe.courses]),
    );
  // «¿Qué hago ahora con este lío?» does not depend on any name.
  if (question.stranger && intent !== "next" && mine.length > 0)
    return say(
      t("stranger"),
      destinations.length > 0 && ABOUT_COURSE.has(intent)
        ? pickCourse(home, question, mine)
        : pickDestination(home, question, others),
    );
  if (aboutCourse && courses.length > 1)
    return say(t("whichCourse"), pickCourse(home, question, courses));
  // «No quiero ir a Brno» does not say which of the rest.
  if (
    question.against.length > 0 &&
    destinations.length === 0 &&
    intent !== "compare" &&
    others.length > 0
  )
    return say(t("whichDestination"), pickDestination(home, question, others));
  return null;
}

/** What is told of a course of a destination, from where it is proposed. */
const ABOUT_THE_OTHER: ReadonlySet<Intent> = new Set([
  "why",
  "fit",
  "guides",
  "credits",
  "compare",
]);
/** «Plazos de Reti di Calcolatori» are those of its destination. */
const OF_ITS_DESTINATION: ReadonlySet<Intent> = new Set([
  "deadlines",
  "proposal",
  "questions",
  "analysis",
]);

/**
 * «¿Cuántos ECTS tiene Reti di Calcolatori?»: its own credits and what it is
 * proposed for, never the figures of the student's courses.
 */
async function aboutTheirs(
  question: Question,
  asked: Asked,
): Promise<Answer | null> {
  const { home } = asked;
  const { intent, theirs, courses, maybe, destinations } = question;
  const itsPlace = OF_ITS_DESTINATION.has(intent);
  if (!theirs || !(itsPlace || ABOUT_THE_OTHER.has(intent))) return null;
  if (maybe.courses.length > 0 || (itsPlace && destinations.length > 0))
    return null;
  const all = proposed(home).filter((p) => p.course.title === theirs);
  const there = all.filter((p) => destinations.includes(p.destinationId));
  const near = there.length > 0 ? there : all;
  const [own] = courses;
  // «¿Encaja Reti di Calcolatori con Redes?»: whether it is that pair.
  const pair = near.filter((p) => p.courseId === own);
  const chosen = pair.length > 0 ? pair : near;
  const [found] = chosen;
  if (!found) return null;
  const places = [...new Set(chosen.map((p) => p.destinationId))];
  const placeNames = (ids: readonly string[]) =>
    formatCourseList(
      home.destinations
        .filter((d) => ids.includes(d.institutionId))
        .map((d) => d.name),
    );
  // Asked about a destination whose analysis does not have it.
  const missing = destinations
    .filter((id) => !all.some((p) => p.destinationId === id))
    .map((id) => {
      const cells = home.matrix.flatMap((row) =>
        row.cells.filter((c) => c.destinationId === id),
      );
      return t("theirsNotThere", {
        course: theirs,
        destination: placeNames([id]),
        read: cells.some((c) => c.kind === "bloque" || c.kind === "sin_bloque")
          ? "yes"
          : "no",
      });
    });

  if (itsPlace || (own && pair.length === 0)) {
    const titleOf = (id: string) =>
      home.origin?.courses.find((c) => c.courseId === id)?.title ?? "";
    if (itsPlace && places.length > 1)
      return {
        intent,
        text: [t("whichOne")],
        choices: pickDestination(home, { ...question, courses: [] }, places),
      };
    const rest = await answer(
      {
        ...question,
        intent: intent === "compare" ? "fit" : intent,
        theirs: null,
        destinations: places,
        also: null,
      },
      asked,
    );
    const lead = itsPlace
      ? t("theirsPlace", { course: theirs, destination: placeNames(places) })
      : t("notThatPair", {
          theirs,
          course: titleOf(own ?? ""),
          destination: placeNames(places),
          others: formatCourseList([
            ...new Set(chosen.map((p) => titleOf(p.courseId))),
          ]),
        });
    return { ...rest, text: [...missing, lead, ...rest.text] };
  }

  const { course, courseId, destinationId } = found;
  if (places.length > 1)
    return {
      intent: "fit",
      text: [...missing, t("whichOne")],
      choices: pickDestination(
        home,
        { ...question, intent: "fit", courses: [courseId] },
        places,
      ),
    };
  const { credits, creditsSystem } = course;
  const rest = await answer(
    {
      ...question,
      // With a course of their own, the credits of both.
      intent:
        intent === "why" || (own && intent === "credits") ? intent : "fit",
      theirs: null,
      courses: [courseId],
      destinations: [destinationId],
      also: null,
    },
    asked,
  );
  return {
    ...rest,
    text: [
      ...missing,
      t("theirCourse", {
        course: theirs,
        destination: placeNames([destinationId]),
        known: creditsSystem ? "yes" : "no",
        credits: formatCredits(credits),
        system: creditsSystem,
        together: found.together ? "yes" : "no",
      }),
      // An older result does not say it on its own.
      ...(found.previous
        ? [
            t("theirsBefore", {
              course:
                home.origin?.courses.find((c) => c.courseId === courseId)
                  ?.title ?? "",
            }),
          ]
        : []),
      ...rest.text,
    ],
  };
}

/** They count what the draft covers. */
const PROPOSAL: ReadonlySet<Intent> = new Set(["proposal", "missing"]);

async function answer(question: Question, asked: Asked): Promise<Answer> {
  const { actor, now, home, here, last } = asked;
  const { courses, destinations } = question;
  // The destination stays while the subject changes: «¿qué encaja allí?».
  const kept =
    home.destinations.find(
      (d) =>
        d.institutionId === last?.destinationId &&
        !question.against.includes(d.institutionId),
    )?.institutionId ?? null;
  // Who decides does not depend on which course it is.
  const unclear =
    question.intent === "decision" ? null : toClarify(question, home);
  if (unclear)
    return kept ? { ...unclear, subject: { destinationId: kept } } : unclear;
  const other = await aboutTheirs(question, asked);
  if (other) return other;
  // «Compara Redes en Bolonia y Brno» is about that course in each.
  const intent =
    question.intent === "compare" && courses.length === 1
      ? "fit"
      : question.intent;

  // «¿Y en Brno?» keeps the course; «¿y Redes?», the destination.
  // «¿Qué encaja en Brno?» is a whole question: it is not about that course.
  const before =
    last?.intent === intent &&
    !(intent === "fit" && question.asksForAll) &&
    (question.goesOn || question.onlyNames)
      ? last
      : undefined;
  const [named] = destinations;
  const destinationId =
    named ??
    (ABOUT_DESTINATION.has(intent)
      ? (kept ?? here.destinationId)
      : GOES_ON.has(intent) && question.goesOn
        ? kept
        : null);
  const courseId = !ABOUT_COURSE.has(intent)
    ? null
    : (courses[0] ??
      (named ? before?.courseId : undefined) ??
      (question.sameCourse ? last?.courseId : undefined) ??
      (intent === "why" || (intent === "fit" && !named)
        ? here.courseId
        : null));

  const focusedAlready =
    (destinationId === null || destinationId === home.focus.destinationId) &&
    (courseId === null || courseId === home.focus.courseId);
  const focusedHome = focusedAlready
    ? home
    : await getStudentHome(
        actor,
        {
          destinationId: destinationId ?? home.focus.destinationId,
          courseId,
        },
        now,
      );
  const { home: focused, joined } = PROPOSAL.has(intent)
    ? await withDraftToday(actor, focusedHome)
    : { home: focusedHome, joined: undefined };
  const sources: Sources = {
    explorer: () => loadExplorer(actor),
    agenda: () => loadAgenda(actor, now),
    ownGuides: () => loadOwnGuides(actor),
    rules: () => loadRules(actor, null),
  };
  const found = await answerFor(
    intent,
    {
      home: focused,
      destination:
        focused.destinations.find(
          (d) => d.institutionId === focused.focus.destinationId,
        ) ?? null,
      // «¿Cuántos créditos tiene?» after «Redes en Bolonia»: those of both.
      named:
        intent === "credits" && question.sameCourse && courseId && kept
          ? [destinationId ?? kept]
          : destinations,
      against: question.against,
      courseId:
        focused.origin?.courses.find((c) => c.courseId === courseId)
          ?.courseId ?? null,
      explicit: destinationId !== null,
      open: {
        course: courses.length === 0 || question.loose,
        destination: !named,
      },
      kept,
      ...(question.place ? { place: question.place } : {}),
      ...(question.outside ? { outside: question.outside } : {}),
      ...(question.task ? { task: question.task } : {}),
      ...(question.explanation ? { explanation: question.explanation } : {}),
      near: question.near,
      joined,
      ...(question.applying ? { applying: true as const } : {}),
      ...(question.agreementDates ? { agreementDates: true as const } : {}),
      ...(question.aspect ? { aspect: question.aspect } : {}),
    },
    sources,
  );
  return withTheRest(found, question, home);
}

/** Says what of the question has not been answered, and offers it. */
function withTheRest(
  found: Answer,
  question: Question,
  home: StudentHome,
): Answer {
  const { destinations, elsewhere } = question;
  // Without an answer there is no other thing left to answer.
  const also = found.intent === "unknown" ? null : question.also;
  const { destinationId } = found.subject ?? {};
  // What is about one destination leaves out the others that were named.
  const one =
    destinations.length > 1 && ABOUT_THEIRS.has(found.intent)
      ? home.destinations.find((d) => d.institutionId === destinationId)
      : undefined;
  const others = one ? destinations.filter((d) => d !== destinationId) : [];
  const text = [
    ...(elsewhere && found.intent === "compare"
      ? [t("otherCity", { city: elsewhere })]
      : []),
    // The rules shown are those of the home university, whatever it names.
    ...(found.intent === "rules" && (destinations.length > 0 || elsewhere)
      ? [t("rulesAreOurs")]
      : []),
    ...(one ? [t("oneAtATime", { destination: one.name })] : []),
    ...(also ? [t("twoTopics")] : []),
  ];
  if (text.length === 0) return found;
  const second = also ? afterwards(home, [also], 1) : [];
  return {
    ...found,
    text: [...text, ...found.text],
    choices: [
      ...pickDestination(home, { ...question, intent: found.intent }, others),
      ...second,
      ...(found.choices ?? []),
    ].slice(0, 4),
  };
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
  const { intent, place, destinationId, courseId, otherId, change } = wanted;
  const { explanation } = wanted;
  return {
    intent,
    ...(place ? { place } : {}),
    ...(change ? { change } : {}),
    ...(explanation ? { explanation } : {}),
    near: [],
    goesOn: false,
    sameCourse: false,
    courses: (home.origin?.courses ?? [])
      .map((c) => c.courseId)
      .filter((c) => c === courseId),
    destinations: home.destinations
      .map((d) => d.institutionId)
      .filter((d) => d === destinationId || d === otherId),
    maybe: { courses: [], destinations: [] },
    against: [],
    loose: false,
    theirs: null,
    elsewhere: null,
    stranger: false,
    also: null,
    onlyNames: false,
    asksForAll: false,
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
  /** The destination opened last, for when the page speaks of none. */
  remembered: string | null = null,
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
      remembered,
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
        ? {
            kind: "guide",
            guide: guideFor(guide, (await withDraftToday(actor, home)).home),
          }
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
  // A question back is not a guess that has to be excused.
  const doubtful =
    !question.sure &&
    !question.perhaps &&
    question.intent !== "unknown" &&
    toClarify(question, home) === null;
  return {
    ok: true,
    reply: {
      kind: "answer",
      answer: {
        ...found,
        ...(rows ? { rows } : {}),
        ...(doubtful ? { text: [t("unsure"), ...found.text] } : {}),
        // Close, and said as such: nobody claims that this was asked.
        ...(question.perhaps && toClarify(question, home) === null
          ? { text: [t("perhaps"), ...found.text] }
          : {}),
      },
    },
  };
}
