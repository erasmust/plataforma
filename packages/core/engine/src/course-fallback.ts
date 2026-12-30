import {
  evaluateRules,
  type RuleRecord,
  ruleParameters,
} from "@ea/institutions";
import type { MobilityPeriod } from "@ea/mobility";
import { selectBaseLayerCandidates } from "./analysis-base-layer.ts";
import {
  compareExactCredits,
  ExactCreditError,
  formatExactDecimalUnits,
  hasRepresentableCredits,
  parseExactDecimalUnits,
  sumExactCredits,
} from "./analysis-credits.ts";
import type {
  AnalysisCreditAmount,
  AnalysisEditionInput,
  AnalysisRuleScope,
  AnalysisRuleVerdict,
  BaseLayerCandidate,
} from "./analysis-types.ts";
import {
  type AcademicEvidence,
  academicEvidenceOf,
  titleWordsOf,
} from "./candidate-ranking.ts";

/**
 * «¿Y si se cae una asignatura?» (M6-33): what is left of a semester when one
 * destination course is cancelled or not accepted, and which other courses of
 * the same destination could take its place.
 *
 * Pure and deterministic: no network, no clock, no AI. It never changes the
 * semester it is given, never states an academic outcome and never shows a
 * score: candidates come in the order of the base layer, and each one says
 * what is known of it, what is not and what nobody has evaluated yet.
 */

export type SemesterCourse = {
  /** Same course, same key, on every block. */
  key: string;
  title: string;
  creditsValue: string;
  creditsSystem: string;
  period: MobilityPeriod;
};

export type SemesterBlock = {
  id: string;
  origin: readonly SemesterCourse[];
  destination: readonly SemesterCourse[];
};

/** A block that an analysis in force offers and is not in the semester. */
export type EvaluatedBlock = {
  id: string;
  status: "recomendada" | "condicional";
  originKeys: readonly string[];
  destinationKeys: readonly string[];
  doubts: readonly { message: string; sourceUrl: string | null }[];
};

export type SemesterFallbackInput = {
  blocks: readonly SemesterBlock[];
  /** Guides in force of the origin courses, one per course. */
  originEditions: readonly AnalysisEditionInput[];
  /** Guides in force of the destination, one per course. */
  destinationEditions: readonly AnalysisEditionInput[];
  evaluated: readonly EvaluatedBlock[];
  rules: readonly RuleRecord[];
  asOf: string;
  scope: AnalysisRuleScope;
  mobilityPeriod: MobilityPeriod;
  academicYear: string | null;
  studentLanguages: readonly string[];
  /** Whether the student speaks one of them; null when it is not known. */
  speaks: (languages: readonly string[]) => boolean | null;
  vectorsByEditionId?: ReadonlyMap<string, readonly number[]>;
  /** Null when no sourced rule on the totals covers this student. */
  balance?: BalanceRule | null;
};

/**
 * A rule that asks for the same total on both sides of the agreement and
 * lets the coordinator accept a difference, up to a maximum. It is about the
 * whole agreement, not about each match.
 */
export type BalanceRule = { maximum: string; system: string };

/** Both sides of the agreement, in one credit system: nothing is converted. */
export type Totals = {
  destination: AnalysisCreditAmount;
  origin: AnalysisCreditAmount;
  difference: AnalysisCreditAmount;
};

export type Balance = Totals & {
  /** `excepcion`: only if the coordinator sees fit. */
  state: "igual" | "excepcion" | "fuera";
};

/** Known and unknown facts of an alternative that the student has to settle. */
export type FallbackDoubt =
  | { code: "sin_evaluar" }
  | { code: "analisis"; message: string; sourceUrl: string | null }
  | { code: "periodo_desconocido"; courses: string[] }
  | { code: "tu_periodo_desconocido" }
  | { code: "anual"; courses: string[] }
  | { code: "otro_semestre"; courses: string[] }
  | { code: "idioma_desconocido"; courses: string[] }
  | { code: "idioma_fuera"; courses: string[] }
  /** Origin courses that the new ones do not seem to talk about. */
  | { code: "sin_comun"; courses: string[] }
  /** Origin courses that they name, or take for a part, and are not about. */
  | { code: "comun_en_parte"; courses: string[] }
  | { code: "origen_sin_guia"; courses: string[] }
  /** Their guides are there, but name no subject that we know. */
  | { code: "origen_sin_materia"; courses: string[] }
  | { code: "sin_temario"; courses: string[] }
  | { code: "guia_otro_curso"; courses: string[]; years: string[] }
  | { code: "faltan_creditos"; missing: AnalysisCreditAmount }
  | { code: "creditos_sin_comparar" }
  | { code: "deja_origen"; courses: string[] }
  | { code: "suelta_destino"; courses: string[] }
  | { code: "semestre_con_menos"; missing: AnalysisCreditAmount }
  | { code: "totales"; balance: Balance }
  | { code: "norma"; verdict: AnalysisRuleVerdict };

export type SharedWord = {
  /** As it is written in the guide of the alternative. */
  word: string;
  /** As the other guide writes it, maybe in another language. */
  other: string;
  /** Whose guide that is: the lost course's or an origin one's. */
  with: "destino" | "origen";
};

export type FallbackStrength =
  /** Something in common with every origin course, and enough credits. */
  | "completa"
  /** It may, but the credits or a guide cannot be compared. */
  | "por_comprobar"
  | "parcial";

export type FallbackAlternative = {
  id: string;
  /** Destination courses that would be new in the semester. */
  courses: AnalysisEditionInput[];
  /** Status an analysis in force gave it; null when nobody evaluated it. */
  evaluated: { blockId: string; status: EvaluatedBlock["status"] } | null;
  strength: FallbackStrength;
  words: SharedWord[];
  /** What leaves and enters each table of the agreement. */
  changes: Record<
    "origin" | "destination",
    { out: SemesterCourse[]; in: SemesterCourse[] }
  >;
  /** Credits of the match once replaced. */
  block: {
    origin: AnalysisCreditAmount | null;
    destination: AnalysisCreditAmount | null;
  };
  /** Credits of the whole semester once replaced. */
  semester: Load;
  keepsSemesterCredits: boolean | null;
  minimum: MinimumLoad[];
  doubts: FallbackDoubt[];
};

/** Courses that look like a replacement and are not one, with the reason. */
export type FallbackDiscard = {
  course: AnalysisEditionInput;
} & (
  | { reason: "en_otra_union"; blockId: string }
  | { reason: "otro_periodo" }
  | { reason: "idioma" }
  | { reason: "norma"; verdicts: AnalysisRuleVerdict[] }
);

type LoadSide = {
  verdict: AnalysisRuleVerdict["verdict"];
  missing: AnalysisCreditAmount | null;
};

/**
 * A minimum load, on both sides of the semester. Some universities count the
 * credits they would recognise and others those taken abroad, and the rule
 * does not say which: with 10 credits for 6 the answer may differ. It holds
 * or fails only when both sides agree.
 */
export type MinimumLoad = {
  ruleId: string;
  verdict: AnalysisRuleVerdict["verdict"];
  /** The minimum itself, when the rule gives a figure. */
  minimum: AnalysisCreditAmount | null;
  destination: LoadSide;
  origin: LoadSide;
  sourceUrl: string;
  sourceQuote: string;
};

