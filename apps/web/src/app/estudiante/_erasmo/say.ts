import { createTranslator } from "next-intl";
import messages from "../../../../messages/es.json";

const copy = <N extends keyof typeof messages>(namespace: N) =>
  createTranslator({ locale: "es", messages, namespace });

/** The texts of the answers, all from messages/es.json. Server only. */
export const say = {
  erasmo: copy("ErasmoAnswers"),
  next: copy("StudentHomeNextStep"),
  todo: copy("StudentHomeTodo"),
  evidence: copy("StudentHomeEvidence"),
  deadlines: copy("StudentDeadlines"),
  rules: copy("StudentRules"),
  shell: copy("StudentShell"),
  profile: copy("StudentContext"),
};
