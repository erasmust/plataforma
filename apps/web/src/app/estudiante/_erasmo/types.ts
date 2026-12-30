import type { CellStatus } from "../_home/matrix";

/**
 * Erasmo, the assistant of the student area. It has no model behind: a
 * question is matched to one of these intents with rules, and the answer is
 * written from the student's own data and the published catalogue. Whatever
 * it cannot match is «unknown» and it says so.
 */
export const INTENTS = [
  "next",
  "proposal",
  "why",
  "fit",
  "guides",
  "credits",
  "deadlines",
  "compare",
  "questions",
  "where",
  "rules",
  "analysis",
  "sources",
  "decision",
  "abilities",
  "action",
  "missing",
  "explain",
  "outside",
  "greeting",
  "unknown",
] as const;
export type Intent = (typeof INTENTS)[number];

/** What the student can be taken to do, step by step. */
export const GUIDES = [
  "courses",
  "save",
  "analyse",
  "proposal",
  "pdf",
] as const;
export type GuideKey = (typeof GUIDES)[number];

/** Pages Erasmo can point to when asked where something is. */
export const PLACES = [
  "home",
  "explorer",
  "map",
  "saved",
  "compare",
  "plan",
  "choose",
  "engine",
  "proposals",
  "documents",
  "deadlines",
  "guides",
  "rules",
  "ownGuides",
  "catalog",
  "profile",
  "settings",
] as const;
export type Place = (typeof PLACES)[number];

/** Subjects the platform does not cover; each has its own honest answer. */
export const OUTSIDE = [
  "money",
  "housing",
  "papers",
  "language",
  "grades",
  "guideUpload",
  "teaching",
  "places",
  "message",
  "life",
  "other",
] as const;
export type Outside = (typeof OUTSIDE)[number];

/** Words and situations with one same answer for everybody. */
export const EXPLANATIONS = [
  "credits",
  "agreement",
  "agreementSigns",
  "agreementChanges",
  "yearCredits",
  "uncovered",
  "cancelled",
  "guideChanged",
  "analysisTime",
  "destinations",
  "privacy",
  "privacyWho",
] as const;
export type Explanation = (typeof EXPLANATIONS)[number];

/** Things a student asks Erasmo to do; it shows how, and never does them. */
export const TASKS = [
  "account",
  "send",
  "remove",
  "pdf",
  "analyse",
  "proposal",
  "save",
  "courses",
  "profile",
] as const;
export type Task = (typeof TASKS)[number];

export type Subject = {
  destinationId?: string;
  courseId?: string;
  /** What was being explained, for «¿y quién lo firma?». */
  explanation?: Explanation;
};

/** What a question asks of its subject. */
export const ASPECTS = [
  "if",
  "when",
  "who",
  "how",
  "where",
  "why",
  "amount",
  "may",
] as const;
export type Aspect = (typeof ASPECTS)[number];

/** A question already understood: a button of a previous answer. */
export type Ask = Subject & {
  intent: Intent;
  place?: Place;
  /** Second destination of a comparison. */
  otherId?: string;
  /** The course or the destination was another one: ask which. */
  change?: "course" | "destination";
};

export type ErasmoRequest = {
  /** Exactly one of these four. */
  text?: string;
  ask?: Ask;
  guide?: GuideKey;
  hello?: true;
  /** Where the student is; it only picks among their own data. */
  at?: Subject & { path?: string; block?: string };
  /** What the previous answer was about, for «¿y en Brno?». */
  last?: Ask;
};

export type AnswerRow = {
  label: string;
  value?: string;
  /** Shown with its icon and its word. */
  status?: CellStatus;
  word?: string;
  note?: string;
  href?: string;
};

export type AnswerQuote = { text: string; from: string; href: string | null };

export type AnswerAction =
  | { kind: "link"; label: string; href: string; reveal?: true }
  | { kind: "guide"; label: string; guide: GuideKey };

export type Suggestion = { label: string; ask: Ask };

/** What Erasmo has understood that the question is about. */
export type About = { label: string; change: Suggestion[] };

export type Answer = {
  intent: Intent;
  /** Always there when it speaks of a course or a destination of theirs. */
  about?: About;
  /** Short paragraphs. */
  text: string[];
  rows?: AnswerRow[];
  quotes?: AnswerQuote[];
  /** Text ready to take somewhere else. */
  copy?: string;
  actions?: AnswerAction[];
  /** Buttons that answer what Erasmo needs to know, or follow the subject. */
  choices?: Suggestion[];
  subject?: Subject;
};

export type GuideStep = {
  key: string;
  label: string;
  done: boolean;
  /** The page of the step and what to point at there. */
  href: string;
  target: string;
  tip: string;
};

export type Guide = { key: GuideKey; title: string; steps: GuideStep[] };

export type Hello = {
  text: string;
  /** What is being looked at, when it is one of the student's own things. */
  viewing: string | null;
  suggestions: Suggestion[];
};

export type ErasmoReply =
  | { kind: "answer"; answer: Answer }
  | { kind: "guide"; guide: Guide }
  | { kind: "hello"; hello: Hello };

/** Longer than any question a student would write here. */
export const MAX_QUESTION = 300;