export type FallbackLevel =
  /** It has a replacement that no other course of the semester needs. */
  | "propio"
  /** The only ones it has are kept for other courses. */
  | "compartido"
  /** What there is only covers a part. */
  | "parcial"
  | "ninguno"
  | "no_se_puede_comprobar";

/** Why nothing could be compared, which is not the same as «there is none». */
export type FallbackUnread =
  | "sin_guias"
  /** We know the subject of neither the course nor its origin ones. */
  | "sin_materia";

export type CourseFallback = {
  course: SemesterCourse;
  blockId: string;
  /** Origin courses whose match falls with it. */
  uncovered: SemesterCourse[];
  /** Destination courses of the same match that stay. */
  remaining: SemesterCourse[];
  /** Matches that do not change. */
  untouched: string[];
  /** Credits the match lacks to reach those of its origin courses. */
  gap: AnalysisCreditAmount | null;
  destinationCredits: CreditChange;
  /** Origin credits in complete matches. */
  originCredits: CreditChange;
  minimum: { before: MinimumLoad[]; after: MinimumLoad[] };
  /** Null without a rule, or when the totals cannot be compared. */
  balance: { before: Balance | null; after: Balance | null };
  alternatives: FallbackAlternative[];
  discarded: FallbackDiscard[];
  /** Free guides that were looked at. */
  looked: number;
  /** Free guides without a subject in common with the course or its origin. */
  unrelated: number;
  level: FallbackLevel;
  /** Set only when the level is «no_se_puede_comprobar». */
  unread: FallbackUnread | null;
  /** The replacement kept for this course, shared with no other. */
  reserve: FallbackAlternative | null;
};

export type CreditChange = {
  before: AnalysisCreditAmount | null;
  after: AnalysisCreditAmount | null;
};

export type SemesterFallback = {
  courses: CourseFallback[];
  /** Destination courses in two matches: their credits count twice (D20). */
  repeated: SemesterCourse[];
};

/** Courses that are combined in pairs when none is enough alone. */
const PAIR_POOL = 8;
const MAX_PAIRS = 3;
/** Replacements of one course that are shown. */
export const MAX_REPLACEMENTS = 20;
/** Guides whose texts are compared, for the whole semester. */
const MAX_COMPARED = 20;
const MAX_WORDS = 5;

type Item = Pick<SemesterCourse, "key" | "creditsValue" | "creditsSystem">;

/** Null when they cannot be added: two systems, or one course twice. */
export function amountOf(items: readonly Item[]): AnalysisCreditAmount | null {
  if (new Set(items.map((i) => i.key)).size !== items.length) return null;
  const systems = new Set(items.map((i) => i.creditsSystem.trim()));
  const [system] = systems;
  if (systems.size !== 1 || !system) return null;
  try {
    return {
      amount: sumExactCredits(items.map((i) => i.creditsValue)),
      system,
    };
  } catch (error) {
    if (error instanceof ExactCreditError) return null;
    throw error;
  }
}

/** `null` when they are not in the same system: nothing is converted. */
function missingTo(
  target: AnalysisCreditAmount | null,
  have: AnalysisCreditAmount | null,
): AnalysisCreditAmount | null {
  if (!target || !have || target.system !== have.system) return null;
  const units =
    parseExactDecimalUnits(target.amount) - parseExactDecimalUnits(have.amount);
  return {
    amount: formatExactDecimalUnits(units > 0n ? units : 0n),
    system: target.system,
  };
}

const isZero = (credits: AnalysisCreditAmount | null) =>
  credits !== null && compareExactCredits(credits.amount, "0") === 0;

/** Credits of a list that may be empty, in the system of the semester. */
function totalOf(
  items: readonly Item[],
  whole: readonly Item[],
): AnalysisCreditAmount | null {
  if (items.length > 0) return amountOf(items);
  const all = amountOf(whole);
  return all && { amount: "0", system: all.system };
}

export type Load = {
  destination: AnalysisCreditAmount | null;
  origin: AnalysisCreditAmount | null;
};

export function minimumLoad(
  input: Pick<SemesterFallbackInput, "rules" | "asOf" | "scope">,
  load: Load,
): MinimumLoad[] {
  const byId = new Map(input.rules.map((rule) => [rule.id, rule]));
  const evaluate = (planned: AnalysisCreditAmount | null) =>
    evaluateRules(
      input.rules,
      { asOf: input.asOf, scope: input.scope, proposal: { planned } },
      ["minimum_load"],
    );
  // Both lists have the same rules in the same order.
  const atOrigin = evaluate(load.origin);
  return evaluate(load.destination).flatMap((v, i) => {
    const other = atOrigin[i];
    if (v.ruleId === null || !other) return [];
    const rule = ruleParameters.safeParse(byId.get(v.ruleId));
    const minimum =
      rule.success &&
      rule.data.type === "minimum_load" &&
      rule.data.params.mode === "credits"
        ? { amount: rule.data.params.minimum, system: rule.data.params.system }
        : null;
    const side = (
      { verdict }: { verdict: LoadSide["verdict"] },
      credits: AnalysisCreditAmount | null,
    ): LoadSide => ({
      verdict,
      missing: verdict === "no_cumple" ? missingTo(minimum, credits) : null,
    });
    return [
      {
        ruleId: v.ruleId,
        verdict:
          v.verdict === other.verdict ? v.verdict : "no_se_puede_comprobar",
        minimum,
        destination: side(v, load.destination),
        origin: side(other, load.origin),
        sourceUrl: v.sourceUrl,
        sourceQuote: v.sourceQuote,
      },
    ];
  });
}

/** The totals side by side; null when they cannot be compared. */
export function totalsOf({ destination, origin }: Load): Totals | null {
  if (!destination || !origin || destination.system !== origin.system)
    return null;
  const units =
    parseExactDecimalUnits(destination.amount) -
    parseExactDecimalUnits(origin.amount);
  return {
    destination,
    origin,
    difference: {
      amount: formatExactDecimalUnits(units < 0n ? -units : units),
      system: origin.system,
    },
  };
}

/** A question for the coordinator, never a reason to leave anything out. */
export function balanceOf(
  { balance: rule }: Pick<SemesterFallbackInput, "balance">,
  load: Load,
): Balance | null {
  const totals = totalsOf(load);
  if (!rule || !totals || totals.difference.system !== rule.system) return null;
  return {
    ...totals,
    state: isZero(totals.difference)
      ? "igual"
      : compareExactCredits(totals.difference.amount, rule.maximum) > 0
        ? "fuera"
        : "excepcion",
  };
}

function creditRule(
  input: SemesterFallbackInput,
  origin: AnalysisCreditAmount | null,
  destination: AnalysisCreditAmount | null,
): AnalysisRuleVerdict[] {
  return evaluateRules(
    input.rules,
    {
      asOf: input.asOf,
      scope: input.scope,
      block: { origin, destination },
    },
    ["block_credits"],
  ).filter((v) => v.ruleId !== null);
}

