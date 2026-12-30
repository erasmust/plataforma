import type { StudentHome } from "../_home/types";
import { say } from "./say";
import { afterwards } from "./suggestions";
import type {
  Answer,
  AnswerAction,
  AnswerQuote,
  Explanation,
  GuideKey,
  Intent,
  Place,
} from "./types";

/**
 * What a word means, or what happens in a case, the same for everybody. What
 * comes from outside carries the literal words of its official source, read on
 * 29/12/2026; the rest says how this platform works.
 */

const t = say.erasmo;

const BOE = "https://www.boe.es/buscar/act.php?id=BOE-A-2003-17643";
const COMMISSION =
  "https://erasmus-plus.ec.europa.eu/resources-and-tools/mobility-and-learning-agreements/learning-agreements";

/** Whole sentences: a piece of one could say something else. */
const LAW = (article: string, anchor: string, text: string): AnswerQuote => ({
  text,
  from: t("quoteCreditLaw", { article }),
  href: `${BOE}#${anchor}`,
});
const EUROPE = (text: string, page = ""): AnswerQuote => ({
  text,
  from: t("quoteCommission"),
  href: `${COMMISSION}${page}`,
});
const GUIDELINES = "/studies-agreement-guidelines-ka131";

const APPROVED = EUROPE(
  "It must be approved by the student, the sending and the receiving institution, organisation or enterprise before the start of the exchange.",
);
export const CHANGED = [
  EUROPE(
    "Any party can signal the need for changes to the study programme and the student can initiate the changes within five weeks after the start of each semester.",
    GUIDELINES,
  ),
  EUROPE(
    "These changes should be agreed by all parties as soon as possible, within two-weeks following the request.",
    GUIDELINES,
  ),
];

const QUOTES: Partial<Record<Explanation, readonly AnswerQuote[]>> = {
  credits: [
    LAW(
      "3",
      "a3",
      "El crédito europeo es la unidad de medida del haber académico que representa la cantidad de trabajo del estudiante para cumplir los objetivos del programa de estudios y que se obtiene por la superación de cada una de las materias que integran los planes de estudios de las diversas enseñanzas conducentes a la obtención de títulos universitarios de carácter oficial y validez en todo el territorio nacional.",
    ),
    LAW(
      "4.5",
      "a4",
      "El número mínimo de horas, por crédito, será de 25, y el número máximo, de 30.",
    ),
  ],
  yearCredits: [
    LAW(
      "4.1",
      "a4",
      "El número total de créditos establecido en los planes de estudios para cada curso académico será de 60.",
    ),
  ],
  agreement: [
    EUROPE(
      "The Learning Agreement sets out the programme of the studies or the traineeship to be followed abroad.",
    ),
    APPROVED,
  ],
  agreementSigns: [
    APPROVED,
    EUROPE(
      "All parties must digitally approve the learning agreement before the start of the mobility.",
      GUIDELINES,
    ),
  ],
  agreementChanges: [
    EUROPE(
      "In the case of long-term mobility, changes to the study programme should be exceptional, as the three parties have already agreed on a group of educational components that will be taken abroad, based on the course catalogue that the receiving institution has committed to publish well in advance of the mobility period and to update regularly.",
      GUIDELINES,
    ),
    ...CHANGED,
  ],
  cancelled: CHANGED,
};

const NEXT: Record<Explanation, readonly Intent[]> = {
  credits: ["credits", "rules"],
  agreement: ["proposal", "deadlines"],
  agreementSigns: ["proposal", "questions"],
  agreementChanges: ["fit", "questions"],
  yearCredits: ["credits", "rules"],
  uncovered: ["questions", "why"],
  cancelled: ["fit", "questions"],
  guideChanged: ["analysis", "why"],
  analysisTime: ["analysis", "next"],
  destinations: ["compare", "deadlines"],
  privacy: ["abilities", "next"],
  privacyWho: ["abilities", "next"],
};

/** Whose scope has to be said with it. */
const MORE: ReadonlySet<Explanation> = new Set([
  "credits",
  "yearCredits",
  "agreement",
  "agreementSigns",
  "agreementChanges",
  "cancelled",
]);

export function explain(
  about: Explanation,
  home: StudentHome,
  to: {
    goTo: (place: Place) => AnswerAction;
    guide: (key: GuideKey) => AnswerAction;
  },
): Answer {
  const actions: Partial<Record<Explanation, AnswerAction[]>> = {
    agreement: [to.goTo("proposals")],
    agreementSigns: [to.goTo("proposals")],
    cancelled: [to.goTo("plan")],
    guideChanged: [to.goTo("engine")],
    analysisTime: [to.goTo("engine")],
    destinations: [to.goTo("explorer")],
    privacy: [to.goTo("profile")],
    privacyWho: [to.goTo("profile")],
  };
  return {
    intent: "explain",
    text: [
      t("explain", { about }),
      ...(MORE.has(about) ? [t("explainMore", { about })] : []),
      // As it is on the page of the profile: nothing is added to it.
      ...(about === "privacy" || about === "privacyWho"
        ? [say.profile("privacyBody")]
        : []),
    ],
    quotes: [...(QUOTES[about] ?? [])],
    actions: actions[about] ?? [],
    choices: afterwards(home, NEXT[about]),
    subject: { explanation: about },
  };
}
