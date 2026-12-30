import type { EditionSnapshotRecord } from "@ea/catalog";
import type { MobilityPeriod } from "@ea/mobility";
import type { GuideFactFragment } from "@ea/sources";
import { httpUrl } from "../_home/alerts";
import { formatAcademicYear } from "../_home/hero";
import { periodFits } from "../fuentes/_sources/guides";
import {
  askedLevels,
  languageNames,
  levelGap,
  sharesLanguage,
} from "../languages";
import type {
  Clash,
  Compared,
  CourseFit,
  FitState,
  LanguageFit,
  PeriodFit,
  Requirement,
  RuleQuote,
  Taught,
} from "./fit-text";

/**
 * «¿Cabe de verdad?» (M6-38): what the guide of a course says about when it
 * is taught, in which language and what it asks for, against what the student
 * told us. It is a fact with its quote, not a rule: whether the university
 * admits it stays with the rules. What is not known never becomes a clash.
 */

export type GuideFact = GuideFactFragment;

export type FitEdition = Pick<
  EditionSnapshotRecord,
  | "periodNormalized"
  | "languages"
  | "extractionId"
  | "sourceUrl"
  | "academicYear"
> &
  Partial<Pick<EditionSnapshotRecord, "periodRaw" | "fieldFragmentRefs">>;

export type FitStudent = {
  period: MobilityPeriod;
  languages: readonly string[];
  academicYear: string | null;
  /** Whose the stay is, only when the profile and the proposal differ. */
  compared?: Compared | null;
};

type Stay = Pick<FitStudent, "period" | "academicYear">;

/**
 * «Tu análisis» compares with the stay of the profile and «Tu semestre» with
 * the one of the proposal: where they differ, each says which one it is.
 */
export function comparedWith(
  of: Compared["of"],
  mine: Stay,
  other: Stay | null,
): Compared | null {
  if (!other) return null;
  const period = mine.period !== other.period;
  const year =
    mine.academicYear && mine.academicYear !== other.academicYear
      ? formatAcademicYear(mine.academicYear)
      : null;
  return period || year ? { of, period, year } : null;
}

/** What a rule of the university admits, by its quotes: none, no claim. */
export type Admitted = Partial<Record<Clash, readonly RuleQuote[]>>;

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("ø", "o")
    .replace(/\s+/g, " ")
    .trim();

const EACH =
  /^(?:in )?(?:(?:each|every) (?:semester|term)|cada (?:semestre|cuatrimestre)|jedes semester|chaque semestre|ogni semestre)\.?$/;
const FIRST =
  /^(?:autumn|fall|hosten|host|winter|wintersemester|otono|automne|autunno)$/;
const SECOND =
  /^(?:spring|varen|var|summer|sommer|sommersemester|primavera|printemps)$/;
const NUMBER = [
  /^(?:first|1st|primer|primero|1)$/,
  /^(?:second|2nd|segundo|2)$/,
];
const ALL = /^(?:both|ambos)$/;
const HALF = /^(?:semest(?:er|ers|re|res)|terms?|cuatrimestres?)$/;
const LINK = /^(?:and|or|og|eller|und|oder|et|ou|y|o|e|u|the|in|en|20\d\d)$/;

/**
 * What the words of a guide say when they name more than one semester. One
 * word it does not know, as «not» or «if», leaves the whole text unread.
 */
function semestersOf(raw: string): "cada" | "dos" | null {
  const text = plain(raw);
  if (EACH.test(text)) return "cada";
  const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const has = (pattern: RegExp) => words.some((word) => pattern.test(word));
  const read = [FIRST, SECOND, ...NUMBER, ALL, HALF, LINK];
  if (!words.every((word) => read.some((pattern) => pattern.test(word))))
    return null;
  const numbered = has(HALF) && (has(ALL) || NUMBER.every(has));
  return numbered || (has(FIRST) && has(SECOND)) ? "dos" : null;
}

const known = (period: MobilityPeriod): Taught | null =>
  period === "desconocido" ? null : period;

function periodOf(
  edition: FitEdition,
  student: FitStudent,
  admitted: readonly RuleQuote[],
): Omit<PeriodFit, "quotes"> {
  const taught = known(edition.periodNormalized);
  const stay = known(student.period);
  const is = (state: FitState, kind: PeriodFit["kind"]) => ({
    state,
    kind,
    taught,
    stay,
    rules: kind === "admitido" ? admitted : [],
  });
  if (!taught) {
    const raw = edition.periodRaw?.trim();
    if (!raw) return is("no_consta", "no_indica");
    const semesters = semestersOf(raw);
    if (!semesters) return is("no_consta", "sin_situar");
    if (semesters === "cada" && stay) return is("encaja", "cada");
    // Whether each semester or across them, a whole year holds it.
    return is(stay === "anual" ? "encaja" : "no_consta", semesters);
  }
  if (!stay) return is("no_consta", "sin_estancia");
  if (periodFits(taught, stay))
    return is("encaja", taught === stay ? "coincide" : "dentro");
  if (admitted.length > 0) return is("encaja", "admitido");
  return is("choca", taught === "anual" ? "largo" : "otro");
}