/** Words of a title that do not change its subject. Language data only. */
const LEVEL_WORDS = new Set(
  `avanzado avanzada advanced intermediate intermedio fundamentos fundamentals
  foundations grundlagen fondamenti basico basica basic principios principles
  general conceptos concepts elementos elements topics temas nociones moderno
  moderna modern aplicado aplicada applied taller workshop seminario seminar
  laboratorio laboratory lab practicas teoria theory metodos methods tecnicas
  techniques aplicaciones applications ampliacion`.split(/\s+/),
);

/**
 * Whole disciplines. A syllabus that names one often uses it, as «statistics
 * for the lab», so by itself it does not say what the course is about.
 */
const DISCIPLINES = new Set(
  `mathematics physics statistics probability programming computer-science
  algorithms software-engineering economics psychology sociology linguistics
  geography accounting marketing logistics electronics data-analysis
  data-science project-management optimization mathematical-modeling
  qualitative-research quantitative-research business-ethics`.split(/\s+/),
);

/** Titles of any degree: «trabajo fin de grado», «research project». */
const FORMAL_WORDS = new Set(
  `trabajo fin final grado master project projects proyecto proyectos externas
  practica practice practical practicum prakticum praktikum placement internship
  thesis dissertation tesis tesina memoria bachelor degree work year unidad unit
  modulo optativa elective optional special especial especiales selected
  seleccion independent independiente directed dirigido reading readings lectura
  lecturas research investigacion study studies estudio estudios credits
  creditos formacion training activities actividades abschlussarbeit
  bachelorarbeit masterarbeit projekt arbeit projet stage memoire travail
  recherche progetto tirocinio tesi lavoro laurea projeto estagio trabalho
  projecte treball`.split(/\s+/),
);

/** Alone they do not say of what: «design», «análisis». */
const BROAD_WORDS = new Set(
  `analisis analysis design diseno management gestion systems system sistemas
  sistema communication comunicacion development desarrollo process processes
  procesos tools herramientas skills habilidades professional profesional
  science sciences ciencia ciencias engineering ingenieria technology
  technologies tecnologia tecnologias innovation innovacion`.split(/\s+/),
);

/** What is compared of a guide. */
type Read = {
  subjects: AcademicEvidence;
  title: string;
  /** The title without its level; null when it names no subject. */
  named: string | null;
};

function readOf(edition: AnalysisEditionInput): Read {
  const words = titleWordsOf(edition.title).filter((w) => !LEVEL_WORDS.has(w));
  const own = words.filter((w) => !FORMAL_WORDS.has(w));
  const names = own.length > 1 || own.some((w) => !BROAD_WORDS.has(w));
  const subjects = academicEvidenceOf(edition);
  // «Machine learning» and «machine elements» are left with the same word.
  const known = [...subjects].flatMap(([id, m]) => (m.title > 0 ? [id] : []));
  return {
    subjects,
    title: edition.title,
    named: names ? [...words, ...known].join(" ") : null,
  };
}

/** What two guides need in common to be worth showing. */
const ENOUGH = 3;

export type SharedSubject = {
  word: SharedWord;
  weight: number;
  in: number;
  /** One word, in a title with others that we do not know. */
  loose: boolean;
};

/** Both guides are about it, and not only name it. */
const HALF = 0.5;

export type Common = {
  /** Nothing when it is too little to be worth showing. */
  found: SharedSubject[];
  /** How much of both guides is about the same, from 0 to 1. */
  part: number;
};

/** One that covers several courses has less room for each. */
export const isAbout = (c: Common | undefined, among: number) =>
  c !== undefined && c.found.length > 0 && c.part * among >= HALF;

/**
 * The subjects that two guides have in common. The same title is one, also
 * when the glossary does not have it. Of those of the glossary, one in both
 * titles is enough, unless it is a single word beside others that we do not
 * know: «física» and «educación física». Then both syllabi have to name it
 * too. In one title and the other syllabus it needs one more, and in both
 * syllabi there must be three. A subject of many syllabi of the destination
 * says nothing. Everyday words never count, however many there are.
 *
 * Naming a subject is not being about it: `part` compares title with title
 * and syllabus with syllabus. Nobody has evaluated either of them.
 */
function shared(
  candidate: Read,
  other: Read,
  side: SharedWord["with"],
  guidesWith: ReadonlyMap<string, number>,
  common: number,
): Common {
  const found: SharedSubject[] = [];
  let title = 0;
  let syllabus = 0;
  for (const [id, own] of candidate.subjects) {
    const theirs = other.subjects.get(id);
    if (!theirs) continue;
    const titles = Number(own.title > 0) + Number(theirs.title > 0);
    const count = guidesWith.get(id) ?? 0;
    if (titles < 2 && count > common) continue;
    title += Math.min(own.title, theirs.title);
    syllabus += Math.min(own.syllabus, theirs.syllabus);
    const loose =
      (own.oneWord || theirs.oneWord) && (own.qualified || theirs.qualified);
    const clear = !loose || (own.syllabus > 0 && theirs.syllabus > 0);
    const weight =
      titles === 2
        ? clear
          ? ENOUGH
          : 2
        : 1 + titles - Number(DISCIPLINES.has(id));
    if (weight > 0)
      found.push({
        word: { word: own.text, other: theirs.text, with: side },
        weight,
        in: count,
        loose,
      });
  }
  // Whole titles, unless a name of both already says it.
  const named = candidate.named !== null && candidate.named === other.named;
  if (named && !found.some((f) => f.weight === ENOUGH))
    found.push({
      word: { word: candidate.title, other: other.title, with: side },
      weight: ENOUGH,
      in: 0,
      loose: false,
    });
  // Half of «sports statistics» is a word that may be about anything.
  const lone = found.length === 1 && found[0]?.loose;
  return found.reduce((n, f) => n + f.weight, 0) < ENOUGH
    ? { found: [], part: 0 }
    : { found, part: named ? 1 : lone ? 0 : Math.max(title, syllabus) };
}

const verdictOf = (
  verdicts: readonly AnalysisRuleVerdict[],
): AnalysisRuleVerdict["verdict"] | null =>
  verdicts.length === 0
    ? null
    : verdicts.some((v) => v.verdict === "no_cumple")
      ? "no_cumple"
      : verdicts.some((v) => v.verdict === "no_se_puede_comprobar")
        ? "no_se_puede_comprobar"
        : "cumple";

/**
 * Taught, at least in part, when the student is not there, by both dates and
 * without a sourced rule that admits it.
 */
function isOtherPeriod(
  candidate: BaseLayerCandidate,
  mobility: MobilityPeriod,
): boolean {
  const teaching = candidate.edition.periodNormalized;
  const sourced = candidate.periodVerdicts.filter((v) => v.ruleId !== null);
  return (
    verdictOf(sourced) !== "cumple" &&
    ((mobility === "S1" && (teaching === "S2" || teaching === "anual")) ||
      (mobility === "S2" && (teaching === "S1" || teaching === "anual")))
  );
}

/** Languages of the semester as it is: having them was the student's choice. */
export const languagesOf = (
  blocks: readonly SemesterBlock[],
  guideOf: (courseKey: string) => AnalysisEditionInput | undefined,
): ReadonlySet<string> =>
  new Set(
    blocks.flatMap((b) =>
      b.destination.flatMap((c) => guideOf(c.key)?.languages ?? []),
    ),
  );

