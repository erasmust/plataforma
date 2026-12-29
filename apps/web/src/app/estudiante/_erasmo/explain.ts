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

const QUOTES: Partial<Record<Explanation, readonly AnswerQuote[]>> = {
  credits: [
    {
      text: "El crédito europeo es la unidad de medida del haber académico que representa la cantidad de trabajo del estudiante para cumplir los objetivos del programa de estudios",
      from: t("quoteCreditLaw", { article: "3" }),
      href: `${BOE}#a3`,
    },
    {
      text: "El número mínimo de horas, por crédito, será de 25, y el número máximo, de 30.",
      from: t("quoteCreditLaw", { article: "4.5" }),
      href: `${BOE}#a4`,
    },
  ],
  agreement: [
    {
      text: "The Learning Agreement sets out the programme of the studies or the traineeship to be followed abroad. It must be approved by the student, the sending and the receiving institution, organisation or enterprise before the start of the exchange.",
      from: t("quoteCommission"),
      href: COMMISSION,
    },
  ],
  cancelled: [
    {
      text: "Any party can signal the need for changes to the study programme and the student can initiate the changes within five weeks after the start of each semester. These changes should be agreed by all parties as soon as possible",
      from: t("quoteCommission"),
      href: `${COMMISSION}/studies-agreement-guidelines-ka131`,
    },
  ],
};

const NEXT: Record<Explanation, readonly Intent[]> = {
  credits: ["credits", "rules"],
  agreement: ["proposal", "deadlines"],
  uncovered: ["questions", "why"],
  cancelled: ["fit", "questions"],
  guideChanged: ["analysis", "why"],
  analysisTime: ["analysis", "next"],
  destinations: ["compare", "deadlines"],
};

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
    cancelled: [to.goTo("plan")],
    guideChanged: [to.goTo("engine")],
    analysisTime: [to.goTo("engine")],
    destinations: [to.goTo("explorer")],
  };
  return {
    intent: "explain",
    text: [
      t("explain", { about }),
      ...(about === "credits" || about === "agreement" || about === "cancelled"
        ? [t("explainMore", { about })]
        : []),
    ],
    quotes: [...(QUOTES[about] ?? [])],
    actions: actions[about] ?? [],
    choices: afterwards(home, NEXT[about]),
  };
}
