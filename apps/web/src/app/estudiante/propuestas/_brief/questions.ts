import type {
  Amount,
  Brief,
  BriefCourse,
  BriefPoint,
  BriefQuote,
  BriefRow,
  RuleSource,
} from "./model";
import { forHome } from "./model";

/**
 * «Pregunta ya escrita» (M6-34): each open point becomes one question for the
 * person who can answer it. Pure, and safe for the browser: it only carries
 * what the student can already read, and no address of anyone.
 *
 * Who answers follows the learning agreement: the destination confirms that a
 * course is in its catalogue and available; the home university, what counts.
 */

export const RECIPIENTS = ["coordinacion", "oficina", "profesorado"] as const;
export type Recipient = (typeof RECIPIENTS)[number];
/** Where a question goes; `nadie` leaves it out. */
export type Target = Recipient | "nadie";

type Edition = Extract<BriefPoint, { kind: "edicion" }>;

export type Question = {
  id: string;
  to: Recipient;
  /** Other people it could be sent to. */
  options: Recipient[];
  /** Home courses that wait for the answer; empty when it concerns them all. */
  unlocks: string[];
  credits: Amount | null;
  /** The destination course, when its teachers are the ones to ask. */
  teacherOf: { title: string; href: string | null } | null;
} & (
  | {
      kind: "equivalencia";
      origin: BriefCourse[];
      destination: BriefCourse[];
      originCredits: Amount | null;
      destinationCredits: Amount | null;
      points: BriefPoint[];
      quotes: BriefQuote[];
    }
  | { kind: "edicion"; point: Edition }
  | {
      kind: "asignatura";
      course: BriefCourse;
      asks: Exclude<
        BriefPoint["kind"],
        "estado" | "sin_cita" | "norma" | "nota" | "duda" | "otro_curso"
      >[];
      says: string | null;
    }
  | { kind: "duda"; text: string; href: string | null; about: string | null }
  | { kind: "carga"; total: Amount | null; source: RuleSource | null }
  | { kind: "curso"; courses: BriefCourse[] }
);

const titles = (courses: readonly BriefCourse[]) => courses.map((c) => c.title);

function rowQuestions(row: BriefRow): Question[] {
  const about = {
    unlocks: titles(row.origin),
    credits: row.originCredits,
    teacherOf: null,
  };
  const questions: Question[] = [];

  // Facts first: the decision of the home university needs them.
  for (const course of row.destination) {
    const own = row.points.filter(
      (p) =>
        (p.kind === "sin_semestre" ||
          p.kind === "sin_idioma" ||
          (p.kind === "sin_guia" && p.side === "destino")) &&
        p.course.key === course.key,
    );
    if (own.length === 0) continue;
    const semester = own.find((p) => p.kind === "sin_semestre");
    questions.push({
      ...about,
      id: `${row.id}:asignatura:${course.key}`,
      kind: "asignatura",
      to: "oficina",
      options: ["oficina", "profesorado", "coordinacion"],
      teacherOf: { title: course.title, href: course.href },
      course,
      asks: own.map((p) => p.kind as "sin_semestre"),
      says: semester?.kind === "sin_semestre" ? semester.says : null,
    });
  }
  for (const point of row.points) {
    if (point.kind === "edicion" && point.ask)
      questions.push({
        ...about,
        id: `${row.id}:edicion:${point.side}:${point.course.key}`,
        kind: "edicion",
        to: point.side === "destino" ? "oficina" : "coordinacion",
        options:
          point.side === "destino"
            ? ["oficina", "profesorado", "coordinacion"]
            : ["coordinacion"],
        teacherOf:
          point.side === "destino"
            ? { title: point.course.title, href: point.course.href }
            : null,
        point,
      });
    if (point.kind === "duda") {
      const teacher =
        point.course ??
        (row.destination.length === 1 ? row.destination[0] : undefined);
      questions.push({
        ...about,
        id: `${row.id}:duda:${point.id}`,
        kind: "duda",
        to: point.course ? "profesorado" : "coordinacion",
        options: teacher
          ? ["coordinacion", "oficina", "profesorado"]
          : ["coordinacion", "oficina"],
        teacherOf: teacher
          ? { title: teacher.title, href: teacher.href }
          : null,
        text: point.text,
        href: point.href,
        about: titles(row.destination).join(" + "),
      });
    }
  }
  const points = row.points.filter(
    (p) => forHome(p) && p.kind !== "edicion" && p.kind !== "duda",
  );
  // «The guides have changed» is already asked, with what changed in them.
  const alreadyAsked =
    questions.some((q) => q.kind === "edicion") &&
    points.every((p) => p.kind === "estado" && p.status === "desactualizada");
  if (points.length > 0 && !alreadyAsked)
    questions.push({
      ...about,
      id: `${row.id}:equivalencia`,
      kind: "equivalencia",
      to: "coordinacion",
      options: ["coordinacion"],
      origin: row.origin,
      destination: row.destination,
      originCredits: row.originCredits,
      destinationCredits: row.destinationCredits,
      points,
      quotes: row.quotes,
    });
  return questions;
}