/** Why a guide that no rule excludes is still not for this student. */
export function notForStudent(
  input: Pick<SemesterFallbackInput, "mobilityPeriod" | "speaks">,
  candidate: BaseLayerCandidate,
  chosen: ReadonlySet<string>,
): "otro_periodo" | "idioma" | null {
  const { languages } = candidate.edition;
  if (isOtherPeriod(candidate, input.mobilityPeriod)) return "otro_periodo";
  return input.speaks(languages) === false &&
    !languages.some((l) => chosen.has(l))
    ? "idioma"
    : null;
}

type Loss = {
  course: SemesterCourse;
  block: SemesterBlock;
  remaining: SemesterCourse[];
  others: SemesterBlock[];
};

/** What is known of the origin courses of a match before looking for one. */
type Origins = {
  /** What stays talks about them and the lost course did not. */
  carried: ReadonlySet<string>;
  /** Their guide names nothing that we know. */
  unread: ReadonlySet<string>;
};

/** What a guide of the destination has in common with a course that falls. */
type Related = {
  words: SharedWord[];
  weight: number;
  /** Origin courses of the match that it is about. */
  origins: ReadonlySet<string>;
  /** Those that it names at all. */
  partly: ReadonlySet<string>;
  /** It is about the same as the course that falls. */
  alike: boolean;
};

type Ranked = Related & { candidate: BaseLayerCandidate };

export const toItem = (e: AnalysisEditionInput): SemesterCourse => ({
  key: e.courseId,
  title: e.title,
  creditsValue: e.creditsValue,
  creditsSystem: e.creditsSystem,
  period: e.periodNormalized,
});

/** What is known and unknown of the guides of the new courses. */
export function guideDoubts(
  input: Pick<
    SemesterFallbackInput,
    "mobilityPeriod" | "academicYear" | "speaks"
  >,
  /** When the course they replace is taught; null when they replace none. */
  replaced: MobilityPeriod | null,
  courses: readonly BaseLayerCandidate[],
): FallbackDoubt[] {
  const titles = (of: (e: AnalysisEditionInput) => boolean) =>
    courses.filter((c) => of(c.edition)).map((c) => c.edition.title);
  const doubts: FallbackDoubt[] = [];
  const named = (
    code:
      | "periodo_desconocido"
      | "anual"
      | "otro_semestre"
      | "idioma_desconocido"
      | "idioma_fuera"
      | "sin_temario",
    list: string[],
  ) => {
    if (list.length > 0) doubts.push({ code, courses: list });
  };
  const { mobilityPeriod: mobility, academicYear } = input;
  named(
    "periodo_desconocido",
    titles((e) => e.periodNormalized === "desconocido"),
  );
  if (mobility === "desconocido")
    doubts.push({ code: "tu_periodo_desconocido" });
  named(
    "anual",
    titles((e) => mobility.startsWith("S") && e.periodNormalized === "anual"),
  );
  named(
    "otro_semestre",
    titles(
      (e) =>
        !mobility.startsWith("S") &&
        e.periodNormalized.startsWith("S") &&
        (replaced ?? "").startsWith("S") &&
        e.periodNormalized !== replaced,
    ),
  );
  named(
    "idioma_desconocido",
    titles((e) => input.speaks(e.languages) === null),
  );
  named(
    "idioma_fuera",
    titles((e) => input.speaks(e.languages) === false),
  );
  named(
    "sin_temario",
    titles((e) => !e.contents?.trim() && !e.learningOutcomes?.trim()),
  );
  const old = titles(
    (e) => academicYear !== null && e.academicYear !== academicYear,
  );
  if (old.length > 0)
    doubts.push({
      code: "guia_otro_curso",
      courses: old,
      years: [
        ...new Set(
          courses
            .map((c) => c.edition.academicYear)
            .filter((year) => year !== academicYear),
        ),
      ].sort(),
    });
  const seen = new Set<string>();
  for (const verdict of courses.flatMap((c) => [
    ...c.periodVerdicts,
    ...c.languageVerdicts,
  ])) {
    const key = `${verdict.ruleId}:${verdict.verdict}`;
    // The guide or the profile already says what is missing.
    if (!verdict.ruleId || verdict.verdict === "cumple" || seen.has(key))
      continue;
    seen.add(key);
    doubts.push({ code: "norma", verdict });
  }
  return doubts;
}