function languageOf(
  edition: FitEdition,
  student: FitStudent,
  admitted: readonly RuleQuote[],
  quotes: readonly string[],
): Omit<LanguageFit, "quotes"> {
  const asked = askedLevels([...edition.languages, ...quotes]);
  const names = languageNames(edition.languages, asked);
  const is = (state: FitState, kind: LanguageFit["kind"]) => ({
    state,
    kind,
    names,
    level: null,
    rules: kind === "admitido" ? admitted : [],
  });
  if (!names) return is("no_consta", "no_indica");
  if (student.languages.length === 0) return is("no_consta", "sin_idiomas");
  const shared = sharesLanguage(edition.languages, student.languages);
  if (shared === null) return is("no_consta", "sin_comparar");
  const gap = shared
    ? levelGap(edition.languages, asked, student.languages)
    : null;
  // Neither a fit nor a clash: the university says how it is accredited.
  if (gap) return { ...is("no_consta", "nivel"), level: gap.own };
  if (shared) return is("encaja", names.includes(",") ? "alguno" : "coincide");
  return admitted.length > 0 ? is("encaja", "admitido") : is("choca", "otro");
}

/** Only these headings, whole: any other one may be about something else. */
const HEADINGS: readonly [RegExp, "obligatorio" | "recomendado"][] = [
  [/^prerequisites(?: for participation)?$/, "obligatorio"],
  [/^required previous knowledge$/, "obligatorio"],
  [/^requisitos previos$/, "obligatorio"],
  [/^recommended previous knowledge$/, "recomendado"],
];
const NONE =
  /^(?:none|no|nothing|no prerequisites|ninguno|no hay|no se requieren|no tiene)\.?$/;
/** Advice under a heading that asks: which of the two it is, is not clear. */
const ADVICE = /recommend|recomend|advis|aconsej|desirable|deseable/;

const QUOTE_LENGTH = 280;

/** A whole catalogue travels to the browser: a long quote is cut, marked. */
function excerpt(text: string): string {
  if (text.length <= QUOTE_LENGTH) return text;
  const cut = text.slice(0, QUOTE_LENGTH);
  return `${cut.slice(0, cut.lastIndexOf(" ")) || cut} […]`;
}

function requirementOf(fact: GuideFact): Requirement[] {
  const heading = plain(fact.section ?? "")
    .replace(/^\d+(?:\.\d+)*\.? /, "")
    .replace(/ ?:$/, "");
  const kind = HEADINGS.find(([pattern]) => pattern.test(heading))?.[1];
  const quote = excerpt(fact.text.trim());
  if (!kind || !quote) return [];
  const text = plain(fact.text);
  if (NONE.test(text)) return [{ kind: "ninguno", quote }];
  if (kind === "obligatorio" && ADVICE.test(text))
    return [{ kind: "sin_precisar", quote }];
  return [{ kind, quote }];
}

export function courseFit(
  edition: FitEdition,
  facts: readonly GuideFact[],
  student: FitStudent,
  admitted: Admitted = {},
): CourseFit {
  const own = facts.filter((f) => f.extractionId === edition.extractionId);
  /** The fragments the published guide names, or those of the reading. */
  const quotesOf = (field: "period" | "languages") => {
    const refs: readonly string[] = edition.fieldFragmentRefs?.[field] ?? [];
    const read = own.filter((f) => f.field === field);
    const named = read.filter((f) => refs.includes(f.id));
    const texts = (named.length ? named : read).map((f) => f.text.trim());
    return [...new Set(texts)].filter(Boolean);
  };
  const { period: byPeriod = [], language: byLanguage = [] } = admitted;
  const period = {
    ...periodOf(edition, student, byPeriod),
    quotes: quotesOf("period"),
  };
  const quotes = quotesOf("languages");
  const language = {
    ...languageOf(edition, student, byLanguage, quotes),
    quotes,
  };
  const states = [period.state, language.state];
  return {
    state: states.includes("choca")
      ? "choca"
      : states.includes("no_consta")
        ? "no_consta"
        : "encaja",
    period,
    language,
    requirements: own.flatMap(requirementOf),
    compared: student.compared ?? null,
    otherYear:
      !student.academicYear || edition.academicYear === student.academicYear
        ? null
        : formatAcademicYear(edition.academicYear),
    href: edition.sourceUrl ? httpUrl(edition.sourceUrl) : null,
  };
}
