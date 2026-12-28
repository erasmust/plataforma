import type { Intent } from "./types";

/**
 * Where a model could help one day (Q-03, still open): only to say which of
 * the closed intents a question is, when the rules do not know. It is off and
 * nothing implements it. It would go behind `@ea/ai-port`, with its budget and
 * its `AI_ENABLED` switch, and could only see the question once
 * `assertNoPiiInput` lets it through: never names, data or ids of the student.
 * The answers would still be written by `answers.ts`, from data and quotes.
 */
export type IntentModel = (question: string) => Promise<Intent | null>;

export const intentModel: IntentModel | null = null;
