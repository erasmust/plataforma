import type { ProposalBlockItem, ProposalSnapshot } from "@ea/mobility";
import type { RuleCheckType, Verdict } from "../_frame/checks";
import type { ProposalState } from "../_frame/state";
import type { Amount, EditionChange } from "./edition-change";

/**
 * What the brief and its questions say (M6-34). Only types and small rules:
 * the browser also reads this file, and it cannot load the engine.
 */

export type { Amount };

export type BriefCourse = {
  key: string;
  code: string;
  title: string;
  credits: Amount;
  period: ProposalBlockItem["period"];
  /** Academic year of the guide, not of the stay. */
  year: string | null;
  href: string | null;
  readOn: string | null;
};

export type BriefQuote = {
  side: "origen" | "destino";
  /** The course whose guide says it. */
  course: BriefCourse;
  text: string;
  /** Opens the guide at the quote when the browser can. */
  href: string | null;
  /** The same link, short enough for an email. */
  plainHref: string | null;
  year: string | null;
  readOn: string | null;
};

export type RuleSource = { quote: string; url: string };

/** One reason why an equivalence is not ready. */
export type BriefPoint =
  // For the home university.
  | {
      kind: "estado";
      status: "condicional" | "sin_evaluar" | "desactualizada";
    }
  /** Courses of which no guide is quoted. */
  | { kind: "sin_cita"; courses: string[] }
  | {
      kind: "norma";
      type: Exclude<RuleCheckType, "minimum_load">;
      verdict: Exclude<Verdict, "cumple">;
      source: RuleSource | null;
    }
  | { kind: "nota"; id: string; text: string; href: string | null }
  // For the destination.
  | { kind: "sin_semestre"; course: BriefCourse; says: string | null }
  | { kind: "sin_idioma"; course: BriefCourse }
  /** Its guide is not the one of the stay: asked once for all of them. */
  | { kind: "otro_curso"; course: BriefCourse }
  // For the side of the course.
  | { kind: "sin_guia"; side: "origen" | "destino"; course: BriefCourse }
  | {
      kind: "edicion";
      side: "origen" | "destino";
      course: BriefCourse;
      change: EditionChange;
      /** False when the newest guide is already the one of the stay. */
      ask: boolean;
    }
  /** A doubt written as a question: it is asked with its own words. */
  | {
      kind: "duda";
      id: string;
      text: string;
      href: string | null;
      /** The destination course whose guide it comes from. */
      course: BriefCourse | null;
    };

export type BriefRow = {
  id: string;
  number: number;
  origin: BriefCourse[];
  destination: BriefCourse[];
  /** Null when the credits of a side are of several systems. */
  originCredits: Amount | null;
  destinationCredits: Amount | null;
  /** At most one of each course. */
  quotes: BriefQuote[];
  moreQuotes: number;
  points: BriefPoint[];
};

export type Brief = {
  versionNumber: number;
  savedAt: string;
  academicYear: string | null;
  period: ProposalSnapshot["period"];
  /** The same as in the page of the proposal and in its PDF. */
  state: ProposalState;
  origin: { name: string; erasmusCode: string | null; website: string | null };
  destination: Brief["origin"];
  totals: { destination: Amount | null; origin: Amount | null };
  /** Waiting for the home university. */
  decide: BriefRow[];
  /** Waiting only for a fact of the destination. */
  ask: BriefRow[];
  /** With a quote and nothing open. */
  ready: BriefRow[];
  /** About the whole proposal. */
  load: {
    verdict: Exclude<Verdict, "cumple">;
    /** The rules with that verdict; none when no rule applies. */
    sources: RuleSource[];
  } | null;
  doubts: { id: string; text: string; href: string | null }[];
  /** Courses whose guide is not the one of the academic year of the stay. */
  otherYears: { course: BriefCourse; side: "origen" | "destino" }[];
  /** Home courses in two equivalences: for the student to fix first. */
  repeated: string[];
};

/** The address without the place that is opened in it. */
export const addressOf = (href: string) =>
  href.replace(/#(?:page=\d+|:~:text=.*)$/, "");

export const isQuestion = (text: string) => /[¿?]/.test(text);

export function forHome(point: BriefPoint): boolean {
  switch (point.kind) {
    case "estado":
    case "sin_cita":
    case "norma":
    case "nota":
      return true;
    case "sin_semestre":
    case "sin_idioma":
    case "otro_curso":
      return false;
    case "sin_guia":
      return point.side === "origen";
    case "edicion":
      return point.side === "origen" && point.ask;
    case "duda":
      return point.course === null;
  }
}

/** A change that is only said, because the guide of the stay settles it. */
export const isOpen = (point: BriefPoint) =>
  point.kind !== "edicion" || point.ask;
