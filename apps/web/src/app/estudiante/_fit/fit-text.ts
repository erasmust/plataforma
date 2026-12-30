import type { useTranslations } from "next-intl";

/** What the browser also needs of a fit: its shape and its words. */

export type FitState = "encaja" | "choca" | "no_consta";

export type Taught = "S1" | "S2" | "anual";

/** Literal words of a rule and the public page they are in. */
export type RuleQuote = { quote: string; href: string };

export type PeriodFit = {
  state: FitState;
  kind:
    | "coincide"
    /** One semester inside a stay of the whole year. */
    | "dentro"
    /** Taught in each semester. */
    | "cada"
    | "otro"
    /** The whole year, for a stay of one semester. */
    | "largo"
    /** It would clash, but a sourced rule of the university admits it. */
    | "admitido"
    /** The guide names both: in each one or across them, it does not say. */
    | "dos"
    /** The stay has no semester yet. */
    | "sin_estancia"
    /** The guide says something that matches no known period. */
    | "sin_situar"
    | "no_indica";
  taught: Taught | null;
  stay: Taught | null;
  /** Each fragment of the guide on its own, never joined. */
  quotes: string[];
  /** What admits it, only when it is «admitido». */
  rules: readonly RuleQuote[];
};

export type LanguageFit = {
  state: FitState;
  kind:
    | "coincide"
    /** Several, and at least one of them is the student's. */
    | "alguno"
    /** Theirs, with a level the profile does not reach or does not say. */
    | "nivel"
    | "otro"
    | "admitido"
    | "sin_idiomas"
    | "sin_comparar"
    | "no_indica";
  /** With the level the guide asks for, if it says one. */
  names: string;
  /** The one of the profile, when it is not enough. */
  level: string | null;
  quotes: string[];
  rules: readonly RuleQuote[];
};

export type Requirement = {
  kind: "obligatorio" | "recomendado" | "ninguno" | "sin_precisar";
  quote: string;
};

/** Whose the stay is, and what of it the other one says in another way. */
export type Compared = {
  of: "perfil" | "propuesta";
  period: boolean;
  /** As it is read, «2026/27». */
  year: string | null;
};

export type CourseFit = {
  /** The weakest of semester and language; requirements only inform (D49). */
  state: FitState;
  period: PeriodFit;
  language: LanguageFit;
  requirements: Requirement[];
  /** With whose stay it was compared, when they are not the same. */
  compared: Compared | null;
  /** The academic year of the guide, when it is not the student's. */
  otherYear: string | null;
  href: string | null;
};

export type Clash = "period" | "language";

export const clashes = (fit: CourseFit): Clash[] =>
  (["period", "language"] as const).filter((d) => fit[d].state === "choca");

type Translate = ReturnType<typeof useTranslations<"StudentFit">>;

/** What clashes in a few words, naming the stay it was compared with. */
export const clashText = (
  found: readonly Clash[],
  stay: Taught | null,
  t: Translate,
): string[] =>
  found.map((value) => t("clash", { value, stay: (stay ?? "").toLowerCase() }));

/**
 * The topics may fit and the stay not: said together, so that what the
 * analysis answers and what the guide says do not contradict each other.
 */
export function syllabusText(
  fits: readonly CourseFit[],
  t: Translate,
): string | null {
  const found = new Set(fits.flatMap(clashes));
  const [first] = found;
  return first
    ? t("syllabus", { value: found.size > 1 ? "both" : first })
    : null;
}

/** Semester, language and requirements, each as one short sentence. */
export function fitText(fit: CourseFit, t: Translate): string[] {
  const { period, language } = fit;
  // In lower case: the names of the periods on their own have another wording.
  const taught = period.taught
    ? t("taught", { value: period.taught.toLowerCase() })
    : "";
  return [
    t(`period_${period.kind}`, {
      taught,
      stay: (period.stay ?? "").toLowerCase(),
      long: String(period.taught === "anual"),
    }),
    t(`language_${language.kind}`, {
      names: language.names,
      level: language.level ?? "no",
    }),
    ...(fit.compared
      ? [
          t("compared", {
            of: fit.compared.of,
            stay: fit.compared.period
              ? (period.stay ?? "").toLowerCase()
              : "igual",
            year: fit.compared.year ?? "no",
          }),
        ]
      : []),
    ...(fit.otherYear ? [t("otherYear", { year: fit.otherYear })] : []),
    ...new Set(fit.requirements.map((r) => t(`requirement_${r.kind}`))),
  ];
}