function alternativeOf(
  input: SemesterFallbackInput,
  loss: Loss,
  added: readonly Ranked[],
  evaluated: EvaluatedBlock | null,
  { carried, unread }: Origins,
): FallbackAlternative {
  const courses = added.map((a) => a.candidate);
  const { block, others } = loss;
  const byKey = new Map(block.origin.map((c) => [c.key, c]));
  // One evaluated by an analysis replaces the match as a whole.
  const kept = evaluated
    ? loss.remaining.filter((c) => evaluated.destinationKeys.includes(c.key))
    : loss.remaining;
  const left = evaluated
    ? block.origin.filter((c) => !evaluated.originKeys.includes(c.key))
    : [];
  const extra = (evaluated?.originKeys ?? []).flatMap((key) => {
    const edition = input.originEditions.find((e) => e.courseId === key);
    return !byKey.has(key) && edition ? [toItem(edition)] : [];
  });
  const destination = [...kept, ...courses.map((c) => toItem(c.edition))];
  const origin = [...block.origin.filter((c) => !left.includes(c)), ...extra];
  const originCredits = amountOf(origin);
  const destinationCredits = amountOf(destination);
  const verdicts = creditRule(input, originCredits, destinationCredits);
  const rule = verdictOf(verdicts);

  // Not worse than before, or enough for the origin courses: either will do.
  // 10 credits for 6 is the usual case and is not a shortfall.
  const gaps = [
    missingTo(originCredits, destinationCredits),
    missingTo(amountOf(block.destination), destinationCredits),
  ].filter((gap) => gap !== null);
  const enough = gaps.length === 0 ? null : gaps.some(isZero);
  const [smallest] = [...gaps].sort((a, b) =>
    compareExactCredits(a.amount, b.amount),
  );
  // An analysis read both guides. Otherwise each origin course needs a new one
  // that talks about it: credits alone cover nothing.
  const unseen = evaluated
    ? []
    : block.origin.filter(
        (c) => !carried.has(c.key) && !added.some((a) => a.origins.has(c.key)),
      );
  const hasGuide = (c: SemesterCourse) =>
    input.originEditions.some((e) => e.courseId === c.key);
  const noGuide = unseen.filter((c) => !hasGuide(c));
  // Not knowing what it is about is not having nothing in common.
  const unknown = unseen.filter((c) => unread.has(c.key));
  // Then what is known is how close they are to the course that falls.
  const alike = added.some((a) => a.alike);
  const known = unseen.filter((c) => hasGuide(c) && !unread.has(c.key));
  const partly = known.filter((c) => added.some((a) => a.partly.has(c.key)));
  const apart = known.filter((c) => !partly.includes(c));
  const strength: FallbackStrength =
    left.length > 0 ||
    known.length > 0 ||
    (unseen.length > 0 && !alike) ||
    rule === "no_cumple" ||
    (rule !== "cumple" && enough === false)
      ? "parcial"
      : noGuide.length + unknown.length === 0 && (rule === "cumple" || enough)
        ? "completa"
        : "por_comprobar";

  const all = [...others.flatMap((b) => b.destination), ...destination];
  const before = amountOf([
    ...others.flatMap((b) => b.destination),
    ...block.destination,
  ]);
  const semester: Load = {
    destination: amountOf(all),
    origin: amountOf([...others.flatMap((b) => b.origin), ...origin]),
  };
  const lost = missingTo(before, semester.destination);
  const released = loss.remaining.filter((c) => !kept.includes(c));

  const doubts: FallbackDoubt[] = [];
  if (!evaluated) doubts.push({ code: "sin_evaluar" });
  for (const doubt of evaluated?.doubts ?? [])
    doubts.push({ code: "analisis", ...doubt });
  if (apart.length > 0)
    doubts.push({ code: "sin_comun", courses: apart.map((c) => c.title) });
  if (partly.length > 0)
    doubts.push({
      code: "comun_en_parte",
      courses: partly.map((c) => c.title),
    });
  if (noGuide.length > 0)
    doubts.push({
      code: "origen_sin_guia",
      courses: noGuide.map((c) => c.title),
    });
  if (unknown.length > 0)
    doubts.push({
      code: "origen_sin_materia",
      courses: unknown.map((c) => c.title),
    });
  if (left.length > 0)
    doubts.push({ code: "deja_origen", courses: left.map((c) => c.title) });
  if (released.length > 0)
    doubts.push({
      code: "suelta_destino",
      courses: released.map((c) => c.title),
    });
  if (enough === false && smallest)
    doubts.push({ code: "faltan_creditos", missing: smallest });
  if (enough === null) doubts.push({ code: "creditos_sin_comparar" });
  for (const verdict of verdicts)
    if (verdict.verdict !== "cumple") doubts.push({ code: "norma", verdict });
  if (lost && !isZero(lost))
    doubts.push({ code: "semestre_con_menos", missing: lost });
  const balance = balanceOf(input, semester);
  if (balance && balance.state !== "igual")
    doubts.push({ code: "totales", balance });
  doubts.push(...guideDoubts(input, loss.course.period, courses));

  const words: SharedWord[] = [];
  for (const word of added.flatMap((a) => a.words))
    if (!words.some((w) => w.word === word.word)) words.push(word);
  return {
    id: evaluated?.id ?? courses.map((c) => c.edition.editionId).join("+"),
    courses: courses.map((c) => c.edition),
    evaluated: evaluated && { blockId: evaluated.id, status: evaluated.status },
    strength,
    words: words.slice(0, MAX_WORDS),
    changes: {
      origin: { out: left, in: extra },
      destination: {
        out: [loss.course, ...released],
        in: courses.map((c) => toItem(c.edition)),
      },
    },
    block: { origin: originCredits, destination: destinationCredits },
    semester,
    keepsSemesterCredits: lost && isZero(lost),
    minimum: minimumLoad(input, semester),
    doubts,
  };
}

const STRENGTH = { completa: 0, por_comprobar: 1, parcial: 2 } as const;
const EVALUATED = { recomendada: 0, condicional: 1 } as const;

const NOTHING_KNOWN: Origins = { carried: new Set(), unread: new Set() };

type Known = {
  destination: ReadonlyMap<string, AnalysisEditionInput>;
  candidates: BaseLayerCandidate[];
  excludedByRule: ReturnType<
    typeof selectBaseLayerCandidates
  >["excludedByRule"];
  /** Per course that falls and guide, what they have in common. */
  related: Map<string, Map<string, Related>>;
  origins: Map<string, Origins>;
  /** Whether the guide names a subject that we know. */
  recognised: (edition: AnalysisEditionInput) => boolean;
  originOf: (block: SemesterBlock) => AnalysisEditionInput[];
};

type RulesInput = Pick<
  SemesterFallbackInput,
  | "rules"
  | "asOf"
  | "scope"
  | "mobilityPeriod"
  | "studentLanguages"
  | "vectorsByEditionId"
>;

const rulesOf = (input: RulesInput) => ({
  rules: input.rules,
  asOf: input.asOf,
  scope: input.scope,
  mobilityPeriod: input.mobilityPeriod,
  studentLanguages: input.studentLanguages,
  vectorsByEditionId: input.vectorsByEditionId,
});

/** First what says most, each word of the alternative once. */
export function wordsToShow(found: readonly SharedSubject[]): SharedWord[] {
  const words = new Map<string, SharedWord>();
  for (const { word } of [...found].sort(
    (a, b) =>
      Number(b.word.with === "origen") - Number(a.word.with === "origen") ||
      b.weight - a.weight ||
      a.in - b.in ||
      (a.word.word < b.word.word ? -1 : Number(a.word.word > b.word.word)),
  )) {
    const key = word.word.toLowerCase();
    if (!words.has(key)) words.set(key, word);
  }
  return [...words.values()].slice(0, MAX_WORDS);
}

/**
 * The rules on periods and languages, for every guide of the destination.
 * Nothing is compared, so it goes without the texts, whose analysis is what
 * takes time.
 */
export function applyGuideRules(
  input: RulesInput & Pick<SemesterFallbackInput, "destinationEditions">,
) {
  const { allCandidates, excludedByRule } = selectBaseLayerCandidates({
    ...rulesOf(input),
    originEditions: [],
    destinationEditions: input.destinationEditions
      .filter(hasRepresentableCredits)
      .map((e) => ({
        ...e,
        title: "",
        contents: null,
        learningOutcomes: null,
      })),
  });
  const whole = new Map(input.destinationEditions.map((e) => [e.editionId, e]));
  return {
    candidates: allCandidates.map((c) => ({
      ...c,
      edition: whole.get(c.edition.editionId) ?? c.edition,
    })),
    excludedByRule,
  };
}

/** What was read of each guide. */
export type GuideReads = Map<AnalysisEditionInput, Read>;

/**
 * Compares guides of a destination with others, by what they talk about. Each
 * guide is read once: a large catalogue does not fit in the memory of the
 * evidence, and would be read again for every course it is compared with.
 */
export function subjectReader(
  destinationEditions: readonly AnalysisEditionInput[],
  reads: GuideReads = new Map(),
) {
  const read = (e: AnalysisEditionInput) => {
    const known = reads.get(e) ?? readOf(e);
    reads.set(e, known);
    return known;
  };
  const guidesWith = new Map<string, number>();
  /** The guides that name each subject, and whether in the title. */
  const naming = new Map<
    string,
    { guide: AnalysisEditionInput; inTitle: boolean }[]
  >();
  const titled = new Map<string, AnalysisEditionInput[]>();
  const add = <T>(map: Map<string, T[]>, key: string, value: T) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const guide of destinationEditions) {
    const { subjects, named } = read(guide);
    for (const [id, { title }] of subjects) {
      guidesWith.set(id, (guidesWith.get(id) ?? 0) + 1);
      add(naming, id, { guide, inTitle: title > 0 });
    }
    if (named !== null) add(titled, named, guide);
  }
  const common = Math.max(5, Math.floor(destinationEditions.length / 12));
  const between = (
    e: AnalysisEditionInput,
    other: AnalysisEditionInput,
    side: SharedWord["with"],
  ) => shared(read(e), read(other), side, guidesWith, common);
  /**
   * What `between` finds with every guide of the destination, only for those
   * that have something. It looks at the subjects of the other guide, not at
   * every pair, which is what takes time in a large catalogue.
   */
  const withAll = (other: AnalysisEditionInput, side: SharedWord["with"]) => {
    // Never less than what `shared` would give: it only saves reading a pair.
    const most = new Map<AnalysisEditionInput, number>();
    const { subjects, named } = read(other);
    for (const [id, theirs] of subjects)
      for (const { guide, inTitle } of naming.get(id) ?? []) {
        const titles = Number(inTitle) + Number(theirs.title > 0);
        most.set(guide, (most.get(guide) ?? 0) + 1 + titles);
      }
    if (named !== null)
      for (const guide of titled.get(named) ?? []) most.set(guide, ENOUGH);
    return [...most].flatMap(([guide, weight]) => {
      if (weight < ENOUGH) return [];
      const common = between(guide, other, side);
      return common.found.length > 0 ? [{ guide, common }] : [];
    });
  };
  return { between, withAll, read };
}

