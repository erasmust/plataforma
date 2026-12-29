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
  type AcademicMention,
  academicEvidenceOf,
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

export type Balance = {
  destination: AnalysisCreditAmount;
  origin: AnalysisCreditAmount;
  difference: AnalysisCreditAmount;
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
  /** Covers every origin course without losing credits. */
  | "completa"
  /** It may, but the credits of both guides cannot be compared. */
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
  /** Free guides without words in common with the lost course or its origin. */
  unrelated: number;
  level: FallbackLevel;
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
const MAX_WORDS = 5;

type Item = Pick<SemesterCourse, "key" | "creditsValue" | "creditsSystem">;

/** Null when they cannot be added: two systems, or one course twice. */
function amountOf(items: readonly Item[]): AnalysisCreditAmount | null {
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

type Load = {
  destination: AnalysisCreditAmount | null;
  origin: AnalysisCreditAmount | null;
};

function minimumLoad(input: SemesterFallbackInput, load: Load): MinimumLoad[] {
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

/** A question for the coordinator, never a reason to leave anything out. */
function balanceOf(input: SemesterFallbackInput, load: Load): Balance | null {
  const { balance: rule } = input;
  const { destination, origin } = load;
  if (
    !rule ||
    !destination ||
    !origin ||
    destination.system !== rule.system ||
    origin.system !== rule.system
  )
    return null;
  const units =
    parseExactDecimalUnits(destination.amount) -
    parseExactDecimalUnits(origin.amount);
  const difference = {
    amount: formatExactDecimalUnits(units < 0n ? -units : units),
    system: rule.system,
  };
  return {
    destination,
    origin,
    difference,
    state: isZero(difference)
      ? "igual"
      : compareExactCredits(difference.amount, rule.maximum) > 0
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

/**
 * Words of any guide, in Spanish and English: they need another beside them
 * to name a subject, so two courses called «Proyecto de…» have nothing in
 * common yet. Language data only.
 */
const ANY_GUIDE = new Set(
  academicEvidenceOf({
    title: "",
    contents: `
      avanzado advanced fundamentos fundamentals foundations grundlagen
      fondamenti básico basic principios principles general conceptos concepts
      topics unidad unit chapter capítulo parte part sección section
      seminario seminar proyecto project taller workshop laboratorio
      laboratory prácticas practical ejercicios exercises trabajo work
      alumno profesor teacher lecture lecciones clases aprender
      skills capacidad ability conocimientos knowledge conocer know
      comprender understand understanding entender aplicar apply applied
      aplicaciones applications application utilizar using use uso
      desarrollar develop desarrollo development realizar perform
      analizar analyse analyze análisis analysis métodos methods
      técnicas techniques herramientas tools problemas problems
      resolver solve solución solution ejemplos examples casos cases
      examen exam teoría theory teórico theoretical
      diferentes different principales main important study nivel level
      sistema system datos data modelo model control proceso process
      información information diseño design estructura structure
      ciencia science ingeniería engineering gestión management
      tecnología technology digital moderno modern internacional
      international función function investigación research
      historia history introductory group grupo team equipo tiempo time
      number número simple complejo complex special especial selected
    `,
    learningOutcomes: null,
  }).words.keys(),
);

/** What two guides need in common: once in both titles, or adding up. */
const ENOUGH = 3;

/**
 * What the guide of a candidate and another one both talk about, or nothing
 * when it is too little. A subject in both titles is enough. In a title and
 * in the other syllabus it counts two, and in both syllabi one. A subject
 * that many guides of the destination have says nothing. It decides what is
 * worth showing, not what matches: nobody has evaluated it.
 */
function shared(
  candidate: AcademicEvidence,
  other: AcademicEvidence,
  side: SharedWord["with"],
  guidesWith: ReadonlyMap<string, number>,
  common: number,
): SharedWord[] {
  const found: { word: SharedWord; weight: number; in: number }[] = [];
  const add = (
    key: string,
    own: AcademicMention,
    theirs: AcademicMention,
    weight: number,
  ) => {
    const count = guidesWith.get(key) ?? 0;
    if (count > common) return;
    found.push({
      word: { word: own.text, other: theirs.text, with: side },
      weight,
      in: count,
    });
  };
  for (const [id, own] of candidate.concepts) {
    const theirs = other.concepts.get(id);
    // «Linear algebra» and «abstract algebra»: the whole names differ.
    if (!theirs || (own.partial && theirs.partial)) continue;
    const titles = Number(own.inTitle) + Number(theirs.inTitle);
    add(`concept:${id}`, own, theirs, titles === 2 ? ENOUGH : 1 + titles);
  }
  for (const [stem, own] of candidate.words) {
    const theirs = other.words.get(stem);
    // Inside a name of the glossary on both sides, that name decides.
    if (!theirs || ANY_GUIDE.has(stem) || (own.partial && theirs.partial))
      continue;
    const whole = !own.partial && !theirs.partial;
    add(
      `word:${stem}`,
      own,
      theirs,
      whole && own.inTitle && theirs.inTitle ? ENOUGH : 1,
    );
  }
  if (found.reduce((n, f) => n + f.weight, 0) < ENOUGH) return [];
  return found
    .sort(
      (a, b) =>
        b.weight - a.weight ||
        a.in - b.in ||
        (a.word.word < b.word.word ? -1 : Number(a.word.word > b.word.word)),
    )
    .map((f) => f.word);
}

/**
 * The best of what a candidate shares with each guide, never added up: a word
 * here and another there make no subject. The origin courses go first, since
 * they are what has to be covered.
 */
function sharedWords(
  candidate: AcademicEvidence,
  against: readonly { evidence: AcademicEvidence; side: SharedWord["with"] }[],
  guidesWith: ReadonlyMap<string, number>,
  guides: number,
): SharedWord[] {
  const common = Math.max(5, Math.floor(guides / 12));
  const seen = new Set<string>();
  const words: SharedWord[] = [];
  for (const { evidence, side } of against)
    for (const word of shared(candidate, evidence, side, guidesWith, common)) {
      const key = word.word.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      words.push(word);
    }
  return words.slice(0, MAX_WORDS);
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

/** Taught when the student is not there, by both dates and no rule against. */
function isOtherPeriod(
  candidate: BaseLayerCandidate,
  mobility: MobilityPeriod,
): boolean {
  const teaching = candidate.edition.periodNormalized;
  const sourced = candidate.periodVerdicts.filter((v) => v.ruleId !== null);
  return (
    verdictOf(sourced) !== "cumple" &&
    ((mobility === "S1" && teaching === "S2") ||
      (mobility === "S2" && teaching === "S1"))
  );
}

type Loss = {
  course: SemesterCourse;
  block: SemesterBlock;
  remaining: SemesterCourse[];
  others: SemesterBlock[];
};

type Ranked = {
  candidate: BaseLayerCandidate;
  words: SharedWord[];
};

const toItem = (e: AnalysisEditionInput): SemesterCourse => ({
  key: e.courseId,
  title: e.title,
  creditsValue: e.creditsValue,
  creditsSystem: e.creditsSystem,
  period: e.periodNormalized,
});

/** What is known and unknown of the guides of the new courses. */
function guideDoubts(
  input: SemesterFallbackInput,
  loss: Loss,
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
        loss.course.period.startsWith("S") &&
        e.periodNormalized !== loss.course.period,
    ),
  );
  named(
    "idioma_desconocido",
    titles((e) => input.speaks(e.languages) === null),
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
  const strength: FallbackStrength =
    left.length > 0 ||
    rule === "no_cumple" ||
    (rule !== "cumple" && enough === false)
      ? "parcial"
      : rule === "cumple" || enough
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
  doubts.push(...guideDoubts(input, loss, courses));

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

type Known = {
  destination: ReadonlyMap<string, AnalysisEditionInput>;
  candidates: BaseLayerCandidate[];
  excludedByRule: ReturnType<
    typeof selectBaseLayerCandidates
  >["excludedByRule"];
  /** Per course that falls: what it and its origin share with each guide. */
  words: Map<string, Map<string, SharedWord[]>>;
  /** Per candidate, how close it is to each guide of the semester. */
  scores: Map<string, BaseLayerCandidate["pairScoresByOriginEditionId"]>;
  originOf: (block: SemesterBlock) => AnalysisEditionInput[];
};

/** What every loss needs, worked out once for the whole semester. */
function prepare(input: SemesterFallbackInput, losses: readonly Loss[]): Known {
  const origin = new Map(input.originEditions.map((e) => [e.courseId, e]));
  const destination = new Map(
    input.destinationEditions.map((e) => [e.courseId, e]),
  );
  const originOf = (block: SemesterBlock) =>
    block.origin.map((c) => origin.get(c.key)).filter((e) => e !== undefined);
  const common = {
    rules: input.rules,
    asOf: input.asOf,
    scope: input.scope,
    mobilityPeriod: input.mobilityPeriod,
    studentLanguages: input.studentLanguages,
    vectorsByEditionId: input.vectorsByEditionId,
  };
  const readable = input.destinationEditions.filter(hasRepresentableCredits);
  // The rules, for every guide. Nothing is compared yet, so it goes without
  // the texts, whose analysis is what takes time.
  const { allCandidates, excludedByRule } = selectBaseLayerCandidates({
    ...common,
    originEditions: [],
    destinationEditions: readable.map((e) => ({
      ...e,
      title: "",
      contents: null,
      learningOutcomes: null,
    })),
  });

  const evidence = new Map(
    [...input.originEditions, ...input.destinationEditions].map((e) => [
      e.editionId,
      academicEvidenceOf(e),
    ]),
  );
  const evidenceOf = (e: AnalysisEditionInput) =>
    evidence.get(e.editionId) ?? { concepts: new Map(), words: new Map() };
  const guidesWith = new Map<string, number>();
  for (const e of input.destinationEditions)
    for (const [kind, found] of [
      ["concept", evidenceOf(e).concepts],
      ["word", evidenceOf(e).words],
    ] as const)
      for (const key of found.keys())
        guidesWith.set(
          `${kind}:${key}`,
          (guidesWith.get(`${kind}:${key}`) ?? 0) + 1,
        );
  const related = new Set(input.evaluated.flatMap((e) => e.destinationKeys));
  const words: Known["words"] = new Map();
  for (const { course, block } of losses) {
    const lost = destination.get(course.key);
    const against = [
      ...originOf(block).map((e) => ({
        evidence: evidenceOf(e),
        side: "origen" as const,
      })),
      ...(lost
        ? [{ evidence: evidenceOf(lost), side: "destino" as const }]
        : []),
    ];
    const found = new Map<string, SharedWord[]>();
    for (const e of input.destinationEditions) {
      const words = sharedWords(
        evidenceOf(e),
        against,
        guidesWith,
        input.destinationEditions.length,
      );
      if (words.length === 0) continue;
      found.set(e.editionId, words);
      related.add(e.courseId);
    }
    words.set(course.key, found);
  }

  // Only what may be shown is compared: a catalogue can have a thousand. A
  // course that falls is also compared with: another of its university often
  // shares its language.
  const semester = losses
    .flatMap(({ course, block }) => [
      destination.get(course.key),
      ...originOf(block),
    ])
    .filter((e) => e !== undefined);
  const { allCandidates: compared } = selectBaseLayerCandidates({
    ...common,
    originEditions: [
      ...new Map(semester.map((e) => [e.editionId, e])).values(),
    ],
    destinationEditions: readable.filter((e) => related.has(e.courseId)),
  });
  return {
    destination,
    candidates: allCandidates.map((c) => ({
      ...c,
      edition: destination.get(c.edition.courseId) ?? c.edition,
    })),
    excludedByRule,
    words,
    scores: new Map(
      compared.map((c) => [c.edition.editionId, c.pairScoresByOriginEditionId]),
    ),
    originOf,
  };
}

function fallbackOf(
  input: SemesterFallbackInput,
  loss: Loss,
  known: Known,
): CourseFallback {
  const { course, block, remaining, others } = loss;
  const lostEdition = known.destination.get(course.key);
  const originEditions = known.originOf(block);
  const wordsOf = (edition: AnalysisEditionInput) =>
    known.words.get(course.key)?.get(edition.editionId) ?? [];
  // As close to the lost course as to the origin ones, whichever its words.
  const closeness = (candidate: BaseLayerCandidate) => {
    const pair = (id: string) =>
      known.scores.get(candidate.edition.editionId)?.get(id) ?? 0;
    const origins = originEditions.map((e) => pair(e.editionId));
    return (
      (lostEdition ? pair(lostEdition.editionId) : 0) +
      origins.reduce((n, score) => n + score, 0) / Math.max(1, origins.length)
    );
  };

  const usedBy = new Map(
    others.flatMap((b) => b.destination.map((c) => [c.key, b.id] as const)),
  );
  const own = new Set(block.destination.map((c) => c.key));
  const ranked = known.candidates
    .filter((c) => !own.has(c.edition.courseId))
    .map((candidate) => ({
      candidate,
      words: wordsOf(candidate.edition),
      score: closeness(candidate),
    }))
    // The input order, already total, settles the ties.
    .sort((a, b) => b.score - a.score);

  const discarded: FallbackDiscard[] = [];
  const free: Ranked[] = [];
  const usable = new Map<string, Ranked>();
  let looked = 0;
  let unrelated = 0;
  // A language the semester already has was the student's own choice.
  const chosen = new Set(
    input.blocks.flatMap((b) =>
      b.destination.flatMap(
        (c) => known.destination.get(c.key)?.languages ?? [],
      ),
    ),
  );
  for (const entry of ranked) {
    const { edition } = entry.candidate;
    const usedIn = usedBy.get(edition.courseId);
    const related = entry.words.length > 0;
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
    const reason = isOtherPeriod(entry.candidate, input.mobilityPeriod)
      ? ("otro_periodo" as const)
      : input.speaks(edition.languages) === false &&
          !edition.languages.some((l) => chosen.has(l))
        ? ("idioma" as const)
        : null;
    if (reason) {
      if (related) discarded.push({ course: edition, reason });
      continue;
    }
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
    if (wordsOf(edition).length > 0)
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
  const fromAnalysis = input.evaluated.flatMap((e) => {
    const added = e.destinationKeys.filter(
      (key) => !remaining.some((c) => c.key === key),
    );
    const entries = added.flatMap((key) => usable.get(key) ?? []);
    return added.length > 0 &&
      entries.length === added.length &&
      e.originKeys.some((key) => block.origin.some((c) => c.key === key)) &&
      !e.originKeys.some((key) => busyOrigins.has(key))
      ? [alternativeOf(input, loss, entries, e)]
      : [];
  });
  const evaluatedAlone = new Set(
    fromAnalysis.flatMap((a) =>
      a.strength !== "parcial" && a.courses.length === 1 && a.courses[0]
        ? [a.courses[0].editionId]
        : [],
    ),
  );
  const singles = free
    .filter((f) => !evaluatedAlone.has(f.candidate.edition.editionId))
    .map((f) => alternativeOf(input, loss, [f], null));
  const pairs: FallbackAlternative[] = [];
  const short = free
    .filter((_, i) => singles[i]?.strength === "parcial")
    .slice(0, PAIR_POOL);
  if (evaluatedAlone.size === 0)
    for (const [i, first] of short.entries())
      for (const second of short.slice(i + 1)) {
        const pair = alternativeOf(input, loss, [first, second], null);
        if (pair.strength === "completa") pairs.push(pair);
      }
  // First what the student could go on with: evaluated, then without losing
  // credits. `sort` is stable, so the order of closeness stays inside each.
  const keeps = (a: FallbackAlternative) => Number(!a.keepsSemesterCredits);
  const alternatives = [
    ...fromAnalysis.sort(
      (a, b) =>
        EVALUATED[a.evaluated?.status ?? "condicional"] -
        EVALUATED[b.evaluated?.status ?? "condicional"],
    ),
    ...singles
      .filter((a) => a.strength !== "parcial")
      .sort((a, b) => keeps(a) - keeps(b)),
    ...pairs.sort((a, b) => keeps(a) - keeps(b)).slice(0, MAX_PAIRS),
    ...singles.filter((a) => a.strength === "parcial"),
  ].sort((a, b) => STRENGTH[a.strength] - STRENGTH[b.strength]);

  const everything = input.blocks.flatMap((b) => b.destination);
  const origins = input.blocks.flatMap((b) => b.origin);
  const destinationCredits: CreditChange = {
    before: amountOf(everything),
    after: totalOf(
      [...others.flatMap((b) => b.destination), ...remaining],
      everything,
    ),
  };
  const originCredits: CreditChange = {
    before: amountOf(origins),
    after: totalOf(
      others.flatMap((b) => b.origin),
      origins,
    ),
  };
  // Without any guide to compare with, silence is not «there is none».
  const comparable =
    input.destinationEditions.length > 0 &&
    (lostEdition !== undefined || originEditions.length > 0);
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
    level: !comparable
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
 * replacements allow (augmenting paths), and only then tries the pairs.
 */
function keepReserves(courses: readonly CourseFallback[]): CourseFallback[] {
  const options = courses.map((c) =>
    c.alternatives.filter((a) => a.strength !== "parcial"),
  );
  const single = options.map((list) =>
    list.filter((a) => a.courses.length === 1),
  );
  const holder = new Map<string, number>();
  const given = new Map<number, FallbackAlternative>();
  const keysOf = (a: FallbackAlternative) => a.courses.map((c) => c.courseId);
  const assign = (index: number, tried: Set<string>): boolean => {
    for (const option of single[index] ?? []) {
      const [key] = keysOf(option);
      if (!key || tried.has(key)) continue;
      tried.add(key);
      const other = holder.get(key);
      if (other !== undefined && !assign(other, tried)) continue;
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
  for (const { index } of order) assign(index, new Set());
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
  return {
    courses: keepReserves(losses.map((loss) => fallbackOf(input, loss, known))),
    repeated: [...repeated.values()],
  };
}

export type SemesterResilience = {
  /** Destination credits of the semester today. */
  credits: AnalysisCreditAmount;
  /** Courses that were taken away, one at a time. */
  cases: number;
  /** Cases with a complete replacement that keeps those credits. */
  kept: number;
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
  let unknown = 0;
  for (const { alternatives, level } of fallback.courses) {
    if (
      alternatives.some(
        (a) => a.strength === "completa" && a.keepsSemesterCredits === true,
      )
    )
      kept++;
    else if (
      level === "no_se_puede_comprobar" ||
      alternatives.some((a) => a.strength === "por_comprobar")
    )
      unknown++;
  }
  return { credits, cases: fallback.courses.length, kept, unknown };
}