const SCALE = 10_000n;

/** Exact decimal string of up to four places; larger first. */
function units(amount: Amount): bigint {
  const [whole = "0", part = ""] = amount.value.split(".");
  return BigInt(whole) * SCALE + BigInt(part.padEnd(4, "0").slice(0, 4));
}

/**
 * The question that unlocks most credits first. Equal ones keep the order of
 * the proposal, with the facts of the destination before the decision that
 * needs them. Those about the whole proposal go last. Credits of different
 * systems cannot be compared, so then only the proposal orders. It is asked
 * again when one is left out: the rest may be comparable.
 */
export function orderQuestions(questions: readonly Question[]): Question[] {
  const rows = questions.filter((q) => q.unlocks.length > 0);
  const systems = new Set(rows.map((q) => q.credits?.system ?? null));
  if (systems.size === 1 && !systems.has(null))
    rows.sort((a, b) => {
      if (!a.credits || !b.credits) return 0;
      const difference = units(b.credits) - units(a.credits);
      return difference > 0n ? 1 : difference < 0n ? -1 : 0;
    });
  return [...rows, ...questions.filter((q) => q.unlocks.length === 0)];
}

/** Every open question of the brief, in the order to ask them. */
export function briefQuestions(brief: Brief): Question[] {
  const rows = [...brief.decide, ...brief.ask, ...brief.ready].sort(
    (a, b) => a.number - b.number,
  );
  const questions = rows.flatMap(rowQuestions);
  const whole = { unlocks: [], credits: null, teacherOf: null };
  if (brief.load)
    questions.push({
      ...whole,
      id: "carga",
      kind: "carga",
      to: "coordinacion",
      options: ["coordinacion"],
      total: brief.totals.destination,
      source: brief.load.source,
    });
  for (const doubt of brief.doubts)
    questions.push({
      ...whole,
      id: `duda:${doubt.id}`,
      kind: "duda",
      to: "coordinacion",
      options: ["coordinacion", "oficina"],
      text: doubt.text,
      href: doubt.href,
      about: null,
    });
  const courses = brief.otherYears
    .filter((o) => o.side === "destino")
    .map((o) => o.course);
  if (courses.length > 0)
    questions.push({
      ...whole,
      id: "curso",
      kind: "curso",
      to: "oficina",
      options: ["oficina", "coordinacion"],
      courses,
    });
  return orderQuestions(questions);
}

export type Priority =
  | { kind: "una" }
  | { kind: "iguales"; credits: Amount }
  | { kind: "primero"; courses: string[]; credits: Amount }
  /** Nothing that can be compared: the order is the one of the proposal. */
  | { kind: "propuesta" };

/** Why the first question goes first, in words and not as a score. */
export function firstQuestion(questions: readonly Question[]): Priority | null {
  const [first] = questions;
  if (!first) return null;
  if (questions.length === 1) return { kind: "una" };
  const ranked = questions.flatMap((q) => (q.credits ? [q.credits] : []));
  if (
    !first.credits ||
    ranked.some((c) => c.system !== first.credits?.system) ||
    questions.some((q) => !q.credits && q.unlocks.length > 0)
  )
    return { kind: "propuesta" };
  const others = questions.filter(
    (q) => q.credits && q.unlocks.join("\n") !== first.unlocks.join("\n"),
  );
  const top = units(first.credits);
  if (others.some((q) => q.credits && units(q.credits) === top))
    return { kind: "iguales", credits: first.credits };
  return {
    kind: "primero",
    courses: first.unlocks,
    credits: first.credits,
  };
}

export type MessageDraft = {
  key: string;
  to: Recipient;
  teacherOf: { title: string; href: string | null } | null;
  questions: Question[];
};

/** One message per person, in the order of its first question. */
export function groupMessages(
  questions: readonly Question[],
  targets: Readonly<Record<string, Target>>,
): MessageDraft[] {
  const messages = new Map<string, MessageDraft>();
  const asked = questions.filter((q) => targets[q.id] !== "nadie");
  for (const question of orderQuestions(asked)) {
    const to = (targets[question.id] ?? question.to) as Recipient;
    const teacherOf = to === "profesorado" ? question.teacherOf : null;
    const key = teacherOf ? `${to}:${teacherOf.title}` : to;
    const message = messages.get(key) ?? { key, to, teacherOf, questions: [] };
    message.questions.push(question);
    messages.set(key, message);
  }
  return [...messages.values()];
}