/** Reads many guides, which takes a while, without holding the process. */
export async function readSubjects(
  editions: readonly AnalysisEditionInput[],
): Promise<GuideReads> {
  const reads: GuideReads = new Map();
  let since = performance.now();
  for (const edition of editions) {
    reads.set(edition, readOf(edition));
    if (performance.now() - since < 20) continue;
    await new Promise((resolve) => setImmediate(resolve));
    since = performance.now();
  }
  return reads;
}

/** What every loss needs, worked out once for the whole semester. */
function prepare(input: SemesterFallbackInput, losses: readonly Loss[]): Known {
  const origin = new Map(input.originEditions.map((e) => [e.courseId, e]));
  const destination = new Map(
    input.destinationEditions.map((e) => [e.courseId, e]),
  );
  const originOf = (block: SemesterBlock) =>
    block.origin.map((c) => origin.get(c.key)).filter((e) => e !== undefined);
  const { candidates, excludedByRule } = applyGuideRules(input);
  const { between, read } = subjectReader(input.destinationEditions);
  const keysOf = (list: readonly AnalysisEditionInput[]) =>
    list.map((e) => e.courseId);
  const related: Known["related"] = new Map();
  const originsOf: Known["origins"] = new Map();
  const recognised = (e: AnalysisEditionInput) => read(e).subjects.size > 0;
  for (const { course, block, remaining } of losses) {
    const lost = destination.get(course.key);
    const origins = originOf(block);
    const found = new Map<string, Related>();
    for (const e of input.destinationEditions) {
      const withOrigin = origins.map((o) => between(e, o, "origen"));
      const withLost = lost && between(e, lost, "destino");
      // Each guide by itself: a bit of one and a bit of another are not a
      // subject. The origin goes first: it is what has to be covered.
      const all = [
        ...withOrigin.flatMap((c) => c.found),
        ...(withLost?.found ?? []),
      ];
      if (all.length > 0)
        found.set(e.editionId, {
          words: wordsToShow(all),
          weight: all.reduce((n, f) => n + f.weight, 0),
          origins: new Set(
            keysOf(
              origins.filter((_, i) => isAbout(withOrigin[i], origins.length)),
            ),
          ),
          partly: new Set(
            keysOf(origins.filter((_, i) => withOrigin[i]?.found.length)),
          ),
          alike: isAbout(withLost, 1),
        });
    }
    related.set(course.key, found);
    originsOf.set(course.key, {
      carried: new Set(
        origins
          .filter(
            (o) =>
              lost &&
              !isAbout(between(lost, o, "origen"), origins.length) &&
              remaining.some((c) => {
                const stays = destination.get(c.key);
                return (
                  stays && isAbout(between(stays, o, "origen"), origins.length)
                );
              }),
          )
          .map((o) => o.courseId),
      ),
      unread: new Set(
        origins.filter((o) => !recognised(o)).map((o) => o.courseId),
      ),
    });
  }
  return {
    destination,
    candidates,
    excludedByRule,
    related,
    origins: originsOf,
    recognised,
    originOf,
  };
}

/** How far the totals of the agreement are from what the rule asks. */
function totalsTier(a: FallbackAlternative): 0 | 1 | 2 {
  const doubt = a.doubts.find((d) => d.code === "totales");
  if (doubt?.code !== "totales") return 0;
  return doubt.balance.state === "fuera" ? 2 : 1;
}

/** Doubts that may leave the replacement out: it cannot be counted on yet. */
const OPEN = new Set<FallbackDoubt["code"]>([
  "periodo_desconocido",
  "tu_periodo_desconocido",
  "otro_semestre",
  "anual",
  "idioma_desconocido",
  "idioma_fuera",
  "norma",
]);
const isOpen = (a: FallbackAlternative) =>
  totalsTier(a) === 2 || a.doubts.some((d) => OPEN.has(d.code));

/** Doubts for lack of a fact, not for something that has to be settled. */
const isUnknown = (doubt: FallbackDoubt) =>
  doubt.code === "norma"
    ? doubt.verdict.verdict === "no_se_puede_comprobar"
    : doubt.code === "periodo_desconocido" ||
      doubt.code === "tu_periodo_desconocido" ||
      doubt.code === "idioma_desconocido";

/** Behind goes what has something in the way, and in each half the totals. */
const USE_TIERS = [0, 1, 2, 3, 4] as const;
const useTier = (a: FallbackAlternative) => totalsTier(a) + (isOpen(a) ? 2 : 0);

/** What the student could go on with first; `sort` keeps the rest as it was. */
const byUse = (a: FallbackAlternative, b: FallbackAlternative) =>
  STRENGTH[a.strength] - STRENGTH[b.strength] ||
  useTier(a) - useTier(b) ||
  Number(!a.keepsSemesterCredits) - Number(!b.keepsSemesterCredits);

const sameCourses = (keys: readonly string[]) => [...keys].sort().join("+");

type Single = { entry: Ranked; alternative: FallbackAlternative };

type Sifted = {
  loss: Loss;
  discarded: FallbackDiscard[];
  fromAnalysis: FallbackAlternative[];
  /** No more than can be shown, and still without comparing the texts. */
  singles: Single[];
  /** Read by an analysis, which offers them already: only for a pair. */
  halves: Single[];
  /** What each evaluated one adds, not to be offered as not evaluated. */
  evaluated: ReadonlySet<string>;
  looked: number;
  unrelated: number;
};

