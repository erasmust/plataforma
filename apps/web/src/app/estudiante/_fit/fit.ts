import type { EditionSnapshotRecord } from "@ea/catalog";
import type { MobilityPeriod } from "@ea/mobility";
import type { GuideFactFragment } from "@ea/sources";
import { httpUrl } from "../_home/alerts";
import { periodFits } from "../fuentes/_sources/guides";
import {
  askedLevels,
  languageNames,
  levelGap,
  sharesLanguage,
} from "../languages";
import type {
  Clash,
  CourseFit,
  FitState,
  LanguageFit,
  PeriodFit,
  Requirement,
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
  "periodNormalized" | "languages" | "extractionId" | "sourceUrl"
> &
  Partial<Pick<EditionSnapshotRecord, "periodRaw" | "fieldFragmentRefs">>;

export type FitStudent = {
  period: MobilityPeriod;
  languages: readonly string[];
};

/** What a sourced rule of the university already admits. */
export type Admitted = Partial<Record<Clash, boolean>>;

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
const BOTH = [
  /\b(?:first|1st) (?:and|or) (?:second|2nd) (?:semesters?|terms?)\b/,
  /\b(?:semesters?|terms?) 1 (?:and|or) 2\b/,
  /\bboth (?:semesters|terms)\b/,
  /\bprimer(?:o)? [yo] segundo (?:semestre|cuatrimestre)\b/,
  /\bambos (?:semestres|cuatrimestres)\b/,
];
const FIRST =
  /\b(?:autumn|fall|hosten|host|winter|wintersemester|otono|automne|autunno|first semester|primer semestre|primer cuatrimestre)\b/;
const SECOND =
  /\b(?:spring|varen|var|summer|sommer|sommersemester|primavera|printemps|second semester|segundo semestre|segundo cuatrimestre)\b/;

/** What the words of a guide say when they name more than one semester. */
function semestersOf(raw: string): "cada" | "dos" | null {
  const text = plain(raw);
  if (EACH.test(text)) return "cada";
  if (BOTH.some((both) => both.test(text))) return "dos";
  return FIRST.test(text) && SECOND.test(text) ? "dos" : null;
}

const known = (period: MobilityPeriod): Taught | null =>
  period === "desconocido" ? null : period;

function periodOf(
  edition: FitEdition,
  student: FitStudent | null,
  admitted: boolean,
): Omit<PeriodFit, "quote"> {
  const taught = known(edition.periodNormalized);
  const stay = student ? known(student.period) : null;
  const is = (state: FitState, kind: PeriodFit["kind"]) => ({
    state,
    kind,
    taught,
    stay,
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
  if (!student) return is("no_consta", "sin_perfil");
  if (!stay) return is("no_consta", "sin_estancia");
  if (periodFits(taught, stay))
    return is("encaja", taught === stay ? "coincide" : "dentro");
  if (admitted) return is("encaja", "admitido");
  return is("choca", taught === "anual" ? "largo" : "otro");
}

function languageOf(
  edition: FitEdition,
  student: FitStudent | null,
  admitted: boolean,
  quote: string | null,
): Omit<LanguageFit, "quote"> {
  const asked = askedLevels([...edition.languages, quote ?? ""]);
  const names = languageNames(edition.languages, asked);
  const is = (state: FitState, kind: LanguageFit["kind"]) => ({
    state,
    kind,
    names,
    level: null,
  });
  if (!names) return is("no_consta", "no_indica");
  if (!student) return is("no_consta", "sin_perfil");
  if (student.languages.length === 0) return is("no_consta", "sin_idiomas");
  const shared = sharesLanguage(edition.languages, student.languages);
  if (shared === null) return is("no_consta", "sin_comparar");
  const gap = shared
    ? levelGap(edition.languages, asked, student.languages)
    : null;
  // Neither a fit nor a clash: the university says how it is accredited.
  if (gap) return { ...is("no_consta", "nivel"), level: gap.own };
  if (shared) return is("encaja", names.includes(",") ? "alguno" : "coincide");
  return admitted ? is("encaja", "admitido") : is("choca", "otro");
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
  student: FitStudent | null,
  admitted: Admitted = {},
): CourseFit {
  const own = facts.filter((f) => f.extractionId === edition.extractionId);
  /** The fragments the published guide names, or those of the reading. */
  const quoteOf = (field: "period" | "languages") => {
    const refs: readonly string[] = edition.fieldFragmentRefs?.[field] ?? [];
    const read = own.filter((f) => f.field === field);
    const named = read.filter((f) => refs.includes(f.id));
    const texts = (named.length ? named : read).map((f) => f.text.trim());
    return [...new Set(texts)].join(" · ") || null;
  };
  const period = {
    ...periodOf(edition, student, admitted.period === true),
    quote: quoteOf("period"),
  };
  const language = {
    ...languageOf(
      edition,
      student,
      admitted.language === true,
      quoteOf("languages"),
    ),
    quote: quoteOf("languages"),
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
    href: edition.sourceUrl ? httpUrl(edition.sourceUrl) : null,
  };
}