/** What is free, what is not and why, for one course that falls. */
function sift(input: SemesterFallbackInput, loss: Loss, known: Known): Sifted {
  const { course, block, remaining, others } = loss;
  const origins = known.origins.get(course.key) ?? NOTHING_KNOWN;
  const relatedOf = (edition: AnalysisEditionInput) =>
    known.related.get(course.key)?.get(edition.editionId);
  const usedBy = new Map(
    others.flatMap((b) => b.destination.map((c) => [c.key, b.id] as const)),
  );
  const own = new Set(block.destination.map((c) => c.key));

  const discarded: FallbackDiscard[] = [];
  const free: Ranked[] = [];
  const usable = new Map<string, Ranked>();
  let looked = 0;
  let unrelated = 0;
  const chosen = languagesOf(input.blocks, (key) => known.destination.get(key));
  for (const candidate of known.candidates) {
    const { edition } = candidate;
    if (own.has(edition.courseId)) continue;
    const usedIn = usedBy.get(edition.courseId);
    const related = relatedOf(edition);
    if (usedIn !== undefined) {
      if (related)
        discarded.push({
          course: edition,
          reason: "en_otra_union",
          blockId: usedIn,
        });
      continue;
    }
    looked++;
    const reason = notForStudent(input, candidate, chosen);
    if (reason) {
      if (related) discarded.push({ course: edition, reason });
      continue;
    }
    const entry: Ranked = {
      candidate,
      ...(related ?? {
        words: [],
        weight: 0,
        origins: new Set(),
        partly: new Set(),
        alike: false,
      }),
    };
    usable.set(edition.courseId, entry);
    if (related) free.push(entry);
    else unrelated++;
  }
  for (const excluded of known.excludedByRule) {
    const edition = input.destinationEditions.find(
      (e) => e.editionId === excluded.editionId,
    );
    if (!edition || own.has(edition.courseId) || usedBy.has(edition.courseId))
      continue;
    looked++;
    if (relatedOf(edition))
      discarded.push({
        course: edition,
        reason: "norma",
        verdicts: [
          ...excluded.periodVerdicts,
          ...excluded.languageVerdicts,
        ].filter((v) => v.verdict === "no_cumple"),
      });
  }

  const busyOrigins = new Set(
    others.flatMap((b) => b.origin.map((c) => c.key)),
  );
  // What an analysis read for these origin courses is not offered once more
  // as if nobody had looked at it.
  const alone = new Set<string>();
  const evaluated = new Set<string>();
  const fromAnalysis = input.evaluated.flatMap((e) => {
    const added = e.destinationKeys.filter(
      (key) => !remaining.some((c) => c.key === key),
    );
    const entries = added.flatMap((key) => usable.get(key) ?? []);
    if (
      added.length === 0 ||
      entries.length !== added.length ||
      !e.originKeys.some((key) => block.origin.some((c) => c.key === key)) ||
      e.originKeys.some((key) => busyOrigins.has(key))
    )
      return [];
    for (const key of added) alone.add(key);
    evaluated.add(sameCourses(added));
    return [alternativeOf(input, loss, entries, e, origins)];
  });
  const all = free
    .map((entry) => ({
      entry,
      alternative: alternativeOf(input, loss, [entry], null, origins),
    }))
    .sort(
      (a, b) =>
        byUse(a.alternative, b.alternative) || b.entry.weight - a.entry.weight,
    );
  const isRead = (x: Single) => alone.has(x.entry.candidate.edition.courseId);
  const singles = all.filter((x) => !isRead(x));
  // For the pairs, some of each origin course have to be among them.
  const first = new Set(
    block.origin.flatMap((c) =>
      singles
        .filter(
          (x) =>
            x.alternative.strength === "parcial" && x.entry.origins.has(c.key),
        )
        .slice(0, Math.ceil(PAIR_POOL / block.origin.length)),
    ),
  );
  const whole = singles.filter((x) => x.alternative.strength !== "parcial");
  return {
    loss,
    discarded,
    fromAnalysis,
    singles: [
      ...whole,
      ...first,
      ...singles.filter(
        (x) => x.alternative.strength === "parcial" && !first.has(x),
      ),
    ].slice(0, MAX_REPLACEMENTS),
    halves: all.filter(isRead),
    evaluated,
    looked,
    unrelated,
  };
}

/**
 * How close the guides that go first are to those of the semester. Comparing
 * whole texts is what takes time: the others keep their order, after these.
 */
function compare(
  input: SemesterFallbackInput,
  sifted: readonly Sifted[],
  known: Known,
): (loss: Loss, candidate: BaseLayerCandidate) => number {
  const semester = sifted
    .flatMap(({ loss: { course, block } }) => [
      known.destination.get(course.key),
      ...known.originOf(block),
    ])
    .filter((e) => e !== undefined);
  // The first of each course, then the second: none is left without its own.
  const shown = new Map<string, AnalysisEditionInput>();
  for (let i = 0; i < MAX_REPLACEMENTS; i++)
    for (const { singles } of sifted) {
      const edition = singles[i]?.entry.candidate.edition;
      if (edition && shown.size < MAX_COMPARED)
        shown.set(edition.editionId, edition);
    }
  const scores = new Map(
    shown.size === 0
      ? []
      : selectBaseLayerCandidates({
          ...rulesOf(input),
          originEditions: [
            ...new Map(semester.map((e) => [e.editionId, e])).values(),
          ],
          destinationEditions: [...shown.values()],
        }).allCandidates.map((c) => [
          c.edition.editionId,
          c.pairScoresByOriginEditionId,
        ]),
  );
  // As close to the lost course as to the origin ones, whichever its words.
  return ({ course, block }, candidate) => {
    const pair = (e: AnalysisEditionInput) =>
      scores.get(candidate.edition.editionId)?.get(e.editionId) ?? 0;
    const lost = known.destination.get(course.key);
    const origins = known.originOf(block).map(pair);
    return (
      (lost ? pair(lost) : 0) +
      origins.reduce((n, score) => n + score, 0) / Math.max(1, origins.length)
    );
  };
}

function fallbackOf(
  input: SemesterFallbackInput,
  sifted: Sifted,
  known: Known,
  closeness: ReturnType<typeof compare>,
): CourseFallback {
  const { loss, discarded, fromAnalysis, singles, looked, unrelated } = sifted;
  const { course, block, remaining, others } = loss;
  const lostEdition = known.destination.get(course.key);
  const originEditions = known.originOf(block);
  const origins = known.origins.get(course.key) ?? NOTHING_KNOWN;
  const ranked = singles
    .map((x) => ({ ...x, score: closeness(loss, x.entry.candidate) }))
    .sort((a, b) => b.score - a.score);
  const pairs: FallbackAlternative[] = [];
  // Those of the analysis first: somebody read them for this course.
  const short = [...sifted.halves, ...ranked].filter(
    (x) => x.alternative.strength === "parcial",
  );
  const pool = [
    ...new Set(
      block.origin.flatMap((c) =>
        short
          .filter((x) => x.entry.origins.has(c.key))
          .slice(0, Math.ceil(PAIR_POOL / block.origin.length)),
      ),
    ),
  ];
  if (!fromAnalysis.some((a) => a.strength !== "parcial"))
    for (const [i, first] of pool.entries())
      for (const second of pool.slice(i + 1)) {
        const keys = [first, second].map(
          (x) => x.entry.candidate.edition.courseId,
        );
        if (sifted.evaluated.has(sameCourses(keys))) continue;
        const pair = alternativeOf(
          input,
          loss,
          [first.entry, second.entry],
          null,
          origins,
        );
        if (pair.strength === "completa") pairs.push(pair);
      }
  // First evaluated, then alone, then in pairs, and inside each the closest.
  const alternatives = [
    ...fromAnalysis.sort(
      (a, b) =>
        EVALUATED[a.evaluated?.status ?? "condicional"] -
        EVALUATED[b.evaluated?.status ?? "condicional"],
    ),
    ...ranked.map((x) => x.alternative).sort(byUse),
    ...pairs.sort(byUse).slice(0, MAX_PAIRS),
  ].sort((a, b) => STRENGTH[a.strength] - STRENGTH[b.strength]);

  const everything = input.blocks.flatMap((b) => b.destination);
  const covered = input.blocks.flatMap((b) => b.origin);
  const destinationCredits: CreditChange = {
    before: amountOf(everything),
    after: totalOf(
      [...others.flatMap((b) => b.destination), ...remaining],
      everything,
    ),
  };
  const originCredits: CreditChange = {
    before: amountOf(covered),
    after: totalOf(
      others.flatMap((b) => b.origin),
      covered,
    ),
  };
  // Without any guide to compare with, silence is not «there is none».
  const compared = [lostEdition, ...originEditions].filter((e) => !!e);
  const unread =
    input.destinationEditions.length === 0 || compared.length === 0
      ? ("sin_guias" as const)
      : alternatives.length === 0 &&
          unrelated > 0 &&
          !compared.some(known.recognised)
        ? ("sin_materia" as const)
        : null;
  return {
    course,
    blockId: block.id,
    uncovered: [...block.origin],
    remaining,
    untouched: others.map((b) => b.id),
    gap: missingTo(
      amountOf(block.origin),
      totalOf(remaining, block.destination),
    ),
    destinationCredits,
    originCredits,
    balance: {
      before: balanceOf(input, {
        destination: destinationCredits.before,
        origin: originCredits.before,
      }),
      after: balanceOf(input, {
        destination: destinationCredits.after,
        origin: originCredits.after,
      }),
    },
    minimum: {
      before: minimumLoad(input, {
        destination: destinationCredits.before,
        origin: originCredits.before,
      }),
      after: minimumLoad(input, {
        destination: destinationCredits.after,
        origin: originCredits.after,
      }),
    },
    alternatives,
    discarded,
    looked,
    unrelated,
    unread,
    level: unread
      ? "no_se_puede_comprobar"
      : alternatives.some((a) => a.strength !== "parcial")
        ? "compartido"
        : alternatives.length > 0
          ? "parcial"
          : "ninguno",
    reserve: null,
  };
}

/**
 * One replacement for each course, and no course for two: if two fall, both
 * plans still hold. It gives a reserve to as many courses as single
 * replacements allow (augmenting paths), and only then tries the pairs. Those
 * with nothing in the way of their language, their period or the totals of the
 * agreement go first, however close the others are.
 */
function keepReserves(courses: readonly CourseFallback[]): CourseFallback[] {
  const options = courses.map((c) =>
    c.alternatives
      .filter((a) => a.strength !== "parcial")
      .sort((a, b) => useTier(a) - useTier(b)),
  );
  const single = options.map((list) =>
    list.filter((a) => a.courses.length === 1),
  );
  const holder = new Map<string, number>();
  const given = new Map<number, FallbackAlternative>();
  const keysOf = (a: FallbackAlternative) => a.courses.map((c) => c.courseId);
  const assign = (index: number, tier: number, tried: Set<string>): boolean => {
    for (const option of single[index] ?? []) {
      const [key] = keysOf(option);
      if (!key || tried.has(key) || useTier(option) > tier) continue;
      tried.add(key);
      const other = holder.get(key);
      if (other !== undefined && !assign(other, tier, tried)) continue;
      holder.set(key, index);
      given.set(index, option);
      return true;
    }
    return false;
  };
  const order = courses
    .map((c, index) => ({
      index,
      key: c.course.key,
      n: single[index]?.length ?? 0,
    }))
    .sort((a, b) => a.n - b.n || (a.key < b.key ? -1 : Number(a.key > b.key)));
  for (const tier of USE_TIERS)
    for (const { index } of order)
      if (!given.has(index)) assign(index, tier, new Set());
  for (const { index } of order) {
    if (given.has(index)) continue;
    const pair = options[index]?.find(
      (a) => a.courses.length > 1 && keysOf(a).every((key) => !holder.has(key)),
    );
    if (!pair) continue;
    given.set(index, pair);
    for (const key of keysOf(pair)) holder.set(key, index);
  }
  return courses.map((c, index) => {
    const reserve = given.get(index);
    const alternatives = reserve
      ? [reserve, ...c.alternatives.filter((a) => a !== reserve)]
      : c.alternatives;
    return {
      ...c,
      ...(reserve ? { level: "propio" as const, reserve } : {}),
      alternatives,
    };
  });
}

/** What happens to the semester with each of its destination courses gone. */
export function semesterFallback(
  input: SemesterFallbackInput,
): SemesterFallback {
  const times = new Map<string, number>();
  for (const { key } of input.blocks.flatMap((b) => b.destination))
    times.set(key, (times.get(key) ?? 0) + 1);
  const repeated = new Map<string, SemesterCourse>();
  const losses: Loss[] = [];
  for (const block of input.blocks)
    for (const course of block.destination) {
      if ((times.get(course.key) ?? 0) > 1) {
        repeated.set(course.key, course);
        continue;
      }
      losses.push({
        course,
        block,
        remaining: block.destination.filter((c) => c !== course),
        others: input.blocks.filter((b) => b !== block),
      });
    }
  if (losses.length === 0)
    return { courses: [], repeated: [...repeated.values()] };
  const known = prepare(input, losses);
  const sifted = losses.map((loss) => sift(input, loss, known));
  const closeness = compare(input, sifted, known);
  return {
    courses: keepReserves(
      sifted.map((s) => fallbackOf(input, s, known, closeness)),
    ),
    repeated: [...repeated.values()],
  };
}

export type SemesterResilience = {
  /** Destination credits of the semester today. */
  credits: AnalysisCreditAmount;
  /** Courses that were taken away, one at a time. */
  cases: number;
  /** Cases with a whole replacement that keeps them and nothing in the way. */
  kept: number;
  /** Kept only if the coordinator or the student settles something known. */
  pending: number;
  /** Cases that could not be checked: neither kept nor lost. */
  unknown: number;
};

/**
 * «Conserva 30 ECTS en 4 de 5 casos»: a count of the cases that were checked,
 * one course less at a time. It is never a probability, and a replacement
 * that nobody has evaluated counts as such, not as an accepted one. Null when
 * the credits cannot be added up or nothing was checked.
 */
export function semesterResilience(
  fallback: SemesterFallback,
): SemesterResilience | null {
  const credits = fallback.courses[0]?.destinationCredits.before;
  if (!credits || fallback.repeated.length > 0) return null;
  let kept = 0;
  let pending = 0;
  let unknown = 0;
  for (const { alternatives, level } of fallback.courses) {
    const keeping = alternatives.filter(
      (a) => a.strength === "completa" && a.keepsSemesterCredits === true,
    );
    if (keeping.some((a) => !isOpen(a))) kept++;
    else if (keeping.some((a) => !a.doubts.some(isUnknown))) pending++;
    else if (
      level === "no_se_puede_comprobar" ||
      keeping.length > 0 ||
      alternatives.some((a) => a.strength === "por_comprobar")
    )
      unknown++;
  }
  return { credits, cases: fallback.courses.length, kept, pending, unknown };
}
